// PULSE 2 conversation extras: three threads the initiation system needs (loneliness, apology, opportunity) and extra
// initiation metadata layered onto the core threads WITHOUT editing pulse-conversations.mjs.
//
// Optional `initiate` fields understood by pulse-initiation.mjs (on top of weight/minRel/maxRel/slots/cooldownHours/needs/traitBoost/mood/kind):
//   emotions:            { emotion: [min, max] }   the NPC must currently feel this (0-100) to start the thread
//   emotionBoost:        { emotion: factor }        score x (1 + factor * intensity/100)
//   memory:              { condition: true }        required memory condition: unresolvedConflict | brokenPromise
//   memoryBoost:         { condition: multiplier }
//   maxRelWhen:          { condition: maxRel }      raise maxRel while a condition holds (e.g. confront a friend after a fight)
//   circumstances:       [flag, ...]                host-set facts (pulse.setCircumstances) that boost the thread
//   requireCircumstance: true                       the thread is only available while one of those flags is set
//   circumstanceBoost:   multiplier (default 2.5)

const S = (neutral, tones = {}) => { const o = { neutral: [].concat(neutral) }; for (const [k, v] of Object.entries(tones)) o[k] = [].concat(v); return o; };
const O = (id, text, style, next, extra = {}) => ({ id, text: [].concat(text), style, next, ...extra });

