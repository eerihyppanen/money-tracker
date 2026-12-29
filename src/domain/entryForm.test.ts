import { describe, expect, it } from 'vitest';
import { NO_EDITS, editForm, emptyForm, formValues, fromEntry, toEntry, validateForm, type EntryFormValues } from './entryForm';
import type { Entry } from './types';

const NOW = '2026-11-11T10:00:00.000Z';
const newId = () => 'new-id';

function form(overrides: Partial<EntryFormValues> = {}): EntryFormValues {
  return { ...emptyForm('2026-11-11'), name: 'Rent', amount: '900', ...overrides };
}

const existing: Entry = {
  id: 'rent',
  name: 'Rent',
  amountCents: 90000,
  type: 'expense',
  frequency: 'monthly',
  categoryId: 'housing',
  nextDueDate: '2026-11-30',
  anchorDay: 31,
  startDate: '2024-01-01',
  active: true,
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
};

describe('emptyForm', () => {
  it('defaults to a monthly expense due today, counted from the start of this month', () => {
    const f = emptyForm('2026-11-11');
    expect(f).toMatchObject({
      type: 'expense',
      frequency: 'monthly',
      categoryId: 'other',
      nextDueDate: '2026-11-11',
      startDate: '2026-11-01',
      endDate: '',
      active: true,
    });
  });
});

describe('validateForm', () => {
  it('accepts a complete form', () => {
    expect(validateForm(form())).toEqual({});
  });

  it('requires a name and a positive amount', () => {
    expect(validateForm(form({ name: '  ' }))).toHaveProperty('name');
    expect(validateForm(form({ amount: '' }))).toHaveProperty('amount');
    expect(validateForm(form({ amount: '0' }))).toHaveProperty('amount');
    expect(validateForm(form({ amount: '12,345' }))).toHaveProperty('amount');
  });

  it('requires valid dates', () => {
    expect(validateForm(form({ nextDueDate: '' }))).toHaveProperty('nextDueDate');
    expect(validateForm(form({ startDate: '' }))).toHaveProperty('startDate');
  });

  it('rejects an end date before the start date', () => {
    expect(validateForm(form({ startDate: '2026-11-01', endDate: '2026-10-31' }))).toHaveProperty(
      'endDate',
    );
    expect(
      validateForm(form({ startDate: '2026-11-01', nextDueDate: '2026-11-01', endDate: '2026-11-01' })),
    ).toEqual({});
  });

  it('accepts a next due date before the start date, so older entries can still be saved', () => {
    // Older versions and backups allow this; the list then shows the first payment from the start.
    expect(validateForm(form({ startDate: '2027-02-01', nextDueDate: '2027-01-31' }))).toEqual({});
    expect(validateForm(form({ startDate: '2026-12-01', nextDueDate: '2026-12-01', endDate: '2026-12-01' }))).toEqual({});
    // One-time entries have no start or end date to compare with.
    expect(validateForm(form({ frequency: 'one-time', startDate: '2027-01-01', nextDueDate: '2026-12-01' }))).toEqual({});
  });

  it('lets a subscription end before its next charge', () => {
    // Charged on 1.11., next charge would be 1.12., cancelled to end on 30.11.
    expect(validateForm(form({ startDate: '2026-01-01', nextDueDate: '2026-12-01', endDate: '2026-11-30' }))).toEqual({});
  });

  it('ignores start and end dates for one-time entries', () => {
    expect(
      validateForm(form({ frequency: 'one-time', startDate: '', endDate: '2000-01-01' })),
    ).toEqual({});
  });
});

