# PULSE 2.1 API / SDK reference

Everything a game needs is on one class. Import from the package entry point:

```js
import { Pulse } from './pulse-index.mjs';
const pulse = new Pulse({ seed: 'my-game' });
```

**Conventions**

* `now` (required on almost every call) is the host's clock in **game-hours** (any origin, must not go backwards).
* Nothing here changes game state. Every method returns data; anything the *game* should do arrives as an **event** (see *Events*).
* All methods throw `Error` for programmer errors (unknown NPC id, missing `now`, unknown intent). Normal refusals ("that conversation isn't
  available right now") return `{ ok: false, reason }`.
* Every return value is a fresh, JSON-safe object, so the same API works unchanged over the JSON bridge (see *Using PULSE from any engine*).

## Constructor

`new Pulse(options?)`

| option | default | meaning |
|---|---|---|
| `seed` | `'pulse'` | Seeds every random decision. Same seed + same inputs = same behaviour. |
| `packs` | `[]` | Content packs applied on top of the core library, in order (see *Content packs*). |
| `content` | built from `packs` | A prebuilt content object from `createContent(packs)` (share one between instances). |
| `time` | 24-hour day | Clock options: `{ hoursPerDay, slots: [{ id, from, to }], fallbackSlot, quietSlots }` (see *Time*). |
| `excludeThreads` | `[]` | Thread ids that must never be used (conversations or initiation). |
| `excludeCategories` | `[]` | Whole categories to skip, e.g. `['conflict']` for a game with no confrontations. |
| `threads` | from content | Replace the whole thread library (same shape as `pulse-conversations.mjs`). Usually a pack is simpler. |
| `globalMaxPerDay` | `8` | Cap on NPC-initiated contacts per game day, across all NPCs. |
| `initiationRate` | `0.03` | Base eagerness of NPCs to initiate (hourly polling). Raise for chattier worlds. |
| `unansweredLimit` | `2` | Ignored conversations after which an NPC stops reaching out until the player responds. |
| `nudgeAfterHours` | `18` | Base delay before an NPC nudges about an unanswered message (scaled by patience). |
| `world` | none (everything allowed) | A PULSE 3.0 world card: genre, setting, word lists and the rules NPCs must follow (see *14. World card and rules*). |
| `endHooks` | built-in | Extra effects when specific threads end: `{ threadId: { good: [['feel', 'comforted', 40]], bad: [['event', { type: 'argument' }]] } }`. |

The constructor validates every conversation thread and throws with a list of problems if any is broken.

## 1. Create / register NPC profiles

`registerNpc(spec)` returns a snapshot of the new NPC.

```js
pulse.registerNpc({ id: 'ava', name: 'Ava', presetId: 'social_butterfly', relationship: 60 });
pulse.registerNpc({ id: 'npc_007', name: 'Old Joe', pulse: existingPulse1Profile });   // adopt a PULSE 1 profile unchanged
```

`spec`: `id` (required, unique), `name`, `pulse` (an existing PULSE profile), or generation inputs `seed`, `presetId`, `personality`
(sliders, partial allowed), `traits`, `communication`; plus `relationship` (0-100, default 50), `trust` (0-100, default derived from the
trust slider), `now`. Throws if `id` is already registered.

Related: `hasNpc(id)`, `npcIds()`, `removeNpc(id)`, `getNpc(id)` (snapshot: `id, name, profile, relationship, emotions, contact, conversation,
initiation, flags, circumstances, memoryCount`), `setRelationship(id, value, trust?)` (let your game own the relationship value),
`setCircumstances(id, flags)` (see *Circumstances*; `false` clears a flag), `setFlags(id, flags)` (flags gate conversation options).

## 2. Load / 8. Save and restore state

```js
const save = pulse.exportState();                 // plain JSON-safe object: put it anywhere (file, cloud, database)
const pulse2 = new Pulse({ seed: 'my-game' });
pulse2.importState(save);                         // returns the NPC ids
```

`exportNpc(id)` / `importNpc(data, { replace?, now? })` save and load a single NPC. `exportState()` includes undelivered events.
Importing replaces all NPCs. PULSE 1 records (`{ id, name, pulse }`) and older saves are migrated automatically (see MIGRATION.md).
A save records which packs were loaded; importing it into an instance without those packs throws a clear error.

## 2b. Reactions to player actions

The core of PULSE for most games: your game reports what the player did; each NPC reacts in its own way.

```js
pulse.react('baker', 'picked_lock', { now, lines: 1, context: { crowd: townStanding, selfStanding: bakerStanding } });
pulse.react('baker', { type: 'kicked_dog', tags: ['violence'], morality: -80, severity: 60 }, { now, lines: 0 });   // inline action
pulse.reactAll(['baker', 'mayor', 'kid'], 'picked_lock', { now, lines: 1, context: (id) => ({ crowd: townStanding, selfStanding: standings[id] }) });
```

`action`: an id from your pack's `actions`, or `{ type, label?, tags?, morality? (-100..100, default 0), severity? (0-100, default 50),
victim? (an NPC id or a name), beneficiary? (an NPC id) }`. An object with the `type` of a pack action overrides its fields.

`opts`: `now` (required); `lines` (0-5, default 1); `context` (an object, a map `{ npcId: context }`, or `(npcId) => context`) with any of
`crowd` (-100..100, how the community sees the player), `selfStanding` (-100..100, how the community sees this NPC), `victimRelation`
(-100..100, how this NPC feels about the victim), `danger` (0-100); `witnessed` (default `true`; `false` = heard about it, weaker);
`apply` (default `true`; `false` previews without changing anything); `force` (always speak when `lines > 0`); `playerName`,
`victimName` (fill `{player}`, `{victim}`); `nonce` (a different roll for the same moment); `eventId` (3.0: the id of the same act
given to `observe()`, so an NPC reacts to it only once; see "One act, one reaction" in section 15).

Returns:

```js
{ npcId, action, tags, reaction, stance, intensity, behaviour, speaks, lines: [...], tone, severity, morality,
  personal: 'victim' | 'beneficiary' | null, witnessed, seenBefore, followUp, factors: [[name, points], ...],
  effects: { relationship, trust, emotions } | null, applied }
```

| field | values |
|---|---|
| `reaction` | `approve, amused, indifferent, disapprove, outraged, fearful, gleeful, grateful, hurt` |
| `stance` / `intensity` | -100..100 (how they feel about the player doing it) / 0-100 (how strongly) |
| `behaviour` | `praise, laugh, ignore, judge, report, confront, avoid, flee, celebrate, thank`: what your game might have them do |
| `speaks`, `lines` | whether this NPC comments at all (personality and intensity decide), and up to `lines` distinct lines in their voice |
| `seenBefore` | how many times this NPC already reacted to this action type |
| `followUp` | a conversation thread id if your pack maps this reaction to one (`reactionFollowUps`) and it is available now |
| `factors` | why: morality, each tag attitude, personal, victim, relationship, history, crowd, schadenfreude, mood, whim |

`confront`, `report`, `flee` and `thank` behaviours are also queued as `npc_reaction` events (only when `apply` is on).

Related: `opinionOf(id, { now })` → `{ value 0-100, label: hostile|cold|neutral|friendly|devoted, trust, sentiment, grievance, warmth }`
(handy if your game wants to build a reputation score out of individual opinions); `setAttitudes(id, { crime: 60, kindness: null })`
(per-NPC overrides on top of personality, -100..100; `null` removes); `attitudes(id)` → `{ conformity, tags: { tag: attitude } }`.

## 3. Send interactions

`interact(id, intent, opts)` returns:

```js
{ npcId, intent, outcome, tone, text, altActivity,
  explanation: { score, gates, bias, forgiveness },                // why, for debugging
  effects: { relationship, trust, emotions },                      // what changed
  relationship: { value, trust }, emotion: { emotion, intensity, mood, mode, visibility, label },
  events: [ ... ], closedConversation }                            // closedConversation: thread id if this interaction closed an open chat
