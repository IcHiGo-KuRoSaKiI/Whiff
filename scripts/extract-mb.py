"""Extract the right-hemisphere smell-learning circuit from FlyWire v783.

Inputs (public, not committed):
  Connectivity_783.parquet  github.com/philshiu/Drosophila_brain_model (MIT, Shiu et al. 2024)
  Supplemental_file1_neuron_annotations.tsv  github.com/flyconnectome/flywire_annotations (Schlegel et al. 2024)

Usage: python3 scripts/extract-mb.py <annotations.tsv> <connectivity.parquet> [out.json]
Writes a compact JSON of flat [pre, post, synapses] triples indexed per population.
"""
import json, sys
import pandas as pd

ann_path, conn_path = sys.argv[1], sys.argv[2]
out_path = sys.argv[3] if len(sys.argv) > 3 else 'src/simulation/mb-wiring.json'

a = pd.read_csv(ann_path, sep='\t', low_memory=False)
R = a[a.side == 'right'].copy()
R['root_id'] = R.root_id.astype('int64')

orn_all = R[R.cell_class == 'olfactory']
# A few ORNs carry no receptor type; they cannot be assigned a glomerulus.
orn = orn_all[orn_all.cell_type.notna()]
upn = R[(R.cell_class == 'ALPN') & (R.cell_sub_class == 'uniglomerular')].sort_values('root_id')
kc = R[R.cell_class == 'Kenyon_Cell'].sort_values('root_id')
mbon = R[R.cell_class == 'MBON'].sort_values(['cell_type', 'root_id'])
dan = R[R.cell_class == 'DAN']
apl = R[R.cell_type == 'APL']

glomeruli = sorted(orn.cell_type.str.replace('ORN_', '', regex=False).unique())
glom_of_orn = dict(zip(orn.root_id, orn.cell_type.str.replace('ORN_', '', regex=False)))
gidx = {g: i for i, g in enumerate(glomeruli)}
pidx = {r: i for i, r in enumerate(upn.root_id)}
kidx = {r: i for i, r in enumerate(kc.root_id)}
midx = {r: i for i, r in enumerate(mbon.root_id)}
apl_id = int(apl.root_id.iloc[0])

c = pd.read_parquet(conn_path, columns=['Presynaptic_ID', 'Postsynaptic_ID', 'Connectivity'])

def edges(pre_ids, post_ids):
    return c[c.Presynaptic_ID.isin(pre_ids) & c.Postsynaptic_ID.isin(post_ids)]

# ORN -> uPN, summed per glomerulus (ORNs of one type are interchangeable).
e = edges(set(orn.root_id), set(upn.root_id)).copy()
e['g'] = e.Presynaptic_ID.map(glom_of_orn).map(gidx)
e['p'] = e.Postsynaptic_ID.map(pidx)
orn_pn = e.groupby(['g', 'p']).Connectivity.sum().reset_index()

def flat(df, pre_map, post_map):
    out = []
    for pre, post, syn in zip(df.Presynaptic_ID.map(pre_map), df.Postsynaptic_ID.map(post_map), df.Connectivity):
        out += [int(pre), int(post), int(syn)]
    return out

pn_kc = edges(set(upn.root_id), set(kc.root_id)).sort_values(['Postsynaptic_ID', 'Presynaptic_ID'])
kc_mbon = edges(set(kc.root_id), set(mbon.root_id)).sort_values(['Postsynaptic_ID', 'Presynaptic_ID'])
kc_apl = edges(set(kc.root_id), {apl_id})
apl_kc = edges({apl_id}, set(kc.root_id))
kc_apl_w = [0] * len(kc)
for r, s in zip(kc_apl.Presynaptic_ID, kc_apl.Connectivity): kc_apl_w[kidx[r]] = int(s)
apl_kc_w = [0] * len(kc)
for r, s in zip(apl_kc.Postsynaptic_ID, apl_kc.Connectivity): apl_kc_w[kidx[r]] = int(s)

# Teachers: DANs synapsing directly onto each MBON. PAM = reward cluster,
# PPL1 = punishment cluster (PPL2 does not innervate the MB lobes; ignored).
dm = edges(set(dan.root_id), set(mbon.root_id)).copy()
dan_type = dict(zip(dan.root_id, dan.cell_type))
dm['cluster'] = dm.Presynaptic_ID.map(dan_type).str[:4]
mbons = []
for rid, ctype in zip(mbon.root_id, mbon.cell_type):
    d = dm[dm.Postsynaptic_ID == rid]
    pam = int(d[d.cluster == 'PAM0'].Connectivity.sum() + d[d.cluster == 'PAM1'].Connectivity.sum())
    ppl = int(d[d.cluster == 'PPL1'].Connectivity.sum())
    # Reward learning depresses KC->MBON synapses in PAM compartments, so a
    # PAM-taught MBON must push toward avoidance (valence balance, Aso 2014).
    mbons.append({'type': ctype, 'sign': -1 if pam >= ppl else 1, 'pam': pam, 'ppl': ppl})

out = {
    'source': 'FlyWire v783 right hemisphere; Connectivity_783.parquet (Shiu et al. 2024) + neuron annotations (Schlegel et al. 2024)',
    'glomeruli': glomeruli,
    'nPn': len(upn), 'nKc': len(kc), 'nMbon': len(mbon),
    'pnGlomerulus': [str(t) for t in upn.cell_type],
    'ornPn': [int(v) for row in orn_pn[['g', 'p', 'Connectivity']].values for v in row],
    'pnKc': flat(pn_kc, pidx, kidx),
    'kcMbon': flat(kc_mbon, kidx, midx),
    'kcApl': kc_apl_w,
    'aplKc': apl_kc_w,
    'mbons': mbons,
    'da1': gidx['DA1'],
    'counts': {'orn': len(orn_all), 'ornTyped': len(orn), 'ornTypes': len(glomeruli), 'upn': len(upn), 'kc': len(kc), 'mbon': len(mbon), 'dan': len(dan),
               'ornPnEdges': int(len(edges(set(orn.root_id), set(upn.root_id)))), 'pnKcEdges': len(pn_kc), 'kcMbonEdges': len(kc_mbon)},
}
with open(out_path, 'w') as f:
    json.dump(out, f, separators=(',', ':'))
print(json.dumps(out['counts']), 'approach MBONs:', sum(m['sign'] > 0 for m in mbons), 'avoid:', sum(m['sign'] < 0 for m in mbons))
