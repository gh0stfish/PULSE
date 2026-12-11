// PULSE conversation library: authored thread graphs (all multi-turn text lives here).
// This is the setting-neutral core library. Setting-specific threads live in content packs (see packs/ and PACKS.md).
// S(neutral, {tone: line}) = what the NPC says, with optional per-tone variants (neutral required).
// O(id, text, style, next, extra) = a player option. `style` decides how the NPC reacts (see STYLES in pulse-styles.mjs).
//   next: node id, or {good, neutral, bad} (by reaction), or for intent options {accept, decline, ask_info, ...,default}.
//   extra: { intent, activity, favourSize, rel, set, emit, requires: { rel: [min,max], flag, notFlag, trait } }
// Node ids starting with "_" are shared and available to every thread. A node with end:true finishes the thread.
// A null say means the NPC already answered (used after intent options, whose reply comes from pulse-library.mjs).

const S = (neutral, tones = {}) => { const o = { neutral: [].concat(neutral) }; for (const [k, v] of Object.entries(tones)) o[k] = [].concat(v); return o; };
const O = (id, text, style, next, extra = {}) => ({ id, text: [].concat(text), style, next, ...extra });
const PLAN = { accept: '_plan_set', counter: '_make_plans', ask_info: '_make_plans', joke: '_make_plans', reschedule: '_soft_end', decline: '_soft_end', default: '_soft_end' };
const FAV = { accept: '_favour_done', counter: '_ask_favour', ask_info: '_ask_favour', joke: '_soft_end', reschedule: '_soft_end', decline: '_soft_end', default: '_soft_end' };

export const SHARED_NODES = {
  _end_good:    { end: true, result: 'good',    say: S("This was nice. Talk soon!", { warm: "I really enjoyed this. Talk soon!", playful: "Best chat of my day. Later!", blunt: "Good talk. Later.", shy: "Um, this was nice. Bye!", formal: "A pleasure talking to you. Goodbye for now.", lazy: "Good chat. Now, nap. Bye." }) },
  _end_neutral: { end: true, result: 'neutral', say: S("Alright. Talk later!", { blunt: "Okay. Later.", shy: "Okay... bye.", formal: "Very well. Goodbye.", lazy: "Cool. Later.", playful: "Okay, catch you later!" }) },
  _end_bad:     { end: true, result: 'bad',     say: S("Okay. I've got to go.", { blunt: "Yeah, I'm done. Bye.", shy: "Um... I should go.", formal: "I think that's enough for now.", warm: "I need to go. Maybe later.", playful: "Okay, this got weird. Bye!" }) },
  _soft_end:    { end: true, result: 'neutral', say: null },
  _plan_set:    { end: true, result: 'good',    say: null, emit: { type: 'plan_agreed' } },
  _favour_done: { end: true, result: 'good',    say: null, emit: { type: 'favour_granted' } },
  _make_plans:  { say: S("Sure, what did you have in mind?", { playful: "Ooh, I'm listening. What's the plan?", shy: "Um, sure... what did you want to do?", blunt: "Okay. What are we doing?", formal: "I'd be glad to. What did you have in mind?", lazy: "Okay. What are we doing, and how far is it?" }),
    options: [ O('a', "Want to {activity}?", 'charming', PLAN, { intent: 'hangout', activity: 'coffee' }), O('b', "Want to {activity}?", 'charming', PLAN, { intent: 'hangout', activity: 'movie' }),
               O('c', "Want to {activity}?", 'charming', PLAN, { intent: 'hangout', activity: 'hike' }),   O('d', "Want to {activity}?", 'charming', PLAN, { intent: 'hangout', activity: 'walk' }) ] },
  _ask_favour:  { say: S("Depends. What do you need?", { warm: "Of course, if I can. What do you need?", shy: "Um, I can try. What do you need?", blunt: "What is it?", formal: "I'll see what I can do. What do you need?", playful: "Ooh, a favour! What is it?", lazy: "Ugh, depends. What is it?" }),
    options: [ O('a', "Could you help with a quick errand?", 'practical', FAV, { intent: 'favour', favourSize: 'small' }), O('b', "Can you help me with something bigger?", 'practical', FAV, { intent: 'favour', favourSize: 'medium' }),
               O('c', "I need serious help. Can you step up?", 'pushy', FAV, { intent: 'favour', favourSize: 'large' }) ] },
};

