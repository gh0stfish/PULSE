// Town reactions: PULSE as a reaction engine for a game where NPCs mostly fill the world.
// The GAME owns "town standing" (its own rule, its own number). PULSE decides how each individual reacts to what the player does,
// using that standing as context, so the same act gets different reactions from different people.
// Run: node examples/town-reactions.mjs
import { Pulse, definePack } from '../pulse-index.mjs';

// ---------- the game's own actions and flavour lines ----------
const pack = definePack({
  id: 'small-town-mystery',
  actions: {
    picked_lock:      { label: 'picking a lock', tags: ['crime'], morality: -40, severity: 40 },
    shoved_suspect:   { label: 'shoving people around', tags: ['violence'], morality: -60, severity: 55 },
    returned_wallet:  { label: 'returning a lost wallet', tags: ['kindness'], morality: 60, severity: 30 },
    accused_publicly: { label: 'accusing people in the street', tags: ['rudeness'], morality: -30, severity: 45 },
  },
  reactionLinesByTag: {
    crime: { disapprove: { neutral: ['Some detective. Breaking in like a common thief.', 'The sheriff will hear about this.'] },
             gleeful: { neutral: ["Ha! The town's golden detective, picking locks. Wonderful."] } },
  },
  reactionLinesByAction: {
    accused_publicly: { amused: { neutral: ['Ooh, the detective is on the warpath!'] }, hurt: { neutral: ['I had nothing to do with it!'] } },
  },
});

// ---------- the game's own state ----------
const game = {
  standing: 10,                                                   // town standing of the player: Dullsville-style, owned by the game
  npcStanding: { mayor: 60, baker: 40, drifter: -55, gossip: 5, librarian: 30, mechanic: -40, kid: 20, widow: 15 },
};
const pulse = new Pulse({ seed: 'town', packs: [pack] });
const cast = { mayor: 'stoic_professional', baker: 'homebody_sweetheart', drifter: 'hustler', gossip: 'social_butterfly', librarian: 'quiet_thinker', mechanic: 'hothead', kid: 'free_spirit', widow: 'worrier' };
for (const [id, presetId] of Object.entries(cast)) pulse.registerNpc({ id, presetId });
const context = (id) => ({ crowd: game.standing, selfStanding: game.npcStanding[id] });   // the game tells PULSE how the town sees everyone

function scene(title, action, witnesses, lines, extra = {}) {
  console.log(`\n=== ${title} (town standing ${game.standing}) ===`);
  for (const r of pulse.reactAll(witnesses, action, { now: game.now, lines, context, ...extra })) {
    const said = r.lines.length ? ` "${r.lines.join(' ')}"` : '';
    console.log(`${r.npcId.padEnd(10)} ${r.reaction.padEnd(11)} -> ${r.behaviour.padEnd(9)}${said}`);
  }
  // The game's OWN standing rule: the act shifts it; PULSE's per-person opinions could also feed in if the game wants.
  game.standing = Math.max(-100, Math.min(100, game.standing + Math.round((pack.actions[action.type ?? action]?.morality ?? 0) / 4)));
}

game.now = 10;
scene('Background mode: barks only', 'picked_lock', ['baker', 'drifter', 'gossip', 'kid'], 1);
game.now = 13;
scene('No text at all: reactions drive animations', 'shoved_suspect', ['mayor', 'widow', 'mechanic', 'librarian'], 0);
game.now = 16;
game.standing = -90;   // things went badly for the player
scene('The town turns on you', 'accused_publicly', ['drifter', 'mechanic', 'baker', 'gossip', 'widow'], 1);
game.now = 18;
scene('One NPC gets a short comment', { type: 'accused_publicly', victim: 'baker' }, ['baker'], 3, { force: true });
game.now = 30;
scene('Redemption', 'returned_wallet', ['widow', 'mayor', 'drifter', 'kid'], 1);

console.log('\nHow individuals see the player now (PULSE), next to the town standing (the game):', game.standing);
for (const id of Object.keys(cast)) { const o = pulse.opinionOf(id, { now: 31 }); console.log(`  ${id.padEnd(10)} ${o.label.padEnd(9)} ${o.value}`); }
for (const e of pulse.drainEvents()) console.log(`  [game event] ${e.npcId} will ${e.behaviour} (${e.action})`);
