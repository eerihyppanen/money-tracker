import { describe, expect, it } from 'vitest';
import type { Entry } from './types';
import {
  addInterval,
  averageMonth,
  byCategory,
  expensesByCategory,
  isEnded,
  isRecurringNow,
  monthProgress,
  monthSummary,
  monthlyEquivalent,
  nextPayment,
  entryCharges,
  pausedDay,
  recordPause,
  recordSkipped,
  occurrencesInRange,
  rollForward,
  upcoming,
  yearlyEquivalent,
} from './schedule';

/** The 'today' most tests assume. */
const TODAY = '2026-11-11';

function entry(overrides: Partial<Entry> = {}): Entry {
  const nextDueDate = overrides.nextDueDate ?? '2026-01-15';
  return {
    id: 'e1',
    name: 'Test',
    amountCents: 1000,
    type: 'expense',
    frequency: 'monthly',
    categoryId: 'other',
    nextDueDate,
    anchorDay: Number(nextDueDate.slice(8, 10)),
    startDate: '2020-01-01',
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const dates = (e: Entry, from: string, to: string) =>
  occurrencesInRange(e, from, to).map((c) => c.date);

describe('monthlyEquivalent / yearlyEquivalent', () => {
  it('normalises every frequency to a month', () => {
    expect(monthlyEquivalent(1200, 'weekly')).toBe(5200);
    expect(monthlyEquivalent(1299, 'monthly')).toBe(1299);
    expect(monthlyEquivalent(3000, 'quarterly')).toBe(1000);
    expect(monthlyEquivalent(6000, 'semi-annually')).toBe(1000);
    expect(monthlyEquivalent(12000, 'yearly')).toBe(1000);
    expect(monthlyEquivalent(40000, 'one-time')).toBe(0);
  });

  it('rounds to whole cents', () => {
    // 1000 / 12 = 83.33…
    expect(monthlyEquivalent(1000, 'yearly')).toBe(83);
    // 999 * 52 / 12 = 4329
    expect(monthlyEquivalent(999, 'weekly')).toBe(4329);
    // 1000 / 3 = 333.33…
    expect(monthlyEquivalent(1000, 'quarterly')).toBe(333);
  });

  it('gives yearly totals', () => {
    expect(yearlyEquivalent(1000, 'weekly')).toBe(52000);
    expect(yearlyEquivalent(1000, 'monthly')).toBe(12000);
    expect(yearlyEquivalent(1000, 'quarterly')).toBe(4000);
    expect(yearlyEquivalent(1000, 'semi-annually')).toBe(2000);
    expect(yearlyEquivalent(1000, 'yearly')).toBe(1000);
    expect(yearlyEquivalent(1000, 'one-time')).toBe(0);
  });
});

describe('addInterval', () => {
  it('keeps the 31st through short months in a normal year', () => {
    expect(addInterval('2027-01-31', 'monthly', 31)).toBe('2027-02-28');
    expect(addInterval('2027-02-28', 'monthly', 31)).toBe('2027-03-31');
    expect(addInterval('2027-03-31', 'monthly', 31)).toBe('2027-04-30');
    expect(addInterval('2027-04-30', 'monthly', 31)).toBe('2027-05-31');
  });

  it('lands on 29 February in a leap year', () => {
    expect(addInterval('2028-01-31', 'monthly', 31)).toBe('2028-02-29');
    expect(addInterval('2028-02-29', 'monthly', 31)).toBe('2028-03-31');
    expect(addInterval('2028-01-30', 'monthly', 30)).toBe('2028-02-29');
  });

  it('handles yearly entries from 29 February', () => {
    expect(addInterval('2028-02-29', 'yearly', 29)).toBe('2029-02-28');
    expect(addInterval('2031-02-28', 'yearly', 29)).toBe('2032-02-29');
  });

  it('handles quarterly from 30 November', () => {
    expect(addInterval('2026-11-30', 'quarterly', 30)).toBe('2027-02-28');
    expect(addInterval('2027-02-28', 'quarterly', 30)).toBe('2027-05-30');
  });

  it('handles semi-annual steps across a year boundary', () => {
    expect(addInterval('2026-08-31', 'semi-annually', 31)).toBe('2027-02-28');
  });

  it('adds 7 days for weekly, across month and year ends', () => {
    expect(addInterval('2026-12-29', 'weekly', 29)).toBe('2027-01-05');
    expect(addInterval('2028-02-26', 'weekly', 26)).toBe('2028-03-04');
  });

  it('steps backwards with negative steps', () => {
    expect(addInterval('2027-03-31', 'monthly', 31, -1)).toBe('2027-02-28');
    expect(addInterval('2027-01-05', 'weekly', 5, -1)).toBe('2026-12-29');
  });

  it('never moves one-time entries', () => {
    expect(addInterval('2026-05-05', 'one-time', 5)).toBe('2026-05-05');
  });
});

describe('rollForward', () => {
  it('leaves entries that are not yet due alone', () => {
    const e = entry({ nextDueDate: '2026-11-20' });
    expect(rollForward(e, '2026-11-11')).toBe(e);
  });

  it('treats a due date of today as still due', () => {
    const e = entry({ nextDueDate: '2026-11-11' });
    expect(rollForward(e, '2026-11-11')).toBe(e);
  });

  it('advances a passed due date to the next one on or after today', () => {
    const e = entry({ nextDueDate: '2026-10-05' });
    expect(rollForward(e, '2026-11-11').nextDueDate).toBe('2026-12-05');
  });

  it('skips several missed periods and keeps the anchor day', () => {
    const e = entry({ nextDueDate: '2027-01-31' });
    expect(rollForward(e, '2027-03-01').nextDueDate).toBe('2027-03-31');
    expect(rollForward(e, '2027-02-15').nextDueDate).toBe('2027-02-28');
  });

  it('advances weekly entries', () => {
    const e = entry({ frequency: 'weekly', nextDueDate: '2026-11-02' });
    expect(rollForward(e, '2026-11-11').nextDueDate).toBe('2026-11-16');
  });

  it('does not move one-time entries', () => {
    const e = entry({ frequency: 'one-time', nextDueDate: '2026-10-01' });
    expect(rollForward(e, '2026-11-11')).toBe(e);
  });

  it('does not move past the end date', () => {
    const e = entry({ nextDueDate: '2026-08-15', endDate: '2026-10-31' });
    expect(rollForward(e, '2026-11-11').nextDueDate).toBe('2026-10-15');
  });
});

describe('isEnded', () => {
  it('is true only once the end date has passed', () => {
    expect(isEnded(entry(), '2026-11-11')).toBe(false);
    expect(isEnded(entry({ endDate: '2026-11-11' }), '2026-11-11')).toBe(false);
    expect(isEnded(entry({ endDate: '2026-11-10' }), '2026-11-11')).toBe(true);
  });
});

describe('occurrencesInRange', () => {
  it('lists monthly charges in a range, both before and after the next due date', () => {
    const e = entry({ nextDueDate: '2026-11-15' });
    expect(dates(e, '2026-09-01', '2027-01-31')).toEqual([
      '2026-09-15',
      '2026-10-15',
      '2026-11-15',
      '2026-12-15',
      '2027-01-15',
    ]);
  });

  it('keeps the anchor day when projecting backwards over February', () => {
    const e = entry({ nextDueDate: '2027-04-30', anchorDay: 31 });
    expect(dates(e, '2027-01-01', '2027-04-30')).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ]);
  });

  it('includes the range boundaries', () => {
    const e = entry({ nextDueDate: '2026-11-01' });
    expect(dates(e, '2026-11-01', '2026-11-30')).toEqual(['2026-11-01']);
    const f = entry({ nextDueDate: '2026-11-30' });
    expect(dates(f, '2026-11-01', '2026-11-30')).toEqual(['2026-11-30']);
  });

  it('finds 4 or 5 weekly charges depending on the month', () => {
    const e = entry({ frequency: 'weekly', nextDueDate: '2026-11-02' }); // Mondays
    expect(dates(e, '2026-11-01', '2026-11-30')).toHaveLength(5);
    expect(dates(e, '2027-02-01', '2027-02-28')).toHaveLength(4);
  });

  it('skips quarterly entries in the months between', () => {
    const e = entry({ frequency: 'quarterly', nextDueDate: '2026-12-01', anchorDay: 1 });
    expect(dates(e, '2027-01-01', '2027-02-28')).toEqual([]);
    expect(dates(e, '2027-03-01', '2027-03-31')).toEqual(['2027-03-01']);
  });

  it('stops at the end date, even in the middle of a month', () => {
    const e = entry({ frequency: 'weekly', nextDueDate: '2026-11-02', endDate: '2026-11-15' });
    expect(dates(e, '2026-11-01', '2026-11-30')).toEqual(['2026-11-02', '2026-11-09']);
    const f = entry({ nextDueDate: '2026-11-20', endDate: '2026-12-31' });
    expect(dates(f, '2027-01-01', '2027-12-31')).toEqual([]);
  });

  it('does not start before the start date', () => {
    const e = entry({ nextDueDate: '2027-02-10', startDate: '2027-02-01' });
    expect(dates(e, '2026-11-01', '2027-03-31')).toEqual(['2027-02-10', '2027-03-10']);
  });

  it('returns nothing after the day an entry was paused', () => {
    const e = entry({ active: false, pausedOn: '2026-03-20' });
    expect(dates(e, '2026-01-01', '2026-12-31')).toEqual(['2026-01-15', '2026-02-15', '2026-03-15']);
  });

  it('returns a one-time entry only in its own range', () => {
    const e = entry({ frequency: 'one-time', nextDueDate: '2026-11-20' });
    expect(dates(e, '2026-11-01', '2026-11-30')).toEqual(['2026-11-20']);
    expect(dates(e, '2026-12-01', '2026-12-31')).toEqual([]);
  });

  it('handles yearly entries from 29 February over several years', () => {
    const e = entry({ frequency: 'yearly', nextDueDate: '2028-02-29', anchorDay: 29 });
    expect(dates(e, '2026-01-01', '2029-12-31')).toEqual([
      '2026-02-28',
      '2027-02-28',
      '2028-02-29',
      '2029-02-28',
    ]);
  });
});

