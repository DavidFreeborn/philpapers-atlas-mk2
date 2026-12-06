"""Build resumable local caches for the atlas's row titles and feature records."""
from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED
from pathlib import Path
import datetime
import hashlib
import json
import sqlite3
import threading
import time
import zlib
from urllib.parse import unquote, urlsplit

import requests

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT/'public/data'
CACHE = ROOT/'.cache'/'lookups'
BASE = 'https://dawn.saiga-beaufort.ts.net/dewey/api/'
workers = threading.local()
gate = threading.Lock()
next_read = 0.0

def read(endpoint):
    global next_read
    if not hasattr(workers, 'session'):
        workers.session = requests.Session()
    for attempt in range(8):
        with gate:
            time.sleep(max(0, next_read-time.monotonic()))
            next_read = time.monotonic()+0.084
        started = time.monotonic()
        try:
            with workers.session.get(BASE+endpoint, timeout=(8,25)) as response:
                if response.status_code==429:
                    pause = response.headers.get('Retry-After','')
                    with gate:
                        next_read=max(next_read,time.monotonic()+(int(pause) if pause.isdigit() else 15))
                response.raise_for_status()
                value = response.json()
                if not hasattr(workers,'reported'):
                    workers.reported = True
                    print(f'First response on this connection: headers after {response.elapsed.total_seconds():.2f}s, '
                          f'complete after {time.monotonic()-started:.2f}s ({len(response.content):,} bytes)', flush=True)
                return value
        except (requests.RequestException, ValueError):
            workers.session.close()
            workers.session = requests.Session()
            if attempt==7: raise
            time.sleep(min(60,2**attempt))

def stream(items, fetch):
    source=iter(items)
    with ThreadPoolExecutor(max_workers=4) as pool:
        active={}
        def submit():
            item=next(source,None)
            if item is not None: active[pool.submit(fetch,item)]=item
        for _ in range(4):submit()
        while active:
            done,_=wait(active,return_when=FIRST_COMPLETED)
            for f in done:
                item=active.pop(f)
                try:
                    value = f.result()
                except requests.RequestException as exc:
                    print(f'Deferring {item}: {exc}',flush=True)
                    value = None
                if value is not None:
                    yield item,value
                submit()

def snapshot_key(folder=DATA):
    digest=hashlib.sha256()
    for f in ('source-meta.json','features.json','dewey.xy','k24.bin'):
        digest.update((folder/f).read_bytes())
    return digest.hexdigest()[:16]

def database(folder=DATA):
    CACHE.mkdir(parents=True,exist_ok=True)
    db=sqlite3.connect(CACHE/(snapshot_key(folder)+'.sqlite'))
    db.executescript('CREATE TABLE IF NOT EXISTS features(ds TEXT, id INTEGER, record BLOB NOT NULL, PRIMARY KEY(ds,id));'
                     'CREATE TABLE IF NOT EXISTS papers(row INTEGER PRIMARY KEY, doc TEXT NOT NULL, title TEXT NOT NULL);'
                     'CREATE TABLE IF NOT EXISTS confirmations(doc TEXT, title TEXT, PRIMARY KEY(doc,title));')
    return db

def insert_feature(db, key, record, n):
    ds, ident=key
    if (record['dataset'],record['id'])!=key or len(record['emb_rows'])!=len(record['top']):
        raise ValueError(f'Feature identity or alignment mismatch: {key}')
    # Metadata-only examples can have a SQL NULL row; the on-disk sentinel is -1.
    record['emb_rows'] = [-1 if row is None else row for row in record['emb_rows']]
    if any(type(row) is not int or row < -1 or row >= n for row in record['emb_rows']):
        raise ValueError(f'Feature row outside snapshot: {key}')
    compact=json.dumps(record,separators=(',',':'),ensure_ascii=False).encode()
    db.execute('INSERT INTO features VALUES (?,?,?)',(ds,ident,zlib.compress(compact,3)))

def add_confirmations(db, path):
    # Mk1 titles can confirm an independently supplied example string by ID.
    # Its row numbers never enter the Mk2 index.
    path = Path(path)
    if path.suffix.lower() == '.xlsx':
        from openpyxl import load_workbook
        workbook = load_workbook(path, read_only=True, data_only=True)
        try:
            rows = workbook.active.iter_rows(values_only=True)
            header = list(next(rows))
            doc_col, title_col = header.index('_id'), header.index('title')
            matches = [(r[doc_col],r[title_col]) for r in rows
                       if isinstance(r[doc_col],str) and isinstance(r[title_col],str)
                       and r[doc_col] and r[title_col] and not r[title_col].endswith(('…','...'))]
        finally:
            workbook.close()
    else:
        matches = []
        for title, _, _, url in json.loads(path.read_text(encoding='utf8')):
            link = urlsplit(url)
            if link.hostname not in {'philpapers.org','www.philpapers.org'} or not link.path.startswith('/rec/'):
                continue
            doc = unquote(link.path[5:])
            if doc and title and not title.endswith(('…','...')):
                matches.append((doc,title))
    db.executemany('INSERT OR IGNORE INTO confirmations VALUES (?,?)',matches)
    db.commit()


