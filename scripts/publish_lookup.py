"""Publish a verified, complete Mk2 snapshot to its two existing public destinations."""
import argparse
import gzip
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import Request, urlopen

from refresh_lookup import ROOT, main as refresh

PAGES = 'https://davidfreeborn.github.io/philpapers-atlas-mk2/'
WEBSITE = 'https://www.davidpeterwallisfreeborn.com/fun/philpapers-atlas-mk2/'
SITE_DIR = Path('public/fun/philpapers-atlas-mk2')
MANIFEST = Path('data/lookups/manifest.json')


def release_files():
    public, build = ROOT/'public', ROOT/'dist'
    try:
        manifest = json.loads((public/MANIFEST).read_bytes())
        if manifest != json.loads((build/MANIFEST).read_bytes()):
            return None
        folder = public/MANIFEST.parent
        sets = json.loads(gzip.decompress((folder/manifest['catalog']).read_bytes()))
        papers = json.loads(gzip.decompress((folder/manifest['papers']).read_bytes()))
        if any(f['chunk'] < 0 for ds in sets for f in ds['latents']):
            return None
        if len(papers) != manifest['paperCount'] or any(len(row)!=2 or not row[0] for row in papers):
            return None
        indexes = {manifest['papers'],manifest['catalog'],'manifest.json'}
        if 'languages' in manifest:
            indexes.add(manifest['languages'])
        indexes.update(f for ds in sets for f in ds['chunks'])
        names = {p.relative_to(public) for p in public.rglob('*') if p.is_file() and folder not in p.parents}
        names.update(MANIFEST.parent/f for f in indexes)
        for name in ('index.html','methodology.html'):
            names.add(Path(name))
            for asset in re.findall(r'(?:src|href)="(?:\./)?(assets/[^"]+)"',(build/name).read_text(encoding='utf8')):
                names.add(Path(asset))
        return manifest,indexes,names
    except FileNotFoundError:
        return None


def publish_paths(repo,slug,branch,paths):
    def git(*args,**kwargs):
        return subprocess.run(['git',*args],cwd=repo,check=True,**kwargs)
    remote=git('remote','get-url','origin',capture_output=True,text=True).stdout.strip().removesuffix('.git')
    head=git('branch','--show-current',capture_output=True,text=True).stdout.strip()
    if remote.lower()!=('https://github.com/DavidFreeborn/'+slug).lower() or head!=branch:
        raise RuntimeError(f'Unexpected repository or branch at {repo}')
    listed=sorted(p.as_posix() for p in paths)
    data=('\0'.join(listed)+'\0').encode()
    path_args=['--pathspec-from-file=-','--pathspec-file-nul']
    git('add',*path_args,input=data)
    changes=git('diff','--cached','--name-only','-z',capture_output=True).stdout.decode().split('\0')
    if set(listed).intersection(changes):
        git('commit','--only','-m','Publish the complete verified PhilPapers Atlas Mk2 indexes',*path_args,input=data)
    git('push','origin',branch)


def install_website_file(site, build, name):
    target=site/SITE_DIR/name
    target.parent.mkdir(parents=True,exist_ok=True)
    if name!=Path('index.html'):
        shutil.copy2(build/name,target)
        return
    shell=(site/'src/styles/tool-shell.css').read_text(encoding='utf8').strip()
    font='@font-face{font-family:"EB Garamond";src:url("/fonts/eb-garamond/eb-garamond-v33-normal-latin.woff2") format("woff2");font-display:swap}'
    layout="""/* Tool-specific styles */
body{display:flex;flex-direction:column;height:100dvh}
body>.tool-navigation{flex:none;min-height:32px;padding:0 16px}
body>.tool-navigation a{font:16px/1.4 var(--tool-serif)}
#root{flex:1;min-height:0}.mk2.atlas-app{height:100%;min-height:0}
.mk2 .correlation-workspace{height:auto;min-height:0;flex:1}"""
    head=f'<style id="tool-shell">{font}\n{shell}\n{layout}</style>'
    nav='<nav class="tool-navigation" aria-label="Interactive tools"><a href="/fun/">← Back to Interactive Tools</a></nav>'
    html=(build/name).read_text(encoding='utf8')
    target.write_text(html.replace('</head>',head+'</head>').replace('<body>','<body>'+nav),encoding='utf8')


def main(site):
    release=release_files()
    if not release:
        refresh()
        release=release_files()
    if not release:
        raise RuntimeError('The complete snapshot did not pass the local release checks.')
    manifest,indexes,files=release
    subprocess.run([sys.executable,'tests/validate_snapshot.py'],cwd=ROOT,check=True)
    for name in files:
        install_website_file(site,ROOT/'dist',name)
    npm=shutil.which('npm.cmd' if os.name=='nt' else 'npm')
    for script in ('build','test:tools','seo:audit','validate'):
        subprocess.run([npm,'run',script],cwd=site,check=True)
    publish_paths(ROOT,'philpapers-atlas-mk2','main',[Path('public')/MANIFEST.parent/f for f in indexes])
    publish_paths(site,'davidpeterwallisfreeborn.com','master',[SITE_DIR/name for name in files])
    pending={PAGES,WEBSITE}
    for attempt in range(60):
        for base in list(pending):
            try:
                url=base+MANIFEST.as_posix()+'?release='+manifest['papers'][7:23]
                with urlopen(Request(url,headers={'Cache-Control':'no-cache'}),timeout=15) as response:
                    if json.load(response)==manifest:
                        print('Verified complete public snapshot at '+base,flush=True)
                        pending.remove(base)
            except (OSError,ValueError):
                pass
        if not pending:
            return
        time.sleep(20)
    raise RuntimeError('Deployment verification timed out for '+', '.join(sorted(pending)))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('website_checkout',type=Path)
    main(parser.parse_args().website_checkout.resolve())