describe('pausing', () => {
  /** 39 € on the 5th of every month, seen on 11.11.2026. */
  const gym = entry({ nextDueDate: '2026-12-05', startDate: '2026-09-01' });
  const charged = (e: Entry) => entryCharges(e, '2026-09-01', '2027-05-31').map((c) => c.date);
  const pause = (e: Entry, day: string) => recordPause({ ...e, active: false }, e, day);
  /** Resumes on `day`, going through the same steps as a real save. */
  const resume = (e: Entry, day: string) => {
    const rolled = rollForward(e, day);
    return recordSkipped(recordPause({ ...rolled, active: true }, rolled, day), day);
  };

  it('keeps what was paid before the pause and charges nothing after it', () => {
    expect(charged(pause(gym, TODAY))).toEqual(['2026-09-05', '2026-10-05', '2026-11-05']);
  });

  it('keeps a payment on the day of the pause, which the app already counts as paid', () => {
    expect(charged(pause(gym, '2026-11-05'))).toEqual(['2026-09-05', '2026-10-05', '2026-11-05']);
  });

  it('keeps the day it was paused when the entry is edited later', () => {
    const paused = pause(gym, TODAY);
    expect(recordPause({ ...paused, name: 'Gym' }, paused, '2027-01-20').pausedOn).toBe(TODAY);
  });

  it('leaves the paused months empty for good once it is back on', () => {
    const resumed = resume(pause(gym, TODAY), '2027-03-10');
    expect(resumed).not.toHaveProperty('pausedOn');
    expect(charged(resumed)).toEqual(['2026-09-05', '2026-10-05', '2026-11-05', '2027-04-05', '2027-05-05']);
    // Another save a month later changes nothing about it.
    const later = recordSkipped(rollForward(resumed, '2027-04-20'), '2027-04-20');
    expect(charged(later)).toEqual(charged(resumed));
  });

  it('charges a payment on the day it is turned back on', () => {
    expect(charged(resume(pause(gym, TODAY), '2027-03-05'))).toContain('2027-03-05');
  });

  it('changes nothing when it is turned back on the same day', () => {
    expect(resume(pause(gym, TODAY), TODAY)).toEqual(gym);
  });

  it('remembers every pause', () => {
    const once = resume(pause({ ...gym, nextDueDate: '2026-10-05' }, '2026-10-01'), '2026-11-01');
    const twice = resume(pause(rollForward(once, TODAY), TODAY), '2027-02-01');
    expect(charged(twice)).toEqual(['2026-09-05', '2026-11-05', '2027-02-05', '2027-03-05', '2027-04-05', '2027-05-05']);
  });

  it('takes the last save as the day for entries paused before the day was stored', () => {
    const old = { ...gym, active: false, updatedAt: new Date(2026, 9, 20, 12).toISOString() };
    expect(pausedDay(old)).toBe('2026-10-20');
    expect(charged(old)).toEqual(['2026-09-05', '2026-10-05']);
    expect(recordPause({ ...old, updatedAt: new Date(2026, 10, 11, 12).toISOString() }, old, TODAY).pausedOn).toBe('2026-10-20');
    expect(charged(resume(old, '2027-04-01'))).toEqual(['2026-09-05', '2026-10-05', '2027-04-05', '2027-05-05']);
  });

  it('charges nothing when that day cannot be told either', () => {
    const odd = { ...gym, active: false, updatedAt: 'long ago' };
    expect(pausedDay(odd)).toBeNull();
    expect(charged(odd)).toEqual([]);
    expect(charged(resume(odd, '2027-04-01'))).toEqual(['2027-04-05', '2027-05-05']);
  });

  it('still charges nothing after an entry with no readable day is edited', () => {
    const odd = { ...gym, active: false, updatedAt: 'long ago' };
    const renamed = recordPause({ ...odd, name: 'Gym', updatedAt: new Date(2026, 10, 11, 12).toISOString() }, odd, TODAY);
    expect(pausedDay(renamed)).toBeNull();
    expect(charged(renamed)).toEqual([]);
  });

  it('keeps a one-time payment that was made before the pause', () => {
    const once = (date: string) => entry({ frequency: 'one-time', nextDueDate: date, startDate: date });
    expect(charged(pause(once('2026-11-03'), TODAY))).toEqual(['2026-11-03']);
    expect(charged(pause(once('2026-11-20'), TODAY))).toEqual([]);
  });
});

