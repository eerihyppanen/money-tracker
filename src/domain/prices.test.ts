import { describe, expect, it } from 'vitest';
import { fromEntry, toEntry } from './entryForm';
import { changePrice, resolvePrice, withoutPrices, type PriceForm } from './prices';
import { amountOn, averageMonth, byCategory, currentAmount, monthProgress, monthSummary, upcoming } from './schedule';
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
  /** What saving the edit form gives, for changes to an entry opened as `opened`. */
  const save = (opened: Entry, form: Partial<ReturnType<typeof fromEntry>>, price: PriceForm = {}, stored = opened) =>
    resolvePrice(toEntry({ ...fromEntry(opened), ...form }, stored, 'NOW', () => 'new'), stored, opened, price, TODAY);

  it('asks nothing while the amount is unchanged, and keeps the history', () => {
    const { choice, entry } = save(raised, { name: 'Flat' });
    expect(choice).toBeNull();
    expect(entry).toMatchObject({ name: 'Flat', amountCents: 100000, earlierPrices: raised.earlierPrices });
  });

  it('starts a new price from the next payment by default', () => {
    const { choice, entry } = save(rent(), { amount: '1000' });
    expect(choice).toEqual({ mode: 'from', from: '2027-01-01', keeps: 95000, reaches: true, since: null });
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
    const corrected = save(raised, { amount: '1010' }, { mode: 'correct' });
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
    expect(save(rent(), ending).choice).toMatchObject({ from: TODAY, reaches: false });
    expect(save(rent(), ending, { from: '2026-12-01' }).choice?.reaches).toBe(true);
    // Correcting is still there when it is chosen, also after picking a date.
    expect(save(rent(), ending, { mode: 'correct', from: '2026-12-01' }).choice?.mode).toBe('correct');
  });

  it('drops the history when the frequency changes, since the prices were per payment', () => {
    const { choice, entry } = save(raised, { frequency: 'yearly', amount: '12000' });
    expect(choice).toBeNull();
    expect(entry.amountCents).toBe(1200000);
    expect(entry).not.toHaveProperty('earlierPrices');
  });

  it('keeps a price saved in another tab while this form was open', () => {
    // Opened at 950 €; another tab raised it. Only the name is changed here.
    const { choice, entry } = save(rent(), { name: 'Flat' }, {}, raised);
    expect(choice).toBeNull();
    expect(entry).toMatchObject({ name: 'Flat', amountCents: 100000, earlierPrices: raised.earlierPrices });
  });
});