describe('editForm', () => {
  const base = fromEntry(existing);

  /** The same entry after another tab renamed it and raised its price. */
  const stored = { ...base, name: 'Home', amount: '1000,00', notes: 'New lease' };

  it('keeps only what was changed, and nothing once it is changed back', () => {
    const renamed = editForm(base, NO_EDITS, 'name', 'Flat');
    expect(formValues(stored, renamed)).toEqual({ ...stored, name: 'Flat' });
    expect(formValues(stored, editForm(base, renamed, 'name', base.name))).toEqual(stored);
  });

  it('holds amount and frequency together', () => {
    const typed = editForm(base, NO_EDITS, 'amount', '950');
    expect(formValues({ ...stored, frequency: 'yearly' }, typed)).toMatchObject({ amount: '950', frequency: 'monthly' });
    const yearly = editForm(base, NO_EDITS, 'frequency', 'yearly');
    expect(formValues(stored, yearly)).toMatchObject({ amount: '900,00', frequency: 'yearly' });
    expect(formValues(stored, editForm(base, yearly, 'frequency', 'monthly'))).toEqual(stored);
  });

  it('shows another way of writing the same value, but does not count it as a change', () => {
    for (const [key, text] of [['amount', '900'], ['name', 'Rent '], ['notes', ' ']] as const) {
      const edits = editForm(base, NO_EDITS, key, text);
      expect(formValues(base, edits)[key]).toBe(text); // the text stays as typed
      expect(formValues(stored, edits)).toEqual(stored); // but never undoes a change made elsewhere
    }
    // Something real typed on top of it does count.
    const real = editForm(base, editForm(base, NO_EDITS, 'amount', '900'), 'amount', '9000');
    expect(formValues(stored, real).amount).toBe('9000');
  });
});

describe('toEntry', () => {
  it('keeps the payments an earlier save left out', () => {
    const withGap: Entry = { ...existing, skipped: [{ from: '2026-11-11', to: '2026-12-20' }] };
    const renamed = toEntry({ ...fromEntry(withGap), name: 'Flat' }, withGap, NOW, newId);
    expect(renamed.skipped).toEqual([{ from: '2026-11-11', to: '2026-12-20' }]);
    expect(toEntry(fromEntry(existing), existing, NOW, newId)).not.toHaveProperty('skipped');
  });

  it('takes the monthly day from the due date when a weekly bill becomes monthly', () => {
    // Weekly since 5.10. (so its stored day is the 5th), shown as due 9.11.; only the frequency changes.
    const weekly: Entry = { ...existing, frequency: 'weekly', nextDueDate: '2026-11-09', anchorDay: 5 };
    const monthly = toEntry({ ...fromEntry(weekly), frequency: 'monthly' }, weekly, NOW, newId);
    expect(monthly).toMatchObject({ nextDueDate: '2026-11-09', anchorDay: 9 });
  });

  it('keeps a month-based day when only the frequency changes between month-based ones', () => {
    // Monthly on the 31st, shown as due 30.11.: as quarterly it still lands on the 31st.
    const quarterly = toEntry({ ...fromEntry(existing), frequency: 'quarterly' }, existing, NOW, newId);
    expect(quarterly).toMatchObject({ nextDueDate: '2026-11-30', anchorDay: 31 });
  });

  it('creates a new entry with cents, a trimmed name and an anchor day', () => {
    const e = toEntry(form({ name: ' Rent ', amount: '1 234,5', nextDueDate: '2026-12-31' }), undefined, NOW, newId);
    expect(e).toMatchObject({
      id: 'new-id',
      name: 'Rent',
      amountCents: 123450,
      nextDueDate: '2026-12-31',
      anchorDay: 31,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(e.endDate).toBeUndefined();
    expect(e.notes).toBeUndefined();
  });

  it('keeps the anchor day when editing without changing the due date', () => {
    const e = toEntry({ ...fromEntry(existing), amount: '950' }, existing, NOW, newId);
    expect(e).toMatchObject({ id: 'rent', amountCents: 95000, anchorDay: 31, createdAt: existing.createdAt });
  });

  it('takes a new anchor day when the due date changes', () => {
    const e = toEntry({ ...fromEntry(existing), nextDueDate: '2026-12-15' }, existing, NOW, newId);
    expect(e.anchorDay).toBe(15);
  });

  it('starts a one-time entry on its own date and gives it no end date', () => {
    const e = toEntry(
      form({ frequency: 'one-time', nextDueDate: '2026-10-20', startDate: '2026-11-01', endDate: '2027-01-01' }),
      undefined,
      NOW,
      newId,
    );
    expect(e.startDate).toBe('2026-10-20');
    expect(e.endDate).toBeUndefined();
  });

  it('keeps notes and an end date when given', () => {
    const e = toEntry(form({ notes: ' Trial ', endDate: '2027-01-31' }), undefined, NOW, newId);
    expect(e.notes).toBe('Trial');
    expect(e.endDate).toBe('2027-01-31');
  });
});

describe('fromEntry', () => {
  it('round-trips an entry through the form', () => {
    const e = { ...existing, endDate: '2027-06-30', notes: 'Landlord' };
    expect(toEntry(fromEntry(e), e, e.updatedAt, newId)).toEqual(e);
  });
});
