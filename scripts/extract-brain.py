"""Extract the WHOLE FlyWire v783 brain for Whiff's full-brain mode.

Inputs (public, not committed; see data-raw/):
  Connectivity_783.parquet, Completeness_783.csv  (Shiu et al. 2024, MIT)
  annotations.tsv = Supplemental_file1_neuron_annotations.tsv (Schlegel et al. 2024)

Outputs (public/brain/):
  brain-783.bin        wiring, CSR by presynaptic neuron, varint-packed
  brain-783-pos.bin    real 3-D position + class code per neuron
  brain-783.json       meta: counts, model constants, neuron groups, layout
  brain-783-ref.json   reference firing rates from scripts/brain-ref.py (tests)

Only connections with >= MIN_SYN synapses are kept (FlyWire's usual threshold).
Measured with the reference LIF: sugar 200 Hz -> MN9 117 Hz (all 15.1M edges)
vs 108.5 Hz (2.7M edges at >=5); bitter still vetoes MN9 (1.5 vs 5.5 Hz).

brain-783.bin layout (little-endian):
  0  char[4]  'WFB1'
  4  u32      N neurons
  8  u32      E edges
  12 u32      byte length of the post stream
  16 u32      byte length of the weight stream
  20 u32[N+1] rowStart: edges of neuron i are [rowStart[i], rowStart[i+1])
  .. u8[]     post stream: per row, targets sorted ascending, first absolute
              then deltas, each unsigned LEB128
  .. u8[]     weight stream: signed synapse count (sign = transmitter),
              zigzag LEB128, same edge order
brain-783-pos.bin: Int16[N*3] positions scaled to +-32767 (bbox in json),
  then Uint8[N] flow (0 afferent, 1 intrinsic, 2 efferent, 3 unknown),
  then Uint8[N] super-class code (index into json.superClasses).
"""
import json, sys, os, gzip, shutil
import numpy as np, pandas as pd

MIN_SYN = int(sys.argv[1]) if len(sys.argv) > 1 else 5
RAW, OUT = 'data-raw', 'public/brain'
os.makedirs(OUT, exist_ok=True)
sys.path.insert(0, 'scripts')
from importlib import import_module
ref = import_module('brain-ref')

comp = pd.read_csv(f'{RAW}/Completeness_783.csv')
ids = comp.iloc[:, 0].astype('int64').to_numpy()
N = len(ids)
pos_of = {int(r): i for i, r in enumerate(ids)}

c = pd.read_parquet(f'{RAW}/Connectivity_783.parquet',
                    columns=['Presynaptic_Index', 'Postsynaptic_Index', 'Connectivity', 'Excitatory x Connectivity'])
c = c[c.Connectivity >= MIN_SYN].sort_values(['Presynaptic_Index', 'Postsynaptic_Index'])
pre = c.Presynaptic_Index.to_numpy(np.int64)
post = c.Postsynaptic_Index.to_numpy(np.int64)
w = c['Excitatory x Connectivity'].to_numpy(np.int64)
E = len(pre)

row_start = np.zeros(N + 1, dtype=np.uint32)
np.add.at(row_start, pre + 1, 1)
row_start = np.cumsum(row_start).astype(np.uint32)


def leb128(values):
    out = bytearray()
    for v in values:
        v = int(v)
        while True:
            b = v & 0x7F
            v >>= 7
            if v:
                out.append(b | 0x80)
            else:
                out.append(b)
                break
    return bytes(out)


# Delta-encode targets within each row (first target absolute).
delta = post.copy()
same_row = np.zeros(E, dtype=bool)
same_row[1:] = pre[1:] == pre[:-1]
delta[1:][same_row[1:]] = post[1:][same_row[1:]] - post[:-1][same_row[1:]]
post_stream = leb128(delta)
zig = np.where(w >= 0, w * 2, -w * 2 - 1)
w_stream = leb128(zig)

with open(f'{OUT}/brain-783.bin', 'wb') as f:
    f.write(b'WFB1')
    f.write(np.array([N, E, len(post_stream), len(w_stream)], dtype='<u4').tobytes())
    f.write(row_start.astype('<u4').tobytes())
    f.write(post_stream)
    f.write(w_stream)

# The app fetches the gzipped copy (static hosts won't compress .bin); the raw file is the fallback.
with open(f'{OUT}/brain-783.bin', 'rb') as src, gzip.open(f'{OUT}/brain-783.bin.gz', 'wb', compresslevel=9) as dst:
    shutil.copyfileobj(src, dst)

# ---------------------------------------------------------------- annotations
a = pd.read_csv(f'{RAW}/annotations.tsv', sep='\t', low_memory=False)
a = a[a.root_id.isin(pos_of.keys())].copy()
a['i'] = a.root_id.map(pos_of)
a = a.set_index('i').reindex(range(N))

