"""Collect, validate and publish a complete local index for the current map snapshot."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import os
import shutil
import subprocess
import sys
import time

import requests

from index_lookup import DATA, ROOT, run
from pack_lookup import pack


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def validate_browser(build):
    handler = partial(QuietHandler, directory=str(build))
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            env = {**os.environ, 'MK2_TEST_URL': f'http://127.0.0.1:{server.server_port}/',
                   'MK2_DATA_DIR': str(build / 'data')}
            subprocess.run(['node', 'tests/browser.cjs', '--offline'], cwd=ROOT, env=env, check=True)
        finally:
            server.shutdown()
            thread.join()


def publish(build):
    # Publish immutable resources before the entry points. Already-open tabs
    # keep access to the resources referenced by their original manifest.
    destination = ROOT / 'dist'
    deferred = [Path('data/lookups/manifest.json'), Path('methodology.html'), Path('index.html')]
    files = [f.relative_to(build) for f in build.rglob('*') if f.is_file()]
    for name in [p for p in files if p not in deferred] + deferred:
        dest = destination / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        for attempt in range(8):
            try:
                os.replace(build / name, dest)
                break
            except PermissionError:
                if attempt==7:
                    raise
                time.sleep(0.25*(attempt+1))


def main():
    for attempt in range(4):
        try:
            run(DATA)
            break
        except requests.RequestException as exc:
            if attempt==3:
                raise
            print(f'{exc} Retrying from the saved checkpoint.',flush=True)
            time.sleep(30*(attempt+1))
    pack(DATA)
    subprocess.run([sys.executable, 'tests/validate_snapshot.py'], cwd=ROOT, check=True)
    with TemporaryDirectory(dir=ROOT/'.cache') as scratch:
        stage = Path(scratch)/'site'
        npm = shutil.which('npm.cmd' if os.name == 'nt' else 'npm')
        subprocess.run([npm, 'run', 'build', '--', '--outDir', str(stage)], cwd=ROOT, check=True)
        validate_browser(stage)
        publish(stage)
    print('Verified and published the complete local atlas.', flush=True)


if __name__ == '__main__':
    main()
