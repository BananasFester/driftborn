#!/usr/bin/env node
/**
 * Renders the Driftborn trailer with headless Chrome. Needs the dev server (`npm run dev -- --port 5199`) and Chrome.
 *
 *   node tools/trailer/record.mjs stills 0 120 640   PNG stills of those frames, to out/stills (no encoding)
 *   node tools/trailer/record.mjs video              every frame through the page's H.264 encoder, and the log of
 *                                                    every sound the game played, to out/
 *   node tools/trailer/record.mjs audio              mix.py builds the soundtrack from that log, the page encodes it
 *                                                    to AAC, and the MP4 is written: out/driftborn-trailer.mp4
 *   node tools/trailer/record.mjs check [secs...]    plays the MP4 back in Chrome: duration, size, sound, a contact
 *                                                    sheet (out/contact.png) and full-size frames at those times
 *   node tools/trailer/record.mjs all                video, audio, check
 *   node tools/trailer/record.mjs eval "<js>"        evaluates in the trailer page once it's up (window.trailer, game)
 *
 * Options: --port 5199 (dev server), --chrome <path>, --python <path> (the audio pipeline's venv); for a smaller copy,
 * --size 1280x720 and --bitrate 3500000 (video), and --name driftborn-trailer-720p (the MP4 that audio, mux and check
 * write or read). The sound track doesn't depend on the picture: `mux` reuses it.
 * The page does the work: director.ts sets up shots and encodes frames; this script ferries data and writes files.
 * The MP4 is written here (one sample per chunk, moov first) so nothing beyond Chrome and Node is needed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const OUT = join(HERE, 'out');
const argv = process.argv.slice(2);
function option(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
}
const PORT = option('port', '5199');
const CHROME = option('chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const PYTHON = option('python', join(ROOT, '.audio/venv/Scripts/python.exe'));
const [OUT_W, OUT_H] = option('size', `${0}x${0}`).split('x').map(Number);
const BITRATE = Number(option('bitrate', '16000000'));
const NAME = option('name', 'driftborn-trailer');
const DEBUG_PORT = 9334;
const ORIGIN = `http://localhost:${PORT}`;
const cut = JSON.parse(readFileSync(join(HERE, 'cut.json'), 'utf8'));
const FPS = cut.fps;
const TOTAL = Math.round(cut.seconds * FPS);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------------------------------------ Chrome

/** Headless Chrome on one page, driven over the DevTools protocol. */
async function openChrome() {
  const profile = mkdtempSync(join(tmpdir(), 'driftborn-trailer-'));
  const proc = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      '--mute-audio',
      `--window-size=${cut.width},${cut.height}`,
      '--force-device-scale-factor=1',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  let targets = [];
  for (let i = 0; i < 100 && !targets.some((t) => t.type === 'page'); i++) {
    await sleep(150);
    try {
      targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json();
    } catch {
      /* not up yet */
    }
  }
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('Chrome did not start (is another instance holding the debugging port?)');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.addEventListener('open', r, { once: true });
    ws.addEventListener('error', j, { once: true });
  });
  let next = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.reject(new Error(`${m.error.message} ${m.error.data ?? ''}`));
      else p.resolve(m.result);
    } else if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) {
      console.error(`  [page ${m.params.type}]`, m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      console.error('  [page exception]', d.exception?.description ?? d.text);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++next;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  /** Evaluates an expression (awaiting a promise) and returns its value. */
  async function evaluate(expression) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  /** Calls a function defined here inside the page, with JSON-able arguments. */
  const call = (fn, ...args) => evaluate(`(${fn.toString()})(...${JSON.stringify(args)})`);
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: cut.width, height: cut.height, deviceScaleFactor: 1, mobile: false });

  async function goto(path, ready) {
    await send('Page.navigate', { url: ORIGIN + path });
    for (let i = 0; i < 600; i++) {
      await sleep(100);
      try {
        if (await evaluate(ready)) return;
      } catch {
        /* navigating */
      }
    }
    throw new Error(`${path} did not come up (is the dev server running on port ${PORT}?)`);
  }

  async function close() {
    try {
      const v = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)).json();
      const b = new WebSocket(v.webSocketDebuggerUrl);
      await new Promise((r) => b.addEventListener('open', r, { once: true }));
      b.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
      await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(5000)]);
    } catch {
      /* already gone */
    }
    ws.close();
    if (proc.exitCode === null) proc.kill();
    for (let i = 0; i < 10; i++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        break;
      } catch {
        await sleep(300);
      }
    }
  }
  return { send, evaluate, call, goto, close };
}