```

| intent | opts | outcomes |
|---|---|---|
| `hangout` | `activity` (core: `coffee, movie, gym, hike, party, dinner, gaming, rooftop, walk`, plus any from your packs), `availability` | `accept, decline, reschedule, counter, ask_info, joke, busy, annoyed, no_reply` |
| `favour` | `size` (`small, medium, large`), `availability` | `accept, decline, counter, ask_info, reschedule, joke, busy, annoyed, no_reply` |
| `greet, check_in, compliment, tease, ask_advice` | none | `warm, neutral, cold, joke, ask_info, ...` (intent specific) |
| `apologise` | `severity` (0-100), `sincerity` (0-100), `hoursSince` | `warm` (forgave), `neutral` (partly), `cold` (withheld); `explanation.forgiveness.choice` is `forgive | partial | withhold` |

Common `opts`: `now` (required), `day` (host calendar day), `relationship` (host override of the stored value), `availability`
(`{ now, proposed, suggestedSlot }` as in PULSE 1). A direct interaction closes any open conversation and counts as the player answering.

The reply is a *decision*: PULSE says "Ava would accept coffee tonight" (and emits `plan_agreed`); the game creates the appointment.

## 4. Request decisions (no dialogue)

`decide(id, kind, situation, { now, day?, nonce? })`

| kind | situation | result |
|---|---|---|
| `risk` | `{ risk: 0-100, reward: 0-100, key? }` | `{ choice: 'take' | 'decline', take, probability }` |
| `social_preference` | `{ key? }` | `{ choice: 'social' | 'solitude', probability, drive }` |
| `disagreement` | `{ severity: 0-100, key? }` | `{ choice: 'confront' | 'avoid' | 'concede' | 'compromise', probabilities }` |
| `pressure` | `{ intensity: 0-100, key? }` | `{ choice: 'rise' | 'steady' | 'snap' | 'freeze' | 'crumble', probabilities }` |
| `problem` | `{ severity, solvable?, ownFault?, key? }` | `{ choice: 'tackle' | 'confront' | 'avoid' | 'delegate' | 'procrastinate', probabilities }` |
| `forgiveness` | `{ severity, sincerity, hoursSince, key? }` | `{ choice: 'forgive' | 'partial' | 'withhold', probability, factors }` |

`key` distinguishes separate situations on the same day (the same key on the same day returns the same answer). These do **not** change NPC
state; report what actually happened with `recordEvent` afterwards.

## 5. Start and advance conversations

```js
pulse.topics('ava', { now })                              // [{ threadId, label, category, ok, reason }]  (player-raised topics)
let view = pulse.startConversation('ava', { now, threadId: 'rough_day' });   // omit threadId and PULSE picks one that fits
if (view.ok === false) { /* view.reason: recently_discussed | npc_unavailable | already_in_conversation | relationship_too_low | inappropriate_now | ... */ }
// view: { conversationId, threadId, nodeId, initiator, npcText, tone, remark, options: [{ id, text, style, intent }], playerLine, ... }
const step = pulse.chooseOption('ava', view.options[0].id, { now });
// step.ended === false -> { view, choice: { optionId, style, reaction, outcome, score, factors }, consequences, events }
// step.ended === true  -> { result: 'good'|'neutral'|'bad'|'abandoned', closingText, tone, consequences, events, followUps, memoryId }
pulse.endConversation('ava', { now });                    // the player walked away
pulse.currentConversation('ava');  pulse.getConversationView('ava', { now });
```

* `opts.initiator`: `'player'` (default; the player raised the topic, `view.playerLine` is their opening line) or `'npc'`.
* `opts.availabilityState`: `'free' | 'working' | 'busy' | 'sleeping'`; busy/sleeping NPCs refuse.
* `view.remark` (first node only) is an optional line where the NPC mentions a relevant memory ("thanks again for the book"). Show it before `npcText`.
* `consequences`: `{ relationshipDelta, trustDelta, emotionChanges }`. Informational: PULSE has already applied them to the NPC.
* `followUps`: thread ids that naturally continue the topic and are currently allowed.
* A conversation in progress is part of NPC state, so it survives save/load.

## 6. Update and read emotions

```js
pulse.updateEmotion('ava', { type: 'work_pressure', magnitude: 70 }, { now });   // { changes, state }
pulse.getEmotion('ava', { now });   // { values: {happy: 12, ...}, mood, emotion, intensity, mode, visibility, label }
pulse.recordEvent('ava', { type: 'good_news', magnitude: 60 }, { now });
pulse.tick('ava', { now });  pulse.tickAll({ now });   // call as time passes: loneliness grows with absence; overdue promises expire;
                                                         // 3.0: due intentions go out as npc_action events (section 16)