describe('monthSummary', () => {
  const salary = entry({
    id: 'salary',
    type: 'income',
    amountCents: 300000,
    nextDueDate: '2026-11-25',
  });
  const rent = entry({ id: 'rent', amountCents: 90000, nextDueDate: '2026-12-01', anchorDay: 1 });
  const gym = entry({ id: 'gym', frequency: 'weekly', amountCents: 1000, nextDueDate: '2026-11-02' });
  const insurance = entry({ id: 'ins', frequency: 'yearly', amountCents: 24000, nextDueDate: '2027-03-10' });
  const repair = entry({ id: 'repair', frequency: 'one-time', amountCents: 40000, nextDueDate: '2026-11-20' });
  const paused = entry({ id: 'paused', active: false, amountCents: 5000, nextDueDate: '2026-11-05' });

  it('sums what actually lands in the month, sorted by date', () => {
    const s = monthSummary([salary, rent, gym, insurance, repair, paused], 2026, 11);
    expect(s.charges.map((c) => `${c.entry.id}@${c.date}`)).toEqual([
      'rent@2026-11-01',
      'gym@2026-11-02',
      'gym@2026-11-09',
      'gym@2026-11-16',
      'repair@2026-11-20',
      'gym@2026-11-23',
      'salary@2026-11-25',
      'gym@2026-11-30',
    ]);
    expect(s.incomeCents).toBe(300000);
    expect(s.expenseCents).toBe(90000 + 5 * 1000 + 40000);
    expect(s.netCents).toBe(300000 - 135000);
  });

  it('includes a yearly charge only in its month', () => {
    expect(monthSummary([insurance], 2027, 2).expenseCents).toBe(0);
    expect(monthSummary([insurance], 2027, 3).expenseCents).toBe(24000);
  });
});