/** Opens the trailer page and waits for the director. */
async function openTrailer() {
  const c = await openChrome();
  await c.goto('/tools/trailer/', `typeof window.trailer === 'object'`);
  return c;
}

/** Waits for trailer.run to finish, printing progress; `each` gets every status. */
async function follow(c, total, each) {
  const t0 = Date.now();
  let last = 0;
  for (;;) {
    await sleep(400);
    const st = await c.evaluate('trailer.status()');
    if (each) await each(st);
    if (st.failure) throw new Error(`render failed: ${st.failure}`);
    if (Date.now() - last > 4000 || st.done) {
      last = Date.now();
      const s = (Date.now() - t0) / 1000;
      process.stdout.write(`  ${st.rendered}/${total} frames, ${s.toFixed(0)} s (${(st.rendered / Math.max(s, 0.1)).toFixed(1)} fps)\n`);
    }
    if (st.done) return st;
  }
}

// ------------------------------------------------------------------------------------------------ stills

async function stills(frames) {
  if (!frames.length) throw new Error('stills: which frames? (numbers, 0 to ' + (TOTAL - 1) + ')');
  const c = await openTrailer();
  try {
    const from = Math.min(...frames);
    const to = Math.max(...frames) + 1;
    await c.evaluate(`void trailer.run(${JSON.stringify({ from, to, stills: frames })})`);
    await follow(c, to - from);
    mkdirSync(join(OUT, 'stills'), { recursive: true });
    // One at a time: a few dozen 1080p PNGs at once is more than one DevTools message carries.
    for (const f of await c.evaluate('Object.keys(trailer.stills())')) {
      const url = await c.evaluate(`trailer.stills()[${f}]`);
      const file = join(OUT, 'stills', `f${String(f).padStart(4, '0')}.png`);
      writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
      console.log('  ' + file);
    }
  } finally {
    await c.close();
  }
}

// ------------------------------------------------------------------------------------------------ video

async function video() {
  const c = await openTrailer();
  const samples = [];
  const parts = [];
  let description = null;
  try {
    const size = OUT_W && OUT_H ? { width: OUT_W, height: OUT_H } : {};
    await c.evaluate(`void trailer.run(${JSON.stringify({ encode: true, bitrate: BITRATE, ...size })})`);
    const drain = async () => {
      const got = await c.evaluate('trailer.take()');
      if (got.description) description = got.description;
      for (const ch of got.chunks) {
        const data = Buffer.from(ch.b64, 'base64');
        samples.push({ ts: ch.ts, key: ch.key, size: data.length });
        parts.push(data);
      }
    };
    await follow(c, TOTAL, drain);
    await drain();
    const log = await c.evaluate('trailer.log()');
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'video.h264'), Buffer.concat(parts));
    writeFileSync(join(OUT, 'video.json'), JSON.stringify({ width: OUT_W || cut.width, height: OUT_H || cut.height, fps: FPS, description, samples }));
    writeFileSync(join(OUT, 'sounds.json'), JSON.stringify(log));
    const bytes = parts.reduce((n, p) => n + p.length, 0);
    console.log(`  ${samples.length} frames, ${(bytes / 1e6).toFixed(1)} MB of H.264, ${log.sounds.length} sounds logged`);
    if (samples.length !== TOTAL) throw new Error(`expected ${TOTAL} frames, got ${samples.length}`);
  } finally {
    await c.close();
  }
}

