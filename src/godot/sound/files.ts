import type { Clip, Clips } from './mixer';

/**
 * Fetching and decoding. The files are made by audio/port_sfx.py and audio/port_music.py; the page's build gives each a
 * name that changes with its contents, so an old copy in the browser's cache never gets in the way.
 */

/** A piece of the score: one loop in layers of the same length. */
export interface Piece {
  title: string;
  bpm: number;
  /** Beats in a bar. */
  beats: number;
  /** The file runs this far past the loop at both ends, s. */
  lead: number;
  /** The loop's length. */
  seconds: number;
  key: string;
  layers: string[];
}

const one = <T>(found: Record<string, T>): T => Object.values(found)[0];
const PACK = one(import.meta.glob<string>('../../../godot/web/sound/sfx.json', { query: '?url', import: 'default', eager: true }));
export const PIECES = one(import.meta.glob<Record<string, Piece>>('../../../godot/web/sound/music/music.json', { import: 'default', eager: true }));
const LAYERS = Object.fromEntries(
  Object.entries(import.meta.glob<string>('../../../godot/web/sound/music/*.mp3', { query: '?url', import: 'default', eager: true })).map(([path, url]) => [path.replace(/^.*\/|\.mp3$/g, ''), url]),
);

/** Decoding needs a context, but the real one may only be made once the player has touched the page. */
function decoder(rate: number): BaseAudioContext {
  const Offline = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  try {
    return new Offline(1, 1, rate);
  } catch {
    return new Offline(1, 1, 44100);
  }
}

/** Old Safari only has the form with callbacks. */
const decode = (ctx: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> =>
  new Promise((ok, fail) => {
    const p = ctx.decodeAudioData(data, ok, fail) as Promise<AudioBuffer> | undefined;
    p?.catch(() => undefined);
  });

async function get(url: string): Promise<Response> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r;
}

function lead(buf: AudioBuffer): number {
  const d = buf.getChannelData(0), n = Math.min(d.length, buf.sampleRate * 0.12);
  for (let i = 0; i < n; i++) if (Math.abs(d[i]) > 0.004) return Math.max(0, i / buf.sampleRate - 0.001);
  return 0;
}

/** Every effect. `small`: a phone, where 32 kHz saves memory and nobody can hear the difference. */
export async function loadClips(small: boolean): Promise<Clips> {
  const pack = (await (await get(PACK)).json()) as { loops: Record<string, number>; clips: Record<string, string> };
  const ctx = decoder(small ? 32000 : 44100), clips = new Map<string, Clip[]>();
  await Promise.all(
    Object.entries(pack.clips).map(async ([key, b64]) => {
      const [name, variant] = key.split('.'), period = pack.loops[name];
      const buffer = await decode(ctx, Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);
      if (!clips.has(name)) clips.set(name, []);
      clips.get(name)![Number(variant)] = { buffer, lead: period ? 0 : lead(buffer), period };
    }),
  );
  return clips;
}

/** One layer of a piece: 14 to 19 MB of memory once decoded, so nothing is kept that isn't playing. */
export async function loadLayer(piece: string, layer: string, small: boolean): Promise<AudioBuffer> {
  return decode(decoder(small ? 32000 : 44100), await (await get(LAYERS[`${piece}_${layer}`])).arrayBuffer());
}
