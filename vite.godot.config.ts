import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, normalizePath, type Plugin } from 'vite';

/**
 * The page of the Godot version: the live game's own code, with its renderer and a few of its helpers replaced by the
 * stand-ins in src/godot/swaps/. tools/godot/build.mjs runs this after exporting the Godot project, into the same
 * folder (public/godot/).
 */
const root = dirname(fileURLToPath(import.meta.url));
const src = normalizePath(resolve(root, 'src'));
const swaps = new Map(
  Object.entries({
    'render/renderer.ts': 'renderer.ts',
    'render/rockArt.ts': 'rockArt.ts',
    'render/shipArt.ts': 'shipArt.ts',
    'render/stationArt.ts': 'stationArt.ts',
    'game/fx.ts': 'fx.ts',
    'ui/hud.ts': 'hud.ts',
    'ui/screens.ts': 'screens.ts',
    'ui/starmap.ts': 'starmap.ts',
  }).map(([from, to]) => [`${src}/${from}`, `${src}/godot/swaps/${to}`]),
);

const stand: Plugin = {
  name: 'godot-stand-ins',
  enforce: 'pre',
  async resolveId(id, importer, options) {
    if (!importer || normalizePath(importer).startsWith(`${src}/godot/swaps/`)) return null;
    const found = await this.resolve(id, importer, { ...options, skipSelf: true });
    return (found && swaps.get(normalizePath(found.id))) ?? null;
  },
  transform(code, id) {
    const file = normalizePath(id);
    // The sounds are the live game's, one folder up.
    if (file.startsWith(`${src}/audio/`)) return code.replaceAll("'audio/sfx.json'", "'../audio/sfx.json'").replaceAll('"audio/music/', '"../audio/music/');
    // The preview must never write over the live game's save.
    if (file !== `${src}/game/constants.ts`) return null;
    if (!code.includes("'driftborn.save.v1'")) throw new Error('SAVE_KEY has moved: the preview would share the live save');
    return code.replace("'driftborn.save.v1'", "'driftborn.preview.save'");
  },
};

export default defineConfig({
  root: `${src}/godot`,
  base: './',
  publicDir: false,
  plugins: [stand],
  build: {
    outDir: resolve(root, 'public/godot'),
    emptyOutDir: false,
    assetsDir: 'page',
    chunkSizeWarningLimit: 1500,
  },
});