describe('averageMonth', () => {
  it('normalises recurring entries and ignores one-time, paused and ended ones', () => {
    const entries = [
      entry({ id: 'salary', type: 'income', amountCents: 300000 }),
      entry({ id: 'rent', amountCents: 90000 }),
      entry({ id: 'ins', frequency: 'yearly', amountCents: 24000 }),
      entry({ id: 'repair', frequency: 'one-time', amountCents: 40000 }),
      entry({ id: 'paused', active: false, amountCents: 5000 }),
      entry({ id: 'ended', amountCents: 7000, endDate: '2026-10-31' }),
    ];
    expect(averageMonth(entries, '2026-11-11')).toEqual({
      incomeCents: 300000,
      expenseCents: 92000,
      netCents: 208000,
    });
  });

  it('counts an entry only from its start date', () => {
    const newJob = entry({ id: 'job', type: 'income', amountCents: 300000, startDate: '2027-03-01', nextDueDate: '2027-03-25' });
    expect(averageMonth([newJob], '2026-11-11').incomeCents).toBe(0);
    expect(averageMonth([newJob], '2027-03-01').incomeCents).toBe(300000);
  });
});

describe('upcoming', () => {
  it('lists the next 30 days of charges in date order', () => {
    const entries = [
      entry({ id: 'rent', amountCents: 90000, nextDueDate: '2026-12-01', anchorDay: 1 }),
      entry({ id: 'stream', amountCents: 1299, nextDueDate: '2026-11-11' }),
      entry({ id: 'far', frequency: 'yearly', nextDueDate: '2027-06-01' }),
      entry({ id: 'paused', active: false, nextDueDate: '2026-11-12' }),
    ];
    const result = upcoming(entries, '2026-11-11');
    expect(result.map((c) => `${c.entry.id}@${c.date}`)).toEqual([
      'stream@2026-11-11',
      'rent@2026-12-01',
      'stream@2026-12-11',
    ]);
  });

  it('includes the day 30 days ahead but not the day after', () => {
    const e = entry({ frequency: 'one-time', nextDueDate: '2026-12-11' });
    expect(upcoming([e], '2026-11-11')).toHaveLength(1);
    expect(upcoming([e], '2026-11-10')).toHaveLength(0);
  });
});

