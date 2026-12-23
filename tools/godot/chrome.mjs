/**
 * Headless Chrome over the DevTools protocol, for baking art in a page and for testing the Godot web build.
 * Nothing beyond Node (24+) and an installed Chrome is needed.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Opens one page. `dpr` and `touch` imitate a phone; `cpu` slows the page's scripts by that factor. */
export async function openChrome({ url, width = 1280, height = 720, dpr = 1, touch = false, cpu = 1, sound = false, software = false }) {
  const profile = mkdtempSync(join(tmpdir(), 'driftborn-godot-'));
  const proc = spawn(
    CHROME,
    [
      '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
      '--hide-scrollbars', '--mute-audio', `--window-size=${width},${height}`, `--use-angle=${software ? 'swiftshader' : 'd3d11'}`, ...(software ? ['--enable-unsafe-swiftshader'] : []), '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      ...(sound ? ['--autoplay-policy=no-user-gesture-required'] : []), 'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  await sleep(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0].trim();
  const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let id = 0;
  const waiting = new Map(), ears = new Map();
  const logs = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) {
      const w = waiting.get(d.id);
      waiting.delete(d.id);
      if (d.error) w.fail(new Error(`${w.method}: ${d.error.message}`));
      else w.ok(d.result);
    } else if (d.method === 'Runtime.consoleAPICalled') {
      logs.push(`[${d.params.type}] ${d.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    } else if (d.method === 'Runtime.exceptionThrown') {
      const e = d.params.exceptionDetails;
      logs.push(`[exception] ${e.exception?.description ?? e.text}`);
    } else if (d.method === 'Log.entryAdded') logs.push(`[${d.params.entry.level}] ${d.params.entry.text} ${d.params.entry.url ?? ''}`);
    else ears.get(d.method)?.(d.params);
  };
  // Chrome can drop the connection before answering (always possible for Browser.close): nothing may wait for ever.
  ws.onclose = () => {
    for (const w of waiting.values()) w.fail(new Error(`${w.method}: Chrome closed the connection`));
    waiting.clear();
  };
  const send = (method, params = {}) => new Promise((ok, fail) => {
    if (ws.readyState !== WebSocket.OPEN) return fail(new Error(`${method}: Chrome is gone`));
    waiting.set(++id, { ok, fail, method });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await Promise.all([send('Runtime.enable'), send('Page.enable'), send('Log.enable')]);
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: touch });
  if (touch) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  if (cpu > 1) await send('Emulation.setCPUThrottlingRate', { rate: cpu });
  if (url) await send('Page.navigate', { url });
  return {
    send,
    logs,
    /** Calls `f` with every DevTools event of one kind. */
    on: (method, f) => ears.set(method, f),
    async evaluate(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    /** Waits for an expression to be true; gives up early if a log line matches `fatal`. */
    async until(expression, ms = 30000, fatal = null) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await this.evaluate(expression).catch(() => false)) return true;
        if (fatal && logs.some((l) => fatal.test(l))) break;
        await sleep(100);
      }
      const where = await this.evaluate('`${location.href} (${document.readyState})`').catch((e) => e.message);
      throw new Error(`gave up waiting for ${expression}\n  page: ${where}\n${logs.slice(-20).join('\n')}`);
    },
    async screenshot() {
      return Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
    },
    async close() {
      await send('Browser.close').catch(() => undefined);
      ws.close();
      for (let i = 0; i < 20 && proc.exitCode === null; i++) await sleep(100);
      if (proc.exitCode === null) proc.kill();
      await sleep(200);
      try { rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); } catch { /* Chrome is still letting go of it: Windows clears the temp folder */ }
    },
  };
}
