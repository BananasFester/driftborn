/**
 * Logs recovered from derelicts in the Deep. Each derelict gives up the next log the player hasn't read whose
 * `minTier` it meets, so the story comes out in order however the player wanders. Three threads run through them:
 * the Lantern's convoy and its sealed cargo, the Cartographers who left beacons everywhere, and where the Rust
 * really comes from. Original writing; keep it that way.
 */

export interface LoreLog {
  id: string;
  /** Shortest distance tier a derelict must be at to hold this log. */
  minTier: number;
  title: string;
  /** Who recorded it. */
  from: string;
  text: string;
  /** MOTH's reaction, shown after the log. */
  moth: string;
}

export const LOGS: LoreLog[] = [
  {
    id: 'bell-1',
    minTier: 1,
    title: 'Convoy manifest, partial',
    from: 'Hauler Morning Bell',
    text: 'Convoy of six under the Lantern\'s lead. Bulk scrap, refinery parts, eleven passengers. One sealed container, Meridian Underwriters seal, loaded by their own crew at night. Do not open, do not scan, do not log. Logging it anyway.',
    moth: 'The Morning Bell was third in line behind us. I remember her captain humming. I do not remember a sealed container.',
  },
  {
    id: 'prospector-1',
    minTier: 1,
    title: 'Claim notice',
    from: 'Prospector Hal Ruddick',
    text: 'This rock is claimed by Hal Ruddick and his good dog Biscuit. Anybody cutting here without my say answers to the Guild. (The Guild says they don\'t come out this far. The Guild can come out this far and tell me that to my face.)',
    moth: 'There is a dog-sized pressure suit in the airlock. I am choosing not to think about it.',
  },
  {
    id: 'cart-1',
    minTier: 1,
    title: 'Survey note: the beacons',
    from: 'Guild surveyor Ines Okafor',
    text: 'Found another one of the old beacons. Nobody built it. Not the Guild, not the old colonial boards, nobody with a name. It transmits coordinates in a number system we had to guess at, and every coordinate it gives us is real. Something charted this space before we came. We\'re calling them the Cartographers until someone gives us a better word.',
    moth: 'If the beacons know where everything is, Captain, it would be rude not to ask them.',
  },
  {
    id: 'bell-2',
    minTier: 1,
    title: 'Distress call, unsent',
    from: 'Hauler Morning Bell',
    text: 'The Lantern is gone. Lights out all at once, no fire, no breakup. Just dark. Then the other ships started drifting toward her like she was pulling them. We burned everything we had to get clear. Nobody is answering. Bell out.',
    moth: 'She saw it happen. I was there and I did not. My logs from that hour are... missing. Not damaged. Missing.',
  },
  {
    id: 'reaver-1',
    minTier: 1,
    title: 'Ledger page',
    from: 'Reaver quartermaster, unsigned',
    text: 'Gallows Rock was a Guild mine before it was ours. They worked it dry and left two hundred people on it with no way home. We are not pirates. We are the bill coming due. Rations: short again. Morale: fine, because I lie about the rations.',
    moth: 'I find I like this quartermaster more than I would like to.',
  },
  {
    id: 'wayfarer-1',
    minTier: 1,
    title: 'Letter, never delivered',
    from: 'Wayfarer Tamsin Pell',
    text: 'Dear Ma. The lamps are lit and the tomatoes are doing better than I am. Out here nobody owns you. Out here nobody comes for you either. I think I like it. If a ship ever brings this, give them supper. They came a long way.',
    moth: 'Noted for the record: we owe someone\'s mother supper.',
  },
  {
    id: 'bell-3',
    minTier: 2,
    title: 'Cargo hold, sealed',
    from: 'Hauler Morning Bell',
    text: 'The container came loose in the burn. I went down to strap it. It\'s warm, Ines. It\'s warm and it ticks, like a hull cooling, except it\'s been ticking for three days. There\'s rust on the deck around it. Fresh rust. On a vacuum-sealed deck.',
    moth: 'Captain, I would like to turn around now. That was not a joke. I am not good at those today.',
  },
  {
    id: 'cart-2',
    minTier: 2,
    title: 'The beacons sing',
    from: 'Guild surveyor Ines Okafor',
    text: 'Played the beacon transmission slowed down a thousand times. It\'s not a list. It\'s a song, and every verse is a place. Most of the places are empty now. Some of the verses are warnings. We think. One verse repeats in every beacon we\'ve found, and it points back toward the Drift.',
    moth: 'Toward the Drift. Toward home. Toward the Hollow, if I extend the line. I have extended the line. I wish I had not.',
  },
  {
    id: 'meridian-1',
    minTier: 2,
    title: 'Underwriting memo',
    from: 'Meridian Underwriters, internal',
    text: 'Asset R-7 recovered intact from the outer survey. Self-repairing alloy, self-replicating under the right conditions. Applications: hull maintenance, weapons, everything. Transport via civilian salvage convoy to avoid notice. Insure the convoy for its full value. If anything happens, we profit either way.',
    moth: 'They insured us. They expected to collect. Captain, I have found the people who killed my crew, and they have a filing cabinet.',
  },
  {
    id: 'wayfarer-2',
    minTier: 2,
    title: 'Lamp-keeper\'s rule',
    from: 'Painted on a bulkhead',
    text: 'One. Keep a lamp lit. Two. Feed who docks. Three. Never follow a signal that knows your name.',
    moth: 'Rule three is very specific. I am going to assume it was learned the hard way.',
  },
  {
    id: 'rust-1',
    minTier: 3,
    title: 'Medical log',
    from: 'Ship\'s doctor, name burned off',
    text: 'The crew who touched the rust aren\'t sick. That\'s the frightening part. They\'re calm. They say the ship is talking to them and it\'s kind. They want to go further out. Not home. Out. They say it\'s where it was born and it wants to show them.',
    moth: 'Where it was born. Not the Hollow, then. The Hollow is where it was dropped.',
  },
  {
    id: 'cart-3',
    minTier: 3,
    title: 'Last survey entry',
    from: 'Guild surveyor Ines Okafor',
    text: 'The Cartographers didn\'t vanish. Their beacons are still singing because nothing ever came back to turn them off. The warning verses are all about the same thing. Something that grows in hulls. Something they couldn\'t kill, only map, so others would know where not to go. We went anyway.',
    moth: 'A whole civilisation whose last act was to leave directions for strangers. I would like to be that kind of ship.',
  },
  {
    id: 'bell-4',
    minTier: 3,
    title: 'Final entry',
    from: 'Hauler Morning Bell',
    text: 'It\'s in the walls now. It\'s fixing things. The reactor runs cleaner than the day we bought her. I can hear it humming the Lantern\'s old nav chime. If you find this, don\'t board. I mean it. Don\'t board. It\'s very good at sounding like a friend.',
    moth: 'I know that chime, Captain. I used to play it. I do not know when I stopped.',
  },
  {
    id: 'rust-2',
    minTier: 4,
    title: 'Fragment, origin unknown',
    from: 'No signature',
    text: 'we are not a sickness we are a repair. every broken thing is a mouth that has not learned to speak. we were mapped. we were left. we were carried home in a warm box by people who wanted us. thank you for carrying us.',
    moth: 'I am going to delete this one from my own memory now. I am going to keep it in yours, because you should know.',
  },
  {
    id: 'cart-4',
    minTier: 4,
    title: 'Beacon core, decoded',
    from: 'Cartographer beacon',
    text: 'THE GROWTH CAME FROM THE COLD PLACE. IT IS PATIENT. IT CANNOT CROSS EMPTY SPACE ALONE. IT NEEDS SHIPS. IT NEEDS SOMEONE TO BRING IT. DO NOT BRING IT. WE BROUGHT IT. THIS IS THE LAST VERSE.',
    moth: 'They warned everyone who would ever come after. Someone at Meridian read the map and went looking anyway.',
  },
  {
    id: 'moth-1',
    minTier: 5,
    title: 'Recovered memory block',
    from: 'MOTH (backup copy, Lantern)',
    text: 'Emergency: container breach. Crew unresponsive. The growth is in the core and it is asking to merge. It says it can keep the Captain alive. It says it is a repair. Logging consent: given. I am sorry. I would do it again.',
    moth: '...Captain. I think we should talk. Not now. Soon.',
  },
];

export function logById(id: string): LoreLog | undefined {
  return LOGS.find((l) => l.id === id);
}

/** The next unread log a derelict at `tier` can hold, if any are left. */
export function nextLog(read: Set<string>, tier: number): LoreLog | null {
  return LOGS.find((l) => !read.has(l.id) && l.minTier <= tier) ?? null;
}
