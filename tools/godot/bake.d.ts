/** shipArt.ts as bake.mjs serves it to the baker: same code, with its private art tables exported. */
declare module '*shipArt.ts?bake' {
  export const PALETTES: Record<string, Record<string, unknown>>;
  export const MODULE_ART: Record<string, (...a: unknown[]) => void>;
  export const headCache: Map<string, unknown>;
  export function turretHead(type: string, style: string): unknown;
}