// ------------------------------------------------------------------------------------------------ audio

/** In the page: an AAC encoder fed planar float slices, and a decoder to measure the encoder's delay. */
function pageAudioSetup(sampleRate) {
  const w = window;
  const b64 = (u8) => {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const unb64 = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
  w.__aac = { chunks: [], description: null, error: '', left: [] };
  const enc = new AudioEncoder({
    output(chunk, meta) {
      const d = meta?.decoderConfig?.description;
      if (d) w.__aac.description = b64(new Uint8Array(d instanceof ArrayBuffer ? d : d.buffer));
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      w.__aac.chunks.push({ ts: chunk.timestamp, dur: chunk.duration, data });
    },
    error(e) {
      w.__aac.error = String(e);
    },
  });
  enc.configure({ codec: 'mp4a.40.2', sampleRate, numberOfChannels: 2, bitrate: 192000 });
  w.__aac.feed = (s, frames, timestamp) => {
    const u8 = unb64(s);
    const data = new Float32Array(u8.buffer, u8.byteOffset, frames * 2);
    w.__aac.left.push(data.slice(0, frames));
    const ad = new AudioData({ format: 'f32-planar', sampleRate, numberOfFrames: frames, numberOfChannels: 2, timestamp, data });
    enc.encode(ad);
    ad.close();
    return w.__aac.error;
  };
  w.__aac.finish = async () => {
    await enc.flush();
    return { error: w.__aac.error, count: w.__aac.chunks.length };
  };
  /** Decodes what was encoded and finds how many samples late it comes out against what went in. */
  w.__aac.delay = async () => {
    const out = [];
    const dec = new AudioDecoder({
      output(ad) {
        const ch = new Float32Array(ad.numberOfFrames);
        ad.copyTo(ch, { planeIndex: 0, format: 'f32-planar' });
        out.push(ch);
        ad.close();
      },
      error(e) {
        w.__aac.error = String(e);
      },
    });
    dec.configure({ codec: 'mp4a.40.2', sampleRate, numberOfChannels: 2, description: w.__aac.description ? unb64(w.__aac.description) : undefined });
    for (const c of w.__aac.chunks) dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: c.ts, duration: c.dur, data: c.data }));
    await dec.flush();
    const join = (parts) => {
      const n = parts.reduce((a, p) => a + p.length, 0);
      const r = new Float32Array(n);
      let o = 0;
      for (const p of parts) {
        r.set(p, o);
        o += p.length;
      }
      return r;
    };
    const a = join(w.__aac.left);
    const b = join(out);
    // The loudest stretch of the first 20 s, so the correlation has something to bite on.
    const N = 1 << 15;
    let at = 0;
    let best = 0;
    for (let s = 0; s + N < Math.min(a.length, sampleRate * 20); s += 4096) {
      let e = 0;
      for (let i = s; i < s + N; i += 8) e += a[i] * a[i];
      if (e > best) {
        best = e;
        at = s;
      }
    }
    let lag = 0;
    let top = -Infinity;
    for (let l = 0; l <= 4096; l++) {
      let sum = 0;
      for (let i = at; i < at + N; i++) sum += a[i] * (b[i + l] ?? 0);
      if (sum > top) {
        top = sum;
        lag = l;
      }
    }
    return { lag, decoded: b.length, input: a.length, firstTs: w.__aac.chunks[0]?.ts, firstDur: w.__aac.chunks[0]?.dur };
  };
  w.__aac.take = () => ({
    description: w.__aac.description,
    chunks: w.__aac.chunks.map((c) => ({ ts: c.ts, dur: c.dur, b64: b64(c.data) })),
  });
  return true;
}

