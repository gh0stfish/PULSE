// PULSE SDK: the one class a game talks to.
//
//   const pulse = new Pulse({ seed: 'my-game', packs: [myGamePack], time: { hoursPerDay: 24 } });
//   pulse.registerNpc({ id: 'ava', name: 'Ava' });                       // create (or adopt an existing PULSE 1 profile)
//   pulse.react('ava', 'stole_bread', { now, lines: 1 });                // -> how Ava reacts to something the player did (your game's actions)
//   pulse.interact('ava', 'hangout', { now, activity: 'coffee' });       // -> reply + events; PULSE remembers and feels
//   pulse.startConversation('ava', { now, threadId: 'rough_day' });      // -> node view; then chooseOption(...)
//   pulse.pollInitiations({ now, availability });                        // -> NPC-initiated contacts
//   const saved = pulse.exportState();  pulse.importState(saved);        // storage-independent save/load
//
// PULSE never touches the game: everything it wants the game to DO comes back as `events` (plain objects). `drainEvents()` returns
// everything not yet collected. All time is the host's `now` (game hours). All randomness is seeded. Every return value is plain,
// JSON-safe data, so the same API works over the JSON bridge (pulse-bridge.mjs) from any engine.

import { generateProfile, migrateProfile, validateLibrary, playerOptions, renderPlayerOption, makeRng } from './pulse-engine.mjs';
import { createNpcState, serializeNpc, restoreNpc, STATE_VERSION } from './pulse-state.mjs';
import { EMOTIONS, stimulate, emotionValues, describe, moodOf, absence } from './pulse-emotions.mjs';
import { ConversationManager, buildThreadLibrary, validateThreads } from './pulse-conversation-manager.mjs';
import { InitiationPlanner } from './pulse-initiation.mjs';
import { decideInvitation, decideRequest, reactSocial, decideForgiveness, decideRisk, decideSocialPreference, decideDisagreement, decidePressure, decideProblem, speak, gather } from './pulse-decisions.mjs';
import { applyInteraction, applyApology, applyGameEvent, shiftRelationship, feel } from './pulse-effects.mjs';
import { createContent, resolveStimulus, describeContent } from './pulse-content.mjs';
import { makeClock } from './pulse-time.mjs';
import { evaluateReaction, opinionOf, attitudeToward, conformity } from './pulse-reactions.mjs';
import { applyReaction } from './pulse-effects.mjs';
import { observeEvent, informNpc, ensureBeliefState, viewBelief } from './pulse-observe.mjs';
import { normTriple, clashes } from './pulse-beliefs.mjs';
import { normPerson } from './pulse-state.mjs';
import { defineWorld, DEFAULT_WORLD, checkAction, fallbackAction, maskActions, checkLine, gateLine, describeWorld, excludedByRules } from './pulse-world.mjs';
import { INTENTION_ACTIONS, INTENTION_LIMITS, priorScores, softmaxPick, temperatureOf, listenersOf, makeIntention, addIntention, activeIntentions,
  isActive, endIntention, forgets, viewIntention } from './pulse-intentions.mjs';
import { LEARNING, features, learnedTerm, ensureLearning, peakEmotion, etaFor, moodNow, rewardOf, banditUpdate, expectSurprise, countExpect,
  noteStrongReaction, noteStrongOutcome, consolidate, describeLearning } from './pulse-learning.mjs';

export const PULSE_VERSION = '2.1.0';
const SOCIAL_INTENTS = ['greet', 'check_in', 'compliment', 'tease', 'ask_advice'];
const DECISIONS = { risk: decideRisk, social_preference: decideSocialPreference, disagreement: decideDisagreement, pressure: decidePressure, problem: decideProblem, forgiveness: decideForgiveness };
const json = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));

export class Pulse {
  // options: { seed, packs?, content?, time?: { hoursPerDay, slots, fallbackSlot, quietSlots }, threads?, excludeThreads?, excludeCategories?,
  //            globalMaxPerDay?, initiationRate?, unansweredLimit?, nudgeAfterHours?, endHooks?, world? }
  constructor(options = {}) {
    this.seed = options.seed ?? 'pulse';
    this.content = options.content ?? createContent(options.packs ?? []);
    if (options.threads) this.content = { ...this.content, threads: options.threads };
    this.clock = makeClock(options.time ?? {});
    this.npcs = new Map(); this.events = []; this.eventSeq = 0;
    this._exclude = { threads: options.excludeThreads ?? [], categories: options.excludeCategories ?? [] };   // the host's own exclusions
    this.conversations = new ConversationManager({ content: this.content, seed: this.seed, excludeThreads: options.excludeThreads, excludeCategories: options.excludeCategories, endHooks: options.endHooks });
    this.initiation = new InitiationPlanner({ content: this.content, clock: this.clock, seed: this.seed, globalMaxPerDay: options.globalMaxPerDay, rate: options.initiationRate,
      unansweredLimit: options.unansweredLimit, nudgeAfterHours: options.nudgeAfterHours, excludeThreads: options.excludeThreads, excludeCategories: options.excludeCategories });
    const errs = validateThreads(this.content.threads, this.content.sharedNodes, this.content).errors;
    if (errs.length) throw new Error('PULSE content has broken threads:\n  ' + errs.slice(0, 10).join('\n  '));
    this.setWorld(options.world ?? DEFAULT_WORLD);
  }

  // ---------- 0. world card and rules (PULSE 3.0) ----------
  // card: { id?, genre?, setting?, era?, tone?, description?, words?: { slot: [words] }, rules?: {...}, actionDefs?, moves? } (see pulse-world.mjs).
  // Send it once per game. The rules are a hard mask on what NPCs do and say, checked before anything goes out.
  // A world whose rules some NPC already breaks (canLie: false while an NPC lies about a locked fact) is refused, and nothing changes.
  setWorld(card) {
    const w = defineWorld(card ?? {}), bad = lieConflicts(w, this.npcs?.values() ?? []);
    if (bad.length) throw new Error(`setWorld: ${bad.join('; ')}`);
    return this._applyWorld(w);
  }
  _applyWorld(w) {
    this._world = w;
    // Every NPC line from a conversation passes the line rules on its way out.
    this.conversations.lineGate = this._world === DEFAULT_WORLD ? null : (text, meta) => gateLine(this._world, text, meta).text;
    // Threads the rules rule out are not offered at all (not run on fallback lines), on top of the host's own exclusions.
    const ex = excludedByRules(this._world);
    for (const part of [this.conversations, this.initiation]) {
      part.excludeThreads = new Set([...this._exclude.threads, ...ex.threads]); part.excludeCategories = new Set([...this._exclude.categories, ...ex.categories]);
    }
    return this.getWorld();
  }
  getWorld() { return describeWorld(this._world); }
  // action: an NPC action id ('tell', 'seek', ...) or { type, target? }; opts: { target? } ('player' or an NPC id). -> { ok, action, target, rule?, reason? }
  checkAction(action, opts = {}) { return checkAction(this._world, action, opts); }
  // opts: { target?, candidates? }. -> { allowed: [ids], blocked: [{ action, rule, reason }] }
  allowedActions(opts = {}) { return maskActions(this._world, opts.candidates, opts); }
  // line: a string or { text, tags?, move?, facts? }; opts: { speaker? } (an NPC id). -> { ok, rule?, reason?, match? }
  // With a speaker, the facts the line states are checked against what that NPC holds too: its secrets are never said, and a fact
  // that contradicts its locked story facts is a lie, which needs canLie.
  checkLine(line, opts = {}) {
    const c = checkLine(this._world, line);
    if (!c.ok || opts?.speaker == null) return c;
    return this._speakerFacts(this._npc(opts.speaker), (typeof line === 'object' && line?.facts) || []);
  }
  _speakerFacts(npc, facts) {
    if (!Array.isArray(facts)) throw new Error('checkLine: facts must be a list of { subject, relation, object?, negated? }');
    const rel = this._world.relations;
    for (const f of facts) {
      const t = normTriple(f), said = [t.subject, t.negated ? 'not' : null, t.relation, t.object].filter(Boolean).join(' ');
      const held = npc.beliefs?.all() ?? [];
      const secret = held.find(b => b.secret && !b.isLie && b.subject === t.subject && b.relation === t.relation && b.object === t.object && b.negated === t.negated);
      if (secret) return { ok: false, rule: 'secret', match: secret.id, reason: `${npc.id} keeps "${said}" secret` };
      const locked = held.find(b => b.locked && clashes(t, b, rel));
      if (locked && !this._world.rules.canLie) return { ok: false, rule: 'canLie', match: locked.id, reason: `"${said}" contradicts a locked story fact ${npc.id} knows, and the world's rules say canLie: false` };
    }
    return { ok: true };
  }
  _gate(text, blocked, what, meta) { const g = gateLine(this._world, text, meta); if (g.blocked) blocked.push({ what, ...g.blocked }); return g.text; }

