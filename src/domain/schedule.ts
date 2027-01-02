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
  todayISO,
} from './dates';
import type { Charge, Entry, Frequency, ISODate } from './types';

const MONTHS_PER_STEP: Record<Exclude<Frequency, 'weekly' | 'one-time'>, number> = {
  monthly: 1,
  quarterly: 3,
  'semi-annually': 6,
  yearly: 12,
};

/**
 * What a payment on `date` costs: the earlier price that applied then, or else the latest one.
 * A one-time entry has just one payment, so just one price.
 */
export function amountOn(entry: Entry, date: ISODate): number {
  if (entry.frequency === 'one-time') return entry.amountCents;
  return entry.earlierPrices?.find((p) => date < p.until)?.amountCents ?? entry.amountCents;
}

/**
 * The price now, for lists and averages: what the next payment costs, so a rise planned for later
 * waits its turn. With no payment left, the price that applies today.
 */
export function currentAmount(entry: Entry, today: ISODate): number {
  return amountOn(entry, nextPayment(entry, today) ?? today);
}

/** Monthly-equivalent amount in cents. One-time entries have none and return 0. */
export function monthlyEquivalent(amountCents: number, frequency: Frequency): number {
  switch (frequency) {
    case 'weekly':
      return Math.round((amountCents * 52) / 12);
    case 'one-time':
      return 0;
    default:
      return Math.round(amountCents / MONTHS_PER_STEP[frequency]);
  }
}

