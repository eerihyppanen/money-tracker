import { describe, expect, it } from 'vitest';
import { BACKUP_VERSION, backupReminder, createBackup, parseBackup, toCSV, validateCategoryName } from './backup';
import { DEFAULT_CATEGORIES, type Category, type Entry } from './types';

function entry(overrides: Partial<Entry> = {}): Entry {
  return {
    id: 'rent',
    name: 'Rent',
    amountCents: 123450,
    type: 'expense',
    frequency: 'monthly',
    categoryId: 'housing',
    nextDueDate: '2026-12-01',
    anchorDay: 1,
    startDate: '2024-01-01',
    active: true,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const data = { entries: [entry(), entry({ id: 'trial', name: 'Trial', endDate: '2027-01-31', notes: 'Cancel!' })], categories: DEFAULT_CATEGORIES };

describe('createBackup / parseBackup', () => {
  it('round-trips all data', () => {
    const json = JSON.stringify(createBackup(data, '2026-11-11T10:00:00.000Z'));
    const result = parseBackup(json);
    expect(result).toEqual({ ok: true, data, warnings: [] });
  });

  it('labels the file with the app, a version and the export time', () => {
    expect(createBackup(data, 'NOW')).toMatchObject({ app: 'money-tracker', version: 3, exportedAt: 'NOW' });
  });

  it('rejects text that is not JSON', () => {
    expect(parseBackup('not json')).toEqual({ ok: false, error: 'This file is not valid JSON.' });
  });

  it('rejects JSON that is not a backup from this app', () => {
    expect(parseBackup('{"hello": 1}')).toMatchObject({ ok: false, error: expect.stringContaining('not a backup') });
  });

  it('rejects a backup from a newer version', () => {
    const json = JSON.stringify({ ...createBackup(data, 'NOW'), version: BACKUP_VERSION + 1 });
    expect(parseBackup(json)).toMatchObject({ ok: false, error: expect.stringContaining('newer version') });
  });

  it('still reads versions 1 and 2, from before earlier prices and pause days', () => {
    // A new version makes an app that doesn't know the new field refuse the file, not drop it.
    for (const version of [1, 2]) {
      const json = JSON.stringify({ ...createBackup(data, 'NOW'), version });
      expect(parseBackup(json)).toEqual({ ok: true, data, warnings: [] });
    }
  });

  it('names the broken entry and field', () => {
    const bad = createBackup({ ...data, entries: [entry({ amountCents: 12.5 })] }, 'NOW');
    expect(parseBackup(JSON.stringify(bad))).toEqual({
      ok: false,
      error: 'Entry 1 ("Rent") has an invalid amountCents.',
    });
    const badDate = createBackup({ ...data, entries: [entry({ nextDueDate: '2026-02-30' })] }, 'NOW');
    expect(parseBackup(JSON.stringify(badDate))).toMatchObject({
      ok: false,
      error: expect.stringContaining('nextDueDate'),
    });
  });

  it('adds the Other category if missing and moves orphaned entries into it', () => {
    const categories: Category[] = [{ id: 'housing', name: 'Housing', isDefault: true }];
    const json = JSON.stringify(createBackup({ categories, entries: [entry({ categoryId: 'gone' })] }, 'NOW'));
    const result = parseBackup(json);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.categories.map((c) => c.id)).toEqual(['housing', 'other']);
    expect(result.data.entries[0].categoryId).toBe('other');
    expect(result.warnings).toEqual(['1 entry had a missing category and was moved to Other.']);
  });

  it('rejects duplicate ids', () => {
    const json = JSON.stringify(createBackup({ ...data, entries: [entry(), entry()] }, 'NOW'));
    expect(parseBackup(json)).toMatchObject({ ok: false, error: expect.stringContaining('twice') });
  });
});

describe('earlier prices in backups', () => {
  const history = [
    { amountCents: 90000, until: '2026-01-01' },
    { amountCents: 95000, until: '2027-01-01' },
  ];

  it('keeps them through a backup and restore', () => {
    const raised = entry({ earlierPrices: history });
    const result = parseBackup(JSON.stringify(createBackup({ entries: [raised], categories: DEFAULT_CATEGORIES }, 'NOW')));
    expect(result).toMatchObject({ ok: true, data: { entries: [raised] } });
  });

  it('drops them from a one-time entry, which has just one payment', () => {
    const odd = entry({ frequency: 'one-time', earlierPrices: history });
    const result = parseBackup(JSON.stringify(createBackup({ entries: [odd], categories: DEFAULT_CATEGORIES }, 'NOW')));
    expect(result.ok && result.data.entries[0]).toEqual(entry({ frequency: 'one-time' }));
  });

  it('rejects broken lists and drops anything extra in them', () => {
    const read = (earlierPrices: unknown) =>
      parseBackup(
        JSON.stringify(createBackup({ entries: [entry({ earlierPrices } as Partial<Entry>)], categories: DEFAULT_CATEGORIES }, 'NOW')),
      );
    const bad = { ok: false, error: expect.stringContaining('earlierPrices') };
    expect(read('950')).toMatchObject(bad);
    expect(read([{ amountCents: 0, until: '2027-01-01' }])).toMatchObject(bad);
    expect(read([{ amountCents: 95000, until: 'later' }])).toMatchObject(bad);
    expect(read([...history].reverse())).toMatchObject(bad);
    expect(read([history[0], history[0]])).toMatchObject(bad);
    const extra = read([{ ...history[0], note: 'x' }]);
    expect(extra.ok && extra.data.entries[0].earlierPrices).toEqual([history[0]]);
  });
});

describe('skipped ranges in backups', () => {
  it('keeps them through a backup and restore', () => {
    const withGap = entry({ skipped: [{ from: '2026-11-11', to: '2026-12-20' }] });
    const result = parseBackup(JSON.stringify(createBackup({ entries: [withGap], categories: DEFAULT_CATEGORIES }, 'NOW')));
    expect(result).toMatchObject({ ok: true, data: { entries: [withGap] } });
  });

  it('rejects broken ranges and drops anything extra in them', () => {
    const bad = (skipped: unknown) =>
      parseBackup(JSON.stringify(createBackup({ entries: [entry({ skipped } as Partial<Entry>)], categories: DEFAULT_CATEGORIES }, 'NOW')));
    expect(bad('soon')).toMatchObject({ ok: false, error: expect.stringContaining('skipped') });
    expect(bad([{ from: '2026-12-20', to: '2026-11-11' }])).toMatchObject({ ok: false });
    expect(bad([{ from: '2026-11-11', to: 'later' }])).toMatchObject({ ok: false });
    const extra = bad([{ from: '2026-11-11', to: '2026-12-20', note: 'x' }]);
    expect(extra.ok && extra.data.entries[0].skipped).toEqual([{ from: '2026-11-11', to: '2026-12-20' }]);
  });
});

describe('the day of a pause in backups', () => {
  const restored = (e: Entry) => parseBackup(JSON.stringify(createBackup({ ...data, entries: [e] }, 'NOW')));

  it('keeps it through a backup and restore', () => {
    const paused = entry({ active: false, pausedOn: '2026-11-11' });
    expect(restored(paused)).toMatchObject({ ok: true, data: { entries: [paused] } });
  });

  it('works it out once for a backup from before it was stored', () => {
    const old = entry({ active: false, updatedAt: new Date(2026, 9, 20, 12).toISOString() });
    const json = JSON.stringify({ ...createBackup({ ...data, entries: [old] }, 'NOW'), version: 2 });
    expect(parseBackup(json)).toMatchObject({ ok: true, data: { entries: [{ ...old, pausedOn: '2026-10-20' }] } });
  });

  it('keeps a day that is not known', () => {
    const paused = entry({ active: false, pausedOn: null });
    expect(restored(paused)).toMatchObject({ ok: true, data: { entries: [paused] } });
  });

  it('rejects a broken day and drops one from an entry that is not paused', () => {
    expect(restored(entry({ active: false, pausedOn: '2026-02-30' }))).toEqual({
      ok: false,
      error: 'Entry 1 ("Rent") has an invalid pausedOn.',
    });
    expect(restored(entry({ pausedOn: '2026-11-11' }))).toMatchObject({ ok: true, data: { entries: [entry()] } });
    const result = restored(entry({ pausedOn: '2026-11-11' }));
    expect(result.ok && result.data.entries[0]).not.toHaveProperty('pausedOn');
  });
});

describe('toCSV', () => {
  const name = (id: string) => (id === 'housing' ? 'Housing' : 'Other');

  it('writes a semicolon-separated sheet with Finnish numbers and dates', () => {
    const csv = toCSV([entry()], name, '2026-11-11');
    const [bom, rest] = [csv[0], csv.slice(1)];
    expect(bom).toBe('﻿');
    expect(rest.split('\r\n')).toEqual([
      'Name;Type;Amount;Frequency;Category;Next due date;Start date;End date;Active;Monthly equivalent;Yearly equivalent;Notes',
      'Rent;Expense;1234,50;Monthly;Housing;1.12.2026;1.1.2024;;Yes;1234,50;14814,00;',
      '',
    ]);
  });

  it('exports the price now, not one planned for later', () => {
    const planned = entry({ amountCents: 200000, earlierPrices: [{ amountCents: 123450, until: '2027-03-01' }] });
    expect(toCSV([planned], name, '2026-11-11')).toBe(toCSV([entry()], name, '2026-11-11'));
    expect(toCSV([planned], name, '2027-03-02')).toContain('Rent;Expense;2000,00;');
  });

  it('pairs the price with the payment it belongs to', () => {
    // Stored due date 31.1., but it starts 1.2.: the app shows 28.2., at the price from 1.2.
    const later = entry({
      nextDueDate: '2027-01-31',
      anchorDay: 31,
      startDate: '2027-02-01',
      amountCents: 200000,
      earlierPrices: [{ amountCents: 123450, until: '2027-02-01' }],
    });
    expect(toCSV([later], name, '2026-12-29')).toContain('Rent;Expense;2000,00;Monthly;Housing;28.2.2027;1.2.2027;');
    // Nothing left to pay: no date, rather than one already past.
    const done = entry({ nextDueDate: '2026-11-01', endDate: '2026-11-30' });
    expect(toCSV([done], name, '2026-11-11')).toContain(';Housing;;1.1.2024;30.11.2026;');
  });

  it('stops spreadsheet apps from running text as a formula', () => {
    const rows = (csv: string) => csv.slice(1).split('\r\n')[1];
    expect(rows(toCSV([entry({ name: '=HYPERLINK("http://x","click")' })], name, '2026-11-11'))).toMatch(
      /^"'=HYPERLINK\(""http:\/\/x"",""click""\)";/,
    );
    expect(rows(toCSV([entry({ name: '+358 phone' })], name, '2026-11-11'))).toMatch(/^'\+358 phone;/);
    expect(rows(toCSV([entry({ name: '-5 discount' })], name, '2026-11-11'))).toMatch(/^'-5 discount;/);
    expect(rows(toCSV([entry({ name: '@SUM(A1)' })], name, '2026-11-11'))).toMatch(/^'@SUM\(A1\);/);
    expect(rows(toCSV([entry({ notes: '=1+1' })], name, '2026-11-11'))).toMatch(/;'=1\+1$/);
    // Ordinary text and the numbers the app writes itself are left alone.
    expect(rows(toCSV([entry({ name: 'Rent = flat' })], name, '2026-11-11'))).toMatch(/^Rent = flat;Expense;1234,50;/);
  });

  it('quotes fields containing separators, quotes or line breaks', () => {
    const csv = toCSV([entry({ name: 'Rent; flat "A"', notes: 'line 1\nline 2', active: false })], name, '2026-11-11');
    expect(csv).toContain('"Rent; flat ""A""";');
    expect(csv).toContain(';No;');
    expect(csv).toContain('"line 1\nline 2"');
  });
});

describe('validateCategoryName', () => {
  it('requires a unique, non-empty name', () => {
    expect(validateCategoryName('  ', DEFAULT_CATEGORIES)).toBe('Enter a name.');
    expect(validateCategoryName('housing ', DEFAULT_CATEGORIES)).toBe('There is already a category called Housing.');
    expect(validateCategoryName('Pets', DEFAULT_CATEGORIES)).toBeNull();
  });

  it('allows keeping the same name when renaming', () => {
    expect(validateCategoryName('Housing', DEFAULT_CATEGORIES, 'housing')).toBeNull();
  });
});

describe('backupReminder', () => {
  it('stays quiet when there is nothing to lose', () => {
    expect(backupReminder(null, '2026-11-14', 0)).toBeNull();
  });

  it('asks for a first backup once there are entries', () => {
    expect(backupReminder(null, '2026-11-14', 3)).toEqual({ kind: 'never' });
    expect(backupReminder('not a date', '2026-11-14', 3)).toEqual({ kind: 'never' });
  });

  it('stays quiet for 30 days after a backup, then says how long it has been', () => {
    expect(backupReminder('2026-11-14', '2026-11-14', 3)).toBeNull();
    expect(backupReminder('2026-10-16', '2026-11-14', 3)).toBeNull(); // 29 days
    expect(backupReminder('2026-10-15', '2026-11-14', 3)).toEqual({ kind: 'stale', days: 30 });
    expect(backupReminder('2025-11-14', '2026-11-14', 3)).toEqual({ kind: 'stale', days: 365 });
  });
});