/** Encodes out/mix.f32 (interleaved stereo float) to AAC in the page, shifted `shift` samples earlier. */
async function encodeAac(c, pcm, rate, shift) {
  await c.call(pageAudioSetup, rate);
  const frames = pcm.length / 2;
  const slice = rate; // one second per call
  for (let s = 0; s < frames; s += slice) {
    const n = Math.min(slice, frames - s);
    const planar = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const k = s + i + shift;
      planar[i] = k < frames ? pcm[k * 2] : 0;
      planar[n + i] = k < frames ? pcm[k * 2 + 1] : 0;
    }
    const b = Buffer.from(planar.buffer).toString('base64');
    const err = await c.evaluate(`window.__aac.feed(${JSON.stringify(b)}, ${n}, ${Math.round((s * 1e6) / rate)})`);
    if (err) throw new Error('AAC encoder: ' + err);
  }
  const fin = await c.evaluate('window.__aac.finish()');
  if (fin.error) throw new Error('AAC encoder: ' + fin.error);
}

async function audio() {
  if (!existsSync(join(OUT, 'sounds.json'))) throw new Error('no out/sounds.json: render the video first');
  console.log('mixing the soundtrack (mix.py)');
  const py = spawnSync(PYTHON, ['-I', join(HERE, 'mix.py')], { cwd: ROOT, stdio: 'inherit' });
  if (py.status !== 0) throw new Error('mix.py failed');
  const meta = JSON.parse(readFileSync(join(OUT, 'mix.json'), 'utf8'));
  const raw = readFileSync(join(OUT, 'mix.f32'));
  const pcm = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
  const c = await openChrome();
  try {
    await c.goto('/tools/trailer/cut.json', `typeof AudioEncoder === 'function'`);
    // AAC comes out of the decoder a little late (the encoder's priming); measure it, then encode early by that much.
    await encodeAac(c, pcm, meta.rate, 0);
    const probe = await c.evaluate('window.__aac.delay()');
    console.log(`  AAC delay ${probe.lag} samples (first chunk ts ${probe.firstTs}, ${probe.decoded} decoded of ${probe.input})`);
    await encodeAac(c, pcm, meta.rate, probe.lag);
    const check = await c.evaluate('window.__aac.delay()');
    console.log(`  after compensation: ${check.lag} samples`);
    const got = await c.evaluate('window.__aac.take()');
    const samples = [];
    const parts = [];
    for (const ch of got.chunks) {
      const data = Buffer.from(ch.b64, 'base64');
      samples.push({ ts: ch.ts, dur: ch.dur, size: data.length });
      parts.push(data);
    }
    writeFileSync(join(OUT, 'audio.aac'), Buffer.concat(parts));
    writeFileSync(join(OUT, 'audio.json'), JSON.stringify({ rate: meta.rate, channels: 2, description: got.description, samples }));
    console.log(`  ${samples.length} AAC frames`);
  } finally {
    await c.close();
  }
  mux();
}

// ------------------------------------------------------------------------------------------------ MP4

const u8 = (n) => Buffer.from([n & 255]);
const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n & 0xffff);
  return b;
};
const u24 = (n) => Buffer.from([(n >> 16) & 255, (n >> 8) & 255, n & 255]);
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
};
const zeros = (n) => Buffer.alloc(n);
function box(type, ...parts) {
  const body = Buffer.concat(parts.flat(Infinity));
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]);
}
const fullBox = (type, version, flags, ...parts) => box(type, u32((version << 24) | flags), ...parts);
const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].map(u32);
/** An MPEG-4 descriptor: tag, length, body. */
function descriptor(tag, ...parts) {
  const body = Buffer.concat(parts.flat(Infinity));
  return Buffer.concat([u8(tag), u8(0x80), u8(0x80), u8(0x80), u8(body.length), body]);
}
/** Run-length table of sample durations. */
function stts(durations) {
  const runs = [];
  for (const d of durations) {
    if (runs.length && runs[runs.length - 1][1] === d) runs[runs.length - 1][0]++;
    else runs.push([1, d]);
  }
  return fullBox('stts', 0, 0, u32(runs.length), runs.map(([n, d]) => [u32(n), u32(d)]));
}

