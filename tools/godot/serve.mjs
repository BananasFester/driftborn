/** Serves the project's public/ folder, where the Godot build lands, to the test tools. */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { ROOT } from './godot.mjs';

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.mp3': 'audio/mpeg', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json' };

/** `without`: files that match are missing. */
export async function serve({ without = null } = {}) {
  const dir = join(ROOT, 'public');
  const server = createServer((req, res) => {
    const f = join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!f.startsWith(dir) || without?.test(f) || !existsSync(f) || !statSync(f).isFile()) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' });
    createReadStream(f).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { game: `http://127.0.0.1:${server.address().port}/godot/index.html`, close: () => server.close() };
}

/** Reads --name and --name=value from the command line. */
export const option = (name, otherwise) => {
  const a = process.argv.slice(2).find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  return a === undefined ? otherwise : a.includes('=') ? a.slice(a.indexOf('=') + 1) : true;
};
