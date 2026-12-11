// PULSE initiation: NPCs independently decide when to contact the player, and why.
//
// The host calls `poll(npcs, env)` as its clock advances (e.g. once per game hour, or whenever a time slot starts). PULSE answers with a
// list of initiations ("Ava wants to talk about thinking_of_you"). The host shows them however it likes (a message, a call, an NPC walking
// up) and, when the player engages, starts the conversation. PULSE never reads the real clock: all time and availability comes from `env`.
//
// env: {
//   now:            game hours (number)                                              required
//   slot?:          'morning' | 'afternoon' | 'evening' | 'night' | your own          default: derived from hourOfDay via the clock
//   hourOfDay?:     0 .. hoursPerDay                                                 default: now % hoursPerDay
//   availability?:  'free'|'working'|'busy'|'sleeping' | { [npcId]: state } | (npc) => state     default: sleeping in quiet slots, otherwise free
//   elapsedHours?:  game hours since the last poll (scales the chance)               default 1
//   recentMessages?: { [npcId]: n }          messages exchanged lately (chatty players need fewer check-ins)
// }
//
// Excessive messaging is prevented by: per-thread cooldowns, a minimum gap between any two initiations, a per-NPC daily cap,
// a global daily cap, silence after unanswered messages (one nudge, then quiet), quiet hours, availability, and a lower chance
// when the player was just in touch.

import { makeRng } from './pulse-engine.mjs';
import { BASE_CONTENT } from './pulse-content.mjs';
import { gather } from './pulse-decisions.mjs';
import { moodOf } from './pulse-emotions.mjs';
import { DEFAULT_CLOCK } from './pulse-time.mjs';

const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const r2 = (n) => Math.round(n * 100) / 100;
export const SLOTS_OF_DAY = ['morning', 'afternoon', 'evening', 'night'];
export function slotOfHour(h, clock = DEFAULT_CLOCK) { return clock.slotOf(h); }

// Standard circumstance -> thread boosts for the shipped threads (hosts set npc.circumstances; see pulse-state.mjs).
const DEFAULT_CIRCUMSTANCE_BOOST = 2.5;

export class InitiationPlanner {
  constructor({ threads = null, content = BASE_CONTENT, clock = DEFAULT_CLOCK, seed = 'pulse', rate = 0.03, globalMaxPerDay = 8, unansweredLimit = 2, nudgeAfterHours = 18, expireHours = 48, excludeThreads = [], excludeCategories = [] } = {}) {
    this.threads = threads ?? content.threads; this.clock = clock; this.seed = seed; this.rate = rate ?? 0.03; this.globalMaxPerDay = globalMaxPerDay ?? 8;
    this.unansweredLimit = unansweredLimit; this.nudgeAfterHours = nudgeAfterHours; this.expireHours = expireHours; this.excludeThreads = new Set(excludeThreads); this.excludeCategories = new Set(excludeCategories);
  }

  // ---------- host inputs ----------
  slotOf(env) { return env.slot ?? this.clock.slotOf(env.hourOfDay ?? this.clock.hourOf(env.now)); }
  stateOf(npc, env) {
    const a = env.availability, slot = this.slotOf(env);
    const s = typeof a === 'function' ? a(npc) : typeof a === 'string' ? a : a && typeof a === 'object' ? a[npc.id] : undefined;
    return s ?? (this.clock.isQuiet(slot) ? 'sleeping' : 'free');
  }
  // Personal limits derived from personality: social NPCs reach out sooner and more often.
  limits(npc) {
    const freq = npc.profile.communication.initiationFrequency;
    return { dailyCap: 1 + Math.floor(freq / 45), minGapHours: Math.round((12 - (freq / 100) * 8) * 10) / 10, drive: 0.15 + (freq / 50) * 0.85 };   // never exactly zero: even a loner sometimes reaches out
  }
  _dayCounters(npc, now) { const day = this.clock.dayOf(now); if (npc.initiation.day !== day) { npc.initiation.day = day; npc.initiation.sentToday = 0; } return npc.initiation.sentToday; }