```

Stimulus types (built in): `compliment, teased_playful, teased_hurtful, insulted, ignored, gift, favour_received, favour_refused, pressure,
work_pressure, promise_kept, promise_broken, conflict, apology_received, reconciliation, invite_declined, looking_forward, good_news,
bad_news, jealousy_trigger, shared_activity_good, shared_activity_bad, conversation_good, conversation_neutral, conversation_bad,
comforted, rest`. `magnitude` is 0-100 (50 typical). Emotions: `happy sad angry anxious excited embarrassed jealous stressed lonely
frustrated calm disappointed`.

Custom stimuli: register named ones in a pack (`stimuli: { dragon_sighting: { anxious: 26, stressed: 14 } }`) and use them like the built-in
ones, or describe one inline: `pulse.updateEmotion('ava', { type: 'lost_the_final', magnitude: 70, effects: { sad: 20, frustrated: 15 } }, { now })`.
Values are the change at magnitude 50; personality scales them.

## Reporting things that happened in your game

`recordEvent(id, event, { now })` turns a game happening into memory, emotion, relationship and trust changes and returns
`{ memoryIds, emotionChanges, relationshipDelta, trustDelta, state }`.

| `event.type` | payload |
|---|---|
| `gift` | `item`, `value: 'minor'|'moderate'|'major'` |
| `favour_done` | `direction: 'player_did'|'npc_did'`, `size` |
| `promise_made` | `text`, `by: 'player'|'npc'`, `dueAt` (game-hours), `importance` (`trivial|minor|moderate|major|core` or 0-100); returns `promiseId` |
| `promise_kept` / `promise_broken` | `promiseId`, (`forgotten: true` for a lapse) |
| `argument` | `topic`, `severity: 'minor'|'moderate'|'major'` or 0-100 |
| `apology`, `reconciliation` | `conflictId?`, `sincerity?` |
| `shared_activity` | `activity`, `enjoyment` (-100..100) |
| `insult`, `ignored`, `jealousy_trigger` | `severity` / `magnitude`, `cause?` |
| `good_news`, `bad_news`, `rest` | `magnitude?` |
| `learn_fact` | `key`, `value`, `confidence?` (e.g. the player's favourite food) |
| `custom` | `stimulus?: { effects, magnitude }`, `memory?: { kind, summary, importance, tags, ... }`, `relationship?` (delta), `trust?` (delta): anything your game needs |
| *a pack stimulus name* | `magnitude?`, `relationship?` (delta), e.g. `{ type: 'dragon_sighting', magnitude: 70 }` |

`importance` matters: a forgotten `minor` promise is a small mark; breaking a `major` promise is a betrayal that persists.

## 7. NPC-initiated interactions

```js
const contacts = pulse.pollInitiations({ now, availability: { ava: 'free', ben: 'working' }, recentMessages: { ava: 3 } });
// [{ npcId, threadId, kind: 'conversation'|'nudge', slot, score, probability, reasons, preview: { text, tone } }]
const view = pulse.openInitiation('ava', { now });     // the player opened the message: the NPC speaks first
pulse.pendingInitiation('ava');                         // { threadId, sentAt } while unanswered
```

`opts`: `now` (required); `slot` or `hourOfDay` (default: from `now` via the clock); `availability`: a string for everyone, a map `{ npcId: state }`, or
`(npc) => state` (default: free, sleeping during quiet slots); `elapsedHours` (since your last poll, default 1, scales the chance, so you can
poll per slot instead of per hour); `recentMessages` (`{ npcId: count }`). Poll as often as you like: the caps below make extra polls
harmless. Contacts are recorded as delivered when returned; call `openInitiation` or any interaction when the player responds, which
resets the NPC's unanswered counter. `inspectInitiation(id, { now })` shows, without committing anything, the NPC's limits, the
threads it would choose from with their scores and reasons, and why every other thread is blocked.

**Circumstances** (`setCircumstances(id, flags)`): facts about the NPC's life that raise specific topics: `badDay` → rough_day,
`goodNews` → good_news, `needsFavour` → favour_ask, `hasOpportunity` → opportunity (required for that thread). Clear them (`false`) when
no longer true. Any truthy value works; an object is passed back to your game as `detail` on `opportunity_accepted/declined`.

**Limits**: per-thread cooldowns; per-NPC daily cap (1-3 by personality) and minimum gap (4-12 game-hours); `globalMaxPerDay`; one nudge
per unanswered message and silence after two ignored conversations; no initiation while sleeping/busy or in a conversation.

## 9. Retrieve memories

```js
pulse.recall('ava', { now, tags: ['gift'], limit: 3 });        // [{ id, kind, summary, strength, relevance, importance, tags, data, at }]
pulse.recall('ava', { now, topic: 'hike' });  pulse.recall('ava', { now, kinds: ['promise_broken', 'conflict'] });
pulse.facts('ava');                                             // { favourite_food: 'ramen', ... }
pulse.memorySummary('ava', { now });                            // { sentiment, trust, grievance, warmth, unresolvedConflicts, openPromises, ... }
pulse.remember('ava', { kind: 'positive', summary: 'Won the fair together', importance: 'moderate', now });   // free-form memory
pulse.explain('ava', { now });                                  // the numbers decisions are currently built on
```

`recall` options: `tags`, `kinds`, `topic`, `limit` (default 5), `minStrength` (default 5), `touch: true` to refresh what you surface.
Memory kinds: `conversation topic positive negative promise promise_kept promise_broken gift favour shared_experience conflict apology
reconciliation episode`. `episode` (3.0) is what `observe()` and `inform()` store; it does not count toward the NPC's feelings about the player.
`recall` defaults to memories about the player; pass `subject: 'rose'` for episodes about someone else, `subject: null` for all.

## 10. Events for the host game

Events are plain objects, all carrying `type`, `npcId`, `at` (game-hours). They are returned from the call that caused them **and**
queued; `pulse.drainEvents()` returns and clears everything not yet collected.

| type | meaning | extra fields |
|---|---|---|
| `plan_agreed` | the NPC agreed to meet | `activity`, `slot`, `threadId?` |
| `favour_granted` | the NPC will do the favour the player asked for | `size` |
| `favour_requested_accepted` | the player agreed to the NPC's request | |
| `activity_suggested` | the NPC proposed an alternative | `activity` |
| `apology_accepted` | the NPC forgave the player | |
| `conflict_resolved` | an open conflict was settled (a conversation, or a forgiven apology) | `threadId?` |
| `help_offered` | the player offered help in a conversation | `threadId` |
| `opportunity_accepted` / `opportunity_declined` | response to the NPC's opportunity | `detail` (your `hasOpportunity` value) |
| `promise_expired` | an open promise passed its due time | `promiseId` |
| `npc_reaction` | an NPC reacted to an action with a behaviour your game should carry out (`confront`, `report`, `flee`, `thank`) | `action`, `reaction`, `behaviour`, `intensity`, `followUp` |
| `npc_initiated` | the NPC reached out | `threadId`, `kind` |
| `npc_action` | 3.0: an NPC's intention fell due at `tick()` and passed the rules (section 16): tell someone, report, avoid, seek, retaliate... | `action`, `intentionId`, `strength`, `to?` (who hears it), `target?`, `fact?`, `about?`, `durationHours?` (avoid), `eventId?`, `late?` and `dueAt?` (caught up after a missed tick) |
| `conversation_ended` | a conversation finished | `threadId`, `result` |

Threads from your packs can emit any event type of their own (`emit: { type: 'quest_offered', quest: 'wolves' }`); it arrives with
`npcId`, `threadId` and `at` added.

PULSE never grants the favour, books the plan or unlocks the job: it only reports the decision.

## 11. Content packs

```js
import { Pulse, definePack } from './pulse-index.mjs';
const pack = definePack({ id: 'my-game', activities: { ... }, threads: [ ... ], lines: { ... }, stimuli: { ... } });
const pulse = new Pulse({ packs: [pack] });
pulse.describeContent();   // { packs, activities, threads, presets, traits, customStimuli, intents }
```

| pack field | meaning |
|---|---|
| `id` | required |
| `activities` | `{ id: { tags, risk 0-100, social 0-100, phrase } }` (`phrase` fills `{activity}`, e.g. "play dice at the tavern") |
| `removeActivities` | ids to remove; conversation options that propose them are removed too |
| `threads` / `removeThreads` | conversation threads to add or replace / remove |
| `threadPatches` | `{ id: { chain?, initiate?, affinity? } }`: chains are appended, the rest merged |
| `sharedNodes` | add or replace shared nodes (`_make_plans`, `_ask_favour`, `_end_good`, ...) |
| `lines` | `{ intent: { outcome: { tone: [lines] } } }`: replaces those cells of the reply library (`_general` for busy/annoyed) |
| `playerOptions`, `timePhrases`, `defaults`, `emoji` | player wordings, `{time}` phrases, fallback phrases, emoji per tone |
| `presets`, `traits` | new personality presets (same id replaces) and traits (format: `pulse-data.mjs`) |
| `stimuli` | custom emotional events `{ name: { emotion: delta } }` |
| `remarks` | how NPCs mention memories `{ memoryKind: { tone: 'line' } }` |
| `actions` | what the player can do: `{ id: { label?, tags, morality -100..100, severity 0-100 } }` |
| `tagAttitudes` | how personality feels about a tag: `{ tag: { sliders: { slider: points }, traits: { trait: points } } }` (adds or replaces) |
| `reactionLines` | `{ reaction: { tone: [lines] } }`: replaces generic reaction lines |
| `reactionLinesByTag` / `reactionLinesByAction` | `{ tag-or-action: { reaction: { tone: [lines] } } }`: preferred over generic lines |
| `reactionFollowUps` | `{ reaction: threadId }`: a conversation to offer after that reaction |

`definePack` validates and throws with the field name on mistakes. The core library and other `Pulse` instances are never modified.
Bundled: `packs/hyperton.mjs` (the original setting). Example: `examples/fantasy-tavern-pack.mjs`.

## 12. Time

`new Pulse({ time: { hoursPerDay = 24, slots, fallbackSlot = 'night', quietSlots = ['night'] } })`. Slots are `[from, to)` hour ranges;
the defaults are morning 6-12, afternoon 12-18, evening 18-23, night otherwise. Quiet slots never get NPC-initiated messages and default
to `sleeping`. `pulse.clockInfo({ now })` returns `{ now, day, hour, slot, quiet, hoursPerDay }`. `makeClock(options)` is exported for
hosts that want the same arithmetic.

## 13. Using PULSE from any engine (JSON bridge and server)

```js
import { createBridge } from './pulse-index.mjs';
const bridge = createBridge(pulse);
bridge.handle({ id: 1, method: 'interact', args: ['ava', 'greet', { now: 14 }] });   // -> { id: 1, ok: true, result: {...} }
bridge.handleText('{"id":2,"method":"npcIds"}');                                     // text in, text out
```

Requests: `{ id?, method, args: [...] }` or an array of them (batch). Responses: `{ id, ok: true, result }` or `{ id, ok: false, error }`; errors
never throw. Callable methods: every public SDK method (`BRIDGE_METHODS`), plus `ping` and `methods`.

`bin/pulse-server.mjs` serves a bridge over HTTP (`POST /rpc`, `GET /health`) or stdio (`--stdio`, one JSON message per line). Options:
`--port 7777 --host 127.0.0.1 --seed s --pack name-or-path (repeatable) --hours-per-day 24 --world world.json --load save.json`. See INTEGRATING.md for
Godot and Unity snippets.

## 14. World card and rules (PULSE 3.0)

The first piece of PULSE 3.0 (`pulse-world.mjs`). The game tells PULSE, once per game, what kind of game it is and what NPCs may and
may not do. The rules are a **hard mask**: nothing an NPC does or says leaves PULSE without passing them, and later learning can never
change that. Without a card (or with an empty one) PULSE behaves exactly as 2.1, output for output.

```js
pulse.setWorld({
  id: 'dullsville', genre: 'mystery', setting: 'small town', era: 'modern', tone: 'cosy',
  description: 'a detective game in a small town',
  words: { places: ['park', 'diner'], vehicles: ['car', 'bike'], money: 'dollars' },
  rules: { canStartConversations: false, forbidActions: ['retaliate'], forbidWords: ['damn'] },
});
pulse.checkAction('seek', { target: 'player' });   // -> { ok: false, action: 'seek', target: 'player', rule: 'canStartConversations', reason }
pulse.allowedActions({ target: 'player', candidates: ['tell', 'ignore', 'seek'] });   // -> { allowed: ['tell', 'ignore'], blocked: [...] }
pulse.checkLine('Damn, nice car.');                // -> { ok: false, rule: 'forbidWords', match: 'damn', reason }
pulse.checkLine({ text: 'Nice car.', move: 'remark', tags: ['tone:playful'], facts: [{ subject: 'player', relation: 'owns', object: 'car' }] });
pulse.checkLine({ text: 'It was Victor.', facts: [{ subject: 'mara', relation: 'killed_by', object: 'victor' }] }, { speaker: 'mara' });   // + what mara holds
pulse.getWorld();                                  // -> the normalised card plus allowedActions, allowedActionsTowardPlayer, allowedMoves
```

`setWorld(card)` validates the card (unknown fields, rules, actions or moves throw with the list of known ones) and returns `getWorld()`.
A card whose rules an NPC already breaks is refused and the world stays as it was (today: `canLie: false` while an NPC lies about a
locked fact). `checkLine(line, { speaker })` also checks the facts the line states against what that NPC holds (*15. Beliefs*).
Pass the same card as the `world` constructor option to set it up front. Card fields, all optional:

| field | meaning |
|---|---|
| `id`, `genre` (string or list), `setting`, `era`, `tone`, `description` | what kind of game this is; later steps pick grammar packs from these |
| `words` | the game's own word lists, `{ slot: [words] }` (`places`, `jobs`, `vehicles`, `items`, `money`, or any slot name); they fill dialogue slots later |
| `actionDefs` | the game's own NPC actions, `{ arrest: { startsConversation: false, label: 'arrest the target' } }`, on top of the built-in ones |
| `moves` | extra conversational move ids, on top of the built-in ones |
| `relations` | belief relations that hold one object at a time, `{ alibi: { exclusive: true } }` (see *15. Beliefs*) |
| `implies` | imply rules on top of the built-in ones; same `id` replaces one, `{ id, disabled: true }` removes it (see *15. Beliefs*) |
| `rules` | what NPCs may do and say (below) |

| rule | default | effect |
|---|---|---|
| `canStartConversations` | `true` | `false`: NPCs never approach the player first. `pollInitiations` returns `[]`, `startConversation` with `initiator: 'npc'` and `openInitiation` return `{ ok: false, reason: 'rule:canStartConversations' }`, and actions that walk up to the target (`confront`, `thank`, `seek`, `warn`, `ask_for_money`) are masked when the target is the player. The player walking up and talking is never blocked. |
| `canRemark` | same as `canStartConversations` | `false`: `react()` returns no lines (NPCs do not speak to the player unprompted). Set it to `true` to let them mutter while staying put. |
| `canLie` | `false` | whether an NPC may lie about a locked story fact: hold a cover story against it (`believe(..., { isLie })`), say a line that contradicts it (`checkLine(line, { speaker })`), or tell it (`inform` from that NPC). Lies about facts that are not locked are not limited by this rule (by design: it protects the story, it does not make NPCs honest; finer lying permissions may come later). |
| `actions` | all | allow-list of NPC action ids |
| `forbidActions` | `[]` | NPC action ids that are never allowed |
| `moves` / `forbidMoves` | all / `[]` | allow-list / deny-list of conversational moves. 2.1 lines have moves too: greetings `greet`, replies `answer`, closings `farewell`, remembered remarks and reaction barks `remark` (`confront` / `thank` when that is what the NPC meant to do), and every line of a conflict thread but its closing `confront`. Forbidding `confront` closes conflict threads. |
| `forbidWords` | `[]` | words or phrases no NPC line may contain (whole words, any case: `ass` does not match `class`) |
| `forbidLineTags` | `[]` | tags no line may carry. 2.1 lines are tagged `tone:<tone>`, `intent:<intent>` (interact), `reaction:<reaction>` (react), `category:<category>` and `thread:<id>` (conversations); 3.0 grammar lines will carry their own tags. `category:x` and `thread:y` also close those threads. |
| `forbidFacts` | `[]` | slot facts no line may state: `[{ subject?, relation?, object? }]`, every given field must match (the 3.0 dialogue fills slots from beliefs) |
| `maxLineLength` | none | longest NPC line, in characters |
| `fallbackLine` | `'...'` | what an NPC says instead of a line the rules block |

Built-in NPC actions (`NPC_ACTIONS`): 2.1's behaviours `praise, laugh, ignore, judge, report, confront, avoid, flee, celebrate, thank`,
plus `tell, seek, warn, retaliate, ask_for_money`.

What the rules change in the 2.1 calls:

* `react()`: a behaviour the rules forbid is replaced by the nearest milder allowed one (`confront` -> `judge` -> `avoid` -> `ignore`,
  never an escalation; `null` if nothing is allowed), and no `npc_reaction` event goes out for it. Lines with forbidden words become the
  fallback line. A follow-up thread is dropped when NPCs may not start conversations.
* `interact()` and every NPC line in a conversation (openers, replies, the NPC's answer to an invitation or favour, remarks, closings):
  lines that break the line rules become the fallback line, judged on their text, move and tags. The decision, tone and effects do not
  change. The player's own option texts are not NPC speech and are not checked.
* Threads whose lines the rules rule out wholesale (a forbidden `confront` move closes conflict threads; `category:` / `thread:` tags)
  are not offered at all, in conversations or initiation, on top of `excludeThreads` / `excludeCategories`. `setWorld` recomputes this.
* `inspectInitiation()` carries `rule: 'canStartConversations'` when the rules stop every NPC from reaching out.
* Results where the rules changed something carry `blocked: [{ what: 'behaviour' | 'lines' | 'line' | 'followUp', value?, replacedBy?, rule, reason, match? }]`,
  so the game (and you, while tuning) can see why. Without rules the field is absent.

The card is stored in `exportState()` as `world` (only when it sets something) and restored by `importState()`; a save without one keeps
the current world. All five methods are bridge methods.

Lower-level: `defineWorld(card)`, `checkAction(world, action, ctx)`, `checkLine(world, { text, move?, tags?, facts? })`, `maskActions`, `fallbackAction`, `checkMove`, `excludedByRules`,
`gateLine(world, text, { move?, tags?, facts? })` -> `{ text, blocked }`, `wordsFor(world, slot)`, `describeWorld`, `DEFAULT_WORLD`, `NPC_ACTIONS`, `MOVES`.

## 15. Beliefs and observe() (PULSE 3.0)

The second piece of PULSE 3.0 (`pulse-beliefs.mjs`, `pulse-observe.mjs`). Each NPC keeps its own beliefs about the player, other NPCs and
the world, as fact triples with a confidence, so NPCs hold rumours, are wrong, and lie. Beliefs come from what the game reports.

```js
pulse.observe({
  text: 'The player drove into the park in a nice car',                         // flavour, and the memory's summary
  facts: { actor: 'player', act: 'arrive', object: 'car', place: 'park', tags: ['vehicle', 'expensive'] },
  witnesses: [{ id: 'rose', distance: 10 }, 'bisi'],
}, { now });
// -> { eventId, understood: true, facts, witnesses: [{ npcId: 'rose', noticed, chance, source: 'saw', memoryId,
//      beliefs: [{ subject: 'player', relation: 'owns', object: 'car', confidence: 0.9, change: 'new', rule, ... },
//                { subject: 'player', relation: 'is', object: 'rich', confidence: 0.27, source: 'inferred', ... }, ...],
//      contradictions: [], surprise: 0, cornered: false, emotions: {},
//      reaction: { reaction: 'approve', stance, intensity, behaviour }, felt: { happy: 2.5 }, relationship: 0.8,   // steps 5-7 (section 16)
//      intention: null | { id, action: 'tell', to: 'bisi', ... }, considered: { T, scores, p, blocked? } }, ...] }
pulse.inform('bisi', { from: 'rose', subject: 'player', relation: 'owns', object: 'car', tags: ['expensive'] }, { now });   // heard: 0.4 x trust 70 = 0.28
pulse.beliefs('bisi', { subject: 'player', minConfidence: 0.2 });              // -> beliefs, most certain first
pulse.believe('mara', { subject: 'victor', relation: 'killed_by', object: 'mara', locked: true });   // a story fact
pulse.setPerson('bisi', 'rose', { trust: 70, closeness: 60, tie: 'friend' });  // who an NPC knows, and how much they trust them
pulse.people('bisi');                                                          // -> { rose: { trust: 70, closeness: 60, tie: 'friend' } }
```

**`observe(event, { now })`** runs the first four steps of the pipeline for every witness:

1. *Intake*: `facts` are what PULSE relies on: `actor` and `act` (required), `target`, `object`, `place`, `tags`, and optionally
   `salience` (0-1, how unusual the sight is: cars are rare in the park) and `importance` (0-100, overrides the memory's importance).
   `text` alone is remembered but teaches no beliefs yet: the input classifier that reads free text is build step 8.
2. *Perception*: a witness (`'rose'` or `{ id, distance?, sure?, strength? }`) notices with a chance that is 1 up close (or with no
   distance), falls off over 40 m, and is lifted by salience: the event happening to them, family, partners, friends, the player (more the
   stronger their feelings), rare sights. `sure: true` always notices. The roll is seeded. `'player'` in the list is skipped.
3. *Memory*: an `episode` memory, with `data.source` (`saw`, or `told` / `heard` and `data.from`) and the facts.
4. *Belief*: the event rules turn the facts into triples and the belief rules add what follows (below).

Then, for each witness who noticed and has facts to go on, steps 5-7 run: it feels, reacts and may form an intention (section 16).
`observe(event, { now, react: false })` stops after step 4. `observe()` never speaks or emits an event itself: what an NPC means to do goes
out at `tick()`, checked against the rules, so nothing gets past them.

**One act, one reaction (`observe()` and `react()`).** Each NPC should react to an act once. Pick one way per act:

| your game wants | call | what happens |
|---|---|---|
| the 3.0 path: beliefs, feelings, reaction, intentions (no spoken line) | `observe(event, { now })` | everything once. **The usual way for a 3.0 game.** |
| that, plus an on-the-spot spoken line | `react(id, act, { now, lines, eventId })` **first**, then `observe({ id: eventId, ... }, { now })` | `react()` applies the reaction and gives the line. `observe()` then records the episode and beliefs and forms the intention from that reaction, without feeling or applying it again (the witness shows `reactedBy: 'react'`, `felt: {}`, `relationship: 0`) |
| only the 2.1 reaction, no beliefs or intentions | `react()` (or `reactAll()`) alone | 2.1, unchanged |
| only what was seen (beliefs, episode), no reaction | `observe(event, { now, react: false })` | steps 1-4. A later `react(..., { eventId })` is that NPC's one reaction |

The `eventId` is what ties the two calls together: your own id (`event.id`) or the one `observe()` returns (`e12`). An NPC that has
already reacted to that id, in either call, is not moved again. `react()` then returns `{ npcId, eventId, duplicate: true, reactedBy:
'observe' | 'react', reaction, intensity, stance, lines: [], effects: null, applied: false }`: no line, no `npc_reaction` event, no
change. So call `react()` before `observe()` if you want its line. `reactAll(ids, act, { eventId })` skips the witnesses that already
reacted and lets the others react. The note of which of the player's acts an NPC has reacted to is kept for one game day (at most 16) and saved with
the NPC (`appraised`); it is dropped at the first tick after that.

**Without a shared id PULSE cannot tell that two calls are one act**: `observe(event)` then `react(id, act)` counts it twice for that
NPC (two relationship changes, two reaction memories). This is how step 3 behaved, and it is kept for compatibility, so always pass the
`eventId` when you call both. (A 2.1 game that only calls `react()` stores nothing new.)

**Event ids.** Give an event your own `id` (any string but PULSE's own form `e12`) and sending it again teaches nobody twice: a witness
that already holds the episode is reported `{ npcId, duplicate: true }`, and a missed event stays missed. Without an id, every call is new
evidence (the same thing seen twice). A witness listed twice in one event counts once, at its best (nearest, surest, strongest).

**`inform(id, { from, subject, relation, object?, negated?, tags?, strength?, source?, id? }, { now })`**: someone tells an NPC something,
`from` an NPC id or `'player'`. The source is `told` when the teller is who the fact is about, otherwise `heard`; pass `source` to say
otherwise (`saw` for evidence the player shows). Gossip between NPCs (build step 5) will use this. A teller that is an NPC must be
allowed to say it: the `tell` action, the world's `forbidFacts`, the teller's own secrets, and `canLie` for a fact against its locked
facts. If not, the result is `{ ok: false, rule, reason }` and the listener learns and remembers nothing. The player is not bound by them.
`id` works as for `observe` (`{ ok: true, duplicate: true }` the second time).

**The game's own word**: `inform(id, { source: 'system', subject, relation, object?, ... })`, with no `from`, is the game telling an NPC
something (a scripted event, a cutscene, an announcement). It has weight 1, is remembered as something the NPC knows (`known: ...`), is
never treated as a repeat, and no NPC communication rule applies to it, because no NPC is speaking. Locked story facts still hold
against it. `observe()` is the game's voice too: witnessing is not being told.

**Repeats are not corroboration.** Every piece of evidence carries *origin keys*: a sighting is the witness's own (`rose:m12`, Rose's
episode m12), and a telling carries the origins the teller's own belief rests on (or just the teller, if it holds no such belief). A
belief keeps the origins behind it (`origins` in `beliefs()`) and against it. A claim whose origins the listener has already counted, for or
against, is a repeat: `change: 'repeated'`, nothing moves. So the same teller saying it again, a story coming round through someone else,
and an NPC's own story told back to it add nothing. A teller who has gained new grounds (seen it again) carries a new origin, and that counts.
The player counts as one origin. The newest 12 origins are kept per belief.

**`believe(id, { subject, relation, object?, negated?, confidence? (0-1, default 1), locked?, isLie?, secret?, tags? })`** puts a belief in
directly: backstory, a locked story fact, a cover story (`isLie`), or something the NPC keeps to itself (`secret`: a line, or a telling,
by this NPC that states it is blocked with `rule: 'secret'`; see the limitation below). `registerNpc({ ..., beliefs: [...], people: {...} })` does the same at
creation. A locked fact is protected here too: `believe()` throws if asked to unlock or overwrite it, to add an ordinary belief that
contradicts it (pass `isLie: true` for a cover story), or to call the locked truth itself a lie.

A belief: `{ id, subject, relation, object, negated, confidence (0-1), source, from, locked, isLie, secret, exposed? (lies), tags, firstAt,
updatedAt, evidence (how many times supported), episodes (memory ids), origins (the independent origins it rests on), rule (the imply rule
that made it, if any) }`.

| update | rule |
|---|---|
| source weight `w` | saw 0.9 · told 0.6 · heard 0.4 x trust in the teller (0-100, from `setPerson`, else the NPC's trust slider; for the player, their earned trust) · worked out 0.3 · system (the game) 1 |
| supporting evidence | `c <- c + (1 - c) x w x strength` |
| contradicting evidence | `c <- c x (1 - w x strength)`; below 0.1 the belief is dropped and the new evidence takes its place. If the old belief survives stronger than the new evidence, the new evidence is discounted. |
| contradiction | the same fact with the other sign (`negated`), or another object for an exclusive relation (`lives_in, works_as, works_at, married_to, killed_by, alibi`, plus the card's `relations`) |
| locked | never moved by evidence; evidence against it is discounted (reported as `effect: 'held'`). Locking a fact clears ordinary beliefs that contradict it. |
| lie | a claim the NPC makes while knowing better; hidden from `beliefs()` unless `includeLies: true`. Contradicting evidence wears it down (`effect: 'weakened'`, then `'exposed'` below 0.1) and corners the NPC: anxious, stressed and embarrassed rise. It is never dropped. Lying about a locked fact needs the world rule `canLie: true` (`rule:canLie` error otherwise). |
| surprise | a belief knocked down raises excitement and anxiety, by how much confidence it lost (`surprise` in the result) |
| limits | 300 beliefs per NPC (the least certain ordinary ones go first; locked facts and lies stay). Episodes have their own cap, 200, pruned apart from the 2.1 relationship memories (200), so a busy world never pushes out the relationship's history. Both are per NPC: `registerNpc({ maxEpisodes, maxMemories })` |

**Limitation: dialogue does not yet tell the line checker who speaks or what facts a line states.** Secrets and `canLie` are enforced
on `inform()` and on `checkLine(line, { speaker })` when the host passes the line's facts. The NPC lines PULSE writes today (2.1 conversations,
`interact()`, `react()`) state no belief facts, and the line gate sees their text, move and tags but not their speaker or facts. Build
step 6 (grammar dialogue), which fills lines from beliefs, must pass both; until then, secret-aware dialogue enforcement is not complete.

**Imply rules** are plain data. Event rules (`on: 'event'`) turn facts into triples; belief rules turn a belief into another, worked out at
0.3 x the premise's confidence. `$field` reads the event (`$actor $act $target $object $place`) or the belief (`$subject $relation $object`);
`'a|b'` takes the first that is set. Built-in:

| id | gives |
|---|---|
| `event_act` | (actor, act, target or place or object), with the event's tags |
| `event_place` | (actor, seen_at, place) |
| `event_owns_vehicle` / `event_owns_bought` | (actor, owns, object) when it is a `vehicle`, or the act is buy / wear / own |
| `rich` | owns something `expensive` or `luxury` -> (owner, is, rich) |
| `thief`, `criminal`, `violent`, `kind`, `generous`, `reckless` | anything tagged `theft`, `crime`, `violence`, `kindness`, `generosity`, `reckless` -> (subject, is, ...) |

A card adds its own: `implies: [{ id, on?: 'event' | 'belief', when: { act?, tags?, anyTags?, has? } | { relation?, subject?, object?, tags?,
anyTags?, negated? }, then: { subject, relation, object?, negated? }, source?: 'same' | 'inferred', keepTags? }]`. Chains stop after two steps.

The save holds beliefs and people per NPC, and the event counter; none of these appear in a save until they are used. Beliefs and episodes
are saved compactly (fields at their default, and what an episode's facts give again, are left out; confidence keeps full precision), and
every saved belief is checked on load: a damaged record throws rather than teaching the NPC nonsense. `importNpc` and `importState` also
refuse a save whose lies the current world's rules (or the save's own card) do not allow. All six methods are bridge methods. Lower-level: `BeliefStore`, `BELIEF_SOURCES`, `BELIEF_LIMITS`, `RELATIONS`, `DEFAULT_IMPLIES`, `eventTriples`, `impliedBy`,
`learn`, `clashes`, `sourceWeight`, `observeEvent`, `informNpc`, `noticeChance`, `personSalience`, `trustIn`, `PERCEPTION`, `TIES`.

## 16. Intentions and tick() (PULSE 3.0)

The third piece of PULSE 3.0 (`pulse-intentions.mjs`): after a reaction, an NPC may mean to do something about it later, such as telling a
friend, reporting it, keeping away from you or getting back at you. Each `tick()` sends due intentions to the game as `npc_action` events.
The priors below are hand-written; build step 4 adds a learned part on top (section 17). A `tell` reaching its listener is step 5.

```js
pulse.observe({ facts: { actor: 'player', act: 'arrive', object: 'car', place: 'park', tags: ['vehicle', 'expensive'] },
  witnesses: [{ id: 'rose', distance: 10 }] }, { now });