  // ---------- 1/2. profiles and state ----------
  // spec: { id, name?, pulse? (existing PULSE profile), seed?, presetId?, personality?, traits?, communication?, relationship?, trust?, now?, flags?, circumstances? }
  registerNpc(spec) {
    if (this.npcs.has(String(spec?.id))) throw new Error(`NPC ${spec.id} is already registered`);
    const npc = createNpcState(spec, { content: this.content });
    if (spec.beliefs != null) {   // backstory beliefs, checked against the rules before the NPC exists
      if (!Array.isArray(spec.beliefs)) throw new Error(`NPC ${npc.id}: beliefs must be a list of { subject, relation, object, ... }`);
      for (const b of spec.beliefs) this._believe(npc, b, spec.now ?? 0);
    }
    this.npcs.set(npc.id, npc); return this.getNpc(npc.id);
  }
  removeNpc(id) { this._npc(id); this.npcs.delete(id); return true; }
  hasNpc(id) { return this.npcs.has(id); }
  npcIds() { return [...this.npcs.keys()]; }
  _npc(id) { const n = this.npcs.get(id); if (!n) throw new Error(`Unknown NPC ${id}`); return n; }
  // Read-only snapshot (a copy): profile, relationship, flags... Memories are available through recall().
  getNpc(id) { const n = this._npc(id); const { memory, beliefs, intentions, learning, appraised, ...rest } = serializeNpc(n); return { ...rest, memoryCount: n.memory.all().length, ...(beliefs ? { beliefCount: n.beliefs.size } : {}), ...(intentions ? { activeIntentions: activeIntentions(n).length } : {}) }; }
  // Host-owned values: set the relationship the way your game tracks it (PULSE then builds on it).
  setRelationship(id, value, trust) { const n = this._npc(id); n.relationship.value = Math.max(0, Math.min(100, value)); if (trust != null) n.relationship.trust = Math.max(0, Math.min(100, trust)); return { ...n.relationship }; }
  setCircumstances(id, flags) { const c = this._npc(id).circumstances; for (const [k, v] of Object.entries(flags)) { if (v === false || v == null) delete c[k]; else c[k] = v; } return { ...c }; }
  setFlags(id, flags) { Object.assign(this._npc(id).flags, flags); return { ...this._npc(id).flags }; }
  _env(opts = {}) {
    if (typeof opts?.now !== 'number' || !Number.isFinite(opts.now)) throw new Error('`now` (game hours, a number) is required');
    const env = { availabilityState: 'free', ...opts, content: this.content };
    env.day ??= this.clock.dayOf(env.now);
    env.slot ??= this.clock.slotOf(env.hourOfDay ?? this.clock.hourOf(env.now));
    return env;
  }
  _denv(env) { return { now: env.now, seed: this.seed, availability: env.availability, day: env.day, nonce: env.nonce, content: this.content }; }
  _emit(evts) { this.events.push(...evts); return evts; }
  drainEvents() { const e = this.events; this.events = []; return e; }

  // ---------- time and content ----------
  clockInfo(opts) { const env = this._env(opts); return { now: env.now, day: env.day, hour: this.clock.hourOf(env.now), slot: env.slot, quiet: this.clock.isQuiet(env.slot), hoursPerDay: this.clock.hoursPerDay }; }
  describeContent() { return describeContent(this.content); }
  playerOptions() { return playerOptions(this.content); }
  playerLine(intent, context = {}) { return renderPlayerOption(intent, { ...context, content: this.content }); }

  // ---------- reactions: how NPCs respond to what the player DOES ----------
  // action: an action id from your pack, or { type, label?, tags?, morality?, severity?, victim?, beneficiary? }
  // opts: { now, lines? (0-5, default 1), context? ({ crowd, selfStanding, victimRelation, danger } or (npcId) => {...}),
  //         witnessed? (default true), apply? (default true; false = preview), force?, playerName?, victimName?, nonce?,
  //         eventId? (3.0: the id of the same act given to observe(), so the NPC reacts to it once, whichever call comes first) }
  react(id, action, opts) {
    const npc = this._npc(id), env = this._env(opts);
    if (opts.eventId != null && (typeof opts.eventId !== 'string' || !opts.eventId.trim())) throw new Error('react: eventId must be a non-empty string');
    // One act, one reaction: an NPC that already reacted to this event (in observe() or an earlier react()) is not moved again.
    const prev = opts.eventId != null && opts.apply !== false ? this._appraisal(npc, opts.eventId) : null;
    if (prev) return { npcId: id, eventId: opts.eventId, duplicate: true, reactedBy: prev.by, reaction: prev.reaction, intensity: prev.intensity, stance: prev.stance,
      behaviour: null, lines: [], speaks: false, tone: null, followUp: null, effects: null, applied: false };
    const ctx = typeof opts.context === 'function' ? opts.context(id) : (opts.context?.[id] && typeof opts.context[id] === 'object' && !('crowd' in opts.context) ? opts.context[id] : opts.context);
    const r = evaluateReaction(npc, action, { ...opts, now: env.now, context: ctx ?? {} }, { content: this.content, seed: this.seed });
    if (r.followUp && !this.conversations.eligibility(npc, r.followUp, env, 'npc').ok) r.followUp = null;
    // The rules mask: a behaviour the world forbids is not carried out, and unprompted remarks need canRemark.
    const blocked = [], act = checkAction(this._world, r.behaviour, { target: 'player' });
    if (!act.ok) { const instead = fallbackAction(this._world, r.behaviour, { target: 'player' }); blocked.push({ what: 'behaviour', value: r.behaviour, replacedBy: instead, rule: act.rule, reason: act.reason }); r.behaviour = instead; }
    if (r.lines.length && !this._world.rules.canRemark) { blocked.push({ what: 'lines', rule: 'canRemark', reason: 'NPCs may not speak to the player unprompted' }); r.lines = []; r.speaks = false; r.tone = null; }
    const said = act.ok ? r.behaviour : blocked[0].value;   // the line's move follows what the NPC meant to do
    const meta = { move: said === 'confront' ? 'confront' : said === 'thank' ? 'thank' : 'remark', tags: [r.tone && `tone:${r.tone}`, `reaction:${r.reaction}`].filter(Boolean) };
    r.lines = r.lines.map(l => this._gate(l, blocked, 'line', meta));
    if (r.followUp && !this._world.rules.canStartConversations) { blocked.push({ what: 'followUp', value: r.followUp, rule: 'canStartConversations', reason: 'NPCs may not start conversations with the player' }); r.followUp = null; }
    let effects = null;
    if (opts.apply !== false) {
      effects = applyReaction(npc, r, env.now);
      if (opts.eventId != null) this._noteAppraisal(npc, opts.eventId, 'react', r, env.now);
      if (['confront', 'report', 'flee', 'thank'].includes(r.behaviour)) this._emit([{ type: 'npc_reaction', npcId: id, at: env.now, action: r.action, reaction: r.reaction, behaviour: r.behaviour, intensity: r.intensity, followUp: r.followUp }]);
    }
    return json({ ...r, effects: effects && { relationship: effects.relationshipDelta, trust: effects.trustDelta, emotions: effects.emotionChanges }, applied: !!effects, ...(blocked.length ? { blocked } : {}) });
  }
  // Several NPCs react to the same act (witnesses, a crowd, a whole town). ids: array of NPC ids, or 'all'.
  // `context` may be a function (npcId) => context, or a map { npcId: context }, so each NPC can have its own standing.
  reactAll(ids, action, opts) { return (ids === 'all' ? this.npcIds() : ids).map(id => this.react(id, action, opts)); }
  // How an NPC sees the player overall: { value 0-100, label hostile|cold|neutral|friendly|devoted, trust, sentiment, grievance, warmth }.
  opinionOf(id, opts) { return opinionOf(this._npc(id), this._env(opts).now); }
  // Per-NPC attitude overrides for action tags (-100..100), on top of what their personality implies. null removes one.
  setAttitudes(id, map) { const a = this._npc(id).attitudes; for (const [k, v] of Object.entries(map)) { if (v == null) delete a[k]; else a[k] = Math.max(-100, Math.min(100, v)); } return { ...a }; }
  // What this NPC thinks of each tag right now, and how much they follow the crowd (-1 contrarian .. 1 conformist).
  attitudes(id) { const npc = this._npc(id); return { conformity: Math.round(conformity(npc) * 100) / 100, tags: Object.fromEntries(Object.keys(this.content.tagAttitudes).concat(Object.keys(npc.attitudes)).map(t => [t, Math.round(attitudeToward(npc, t, this.content))])) }; }

