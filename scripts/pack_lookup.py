"""Publish complete, content-addressed lookup assets from a validated checkpoint."""
from pathlib import Path
from tempfile import TemporaryDirectory
import gzip
import hashlib
import json
import os
import subprocess
import sys

import index_lookup as source

def pack(folder):
    from title_languages import build as build_languages

    db=source.database(folder)
    file=Path(db.execute('PRAGMA database_list').fetchone()[2])
    catalog=json.loads((folder/'catalog.json').read_text(encoding='utf8'))
    n=catalog['n']
    titles=source.title_candidates(db)
    titles.update({row:(doc,source.clean_title(title)) for row,doc,title in db.execute('SELECT row,doc,title FROM papers')})
    db.close()
    if set(titles)!=set(range(n)):
        raise ValueError(f'Only {len(titles)} of {n} paper rows have verified records')
    root=folder/'lookups'
    root.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=root.parent) as tmp:
        staging=Path(tmp)
        rows=[titles[i] for i in range(n)]
        body=gzip.compress(json.dumps(rows,ensure_ascii=False,separators=(',',':')).encode(),compresslevel=6,mtime=0)
        filename='papers-'+hashlib.sha256(body).hexdigest()[:16]+'.json.gz'
        (staging/filename).write_bytes(body)
        output=subprocess.check_output(['node','--experimental-strip-types',source.ROOT/'scripts/pack_features.mjs',
                                        file,folder,staging,filename],encoding='utf8')
        manifest=dict(version=1,snapshot=source.snapshot_key(folder),paperCount=n,papers=filename,**json.loads(output))
        manifest['languages']=build_languages(folder,staging,manifest)
        (staging/'manifest.json').write_text(json.dumps(manifest,separators=(',',':')),encoding='utf8')
        # Old content-addressed files can still serve a browser with the old manifest.
        for f in staging.iterdir():
            if f.name!='manifest.json':os.replace(f,root/f.name)
        os.replace(staging/'manifest.json',root/'manifest.json')
    print(f"Indexed {n:,} papers ({sum(not title for _,title in rows):,} without a supplied title) and {manifest['featureCount']:,} features.")

if __name__=='__main__':pack(Path(sys.argv[1]).resolve() if len(sys.argv)>1 else source.DATA)
