import { describe, expect, it } from 'vitest';
import { fromEntry, toEntry } from './entryForm';
import { changePrice, resolvePrice, withoutPrices, type PriceForm } from './prices';
import { amountOn, averageMonth, byCategory, currentAmount, monthProgress, monthSummary, recordPause, upcoming } from './schedule';
import type { Entry } from './types';

const TODAY = '2026-12-29';

function rent(overrides: Partial<Entry> = {}): Entry {
  return {
    id: 'rent',
    name: 'Rent',
    amountCents: 95000,
    type: 'expense',
    frequency: 'monthly',
    categoryId: 'housing',
    nextDueDate: '2027-01-01',
    anchorDay: 1,
    startDate: '2026-01-01',
    active: true,
    createdAt: 'NOW',
    updatedAt: 'NOW',
    ...overrides,
  };
}

/** 950 € until the end of 2026, 1 000 € from 1.1.2027. */
const raised = rent({ amountCents: 100000, earlierPrices: [{ amountCents: 95000, until: '2027-01-01' }] });

describe('amounts by date', () => {
  it('uses the price that applied on the day', () => {
    expect(amountOn(raised, '2026-12-31')).toBe(95000);
    expect(amountOn(raised, '2027-01-01')).toBe(100000);
    const twice = rent({
      amountCents: 110000,
      earlierPrices: [
        { amountCents: 90000, until: '2026-06-01' },
        { amountCents: 95000, until: '2027-01-01' },
      ],
    });
    expect(['2026-05-31', '2026-06-01', '2026-12-31', '2027-01-01'].map((d) => amountOn(twice, d))).toEqual([
      90000, 95000, 95000, 110000,
    ]);
  });

  it('gives a one-time payment its one amount everywhere', () => {
    // Can't be made in the app, but a backup file could hold it.
    const odd = rent({ ...raised, frequency: 'one-time', nextDueDate: '2026-12-10', startDate: '2026-12-10' });
    expect(amountOn(odd, '2026-12-10')).toBe(100000);
    expect(currentAmount(odd, TODAY)).toBe(100000);
    expect(monthSummary([odd], 2026, 12).expenseCents).toBe(100000);
  });

  it('leaves past months alone when a price goes up', () => {
    expect(monthSummary([raised], 2026, 12).expenseCents).toBe(95000);
    expect(monthSummary([raised], 2027, 1).expenseCents).toBe(100000);
    expect(monthProgress([raised], TODAY).spentSoFarCents).toBe(95000);
    expect(upcoming([raised], TODAY, 40).map((c) => c.amountCents)).toEqual([100000, 100000]);
  });

  it('counts the next payment as the current price, so a later rise waits its turn', () => {
    const planned = rent({ amountCents: 100000, earlierPrices: [{ amountCents: 95000, until: '2027-03-01' }] });
    expect(currentAmount(planned, TODAY)).toBe(95000);
    expect(averageMonth([planned], TODAY).expenseCents).toBe(95000);
    expect(byCategory([planned], TODAY)).toEqual([{ categoryId: 'housing', monthlyCents: 95000 }]);
    expect(currentAmount(planned, '2027-02-02')).toBe(100000);
    // The very next payment already costs more.
    expect(currentAmount(raised, TODAY)).toBe(100000);
  });
});

describe('changePrice', () => {
  it('keeps the old price for payments before the date', () => {
    expect(changePrice(rent(), 100000, { kind: 'from', date: '2027-01-01' })).toEqual(raised);
  });

  it('replaces later changes when a new price starts before them', () => {
    const next = changePrice(raised, 97000, { kind: 'from', date: '2026-06-01' });
    expect(next).toMatchObject({ amountCents: 97000, earlierPrices: [{ amountCents: 95000, until: '2026-06-01' }] });
  });

  it('changes the price again on the same date without a leftover step', () => {
    const next = changePrice(raised, 102000, { kind: 'from', date: '2027-01-01' });
    expect(next).toMatchObject({ amountCents: 102000, earlierPrices: [{ amountCents: 95000, until: '2027-01-01' }] });
    expect(changePrice(raised, 95000, { kind: 'from', date: '2027-01-01' })).toEqual(rent());
  });

  it('corrects only the latest price', () => {
    expect(changePrice(rent(), 90000, { kind: 'correct' })).toEqual(rent({ amountCents: 90000 }));
    expect(changePrice(raised, 101000, { kind: 'correct' })).toEqual({ ...raised, amountCents: 101000 });
  });

  it('removes an earlier price, giving its payments the one after it', () => {
    expect(withoutPrices(raised, ['2027-01-01'])).toEqual(rent({ amountCents: 100000 }));
  });
});

