// PULSE time: how game time maps to days and time-of-day slots. PULSE never reads the real clock; the host passes `now`.
//
//   makeClock({ hoursPerDay = 24, slots = DEFAULT_SLOTS, fallbackSlot = 'night', quietSlots = ['night'] })
//     .hourOf(now)   hour within the day (0 .. hoursPerDay)
//     .dayOf(now)    calendar day number (1-based): floor(now / hoursPerDay) + 1
//     .slotOf(hour)  the slot id that contains `hour` (slots are [from, to) ranges; anything uncovered -> fallbackSlot)
//     .isQuiet(slot) NPCs never initiate during quiet slots (and default to "sleeping" there)
//
// Thread metadata names slots ('morning', 'afternoon', 'evening', 'night'), so keep those ids if you use the shipped threads.
// A game with 20-hour days or a different rhythm only has to move the boundaries:
//   makeClock({ hoursPerDay: 20, slots: [{ id: 'morning', from: 5, to: 10 }, { id: 'afternoon', from: 10, to: 15 }, { id: 'evening', from: 15, to: 19 }] })

export const DEFAULT_SLOTS = Object.freeze([
  { id: 'morning', from: 6, to: 12 },
  { id: 'afternoon', from: 12, to: 18 },
  { id: 'evening', from: 18, to: 23 },
]);

export function makeClock({ hoursPerDay = 24, slots = DEFAULT_SLOTS, fallbackSlot = 'night', quietSlots = ['night'] } = {}) {
  if (!(typeof hoursPerDay === 'number' && hoursPerDay > 0)) throw new Error('time.hoursPerDay must be a positive number');
  for (const s of slots) {
    if (typeof s.id !== 'string' || typeof s.from !== 'number' || typeof s.to !== 'number') throw new Error('each time slot needs { id, from, to }');
    if (s.from < 0 || s.to > hoursPerDay || s.from >= s.to) throw new Error(`time slot ${s.id}: need 0 <= from < to <= hoursPerDay (${hoursPerDay})`);
  }
  const quiet = new Set(quietSlots);
  const hourOf = (now) => ((now % hoursPerDay) + hoursPerDay) % hoursPerDay;
  return {
    hoursPerDay, slots: slots.map(s => ({ ...s })), fallbackSlot, quietSlots: [...quiet],
    hourOf,
    dayOf: (now) => Math.floor(now / hoursPerDay) + 1,
    slotOf: (hour) => { const h = hourOf(hour); return slots.find(s => h >= s.from && h < s.to)?.id ?? fallbackSlot; },
    isQuiet: (slot) => quiet.has(slot),
    slotIds: () => [...new Set([...slots.map(s => s.id), fallbackSlot])],
  };
}

export const DEFAULT_CLOCK = makeClock();