  // ---------- 3. interactions ----------
  // intent: hangout | favour | greet | check_in | compliment | tease | ask_advice | apologise
  // opts: { now, activity?, size?, severity?, sincerity?, availability?, availabilityState?, day?, relationship? (host override) }
  interact(id, intent, opts) {
    const npc = this._npc(id), env = this._env(opts), denv = this._denv(env);
    if (typeof opts.relationship === 'number') npc.relationship.value = Math.max(0, Math.min(100, opts.relationship));
    this.initiation.markAnswered(npc);
    let closed = null;
    if (npc.conversation.active) { closed = this.conversations.abandon(npc, env); if (closed.ok) this._emit(closed.events); }   // a fresh direct interaction closes any open chat
    let result, effects, events = [];
    if (intent === 'hangout') result = decideInvitation(npc, { activity: opts.activity, availability: opts.availability }, denv);
    else if (intent === 'favour') result = decideRequest(npc, { size: opts.size ?? 'small', availability: opts.availability }, denv);
    else if (SOCIAL_INTENTS.includes(intent)) result = reactSocial(npc, intent, { availability: opts.availability }, denv);
    else if (intent === 'apologise') {
      const f = decideForgiveness(npc, { severity: opts.severity ?? 50, sincerity: opts.sincerity ?? 60, hoursSince: opts.hoursSince ?? 12, key: 'apology' }, denv);
      const outcome = { forgive: 'warm', partial: 'neutral', withhold: 'cold' }[f.choice];
      const line = speak(npc, 'apologise', outcome, {}, denv);
      result = { ...line, forgiveness: f }; effects = applyApology(npc, f.choice, opts.sincerity ?? 60, env.now);
    } else throw new Error(`Unknown intent ${intent}. Known: hangout, favour, ${SOCIAL_INTENTS.join(', ')}, apologise`);
    if (!effects) effects = applyInteraction(npc, intent, result, env.now);
    if (result.outcome === 'accept' && intent === 'hangout') events.push({ type: 'plan_agreed', npcId: id, at: env.now, activity: opts.activity ?? null, slot: opts.availability?.suggestedSlot ?? null });
    if (result.outcome === 'accept' && intent === 'favour') events.push({ type: 'favour_granted', npcId: id, at: env.now, size: opts.size ?? 'small' });
    if (result.outcome === 'counter' && result.altActivity) events.push({ type: 'activity_suggested', npcId: id, at: env.now, activity: result.altActivity });
    if (result.forgiveness?.choice === 'forgive') events.push({ type: 'apology_accepted', npcId: id, at: env.now });
    if (effects.reconciled) events.push({ type: 'conflict_resolved', npcId: id, at: env.now });
    this._emit(events);
    const blocked = []; if (result.text != null) result.text = this._gate(result.text, blocked, 'line', { move: intent === 'greet' ? 'greet' : 'answer', tags: [result.tone && `tone:${result.tone}`, `intent:${intent}`].filter(Boolean) });
    return json({ npcId: id, intent, outcome: result.outcome, tone: result.tone ?? null, text: result.text ?? null, altActivity: result.altActivity ?? null, ...(blocked.length ? { blocked } : {}),
      explanation: { score: result.debug?.score ?? null, gates: result.debug?.gates ?? [], bias: result.bias ?? null, forgiveness: result.forgiveness ?? null },
      effects: { relationship: Math.round(effects.relationshipDelta * 10) / 10, trust: effects.trustDelta, emotions: effects.emotionChanges },
      relationship: { ...npc.relationship }, emotion: describe(npc.emotions, npc.profile, env.now), events, closedConversation: closed?.ok ? closed.threadId : null });
  }

  // ---------- 4. decisions without dialogue ----------
  // kind: risk | social_preference | disagreement | pressure | problem | forgiveness (+ invitation | request via interact)
  decide(id, kind, situation = {}, opts) {
    const npc = this._npc(id), env = this._env(opts), fn = DECISIONS[kind]; if (!fn) throw new Error(`Unknown decision kind ${kind}. Known: ${Object.keys(DECISIONS).join(', ')}`);
    return json(fn(npc, situation, this._denv(env)));
  }

  // ---------- 5. conversations ----------
  topics(id, opts) { return this.conversations.topics(this._npc(id), this._env(opts)); }
  // opts: { now, threadId?, initiator? ('player' | 'npc'), availabilityState?, slot? }. Without threadId PULSE picks a fitting thread.
  startConversation(id, opts) {
    const npc = this._npc(id), env = this._env(opts);
    if ((opts.initiator ?? 'player') === 'npc' && !this._world.rules.canStartConversations) return { ok: false, reason: 'rule:canStartConversations' };
    this.initiation.markAnswered(npc);
    let threadId = opts.threadId;
    if (!threadId) { const ok = this.conversations.topics(npc, env).filter(t => t.ok); if (!ok.length) return { ok: false, reason: 'no_suitable_topic' }; threadId = ok[hash(`${this.seed}|${id}|${env.now}`) % ok.length].threadId; }
    return json(this.conversations.start(npc, threadId, env, { initiator: opts.initiator ?? 'player', fromInitiation: !!opts.fromInitiation }));
  }
  currentConversation(id) { return json(this._npc(id).conversation.active); }
  getConversationView(id, opts) { return json(this.conversations.render(this._npc(id), this._env(opts))); }
  chooseOption(id, optionId, opts) { const r = this.conversations.choose(this._npc(id), optionId, this._env(opts)); if (r.ok) this._emit(r.events); return json(r); }
  endConversation(id, opts) { const r = this.conversations.abandon(this._npc(id), this._env(opts)); if (r.ok) this._emit(r.events); return json(r); }

  // ---------- 6. emotions ----------
  // stimulus: { type, magnitude, effects? }. type is a built-in stimulus or one from a content pack; `effects` defines one inline.
  updateEmotion(id, stimulus, opts) { const npc = this._npc(id), env = this._env(opts); const r = stimulate(npc.emotions, npc.profile, resolveStimulus(this.content, stimulus), env.now); return { changes: r.changes, state: this.getEmotion(id, env) }; }
  getEmotion(id, opts) { const npc = this._npc(id), now = this._env(opts).now; return { values: emotionValues(npc.emotions, npc.profile, now), mood: moodOf(npc.emotions, npc.profile, now), ...describe(npc.emotions, npc.profile, now) }; }
  // Report a gameplay happening (gift, favour_done, promise_made/kept/broken, argument, apology, reconciliation, shared_activity, insult, ignored,
  // jealousy_trigger, good_news, bad_news, rest, learn_fact, custom, or a custom stimulus name from a pack).
  recordEvent(id, event, opts) {
    const npc = this._npc(id), env = this._env(opts), r = applyGameEvent(npc, event, env.now, { stimuli: this.content.stimuli });
    return json({ ...r, state: { relationship: { ...npc.relationship }, emotion: describe(npc.emotions, npc.profile, env.now) } });
  }
  // Call as game time passes: grows loneliness while the player is away and auto-breaks overdue promises. Cheap; safe to call often.
  tick(id, opts) {
    const npc = this._npc(id), env = this._env(opts), out = { brokenPromises: [] };
    if (npc.contact.lastAt != null) absence(npc.emotions, npc.profile, env.now - npc.contact.lastAt, env.now);
    for (const m of npc.memory.sweepPromises(env.now, opts.graceHours ?? 12)) {
      out.brokenPromises.push(m.id); this._emit([{ type: 'promise_expired', npcId: id, at: env.now, promiseId: m.data.promiseId }]);
      if (m.data.by === 'player') { shiftRelationship(npc, -m.importance / 18); feel(npc, 'promise_broken', m.importance * 0.6, env.now); }
    }
    if (npc.intentions) out.intentions = this._tickIntentions(npc, env, opts);   // 3.0: only NPCs that have intentions; 2.1 results are unchanged
    if (npc.learning || npc.beliefs || npc.intentions) out.learning = this._tickLearning(npc, env);   // 3.0 step 4: outcomes and the daily pass
    if (npc.appraised) { npc.appraised = npc.appraised.filter(a => a[6] > env.now - this.clock.hoursPerDay); if (!npc.appraised.length) delete npc.appraised; }   // a day's note of acts reacted to
    return out;
  }
  tickAll(opts) { return Object.fromEntries(this.npcIds().map(id => [id, this.tick(id, opts)])); }

