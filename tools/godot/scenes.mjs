/**
 * Staged moments for look.mjs: `--run=tools/godot/scenes.mjs [--only=mining,fight]`. Each is set up from the page's
 * console handles, the way the trailer does it: a world with the story over, the player's ship as given, foes as given.
 */
const C = (x, y, type, mk) => ({ x, y, type, ...(mk ? { mk } : {}) });
const START = [C(0, 0, 'core'), C(1, 0, 'miner'), C(-1, 0, 'cargo'), C(0, -1, 'hull'), C(0, 1, 'hull')];
const RAIDER = [...START, C(-1, -1, 'thruster'), C(-1, 1, 'thruster'), C(1, -1, 'blaster'), C(1, 1, 'blaster'), C(-2, 0, 'reactor'), C(0, -2, 'shield'), C(0, 2, 'hull'), C(-1, -2, 'thruster'), C(-1, 2, 'thruster')];
const WARSHIP = [
  ...START, C(-1, -1, 'thruster'), C(-1, 1, 'thruster'), C(-2, 0, 'reactor'), C(1, -1, 'lance', 3), C(1, 1, 'prism', 2), C(0, -2, 'shield'), C(0, 2, 'shield'), C(2, 0, 'gauss', 3),
  C(-2, -1, 'thruster'), C(-2, 1, 'thruster'), C(-3, 0, 'reactor'), C(2, -1, 'blaster'), C(2, 1, 'swarm'), C(-3, -1, 'reactor'), C(-3, 1, 'reactor'),
  C(-1, -2, 'pointdef'), C(-1, 2, 'pointdef'), C(1, -2, 'armor'), C(1, 2, 'armor'), C(2, -2, 'armor'), C(2, 2, 'armor'), C(3, 0, 'armor'),
];
/** Code for the page: a fresh world with the first act's early quests done, and the player's ship at a place. */
const world = (layout, x, y, angle = 0) => `
  localStorage.removeItem('driftborn.preview.save');
  game.newGame();
  for (let i = 0; i < 200 && game.ui.dialogue.active; i++) game.ui.dialogue.advance();
  game.quests.load(['m1_wake', 'm2_thrusters', 'm3_arms', 'm4_scouts', 'm5_haven', 'm6_ore', 'm7_reavers'].map((id) => ({ id, progress: [99], status: 'complete' })));
  for (let i = 0; i < 200 && game.ui.dialogue.active; i++) game.ui.dialogue.advance();
  game.ui.show('none');
  const p = game.player;
  p.setModules(${JSON.stringify(layout)});
  p.pos = { x: ${x}, y: ${y} }; p.vel = { x: 0, y: 0 }; p.angle = ${angle}; game.camera.pos = { x: ${x}, y: ${y} };
  window.foe = (t, f, dx, dy, a = 0) => { const s = spawnShip(game, t, f, { x: p.pos.x + dx, y: p.pos.y + dy }, f === 'rust' ? 'husk' : f === 'cartographers' ? 'sentinel' : 'raider'); s.angle = a; s.ai.target = p; s.ai.aggroRange = 2400; s.ai.holdFor = null; return s; };
  window.auto = (f) => { clearInterval(window.__auto); window.__auto = setInterval(f, 16); };
  window.nearest = () => game.ships.filter((s) => !s.dead && !s.isPlayer && game.rep.hostile('player', s.faction)).sort((a, b) => Math.hypot(a.pos.x - p.pos.x, a.pos.y - p.pos.y) - Math.hypot(b.pos.x - p.pos.x, b.pos.y - p.pos.y))[0];
  window.shoot = () => { const f = nearest(); if (f && !p.dead) { p.aim = f.pos; p.aimAt = game.time; game.fire({ x: f.pos.x + f.vel.x * 0.35, y: f.pos.y + f.vel.y * 0.35 }, f.pos); } };
`;
/** The nearest rock of a kind, and the ship beside it, facing it. */
const beside = (kind) => `
  const r = game.rocks.filter((r) => r.kind === '${kind}' && r.baseRadius > 34).sort((a, b) => Math.hypot(a.pos.x - p.pos.x, a.pos.y - p.pos.y) - Math.hypot(b.pos.x - p.pos.x, b.pos.y - p.pos.y))[0];
  p.pos = { x: r.pos.x - r.radius - 95, y: r.pos.y + 10 }; game.camera.pos = { ...p.pos }; p.angle = 0;
  auto(() => { if (!r.dead) game.playerMine(0.016, r.pos); });
  return r.kind + ' ' + r.id;
`;
/** The nearest place of a kind out in the Deep, a little off its middle. */
const near = (kind, dx, dy, nth = 0) => `${world(WARSHIP, 14000, 9000, -1.2)}
  const site = sitesNear(p.pos, 60000).filter((s) => s.kind === '${kind}').sort((a, b) => Math.hypot(a.pos.x - p.pos.x, a.pos.y - p.pos.y) - Math.hypot(b.pos.x - p.pos.x, b.pos.y - p.pos.y))[${nth}];
  p.pos = { x: site.pos.x + ${dx}, y: site.pos.y + ${dy} }; game.camera.pos = { ...p.pos };
  auto(() => { p.vel.x *= 0.9; p.vel.y *= 0.9; });
  return site.id + ' ' + site.region.name + ' (' + site.region.biome + ', tier ' + site.tier + ')';
`;
const all = [
  { name: 'mining', seconds: 2.4, set: world(START, 3200, 1200) + beside('asteroid') },
  { name: 'crystal', seconds: 2.4, set: world(START, 3200, 1200) + beside('crystal') },
  { name: 'wreck', seconds: 2.4, set: world(START, -3200, 2400) + beside('wreck') },
  { name: 'fight', seconds: 2.2, set: `${world(RAIDER, -1500, 900)} foe('reaver_raider', 'reavers', 330, -60, 3); foe('reaver_scout', 'reavers', 260, 170, 3.6); auto(shoot);` },
  { name: 'fight2', seconds: 2.5, set: '' },
  { name: 'guns', seconds: 1.3, set: `${world(WARSHIP, -1500, 900)} for (const [i, t] of ['reaver_raider', 'reaver_brute', 'reaver_raider'].entries()) foe(t, 'reavers', 360, -210 + 210 * i, 3); auto(shoot);` },
  { name: 'guns2', seconds: 1.6, set: '' },
  { name: 'rust', seconds: 2.5, set: `${world(WARSHIP, -4400, -3800)} foe('rust_husk', 'rust', 300, -90, 3); foe('rust_mite', 'rust', 210, 120, 3); auto(shoot);` },
  { name: 'haven', seconds: 1.5, set: world(RAIDER, 1600, -330, -1.5) },
  { name: 'gallows', seconds: 1.5, set: world(RAIDER, 5200, 3700, -1.5) },
  { name: 'well', seconds: 1.5, set: near('well', 190, 120) },
  { name: 'storm', seconds: 2.5, set: near('storm', 260, 150) },
  { name: 'beacon', seconds: 2.5, set: near('beacon', 170, 60) },
  { name: 'outpost', seconds: 1.5, set: near('outpost', -20, 215) },
  { name: 'outpost2', seconds: 1.5, set: near('outpost', -20, 215, 1) },
  { name: 'hollow', seconds: 1.5, set: world(WARSHIP, -4600, -3600, -1.5) },
  { name: 'sky1', seconds: 1.5, set: near('lode', 100, 200) },
  { name: 'sky2', seconds: 1.5, set: near('lode', 100, 200, 2) },
  { name: 'sky3', seconds: 1.5, set: near('lode', 100, 200, 4) },
  { name: 'build', seconds: 1, set: `${world(RAIDER, 1600, -330, -1.5)} game.cargo.scrap = 400; game.ui.show('build');` },
];
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
export default only ? all.filter((s) => only.some((o) => s.name.startsWith(o))) : all;