describe('byCategory', () => {
  it('totals monthly-equivalent expenses per category, largest first', () => {
    const entries = [
      entry({ id: 'rent', categoryId: 'housing', amountCents: 90000 }),
      entry({ id: 'water', categoryId: 'housing', frequency: 'quarterly', amountCents: 6000 }),
      entry({ id: 'netflix', categoryId: 'subscriptions', amountCents: 1500 }),
      entry({ id: 'salary', type: 'income', categoryId: 'other', amountCents: 300000 }),
      entry({ id: 'paused', categoryId: 'food', active: false, amountCents: 5000 }),
    ];
    expect(byCategory(entries, '2026-11-11')).toEqual([
      { categoryId: 'housing', monthlyCents: 92000 },
      { categoryId: 'subscriptions', monthlyCents: 1500 },
    ]);
  });

  it('leaves out expenses that have not started yet', () => {
    const entries = [
      entry({ id: 'rent', categoryId: 'housing', amountCents: 90000 }),
      entry({ id: 'gym', categoryId: 'other', amountCents: 4000, startDate: '2027-01-01', nextDueDate: '2027-01-05' }),
    ];
    expect(byCategory(entries, '2026-11-11')).toEqual([{ categoryId: 'housing', monthlyCents: 90000 }]);
  });
});