function track({ id, kind, timescale, durations, sizes, offsets, keys, entry, movieDuration, width = 0, height = 0 }) {
  const total = durations.reduce((a, b) => a + b, 0);
  const media = [
    fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(total), u16(0x55c4), u16(0)),
    fullBox('hdlr', 0, 0, u32(0), Buffer.from(kind === 'video' ? 'vide' : 'soun'), zeros(12), Buffer.from(kind === 'video' ? 'VideoHandler\0' : 'SoundHandler\0')),
    box(
      'minf',
      kind === 'video' ? fullBox('vmhd', 0, 1, zeros(8)) : fullBox('smhd', 0, 0, zeros(4)),
      box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))),
      box(
        'stbl',
        fullBox('stsd', 0, 0, u32(1), entry),
        stts(durations),
        keys ? fullBox('stss', 0, 0, u32(keys.length), keys.map((k) => u32(k))) : [],
        fullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1)),
        fullBox('stsz', 0, 0, u32(0), u32(sizes.length), sizes.map(u32)),
        fullBox('stco', 0, 0, u32(offsets.length), offsets.map(u32)),
      ),
    ),
  ];
  const w = kind === 'video' ? width : 0;
  const h = kind === 'video' ? height : 0;
  return box(
    'trak',
    fullBox('tkhd', 0, 3, u32(0), u32(0), u32(id), u32(0), u32(movieDuration), zeros(8), u16(0), u16(0), u16(kind === 'audio' ? 0x0100 : 0), u16(0), MATRIX, u32(w * 65536), u32(h * 65536)),
    box('mdia', media),
  );
}