const LIST = [

{ id: 'miss_you', category: 'affection',
  initiate: { weight: 3, minRel: 45, slots: ['morning', 'afternoon', 'evening'], cooldownHours: 96, emotions: { lonely: [25, 100] }, emotionBoost: { lonely: 3 }, traitBoost: { clingy: 2, loyal: 1.3 } },
  affinity: { sociability: .3, empathy: .2 },
  entry: { npc: 'open' },
  chain: { good: ['weekend_plans'] },
  nodes: {
    open: { say: S("Hey... it feels like forever since we talked. I miss you.", { shy: "Um, hi... it's been a while. I kind of miss talking to you.", blunt: "We haven't talked in ages. I miss you.", playful: "Hello?? Remember me? I miss you!", formal: "It has been some time since we spoke. I've missed our conversations.", lazy: "Hey. Been a while. Missed you, honestly." }),
      options: [ O('a', "I miss you too! Let's catch up.", 'supportive', 'warm'), O('b', "Sorry, I've been swamped.", 'honest', { good: 'warm', neutral: 'understand', bad: 'hurt' }),
                 O('c', "We should hang out soon.", 'charming', '_make_plans'), O('d', "You'll survive.", 'dismissive', 'hurt') ] },
    warm: { say: S("That honestly made my day.", { shy: "Oh... that's really nice to hear.", blunt: "Good. Glad it's not just me.", playful: "Yay! Okay, I feel better now." }),
      options: [ O('a', "Let's do something soon.", 'charming', '_make_plans'), O('b', "Talk soon, okay?", 'supportive', '_end_good') ] },
    understand: { say: S("I get it. Just don't disappear on me, okay?", { shy: "Okay... just don't vanish, okay?", blunt: "Fine. Don't disappear though.", formal: "I understand. Please do stay in touch." }),
      options: [ O('a', "I won't. Promise.", 'supportive', '_end_good'), O('b', "Let's plan something.", 'practical', '_make_plans') ] },
    hurt: { end: true, result: 'bad', say: S("Oh. Okay. Never mind then.", { shy: "Oh... okay. Sorry.", blunt: "Wow. Okay.", formal: "I see. Never mind." }) },
  } },

{ id: 'npc_apology', category: 'conflict',
  initiate: { weight: 3, minRel: 0, maxRel: 85, slots: ['afternoon', 'evening'], cooldownHours: 96, memory: { unresolvedConflict: true }, needs: { empathy: [50, 100] },
              traitBoost: { loyal: 1.5, grudge_holder: 0.3 }, emotionBoost: { calm: 1, lonely: 1 } },
  affinity: { empathy: .5, emotionalControl: .2 },
  entry: { npc: 'open' },
  nodes: {
    open: { say: S("Hey. I've been thinking about our argument. I'm sorry for my part in it.", { shy: "Um... about our argument. I'm sorry. I didn't like how it went.", blunt: "About the argument. I was out of line. Sorry.", formal: "I've reflected on our disagreement, and I owe you an apology.", playful: "Okay, white flag. I'm sorry about the argument." }),
      options: [ O('a', "I'm sorry too. Let's put it behind us.", 'supportive', 'made_up'), O('b', "Thanks for saying that.", 'honest', { good: 'made_up', neutral: 'partial', bad: 'partial' }),
                 O('c', "You should be.", 'blunt', { good: 'partial', neutral: 'partial', bad: '_end_bad' }), O('d', "Whatever.", 'dismissive', '_end_bad') ] },
    made_up: { end: true, result: 'good', say: S("Good. I hate it when things are weird between us.", { shy: "Okay... good. I'm really glad.", blunt: "Good. Done, then.", formal: "I'm relieved. Thank you." }) },
    partial: { say: S("Okay. I know it might take a bit of time.", { shy: "Okay... I understand.", blunt: "Fair. Take your time." }),
      options: [ O('a', "Yeah. We'll get there.", 'supportive', '_end_good'), O('b', "I need some space for now.", 'honest', '_end_neutral') ] },
  } },

{ id: 'opportunity', category: 'opportunity',
  initiate: { weight: 4, minRel: 30, slots: ['morning', 'afternoon', 'evening'], cooldownHours: 72, circumstances: ['hasOpportunity'], requireCircumstance: true,
              traitBoost: { opportunistic: 1.5, work_focused: 1.5 } },
  affinity: { ambition: .5, riskTolerance: .2 },
  entry: { npc: 'open' },
  nodes: {
    open: { say: S("I've got an opportunity and I thought of you. Interested?", { shy: "Um, something came up and I thought of you. Want to hear it?", blunt: "Got an opportunity. Thought of you. Want in?", playful: "Big news! I have an opportunity with your name on it.", formal: "An opportunity has come up that may interest you." }),
      options: [ O('a', "Tell me more!", 'curious', 'details'), O('b', "Is it legit?", 'practical', 'details'), O('c', "Not interested.", 'dismissive', 'declined_cold') ] },
    details: { say: S("It's a chance to get in on something new. It could pay off, but it's not risk-free.", { shy: "It could be really good... but it's a little risky.", blunt: "Could pay off. Could not. That's the deal.", playful: "High risk, high reward. My favourite kind!", formal: "It carries some risk, but the potential reward is considerable." }),
      options: [ O('a', "I'm in.", 'supportive', 'accepted'), O('b', "Let me think about it.", 'honest', '_end_neutral'), O('c', "I'll pass, but thanks for thinking of me.", 'honest', 'declined') ] },
    accepted: { end: true, result: 'good', emit: { type: 'opportunity_accepted' }, say: S("Great! I'll let you know the details.", { blunt: "Good. I'll send details.", shy: "Oh, great! I'll tell you more soon.", playful: "Yes! This is going to be great." }) },
    declined: { end: true, result: 'neutral', emit: { type: 'opportunity_declined' }, say: S("No problem. Maybe next time.", { blunt: "Fine. Your call.", shy: "Oh, okay. That's fine." }) },
    declined_cold: { end: true, result: 'bad', emit: { type: 'opportunity_declined' }, say: S("Right. Forget I asked.", { shy: "Oh... okay. Sorry.", formal: "Very well." }) },
  } },
];

export const EXTRA_THREADS = Object.fromEntries(LIST.map(t => [t.id, t]));

// Extra initiation metadata for core threads (merged into copies at load time; the originals are never mutated).
export const INITIATE_AUGMENTS = {
  rough_day:       { circumstances: ['badDay'], emotionBoost: { sad: 2, stressed: 1.5, frustrated: 1 } },
  good_news:       { circumstances: ['goodNews'], emotionBoost: { happy: 1.5, excited: 2 } },
  favour_ask:      { circumstances: ['needsFavour'] },
  confront:        { maxRelWhen: { unresolvedConflict: 75, brokenPromise: 65 }, memoryBoost: { unresolvedConflict: 3, brokenPromise: 2 }, emotionBoost: { angry: 3, frustrated: 1.5 } },
  thinking_of_you: { emotionBoost: { lonely: 1.5, happy: 1 } },
  bored:           { emotionBoost: { lonely: 1, excited: 0.5 } },
  hangout_invite:  { emotionBoost: { excited: 1.5, happy: 1, lonely: 1 } },
};
