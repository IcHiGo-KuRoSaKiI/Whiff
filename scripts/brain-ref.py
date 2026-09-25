"""Reference whole-brain LIF simulation (numpy), faithful to Shiu et al. 2024.

Same equations and constants as philshiu/Drosophila_brain_model/model.py:
  dv/dt = (v_0 - v + g) / t_mbr ; dg/dt = -g / tau   (frozen while refractory)
  spike: v > v_th -> v = v_rst, g = 0, refractory 2.2 ms (0 for stimulated neurons)
  synapse: g_post += w_syn * (sign x synapse count), after a 1.8 ms delay
  input: Poisson events at r_poi add w_syn * f_poi straight onto v
Integrated exactly (the ODEs are linear) at dt = 0.1 ms, Brian2's default.

This is the yardstick the browser engine is tested against. It is slow on
purpose (plain numpy, every neuron every step) and simple enough to trust.

Usage:
  python3 scripts/brain-ref.py [--min-syn N] [--sugar HZ] [--bitter HZ] [--seconds S] [--trials T]
"""
import argparse, time
import numpy as np, pandas as pd
from scipy import sparse

P = dict(v0=-52.0, vrst=-52.0, vth=-45.0, tm=20.0, tau=5.0, rfc=2.2, dly=1.8, wsyn=0.275, fpoi=250.0)
SUGAR_R = [720575940624963786, 720575940630233916, 720575940637568838, 720575940638202345, 720575940617000768,
           720575940630797113, 720575940632889389, 720575940621754367, 720575940621502051, 720575940640649691,
           720575940639332736, 720575940616885538, 720575940639198653, 720575940620900446, 720575940617937543,
           720575940632425919, 720575940633143833, 720575940612670570, 720575940628853239, 720575940629176663,
           720575940611875570]
BITTER_R = [720575940621778381, 720575940602353632, 720575940617094208, 720575940619197093, 720575940626287336,
            720575940618600651, 720575940627692048, 720575940630195909, 720575940646212996, 720575940610483162,
            720575940645743412, 720575940627578156, 720575940622298631, 720575940621008895, 720575940629146711,
            720575940610259370, 720575940610481370, 720575940619028208, 720575940614281266, 720575940613061118,
            720575940604027168]
MN9_L = 720575940660219265


def load(min_syn=1, root='data-raw'):
    comp = pd.read_csv(f'{root}/Completeness_783.csv')
    ids = comp.iloc[:, 0].astype('int64').to_numpy()
    c = pd.read_parquet(f'{root}/Connectivity_783.parquet',
                        columns=['Presynaptic_Index', 'Postsynaptic_Index', 'Connectivity', 'Excitatory x Connectivity'])
    if min_syn > 1:
        c = c[c.Connectivity >= min_syn]
    n = len(ids)
    w = c['Excitatory x Connectivity'].to_numpy(np.float64) * P['wsyn']
    W = sparse.csr_matrix((w, (c.Presynaptic_Index.to_numpy(), c.Postsynaptic_Index.to_numpy())), shape=(n, n))
    return ids, W


def run(W, stim, seconds=1.0, dt=0.1, seed=0):
    """stim: list of (indices, rate_hz). Returns spike counts per neuron."""
    n = W.shape[0]
    rng = np.random.default_rng(seed)
    am, ag = np.exp(-dt / P['tm']), np.exp(-dt / P['tau'])
    B = P['tau'] / (P['tau'] - P['tm'])
    v = np.full(n, P['v0']); g = np.zeros(n)
    rfc_steps = np.full(n, int(round(P['rfc'] / dt)), dtype=np.int32)
    for idx, _ in stim: rfc_steps[idx] = 0
    ref_left = np.zeros(n, dtype=np.int32)
    delay = int(round(P['dly'] / dt))
    queue = [np.empty(0, dtype=np.int64) for _ in range(delay)]
    counts = np.zeros(n, dtype=np.int64)
    kick = P['wsyn'] * P['fpoi']
    for step in range(int(round(seconds * 1000 / dt))):
        # delayed synaptic input from spikes `delay` steps ago
        due = queue[step % delay]
        if due.size:
            sub = W[due]
            g += np.bincount(sub.indices, weights=sub.data, minlength=n)
        # Poisson drive onto v
        for idx, hz in stim:
            if hz > 0:
                hit = idx[rng.random(idx.size) < hz * dt / 1000]
                v[hit] += kick
        # exact integration for non-refractory neurons
        free = ref_left <= 0
        u = v[free] - P['v0']
        gf = g[free]
        v[free] = P['v0'] + u * am + gf * B * (ag - am)
        g[free] = gf * ag
        ref_left[~free] -= 1
        spk = np.flatnonzero(v > P['vth'])
        if spk.size:
            counts[spk] += 1
            v[spk] = P['vrst']; g[spk] = 0.0
            ref_left[spk] = rfc_steps[spk]
        queue[step % delay] = spk
    return counts


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--min-syn', type=int, default=1)
    ap.add_argument('--sugar', type=float, default=200)
    ap.add_argument('--bitter', type=float, default=0)
    ap.add_argument('--seconds', type=float, default=1.0)
    ap.add_argument('--trials', type=int, default=3)
    a = ap.parse_args()
    ids, W = load(a.min_syn)
    pos = {int(r): i for i, r in enumerate(ids)}
    sugar = np.array([pos[r] for r in SUGAR_R if r in pos]); bitter = np.array([pos[r] for r in BITTER_R if r in pos])
    mn9 = pos[MN9_L]
    rates, totals = [], []
    t0 = time.time()
    for t in range(a.trials):
        c = run(W, [(sugar, a.sugar), (bitter, a.bitter)], a.seconds, seed=t)
        rates.append(c[mn9] / a.seconds); totals.append(int(c.sum()))
    print(f'min_syn={a.min_syn} edges={W.nnz:,} sugar={a.sugar}Hz bitter={a.bitter}Hz '
          f'MN9 rate={np.mean(rates):.1f}±{np.std(rates):.1f} Hz  total spikes/trial={np.mean(totals):,.0f} '
          f'active neurons≈{int(np.mean([0]))}  ({time.time() - t0:.0f}s)')