const THREAD_LIST = [

{ id: 'weekend_plans', category: 'small_talk',
  initiate: { weight: 3, minRel: 25, slots: ['afternoon', 'evening'], cooldownHours: 48, traitBoost: { friendly: 1.5, spontaneous: 1.5 } },
  affinity: { sociability: .5, impulsiveness: .2 },
  playerTopic: { label: 'Ask about weekend plans', lines: ["Got any plans this weekend?", "What are you up to this weekend?"] },
  entry: { npc: 'open', player: 'p_open' },
  chain: { good: ['food_talk', 'gossip'], neutral: ['food_talk'] },
  nodes: {
    open: { say: S("Hey! Do you have any plans this weekend?", { playful: "Weekend's coming! Please tell me you have plans.", shy: "Um, hey... do you have any plans this weekend?", blunt: "Weekend's coming up. You got plans?", formal: "Good afternoon. Do you have plans for the weekend?", lazy: "Hey. Weekend plans? Or are we both doing nothing?" }),
      options: [ O('a', "Nothing yet. What about you?", 'curious', 'share'), O('b', "Planning to relax, honestly.", 'honest', 'relax'),
                 O('c', "Why, are you inviting me somewhere?", 'teasing', { good: '_make_plans', neutral: 'share', bad: 'flat' }), O('d', "Not really.", 'dismissive', 'flat') ] },
    p_open: { say: S("Not much yet. Probably laundry and sleep. You?", { playful: "My plan is to be unstoppable. And nap. You?", shy: "Um, nothing big. Maybe stay in. You?", blunt: "Nothing set. You?", lazy: "Absolutely nothing, and I'm proud of it. You?", formal: "Nothing fixed yet. And yourself?" }),
      options: [ O('a', "Same. We should do something.", 'charming', '_make_plans'), O('b', "I've got a few things lined up.", 'boastful', 'share'),
                 O('c', "Honestly, I need a quiet weekend.", 'honest', 'relax'), O('d', "Cool. Just curious.", 'dismissive', 'flat') ] },
    share: { say: S("Ha, a mystery then. Sometimes the best weekends are unplanned.", { playful: "A mystery weekend! I love it.", blunt: "Fine. Unplanned works too.", shy: "Um, that sounds kind of nice, actually.", formal: "Spontaneity has its merits." }),
      options: [ O('a', "Want to figure something out together?", 'charming', '_make_plans'), O('b', "Let's compare notes later.", 'practical', '_end_good'), O('c', "Sounds good. Talk soon!", 'supportive', '_end_good') ] },
    relax: { say: S("Honestly, that sounds perfect. I could use a slow day too.", { lazy: "Finally, someone who gets it. Couch weekend?", playful: "Ooh, a slow weekend. Elite plan.", blunt: "Good. Rest is underrated." }),
      options: [ O('a', "Want to relax together? Low effort, I promise.", 'charming', '_make_plans'), O('b', "Enjoy it. You've earned it.", 'supportive', '_end_good'),
                 O('c', "Don't waste the whole thing, though.", 'teasing', { good: '_end_good', neutral: '_end_neutral', bad: '_end_bad' }) ] },
    flat: { end: true, result: 'bad', say: S("Okay... well, enjoy your weekend, I guess.", { blunt: "Okay. Enjoy your weekend.", shy: "Oh. Um, okay. Have a good weekend.", formal: "I see. Enjoy your weekend." }) },
  } },

{ id: 'rough_day', category: 'feelings',
  initiate: { weight: 4, minRel: 35, mood: [-30, -2], slots: ['afternoon', 'evening'], cooldownHours: 72, traitBoost: { sensitive: 2, clingy: 1.5 } },
  affinity: { empathy: .3 },
  playerTopic: { label: 'Ask how their day is going', minRel: 25, lines: ["How's your day going?", "You doing okay today?"] },
  entry: { npc: 'open', player: 'p_open' },
  chain: { good: ['food_talk'] },
  nodes: {
    open: { say: S("Ugh, today has been rough. Do you have a minute?", { shy: "Um... it's been a bad day. Can I talk to you for a sec?", blunt: "Today was bad. I need to vent.", playful: "Today has tried to defeat me. I need backup.", formal: "I've had a difficult day. May I tell you about it?", lazy: "Ugh. Today drained me. Got a minute?" }),
      options: [ O('a', "Of course. What happened?", 'supportive', 'vent'), O('b', "Rough day, huh? Want to vent or get distracted?", 'curious', { good: 'vent', neutral: 'vent', bad: '_end_neutral' }),
                 O('c', "Tell me everything. I brought imaginary snacks.", 'funny', { good: 'lighten', neutral: 'vent', bad: 'cold_end' }), O('d', "Everyone has bad days.", 'dismissive', 'cold_end') ] },
    p_open: { say: S("Honestly? Not great. Long day.", { shy: "Um, not great, honestly...", blunt: "Bad. Long day.", playful: "Chaos. Pure chaos.", formal: "Rather difficult, I'm afraid.", lazy: "Draining. Super draining." }),
      options: [ O('a', "Want to talk about it?", 'supportive', 'vent'), O('b', "Rough one, huh? Need a laugh?", 'funny', { good: 'lighten', neutral: 'vent', bad: 'cold_end' }),
                 O('c', "Hang in there!", 'supportive', '_end_neutral'), O('d', "Ah. Anyway.", 'dismissive', 'cold_end') ] },
    vent: { say: S("It's everything piling up. Work, people... I feel stretched thin.", { shy: "I just feel like I'm falling behind on everything...", blunt: "Too many demands, too little time. I'm fed up.", formal: "There's simply too much on my plate at the moment.", playful: "The universe is testing my patience. All at once.", lazy: "Everything's just heavy lately. I'm worn out." }),
      options: [ O('a', "That sounds exhausting. You're doing better than you think.", 'supportive', 'relief', { set: { opened_up: true } }), O('b', "What's the biggest thing? Let's tackle it one step at a time.", 'practical', 'plan'),
                 O('c', "Want me to punch your problems? I hear I punch above my weight.", 'funny', { good: 'lighten', neutral: '_end_neutral', bad: 'defensive' }), O('d', "Maybe you're taking on too much.", 'blunt', { good: 'plan', neutral: 'defensive', bad: 'defensive' }) ] },
    relief: { say: S("Thanks. I really needed to hear that. You're a good friend.", { shy: "Thank you... that really helps. You're kind.", blunt: "Thanks. That helped. You're alright.", playful: "Okay, you're officially my favourite person today.", formal: "Thank you. That was exactly what I needed." }),
      options: [ O('a', "Anytime. Want to get out for a bit?", 'supportive', '_make_plans'), O('b', "I'm always here for you.", 'supportive', '_end_good'), O('c', "Get some rest tonight, okay?", 'supportive', '_end_good') ] },
    plan: { say: S("Okay, that's actually solid advice. One thing at a time. Thanks.", { blunt: "Fair. One thing at a time. Thanks.", shy: "Um, that... actually makes sense. Thanks.", playful: "Look at you, being wise. Thanks!" }),
      options: [ O('a', "You've got this.", 'supportive', '_end_good'), O('b', "Want help with it?", 'supportive', '_end_good', { emit: { type: 'help_offered' } }) ] },
    lighten: { say: S("Ha! Okay, that actually made me laugh. I needed that.", { shy: "Haha... okay, that helped. Thanks.", blunt: "Ha. Okay. That helped.", formal: "That was unexpectedly effective. Thank you." }),
      options: [ O('a', "Anytime. Feeling any better?", 'supportive', 'relief'), O('b', "Round two: ice cream?", 'charming', '_make_plans') ] },
    defensive: { say: S("Maybe. But it's not like I can just stop.", { blunt: "Maybe. I can't just quit everything though.", shy: "I know... but I can't just stop.", formal: "Perhaps. But stopping isn't an option." }),
      options: [ O('a', "You're right. Sorry, that came out wrong.", 'honest', 'relief'), O('b', "Just saying.", 'blunt', '_end_bad') ] },
    cold_end: { end: true, result: 'bad', say: S("Never mind. I'll figure it out myself.", { blunt: "Forget it. I'll handle it.", shy: "Oh... okay. Never mind.", formal: "I see. I'll manage on my own." }) },
  } },

{ id: 'good_news', category: 'feelings',
  initiate: { weight: 4, minRel: 30, mood: [3, 30], slots: ['morning', 'afternoon', 'evening'], cooldownHours: 48, traitBoost: { optimistic: 2, attention_seeker: 2 } },
  affinity: { confidence: .2 },
  playerTopic: { label: 'Ask if anything good happened', lines: ["Anything good happen lately?", "You seem happy. What's going on?"] },
  entry: { npc: 'open', player: 'p_open' },
  chain: { good: ['weekend_plans', 'food_talk'] },
  nodes: {
    open: { say: S("Guess what?! Something good happened today!", { shy: "Um, so... something good happened today!", blunt: "Good news. Want to hear it?", playful: "Okay, drumroll please. I have NEWS!", formal: "I have some good news to share.", lazy: "Okay, I'd normally nap, but good news wins." }),
      options: [ O('a', "What happened?!", 'curious', 'news'), O('b', "Did you finally win an argument with a toaster?", 'teasing', { good: 'news', neutral: 'news', bad: 'flat' }),
                 O('c', "Tell me everything!", 'supportive', 'news'), O('d', "Cool. I guess.", 'dismissive', 'flat') ] },
    p_open: { say: S("Actually, yes! Small thing, but I'm pretty happy about it.", { playful: "Yes! Today is going unreasonably well.", blunt: "Yes. Finally, a win.", shy: "Um, yeah... kind of. It's small though.", formal: "As a matter of fact, yes." }),
      options: [ O('a', "Tell me!", 'curious', 'news'), O('b', "Love that for you.", 'supportive', 'news'), O('c', "Good. I've had a pretty good run myself.", 'boastful', 'compete') ] },
    news: { say: S("I finally finished something I've been working on for weeks. It turned out well!", { shy: "I finished a thing I've been working on for weeks. It actually turned out okay!", blunt: "Finished a project I've been grinding on for weeks. It worked.", playful: "I finished my masterpiece! Okay, a project. But it's masterpiece-adjacent.", formal: "I completed a project I've worked on for weeks. The results were pleasing." }),
      options: [ O('a', "That's amazing, you earned it!", 'supportive', 'celebrate'), O('b', "How did it turn out? Show me!", 'curious', 'details'),
                 O('c', "Nice! I'm doing pretty well myself, actually.", 'boastful', 'compete'), O('d', "Proud of you. Do I get a medal for knowing you?", 'funny', 'celebrate') ] },
    celebrate: { say: S("Thanks! That honestly means a lot. It feels good to share it.", { shy: "Thanks... it means a lot that you're happy for me.", blunt: "Thanks. Feels good to tell someone.", playful: "Okay, I'm basically glowing now. Thanks!" }),
      options: [ O('a', "We should celebrate!", 'charming', '_make_plans'), O('b', "Keep me posted!", 'supportive', '_end_good') ] },
    details: { say: S("It took ages, but I'm happy with it. Maybe I'll show you sometime.", { shy: "Um, maybe I'll show you later. If it's not embarrassing.", blunt: "It's fine. I'll show you when it's done being annoying.", playful: "Ooh, a sneak peek! Maybe. If you behave." }),
      options: [ O('a', "I'd love that.", 'supportive', '_end_good'), O('b', "Don't leave me hanging!", 'pushy', { good: '_end_good', neutral: '_end_neutral', bad: '_end_bad' }) ] },
    compete: { say: S("Oh? Good for you too, I guess. Let's not make it a contest!", { blunt: "Good for you. Not everything's a competition.", shy: "Oh, um, good for you too...", playful: "Ha! Okay, but I'm winning today." }),
      options: [ O('a', "Ha, fair. I'm happy for you!", 'honest', '_end_good'), O('b', "Maybe a little contest?", 'teasing', { good: '_end_good', neutral: '_end_neutral', bad: '_end_bad' }) ] },
    flat: { end: true, result: 'bad', say: S("Wow. Okay. I'll tell someone else.", { shy: "Oh... okay. Never mind.", blunt: "Fine. Forget it.", formal: "I see. Never mind." }) },
  } },

{ id: 'hangout_invite', category: 'plans', proposeActivity: true,
  initiate: { weight: 4, minRel: 50, slots: ['afternoon', 'evening'], cooldownHours: 36, traitBoost: { spontaneous: 2, friendly: 1.5, clingy: 1.5 } },
  affinity: { sociability: .6 },
  entry: { npc: 'open' },
  nodes: {
    open: { say: S("Hey! Want to {activity} {time}?", { playful: "Adventure time! Want to {activity} {time}?", shy: "Um, would you maybe want to {activity} {time}?", blunt: "I'm going to {activity} {time}. You in?", formal: "Would you care to {activity} {time}?", lazy: "Want to {activity} {time}? Low effort, I promise." }),
      options: [ O('a', "Sounds great, I'm in!", 'supportive', 'accepted'), O('b', "I can't then, but I'd love to another time.", 'honest', 'resched'),
                 O('c', "Can we do something else instead?", 'practical', { good: '_make_plans', neutral: '_make_plans', bad: '_end_bad' }), O('d', "Nah, not interested.", 'dismissive', '_end_bad') ] },
    accepted: { end: true, result: 'good', emit: { type: 'plan_agreed' }, say: S("Yes! Great, it's a plan then. See you there!", { shy: "Oh, great! Um, it's a plan then. See you!", blunt: "Good. It's set.", formal: "Excellent. It's a plan, then.", lazy: "Cool. Plan made. I'll try to be awake." }) },
    resched: { say: S("No worries! Let's find another time soon.", { shy: "Oh, okay! Um, maybe another time, then.", blunt: "Fine. Another time.", formal: "Understood. Another time, then." }),
      options: [ O('a', "Definitely. Soon!", 'supportive', '_end_good'), O('b', "How about tomorrow?", 'practical', '_make_plans') ] },
  } },

{ id: 'bored', category: 'plans',
  initiate: { weight: 3, minRel: 40, slots: ['morning', 'afternoon', 'evening'], cooldownHours: 30, traitBoost: { spontaneous: 2, attention_seeker: 1.5, clingy: 1.5 } },
  affinity: { sociability: .4, impulsiveness: .3 },
  entry: { npc: 'open' },
  nodes: {
    open: { say: S("I'm so bored. What are you up to?", { playful: "Boredom has defeated me. Rescue me?", shy: "Um, hey... I'm kind of bored. What are you up to?", blunt: "Bored. What are you doing?", formal: "I find myself with nothing to do. What are you up to?", lazy: "Bored, but too lazy to fix it. What are you up to?" }),
      options: [ O('a', "Nothing much. Want to do something?", 'charming', '_make_plans'), O('b', "Busy, sorry! Maybe later?", 'honest', '_end_neutral'),
                 O('c', "Same! Let's be bored together.", 'funny', { good: '_end_good', neutral: '_end_neutral', bad: '_end_bad' }), O('d', "Go find a hobby.", 'dismissive', '_end_bad') ] },
  } },

{ id: 'work_talk', category: 'small_talk',
  initiate: { weight: 2, minRel: 25, slots: ['morning', 'afternoon'], cooldownHours: 60, traitBoost: { work_focused: 3, perfectionist: 1.5 } },
  affinity: { ambition: .6, discipline: .3 },
  playerTopic: { label: 'Ask about work', lines: ["How's work going?", "How's the job treating you?"] },
  entry: { npc: 'open', player: 'p_open' },
  chain: { good: ['food_talk', 'weekend_plans'] },
  nodes: {
    open: { say: S("Ugh, work has been intense. But I kind of like the challenge.", { shy: "Um, work's been intense lately. But I'm kind of enjoying it.", blunt: "Work's brutal. I like it.", playful: "Work is a battlefield and I'm winning. Mostly.", formal: "Work has been demanding, but I welcome the challenge.", lazy: "Work wiped me out. But, annoyingly, I like it." }),
      options: [ O('a', "What are you working on?", 'curious', 'details'), O('b', "You always handle it well.", 'supportive', 'proud'), O('c', "Don't burn out.", 'practical', 'balance'), O('d', "Workaholic alert!", 'teasing', { good: 'details', neutral: 'details', bad: 'balance' }) ] },
    p_open: { say: S("Busy, but good. Lots happening. You?", { shy: "Um, busy but good. You?", blunt: "Busy. Good. You?", playful: "Busy! Thrilling! Slightly on fire! You?", formal: "Busy, but productive. And you?", lazy: "Busy. Tiring. Still good. You?" }),
      options: [ O('a', "Tell me about it.", 'curious', 'details'), O('b', "Glad it's going well!", 'supportive', 'proud'), O('c', "Mind the work-life balance.", 'practical', 'balance'), O('d', "Mine's a mess, honestly.", 'honest', 'proud') ] },
    details: { say: S("A big project with a tight deadline. If it goes well, it could open some doors.", { shy: "A big project... tight deadline. If it goes well, it could be a big deal.", blunt: "Big project, short deadline. If I nail it, doors open.", playful: "Impossible deadline, enormous stakes. Naturally I love it.", formal: "A significant project with a demanding timeline." }),
      options: [ O('a', "You've got this!", 'supportive', '_end_good'), O('b', "Want help brainstorming?", 'practical', 'brainstorm'), O('c', "Sounds stressful.", 'honest', 'balance') ] },
    proud: { say: S("Thanks. I try. Honestly, hearing that helps.", { shy: "Thanks... that actually helps to hear.", blunt: "Thanks. Needed that.", playful: "Flattery works on me. Keep going." }), options: [ O('a', "Anytime.", 'supportive', '_end_good'), O('b', "Let's celebrate when it's done.", 'charming', '_make_plans') ] },
    balance: { say: S("I know, I know. Easier said than done.", { blunt: "I know. Easier said than done.", shy: "Um, I know... it's hard.", formal: "A fair point. Easier said than done." }), options: [ O('a', "Take a break once in a while.", 'supportive', '_end_neutral'), O('b', "Let me drag you out for a break.", 'charming', '_make_plans') ] },
    brainstorm: { say: S("Actually? That would help. Maybe sometime this week?", { shy: "Um, really? That would help a lot.", blunt: "Sure. That'd help. This week?", playful: "Yes! Two brains, zero chill. This week?" }), options: [ O('a', "Sure, let's set a time.", 'practical', '_make_plans'), O('b', "Just say the word.", 'supportive', '_end_good', { emit: { type: 'help_offered' } }) ] },
  } },

{ id: 'food_talk', category: 'small_talk',
  initiate: { weight: 2, minRel: 20, slots: ['morning', 'afternoon', 'evening'], cooldownHours: 40, traitBoost: { talkative: 1.3 } },
  affinity: { sociability: .3 },
  playerTopic: { label: 'Talk about food', lines: ["What's the best thing you've eaten lately?", "Random question: favourite food?"] },
  entry: { npc: 'open', player: 'p_open' },
  chain: { good: ['weekend_plans', 'gossip'] },
  nodes: {
    open: { say: S("Random question: best thing you've eaten this week?", { playful: "Important question: what's the best thing you ate this week?", shy: "Um, random question... what's the best thing you ate this week?", blunt: "Quick question. Best thing you've eaten this week?", formal: "A curious question: what was the best meal you've had this week?", lazy: "Random: best thing you've eaten this week? I need inspiration." }),
      options: [ O('a', "Leftover pizza. No regrets.", 'funny', 'fav'), O('b', "A great home-cooked meal.", 'honest', 'fav'), O('c', "Barely ate. Too busy.", 'practical', 'fav'), O('d', "Random.", 'dismissive', '_end_neutral') ] },
    p_open: { say: S("Hmm, a spicy noodle thing I can't stop thinking about. You?", { shy: "Um, some spicy noodles. I keep thinking about them. You?", blunt: "Spicy noodles. Elite. You?", playful: "Spicy noodles! Life-changing. You?", formal: "A rather excellent noodle dish. And you?" }),
      options: [ O('a', "Instant noodles. Don't judge.", 'funny', 'fav'), O('b', "A proper roast dinner.", 'honest', 'fav'), O('c', "Not much, honestly.", 'practical', 'fav') ] },
    fav: { say: S("Okay, that's a solid pick. Mine was something spicy I probably shouldn't have eaten.", { shy: "Um, nice. Mine was spicy. Maybe too spicy.", blunt: "Fair. Mine was spicy. Regret and satisfaction.", playful: "Ooh, bold. Mine was spicy. My mouth is still negotiating." }),
      options: [ O('a', "Now I'm hungry. Let's grab food!", 'charming', '_make_plans'), O('b', "Spicy food is brave.", 'funny', '_end_good'), O('c', "Anyway, I've got to run.", 'honest', '_end_neutral') ] },
  } },

{ id: 'gossip', category: 'social',
  initiate: { weight: 2, minRel: 35, slots: ['afternoon', 'evening'], cooldownHours: 48, traitBoost: { gossip_lover: 3, talkative: 1.5, secretive: .2 } },
  affinity: { sociability: .5, trust: .2 },
  playerTopic: { label: 'Ask for gossip', minRel: 30, lines: ["Heard any good gossip lately?", "Anything juicy going around?"] },
  entry: { npc: 'open', player: 'p_open' },
  chain: { good: ['food_talk', 'weekend_plans'] },
  nodes: {
    open: { say: S("Okay, you did NOT hear this from me, but I heard something wild about someone around here.", { shy: "Um, you didn't hear this from me, but I heard something wild...", blunt: "Heard something wild. Want it?", playful: "Okay, gather round. I have GOSSIP.", formal: "I've heard a rather scandalous rumour." }),
      options: [ O('a', "Spill it!", 'curious', 'juicy'), O('b', "Is it true, though?", 'practical', 'doubt'), O('c', "I'd rather not hear rumours.", 'honest', '_end_neutral'), O('d', "Wait, let me get snacks first.", 'funny', 'juicy') ] },
    p_open: { say: S("Ooh, actually, yes. But it's juicy.", { shy: "Um, actually... yes. But it's kind of juicy.", blunt: "Yeah. It's a good one.", playful: "Oh, do I have gossip! Sit down.", formal: "As a matter of fact, I have heard something." }),
      options: [ O('a', "Spill it!", 'curious', 'juicy'), O('b', "Only if it's harmless.", 'honest', 'doubt'), O('c', "Nah, I'll pass.", 'dismissive', '_end_bad') ] },
    juicy: { say: S("Apparently two people who supposedly can't stand each other were seen sneaking off together. A secret date, maybe? Who knows!", { shy: "Um, apparently two rivals were seen sneaking off together. Maybe a secret date?", blunt: "Two so-called rivals were seen sneaking off together. Make of that what you will.", playful: "Two sworn rivals spotted sneaking off together. Secret date?! I NEED to know!", formal: "Two well-known rivals were reportedly seen leaving together, rather discreetly." }),
      options: [ O('a', "Rivals on a secret date? Scandalous!", 'funny', 'laugh'), O('b', "Could be a business deal.", 'practical', 'laugh'), O('c', "Rumours like that can hurt people.", 'honest', 'serious') ] },
    doubt: { say: S("Fair. Could be nothing. But it's fun to think about!", { shy: "Um, fair. It could be nothing...", blunt: "Fair. Could be nothing.", playful: "Okay, fair, but let me enjoy this!" }),
      options: [ O('a', "Fine, tell me anyway.", 'curious', 'juicy'), O('b', "I'll wait for facts.", 'practical', '_end_neutral') ] },
    laugh: { say: S("Right?! This place is wild. I love it.", { shy: "Haha... yeah. This place is wild.", blunt: "Ha. This place is something.", playful: "RIGHT?! This place gives me life." }), options: [ O('a', "Keep me posted!", 'curious', '_end_good'), O('b', "We should people-watch sometime.", 'charming', '_make_plans') ] },
    serious: { say: S("...You're right. I got carried away. Maybe I shouldn't spread it.", { shy: "Um... you're right. I shouldn't have said anything.", blunt: "Fair point. I'll drop it.", formal: "You're quite right. I shouldn't spread rumours." }), set: { thoughtful: true }, options: [ O('a', "I appreciate that.", 'supportive', '_end_good'), O('b', "Anyway. Talk later!", 'practical', '_end_neutral') ] },
  } },

{ id: 'favour_ask', category: 'social',
  initiate: { weight: 1.5, minRel: 45, slots: ['morning', 'afternoon', 'evening'], cooldownHours: 96, traitBoost: { opportunistic: 2, clingy: 1.5 } },
  affinity: { trust: .3 },
  entry: { npc: 'open' },
  nodes: {
    open: { say: S("Hey, I hate to ask, but could you do me a favour?", { shy: "Um, I hate to ask, but... could you do me a favour?", blunt: "I need a favour. You in?", playful: "Okay, big ask incoming. Can you do me a favour?", formal: "I hate to impose, but might I ask you a favour?", lazy: "Ugh, I need a favour. Can you help?" }),
      options: [ O('a', "Of course! What do you need?", 'supportive', 'detail'), O('b', "Depends. What is it?", 'practical', 'detail'), O('c', "I'm swamped right now, sorry.", 'honest', '_end_neutral'), O('d', "Not my problem.", 'dismissive', '_end_bad') ] },
    detail: { say: S("I need someone to cover a small task for me tomorrow. Nothing dangerous... mostly.", { shy: "Um, I need someone to cover a small task tomorrow. It's not dangerous. Probably.", blunt: "Cover a task for me tomorrow. Not dangerous. Mostly.", playful: "A small task tomorrow! Not dangerous! Probably!", formal: "I need someone to cover a small task tomorrow. Nothing hazardous." }),
      options: [ O('a', "Count me in.", 'supportive', 'agreed'), O('b', "What do I get out of it?", 'blunt', { good: 'agreed', neutral: '_end_neutral', bad: '_end_bad' }), O('c', "Let me think about it.", 'honest', '_end_neutral') ] },
    agreed: { end: true, result: 'good', emit: { type: 'favour_requested_accepted' }, say: S("Thank you! You're a lifesaver. I owe you one.", { shy: "Thank you so much! I owe you one.", blunt: "Thanks. I owe you.", playful: "You're my hero! I owe you one!", formal: "Thank you. I am in your debt." }) },
  } },

{ id: 'confront', category: 'conflict',
  initiate: { weight: 3, minRel: 0, maxRel: 35, slots: ['afternoon', 'evening'], cooldownHours: 120, needs: { assertiveness: [50, 100] }, traitBoost: { blunt: 2, grudge_holder: 3 } },
  affinity: { assertiveness: .5 },
  entry: { npc: 'open' },
  nodes: {
    open: { say: S("We need to talk. I'm not happy with how things have been.", { shy: "Um, can we talk? I'm kind of upset about how things have been.", blunt: "We need to talk. I'm not happy.", formal: "We need to talk. I'm dissatisfied with how things have been.", playful: "Okay, serious face: we need to talk." }),
      options: [ O('a', "You're right. I'm sorry. Can we talk?", 'supportive', 'hear'), O('b', "I didn't realise. What's bothering you?", 'honest', 'hear'), O('c', "I don't know what you mean.", 'blunt', '_end_bad'), O('d', "Whatever.", 'dismissive', '_end_bad') ] },
    hear: { say: S("It's been one-sided lately. I feel like I'm the only one making an effort.", { shy: "It just feels... one-sided. Like I'm the only one trying.", blunt: "It's one-sided. I'm the only one making effort.", formal: "The effort has been rather one-sided lately." }),
      options: [ O('a', "That's fair. I'll do better.", 'supportive', 'forgiven'), O('b', "Let's set up a time to talk properly.", 'practical', 'forgiven'), O('c', "Maybe you expect too much.", 'blunt', '_end_bad') ] },
    forgiven: { end: true, result: 'good', rel: 4, say: S("Thank you. That's all I wanted to hear. Let's move forward.", { shy: "Thank you... that's all I wanted. Let's move on.", blunt: "Good. That's what I needed. Moving on.", formal: "Thank you. Let's move forward." }) },
  } },

{ id: 'thinking_of_you', category: 'affection',
  initiate: { weight: 3, minRel: 60, slots: ['morning', 'afternoon', 'evening'], cooldownHours: 72, needs: { empathy: [40, 100] }, traitBoost: { clingy: 2, loyal: 1.5, flirtatious: 1.5 } },
  affinity: { empathy: .4 },
  entry: { npc: 'open' },
  chain: { good: ['weekend_plans'] },
  nodes: {
    open: { say: S("Hey you. Just thinking about you. Hope your day's going well.", { shy: "Um, hey. I was just thinking about you. Hope your day's okay.", blunt: "Thinking about you. Hope your day's good.", playful: "You popped into my head. Hope you're having an amazing day!", formal: "I was thinking of you. I hope your day is going well." }),
      options: [ O('a', "That's sweet. I'm having a good day. You?", 'supportive', 'warm_reply'), O('b', "Aw, you're the best.", 'charming', 'warm_reply'), O('c', "Careful, I'll get a big head.", 'funny', 'warm_reply'), O('d', "Okay.", 'dismissive', '_end_bad') ] },
    warm_reply: { say: S("Good! Just wanted you to know. Let me know if you want to do something soon.", { shy: "Good. I just wanted you to know. Maybe we could hang out soon?", blunt: "Good. Let me know if you want to do something soon.", playful: "Yay! Let's do something soon!" }),
      options: [ O('a', "Let's hang out soon.", 'charming', '_make_plans'), O('b', "Same here. Talk later!", 'supportive', '_end_good') ] },
  } },

{ id: 'nudge', category: 'social',
  initiate: { kind: 'nudge' },
  affinity: {},
  entry: { npc: 'open' },
  nodes: {
    open: { say: S("Hey, did you see my last message?", { shy: "Um, hey... did you see my last message?", blunt: "Hello? Did you see my text?", playful: "Knock knock! Did you see my message?", formal: "I wanted to check that you saw my previous message.", lazy: "Hey. Did you see my text? Or are you asleep?" }),
      options: [ O('a', "Sorry, just saw it!", 'honest', '_end_good'), O('b', "Sorry! I was busy being extremely important.", 'funny', { good: '_end_good', neutral: '_end_neutral', bad: '_end_bad' }), O('c', "Not now.", 'dismissive', '_end_bad') ] },
  } },

// Player-started entry points that route into shared nodes.
{ id: 'plans', category: 'plans', affinity: { sociability: .4 },
  playerTopic: { label: 'Make plans', lines: ["Want to do something together?", "Hey, are you free to hang out?"] },
  entry: { player: '_make_plans' }, nodes: {} },
{ id: 'ask_favour', category: 'social', affinity: { trust: .3 },
  playerTopic: { label: 'Ask a favour', lines: ["Could I ask you for a favour?", "Hey, I need a favour."] },
  entry: { player: '_ask_favour' }, nodes: {} },
];

export const THREADS = Object.fromEntries(THREAD_LIST.map(t => [t.id, t]));