// -> witnesses[0].intention: { id: 'i1', action: 'tell', to: 'bisi', fact: { subject: 'player', relation: 'owns', object: 'car' },
//      about: 'player', eventId: 'e1', createdAt, dueAt, deadline, strength: 0.52, persistence: 0.5, status: 'pending', why: {...} }
pulse.intentions('rose');                                     // -> active intentions; { status: 'all' | 'done' | ... } for others
pulse.tickAll({ now: now + 4 });                              // -> { rose: { brokenPromises: [], intentions: { emitted: [...], waiting, expired, blocked, dropped }, learning: {...} } }
pulse.drainEvents();                                          // -> [{ type: 'npc_action', npcId: 'rose', action: 'tell', to: 'bisi', fact, intentionId: 'i1', ... }]
const plan = pulse.intend('rose', { action: 'confront', target: 'bisi', strength: 0.8 }, { now });   // a scripted intention, checked against the rules
pulse.cancelIntention('rose', plan.intention.id, { now });    // -> { ok: true, intention: { ..., status: 'cancelled' } }
```

**Steps 5-7 in `observe()`**, for every witness who noticed (not the actor itself; text alone gives no reaction until step 8):

5. *Emotion*: 2.1's reaction feelings, felt more strongly when the event knocked down something the NPC believed (up to x1.5 with surprise).
6. *Reaction*: 2.1 reaction scoring (`react()`'s), from the facts: `act` (a pack action, if one has that id), `tags`, and the optional
   `facts.morality` (-100..100) and `facts.severity` (0-100). The `target` is the victim when the act is bad and the one helped when it is
   good. For the player's acts the relationship moves as `react()` moves it. For another NPC's act only feelings change, and the NPC's
   closeness to that person (`setPerson`) stands in for the relationship: a friend's misdeed is judged more kindly than an enemy's.
7. *Intention*: the action policy, `score(a) = prior(a | temperament, reaction) + learned(a)` (section 17), picks with a seeded softmax
   `P(a) = e^(score/T) / sum e^(score/T)`, `T = 0.2 + 0.8 x impulsiveness / 100` (impulsive NPCs choose more randomly).

| reaction | follow-through actions it can lead to (base prior) |
|---|---|
| approve | tell 0.35 · seek 0.25 · ignore 0.45 |
| amused | tell 0.45 · ignore 0.5 |
| indifferent | tell 0.05 · ignore 1 |
| gleeful | tell 0.6 · ignore 0.3 |
| grateful | thank 0.8 · seek 0.35 · tell 0.3 · ignore 0.1 |
| disapprove | tell 0.45 · report 0.3 · avoid 0.3 · warn 0.3 · ignore 0.4 |
| fearful | avoid 0.7 · flee 0.5 · warn 0.35 · report 0.3 · tell 0.25 · ignore 0.05 |
| outraged | confront 0.6 · report 0.45 · tell 0.4 · retaliate 0.3 · avoid 0.3 · ignore 0.05 |
| hurt | avoid 0.6 · tell 0.4 · retaliate 0.25 · confront 0.25 · ignore 0.2 |

Temperament, emotions and beliefs move these. Assertiveness, confidence and anger favour `confront`. Anxiety and shyness favour `avoid`
(fear also `flee`). Discipline favours `report`. A grudge, anger and little empathy favour `retaliate`. Sociability, being talkative and
news the NPC has just learned favour `tell`. Empathy favours `warn` and `thank`, and happiness `thank` and `seek`. A stronger feeling means
more follow-through, and a calm NPC lets more go. A believed-rich target (`(x, is, rich)` at 0.6 or more) makes `ask_for_money` an option
for an approving, amused, indifferent, gleeful or grateful NPC, likelier with assertiveness and ambition and low empathy. `ignore` is always
an option and means no intention. The exact table is `INTENTION_PRIORS` and `priorScores()`.

**The rules come first.** Each action is checked against the world's rules toward its target (the actor) or its listener before it is
scored: a masked action is never scored (`considered.blocked`). `tell` needs a listener: someone the NPC knows (`people`) who is an NPC in
this game, closest first, never the actor or another witness. It also needs a fact the NPC saw and may say: not worked out, not its secret,
not against `forbidFacts` or `canLie`. `warn` needs someone close (family, partner, friend, or closeness 60+). The fact passed on is the most
telling one: a specific rule's fact (owns an expensive car) before the plain act, and where it happened last.

An intention: `{ id, action, target (who it is aimed at), to (who hears it, for tell and warn), fact, about (whose act it was), eventId,
createdAt, dueAt, deadline, strength (0-1: how much the event mattered and how clearly the NPC chose), persistence (0-1), status,
durationHours? (avoid), reason?, why: { reaction, stance, intensity, T, p } }`. Status is `pending` (not yet due), `due` (due, waiting),
`done`, `expired`, `blocked`, `dropped` or `cancelled`.

| temperament | effect |
|---|---|
| delay | impulsive NPCs (75+, or `spontaneous`) act at once; `avoid` and `flee` are always at once; otherwise a few hours per action, longer for the unhurried and disciplined, longer still for a `procrastinator`, scaled to the game day |
| deadline | from when it was formed: `tell` 1 day, `warn` half a day (news goes stale); other goals a day or more, stretched by persistence |
| persistence | 0.3 + 0.4 x discipline; `grudge_holder` +0.4 for hostile goals (report, confront, retaliate, avoid); `perfectionist` +0.1; `forgetful` -0.3; `procrastinator` -0.1 |
| grudges | a hostile goal held at persistence 0.8+ is kept alive once past its deadline, a little weaker |
| forgetting | a `forgetful` NPC drops a third of its intentions (seeded) when they fall due (`reason: 'forgot'`) |

At most 5 intentions are active per NPC. The same goal again (same action, target, listener and fact) reinforces the one held. When all 5
are held, a stronger newcomer replaces the weakest (`change: 'replaced'`) and a weaker one is not taken up (`change: 'not_taken'`). The last
10 finished intentions are kept for `reportOutcome()` (section 17). The same event id seen twice forms nothing twice.

**`tick(id, { now, nearby? })` and `tickAll`** (also loneliness and promises, as in 2.1): every due intention is checked against the
rules once more, as they stand now. For a tell or warn the fact is checked too: `forbidFacts`, the teller's secrets, `canLie`. A refusal
ends it as `blocked` (with the `rule`), and nothing goes out. An NPC passes on only what it still believes (confidence 0.3 or more), and a
listener who has left the game drops the intention. `nearby` (`{ npcId: [ids] }` or `(npcId) => [ids]`), when given for an NPC, makes an
intention aimed at someone wait until they are around. At most 3 NPC-to-NPC tells (`tell`, `warn`) go out per tick (per value of `now`) across all NPCs;
the rest wait for the next tick. Then the intention is `done` and the game gets an `npc_action` event (section 10) to carry out.
An intention that no tick saw while it was due (an NPC far away, ticked rarely) catches up at the next tick: it goes out with `late: true`
and its `dueAt`. One that was due and kept waiting (target away, gossip budget) until its deadline passed expires. The tick
result for an NPC gains `intentions: { emitted, waiting, expired, blocked, dropped }` only once it has intentions, so a 2.1 game's tick
results are unchanged.

**`intend(id, { action, target?, to?, fact?, about?, strength? (0-1, default 0.7), delay? (hours), window? (days) }, { now })`** lets the
game give an NPC an intention (a scripted plan). The actions an intention can hold are `INTENTION_ACTIONS`: tell, warn, report, confront,
retaliate, avoid, flee, seek, thank, ask_for_money. `tell` and `warn` need `to`, another NPC, and `tell` needs a `fact`. The rules are
checked first (`{ ok: false, rule, reason }`), and again at the tick. A scripted tell is not dropped when the NPC does not believe its fact: the game chose what it says (the rules still apply). **`cancelIntention(id, intentionId, { now, reason? })`** ends an
active one. **`intentions(id, { status? })`** lists them. All three are bridge methods.

The save holds each NPC's intentions (active ones and the short history) once it has any, checked on load: an unknown action or status,
a bad number, a repeated id or more than 5 active throws. Everything is seeded per NPC: the same seed and events give the same intentions
and events, byte for byte. Lower-level: `INTENTION_ACTIONS`, `INTENTION_PRIORS`, `INTENTION_LIMITS`, `INTENTION_STATUS`, `priorScores`,
`softmaxPick`, `temperatureOf`, `persistenceOf`, `delayOf`, `listenersOf`.

## 17. Action learning and reportOutcome() (PULSE 3.0)

The fourth piece of PULSE 3.0 (`pulse-learning.mjs`): NPCs learn from how their actions went. An NPC whose confrontations keep going
badly confronts less; one whose warnings are welcomed warns more. Learning lives in the save, is seeded and exact (no randomness of its
own), and only nudges: the rules still come first, and the learned part of a score is capped at 30% of the hand-written prior.

```js
const shove = { facts: { actor: 'player', act: 'shove', target: 'carl', tags: ['rudeness', 'violence'], morality: -80, severity: 70 },
  witnesses: [{ id: 'bo', sure: true }] };                    // bo: assertive and confident, carl's friend
