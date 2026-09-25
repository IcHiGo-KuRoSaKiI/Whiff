/**
 * Web Worker that runs the whole-brain LIF model (whole-brain.ts) off the main
 * thread. Protocol: BrainRequest in, BrainReply out (whole-brain-types.ts).
 *
 *   const worker = new Worker(new URL('./simulation/whole-brain.worker.ts', import.meta.url), { type: 'module' });
 *   worker.postMessage({ type: 'init', base: '/brain/' });   // -> 'ready'
 *   worker.postMessage({ type: 'input', group: 'sugarR', hz: 200 });
 *   worker.postMessage({ type: 'step', ms: 100 });          // -> 'activity'
 *
 * 'step' replies carry the spiked-index buffer as a transfer (no copy).
 * Requests before 'ready' (other than 'init') are answered with 'error'.
 */

import type { BrainMeta, BrainReply, BrainRequest } from './whole-brain-types';
import { decodeWiring, WholeBrain } from './whole-brain';

/** The slice of DedicatedWorkerGlobalScope we use (the project compiles against the DOM lib). */
interface WorkerScope {
  onmessage: ((ev: MessageEvent<BrainRequest>) => void) | null;
  postMessage(message: BrainReply, options?: { transfer?: Transferable[] }): void;
}
const scope = self as unknown as WorkerScope;

let brain: WholeBrain | null = null;
let loading: Promise<void> | null = null;

const reply = (msg: BrainReply, transfer?: Transferable[]) => scope.postMessage(msg, transfer ? { transfer } : undefined);
const fail = (err: unknown) => reply({ type: 'error', message: err instanceof Error ? err.message : String(err) });

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`whole brain: ${url} -> HTTP ${res.status}`);
  return res;
}

/**
 * The wiring ships twice: brain-783.bin.gz (7.1 MB, gzip -9) and brain-783.bin (8.7 MB).
 * Static hosts don't compress unknown binary types, so fetch the .gz and unpack it here
 * with DecompressionStream. If the host already unpacked it (Content-Encoding: gzip) the
 * bytes start with 'WFB1' and are used as they are; with no DecompressionStream, or if
 * anything goes wrong, fall back to the raw .bin.
 */
async function fetchWiring(root: string): Promise<ArrayBuffer> {
  if (typeof DecompressionStream === 'function') {
    try {
      const buf = await (await fetchOk(`${root}brain-783.bin.gz`)).arrayBuffer();
      const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
      if (head[0] === 0x1f && head[1] === 0x8b) {
        return await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      }
      if (String.fromCharCode(...head) === 'WFB1') return buf;
    } catch { /* fall through to the raw file */ }
  }
  return (await fetchOk(`${root}brain-783.bin`)).arrayBuffer();
}

async function init(base: string): Promise<void> {
  const t0 = performance.now();
  const root = base.endsWith('/') ? base : `${base}/`;
  const [metaRes, bin] = await Promise.all([fetchOk(`${root}brain-783.json`), fetchWiring(root)]);
  const meta = (await metaRes.json()) as BrainMeta;
  const wiring = decodeWiring(bin);
  brain = new WholeBrain(wiring, meta);
  reply({ type: 'ready', meta, loadMs: performance.now() - t0 });
}

scope.onmessage = (ev) => {
  const msg = ev.data;
  try {
    if (msg.type === 'init') {
      // A second init while loading (or after) is harmless: it just reloads.
      loading = init(msg.base).catch(fail).finally(() => { loading = null; });
      return;
    }
    if (!brain) {
      fail(loading ? `whole brain: '${msg.type}' before the brain finished loading` : `whole brain: '${msg.type}' before 'init'`);
      return;
    }
    switch (msg.type) {
      case 'input':
        brain.setInput(msg.group, msg.hz);
        break;
      case 'step': {
        const t0 = performance.now();
        const activity = brain.step(msg.ms);
        reply({ type: 'activity', activity, computeMs: performance.now() - t0 }, [activity.spiked.buffer]);
        break;
      }
      case 'reset':
        brain.reset();
        break;
      default:
        fail(`whole brain: unknown request ${JSON.stringify(msg)}`);
    }
  } catch (err) {
    fail(err);
  }
};
