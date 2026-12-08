"""Measure title-language concentration in the current Mk2 assignments and mapped SAE examples."""
from collections import Counter, defaultdict
import gzip
import hashlib
import json
import os
from pathlib import Path
import struct
import unicodedata

import pycld2
from fast_langdetect import detect


def title_language(title):
    # CLD2 rejects control characters, including some found in catalogue titles.
    title = ' '.join(''.join(' ' if unicodedata.category(c).startswith('C') else c
                             for c in title).split())
    if sum(c.isalpha() for c in title) < 4:
        return ''
    hits = detect(title, model='lite')
    if not hits or hits[0]['score'] < 0.70:
        return ''
    reliable, _, parts = pycld2.detect(title, isPlainText=True)
    code = parts[0][1].split('-')[0]  # merge Chinese script variants
    code = {'iw': 'he', 'in': 'id', 'jw': 'jv'}.get(code, code)
    return code if reliable and parts[0][2] >= 80 and code == hits[0]['lang'] else ''


def concentration(rows, languages, titles, corpus, identified):
    counts = Counter(languages[i] for i in rows)
    total = len(rows)
    known = total - counts.pop('', 0)
    if known < 12 or known < total * 0.25:
        return None
    candidates = []
    for code, n in counts.most_common():
        if code == 'en' or n < max(10, known * 0.10):
            continue
        if n / known < 4 * corpus[code] / identified:
            continue
        if len({titles[i] for i in rows if languages[i] == code}) >= 8:
            candidates.append((code, n))
    if not candidates or candidates[0][1] < max(known * 0.25, total * 0.10):
        return None
    if candidates[0][1] >= known * 0.75:
        candidates = candidates[:1]
    top = candidates[:3]
    dominant = len(candidates) <= 3 and sum(n for _, n in top) >= known * 0.75
    return dict(known=known, total=total, counts=dict(top), dominant=dominant)


def read_asset(directory, name):
    return json.loads(gzip.decompress((directory / name).read_bytes()))


def build(folder, directory, manifest):
    catalog = json.loads((folder / 'catalog.json').read_bytes())
    papers = read_asset(directory, manifest['papers'])
    if len(papers) != catalog['n'] or len(papers) != manifest['paperCount']:
        raise ValueError('Paper index and cluster catalogue differ in length')
    languages = [title_language(row[1]) for row in papers]
    titles = [' '.join(row[1].casefold().split()) for row in papers]
    corpus = Counter(languages)
    identified = len(papers) - corpus.pop('', 0)

    def scan(groups):
        results = {}
        for group_id, rows in groups.items():
            evidence = concentration(rows, languages, titles, corpus, identified)
            if evidence:
                results[group_id] = evidence
        return results

    clusters = {}
    for lens in catalog['lenses']:
        if lens['algorithm'] != 'cluster':
            continue
        groups = defaultdict(list)
        binary = (folder / (lens['id'] + '.bin')).read_bytes()
        if len(binary) != 2 * len(papers):
            raise ValueError('Misaligned ' + lens['id'] + ' assignments')
        for i, (group_id,) in enumerate(struct.iter_unpack('<h', binary)):
            groups[group_id].append(i)
        if {g['id']: g['count'] for g in lens['clusters']} != {k: len(v) for k, v in groups.items()}:
            raise ValueError('Inconsistent ' + lens['id'] + ' membership counts')
        clusters[lens['id']] = scan(groups)

    features = {}
    for catalogue in read_asset(directory, manifest['catalog']):
        results = {}
        for chunk in filter(None, catalogue['chunks']):
            groups = {}
            for record in read_asset(directory, chunk).values():
                rows = record['emb_rows']
                # Compare only lists drawn entirely from the mapped atlas population.
                if not rows or any(row < 0 for row in rows):
                    continue
                if len(rows) != len(record['top']) or any(
                    papers[i][0] != ex['id'] for i, ex in zip(rows, record['top'])
                ):
                    raise ValueError('Feature examples disagree with the paper index')
                groups[record['id']] = sorted(set(rows))
            results.update(scan(groups))
        if results:
            features[catalogue['name']] = results
    evidence = dict(titled=sum(bool(p[1]) for p in papers), known=identified, total=len(papers),
                    corpus=dict(corpus), clusters=clusters, features=features)
    content = gzip.compress(json.dumps(evidence, separators=(',', ':')).encode(), mtime=0)
    name = 'languages-' + hashlib.sha256(content).hexdigest()[:16] + '.json.gz'
    (directory / name).write_bytes(content)
    return name


if __name__ == '__main__':
    folder = Path(__file__).resolve().parents[1] / 'public' / 'data'
    directory = folder / 'lookups'
    path = directory / 'manifest.json'
    manifest = json.loads(path.read_bytes())
    manifest['languages'] = build(folder, directory, manifest)
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf8')
    os.replace(tmp, path)