describe('isRecurringNow', () => {
  it('is true only for active, started, not ended, recurring entries', () => {
    const today = '2026-11-11';
    expect(isRecurringNow(entry({}), today)).toBe(true);
    expect(isRecurringNow(entry({ startDate: today }), today)).toBe(true);
    expect(isRecurringNow(entry({ startDate: '2026-11-12' }), today)).toBe(false);
    expect(isRecurringNow(entry({ active: false }), today)).toBe(false);
    expect(isRecurringNow(entry({ endDate: '2026-11-10' }), today)).toBe(false);
    expect(isRecurringNow(entry({ frequency: 'one-time' }), today)).toBe(false);
  });
});

describe('monthProgress', () => {
  const entries = [
    entry({ id: 'salary', type: 'income', amountCents: 300000, nextDueDate: '2026-11-25' }),
    entry({ id: 'bonus', type: 'income', frequency: 'one-time', amountCents: 50000, nextDueDate: '2026-11-05' }),
    entry({ id: 'rent', amountCents: 90000, nextDueDate: '2026-12-01', anchorDay: 1 }),
    entry({ id: 'phone', amountCents: 2000, nextDueDate: '2026-11-11' }),
    entry({ id: 'netflix', amountCents: 1500, nextDueDate: '2026-11-20' }),
  ];

  it('splits the current month into what has happened so far and what is still to come', () => {
    const p = monthProgress(entries, '2026-11-11');
    expect(p).toMatchObject({
      year: 2026,
      month: 11,
      incomeCents: 350000,
      expenseCents: 93500,
      netCents: 256500,
      receivedSoFarCents: 50000,
      stillExpectedCents: 300000,
      // Today's charge counts as already paid.
      spentSoFarCents: 92000,
      stillDueCents: 1500,
    });
  });

  it('counts everything as done on the last day of the month', () => {
    const p = monthProgress(entries, '2026-11-30');
    expect(p.stillDueCents).toBe(0);
    expect(p.stillExpectedCents).toBe(0);
  });
});

describe('monthProgress for other months', () => {
  const entries = [
    entry({ id: 'salary', type: 'income', amountCents: 300000, nextDueDate: '2026-11-25' }),
    entry({ id: 'rent', amountCents: 90000, nextDueDate: '2026-12-01', anchorDay: 1 }),
  ];

  it('treats every charge in a past month as already happened', () => {
    const p = monthProgress(entries, '2026-11-11', 2026, 10);
    expect(p).toMatchObject({ year: 2026, month: 10, spentSoFarCents: 90000, stillDueCents: 0, receivedSoFarCents: 300000 });
  });

  it('treats every charge in a future month as still to come', () => {
    const p = monthProgress(entries, '2026-11-11', 2027, 1);
    expect(p).toMatchObject({ year: 2027, month: 1, spentSoFarCents: 0, stillDueCents: 90000, stillExpectedCents: 300000 });
  });
});

describe('expensesByCategory', () => {
  it('totals the expense charges per category, largest first, ignoring income', () => {
    const rent = entry({ id: 'rent', categoryId: 'housing', amountCents: 90000 });
    const water = entry({ id: 'water', categoryId: 'housing', amountCents: 3000 });
    const food = entry({ id: 'food', categoryId: 'food', frequency: 'weekly', amountCents: 8000 });
    const salary = entry({ id: 'salary', type: 'income', amountCents: 300000 });
    const charges = [
      { entry: rent, date: '2026-11-01', amountCents: rent.amountCents },
      { entry: food, date: '2026-11-02', amountCents: food.amountCents },
      { entry: food, date: '2026-11-09', amountCents: food.amountCents },
      { entry: water, date: '2026-11-15', amountCents: water.amountCents },
      { entry: salary, date: '2026-11-25', amountCents: salary.amountCents },
    ];
    expect(expensesByCategory(charges)).toEqual([
      { categoryId: 'housing', cents: 93000 },
      { categoryId: 'food', cents: 16000 },
    ]);
  });
});