const it = pulse.observe(shove, { now }).witnesses[0].intention;   // -> { id: 'i1', action: 'confront', target: 'player', dueAt: 7.72, ... }
pulse.tickAll({ now: it.dueAt });                             // the npc_action event carries intentionId 'i1'; the game plays the scene out
pulse.reportOutcome('bo', it.id, { outcome: 'failure', goalMet: false, relationship: -10 }, { now: it.dueAt + 0.5 });
// -> { ok: true, npcId: 'bo', intentionId: 'i1', reward: { r: -0.545, game: -1, mood: -0.15, goal: 0, eta: 0.0415 },
//      learned: { before: 0, after: -0.1979 }, felt: { frustrated: 7.7, disappointed: 6.4, angry: 5, ... }, relationship: { player: -10 } }
pulse.learning('bo');
// -> { outcomes: 1, rbar: -0.0545, actions: { confront: { size: 0.0669, top: [['bias', -0.0226], ...] } },
//      expectations: { total: 1, counts: { shove: 1, rudeness: 1, violence: 1 } }, drift: {}, lastDay: 1 }
pulse.tick('bo', { now: 30 });                                // a new day: -> learning: { learned: [], consolidated: { days: 1, beliefs: 1, drift: { assertiveness: -0.5 } } }
```

**The learned part.** `score(a) = prior(a) + clip(w_a · x, ±0.3 |prior(a)|)`. `x` is the context (`FEATURES`, 50 numbers, each -1..1): a
bias, the 12 emotions, 8 personality values (sociability, assertiveness, empathy, confidence, impulsiveness, discipline, emotional control,
trust), the relationship to the target (the player relationship, or `people` closeness for an NPC), the NPC's confidence in its top 3
beliefs about the target, the reaction it had, and the event's act and tags hashed into 16 slots. `w_a` is one weight per feature for
each action, each in -1..1. An NPC learns only for actions it has tried, so it starts at zero and its first choices are the priors.
`observe()`'s `considered` shows `prior`, `learned` (only once something has been learned) and `scores`; an intention's `why.learned` is
the learned part of the chosen action. Masked actions are still never scored, and a learned weight cannot unmask anything.

**`reportOutcome(id, intentionId, result, { now })`** says how an intention the NPC carried out went (`intentionId` is on its `npc_action`
event). `result` is a number -1..1, a word (`'success'` 1, `'partial'` 0.5, `'neutral'` 0, `'failure'` -1, or `'not_attempted'`), or
an object:

| field | meaning |
|---|---|
| `outcome` | how it went for the NPC, -1..1 or a word |
| `goalMet` | `true` or `false`: did it get what it wanted. Left out, the goal is **not known**: it is left out of the reward, never assumed from the outcome |
| `relationship` | how the scene changed the NPC's tie to the one it was aimed at, -100..100: the player relationship, or `people` closeness |
| `attempted` | `false` (or the word `'not_attempted'`): the game could not play it out (the target had gone by the time it got there, the scene never happened). Nothing is felt or learned; no other field may be given |

The outcome and the goal are separate. The outcome is how it went for the NPC, and it is what the NPC feels: pleased after a success,
frustrated and let down after a failure, angry too after a failed `confront` or `retaliate`, more strongly the further from 0. The goal
is whether it got what it wanted. A confrontation can go well (`outcome: 'success'`) and still not get the player to pay back the money
(`goalMet: false`). The tie moves, and the NPC learns.

The reward is `r = 0.5 × outcome + 0.3 × change in its mood since it acted (÷30) + 0.2 × goal met`, in -1..1. A part that is not known
is left out, and the others share its weight: no goal gives `0.625 × outcome + 0.375 × mood`, no outcome `0.6 × mood + 0.4 × goal` (the
spec's rule), neither the change in mood alone. So a neutral outcome with the goal unknown counts the mood only, never a met goal. The
update is `w_a ← w_a + η (r − r̄) x` and `r̄ ← 0.9 r̄ + 0.1 r`, where r̄ is the NPC's running average reward. `η = 0.05 × 0.5..2`, set
by how strong its top feeling was when it chose: big moments teach more. Each intention is learned from once. A report for one that is
not `done` gives `{ ok: false, reason: 'the intention was not carried out (blocked)' }`, and a second report gives `'already
reported'`. A scripted intention (`intend()`) records the outcome and how the NPC felt but teaches nothing (`learned: null`): the game
chose it, not the NPC. Bad input (an unknown field, an outcome out of range, `goalMet` not true or false) throws.

