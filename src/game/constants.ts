/** World units per ship-module grid cell. */
export const CELL = 14;
/** Ships can be built out to +/- this many cells from the core. */
export const GRID_LIMIT = 5;
export const WORLD_RADIUS = 7000;
/** Fraction of velocity lost per second. Keeps flight arcade-y rather than pure Newtonian. */
export const SPACE_DRAG = 0.6;
export const MAX_SPEED = 520;
/** No construction while hostiles are within this range. */
export const BUILD_SAFE_RADIUS = 1100;
export const TRACTOR_RANGE = 200;
/** Docking range measured from a station's edge. */
export const DOCK_RANGE = 160;
/** How far the player's sensors (minimap, labels) can see ships. */
export const SENSOR_RANGE = 2600;
export const SAVE_KEY = 'driftborn.save.v1';