describe('ending before the next charge', () => {
  // Charged on the 1st; cancelled so it ends on 30.11., before the 1.12. charge.
  const cancelled = entry({ nextDueDate: '2026-12-01', startDate: '2026-01-01', endDate: '2026-11-30' });

  it('keeps the last charge and drops the ones after the end date', () => {
    expect(monthSummary([cancelled], 2026, 11).charges.map((c) => c.date)).toEqual(['2026-11-01']);
    expect(monthSummary([cancelled], 2026, 12).charges).toEqual([]);
  });

  it('has no next payment', () => {
    expect(nextPayment(cancelled, '2026-11-11')).toBeNull();
    expect(nextPayment(entry({ nextDueDate: '2026-12-01', endDate: '2026-12-01' }), '2026-11-11')).toBe('2026-12-01');
    expect(nextPayment(entry({ nextDueDate: '2026-12-01' }), '2026-11-11')).toBe('2026-12-01');
  });

  it('looks for the next payment from today, not from the last stored due date', () => {
    // Roll-forward never moves past the end date, so after the last charge on 1.11. the
    // stored due date stays 1.11. On 11.11. there is no next payment.
    const lastChargeDone = entry({ nextDueDate: '2026-11-01', startDate: '2026-01-01', endDate: '2026-11-30' });
    expect(rollForward(lastChargeDone, '2026-11-11').nextDueDate).toBe('2026-11-01');
    expect(nextPayment(lastChargeDone, '2026-11-11')).toBeNull();
    // Without an end date, a due date not rolled forward yet still gives the right next one.
    expect(nextPayment(entry({ nextDueDate: '2026-10-15' }), '2026-11-20')).toBe('2026-12-15');
    expect(nextPayment(entry({ nextDueDate: '2026-11-11' }), '2026-11-11')).toBe('2026-11-11');
  });

  it('starts counting from the start date, keeping the day of the month', () => {
    // A rhythm on the 31st whose first counted payment is at the end of February.
    const startsInFebruary = entry({ nextDueDate: '2027-01-31', startDate: '2027-02-01' });
    expect(nextPayment(startsInFebruary, '2026-11-11')).toBe('2027-02-28');
    expect(occurrencesInRange(startsInFebruary, '2027-02-01', '2027-03-31').map((c) => c.date)).toEqual([
      '2027-02-28',
      '2027-03-31',
    ]);
    expect(nextPayment(entry({ nextDueDate: '2026-12-01', startDate: '2027-01-01' }), '2026-11-11')).toBe('2027-01-01');
  });

  it('gives a one-time entry its own date', () => {
    expect(nextPayment(entry({ frequency: 'one-time', nextDueDate: '2026-10-03' }), '2026-11-11')).toBe('2026-10-03');
  });
});

describe('nextPayment agrees with the calendar', () => {
  it('agrees there is nothing left when the due date saved is after the end date', () => {
    // Billed on the 20th, saved on 11.11. with the next due date 20.12., ends 30.11.: 20.11. isn't a
    // payment (the next one was said to be 20.12.), and 20.12. is after the end: nothing is left.
    const endsSoon = recordSkipped(entry({ nextDueDate: '2026-12-20', startDate: '2026-01-01', endDate: '2026-11-30' }), TODAY);
    expect(monthSummary([endsSoon], 2026, 11).charges).toEqual([]);
    expect(nextPayment(endsSoon, TODAY)).toBeNull();
  });

  it('always equals the first calendar charge from today', () => {
    const today = '2026-11-11';
    const frequencies = ['weekly', 'monthly', 'quarterly', 'semi-annually', 'yearly'] as const;
    const stored = ['2026-10-31', '2026-11-11', '2026-11-20', '2026-12-20', '2027-01-31', '2027-03-15'];
    const starts = ['2020-01-01', '2026-11-15', '2027-02-01'];
    const ends = [undefined, '2026-11-10', '2026-11-30', '2026-12-31', '2027-06-30'];
    let checked = 0;
    for (const frequency of frequencies)
      for (const nextDueDate of stored)
        for (const startDate of starts)
          for (const endDate of ends) {
            // As saved through the app, so skipped ranges are covered too.
            const e = recordSkipped(entry({ frequency, nextDueDate, startDate, endDate }), today);
            const calendar = entryCharges(e, today, '2030-12-31')[0]?.date ?? null;
            expect(nextPayment(e, today), JSON.stringify({ frequency, nextDueDate, startDate, endDate })).toBe(calendar);
            checked++;
          }
    expect(checked).toBe(450);
  });
});

