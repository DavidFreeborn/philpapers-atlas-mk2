"""Prepare a local snapshot from the explorer's documented map and record endpoints."""
from pathlib import Path
from datetime import date
import json
import itertools
import tempfile
import time
import uuid
import requests
import numpy as np
from derive import describe, joint_view
from index_lookup import run as index_lookups
from pack_lookup import pack as pack_lookups
from title_vocabulary import main as title_vocabulary

OUT = Path(__file__).resolve().parents[1] / 'public' / 'data'
BASE = 'https://dawn.saiga-beaufort.ts.net/dewey/api/'
def get(name):
    response = requests.get(BASE + name, timeout=60)
    response.raise_for_status()
    return response

def save(path, value):
    (OUT / path).write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False), encoding='utf-8')

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT/'lenses').mkdir(exist_ok=True)
    meta = get('meta').json()
    n = meta['n']
    nem = get('nem_summary').json()['nemotron_space']
    datasets = get('latents').json()['datasets']
    # Retain example fixtures and reuse them when building the complete record index.
    for ds in datasets:
        ids = [ds['latents'][0]['id']]
        ids.extend({'dewey':[3455,19824,27760],'dewey_exp':[28069]}.get(ds['name'],[]))
        ds['bundled'] = list(dict.fromkeys(ids))
        folder = OUT/'examples'/ds['name']
        folder.mkdir(parents=True,exist_ok=True)
        for fid in ds['bundled']:
            f = get(f"latents/{ds['name']}/{fid}").json()
            assert f['dataset']==ds['name'] and f['id']==fid
            save(f"examples/{ds['name']}/{fid}.json", f)
    save('features.json', datasets)
    assignments = np.frombuffer(get('labels').content, '<u2').reshape(n,5)
    lenses, arrays = [], []
    def lens(key, title, short, labels, names, family):
        labels = np.asarray(labels, dtype='<i2')
        assert labels.shape == (n,)
        ids, counts = np.unique(labels[labels>=0],return_counts=True)
        groups = [dict(id=int(i),label=names(int(i)),count=int(v)) for i,v in zip(ids, counts)]
        lenses.append(dict(id=key,name=title,optionLabel=title,shortLabel=short,algorithm=family,clusters=groups))
        labels.tofile(OUT/(key+'.bin'))
        arrays.append(labels)

    for key, endpoint in [('dewey','points'),('nemotron','nem_points')]:
        xy = np.frombuffer(get(endpoint).content,'<f4').reshape(n,2).copy()
        valid = np.isfinite(xy).all(axis=1) & ~(xy == -1000000).all(axis=1)
        assert valid.sum() == (n if key=='dewey' else nem['mapped_rows'])
        xy[~valid] = np.nan
        xy.tofile(OUT/(key+'.xy'))
    for j, level in enumerate(meta['cluster_levels']):
        k = level['k']
        lens(f'k{k}',f'Dewey {"k-means" if j<3 else "O-means"} · {k:,}',f'K{k}',assignments[:,j],lambda i:f'#{i}','cluster')
    cat = np.frombuffer(get('dominant_cat').content,'<u2').astype('<i2')
    assert cat.max()<len(meta['categories']) and cat.min()>=-1
    lens('category','PhilPapers dominant category','Category',cat,lambda i:meta['categories'][i]['name'],'metadata')
    years = np.frombuffer(get('years').content,'<u2')
    valid=(years>=1)&(years<=date.today().year+1)
    periods = np.where(valid,np.searchsorted([1900,1950,1980,1990,2000,2010,2020],years,side='right'),-1)
    names=['Before 1900','1900–1949','1950–1979','1980s','1990s','2000s','2010s','2020 onwards']
    lens('period','Publication period','Period',periods,lambda i:names[i],'metadata')
    # Sparse contingency counts avoid allocating 8,192 by 16,384 dense tables.
    pairs=[]
    for a,b in itertools.combinations(range(len(lenses)),2):
        x,y=arrays[a],arrays[b]
        keep=(x>=0)&(y>=0)
        x,y=x[keep].astype(np.int64),y[keep].astype(np.int64)
        total=len(x); rx=np.bincount(x); cy=np.bincount(y)
        code,v=np.unique(x*len(cy)+y,return_counts=True)
        r,c=(rx>0).sum(),(cy>0).sum()
        phi=(v.astype(float)**2/(rx[code//len(cy)]*cy[code%len(cy)])).sum()-1
        den=min(r-1-(r-1)**2/(total-1), c-1-(c-1)**2/(total-1))
        cv=(max(0,phi-(r-1)*(c-1)/(total-1))/den)**0.5 if den>0 else 0
        pairs.append(dict(left=lenses[a]['id'],right=lenses[b]['id'],eligiblePapers=total,cramersV=float(cv)))
    save('lenses/associations.json',dict(paperCount=n,lenses=[dict(id=l['id'],label=l['name'],shortLabel=l['shortLabel']) for l in lenses], pairs=pairs,inclusion='Counts exclude papers missing either assignment. SAE examples are partial, overlapping lists and are excluded from these categorical comparisons.'))
    catalog = dict(n=n,nem=nem['mapped_rows'],date=date.today().isoformat(),lenses=lenses)
    save('source-meta.json',meta)
    category_rows = get('cats_rows').content
    (OUT/'category-members.bin').write_bytes(category_rows)
    describe(OUT,catalog,np.frombuffer(category_rows,'<u4'))
    joint_view(OUT,catalog)
    title_vocabulary(OUT)
    save('catalog.json',catalog)
    index_lookups(OUT)
    pack_lookups(OUT)
    print(f'{n:,} aligned rows; {len(lenses)} lenses; {len(datasets)} feature catalogues; {len(pairs)} comparisons')
if __name__=='__main__':
    # Publish only after all source files, row counts and derived scores validate.
    destination = OUT
    archive = destination.parent.parent/'.cache'/'imports'
    archive.mkdir(parents=True,exist_ok=True)
    previous = archive/('previous-'+uuid.uuid4().hex)
    destination.parent.mkdir(parents=True,exist_ok=True)
    def rename_ready(src,dst):
        for attempt in range(12):
            try:
                return src.rename(dst)
            except PermissionError:
                if attempt==11: raise
                time.sleep(0.5)
    with tempfile.TemporaryDirectory(dir=destination.parent) as scratch:
        OUT = Path(scratch)/'data'
        main()
        if destination.exists(): rename_ready(destination,previous)
        try:
            rename_ready(OUT,destination)
        except OSError:
            if previous.exists(): rename_ready(previous,destination)
            raise
