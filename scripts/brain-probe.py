"""Probe which real output neurons respond to Whiff's inputs (reference LIF).

Stimulates groups (ORNs of a glomerulus set, one side; looming detectors; taste)
and reports firing of candidate readouts: MN9, DNa02/DNa01 (steering), MDN
(backing up), DNp01 giant fibre (escape), plus lateral-horn and MBON totals.
"""
import sys
import numpy as np, pandas as pd
sys.path.insert(0, 'scripts')
from importlib import import_module
ref = import_module('brain-ref')

min_syn = int(sys.argv[1]) if len(sys.argv) > 1 else 5
ids, W = ref.load(min_syn)
pos = {int(r): i for i, r in enumerate(ids)}
a = pd.read_csv('data-raw/annotations.tsv', sep='\t', low_memory=False)
a = a[a.root_id.isin(pos.keys())].copy()
a['i'] = a.root_id.map(pos)

def grp(mask): return a[mask].i.to_numpy()
def typ(t, side=None): return grp((a.cell_type == t) & ((a.side == side) if side else True))
orn = a[a.cell_class == 'olfactory'].copy(); orn['glom'] = orn.cell_type.str.replace('ORN_', '', regex=False)
def orns(gloms, side): return orn[orn.glom.isin(gloms) & (orn.side == side)].i.to_numpy()

A = ['DM1', 'DM2', 'DM4', 'DP1m', 'VA2', 'DM6']
readouts = {k: typ(*k.split(':')) if ':' in k else typ(k) for k in
            ['DNa02:left', 'DNa02:right', 'DNa01:left', 'DNa01:right', 'MDN:left', 'MDN:right', 'DNp01:left', 'DNp01:right']}
readouts['MN9'] = np.array([pos[ref.MN9_L]])
readouts['LHN (lateral horn)'] = grp(a.cell_class == 'LHN')
readouts['MBON'] = grp(a.cell_class == 'MBON')
readouts['descending (all)'] = grp(a.super_class == 'descending')

tests = {
    'odour A, LEFT antenna ORNs 150 Hz': [(orns(A, 'left'), 150)],
    'odour A, RIGHT antenna ORNs 150 Hz': [(orns(A, 'right'), 150)],
    'cVA (DA1) left 150 Hz': [(orns(['DA1'], 'left'), 150)],
    'geosmin (DA2) left 150 Hz': [(orns(['DA2'], 'left'), 150)],
    'LC4 left 100 Hz (looming)': [(typ('LC4', 'left'), 100)],
    'LPLC2 left 100 Hz (looming)': [(typ('LPLC2', 'left'), 100)],
}
print('sizes:', {k: len(v) for k, v in readouts.items()}, 'A-left ORNs', len(orns(A, 'left')))
for name, stim in tests.items():
    c = ref.run(W, stim, 1.0, seed=1)
    out = {k: float(c[v].mean()) if len(v) else None for k, v in readouts.items()}
    print(f'\n{name}: total spikes {int(c.sum()):,}, active neurons {(c > 0).sum():,}')
    print('  ' + '  '.join(f'{k}={v:.1f}' for k, v in out.items() if v is not None))