  // Due intentions become `npc_action` host events, checked against the rules once more. opts.nearby (optional): { npcId: [ids] } or
  // (npcId) => [ids], who is around each NPC; given, an intention aimed at someone waits (until its deadline) for them to be around.
  // At most 3 NPC-to-NPC tells (tell, warn) go out per tick, across all NPCs; the rest wait for the next tick.
  _tickIntentions(npc, env, opts = {}) {
    const st = npc.intentions, now = env.now, hpd = this.clock.hoursPerDay, out = { emitted: [], waiting: [], expired: [], blocked: [], dropped: [] };
    if (!this._tells || this._tells.at !== now) this._tells = { at: now, used: 0 };
    const near = typeof opts.nearby === 'function' ? opts.nearby(npc.id) : opts.nearby?.[npc.id];
    if (near != null && !Array.isArray(near)) throw new Error('tick: nearby must map each NPC id to a list of ids (or be a function returning one)');
    const order = st.list.filter(isActive).sort((a, b) => a.dueAt - b.dueAt || b.strength - a.strength || +a.id.slice(1) - +b.id.slice(1));
    for (const it of order) {
      // An intention no tick saw while it was due was missed only because nobody ticked (a far NPC ticked rarely): it catches up, late.
      // One that was due and kept waiting (target away, gossip budget) past its deadline has had its chance.
      const late = now > it.deadline && it.status === 'pending';
      if (now > it.deadline && !late) {
        // A grudge holder keeps a hostile goal alive past its deadline (once), a little weaker.
        if (INTENTION_ACTIONS[it.action].negative && it.persistence >= 0.8 && (it.renewals ?? 0) < INTENTION_LIMITS.renewals) {
          it.renewals = (it.renewals ?? 0) + 1; it.strength = Math.round(it.strength * 70) / 100;
          it.deadline = Math.round((now + INTENTION_ACTIONS[it.action].window * hpd * it.persistence) * 100) / 100;
        } else {
          // Why it never went out: its target was not around, or the simulation held it back (the gossip budget). Neither was the NPC's doing.
          // (reason stays 'deadline', as in step 3; cause says why it never went out, when PULSE knows.)
          const cause = it.wait === 'not_nearby' ? 'target_unavailable' : it.wait === 'gossip_budget' ? 'delayed' : null;
          delete it.wait; if (cause) it.cause = cause;
          endIntention(st, it, 'expired', now, 'deadline'); out.expired.push(it.id); continue;
        }
      }
      if (now < it.dueAt) continue;
      if (it.status === 'pending') {
        it.status = 'due';
        if (forgets(npc, it, this.seed)) { endIntention(st, it, 'dropped', now, 'forgot'); out.dropped.push({ id: it.id, reason: 'forgot' }); continue; }
      }
      if (it.fact && !it.scripted) {   // the NPC only passes on what it still believes
        const b = npc.beliefs?.find(it.fact);
        if (!b || b.confidence < 0.3) { endIntention(st, it, 'dropped', now, 'no_longer_believes'); out.dropped.push({ id: it.id, reason: 'no_longer_believes' }); continue; }
      }
      const aim = it.to ?? it.target, c = this._intentionAllowed(npc, it.action, aim, it.fact);
      if (!c.ok) { endIntention(st, it, 'blocked', now, c.rule); out.blocked.push({ id: it.id, action: it.action, rule: c.rule, reason: c.reason }); continue; }
      if (it.to && !this.npcs.has(it.to)) { endIntention(st, it, 'dropped', now, 'listener_gone'); out.dropped.push({ id: it.id, reason: 'listener_gone' }); continue; }
      if (near && aim != null && !near.includes(aim)) { it.wait = 'not_nearby'; out.waiting.push({ id: it.id, reason: 'not_nearby' }); continue; }
      const tells = !!INTENTION_ACTIONS[it.action].to;
      if (tells && this._tells.used >= 3) { it.wait = 'gossip_budget'; out.waiting.push({ id: it.id, reason: 'gossip_budget' }); continue; }
      if (tells) this._tells.used++;
      const ev = { type: 'npc_action', npcId: npc.id, at: now, action: it.action, intentionId: it.id, strength: it.strength,
        ...(it.to != null ? { to: it.to } : {}), ...(it.target != null ? { target: it.target } : {}), ...(it.fact ? { fact: { ...it.fact } } : {}),
        ...(it.about != null ? { about: it.about } : {}), ...(it.durationHours != null ? { durationHours: it.durationHours } : {}), ...(it.eventId ? { eventId: it.eventId } : {}),
        ...(late ? { late: true, dueAt: it.dueAt } : {}) };
      if (it.x) it.moodAt = moodNow(npc, now);   // how it feels as it acts: the outcome is measured from here
      delete it.wait; this._emit([ev]); endIntention(st, it, 'done', now); out.emitted.push(json(ev));
    }
    return out;
  }
  // Step 4 in tick(): the daily consolidation pass (once per game day; a long gap catches up), and learning from intentions the game
  // reported nothing about. Only what the NPC actually did teaches it anything:
  //   done, reported            -> learned at reportOutcome() (reported 'not_attempted': nothing learned)
  //   done, not reported        -> learned at its deadline (and at least a quarter day after acting) from the change in the NPC's mood;
  //                                whether it got what it wanted is not known, so the goal is left out of the reward
  //   expired                   -> nothing: it never went out (its target was not around, or the simulation held it back)
  //   blocked, dropped, cancelled -> nothing: the rules, the NPC's memory or the game stopped it before it was tried
  // Those that teach nothing are listed in `skipped`, with why.
  _tickLearning(npc, env) {
    const now = env.now, day = this.clock.dayOf(now), hpd = this.clock.hoursPerDay, L = ensureLearning(npc, day), out = { learned: [] }, skipped = [];
    if (L.day == null) L.day = day;
    if (day > L.day) { out.consolidated = consolidate(npc, day - L.day, { now, hoursPerDay: hpd }); L.day = day; }
    for (const it of npc.intentions?.list ?? []) {
      if (!it.x || it.outcome) continue;
      if (['expired', 'blocked', 'dropped', 'cancelled'].includes(it.status)) { delete it.x; skipped.push({ id: it.id, action: it.action, status: it.status, reason: it.reason ?? null, ...(it.cause ? { cause: it.cause } : {}) }); continue; }
      if (it.status === 'done' && now >= Math.max(it.deadline, it.endedAt + hpd / 4)) out.learned.push(this._learnFrom(npc, it, { game: null, goal: null, now }));
    }
    if (skipped.length) out.skipped = skipped;
    return out;
  }
  // One outcome teaches the NPC: the reward, then the bandit update for the action it chose in the context it chose it in.
  _learnFrom(npc, it, { game, goal, now, reported = false }) {
    const L = ensureLearning(npc, this.clock.dayOf(now));
    const mood = Math.max(-1, Math.min(1, (moodNow(npc, now) - (it.moodAt ?? 0)) / 30));
    const r = rewardOf({ game, mood, goal }), eta = etaFor(it.peak ?? 0);
    const u = banditUpdate(L, it.action, it.x, r, eta);
    noteStrongOutcome(L, it.action, r);
    it.outcome = { r, game, mood: Math.round(mood * 1000) / 1000, goal, at: now, ...(reported ? { reported: true } : {}) };
    delete it.x;
    return { id: it.id, action: it.action, r, eta, learned: { before: u.before, after: u.after }, rbar: u.rbar };
  }