  // ---------- per-thread analysis ----------
  // Returns { ok, score, reasons[] } or { ok:false, blocked } so tests/hosts can see WHY a thread was not used.
  analyseThread(npc, id, env, g) {
    const t = this.threads[id]; const ini = t?.initiate;
    if (!t || !ini || ini.kind === 'nudge' || this.excludeThreads.has(id) || this.excludeCategories.has(t.category)) return { ok: false, blocked: 'not_initiable' };
    const now = env.now, slot = this.slotOf(env), p = npc.profile.personality, why = [];
    if (ini.slots && !ini.slots.includes(slot)) return { ok: false, blocked: 'slot' };
    const lastIni = npc.initiation.lastByThread[id], lastTalk = npc.memory.lastTopicAt(id), cd = ini.cooldownHours ?? 24;
    if ((lastIni != null && now - lastIni < cd) || (lastTalk != null && now - lastTalk < cd)) return { ok: false, blocked: 'cooldown' };
    const cond = (c) => c === 'unresolvedConflict' ? npc.memory.unresolvedConflicts().length > 0 : c === 'brokenPromise' ? g.mem.brokenPromises > 0 : false;
    let maxRel = ini.maxRel ?? 101; for (const [c, v] of Object.entries(ini.maxRelWhen ?? {})) if (cond(c)) maxRel = Math.max(maxRel, v);
    const rel = g.relationship; if (rel < (ini.minRel ?? 0) || rel > maxRel) return { ok: false, blocked: 'relationship' };
    if (ini.mood) { const m = moodOf(npc.emotions, npc.profile, now); if (m < ini.mood[0] || m > ini.mood[1]) return { ok: false, blocked: 'mood' }; }
    for (const [k, [lo, hi]] of Object.entries(ini.needs ?? {})) if (p[k] < lo || p[k] > hi) return { ok: false, blocked: 'needs:' + k };
    for (const [e, [lo, hi]] of Object.entries(ini.emotions ?? {})) if (g.vals[e] < lo || g.vals[e] > hi) return { ok: false, blocked: 'emotion:' + e };
    for (const [c, need] of Object.entries(ini.memory ?? {})) if (need && !cond(c)) return { ok: false, blocked: 'memory:' + c };
    const circ = (ini.circumstances ?? []).filter(c => npc.circumstances?.[c]);
    if (ini.requireCircumstance && !circ.length) return { ok: false, blocked: 'circumstance' };

    let s = ini.weight ?? 1; why.push(['weight', ini.weight ?? 1]);
    let aff = 1; for (const [k, w] of Object.entries(t.affinity ?? {})) aff += w * ((p[k] - 50) / 50); aff = clamp(aff, 0.3, 2.2); if (aff !== 1) why.push(['personality', r2(aff)]); s *= aff;
    for (const [tr, m] of Object.entries(ini.traitBoost ?? {})) if (npc.profile.traits.includes(tr)) { s *= m; why.push(['trait:' + tr, m]); }
    let eb = 1; for (const [e, f] of Object.entries(ini.emotionBoost ?? {})) eb += f * (g.vals[e] / 100); if (eb !== 1) { s *= eb; why.push(['emotion', r2(eb)]); }
    for (const [c, m] of Object.entries(ini.memoryBoost ?? {})) if (cond(c)) { s *= m; why.push(['memory:' + c, m]); }
    if (circ.length) { const m = ini.circumstanceBoost ?? DEFAULT_CIRCUMSTANCE_BOOST; s *= m; why.push(['circumstance:' + circ[0], m]); }
    const span = Math.max(1, 100 - (ini.minRel ?? 0)); s *= 0.7 + 0.6 * clamp((rel - (ini.minRel ?? 0)) / span, 0, 1);       // closer = more likely
    const lastCat = npc.conversation.log.length ? this.threads[npc.conversation.log[npc.conversation.log.length - 1].threadId]?.category : null;
    if (lastCat === t.category && npc.conversation.log.at(-1).endedAt > now - 48) { s *= 0.5; why.push(['same_category_recently', 0.5]); }
    return { ok: true, score: r2(s), reasons: why };
  }
  candidates(npc, env) {
    const g = gather(npc, env.now), out = [], blocked = {};
    for (const id of Object.keys(this.threads)) { const a = this.analyseThread(npc, id, env, g); if (a.ok) out.push({ threadId: id, category: this.threads[id].category, score: a.score, reasons: a.reasons }); else if (a.blocked !== 'not_initiable') blocked[id] = a.blocked; }
    out.sort((a, b) => b.score - a.score || (a.threadId < b.threadId ? -1 : 1)); return { candidates: out, blocked, g };
  }