def clean_title(value):
    title = (value or '').strip()
    return '' if title.casefold() in {'(no title)', '[no title]', '(untitled)'} else title


def title_candidates(db):
    from title_vocabulary import reference_titles

    # Expanded Dewey supplies full titles. The original Dewey dump clips titles
    # and substitutes subject headings where titles are missing. Only reuse
    # those strings when the same paper ID confirms them in the title table.
    reference = reference_titles()
    confirmed = set(db.execute('SELECT doc,title FROM confirmations'))
    candidates, ids, conflicts = {}, {}, set()
    for dataset, blob in db.execute('SELECT ds,record FROM features'):
        feature = json.loads(zlib.decompress(blob))
        for row, example in zip(feature['emb_rows'], feature['top']):
            if row < 0:
                continue
            doc = example['id']
            if ids.setdefault(row, doc) != doc:
                conflicts.add(row)
            title = clean_title(example.get('t'))
            if not doc or not title:
                continue
            if dataset != 'dewey_exp':
                verified = clean_title(reference.get(doc))
                if (doc,title) not in confirmed and title != verified:
                    cutoff = 140 if dataset == 'dewey' else 100
                    if len(title) != cutoff or not verified.startswith(title):
                        continue
                    title = verified
            if title.endswith(('…', '...')):
                continue
            if row in candidates and candidates[row] != (doc,title):
                conflicts.add(row)
            candidates[row] = (doc,title)
    for row in conflicts:
        candidates.pop(row,None)
    return candidates


def run(folder=DATA):
    sets=json.loads((folder/'features.json').read_text(encoding='utf8'))
    n=json.loads((folder/'catalog.json').read_text(encoding='utf8'))['n']
    keys=[(s['name'],g['id']) for s in sets for g in s['latents']]
    db=database(folder)
    done=set(db.execute('SELECT ds,id FROM features'))
    for ds,ident in keys:
        if (ds,ident) in done:continue
        path=folder/'examples'/ds/(str(ident)+'.json')
        if path.is_file():
            insert_feature(db,(ds,ident),json.loads(path.read_text(encoding='utf8')),n);done.add((ds,ident))
    db.commit()
    print(f'Features: {len(done)}/{len(keys)} already local',flush=True)
    def fetch(key):return read(f'latents/{key[0]}/{key[1]}')
    for i,(key,val) in enumerate(stream((k for k in keys if k not in done),fetch),1):
        insert_feature(db,key,val,n)
        if i%16==0:db.commit()
        if i%512==0:print(f'{datetime.datetime.now():%H:%M} · Features: {len(done)+i}/{len(keys)}',flush=True)
    db.commit()
    if db.execute('SELECT count(*) FROM features').fetchone()[0] != len(keys):
        db.close()
        raise requests.RequestException('Some advertised feature records are temporarily unavailable.')
    known=title_candidates(db)
    ready=set(known)|{r for r, in db.execute('SELECT row FROM papers')}
    missing=[i for i in range(n) if i not in ready]
    print(f'Titles: {len(ready)}/{n} ready, {len(missing)} light records needed',flush=True)
    for i,(row,v) in enumerate(stream(missing,lambda row:read('docs_light/'+str(row))),1):
        if v['emb_row']!=row or not v.get('doc_id'):raise ValueError(f'Paper identity mismatch at {row}')
        db.execute('INSERT INTO papers VALUES(?,?,?)',(row,v['doc_id'],clean_title(v.get('title'))))
        if i%16==0:db.commit()
        if i%1024==0:print(f'{datetime.datetime.now():%H:%M} · Titles: {len(ready)+i}/{n}',flush=True)
    db.commit()
    actual=ready|{row for row, in db.execute('SELECT row FROM papers')}
    db.close()
    if len(actual)!=n:
        raise requests.RequestException('Some paper records are temporarily unavailable.')
    print('All source reads complete.',flush=True)

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--confirm-with',action='append',type=Path,help='Mk1 search.json or its metadata workbook, used to confirm exact ID and title matches')
    args=parser.parse_args()
    if args.confirm_with:
        with database() as db:
            for path in args.confirm_with:
                add_confirmations(db,path)
        db.close()
    run()