  // ---------- 17. learning (PULSE 3.0) ----------
  // The game says how an NPC's action went (the intentionId from its npc_action event). result: -1..1, 'success' | 'partial' |
  //   'neutral' | 'failure', 'not_attempted', or { outcome, goalMet? (left out: not known), relationship? (how the NPC's tie to the
  //   target changed, -100..100) } or { attempted: false }.
  //   The NPC feels it, the tie moves, and it learns: reward = 0.5 outcome + 0.3 change in its mood + 0.2 goal met.
  reportOutcome(id, intentionId, result, opts) {
    const npc = this._npc(id), env = this._env(opts), it = npc.intentions?.list.find(i => i.id === intentionId);
    if (!it) throw new Error(`reportOutcome: NPC ${id} has no intention ${intentionId} (it may be too old: the last 10 finished are kept)`);
    const spec = result != null && typeof result === 'object' ? result : result === 'not_attempted' ? { attempted: false } : { outcome: result };
    for (const k of Object.keys(spec)) if (!['outcome', 'goalMet', 'relationship', 'attempted'].includes(k)) throw new Error(`reportOutcome: unknown field "${k}"`);
    if (spec.attempted != null && typeof spec.attempted !== 'boolean') throw new Error('reportOutcome: attempted must be true or false');
    const tried = spec.attempted !== false;
    if (!tried && (spec.outcome != null || spec.goalMet != null || spec.relationship != null)) throw new Error('reportOutcome: an action that was not attempted has no outcome, goal or relationship change');
    const WORDS = { success: 1, partial: 0.5, neutral: 0, failure: -1 };
    const game = typeof spec.outcome === 'string' ? WORDS[spec.outcome] : spec.outcome;
    if (tried && !(typeof game === 'number' && game >= -1 && game <= 1)) throw new Error("reportOutcome: outcome must be -1..1 or 'success' | 'partial' | 'neutral' | 'failure' (or 'not_attempted')");
    if (spec.goalMet != null && typeof spec.goalMet !== 'boolean') throw new Error('reportOutcome: goalMet must be true, false, or left out (not known)');
    if (spec.relationship != null && !(typeof spec.relationship === 'number' && spec.relationship >= -100 && spec.relationship <= 100)) throw new Error('reportOutcome: relationship must be -100..100');
    if (it.status !== 'done') return { ok: false, npcId: id, intentionId, reason: `the intention was not carried out (${it.status})` };
    if (it.outcome) return { ok: false, npcId: id, intentionId, reason: it.outcome.reported ? 'already reported' : 'already learned from (the game reported nothing by its deadline)' };
    // The game could not play it out (the target was gone by the time it got there, the scene never happened): nothing to learn or feel.
    if (!tried) {
      delete it.x; it.outcome = { r: null, attempted: false, at: env.now, reported: true };
      return { ok: true, npcId: id, intentionId, attempted: false, learned: null };
    }
    // It feels how it went: pleased, or frustrated and let down (angry too, if it was a fight). This is the outcome, not the goal.
    const hostile = ['confront', 'retaliate'].includes(it.action);
    const effects = game > 0 ? { happy: 10, calm: 4 } : game < 0 ? { frustrated: 10, disappointed: 8, ...(hostile ? { angry: 6 } : {}) } : null;
    const felt = effects ? feel(npc, { type: 'outcome:' + it.action, effects }, Math.round(40 * Math.abs(game)), env.now) : {};
    let tie = null, aim = it.to ?? it.target;
    if (spec.relationship) {
      if (aim === 'player') tie = { player: shiftRelationship(npc, spec.relationship) };
      else if (aim != null && npc.people?.[aim]) { const p = npc.people[aim], b = p.closeness ?? 50; p.closeness = Math.max(0, Math.min(100, Math.round(b + spec.relationship))); tie = { [aim]: p.closeness - b }; }
    }
    // Whether it got what it wanted is the game's to say; not said, it is not known (left out of the reward), never assumed.
    const goal = spec.goalMet == null ? null : spec.goalMet ? 1 : 0;
    if (!it.x) {   // a scripted intention: the game chose it, so there is no choice of the NPC's to learn from
      it.outcome = { r: rewardOf({ game, mood: 0, goal }), game, goal, at: env.now, reported: true, scripted: true };
      return json({ ok: true, npcId: id, intentionId, learned: null, felt, ...(tie ? { relationship: tie } : {}) });
    }
    const l = this._learnFrom(npc, it, { game, goal, now: env.now, reported: true });
    return json({ ok: true, npcId: id, intentionId, reward: { r: l.r, game, mood: it.outcome.mood, goal, eta: l.eta }, learned: l.learned, felt, ...(tie ? { relationship: tie } : {}) });
  }
  // What an NPC has learned so far: { outcomes, rbar, actions: { a: { size, top } }, expectations, drift (from its birth values), lastDay } or null.
  learning(id) { return json(describeLearning(this._npc(id))); }

  // The rules for one intention: the action toward its target or listener, and for a tell or warn, the fact itself (forbidFacts,
  // the teller's secrets, canLie).
  _intentionAllowed(npc, action, aim, fact) {
    let c = checkAction(this._world, action, { target: aim ?? null });
    if (c.ok && fact) c = checkLine(this._world, { facts: [fact] });
    if (c.ok && fact) c = this._speakerFacts(npc, [fact]);
    return c;
  }

  // ---------- 16. intentions (PULSE 3.0) ----------
  // An NPC's intentions. opts: { status? ('active' (default) | 'all' | one status: pending, due, done, expired, blocked, dropped, cancelled) }
  intentions(id, opts = {}) {
    const npc = this._npc(id), list = npc.intentions?.list ?? [], s = opts.status ?? 'active';
    return json(list.filter(i => s === 'all' || (s === 'active' ? isActive(i) : i.status === s)).map(viewIntention));
  }
  // A scripted intention (the game decides an NPC means to do something). spec: { action, target?, to?, fact?, about?, strength? (0-1, default 0.7),
  //   delay? (hours, default by temperament), window? (days) }. The rules are checked first: refused -> { ok: false, rule, reason }.
  intend(id, spec, opts) {
    const npc = this._npc(id), env = this._env(opts);
    if (!spec || typeof spec !== 'object') throw new Error('intend: expected { action, target?, to?, fact?, ... }');
    for (const k of Object.keys(spec)) if (!['action', 'target', 'to', 'fact', 'about', 'strength', 'delay', 'window'].includes(k)) throw new Error(`intend: unknown field "${k}"`);
    const def = INTENTION_ACTIONS[spec.action];
    if (!def) throw new Error(`intend: "${spec.action}" is not an action an intention can hold (known: ${Object.keys(INTENTION_ACTIONS).join(', ')})`);
    if (def.to && (typeof spec.to !== 'string' || !this.npcs.has(spec.to) || spec.to === id)) throw new Error(`intend: ${spec.action} needs \`to\`, another NPC who hears it`);
    if (spec.action === 'tell' && !spec.fact) throw new Error('intend: tell needs a `fact` { subject, relation, object? }');
    if (spec.strength != null && !(spec.strength > 0 && spec.strength <= 1)) throw new Error('intend: strength must be above 0, up to 1');
    for (const k of ['delay', 'window']) if (spec[k] != null && !(typeof spec[k] === 'number' && spec[k] >= 0)) throw new Error(`intend: ${k} must be 0 or more`);
    const fact = spec.fact ? (({ subject, relation, object, negated }) => ({ subject, relation, ...(object != null ? { object } : {}), ...(negated ? { negated: true } : {}) }))(normTriple(spec.fact)) : null;
    const c = this._intentionAllowed(npc, spec.action, spec.to ?? spec.target, fact);
    if (!c.ok) return { ok: false, npcId: id, action: spec.action, rule: c.rule, reason: c.reason };
    const it = makeIntention(npc, { action: spec.action, target: spec.target ?? null, to: spec.to ?? null, fact, about: spec.about ?? null, strength: spec.strength ?? 0.7,
      delay: spec.delay, window: spec.window, scripted: true }, { now: env.now, hoursPerDay: this.clock.hoursPerDay });
    const r = addIntention(npc, it);
    return json({ ok: true, change: r.change, ...(r.replaced ? { replaced: r.replaced } : {}), intention: r.intention && viewIntention(r.intention) });
  }
  cancelIntention(id, intentionId, opts) {
    const npc = this._npc(id), env = this._env(opts), it = npc.intentions?.list.find(i => i.id === intentionId);
    if (!it) throw new Error(`cancelIntention: NPC ${id} has no intention ${intentionId}`);
    if (!isActive(it)) return { ok: false, reason: `already ${it.status}` };
    endIntention(npc.intentions, it, 'cancelled', env.now, opts.reason ?? 'host'); return { ok: true, intention: viewIntention(it) };
  }