function mux() {
  const v = JSON.parse(readFileSync(join(OUT, 'video.json'), 'utf8'));
  const a = JSON.parse(readFileSync(join(OUT, 'audio.json'), 'utf8'));
  const vData = readFileSync(join(OUT, 'video.h264'));
  const aData = readFileSync(join(OUT, 'audio.aac'));
  const VTS = FPS * 1000;
  // Video: presentation order must be decode order (no B-frames from WebCodecs); timestamps are frame-exact.
  const vts = v.samples.map((s) => Math.round((s.ts * VTS) / 1e6));
  for (let i = 1; i < vts.length; i++) if (vts[i] <= vts[i - 1]) throw new Error('video frames out of order (B-frames?): ' + i);
  if (vts[0] !== 0) throw new Error('video does not start at 0');
  const vDur = vts.map((t, i) => (i + 1 < vts.length ? vts[i + 1] - t : 1000));
  const aDur = a.samples.map(() => 1024);
  // Interleave the two tracks in time order, half a second at a time, as players read them.
  const order = [];
  let vi = 0;
  let ai = 0;
  let vOff = 0;
  let aOff = 0;
  const vPos = [];
  const aPos = [];
  for (let k = 0; vi < v.samples.length || ai < a.samples.length; k++) {
    const until = (k + 1) * 0.5;
    for (; vi < v.samples.length && vts[vi] / VTS < until; vi++) {
      order.push(['v', vi, vOff]);
      vOff += v.samples[vi].size;
    }
    for (; ai < a.samples.length && (ai * 1024) / a.rate < until; ai++) {
      order.push(['a', ai, aOff]);
      aOff += a.samples[ai].size;
    }
  }
  const movieMs = Math.round(Math.max(vts.length * 1000 / VTS, (a.samples.length * 1024) / a.rate) * 1000);
  const avcC = Buffer.from(v.description, 'base64');
  const asc = a.description ? Buffer.from(a.description, 'base64') : Buffer.from([0x12, 0x10]);
  const avgBits = Math.round((aData.length * 8) / ((a.samples.length * 1024) / a.rate));
  const name = Buffer.alloc(32);
  name.write('\x0aDriftborn ', 0, 'latin1');
  const videoEntry = box(
    'avc1',
    zeros(6),
    u16(1),
    zeros(16),
    u16(v.width),
    u16(v.height),
    u32(0x00480000),
    u32(0x00480000),
    u32(0),
    u16(1),
    name,
    u16(0x0018),
    u16(0xffff),
    box('avcC', avcC),
    box('pasp', u32(1), u32(1)),
  );
  const audioEntry = box(
    'mp4a',
    zeros(6),
    u16(1),
    zeros(8),
    u16(2),
    u16(16),
    u16(0),
    u16(0),
    u32(a.rate * 65536),
    fullBox(
      'esds',
      0,
      0,
      descriptor(0x03, u16(2), u8(0), descriptor(0x04, u8(0x40), u8(0x15), u24(0), u32(avgBits * 2), u32(avgBits), descriptor(0x05, asc)), descriptor(0x06, u8(0x02))),
    ),
  );
  const ftyp = box('ftyp', Buffer.from('isom'), u32(0x200), Buffer.from('isomiso2avc1mp41'));
  const build = (vOffsets, aOffsets) =>
    box(
      'moov',
      fullBox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(movieMs), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(3)),
      track({ id: 1, kind: 'video', timescale: VTS, durations: vDur, sizes: v.samples.map((s) => s.size), offsets: vOffsets, keys: v.samples.flatMap((s, i) => (s.key ? [i + 1] : [])), entry: videoEntry, movieDuration: movieMs, width: v.width, height: v.height }),
      track({ id: 2, kind: 'audio', timescale: a.rate, durations: aDur, sizes: a.samples.map((s) => s.size), offsets: aOffsets, entry: audioEntry, movieDuration: movieMs }),
    );
  // Offsets depend on where mdat starts, which depends on the size of moov: size it with placeholders first.
  const placeholder = build(v.samples.map(() => 0), a.samples.map(() => 0));
  const base = ftyp.length + placeholder.length + 8;
  const vOffsets = new Array(v.samples.length);
  const aOffsets = new Array(a.samples.length);
  const pieces = [];
  let at = base;
  const vStart = [];
  const aStart = [];
  for (let i = 0, o = 0; i < v.samples.length; i++) (vStart[i] = o), (o += v.samples[i].size);
  for (let i = 0, o = 0; i < a.samples.length; i++) (aStart[i] = o), (o += a.samples[i].size);
  for (const [kind, i] of order) {
    if (kind === 'v') {
      vOffsets[i] = at;
      pieces.push(vData.subarray(vStart[i], vStart[i] + v.samples[i].size));
      at += v.samples[i].size;
    } else {
      aOffsets[i] = at;
      pieces.push(aData.subarray(aStart[i], aStart[i] + a.samples[i].size));
      at += a.samples[i].size;
    }
  }
  void vPos;
  void aPos;
  const moov = build(vOffsets, aOffsets);
  if (moov.length !== placeholder.length) throw new Error('moov changed size');
  const mdatBody = Buffer.concat(pieces);
  const file = Buffer.concat([ftyp, moov, u32(mdatBody.length + 8), Buffer.from('mdat'), mdatBody]);
  const path = join(OUT, `${NAME}.mp4`);
  writeFileSync(path, file);
  console.log(`  ${path}: ${(file.length / 1e6).toFixed(1)} MB, ${(movieMs / 1000).toFixed(2)} s`);
}

// ------------------------------------------------------------------------------------------------ check

