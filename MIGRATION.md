# Migrating to PULSE 2.1

## PULSE 3.0 work in progress

PULSE 3.0 is being built in steps on top of 2.1 (see the PULSE 3.0 technical spec). Each step is additive: **code that does not use the
new calls behaves exactly as before, output for output**, and old saves load unchanged.

| Step | Added | Changes for existing code |
|---|---|---|
| 1. World card and rules mask | `pulse-world.mjs`; `world` constructor option; `setWorld`, `getWorld`, `checkAction`, `allowedActions`, `checkLine` (also bridge methods); `--world` server option | None unless you set a world card with rules. With rules, `react()` may replace a forbidden `behaviour` with a milder one (or `null`) and drop its `npc_reaction` event; NPC lines that break line rules (text, move or tags) become the fallback line; threads the rules rule out are not offered; `pollInitiations` returns `[]` and NPC-initiated conversations are refused when `canStartConversations` is `false`; results that were changed carry a `blocked` list. `exportState()` gains a `world` field only when the card sets something. |
| 2. Beliefs and `observe()` | `pulse-beliefs.mjs`, `pulse-observe.mjs`; `observe`, `inform`, `believe`, `beliefs`, `setPerson`, `people` (also bridge methods); `beliefs` and `people` in `registerNpc`; world card `relations` and `implies`; memory kind `episode` | None unless you call them. The new `episode` memories do not count toward an NPC's feelings about the player. NPC records gain `beliefs` / `people`, and `exportState()` gains `eventSeq`, only once used; `getNpc()` then shows `beliefCount`. Contradictions shift emotions (surprise, or cornered for an NPC's own lie). Episodes have their own 200 cap (`maxEpisodes`), so they never push 2.1 memories out; `NpcMemory` prunes the two pools apart (identical to 2.1 when there are no episodes). With beliefs in use, `setWorld`, `importNpc` and `importState` refuse a card or save whose lies the rules do not allow, and a damaged belief record in a save throws. A repeated claim (same origins) does not strengthen a belief; `inform(id, { source: 'system', ... })` is the game's own, unrestricted word. Dialogue lines do not yet carry speaker and fact metadata to the line checker (build step 6 must add it). |
| 3. Intentions and `tick()` | `pulse-intentions.mjs`; `intentions`, `intend`, `cancelIntention` (also bridge methods); the `npc_action` event; `tick`/`tickAll` option `nearby`; `facts.morality` and `facts.severity`; `observe` option `react`; `evaluateReaction` option `about`; `applyReaction(npc, r, now, { emotionScale, emotionsOnly })` | None for 2.1 code: `react()`, `tick()` and every 2.1 call give the same results (checked against a long 2.1 session, output for output). **`observe()` changes from step 2**: witnesses now feel, react (for the player's acts the relationship moves as with `react()`) and may form intentions. `observe(event, { now, react: false })` is step 2 exactly. A tick result gains `intentions` only for NPCs that have some. |
| 4. Action learning | `pulse-learning.mjs`; `reportOutcome`, `learning` (also bridge methods); `considered.prior` / `considered.learned` and `why.learned` in `observe()`; `expected` for witnesses of the player's acts; the tick result's `learning`; `react()` option `eventId`; an expired intention's `cause` | None for 2.1 code (the 2.1 session check above still matches output for output). For NPCs with 3.0 state (beliefs, people or intentions): a learned part is added to the action scores (at most 30% of each prior, so the step 3 priors still lead), the first `tick()` of each game day runs a daily pass (learned weights fade 1%, beliefs nobody refreshed drift 2% toward 0.5 from above, locked facts and lies never), strong events nudge personality values by 0.5 (at most 10 from birth), and a player act the NPC rarely sees from you is felt up to x1.5 more strongly. The tick result gains `learning` for those NPCs. NPC records gain `learning` (about 0.6-3 KB), and an intention keeps its context `x` (about 300 bytes) until it has been learned from. `reportOutcome(npcId, intentionId, result)` takes the NPC id first (the spec writes `reportOutcome(intentionId, result)`): intention ids are per NPC. Whether the NPC got what it wanted (`goalMet`) is separate from the outcome: left out, it is not known and is left out of the reward (never taken from the outcome). Only actions the NPC actually tried teach it: expired (target never around, or held back by the gossip budget), blocked, dropped and cancelled intentions teach nothing, and `reportOutcome(..., 'not_attempted')` says the game could not play one out. An expired intention keeps `reason: 'deadline'` as in step 3 and gains `cause` (`target_unavailable` or `delayed`). **`observe()` and `react()` for the same act**: pass `react(id, act, { eventId })` with the act's id and the NPC reacts once, whichever comes first (API.md section 15, "One act, one reaction"). Without it, calling both still counts the act twice, as in step 3; a game that only calls `react()` is unchanged. The NPC record gains `appraised` (a note of the acts it reacted to, kept one game day, at most 16) only once `observe()` or `react(..., { eventId })` is used. |

**Save size (measured; the rest is step 9).** Saves are JSON. Episodes and beliefs are saved compactly (defaults, and what an episode's
facts give again, are left out; confidence keeps full precision, so a restored game carries on exactly). A busy NPC (200 episodes, 150
beliefs) saves at about 79 KB: an episode about 180 bytes, a belief about 280 (it records the origins it rests on). Useful memory is not
cut to reach a size: the spec's flat 8 KB per NPC will be reassessed per simulation tier (full, lightweight, background, dormant NPCs),
and build step 9 investigates compact and compressed saves. The 2.1 parts of a save are unchanged byte for byte.

**Nothing needs to be converted by hand.** PULSE 1 profiles, NPC records and PULSE 2.0 saves keep working.

## Coming from the original (Hyperton) build

The original build mixed one game's setting into the core. In 2.1 that content lives in an optional pack, `packs/hyperton.mjs`:

| Moved to the pack | Was |
|---|---|
| `hero_news` thread (category `hyperton`) | a core thread |
| `sparring`, `patrol_ride` activities and their phrases | core activities |
| `hero_news` in the follow-up chains of `weekend_plans`, `food_talk`, `gossip` | core chains |

Other neutral rewording in the core library: the `gossip` rumour is no longer about heroes and villains, the shared plan menu offers
`walk` instead of `sparring`, and the `nudge` joke "busy saving the world" became "busy being extremely important".

To keep the original behaviour, load the pack:

```js
import hyperton from './packs/hyperton.mjs';
const pulse = new Pulse({ seed: 'hyperton', packs: [hyperton] });
```

With the pack loaded, `respond()` produces the same replies as the original build for the same inputs, with one fix: a placeholder that
starts a sentence is now capitalised ("Not then. Tomorrow works." instead of "Not then. tomorrow works.").

Without the pack, using `sparring` or `patrol_ride` throws `Unknown activity` (with the list of known ones), and saves made with the pack
refuse to load into an instance that does not have it.

## What changed in the core files

| File | Change |
|---|---|
| `pulse-data.mjs` | `sparring` and `patrol_ride` moved to the Hyperton pack. `DEFAULT_CONTEXT` gains `scoreBias: 0` and `toneBias: null`. Comments no longer name a game. |
| `pulse-library.mjs` | The two activity phrases moved to the pack. All other lines unchanged. |
| `pulse-conversations.mjs` | `hero_news` moved to the pack; neutral rewording listed above. |
| `pulse-engine.mjs` | Every function takes an optional `content` (defaults to the core library). `respond()` honours `ctx.scoreBias` / `ctx.toneBias` and rejects unknown activities. New: `renderOutcome()`, `fillPlaceholders()`. `migrateProfile()` now repairs and validates profiles. `renderPlayerOption()` defaults to a seeded generator instead of `Math.random`. |
| `pulse-emotions.mjs` | `stimulate()` accepts custom stimuli: `{ type, magnitude, effects: { emotion: delta } }`. |
| `pulse-initiation.mjs` | Days and slots come from a configurable clock (`pulse-time.mjs`); the default clock matches the old fixed hours. |
| New files | `pulse-content.mjs` (packs), `pulse-time.mjs` (clock), `pulse-bridge.mjs` + `bin/pulse-server.mjs` (any engine), `packs/`, `INTEGRATING.md`. |

## 1. Existing NPC profiles

A PULSE 1 NPC is `{ id, name, pulse: <profile> }`. Register it as is:

```js
pulse.registerNpc({ id: npc.id, name: npc.name, pulse: npc.pulse, relationship: yourRelationshipValue });
```

The profile is adopted unchanged (a valid profile comes back deep-equal). `migrateProfile(profile)` is applied first and only repairs
problems: missing sliders become 50, values are rounded and clamped to 0-100, unknown traits are dropped, and a missing or incomplete
`communication` block is derived from the personality (deterministically). You can call it yourself on stored profiles.

If you generated NPCs with `generateProfile({ seed })`, calling `registerNpc({ id, seed })` produces the same profile as before.

New per-NPC state starts neutral: relationship from your value (default 50), earned trust derived from the trust slider, resting
emotions for that personality, empty memory.

## 2. Relationship values

PULSE keeps its own relationship (0-100) and earned trust per NPC and updates them from interactions. If your game already tracks a
relationship, either:

* **Host-owned**: call `pulse.setRelationship(id, value)` before interactions, or pass `{ relationship: value }` to `interact`. PULSE
  builds on what you give it. Read `pulse.getNpc(id).relationship` afterwards if you want PULSE's adjusted value; or
* **PULSE-owned**: set it once at registration and read it back.

Map your own scale to 0-100 first (50 = neutral).

## 3. Existing saves

| You have | Do this |
|---|---|
| Only PULSE 1 NPC records (`{ id, name, pulse }`) | `pulse.importNpc(record)` for each, or `pulse.importState({ npcs: records })`. Records without `stateVersion` are treated as PULSE 1 and given fresh neutral state. |
| A PULSE 2.0 `exportState()` | `pulse.importState(saved)`. Missing fields are filled with defaults, profiles are re-validated, memories are restored, ids continue without collision. If it used `sparring`/`patrol_ride` or `hero_news`, load the Hyperton pack. |

The `seed` should be the one your game used before so behaviour stays consistent. `importState` also adopts the seed stored in a save.

## 4. Code that called `respond()` directly

It still works. To get the new behaviour (memory, emotion, relationship) go through `pulse.interact(...)` instead. If you keep calling
`respond()` yourself, feed in `scoreBias`, `toneBias`, `mood` and `relationship` from `pulse.explain(id, { now })`, and pass
`content: pulse.content` if you use packs.

## 5. Things to decide for your game

1. **Setting.** Write a pack for your world (INTEGRATING.md §6), or load `packs/hyperton.mjs` for the original one.
2. **Time.** Decide what one game-hour is and pass `now` consistently; configure `time` if your days are not 24 hours.
3. **Availability.** Map your schedule to `free | working | busy | sleeping` for `pollInitiations`.
4. **Events.** Handle `plan_agreed`, `favour_granted` and friends (see API.md). PULSE will not do it for you.
5. **Engine.** JavaScript games import PULSE; other engines use `bin/pulse-server.mjs`.
6. **Pacing.** Tune `initiationRate` and `globalMaxPerDay`.

## Verifying a migration

Run `npm test`; then, for your own data, register your NPCs and compare `pulse.getNpc(id).profile` with the stored profile
(`JSON.stringify` equality holds for valid profiles).