describe('resolvePrice', () => {
  /** What saving the edit form gives, for these changes to a stored entry. */
  const save = (stored: Entry, form: Partial<ReturnType<typeof fromEntry>>, price: PriceForm = {}) =>
    resolvePrice(toEntry({ ...fromEntry(stored), ...form }, stored, 'NOW', () => 'new'), stored, price, TODAY);

  it('asks nothing while the amount is unchanged, and keeps the history', () => {
    const { choice, entry } = save(raised, { name: 'Flat' });
    expect(choice).toBeNull();
    expect(entry).toMatchObject({ name: 'Flat', amountCents: 100000, earlierPrices: raised.earlierPrices });
  });

  it('starts a new price from the next payment by default', () => {
    const { choice, entry } = save(rent(), { amount: '1000' });
    expect(choice).toEqual({ mode: 'from', from: '2027-01-01', keeps: 95000, reaches: true, replaces: false, since: null });
    expect(entry).toMatchObject({ amountCents: 100000, earlierPrices: raised.earlierPrices });
  });

  it('corrects by default when nothing has been paid yet', () => {
    const fresh = rent({ startDate: '2026-12-29' });
    expect(save(fresh, { amount: '1000' }).choice?.mode).toBe('correct');
    expect(save(fresh, { amount: '1000' }).entry).not.toHaveProperty('earlierPrices');
  });

  it('follows the choices made on the form', () => {
    expect(save(rent(), { amount: '1000' }, { from: '2026-07-01' }).entry.earlierPrices).toEqual([
      { amountCents: 95000, until: '2026-07-01' },
    ]);
    expect(save(rent(), { amount: '1000' }, { mode: 'correct' }).entry).not.toHaveProperty('earlierPrices');
    const corrected = save(raised, { amount: '1010' }, { mode: 'correct', since: '2027-01-01' });
    expect(corrected.choice?.since).toBe('2027-01-01');
    expect(corrected.entry).toMatchObject({ amountCents: 101000, earlierPrices: raised.earlierPrices });
    expect(save(raised, {}, { removed: ['2027-01-01'] }).entry).not.toHaveProperty('earlierPrices');
  });

  it('never switches to correcting the past by itself once something has been paid', () => {
    // Ending the bill before its next payment leaves nothing for the new price to start with.
    const ending = { amount: '1000', endDate: '2026-12-31' };
    for (const price of [{}, { from: '2026-12-01' }]) {
      const { choice, entry } = save(rent(), ending, price);
      expect(choice?.mode).toBe('from');
      expect(monthSummary([entry], 2026, 6).expenseCents).toBe(95000);
    }
    expect(monthSummary([save(rent(), ending, { from: '2026-12-01' }).entry], 2026, 12).expenseCents).toBe(100000);
    // From today on there is nothing left to charge, and the form has to say so.
    const nothingLeft = save(rent(), ending);
    expect(nothingLeft.choice).toMatchObject({ from: TODAY, reaches: false });
    // "Nothing changes" includes the price shown in lists, averages and the CSV.
    expect(nothingLeft.entry).toEqual(rent({ endDate: '2026-12-31' }));
    expect(averageMonth([nothingLeft.entry], TODAY).expenseCents).toBe(95000);
    expect(save(rent(), ending, { from: '2026-12-01' }).choice?.reaches).toBe(true);
    // Correcting is still there when it is chosen, also after picking a date.
    expect(save(rent(), ending, { mode: 'correct', from: '2026-12-01' }).choice?.mode).toBe('correct');
  });

  it('says when payments before the date had several prices, or later changes are replaced', () => {
    // 950 € has one price before 1.1.2027; before 1.2.2027 there are two.
    expect(save(raised, { amount: '1050' }, { from: '2027-01-01' }).choice).toMatchObject({ keeps: 95000, replaces: false });
    expect(save(raised, { amount: '1050' }, { from: '2027-02-01' }).choice).toMatchObject({ keeps: null, replaces: false });
    // From June 2026 on, the change recorded for 1.1.2027 no longer applies.
    expect(save(raised, { amount: '1050' }, { from: '2026-06-01' }).choice).toMatchObject({ keeps: 95000, replaces: true });
  });

  it('drops a chosen correction when it would no longer cover the same payments', () => {
    // "Since 1.1.2027" was chosen, then another tab removed the earlier price.
    const now = rent({ amountCents: 100000 });
    const { choice, entry } = save(now, { amount: '1010' }, { mode: 'correct', since: '2027-01-01' });
    expect(choice).toMatchObject({ mode: 'from', since: null });
    expect(monthSummary([entry], 2026, 12).expenseCents).toBe(100000);
    // The other way round: "All payments" was chosen, then a price change was saved elsewhere.
    expect(save(raised, { amount: '1010' }, { mode: 'correct', since: null }).choice?.mode).toBe('from');
  });

  it('keeps what was paid before a pause at the old price, in one save with turning it back on', () => {
    const paused = rent({ active: false, pausedOn: '2026-10-15' });
    const draft = recordPause({ ...paused, active: true, amountCents: 100000 }, paused, TODAY);
    const { entry } = resolvePrice(draft, paused, {}, TODAY);
    const spent = (year: number, month: number) => monthSummary([entry], year, month).expenseCents;
    expect([spent(2026, 10), spent(2026, 11), spent(2026, 12), spent(2027, 1)]).toEqual([95000, 0, 0, 100000]);
  });

  it('waits for a real date', () => {
    for (const from of ['', '12027-01-01']) {
      const { choice, entry } = save(rent(), { amount: '1000' }, { from });
      expect(choice?.mode).toBe('from');
      expect(entry).toEqual(rent());
    }
  });

  it('drops the history when the frequency changes, since the prices were per payment', () => {
    const { choice, entry } = save(raised, { frequency: 'yearly', amount: '12000' });
    expect(choice).toBeNull();
    expect(entry.amountCents).toBe(1200000);
    expect(entry).not.toHaveProperty('earlierPrices');
  });
});