/** Yearly total in cents. One-time entries return 0. */
export function yearlyEquivalent(amountCents: number, frequency: Frequency): number {
  switch (frequency) {
    case 'weekly':
      return amountCents * 52;
    case 'one-time':
      return 0;
    default:
      return amountCents * (12 / MONTHS_PER_STEP[frequency]);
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

/**
 * Stands for any date after 9999-12-31, the last one the app can hold. Dates are compared as
 * text, where '10000-01-01' would come *before* '9999-12-31' and searches would never end; this
 * sorts after every real date. It never leaves this file.
 */
const BEYOND: ISODate = '9999-99-99';

/** The k-th occurrence counted from the entry's next due date (k may be negative). */
function occurrence(entry: Entry, k: number): ISODate {
  const date = addInterval(entry.nextDueDate, entry.frequency, entry.anchorDay, k);
  return date.length > BEYOND.length ? BEYOND : date;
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
 * from its due date, within its start and end dates, and up to the day it was paused. This is the
 * raw rhythm: for what is actually charged, use `entryCharges`, which also leaves out skipped ranges.
 */
export function occurrencesInRange(entry: Entry, from: ISODate, to: ISODate): Charge[] {
  const lower = maxDate(from, entry.startDate);
  let upper = entry.endDate !== undefined ? minDate(to, entry.endDate) : to;
  if (!entry.active) {
    const paused = pausedDay(entry);
    if (paused === null) return [];
    upper = minDate(upper, paused);
  }
  if (lower > upper) return [];

  if (entry.frequency === 'one-time') {
    const d = entry.nextDueDate;
    return d >= lower && d <= upper ? [{ entry, date: d, amountCents: amountOn(entry, d) }] : [];
  }

  const charges: Charge[] = [];
  for (let k = firstIndexOnOrAfter(entry, lower); ; k++) {
    const date = occurrence(entry, k);
    if (date > upper) break;
    charges.push({ entry, date, amountCents: amountOn(entry, date) });
  }
  return charges;
}

/**
 * The day a paused entry was paused. Older versions didn't store it, so for entries they paused it
 * is the day of the last save, which is when the pause was set unless something else was edited
 * after it. That day depends on the time zone, so it is worked out once and stored, when the app
 * opens (`Repository.catchUp`) or a backup is read. Null when the entry isn't paused, or when that
 * day can't be read either.
 */
export function pausedDay(entry: Entry): ISODate | null {
  if (entry.active) return null;
  if (entry.pausedOn !== undefined) return entry.pausedOn;
  const saved = new Date(entry.updatedAt);
  return Number.isNaN(saved.getTime()) ? null : todayISO(saved);
}

/**
 * An entry as it should be on `today`: its due date moved forward if it has passed, and the pause
 * day filled in if an older version left it out. Returns the same object when nothing changes.
 */
export function caughtUp(entry: Entry, today: ISODate): Entry {
  const rolled = rollForward(entry, today);
  return entry.active || entry.pausedOn !== undefined ? rolled : { ...rolled, pausedOn: pausedDay(entry) };
}

/**
 * Call when `stored` is saved as `draft` on `today`. Pausing keeps the payments so far, today's
 * included since the app already counts it as paid. Turning it back on records the days in between
 * as skipped, so they stay empty on every later day too. (A one-time entry has no rhythm to skip:
 * turned back on, it counts on its own date.)
 */
export function recordPause(draft: Entry, stored: Entry, today: ISODate): Entry {
  const { pausedOn: _, ...entry } = draft;
  const since = pausedDay(stored);
  // An unknown day is stored as such: this save's own date must not be taken for it later.
  if (!entry.active) return { ...entry, pausedOn: stored.active ? today : since };
  if (stored.active) return entry;
  const from = since === null ? entry.startDate : addDays(since, 1);
  return from < today ? { ...entry, skipped: [...(entry.skipped ?? []), { from, to: today }] } : entry;
}

/** Whether `date` falls in one of the entry's recorded skipped ranges. */
function isSkipped(entry: Entry, date: ISODate): boolean {
  return entry.skipped?.some((r) => date >= r.from && date < r.to) ?? false;
}

/** What an entry actually charges between `from` and `to`: its rhythm minus its skipped ranges. */
export function entryCharges(entry: Entry, from: ISODate, to: ISODate): Charge[] {
  const charges = occurrencesInRange(entry, from, to);
  if (entry.frequency === 'one-time') return charges;
  return charges.filter(({ date }) => !isSkipped(entry, date));
}

/**
 * Call when an entry is saved on `today`. The due date is the next payment, so rhythm dates from
 * today up to it are not charged; e.g. a bill on the 20th saved on 11.11. with its due date set to
 * 20.12. has no 20.11. charge. That gap is recorded, so it stays out on every later day as well
 * (rather than turning into a "paid" charge once its date has passed). Gaps recorded by earlier
 * saves keep only their part before today: that history is settled, the rest is decided again.
 */
export function recordSkipped(entry: Entry, today: ISODate): Entry {
  const { skipped: earlier = [], ...rest } = entry;
  if (entry.frequency === 'one-time') return rest;
  const kept = earlier.map((r) => ({ from: r.from, to: minDate(r.to, today) })).filter((r) => r.from < r.to);
  const leftOut =
    entry.nextDueDate > today &&
    occurrencesInRange({ ...rest, active: true }, today, addDays(entry.nextDueDate, -1)).length > 0;
  const skipped = leftOut ? [...kept, { from: today, to: entry.nextDueDate }] : kept;
  return skipped.length > 0 ? { ...rest, skipped } : rest;
}

function chargesInRange(entries: Entry[], from: ISODate, to: ISODate): Charge[] {
  return entries
    .flatMap((e) => entryCharges(e, from, to))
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

/** What actually lands in the given calendar month (month is 1–12). */
export function monthSummary(entries: Entry[], year: number, month: number): MonthSummary {
  const charges = chargesInRange(entries, firstOfMonth(year, month), lastOfMonth(year, month));
  return {
    charges,
    ...totalsOf(charges.map((c) => ({ type: c.entry.type, cents: c.amountCents }))),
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
      .map((e) => ({ type: e.type, cents: monthlyEquivalent(currentAmount(e, today), e.frequency) })),
  );
}

/** Charges from today up to and including `days` days ahead, in date order. */
export function upcoming(entries: Entry[], today: ISODate, days = 30): Charge[] {
  return chargesInRange(entries, today, addDays(today, days));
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
    const monthly = monthlyEquivalent(currentAmount(e, today), e.frequency);
    totals.set(e.categoryId, (totals.get(e.categoryId) ?? 0) + monthly);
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
  const summary = monthSummary(entries, year, month);
  let spentSoFarCents = 0;
  let receivedSoFarCents = 0;
  for (const { entry, date, amountCents } of summary.charges) {
    if (date > today) continue;
    if (entry.type === 'income') receivedSoFarCents += amountCents;
    else spentSoFarCents += amountCents;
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
  for (const { entry, amountCents } of charges) {
    if (entry.type !== 'expense') continue;
    totals.set(entry.categoryId, (totals.get(entry.categoryId) ?? 0) + amountCents);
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
  // start date that isn't in a skipped range, and none after the end date.
  let k = firstIndexOnOrAfter(entry, maxDate(today, entry.startDate));
  while (isSkipped(entry, occurrence(entry, k))) k++;
  const next = occurrence(entry, k);
  if (next === BEYOND) return null;
  return entry.endDate !== undefined && next > entry.endDate ? null : next;
}
