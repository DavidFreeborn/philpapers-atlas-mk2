"""Check both row spaces, every categorical count, and the bundled SAE examples."""
import gzip
import hashlib
import json
import unittest
from unittest.mock import patch
import sqlite3
import sys
from copy import deepcopy
from pathlib import Path
import numpy as np
D=Path(__file__).resolve().parents[1]/'public'/'data'
ALLOW_PENDING = '--allow-pending' in sys.argv
if ALLOW_PENDING:
    sys.argv.remove('--allow-pending')
class SnapshotTest(unittest.TestCase):
    def test_rows(self):
        cat=json.loads((D/'catalog.json').read_text(encoding='utf-8'))
        for space,size in [('dewey',cat['n']),('nemotron',cat['nem'])]:
            xy=np.fromfile(D/(space+'.xy'),'<f4').reshape(cat['n'],2)
            present=np.isfinite(xy).all(axis=1)
            self.assertEqual(present.sum(),size)
        joint=np.fromfile(D/'joint.xyz','<f4').reshape(cat['n'],3)
        np.testing.assert_array_equal(np.isfinite(joint).all(axis=1),present)
        self.assertEqual(np.linalg.matrix_rank(joint[present]),3)
        self.assertTrue(0<cat['jointVariance']<1)
        self.assertFalse(any(l['algorithm']=='spatial' for l in cat['lenses']))
        for lens in cat['lenses']:
            values=np.fromfile(D/(lens['id']+'.bin'),'<i2')
            self.assertEqual(len(values),cat['n'])
            ids,n=np.unique(values[values>=0],return_counts=True)
            self.assertEqual(dict(zip(ids,n)),{g['id']:g['count'] for g in lens['clusters']})
        pairs=json.loads((D/'lenses/associations.json').read_text(encoding='utf-8'))['pairs']
        self.assertEqual(len(pairs),len(cat['lenses'])*(len(cat['lenses'])-1)//2)
        for pair in pairs:
            self.assertTrue(0<=pair['cramersV']<=1)
            x,y=[np.fromfile(D/(pair[k]+'.bin'),'<i2') for k in ('left','right')]
            self.assertEqual(pair['eligiblePapers'],((x>=0)&(y>=0)).sum())
    def test_label_evidence(self):
        cat=json.loads((D/'catalog.json').read_text(encoding='utf8'))
        sys.path.insert(0,str(D.parents[1]/'scripts'))
        from derive import describe
        check=deepcopy(cat)
        describe(D,check,np.fromfile(D/'category-members.bin','<u4'))
        self.assertEqual(check['lenses'],cat['lenses'])
        arrays={l['id']:np.fromfile(D/(l['id']+'.bin'),'<i2') for l in cat['lenses']}
        for lens in cat['lenses']:
            if lens['algorithm']!='cluster':continue
            labs=arrays[lens['id']]
            for group in lens['clusters']:
                self.assertTrue(group['label'])
                self.assertTrue(0<=group['tagged']<=group['count'])
                if group['tagged']:
                    self.assertTrue(group['terms'])
                else:
                    context=group['context']
                    self.assertEqual(context['n'],int(np.count_nonzero(
                        (labs==group['id']) & (arrays[context['lens']]==context['id']))))
                    if context['n']/group['count']<.6:self.assertTrue(group['label'].startswith('Mixed:'))
        vocab=json.loads((D/'title-terms.json').read_text(encoding='utf8'))
        self.assertGreater(vocab['documents'],60000)
        self.assertTrue(all(1<v<=vocab['documents'] for v in vocab['df'].values()))
    def test_features(self):
        features=json.loads((D/'features.json').read_text(encoding='utf-8'))
        for ds in features:
            for fid in ds['bundled']:
                f=json.loads((D/f"examples/{ds['name']}/{fid}.json").read_text(encoding='utf-8'))
                self.assertEqual((f['dataset'],f['id']),(ds['name'],fid))
                self.assertEqual(len(f['emb_rows']),len(f['top']))
                self.assertTrue(all(np.isfinite(x['act']) for x in f['top']))
    def test_title_provenance(self):
        sys.path.insert(0,str(D.parents[1]/'scripts'))
        from index_lookup import insert_feature, title_candidates
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.execute('CREATE TABLE features(ds TEXT,id INTEGER,record BLOB)')
        db.execute('CREATE TABLE confirmations(doc TEXT,title TEXT)')
        db.execute("INSERT INTO confirmations VALUES('local','Locally confirmed')")
        long_title = 'L' * 140 + ' continued'
        examples = [
            ('tag', 'Ancient Philosophy'), ('local','Locally confirmed'),
            ('long',long_title[:140]), ('none','(no title)'),
            ('inconsistent','First identification'), ('empty',''),
        ]
        def insert(ds,ident,rows,values):
            record = dict(dataset=ds,id=ident,emb_rows=rows,
                          top=[dict(id=doc,t=title,act=1) for doc,title in values])
            insert_feature(db,(ds,ident),record,6)
        insert('dewey',1,list(range(6)),examples)
        insert('dewey_exp',2,[0,3,4,None],[('tag','Genuine paper title'),('none','(no title)'),
                                            ('different','A second record'),('outside','External title')])
        with patch('title_vocabulary.reference_titles',return_value={'long':long_title}):
            self.assertEqual(title_candidates(db), {0:('tag','Genuine paper title'),
                                                    1:('local','Locally confirmed'),2:('long',long_title)})

    def test_local_lookups(self):
        directory = D / 'lookups'
        manifest = json.loads((directory / 'manifest.json').read_text())
        def asset(filename):
            compressed = (directory / filename).read_bytes()
            self.assertEqual(filename.split('-')[-1].split('.')[0], hashlib.sha256(compressed).hexdigest()[:16])
            return json.loads(gzip.decompress(compressed))
        papers = asset(manifest['papers'])
        expected = json.loads((D / 'catalog.json').read_text(encoding='utf8'))['n']
        self.assertEqual(len(papers), expected)
        self.assertEqual(manifest['paperCount'], expected)
        known_ids = set()
        for entry in papers:
            if ALLOW_PENDING and len(entry) == 3:
                doc, title, flag = entry
                self.assertIs(type(flag), int)
                self.assertEqual((title, flag), ('', 1))
            else:
                self.assertEqual(len(entry), 2, 'Pending paper in a complete-index check')
                doc, title = entry
                self.assertTrue(doc)
            self.assertIsInstance(doc, str)
            self.assertIsInstance(title, str)
            self.assertNotIn(title.lower(), ('(no title)', '[no title]'))
            if doc:
                self.assertNotIn(doc, known_ids)
                known_ids.add(doc)
        language = asset(manifest['languages'])
        self.assertEqual(language['total'], expected)
        self.assertEqual(language['titled'], sum(bool(row[1]) for row in papers))
        self.assertEqual(language['known'], sum(language['corpus'].values()))
        self.assertTrue(0 < language['known'] <= language['titled'])
        source_sets = json.loads((D / 'features.json').read_text(encoding='utf8'))
        sets = asset(manifest['catalog'])
        self.assertEqual([s['name'] for s in sets], [s['name'] for s in source_sets])
        self.assertEqual(manifest['featureCount'],sum(len(s['latents']) for s in source_sets))
        for ds, original in zip(sets,source_sets):
            features = {f['id']:f for f in ds['latents']}
            self.assertEqual(list(features),[f['id'] for f in original['latents']])
            visited = set()
            for chunk,file in enumerate(ds['chunks']):
                if ALLOW_PENDING and file == '':
                    continue
                for record in asset(file).values():
                    item = features[record['id']]
                    self.assertNotIn(record['id'],visited)
                    visited.add(record['id'])
                    self.assertEqual(item['chunk'],chunk)
                    self.assertEqual(record['dataset'],ds['name'])
                    self.assertEqual(len(record['emb_rows']),len(record['top']))
                    mapped = set()
                    for row,ex in zip(record['emb_rows'],record['top']):
                        self.assertTrue(np.isfinite(ex['act']))
                        if row == -1:
                            continue
                        self.assertTrue(0 <= row < expected)
                        self.assertEqual(papers[row][0],ex['id'])
                        mapped.add(row)
                    self.assertEqual(item['mapped'],len(mapped))
                    self.assertEqual(item['available'],len(record['top']))
                    self.assertIsInstance(item['terms'],list)
            pending = {i for i,f in features.items() if f['chunk'] == -1} if ALLOW_PENDING else set()
            for i in pending:
                self.assertEqual((features[i]['mapped'], features[i]['available'], features[i]['terms']), (-1, 0, []))
            self.assertEqual(visited, set(features) - pending)

if __name__=='__main__': unittest.main()