  // ---------- 7. initiation ----------
  // opts: { now, slot?, hourOfDay?, availability?, elapsedHours?, recentMessages? }. Returns [{ npcId, threadId, kind, slot, preview: {text,tone}, reasons, ... }]
  pollInitiations(opts) {
    const env = this._env(opts);
    if (!this._world.rules.canStartConversations) return [];   // the world's rules say NPCs never reach out first
    const npcs = [...this.npcs.values()], list = this.initiation.poll(npcs, env);
    for (const i of list) { const npc = this.npcs.get(i.npcId); i.preview = this.conversations.preview(npc, i.threadId, env); this._emit([{ type: 'npc_initiated', npcId: i.npcId, at: env.now, threadId: i.threadId, kind: i.kind }]); }
    return json(list);
  }
  // Ask one NPC without committing anything (for debugging and tooling): would they reach out now, and which threads are blocked and why?
  inspectInitiation(id, opts) {
    const npc = this._npc(id), env = this._env(opts), c = this.initiation.candidates(npc, env);
    return json({ limits: this.initiation.limits(npc), state: this.initiation.stateOf(npc, env), slot: env.slot, candidates: c.candidates, blocked: c.blocked,
      ...(this._world.rules.canStartConversations ? {} : { rule: 'canStartConversations' }) });   // the world's rules stop every candidate
  }
  // The player opened an NPC-initiated message: start that conversation (the NPC speaks first).
  openInitiation(id, opts) {
    const npc = this._npc(id), p = npc.initiation.pending, threadId = opts.threadId ?? p?.threadId;
    if (!threadId) return { ok: false, reason: 'nothing_pending' };
    return this.startConversation(id, { ...opts, threadId, initiator: 'npc', fromInitiation: true });
  }
  pendingInitiation(id) { return json(this._npc(id).initiation.pending); }