**Only what the NPC actually tried teaches it.** NPCs are not punished for decisions they never had a chance to carry out:

| what happened | status | what it learns |
|---|---|---|
| it acted, and the game reported how it went | `done` | from the report (outcome, its mood, the goal if the game knows it) |
| it acted, and the game reported nothing | `done` | at its deadline (and at least a quarter of a day after acting), from the change in its mood alone: neither the outcome nor the goal is known |
| it acted late, because nobody ticked it while it was due | `done`, event `late: true` | as any action it took |
| it went out, but the game could not play it out | `done`, outcome `attempted: false` | nothing (`reportOutcome(..., 'not_attempted')`) |
| its target or listener was never around before the deadline (`nearby`) | `expired`, `cause: 'target_unavailable'` | nothing |
| the simulation held it back (the gossip budget) until the deadline | `expired`, `cause: 'delayed'` | nothing |
| the world rules forbade it when it fell due | `blocked` (`reason`: the rule) | nothing |
| it forgot, stopped believing what it meant to pass on, its listener left, or a stronger intention replaced it | `dropped` | nothing |
| the game cancelled it | `cancelled` | nothing |

An expired intention keeps `reason: 'deadline'` (as in step 3) and gains `cause` when PULSE knows why it never went out. The tick
result for an NPC with 3.0 state gains `learning: { learned: [{ id, action, r, eta, learned: { before, after }, rbar }], skipped?: [{ id,
action, status, reason, cause? }], consolidated? }`: `skipped` lists the NPC's own choices that ended without teaching it anything.
A game that knows the NPC could not act after the `npc_action` event went out should report `'not_attempted'`. Otherwise, at the deadline,
the NPC learns from its own change in mood, which is small when nothing happened.

