"""Derive descriptive labels and a joint view from row-aligned, published data."""
from pathlib import Path
import json
import numpy as np


def joint_view(folder, catalog):
    n = catalog['n']
    maps = [np.fromfile(folder / (s + '.xy'), '<f4').reshape(n, 2)
            for s in ('dewey', 'nemotron')]
    keep = np.logical_and.reduce([np.isfinite(m).all(axis=1) for m in maps])
    assert keep.sum() == catalog['nem']
    blocks = []
    for m in maps:
        centered = m[keep].astype(float) - m[keep].mean(axis=0, dtype=float)
        blocks.append(centered / np.sqrt(np.square(centered).sum(axis=1).mean()))
    both = np.column_stack(blocks)
    values, axes = np.linalg.eigh(both.T @ both)
    axes = axes[:, ::-1][:, :3]
    # Fix the arbitrary sign of each PCA axis for reproducible camera orientation.
    axes *= np.sign(axes[np.abs(axes).argmax(axis=0), np.arange(3)])
    xyz = np.full((n, 3), np.nan, dtype='<f4')
    xyz[keep] = both @ axes
    xyz.tofile(folder / 'joint.xyz')
    catalog['homeBounds'] = {name: np.nanpercentile(m[:, :2], [1,99], axis=0).tolist()
                             for name,m in zip(('dewey','nemotron','joint'),[*maps,xyz])}
    catalog['jointVariance'] = float(values[-3:].sum() / values.sum())


# Concise candidate names for the broad lens, reviewed against its leading TF-IDF
# subject terms. Apply only when the leading term still matches the snapshot.
BROAD_NAMES = [
    ('History of Western Philosophy','Western philosophical traditions'),
    ('Metaphysics and Epistemology','Metaphysics and epistemology'),
    ('Physics','Philosophy of physics'),
    ('Biomedical Ethics','Biomedical and technology ethics'),
    ('Ontology','Ontology and metaphysics'),
    ('History of Western Philosophy','Western philosophy and the humanities'),
    ('Arts and Humanities','Humanities and the history of philosophy'),
    ('Sociology','Sociology and Western philosophy'),
    ('Philosophy of Religion','Philosophy of religion'),
    ('Logic and Philosophy of Logic','Logic and mathematics'),
    ('Ethics of Artificial Intelligence','Philosophy and ethics of AI'),
    ('Arts and Humanities','Literature and phenomenology'),
    ('Philosophy of Science','Philosophy of science'),
    ('History of Western Philosophy','History of Western philosophy'),
    ('Philosophy of Consciousness','Mind and consciousness'),
    ('History of Western Philosophy','Heidegger and Western philosophy'),
    ('Philosophy of Science','Biology and philosophy of science'),
    ('Business','Business and economics'),
    ('Psychology','Psychology and cognitive science'),
    ('Political Theory','Political theory and global justice'),
    ('Epistemic Norms','Epistemic norms and social knowledge'),
    ('Value Theory','Normative ethics and value'),
    ('Education','Education'),
    ('Social Epistemology','Social epistemology and society'),
]

def describe(folder, catalog, category_rows):
    meta = json.loads((folder / 'source-meta.json').read_text(encoding='utf8'))
    categories = meta['categories']
    offsets = meta['cats_offsets']
    assert offsets[-1] == len(category_rows) and len(offsets) == len(categories) + 1
    n = catalog['n']
    assert category_rows.max() < n
    # Several exported headings refer to the same subject at different levels.
    # Count a paper once per canonical subject and discard purely catch-all tags.
    aliases = {'Philosophy of Science, General Works':'Philosophy of Science',
               'General Philosophy of Science':'Philosophy of Science'}
    generic = {'Philosophy', 'Philosophy, General Works', 'Other Academic Areas'}
    by_subject = {}
    for i, category in enumerate(categories):
        name = category['name'].removesuffix(', Misc').removesuffix(', Miscellaneous')
        name = aliases.get(name, name)
        if name not in generic:
            by_subject.setdefault(name,[]).append(category_rows[offsets[i]:offsets[i+1]])
    names = list(by_subject)
    rows = [np.unique(np.concatenate(by_subject[name])) for name in names]
    tagged = np.zeros(n, dtype=bool)
    tagged[np.concatenate(rows)] = True
    idf = np.log((1 + n) / (1 + np.array([len(x) for x in rows]))) + 1
    catalog['tagged'] = int(tagged.sum())
    coarse = next(l for l in catalog['lenses'] if l['id']=='k384')
    coarse_ids = np.fromfile(folder/'k384.bin','<i2')
    coarse_names = {}
    broad_ids = np.fromfile(folder/'k24.bin','<i2')
    for lens in sorted(catalog['lenses'],key=lambda l:{'k24':0,'k384':1}.get(l['id'],2)):
        if lens['algorithm'] != 'cluster':
            continue
        lab = np.fromfile(folder / (lens['id'] + '.bin'), '<i2')
        k = int(lab.max()) + 1
        support = np.bincount(lab[tagged], minlength=k)
        counts = np.column_stack([np.bincount(lab[r], minlength=k) for r in rows])
        # Context is shown separately for tiny groups with no informative tags.
        # Use overlap in actual assignments, never proximity on the picture.
        modes = {}
        if k>384:
            code, frequency = np.unique(lab.astype(np.int64)*384+coarse_ids,return_counts=True)
            for pair, v in zip(code, frequency):
                child,parent = divmod(int(pair),384)
                if v>modes.get(child,(-1,0))[1]:modes[child] = (parent,int(v))
        # Relative within-group frequency times inverse corpus document frequency.
        scores = counts / np.maximum(1, support[:, None]) * idf
        order = np.argsort(-scores, axis=1, kind='stable')[:, :3]
        for g in lens['clusters']:
            i = g['id']
            terms = [names[t] for t in order[i] if counts[i, t]]
            g['tagged'] = int(support[i])
            g['terms'] = terms
            g['label'] = ' / '.join(terms[:2]) if terms else 'No subject tags'
            if lens['id']=='k24' and i<len(BROAD_NAMES) and terms and terms[0]==BROAD_NAMES[i][0]:
                g['label']=BROAD_NAMES[i][1]
            if lens is coarse:coarse_names[i]=terms[0] if terms else ''
            g.pop('context',None)
            if not terms and i in modes:
                parent, overlap = modes[i]
                if overlap/g['count']>=0.6 and coarse_names.get(parent):
                    g['label'] = coarse_names[parent]+' (broader group)'
                    g['context'] = dict(lens='k384',id=parent,n=overlap)
        if k>=384:
            # A group can span many fine clusters. Report its broadest substantial
            # overlap or explicitly describe it as mixed rather than guessing a topic.
            overlap = np.bincount(lab.astype(np.int64)*24+broad_ids,minlength=k*24).reshape(k,24)
            broad=next(l for l in catalog['lenses'] if l['id']=='k24')
            broad_names={entry['id']:entry['label'] for entry in broad['clusters']}
            for g in lens['clusters']:
                if g['tagged'] or g.get('context'): continue
                ids=np.argsort(-overlap[g['id']],kind='stable')
                parent=int(ids[0]);count=int(overlap[g['id'],parent])
                if count/g['count']>=0.6:
                    g['label']=broad_names[parent]+' (broader group)'
                else:
                    g['label']='Mixed: '+broad_names[parent]+' / '+broad_names[int(ids[1])]
                g['context']=dict(lens='k24',id=parent,n=count)
