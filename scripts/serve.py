"""Serve Mk2 on loopback with a reader for the documented CPL Corpus Explorer API."""
from functools import lru_cache
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlencode, urlsplit
from urllib.request import Request, urlopen
import argparse
import sqlite3
import zlib
import json
import sys
import re
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
BASE = 'https://dawn.saiga-beaufort.ts.net/dewey/api/'

def read(path):
    with urlopen(Request(BASE + path, headers={'Accept':'application/json'}), timeout=25) as r:
        return json.load(r)

@lru_cache(maxsize=128)
def detail(path):
    return read(path)

def collected_feature(path):
    # Previously opened editions can request a record already collected for
    # their local map, even before the complete static release is ready.
    try:
        manifest = json.loads((ROOT/'dist/data/lookups/manifest.json').read_bytes())
        key = manifest.get('snapshot','')
        if not re.fullmatch(r'[0-9a-f]{16}',key):
            return None
        database = ROOT/'.cache/lookups'/(key+'.sqlite')
        if not database.is_file():
            return None
        _, dataset, ident = path.split('/')
        db = sqlite3.connect(database.as_uri()+'?mode=ro',uri=True,timeout=0.2)
        try:
            row = db.execute('SELECT record FROM features WHERE ds=? AND id=?',(dataset,int(ident))).fetchone()
        finally:
            db.close()
        if row:
            return json.loads(zlib.decompress(row[0]))
    except (OSError, ValueError, sqlite3.Error, zlib.error):
        pass
    return None


def source_id(row, args):
    return args.get('id', [''])[0] or detail('docs_light/' + str(row))['doc_id']


class Handler(SimpleHTTPRequestHandler):
    def log_message(self,fmt,*args):
        # pythonw launches without a console.
        if sys.stderr is not None: super().log_message(fmt,*args)
    def encoded_json(self,path):
        if not path.endswith('.json.gz'):
            return False
        for coding in self.headers.get('Accept-Encoding','').lower().split(','):
            name, _, weight = coding.strip().partition(';')
            if name.strip() == 'gzip':
                return not re.fullmatch(r'\s*q\s*=\s*0(?:\.0*)?\s*',weight)
        return False

    def guess_type(self,path):
        return 'application/json' if self.encoded_json(str(path)) else super().guess_type(path)

    def end_headers(self):
        path = urlsplit(self.path).path
        if path.endswith('.json.gz'):
            self.send_header('Vary','Accept-Encoding')
            if self.encoded_json(path):
                self.send_header('Content-Encoding','gzip')
        if re.fullmatch(r'/data/lookups/[^/]+-[0-9a-f]{16}\.json\.gz',path):
            self.send_header('Cache-Control','public, max-age=31536000, immutable')
        elif path in ('/','/index.html','/methodology.html','/data/lookups/manifest.json'):
            self.send_header('Cache-Control','no-cache')
        super().end_headers()

    def do_GET(self):
        url = urlsplit(self.path)
        if not url.path.startswith('/api/'):
            return super().do_GET()
        try:
            path = url.path[5:]
            if path == 'search':
                args = parse_qs(url.query)
                term = args.get('q',[''])[0].strip()
                mode = args.get('mode',['text'])[0]
                if not 2 <= len(term) <= 300 or mode not in ('text','dewey','nemotron'):
                    return self.send_error(400)
                endpoint = 'search_text' if mode=='text' else 'search'
                data = read(endpoint+'?'+urlencode(dict(q=term,k=25,space=mode)))
                if mode=='nemotron' and 'nemotron' in data:
                    data = data['nemotron']
                if data.get('error'): raise ValueError(data['error'])
                result = data['results']
            elif re.fullmatch(r'light/\d{1,7}',path):
                result=detail('docs_light/'+path.split('/')[1])
            elif re.fullmatch(r'paper/\d{1,7}',path):
                row = int(path.split('/')[1])
                doc_id=source_id(row,parse_qs(url.query))
                result = detail('docs/'+quote(doc_id,safe='')).copy()
                if result['emb_row']!=row or result['doc_id']!=doc_id: raise ValueError('Source row mismatch')
                result['fulltext']=(result.get('fulltext') or '')[:20000]
                result['chunks']=(result.get('chunks') or [])[:30]
            elif re.fullmatch(r'neighbours/\d{1,7}',path):
                args=parse_qs(url.query)
                k=int(args.get('k',['10'])[0])
                space=args.get('space',['dewey'])[0]
                if not 1<=k<=50 or space not in ('dewey','nemotron'): return self.send_error(400)
                doc_id=source_id(int(path.split('/')[1]),args)
                result=detail('neighbours/'+quote(doc_id,safe='')+'?'+urlencode(dict(k=k,space=space)))
                if result['doc_id'] != doc_id: raise ValueError('Source paper ID mismatch')
            elif re.fullmatch(r'compare/\d{1,7}',path):
                row = int(path.split('/')[1])
                doc_id = source_id(row,parse_qs(url.query))
                result = detail('crossspace/'+quote(doc_id,safe=''))
                if result['emb_row'] != row or result['doc_id'] != doc_id: raise ValueError('Source row mismatch')
            elif re.fullmatch(r'latents/(dewey|dewey_exp|specter2-L(?:1[0-2]|[1-9]))/\d{1,7}',path):
                result = collected_feature(path) or detail(path)
            else:
                return self.send_error(404)
            self.reply(200,result)
        except (OSError,ValueError,KeyError,TypeError) as e:
            self.reply(502,{'error':'The source could not supply this record. Check the connection to the CPL Corpus Explorer and retry.'})
    def reply(self,code,value):
        body=json.dumps(value).encode()
        self.send_response(code)
        self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.end_headers()
        self.wfile.write(body)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--port',type=int,default=4328)
    parser.add_argument('--open',action='store_true',help='Open Mk2 in the default browser')
    args=parser.parse_args()
    if not (ROOT/'dist/index.html').exists(): parser.error('Run npm run build first.')
    address=f'http://127.0.0.1:{args.port}/'
    try:
        server=ThreadingHTTPServer(('127.0.0.1',args.port),lambda *a:Handler(*a,directory=str(ROOT/'dist')))
    except OSError:
        if args.open:
            with urlopen(address,timeout=2) as r:
                if b'<title>PhilPapers Atlas Mk2</title>' in r.read(16000):
                    webbrowser.open(address)
                    raise SystemExit(0)
        raise
    if args.open: webbrowser.open(address)
    server.serve_forever()
