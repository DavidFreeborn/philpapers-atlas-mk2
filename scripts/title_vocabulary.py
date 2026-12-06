"""Build a title-frequency reference from Alex's ID-keyed GitHub table."""
from collections import Counter
import base64
import json
from pathlib import Path
import re
import unicodedata
import pyarrow as pa
import pyarrow.parquet as pq
import requests

ROOT = Path(__file__).resolve().parents[1]
SOURCE = 'https://raw.githubusercontent.com/alexcasper/data_aieth/a2e6eaba0635a9b592567b43e28478c367a1329a/pp.parquet'
STOP = set("""a about after all also among an and another any are argument as at back be because been before between book both but by can case chapter concerning could critique critical de debate del des der die discussion do does du edition ed edited el en essay essays et evaluation evidence examination for from further general has have how i ii iii if implications in inquiry into introduction is issue it its la le les may method more my new no not note notes of on one or other our out paper part perspective philosophy philosophical problems question questions reconsidered remarks reply research response review revisited role should some studies study than that the their them theories there these they this those through to toward towards two un und understanding une upon us using view views was we what when where whether which who why will with without work world would""".split())
PATTERN = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)?")

def terms(title):
    words = PATTERN.findall(unicodedata.normalize('NFC',title).lower())
    valid = [len(w)>2 and w not in STOP for w in words]
    return ({w for w,ok in zip(words,valid) if ok} |
            {a+' '+b for a,b,keep in zip(words,words[1:],[x and y for x,y in zip(valid,valid[1:])]) if keep})

def reference_titles():
    cache = ROOT/'.cache/pp-reference.parquet'
    if not cache.exists():
        r=requests.get(SOURCE,timeout=60);r.raise_for_status();cache.parent.mkdir(exist_ok=True);cache.write_bytes(r.content)
    raw=cache.read_bytes()
    table=pq.read_table(pa.BufferReader(raw if raw.startswith(b'PAR1') else base64.b64decode(raw)),
                        columns=['query_id','title_query','neighbor_id','title_nei']).to_pydict()
    titles={}
    for key,title in [('query_id','title_query'),('neighbor_id','title_nei')]:
        for doc,t in zip(table[key],table[title]):
            if doc and t:titles.setdefault(doc,t)
    return titles

def main(folder=ROOT/'public/data'):
    titles=reference_titles()
    df=Counter()
    for t in titles.values():df.update(terms(t))
    vocabulary=dict(documents=len(titles),stop=sorted(STOP),df={t:v for t,v in df.items() if v>=2})
    (folder/'title-terms.json').write_text(json.dumps(vocabulary,separators=(',',':')),encoding='utf8')
    print(len(titles),'reference papers;',len(vocabulary['df']),'terms')
if __name__=='__main__':main()