**The daily pass** (consolidation), run by the first `tick()` of each new game day for each NPC (a long gap catches up at once and is
reported as `consolidated: { days, beliefs, drift }`). After a long gap each belief fades only for the days it has itself gone
unrefreshed: one refreshed halfway through a ten-day gap fades five days, one refreshed in the last day not at all. So ticking every day
or once after the gap gives the same beliefs. The first tick only starts the clock: nothing fades for days before an NPC's first pass.

| what | each day |
|---|---|
| learned weights | shrink 1% toward 0: old lessons fade unless repeated |
| player expectations | counts shrink 5% |
| beliefs | 2% of the way back toward 0.5 for each whole day the belief has gone unrefreshed (seen, told or contradicted again), only from above (being left alone never makes a belief surer). Locked facts and the NPC's own lies never move |
| temperament | each strong event (a reaction of intensity 70+, or an outcome with \|r\| 0.5+) moves one or two personality values by 0.5, never more than 10 from the values the NPC was born with |

| strong event | temperament drift |
|---|---|
| fearful | confidence and risk tolerance down |
| outraged | patience and emotional control down |
| hurt | trust down |
| grateful | trust up |
| outcome of confront, retaliate, ask_for_money | assertiveness up after success, down after failure |
| outcome of seek, thank, tell | sociability |
| outcome of warn | empathy |
| outcome of report | discipline |

