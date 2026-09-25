"""Write public/brain/brain-783-ref.json: reference rates the browser engine is tested against."""
import json, sys
import numpy as np
sys.path.insert(0, 'scripts')
from importlib import import_module
ref = import_module('brain-ref')
meta = json.load(open('public/brain/brain-783.json'))
ids, W = ref.load(meta['minSyn'])
G = {k: np.array(v) for k, v in meta['groups'].items()}
conds = {
    'silence': [],
    'sugar100': [(G['sugarR'], 100)],
    'sugar200': [(G['sugarR'], 200)],
    'sugar200_bitter200': [(G['sugarR'], 200), (G['bitterR'], 200)],
    'lc4L100': [(G['lc4L'], 100)],
}
out = {'trials': 4, 'seconds': 1.0, 'dtMs': 0.1, 'conditions': {}}
for name, stim in conds.items():
    runs = [ref.run(W, stim, 1.0, seed=s) for s in range(4)]
    r = lambda g: [float(c[G[g]].mean()) for c in runs]
    out['conditions'][name] = {
        'stim': {k: hz for k, hz in [(next(n for n, v in G.items() if v is idx), hz) for idx, hz in stim]},
        'mn9Hz': r('mn9'), 'gfLHz': r('gfL'), 'gfRHz': r('gfR'),
        'totalSpikes': [int(c.sum()) for c in runs], 'activeNeurons': [int((c > 0).sum()) for c in runs],
    }
    print(name, {k: np.round(np.mean(v), 1) for k, v in out['conditions'][name].items() if k != 'stim'})
json.dump(out, open('public/brain/brain-783-ref.json', 'w'), indent=1)