  // ---------- 15. beliefs and observe() (PULSE 3.0) ----------
  // Something happened in the game. event: { text?, facts?: { actor, act, target?, object?, place?, tags?, salience?, importance? },
  //   witnesses: [npcId | { id, distance?, sure?, strength? }] }. opts: { now }. Each witness may notice it, remembers it and updates beliefs.
  //   event.id (optional, your own id for the event): sending the same event again does not teach anyone twice.
  //   opts.react (default true): each witness who noticed then feels, reacts (2.1 scoring) and may form an intention (3.0 step 3);
  //   react: false only perceives, remembers and believes.
  observe(event, opts) {
    const env = this._env(opts), id = eventIdOf(event?.id, 'observe');
    if (opts.react != null && typeof opts.react !== 'boolean') throw new Error('observe: react must be true or false');
    const r = observeEvent(event, { now: env.now, seed: this.seed, world: this._world, eventId: id ?? 'e' + (this.eventSeq + 1), npcs: this.npcs,
      appraise: opts.react === false ? null : (npc, info) => this._appraise(npc, info, env) });
    if (!id) this.eventSeq++; return json(r);
  }
  // Someone tells an NPC something. fact: { from (NPC id or 'player'), subject, relation, object?, negated?, tags?, strength?, source? }
  //   fact.id (optional): as observe's event id. A teller who is an NPC must be allowed to say it: the 'tell' action, the world's
  //   forbidFacts, its own secrets and canLie are checked first; refused -> { ok: false, rule, reason } and the listener learns nothing.
  //   source: 'system' (and no `from`) is the game itself, for scripted events: weight 1, and no NPC's rules apply (locked facts still hold).
  //   A claim whose origins the listener has already counted is a repeat (change 'repeated') and moves nothing.
  inform(id, fact, opts) {
    const npc = this._npc(id), env = this._env(opts);
    const { id: own, ...rest } = fact && typeof fact === 'object' ? fact : { id: undefined };
    const eventId = eventIdOf(own, 'inform');
    if (rest.source === 'system' && rest.from != null) throw new Error("inform: source 'system' is the game itself and takes no `from` (an NPC or the player telling is not the system)");
    if (rest.from && rest.from !== 'player' && !this.npcs.has(rest.from)) throw new Error(`inform: unknown teller ${rest.from}`);
    if (eventId && hasEpisode(npc, eventId)) return { ok: true, eventId, npcId: id, from: rest.from, duplicate: true };
    let origins;
    if (rest.from && rest.from !== 'player' && rest.subject != null && rest.relation != null) {
      const teller = this.npcs.get(rest.from), fact3 = { subject: rest.subject, relation: rest.relation, object: rest.object, negated: rest.negated };
      let c = checkAction(this._world, 'tell', { target: id });
      if (c.ok) c = checkLine(this._world, { facts: [fact3] });
      if (c.ok) c = this._speakerFacts(teller, [fact3]);
      if (!c.ok) return { ok: false, npcId: id, from: rest.from, rule: c.rule, reason: c.reason };
      // What the teller's word rests on: the origins of its own belief (its sightings, who told it), or just itself.
      const held = teller.beliefs?.find(fact3);
      origins = held?.origins?.length ? [...held.origins] : [rest.from];
    }
    const r = informNpc(npc, fact == null || typeof fact !== 'object' ? fact : rest, { now: env.now, world: this._world, eventId: eventId ?? 'e' + (this.eventSeq + 1), origins });
    if (!eventId) this.eventSeq++; return json({ ok: true, ...r });
  }
  // Which of the player's acts an NPC has already reacted to, kept a game day (at most 16): what lets react() and observe() share one
  // act. Saved compactly: [eventId, 'react' | 'observe', reaction, intensity, stance, severity, at].
  _appraisal(npc, eventId) {
    const a = npc.appraised?.find(x => x[0] === eventId);
    return a ? { id: a[0], by: a[1], reaction: a[2], intensity: a[3], stance: a[4], severity: a[5], at: a[6] } : null;
  }
  _noteAppraisal(npc, eventId, by, r, now) {
    const keep = (npc.appraised ?? []).filter(a => a[0] !== eventId && a[6] > now - this.clock.hoursPerDay);
    keep.push([eventId, by, r.reaction, r.intensity, r.stance, r.severity ?? 0, now]);
    npc.appraised = keep.slice(-16);
  }
  // Steps 5-7 for one witness: emotion (2.1 appraisal, scaled by surprise), reaction (2.1 scoring), intention (the action policy).
  _appraise(npc, { facts, took, eventId, witnesses }, env) {
    if (facts.actor === npc.id) return null;   // its own act: nothing to react to
    const actor0 = facts.actor, prev = this._appraisal(npc, eventId);
    if (prev) {
      // The game already had this NPC react() to this act: it is not felt or applied again. It still saw it (steps 1-4: the episode
      // and its beliefs) and may mean to do something about it, chosen from the reaction it had.
      const L = ensureLearning(npc, this.clock.dayOf(env.now)), keys = [facts.act, ...facts.tags];
      if (actor0 === 'player') countExpect(L, keys);
      noteStrongReaction(L, prev.reaction, prev.intensity);
      const intent = this._intend(npc, prev, { facts, took, eventId, witnesses, env });
      return { reaction: { reaction: prev.reaction, stance: prev.stance, intensity: prev.intensity }, reactedBy: prev.by, felt: {},
        ...(actor0 === 'player' ? { relationship: 0 } : {}), ...intent };
    }
    const base = this.content.actions[facts.act], morality = facts.morality ?? base?.morality ?? 0, actor = facts.actor;
    const action = { type: facts.act, tags: facts.tags, ...(facts.morality != null ? { morality: facts.morality } : {}), ...(facts.severity != null ? { severity: facts.severity } : {}),
      ...(facts.target && morality < 0 ? { victim: facts.target } : {}), ...(facts.target && morality > 0 ? { beneficiary: facts.target } : {}) };
    const feelsFor = (who) => who === 'player' ? (npc.relationship.value - 50) * 2 : npc.people?.[who] ? ((npc.people[who].closeness ?? 50) - 50) * 2 : null;
    const context = {}; if (facts.target && facts.target !== npc.id && morality < 0 && feelsFor(facts.target) != null) context.victimRelation = feelsFor(facts.target);
    const about = actor === 'player' ? undefined : { relationship: npc.people?.[actor]?.closeness ?? 50 };
    const r = evaluateReaction(npc, action, { now: env.now, lines: 0, nonce: eventId, context, about }, { content: this.content, seed: this.seed });
    // Surprise scales the feeling (up to x1.5): a belief knocked down (step 2), or the player doing something it rarely sees them do.
    const L = ensureLearning(npc, this.clock.dayOf(env.now)), keys = [facts.act, ...facts.tags];
    const expect = actor === 'player' ? expectSurprise(L, keys) : 0;
    if (actor === 'player') countExpect(L, keys);
    noteStrongReaction(L, r.reaction, r.intensity);
    const scale = 1 + 0.5 * Math.min(1, Math.max(took.surprise ?? 0, expect / LEARNING.surpriseCap));
    const fx = applyReaction(npc, r, env.now, { emotionScale: scale, emotionsOnly: actor !== 'player' });
    if (actor === 'player') this._noteAppraisal(npc, eventId, 'observe', r, env.now);   // react() is only for the player's acts
    const behaviour = fallbackAction(this._world, r.behaviour, { target: actor });   // rules beat everything, the at-once behaviour too
    const intent = this._intend(npc, r, { facts, took, eventId, witnesses, env });
    return { reaction: { reaction: r.reaction, stance: r.stance, intensity: r.intensity, behaviour, ...(behaviour !== r.behaviour ? { wanted: r.behaviour } : {}) },
      felt: fx.emotionChanges, ...(actor === 'player' ? { relationship: Math.round(fx.relationshipDelta * 10) / 10, expected: { surprise: expect, scale: Math.round(scale * 1000) / 1000 } } : {}), ...intent };
  }
  // Step 7, the action policy (build step 3: priors only). The rules mask what may be scored at all; ignore (no intention) is always an option.
  _intend(npc, r, { facts, took, eventId, witnesses, env }) {
    const actor = facts.actor;
    // What it could pass on: a fact it saw for itself and now believes (not worked out, not a secret, nothing the rules forbid it to say).
    // The most telling one first: a specific rule's fact (owns an expensive car) before the plain act, and where it happened last.
    const rank = (b) => b.rule === 'event_place' ? 2 : b.rule === 'event_act' ? 1 : 0;
    const fact = (took.beliefs ?? []).filter(b => (b.change === 'new' || b.change === 'stronger') && b.source !== 'inferred' && !b.secret && !b.isLie)
      .map((b, k) => [b, k]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(([b]) => b)
      .map(b => ({ subject: b.subject, relation: b.relation, ...(b.object != null ? { object: b.object } : {}), ...(b.negated ? { negated: true } : {}) }))
      .find(f => checkLine(this._world, { facts: [f] }).ok && this._speakerFacts(npc, [f]).ok) ?? null;
    const news = fact ? (took.beliefs.find(b => b.subject === fact.subject && b.relation === fact.relation && (b.object ?? undefined) === fact.object)?.change === 'new' ? 1 : 0.5) : 0;
    const isNpc = (id) => this.npcs.has(id), exclude = [actor, ...witnesses];
    const listeners = fact ? listenersOf(npc, { exclude, isNpc }).filter(t => checkAction(this._world, 'tell', { target: t }).ok) : [];
    const negative = ['disapprove', 'fearful', 'outraged', 'hurt'].includes(r.reaction);
    const warnees = fact && negative ? listenersOf(npc, { exclude: [...exclude, facts.target].filter(Boolean), isNpc, warn: true }).filter(t => checkAction(this._world, 'warn', { target: t }).ok) : [];
    const vals = emotionValues(npc.emotions, npc.profile, env.now);
    const scores = priorScores(npc, { reaction: r.reaction, intensity: r.intensity, severity: r.severity, vals, beliefs: npc.beliefs, about: actor, listeners, warnees, news });
    const aimOf = (a) => a === 'tell' ? listeners[0] : a === 'warn' ? warnees[0] : actor;
    const blocked = [];
    for (const a of Object.keys(scores)) {
      if (a === 'ignore') continue;
      const c = checkAction(this._world, a, { target: aimOf(a) });
      if (!c.ok) { blocked.push({ action: a, rule: c.rule }); delete scores[a]; }
    }
    // score(a) = prior(a) + clip(w_a . x, +-0.3 |prior(a)|): what this NPC has learned, capped so it stays itself.
    const L = npc.learning, x = features(npc, { now: env.now, reaction: r.reaction, target: actor, tags: [facts.act, ...facts.tags] });
    const prior = { ...scores }, learned = {};
    for (const a of Object.keys(scores)) { if (a === 'ignore') continue; const l = learnedTerm(L, a, x, prior[a]); if (l) { learned[a] = l; scores[a] = Math.round((prior[a] + l) * 100) / 100; } }
    const T = temperatureOf(npc), pick = softmaxPick(scores, T, makeRng(`intend|${this.seed}|${npc.id}|${eventId}`));
    const considered = { T, prior, ...(Object.keys(learned).length ? { learned } : {}), scores, p: pick.p, ...(blocked.length ? { blocked } : {}) };
    if (!pick.action || pick.action === 'ignore') return { intention: null, considered };
    const a = pick.action, def = INTENTION_ACTIONS[a];
    // How much it matters to the NPC: the stronger of its feeling and the event's importance to it, and how clearly it chose.
    const weight = Math.max(r.intensity, npc.memory.get?.(took.memoryId)?.importance ?? 0) / 100;
    const strength = Math.max(0.05, Math.min(1, 0.2 + 0.45 * weight + 0.3 * (pick.p[a] ?? 0)));
    const it = makeIntention(npc, { action: a, target: def.to ? null : actor, to: def.to ? aimOf(a) : null, fact: def.to || a === 'report' ? fact : null, about: actor, eventId, strength,
      why: { reaction: r.reaction, stance: r.stance, intensity: r.intensity, T, p: pick.p, ...(learned[a] ? { learned: learned[a] } : {}) } }, { now: env.now, hoursPerDay: this.clock.hoursPerDay });
    Object.assign(it, { x, peak: peakEmotion(npc, env.now), moodAt: moodNow(npc, env.now) });   // the context it chose in, for learning
    const added = addIntention(npc, it);
    return { intention: added.intention ? { ...viewIntention(added.intention), change: added.change, ...(added.replaced ? { replaced: added.replaced } : {}) } : null,
      ...(added.change === 'not_taken' ? { notTaken: a } : {}), considered };
  }
  // Put a belief in directly: backstory, a story fact (locked), or a cover story (isLie). spec: { subject, relation, object?, negated?,
  //   confidence? (0-1, default 1), locked?, isLie?, secret?, tags? }. A locked fact cannot be unlocked or contradicted here: give a
  //   contradicting cover story as isLie (canLie decides whether that is allowed).
  believe(id, spec, opts = {}) { const npc = this._npc(id); return json(viewBelief(this._believe(npc, spec, opts.now ?? 0))); }
  _believe(npc, spec, now) {
    ensureBeliefState(npc);
    if (!spec || typeof spec !== 'object') throw new Error('believe: expected { subject, relation, object, ... }');
    for (const k of Object.keys(spec)) if (!['subject', 'relation', 'object', 'negated', 'confidence', 'locked', 'isLie', 'secret', 'tags'].includes(k)) throw new Error(`believe: unknown field "${k}"`);
    if (spec.locked && spec.isLie) throw new Error('believe: a lie cannot be a locked fact (lock the truth, and give the lie separately)');
    if (spec.secret != null && typeof spec.secret !== 'boolean') throw new Error('believe: secret must be true or false');
    if (spec.secret && spec.isLie) throw new Error('believe: a lie is told, not kept secret (mark the truth secret instead)');
    const t = normTriple(spec), rel = this._world.relations, what = [t.subject, t.negated ? 'not' : null, t.relation, t.object].filter(Boolean).join(' ');
    const against = npc.beliefs.all().filter(b => clashes(t, b, rel)), lockedAgainst = against.filter(b => b.locked);
    if (npc.beliefs.find(t, { lie: !!spec.isLie })?.locked && !spec.locked) throw new Error(`believe: "${what}" is a locked story fact for NPC ${npc.id}; it cannot be unlocked or overwritten`);
    if (spec.isLie && npc.beliefs.find(t)?.locked) throw new Error(`believe: NPC ${npc.id} knows "${what}" is true (a locked fact), so it is not a lie`);
    if (spec.locked && npc.beliefs.find(t, { lie: true })) throw new Error(`believe: NPC ${npc.id} tells "${what}" as a lie; a locked fact cannot be the same as its lie`);
    if (!spec.isLie && lockedAgainst.length) throw new Error(`believe: "${what}" contradicts a locked story fact NPC ${npc.id} holds (${lockedAgainst.map(b => b.id).join(', ')}); for a cover story pass isLie: true`);
    if (!this._world.rules.canLie) {
      if (spec.isLie && lockedAgainst.length) throw new Error(`rule:canLie: NPC ${npc.id} may not lie about a locked story fact (the world's rules say canLie: false)`);
      if (spec.locked && against.some(b => b.isLie)) throw new Error(`rule:canLie: NPC ${npc.id} already lies about this, and the world's rules say canLie: false`);
    }
    if (spec.locked) for (const b of against) if (!b.locked && !b.isLie) npc.beliefs.remove(b.id);   // a story fact settles what the NPC thought before
    return npc.beliefs.set({ ...spec, source: 'backstory' }, { now });
  }
  // query: { subject?, relation?, object?, negated?, minConfidence?, includeLies?, lockedOnly?, limit? } -> beliefs, most certain first
  beliefs(id, query = {}) { const npc = this._npc(id); return json((npc.beliefs?.query(query) ?? []).map(viewBelief)); }
  // Who this NPC knows: setPerson(id, otherId, { trust?, closeness?, tie? }) merges; null removes the person.
  setPerson(id, otherId, entry) {
    const npc = this._npc(id); ensureBeliefState(npc);
    if (typeof otherId !== 'string' || !otherId || otherId === id) throw new Error('setPerson: otherId must be another person\'s id');
    if (entry === null) { delete npc.people[otherId]; return null; }
    npc.people[otherId] = { ...(npc.people[otherId] ?? {}), ...normPerson(entry, `setPerson(${id}, ${otherId})`) };
    return { ...npc.people[otherId] };
  }
  people(id) { return json(this._npc(id).people ?? {}); }

  // ---------- 9. memories ----------
  // query: { now, tags?, kinds?, topic?, limit? }
  recall(id, query) { return json(this._npc(id).memory.recall(query).map(r => ({ id: r.memory.id, kind: r.memory.kind, summary: r.memory.summary, strength: r.strength, relevance: r.relevance, importance: r.memory.importance, tags: r.memory.tags, data: r.memory.data, at: r.memory.createdAt }))); }
  facts(id) { return this._npc(id).memory.facts(); }
  remember(id, spec) { return json(this._npc(id).memory.add(spec)); }
  memorySummary(id, opts) { return this._npc(id).memory.aggregate(this._env(opts).now); }
  explain(id, opts) { const npc = this._npc(id), now = this._env(opts).now, g = gather(npc, now); return json({ relationship: g.relationship, trust: g.trust, memory: g.mem, emotions: g.vals, modifiers: g.mods }); }

  // ---------- 8. save / restore ----------
  exportNpc(id) { return serializeNpc(this._npc(id)); }
  importNpc(data, { replace = false, now = 0 } = {}) {
    const npc = restoreNpc(data, { now, content: this.content });
    if (this.npcs.has(npc.id) && !replace) throw new Error(`NPC ${npc.id} already registered (pass { replace: true })`);
    const bad = lieConflicts(this._world, [npc]); if (bad.length) throw new Error(`importNpc: ${bad.join('; ')}`);   // a save cannot sneak past the rules
    this.npcs.set(npc.id, npc); return this.getNpc(npc.id);
  }
  exportState() {
    const s = { pulseVersion: PULSE_VERSION, stateVersion: STATE_VERSION, seed: this.seed, packs: [...this.content.packs], npcs: this.npcIds().map(id => this.exportNpc(id)), pendingEvents: json(this.events) };
    if (this._world !== DEFAULT_WORLD) s.world = json(this._world.card);   // saves made without a world card stay exactly as in 2.1
    if (this.eventSeq) s.eventSeq = this.eventSeq;
    return s;
  }
  importState(state, { now = 0 } = {}) {
    if (!state || !Array.isArray(state.npcs)) throw new Error('importState: not a PULSE state object');
    const missing = (state.packs ?? []).filter(p => !this.content.packs.includes(p));
    if (missing.length) throw new Error(`importState: this save was made with content pack(s) ${missing.join(', ')}; construct Pulse with the same packs`);
    const world = state.world != null ? defineWorld(state.world) : null;   // validate before changing anything
    const restored = state.npcs.map(rec => restoreNpc(rec, { now, content: this.content }));
    const ids = new Set(); for (const n of restored) { if (ids.has(n.id)) throw new Error(`importState: NPC ${n.id} appears twice`); ids.add(n.id); }
    const bad = lieConflicts(world ?? this._world, restored); if (bad.length) throw new Error(`importState: ${bad.join('; ')}`);
    if (world) this._applyWorld(world);
    this.eventSeq = Number.isInteger(state.eventSeq) ? state.eventSeq : 0;
    this.npcs.clear(); for (const npc of restored) this.npcs.set(npc.id, npc); this.events = json(state.pendingEvents ?? []);
    if (state.seed && state.seed !== this.seed) { this.seed = state.seed; this.conversations.seed = state.seed; this.initiation.seed = state.seed; }
    return this.npcIds();
  }
}
// NPCs whose lies the world's rules do not allow: under canLie: false, no lie may contradict the NPC's own locked facts,
// and under any rules a lie may not be the locked truth itself.
function lieConflicts(world, npcs) {
  const out = [];
  for (const npc of npcs) {
    const all = npc.beliefs?.all() ?? [], locked = all.filter(b => b.locked);
    for (const lie of all.filter(b => b.isLie)) {
      const what = [lie.subject, lie.negated ? 'not' : null, lie.relation, lie.object].filter(Boolean).join(' ');
      if (locked.some(l => l.subject === lie.subject && l.relation === lie.relation && l.object === lie.object && l.negated === lie.negated)) out.push(`NPC ${npc.id} lies that "${what}", which is its own locked fact`);
      else if (!world.rules.canLie && locked.some(l => clashes(lie, l, world.relations))) out.push(`rule:canLie: NPC ${npc.id} lies about a locked story fact ("${what}"), and the world's rules say canLie: false`);
    }
  }
  return out;
}
// The host's own id for an event: any non-empty string except PULSE's own form (e1, e2...).
function eventIdOf(id, what) {
  if (id == null) return null;
  if (typeof id !== 'string' || !id.trim()) throw new Error(`${what}: id must be a non-empty string`);
  if (/^e\d+$/.test(id)) throw new Error(`${what}: ids like "${id}" are PULSE's own; use another form (for example "ev-${id.slice(1)}")`);
  return id;
}
const hasEpisode = (npc, eventId) => npc.memory.all().some(m => m.kind === 'episode' && m.data?.eventId === eventId);
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

export { generateProfile, migrateProfile, validateLibrary, createNpcState, serializeNpc, restoreNpc, EMOTIONS, buildThreadLibrary };