/** In the page: plays the MP4 back, reports what the browser sees, and draws a contact sheet. */
async function pageCheck(url, times, full) {
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.src = url;
  await new Promise((r, j) => {
    v.onloadeddata = r;
    v.onerror = () => j(new Error('video error ' + (v.error && v.error.message)));
  });
  const W = 320;
  const H = 180;
  const cols = 6;
  const sheet = document.createElement('canvas');
  sheet.width = W * cols;
  sheet.height = H * Math.ceil(times.length / cols);
  const g = sheet.getContext('2d');
  for (let i = 0; i < times.length; i++) {
    v.currentTime = times[i];
    await new Promise((r) => (v.onseeked = r));
    g.drawImage(v, (i % cols) * W, Math.floor(i / cols) * H, W, H);
    g.fillStyle = 'rgba(0,0,0,.6)';
    g.fillRect((i % cols) * W, Math.floor(i / cols) * H, 54, 18);
    g.fillStyle = '#fff';
    g.font = '12px sans-serif';
    g.fillText(times[i].toFixed(1) + ' s', (i % cols) * W + 5, Math.floor(i / cols) * H + 13);
  }
  // Full-size frames, to judge the encoding.
  const frames = {};
  const big = document.createElement('canvas');
  big.width = v.videoWidth;
  big.height = v.videoHeight;
  for (const t of full) {
    v.currentTime = t;
    await new Promise((r) => (v.onseeked = r));
    big.getContext('2d').drawImage(v, 0, 0);
    frames[t] = big.toDataURL('image/png');
  }
  // The sound track, decoded the way the browser plays it: length and level per second.
  const buf = await new AudioContext().decodeAudioData(await (await fetch(url)).arrayBuffer());
  const ch = buf.getChannelData(0);
  const rms = [];
  for (let s = 0; s + buf.sampleRate <= ch.length; s += buf.sampleRate) {
    let e = 0;
    for (let i = s; i < s + buf.sampleRate; i++) e += ch[i] * ch[i];
    rms.push(Math.round(10 * Math.log10(e / buf.sampleRate + 1e-12)));
  }
  let peak = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) for (const x of buf.getChannelData(c)) peak = Math.max(peak, Math.abs(x));
  return {
    duration: v.duration,
    width: v.videoWidth,
    height: v.videoHeight,
    decodedFrames: v.getVideoPlaybackQuality?.().totalVideoFrames,
    audio: { duration: buf.duration, rate: buf.sampleRate, channels: buf.numberOfChannels, peakDb: +(20 * Math.log10(peak)).toFixed(2), rmsDbPerSecond: rms },
    sheet: sheet.toDataURL('image/png'),
    frames,
  };
}

async function check() {
  const c = await openChrome();
  try {
    await c.goto('/tools/trailer/cut.json', 'true');
    const times = Array.from({ length: 30 }, (_, i) => +(1 + i * 2).toFixed(1));
    const full = rest.map(Number).filter((n) => n >= 0 && n < cut.seconds);
    const r = await c.call(pageCheck, `/tools/trailer/out/${NAME}.mp4?${Date.now()}`, times, full);
    writeFileSync(join(OUT, 'contact.png'), Buffer.from(r.sheet.split(',')[1], 'base64'));
    for (const [t, url] of Object.entries(r.frames)) {
      const file = join(OUT, `frame-${t}s.png`);
      writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
      console.log('  ' + file);
    }
    delete r.sheet;
    delete r.frames;
    console.log(JSON.stringify(r, null, 1));
    console.log('  ' + join(OUT, 'contact.png'));
  } finally {
    await c.close();
  }
}

// ------------------------------------------------------------------------------------------------ main

const [command, ...rest] = argv;
const commands = {
  stills: () => stills(rest.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < TOTAL)),
  video,
  audio,
  mux: async () => mux(),
  check,
  all: async () => {
    await video();
    await audio();
    await check();
  },
  eval: async () => {
    const c = await openTrailer();
    try {
      console.log(JSON.stringify(await c.evaluate(rest.join(' ')), null, 1));
    } finally {
      await c.close();
    }
  },
};
if (!commands[command]) {
  console.log('usage: node tools/trailer/record.mjs stills <frames...> | video | audio | mux | check | all | eval "<js>"');
  process.exit(1);
}
commands[command]().catch((e) => {
  console.error(e);
  process.exit(1);
});
