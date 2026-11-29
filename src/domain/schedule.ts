/**
 * Pure scheduling and money logic. Nothing here reads the clock or touches storage:
 * "today" is always passed in, so every function is deterministic and unit-tested.
 */
import {
  addDays,
  addMonths,
  daysBetween,
  firstOfMonth,
  lastOfMonth,
  maxDate,
  minDate,
  monthsBetween,
} from './dates';
import type { Charge, Entry, Frequency, ISODate } from './types';

const MONTHS_PER_STEP: Record<Exclude<Frequency, 'weekly' | 'one-time'>, number> = {
  monthly: 1,
  quarterly: 3,
  'semi-annually': 6,
  yearly: 12,
};

/** Monthly-equivalent amount in cents. One-time entries have none and return 0. */
export function monthlyEquivalent(entry: Pick<Entry, 'amountCents' | 'frequency'>): number {
  const a = entry.amountCents;
  switch (entry.frequency) {
    case 'weekly':
      return Math.round((a * 52) / 12);
    case 'one-time':
      return 0;
    default:
      return Math.round(a / MONTHS_PER_STEP[entry.frequency]);
  }
}

/** Yearly total in cents. One-time entries return 0. */
export function yearlyEquivalent(entry: Pick<Entry, 'amountCents' | 'frequency'>): number {
  const a = entry.amountCents;
  switch (entry.frequency) {
    case 'weekly':
      return a * 52;
    case 'one-time':
      return 0;
    default:
      return a * (12 / MONTHS_PER_STEP[entry.frequency]);
  }
}

/**
 * Moves `date` by `steps` periods of `frequency`. Month-based frequencies land on
 * `anchorDay`, clamped to the length of the target month (31 → 28/29 → 31 …).
 */
export function addInterval(
  date: ISODate,
  frequency: Frequency,
  anchorDay: number,
  steps = 1,
): ISODate {
  if (frequency === 'one-time') return date;
  if (frequency === 'weekly') return addDays(date, 7 * steps);
  return addMonths(date, MONTHS_PER_STEP[frequency] * steps, anchorDay);
}

/** The k-th occurrence counted from the entry's next due date (k may be negative). */
function occurrence(entry: Entry, k: number): ISODate {
  return addInterval(entry.nextDueDate, entry.frequency, entry.anchorDay, k);
}

/** Smallest k such that occurrence(k) >= date. Only for recurring entries. */
function firstIndexOnOrAfter(entry: Entry, date: ISODate): number {
  // Jump close with arithmetic, starting one step early, then walk forward.
  let k =
    entry.frequency === 'weekly'
      ? Math.floor(daysBetween(entry.nextDueDate, date) / 7) - 1
      : Math.floor(
          monthsBetween(entry.nextDueDate, date) /
            MONTHS_PER_STEP[entry.frequency as keyof typeof MONTHS_PER_STEP],
        ) - 1;
  while (occurrence(entry, k) < date) k++;
  return k;
}

export function isEnded(entry: Entry, today: ISODate): boolean {
  return entry.endDate !== undefined && entry.endDate < today;
}

/**
 * If the next due date has passed, moves it to the first occurrence on or after today.
 * Never moves past the end date, and never moves one-time entries.
 * Returns the same object when nothing changes.
 */
export function rollForward(entry: Entry, today: ISODate): Entry {
  if (entry.frequency === 'one-time' || entry.nextDueDate >= today) return entry;

  let k = firstIndexOnOrAfter(entry, today);
  if (entry.endDate !== undefined) {
    while (k > 0 && occurrence(entry, k) > entry.endDate) k--;
  }
  const next = occurrence(entry, k);
  return next === entry.nextDueDate ? entry : { ...entry, nextDueDate: next };
}

/**
 * The dates an entry's rhythm lands on between `from` and `to`, inclusive, counted both ways
 * from its due date, within its start and end dates. Paused entries have none. This is the raw
 * rhythm: for what is actually charged, use `entryCharges`, which also knows about today.
 */
export function occurrencesInRange(entry: Entry, from: ISODate, to: ISODate): Charge[] {
  if (!entry.active) return [];
  const lower = maxDate(from, entry.startDate);
  const upper = entry.endDate !== undefined ? minDate(to, entry.endDate) : to;
  if (lower > upper) return [];

  if (entry.frequency === 'one-time') {
    const d = entry.nextDueDate;
    return d >= lower && d <= upper ? [{ entry, date: d }] : [];
  }

  const charges: Charge[] = [];
  for (let k = firstIndexOnOrAfter(entry, lower); ; k++) {
    const date = occurrence(entry, k);
    if (date > upper) break;
    charges.push({ entry, date });
  }
  return charges;
}

/**
 * What an entry actually charges between `from` and `to`: its rhythm, except dates from today up
 * to (not including) its next due date. The next due date is the next payment, so nothing lands
 * before it; e.g. a bill added on 11.11. with its next due date set to 20.12. has no 20.11.
 * charge. Dates before today stay: they are the history, so a bill added mid-month still counts
 * in this month.
 */
export function entryCharges(entry: Entry, from: ISODate, to: ISODate, today: ISODate): Charge[] {
  const charges = occurrencesInRange(entry, from, to);
  if (entry.frequency === 'one-time') return charges;
  return charges.filter(({ date }) => date < today || date >= entry.nextDueDate);
}

