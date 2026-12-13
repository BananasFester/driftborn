import { add, fromAngle } from '../core/vec';
import { rng } from '../core/rng';
import { staggerWingmen } from '../game/ai';
import { spawnGroup } from '../game/spawner';
import type { TemplateId } from '../game/templates';
import type { QuestDef } from './quests';

/**
 * ACT I — "Cold Start"
 * The player wakes aboard the wreck of the Lantern, rebuilds enough ship to move and fight,
 * finds the Miners Guild at Haven, and discovers the Rust stirring inside the Hollow.
 * See docs/DESIGN.md for the full story outline (Acts II and III are not implemented yet).
 */

const MOTH = 'MOTH';
/** Seconds the second Reaver scout in "Uninvited Guests" hangs back before joining the fight. */
const M4_WINGMAN_WAIT = 40;
const ILSA = 'Ilsa Varga';

export const ACT1_QUESTS: QuestDef[] = [
  {
    id: 'm1_wake',
    title: 'Cold Start',
    arc: 'main',
    giver: MOTH,
    summary: 'The Lantern is a wreck and so is everything around it. Cut scrap from the debris to start repairs.',
    objectives: [{ kind: 'collect', resource: 'scrap', amount: 15 }],
    intro: [
      { speaker: MOTH, text: '...reboot complete. Good morning, Captain. Or evening. The chronometer did not survive.' },
      { speaker: MOTH, text: 'Our ship, the Lantern, is now mostly a debris field. You are sitting in the part that is not.' },
      { speaker: MOTH, text: 'Life support is holding. The mining laser still works.' },
      { speaker: MOTH, text: '{mineIntro}' },
    ],
    outro: [
      { speaker: MOTH, text: 'Excellent. Scrap is the universal language out here.' },
      { speaker: MOTH, text: 'I am patching the hull with the leftovers, a little at a time. Getting shot interrupts me, so please avoid that.' },
      { speaker: MOTH, text: 'Now let us teach this hull to walk.' },
    ],
    next: ['m2_thrusters'],
  },
  {
    id: 'm2_thrusters',
    title: 'Learning to Walk',
    arc: 'main',
    giver: MOTH,
    summary: 'Maneuvering jets will not get us anywhere. Fit real thrusters.',
    objectives: [{ kind: 'build', module: 'thruster', amount: 2 }],
    intro: [
      { speaker: MOTH, text: '{buildIntro}' },
      { speaker: MOTH, text: 'Fit two thrusters. They push the ship forward, so mount them toward the stern if you have a sense of style.' },
    ],
    outro: [
      { speaker: MOTH, text: '{fly}' },
      { speaker: MOTH, text: 'Try harder than that.' },
    ],
    next: ['m3_arms'],
  },
  {
    id: 'm3_arms',
    title: 'Teeth',
    arc: 'main',
    giver: MOTH,
    summary: 'Something is sweeping the graveyard with active sensors. Build a weapon.',
    objectives: [{ kind: 'build', module: 'blaster', amount: 1 }],
    intro: [
      { speaker: MOTH, text: 'I have rebuilt a blaster schematic from the Lantern\'s memory core. Mostly. Some of the screws are guesses.' },
      { speaker: MOTH, text: 'Build one quickly. Something out there is painting us with active sensors.' },
      { speaker: MOTH, text: 'Blasters need ore. The asteroids east of the graveyard should have plenty.' },
    ],
    setup: (g) => g.unlock('blaster'),
    next: ['m4_scouts'],
  },
  {
    id: 'm4_scouts',
    title: 'Uninvited Guests',
    arc: 'main',
    giver: MOTH,
    summary: 'Reaver scouts have come to pick over the Lantern. Including us.',
    objectives: [{ kind: 'kill', faction: 'reavers', amount: 2 }],
    intro: [
      { speaker: MOTH, text: 'Two contacts, closing fast. Ashen Reaver colors. They want what is left of us.' },
      { speaker: MOTH, text: 'Only one is coming in. The other is hanging back to see how this goes. Make it go badly.' },
      { speaker: MOTH, text: '{fire}' },
    ],
    setup: (g, st) => {
      const remaining = 2 - st.progress[0];
      if (remaining <= 0) return;
      const ships = spawnGroup(g, Array(remaining).fill('reaver_scout') as TemplateId[], 'reavers', g.player.pos, 800, 950, 'raider');
      for (const s of ships) {
        s.questTag = 'm4_scouts';
        s.ai!.target = g.player;
        s.ai!.aggroRange = 2000;
      }
      // The second scout waits its turn: it joins when the first goes down, after a while, or once it's shot.
      staggerWingmen(ships, M4_WINGMAN_WAIT);
    },
    outro: [
      { speaker: MOTH, text: 'Both contacts neutralized. Your aim is better than your docking, I expect.' },
      { speaker: MOTH, text: 'I am picking up a beacon. A Miners Guild outpost called Haven. They may help us. Or rob us more politely.' },
    ],
    next: ['m5_haven'],
  },
  {
    id: 'm5_haven',
    title: 'Signal in the Dark',
    arc: 'main',
    giver: MOTH,
    summary: 'Follow the beacon to Haven Outpost. {dock} near the station to dock.',
    objectives: [{ kind: 'dock', station: 'haven' }],
    outro: [
      { speaker: ILSA, text: 'Well, look what drifted in. You\'re flying a coffin with a laser on it.' },
      { speaker: ILSA, text: 'Name\'s Ilsa Varga. I run Haven for the Guild. We don\'t do charity, but we do do work.' },
      { speaker: MOTH, text: 'She seems nice.' },
    ],
    next: ['m6_ore'],
  },
  {
    id: 'm6_ore',
    title: 'Earn Your Keep',
    arc: 'main',
    giver: ILSA,
    summary: 'Haven\'s haulers keep getting jumped. Mine ore for the Guild. Sell it at Haven when you\'re done.',
    objectives: [{ kind: 'collect', resource: 'ore', amount: 40 }],
    intro: [
      { speaker: ILSA, text: 'Our haulers keep getting jumped between here and the belts. Bring in ore. Forty units.' },
      { speaker: ILSA, text: 'Do that and the Guild will remember your name. Sell it here when you\'re done. I won\'t even skim. Much.' },
    ],
    rewards: { resources: { credits: 150 }, rep: { guild: 15 } },
    outro: [{ speaker: ILSA, text: 'Good haul. You might be worth the oxygen after all.' }],
    next: ['m7_reavers'],
  },
  {
    id: 'm7_reavers',
    title: 'Clipping Wings',
    arc: 'main',
    giver: ILSA,
    summary: 'The Reavers out of Gallows Rock are bleeding the Guild dry. Thin their numbers.',
    objectives: [{ kind: 'kill', faction: 'reavers', amount: 5 }],
    intro: [
      { speaker: ILSA, text: 'The Reavers run out of a dead moonlet called Gallows Rock, past the eastern belt.' },
      { speaker: ILSA, text: 'I\'m not asking you to storm it. Just make them bleed. Five ships.' },
      { speaker: MOTH, text: 'Note: killing Reavers will make the Reavers dislike us. I mention this for completeness.' },
      { speaker: MOTH, text: 'Also note: they hunt in pairs now. One gun will not be enough. Haven sells reactor schematics, and a reactor would power a second blaster.' },
    ],
    setup: (g) => {
      g.flags.reaverPressure = true;
    },
    rewards: { resources: { credits: 250 }, rep: { guild: 20 }, unlock: ['shield'] },
    outro: [
      { speaker: ILSA, text: 'Five fewer knives in the dark. Here, take these shield emitter specs. Guild issue. Don\'t lose them.' },
    ],
    next: ['m8_hollow'],
  },
  {
    id: 'm8_hollow',
    title: 'The Quiet Wreck',
    arc: 'main',
    giver: ILSA,
    summary: 'A Guild survey crew went silent near the Hollow, a giant wreck to the southwest. Find out why.',
    objectives: [{ kind: 'reach', poi: 'hollow' }],
    intro: [
      { speaker: ILSA, text: 'One more thing. I sent a survey crew to the Hollow. Biggest wreck in the Drift. They stopped answering two days ago.' },
      { speaker: ILSA, text: 'Go look. Carefully. And bring something with more teeth than a mining laser.' },
    ],
    onComplete: (g) => {
      g.flags.rustAwake = true;
    },
    outro: [
      { speaker: MOTH, text: 'Captain. The wreck is... moving.' },
      { speaker: MOTH, text: 'Those hulls are fused together with something metallic and alive. And they are turning toward us.' },
    ],
    next: ['m9_rust'],
  },
  {
    id: 'm9_rust',
    title: 'Rust',
    arc: 'main',
    giver: MOTH,
    summary: 'Ships wearing dead hulls are pouring out of the Hollow. Destroy them and recover a sample.',
    objectives: [{ kind: 'kill', faction: 'rust', amount: 4, poi: 'hollow' }],
    intro: [{ speaker: MOTH, text: 'They are not answering hails. They are answering with lasers.' }],
    setup: (g, st) => {
      g.flags.rustAwake = true;
      const hollow = g.poi('hollow');
      const remaining = 4 - st.progress[0];
      if (!hollow || remaining <= 0) return;
      for (let i = 0; i < remaining; i++) {
        const pos = add(hollow.pos, fromAngle(rng.range(0, Math.PI * 2), rng.range(150, 450)));
        const [s] = spawnGroup(g, ['rust_husk'], 'rust', pos, 0, 10, 'husk');
        s.questTag = 'm9_rust';
      }
    },
    outro: [
      { speaker: MOTH, text: 'Sample recovered. It is a nanite colony. It ate the survey ship and is now... wearing it.' },
      { speaker: MOTH, text: 'I would like to leave now. I would like to have left several minutes ago.' },
    ],
    next: ['m10_report'],
  },
  {
    id: 'm10_report',
    title: 'Bad News Travels',
    arc: 'main',
    giver: MOTH,
    summary: 'Tell Ilsa Varga what happened to her survey crew.',
    objectives: [{ kind: 'dock', station: 'haven' }],
    outro: [
      { speaker: ILSA, text: '...Nanites. Wearing ships. Like a hermit crab with a grudge.' },
      { speaker: ILSA, text: 'If that stuff spreads, it eats all of us. Guild, Reavers, everyone. We need allies.' },
      { speaker: ILSA, text: 'Which means you, Captain. If you\'ve earned it.' },
    ],
    next: ['m11_alliance'],
  },
  {
    id: 'm11_alliance',
    title: 'Common Cause',
    arc: 'main',
    giver: ILSA,
    summary: 'Become an ally of the Miners Guild. Mine, trade at Haven, and hunt Reavers to raise your standing.',
    objectives: [{ kind: 'reputation', faction: 'guild', amount: 50 }],
    intro: [
      { speaker: ILSA, text: 'The Guild council won\'t sign a pact with a stranger. Keep working with us: hauling, trading, hunting Reavers.' },
      { speaker: ILSA, text: 'When your standing reaches Allied, our ships will fly with yours.' },
    ],
    rewards: { unlock: ['cannon'], resources: { credits: 300 } },
    onComplete: (g) => {
      g.flags.act1Complete = true;
    },
    outro: [
      { speaker: ILSA, text: 'Welcome to the Guild, Captain. Our wardens will cover your back. Here: mass cannon specs. Make them count.' },
      { speaker: MOTH, text: 'The Rust is spreading, the Reavers are restless, and we have exactly one friend.' },
      { speaker: MOTH, text: 'End of Act I. To be continued...' },
    ],
  },
];
