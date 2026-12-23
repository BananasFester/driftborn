/** A worker for bake.ts: sculpts one sprite at a time, so that several can be made side by side. */
import { sculpt, type Runs } from './sculpt';

const me = self as unknown as { onmessage: (e: MessageEvent<{ runs: Runs; ppu: number }>) => void; postMessage(what: unknown, give?: Transferable[]): void };
me.onmessage = ({ data }) => {
  try {
    const s = sculpt(data.runs, data.ppu);
    me.postMessage(s, s.layers.map((l) => l.buffer as ArrayBuffer));
  } catch (e) {
    me.postMessage({ error: (e as Error).message });
  }
};
