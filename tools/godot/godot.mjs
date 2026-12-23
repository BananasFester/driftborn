/** Where the Godot editor binary is: $GODOT, or the copy unpacked under .godot-tools/editor/ (gitignored). */
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export function godot() {
  if (process.env.GODOT) return process.env.GODOT;
  const dir = join(ROOT, '.godot-tools/editor');
  const exe = existsSync(dir) && (readdirSync(dir).find((f) => f.includes('console')) ?? readdirSync(dir).find((f) => f.startsWith('Godot')));
  if (!exe) throw new Error('No Godot found: set GODOT, or unpack Godot 4.8 into .godot-tools/editor/');
  return join(dir, exe);
}