describe('the last day of the calendar', () => {
  // Dates are compared as text, where '10000-01-01' would come before '9999-12-31'.
  const end = '9999-12-31';
  const frequencies = ['weekly', 'monthly', 'quarterly', 'semi-annually', 'yearly'] as const;

  it('stops there instead of looping for ever', () => {
    for (const frequency of frequencies) {
      const e = entry({ frequency, nextDueDate: '2026-12-01' });
      expect(nextPayment(e, end), frequency).toBeNull();
      expect(monthSummary([e], 9999, 12).charges.every((c) => c.date.startsWith('9999-12-')), frequency).toBe(true);
      expect(nextPayment(entry({ frequency, nextDueDate: end, startDate: end }), TODAY), frequency).toBe(end);
    }
    expect(monthSummary([entry({ nextDueDate: '2026-12-01' })], 9999, 12).charges.map((c) => c.date)).toEqual(['9999-12-01']);
  });
});

describe('payments left out by a due date set further ahead', () => {
  // A bill on the 20th, saved on 11.11. with its next due date set to 20.12.
  const later = recordSkipped(entry({ nextDueDate: '2026-12-20', startDate: '2026-11-01' }), TODAY);

  it('records the gap when saved', () => {
    expect(later.skipped).toEqual([{ from: '2026-11-11', to: '2026-12-20' }]);
    // A due date that is simply the next regular payment records nothing.
    expect(recordSkipped(entry({ nextDueDate: '2026-11-20' }), TODAY).skipped).toBeUndefined();
  });

  it('leaves out 20.11. now and on every later day', () => {
    for (const today of [TODAY, '2026-11-20', '2026-11-21', '2026-11-25', '2027-01-15']) {
      expect(monthSummary([later], 2026, 11).charges, today).toEqual([]);
      expect(monthProgress([later], today, 2026, 11).spentSoFarCents, today).toBe(0);
    }
    expect(monthSummary([later], 2026, 12).charges.map((c) => c.date)).toEqual(['2026-12-20']);
    expect(upcoming([later], TODAY, 45).map((c) => c.date)).toEqual(['2026-12-20']);
    expect(nextPayment(later, TODAY)).toBe('2026-12-20');
  });

  it('keeps the history before the save', () => {
    const longRunning = recordSkipped(entry({ nextDueDate: '2026-12-20', startDate: '2026-01-01' }), TODAY);
    expect(monthSummary([longRunning], 2026, 10).charges.map((c) => c.date)).toEqual(['2026-10-20']);
    expect(monthSummary([longRunning], 2026, 11).charges).toEqual([]);
  });

  it('keeps a bill added mid-month counting this month', () => {
    // Saved on 25.11. with the next due date 20.12.: 20.11. has been paid already.
    const added = recordSkipped(entry({ nextDueDate: '2026-12-20', startDate: '2026-11-01' }), '2026-11-25');
    expect(added.skipped).toBeUndefined();
    expect(monthSummary([added], 2026, 11).charges.map((c) => c.date)).toEqual(['2026-11-20']);
  });

  it('decides the future part again on a later save, keeping the settled past', () => {
    // Saved again on 15.11. with the due date moved back to 20.11.: November's charge is back.
    const moved = recordSkipped({ ...later, nextDueDate: '2026-11-20' }, '2026-11-15');
    expect(moved.skipped).toEqual([{ from: '2026-11-11', to: '2026-11-15' }]);
    expect(monthSummary([moved], 2026, 11).charges.map((c) => c.date)).toEqual(['2026-11-20']);
  });

  it('works for weekly entries too', () => {
    const weekly = recordSkipped(entry({ frequency: 'weekly', nextDueDate: '2026-11-20', startDate: '2026-11-01' }), TODAY);
    expect(monthSummary([weekly], 2026, 11).charges.map((c) => c.date)).toEqual([
      '2026-11-06', // before the save: history
      '2026-11-20', // 13.11. was left out by the due date
      '2026-11-27',
    ]);
  });
});