function chargesInRange(entries: Entry[], from: ISODate, to: ISODate, today: ISODate): Charge[] {
  return entries
    .flatMap((e) => entryCharges(e, from, to, today))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export interface Totals {
  incomeCents: number;
  expenseCents: number;
  netCents: number;
}

function totalsOf(items: { type: Entry['type']; cents: number }[]): Totals {
  let incomeCents = 0;
  let expenseCents = 0;
  for (const { type, cents } of items) {
    if (type === 'income') incomeCents += cents;
    else expenseCents += cents;
  }
  return { incomeCents, expenseCents, netCents: incomeCents - expenseCents };
}

export interface MonthSummary extends Totals {
  charges: Charge[];
}

/** What actually lands in the given calendar month (month is 1–12), as seen on `today`. */
export function monthSummary(entries: Entry[], year: number, month: number, today: ISODate): MonthSummary {
  const charges = chargesInRange(entries, firstOfMonth(year, month), lastOfMonth(year, month), today);
  return {
    charges,
    ...totalsOf(charges.map((c) => ({ type: c.entry.type, cents: c.entry.amountCents }))),
  };
}

/**
 * Recurring entries that count towards the "average month": active, already started,
 * not ended, not one-time.
 */
export function isRecurringNow(entry: Entry, today: ISODate): boolean {
  return entry.active && entry.startDate <= today && !isEnded(entry, today) && entry.frequency !== 'one-time';
}

/** Income, expenses and difference with every recurring entry normalised to a month. */
export function averageMonth(entries: Entry[], today: ISODate): Totals {
  return totalsOf(
    entries
      .filter((e) => isRecurringNow(e, today))
      .map((e) => ({ type: e.type, cents: monthlyEquivalent(e) })),
  );
}

/** Charges from today up to and including `days` days ahead, in date order. */
export function upcoming(entries: Entry[], today: ISODate, days = 30): Charge[] {
  return chargesInRange(entries, today, addDays(today, days), today);
}

export interface CategoryTotal {
  categoryId: string;
  monthlyCents: number;
}

/** Monthly-equivalent expenses per category, largest first. */
export function byCategory(entries: Entry[], today: ISODate): CategoryTotal[] {
  const totals = new Map<string, number>();
  for (const e of entries) {
    if (e.type !== 'expense' || !isRecurringNow(e, today)) continue;
    totals.set(e.categoryId, (totals.get(e.categoryId) ?? 0) + monthlyEquivalent(e));
  }
  return [...totals]
    .map(([categoryId, monthlyCents]) => ({ categoryId, monthlyCents }))
    .filter((t) => t.monthlyCents > 0)
    .sort((a, b) => b.monthlyCents - a.monthlyCents);
}

export interface MonthProgress extends MonthSummary {
  year: number;
  month: number;
  /** Expenses dated up to and including today. */
  spentSoFarCents: number;
  /** Expenses dated after today, still this month. */
  stillDueCents: number;
  receivedSoFarCents: number;
  stillExpectedCents: number;
}

/**
 * A month (the current one by default), split into what has happened so far (today included)
 * and what is still to come. Past months are all "so far"; future months are all "still to come".
 */
export function monthProgress(
  entries: Entry[],
  today: ISODate,
  year = Number(today.slice(0, 4)),
  month = Number(today.slice(5, 7)),
): MonthProgress {
  const summary = monthSummary(entries, year, month, today);
  let spentSoFarCents = 0;
  let receivedSoFarCents = 0;
  for (const { entry, date } of summary.charges) {
    if (date > today) continue;
    if (entry.type === 'income') receivedSoFarCents += entry.amountCents;
    else spentSoFarCents += entry.amountCents;
  }
  return {
    ...summary,
    year,
    month,
    spentSoFarCents,
    stillDueCents: summary.expenseCents - spentSoFarCents,
    receivedSoFarCents,
    stillExpectedCents: summary.incomeCents - receivedSoFarCents,
  };
}

/** Expense charges totalled per category, largest first. Income is ignored. */
export function expensesByCategory(charges: Charge[]): { categoryId: string; cents: number }[] {
  const totals = new Map<string, number>();
  for (const { entry } of charges) {
    if (entry.type !== 'expense') continue;
    totals.set(entry.categoryId, (totals.get(entry.categoryId) ?? 0) + entry.amountCents);
  }
  return [...totals]
    .map(([categoryId, cents]) => ({ categoryId, cents }))
    .sort((a, b) => b.cents - a.cents);
}

/**
 * The date of the next payment that counts: on or after `today` and the start date. Null when
 * the entry ends before it: a subscription cancelled after its last charge keeps its rhythm but
 * has no next payment. The stored due date alone isn't enough: roll-forward never moves past
 * the end date (so it can be a payment already made), and older entries may have a due date
 * before their start. A one-time entry just gets its own date.
 */
export function nextPayment(entry: Entry, today: ISODate): ISODate | null {
  if (entry.frequency === 'one-time') return entry.nextDueDate;
  // Exactly the calendar's rule (entryCharges): the first occurrence on or after today and the
  // start date, never before a due date that is still ahead, and none after the end date.
  let from = maxDate(today, entry.startDate);
  if (entry.nextDueDate >= today) from = maxDate(from, entry.nextDueDate);
  const next = occurrence(entry, firstIndexOnOrAfter(entry, from));
  return entry.endDate !== undefined && next > entry.endDate ? null : next;
}