# FlyWire positions are in voxels of 4 x 4 x 40 nm; convert to micrometres.
xyz = np.stack([a.pos_x.to_numpy() * 0.004, a.pos_y.to_numpy() * 0.004, a.pos_z.to_numpy() * 0.04], axis=1)
missing = np.isnan(xyz).any(axis=1)
centre = np.nanmedian(xyz, axis=0)
xyz[missing] = centre
lo, hi = xyz.min(axis=0), xyz.max(axis=0)
mid, half = (lo + hi) / 2, (hi - lo).max() / 2
q = np.round((xyz - mid) / half * 32767).clip(-32767, 32767).astype('<i2')
flow_code = a.flow.map({'afferent': 0, 'intrinsic': 1, 'efferent': 2}).fillna(3).astype(np.uint8).to_numpy()
supers = sorted(a.super_class.dropna().unique().tolist())
super_code = a.super_class.map({s: k for k, s in enumerate(supers)}).fillna(255).astype(np.uint8).to_numpy()
with open(f'{OUT}/brain-783-pos.bin', 'wb') as f:
    f.write(q.tobytes()); f.write(flow_code.tobytes()); f.write(super_code.tobytes())

# ---------------------------------------------------------------- groups
def ids_to_idx(lst): return [pos_of[r] for r in lst if r in pos_of]
def typ(t, side): return a.index[(a.cell_type == t) & (a.side == side)].tolist()

SUGAR_L = [720575940620589838, 720575940631147148, 720575940608305161, 720575940629388135, 720575940630968335,
           720575940606801282, 720575940617398502, 720575940616167218, 720575940620296641, 720575940627961104]
groups = {
    # Shiu et al. 2024 labellar taste neurons and the proboscis motor neuron.
    'sugarR': ids_to_idx(ref.SUGAR_R), 'sugarL': ids_to_idx(SUGAR_L), 'bitterR': ids_to_idx(ref.BITTER_R),
    'mn9': ids_to_idx([ref.MN9_L]),
    # Looming detectors and the escape command neuron (giant fibre, DNp01).
    'lc4L': typ('LC4', 'left'), 'lc4R': typ('LC4', 'right'),
    'lplc2L': typ('LPLC2', 'left'), 'lplc2R': typ('LPLC2', 'right'),
    'gfL': typ('DNp01', 'left'), 'gfR': typ('DNp01', 'right'),
    # Shown in the viewer; not wired to behaviour (see docs: odour input runs away).
    'dna02L': typ('DNa02', 'left'), 'dna02R': typ('DNa02', 'right'),
    'mdnL': typ('MDN', 'left'), 'mdnR': typ('MDN', 'right'),
}
# Right mushroom body in the SAME order as scripts/extract-mb.py, so the rate
# model's neurons can be lit at their real positions.
R = a[a.side == 'right']
mb = {
    'kc': R[R.cell_class == 'Kenyon_Cell'].sort_values('root_id').index.tolist(),
    'pn': R[(R.cell_class == 'ALPN') & (R.cell_sub_class == 'uniglomerular')].sort_values('root_id').index.tolist(),
    'mbon': R[R.cell_class == 'MBON'].sort_values(['cell_type', 'root_id']).index.tolist(),
}
meta = {
    'source': 'FlyWire v783 whole brain; Connectivity_783.parquet + Completeness_783.csv (Shiu et al. 2024, MIT) + neuron annotations (Schlegel et al. 2024)',
    'minSyn': MIN_SYN, 'N': int(N), 'E': int(E),
    'bytes': {'post': len(post_stream), 'weight': len(w_stream)},
    'params': {'v0': -52, 'vReset': -52, 'vThreshold': -45, 'tauMembraneMs': 20, 'tauSynapseMs': 5,
               'refractoryMs': 2.2, 'delayMs': 1.8, 'wSynMv': 0.275, 'poissonKickMv': 0.275 * 250, 'dtMs': 0.1},
    'bboxMicrons': {'mid': mid.round(3).tolist(), 'half': round(float(half), 3)},
    'missingPositions': int(missing.sum()),
    'flows': ['afferent', 'intrinsic', 'efferent', 'unknown'],
    'superClasses': supers,
    'groups': {k: [int(x) for x in v] for k, v in groups.items()},
    'mb': {k: [int(x) for x in v] for k, v in mb.items()},
}
with open(f'{OUT}/brain-783.json', 'w') as f:
    json.dump(meta, f, separators=(',', ':'))

print(f'N={N:,} E={E:,} (>= {MIN_SYN} synapses)  bin={os.path.getsize(f"{OUT}/brain-783.bin")/1e6:.1f} MB  '
      f'pos={os.path.getsize(f"{OUT}/brain-783-pos.bin")/1e6:.2f} MB  missing positions={missing.sum()}')
print({k: len(v) for k, v in groups.items()}, {k: len(v) for k, v in mb.items()})