`learning(id).drift` shows how far each value has moved from birth. Drifted values keep their half points through a save.

**Player expectations.** Each NPC counts the player's acts it witnesses, by act and tag. Surprise is `−log2(count / total)` for the rarest
of the act's tags, capped at 4 (never seen: 4; nothing seen yet: 0). It makes the NPC feel more strongly, up to ×1.5, as a contradicted
belief does (the larger of the two counts). `observe()` shows it per witness of the player's acts as `expected: { surprise, scale }`.

**Saves.** Once an NPC has 3.0 state, its record gains `learning`: weights for the actions it has learned about, r̄, expectation counts,
birth values, waiting temperament nudges (at most 48) and the last day of the pass. An intention keeps its `x` until it has been learned
from (`intentions()` does not show `x`). This is about 0.6 KB for an NPC that has learned one action, and 3 KB after thousands of events
across all of them, checked on load. The same seed, events and outcomes give the same weights, byte for byte. `reportOutcome` and
`learning` are bridge methods. Lower-level: `LEARNING`, `FEATURES`, `features`, `learnedTerm`, `rewardOf`, `banditUpdate`,
`expectSurprise`, `consolidate`, `REACTION_DRIFT`, `OUTCOME_DRIFT`.

## Lower-level modules

Exported from `pulse-index.mjs` for hosts that want finer control: `NpcMemory`, the emotion functions (`stimulate`, `emotionValues`,
`describeEmotion`, `expression`, ...), `evaluateStyle` / `styleTendencies` / `toneToStyles` / `styleToTone` / `describeCompatibility`,
`decisions.*`, `effects.*`, `ConversationManager`, `validateThreads`, `InitiationPlanner`, `createContent`, `definePack`, `makeClock`,
`createBridge`, plus PULSE 1's `generateProfile`, `respond`, `renderOutcome`, `toneScores`, `makeRng`, `validateLibrary(content?)`. Lower-level
functions take an optional `content` (in `respond`'s context, `generateProfile`'s options, `toneScores`' third argument) and default to the
core library. See the header comment of each `pulse-*.mjs` file for its function list.

## Data structures

**NPC record** (`exportNpc`): `{ stateVersion, id, name, profile, relationship: { value, trust }, emotions: { v, at }, memory, contact: {
lastAt }, conversation: { active, log, seq }, initiation: { lastAt, lastByThread, day, sentToday, pending, unanswered, nudged }, flags,
circumstances }`. `profile` is the unchanged PULSE 1 profile `{ version, presetId, personality, traits, communication }`.

**Memory**: `{ id, kind, subject, summary, importance, valence, tags, topic, data, halfLife, createdAt, touchedAt, strength, recalls }`.

**Thread** (library format, unchanged; new optional `initiate` fields documented in `pulse-conversations-extra.mjs`): `{ id, category,
initiate: { weight, minRel, maxRel, slots, cooldownHours, needs, traitBoost, mood, kind, emotions?, emotionBoost?, memory?, memoryBoost?,
maxRelWhen?, circumstances?, requireCircumstance?, circumstanceBoost? }, affinity, light?, playerTopic: { label, lines, minRel }, entry: { npc, player },
chain, nodes }`. `light: true` marks small talk that an angry NPC refuses (default: categories `small_talk`, `plans`, `affection`). Options support
`requires: { rel: [min, max], flag, notFlag, trait }`, `rel` (relationship change when chosen), `set` (flags), `emit` (an event); nodes support
`set`, `emit` and, on end nodes, `rel`.

## Integration examples

* `examples/quickstart.mjs`: the whole API in about 40 lines.
* `examples/maple-street.mjs`: a fictional cozy-town game that owns its clock, calendar, coins and inbox, and uses PULSE only through
  the SDK and events (plan → calendar entry, favour → coins), with its own small pack.
* `examples/fantasy-tavern-pack.mjs`: a content pack using every pack feature.
* `examples/godot/pulse_client.gd`: a Godot 4 autoload that talks to `bin/pulse-server.mjs`.