  // ---------- the decision ----------
  // Should this NPC contact the player now? Returns an initiation descriptor or null. Does NOT mutate the NPC (call commit() when delivered).
  evaluate(npc, env) {
    const now = env.now, slot = this.slotOf(env), state = this.stateOf(npc, env), ini = npc.initiation, lim = this.limits(npc);
    if (state === 'sleeping' || state === 'busy' || this.clock.isQuiet(slot)) return null;
    if (npc.conversation.active) return null;
    this._dayCounters(npc, now);
    if (ini.sentToday >= lim.dailyCap) return null;
    if (ini.lastAt != null && now - ini.lastAt < lim.minGapHours) return null;
    const rng = makeRng(`ini|${this.seed}|${npc.id}|${Math.round(now * 100)}`);
    // unanswered messages: one nudge after a while, then silence until the player gets in touch. After `unansweredLimit` ignored
    // conversations the NPC stops reaching out altogether (until the player responds).
    if (ini.unanswered >= this.unansweredLimit) return null;
    if (ini.pending && now - ini.pending.sentAt < this.expireHours) {
      if (ini.nudged) return null;
      const wait = this.nudgeAfterHours * (1.4 - npc.profile.personality.patience / 150 - (npc.profile.traits.includes('clingy') ? 0.25 : 0));
      if (now - ini.pending.sentAt < wait || !this.threads.nudge || this.excludeThreads.has('nudge')) return null;
      if (rng() > 0.5 + lim.drive * 0.2) return null;
      return { npcId: npc.id, threadId: 'nudge', category: 'social', kind: 'nudge', at: now, slot, score: 1, probability: null, reasons: [['unanswered_message', 1]] };
    }
    const { candidates, g } = this.candidates(npc, env); if (!candidates.length) return null;
    const total = candidates.reduce((a, c) => a + c.score, 0);
    let mult = lim.drive * g.mods.initiationMult;
    mult *= state === 'working' ? 0.25 : 1;
    const sinceContact = npc.contact.lastAt == null ? 1e9 : now - npc.contact.lastAt;
    mult *= sinceContact < 6 ? 0.2 : sinceContact < 12 ? 0.6 : 1;                         // the player was just in touch
    mult /= 1 + 0.5 * (env.recentMessages?.[npc.id] ?? 0);
    mult *= Math.pow(0.35, ini.unanswered);                                               // ignored before? less eager
    const p = 1 - Math.exp(-this.rate * mult * total * (env.elapsedHours ?? 1));
    if (rng() >= p) return null;
    let x = rng() * total, pick = candidates[0]; for (const c of candidates) { x -= c.score; if (x <= 0) { pick = c; break; } }
    return { npcId: npc.id, threadId: pick.threadId, category: pick.category, kind: 'conversation', at: now, slot, score: pick.score, probability: r2(p), reasons: pick.reasons, alternatives: candidates.slice(0, 4).map(c => c.threadId) };
  }

  // Record that the host delivered this initiation (updates cooldown, daily and unanswered counters).
  commit(npc, init) {
    const ini = npc.initiation; this._dayCounters(npc, init.at);
    ini.lastAt = init.at; ini.lastByThread[init.threadId] = init.at; ini.sentToday++;
    if (init.kind === 'nudge') ini.nudged = true;
    else { ini.pending = { threadId: init.threadId, sentAt: init.at }; ini.nudged = false; ini.unanswered++; }
    return ini;
  }
  // The player responded (opened the message or just talked to the NPC): clears pending and unanswered counters.
  markAnswered(npc) { npc.initiation.pending = null; npc.initiation.unanswered = 0; npc.initiation.nudged = false; }

  // Evaluate many NPCs in a fixed (id) order and enforce the global daily cap. Returned initiations are committed automatically.
  poll(npcs, env) {
    const out = []; let sent = 0;
    for (const n of npcs) { this._dayCounters(n, env.now); sent += n.initiation.sentToday; }
    for (const npc of [...npcs].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (sent >= this.globalMaxPerDay) break;
      const init = this.evaluate(npc, env); if (!init) continue;
      this.commit(npc, init); sent++; out.push(init);
    }
    return out;
  }
}
