/** Converting between what the add/edit form holds (strings) and a stored Entry. */
import { firstOfMonth, isValidISO, minDate, parseISO } from './dates';
import { formatAmountInput, parseAmount } from './format';
import { OTHER_CATEGORY_ID, type Entry, type EntryType, type Frequency, type ISODate } from './types';

export interface EntryFormValues {
  type: EntryType;
  name: string;
  /** As typed, e.g. '12,50'. */
  amount: string;
  frequency: Frequency;
  categoryId: string;
  nextDueDate: ISODate;
  startDate: ISODate;
  /** '' means no end date. */
  endDate: ISODate | '';
  active: boolean;
  notes: string;
}

export type FormErrors = Partial<Record<keyof EntryFormValues, string>>;

/**
 * A blank form. The start date defaults to the first of this month so an existing bill
 * you add mid-month still counts in this month's totals.
 */
export function emptyForm(today: ISODate): EntryFormValues {
  const { y, m } = parseISO(today);
  return {
    type: 'expense',
    name: '',
    amount: '',
    frequency: 'monthly',
    categoryId: OTHER_CATEGORY_ID,
    nextDueDate: today,
    startDate: minDate(today, firstOfMonth(y, m)),
    endDate: '',
    active: true,
    notes: '',
  };
}

export function fromEntry(entry: Entry): EntryFormValues {
  return {
    type: entry.type,
    name: entry.name,
    amount: formatAmountInput(entry.amountCents),
    frequency: entry.frequency,
    categoryId: entry.categoryId,
    nextDueDate: entry.nextDueDate,
    startDate: entry.startDate,
    endDate: entry.endDate ?? '',
    active: entry.active,
    notes: entry.notes ?? '',
  };
}

/** What a person did on the form. Every other field keeps following the stored entry. */
export interface FormEdits {
  /** Fields given a new value. */
  changed: Partial<EntryFormValues>;
  /**
   * Fields only written differently ('950' for '950,00', a trailing space). The text shows as
   * typed, but isn't a change: it applies only while the stored value is still the one it was
   * written for (`of`), so it can't undo a change saved elsewhere.
   */
  rewritten: Partial<Record<keyof EntryFormValues, { text: string; of: unknown }>>;
}

export const NO_EDITS: FormEdits = { changed: {}, rewritten: {} };

/** The form as shown and saved: the edits on top of `base`, the values of the stored entry. */
export function formValues(base: EntryFormValues, edits: FormEdits): EntryFormValues {
  const rewritten = Object.entries(edits.rewritten)
    .filter(([key, r]) => r.of === base[key as keyof EntryFormValues])
    .map(([key, r]) => [key, r.text]);
  return { ...base, ...Object.fromEntries(rewritten), ...edits.changed };
}

/** Whether two values of a field save the same thing. */
function sameValue(key: keyof EntryFormValues, a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (key === 'amount') return parseAmount(a) !== null && parseAmount(a) === parseAmount(b);
  return (key === 'name' || key === 'notes') && a.trim() === b.trim();
}

/**
 * Records one edit. Only edits are kept, so when the entry changes underneath (another tab, a due
 * date rolling past midnight), the other fields show and save the new value, not an old copy.
 *
 * Amount and frequency count as one edit: an amount means nothing without how often it is paid,
 * so 100 a month must never be combined with a yearly frequency saved elsewhere, or the reverse.
 */
export function editForm<K extends keyof EntryFormValues>(
  base: EntryFormValues,
  edits: FormEdits,
  key: K,
  value: EntryFormValues[K],
): FormEdits {
  const seen: EntryFormValues = { ...formValues(base, edits), [key]: value };
  const unit: (keyof EntryFormValues)[] = key === 'amount' || key === 'frequency' ? ['amount', 'frequency'] : [key];
  const same = unit.every((k) => sameValue(k, seen[k], base[k]));

  const changed: Partial<EntryFormValues> = { ...edits.changed };
  const rewritten = { ...edits.rewritten };
  for (const k of unit) {
    delete changed[k];
    delete rewritten[k];
    if (!same) Object.assign(changed, { [k]: seen[k] });
    else if (seen[k] !== base[k]) rewritten[k] = { text: String(seen[k]), of: base[k] };
  }
  return { changed, rewritten };
}

export function validateForm(v: EntryFormValues): FormErrors {
  const errors: FormErrors = {};
  if (v.name.trim() === '') errors.name = 'Enter a name.';
  const cents = parseAmount(v.amount);
  if (cents === null || cents === 0) errors.amount = 'Enter an amount, like 12,50.';
  if (!isValidISO(v.nextDueDate)) errors.nextDueDate = 'Pick a date.';
  if (v.frequency !== 'one-time') {
    if (!isValidISO(v.startDate)) errors.startDate = 'Pick a start date.';
    if (v.endDate !== '' && isValidISO(v.startDate) && v.endDate < v.startDate) {
      errors.endDate = 'The end date must be on or after the start date.';
    }
    // A due date outside the start–end range is allowed on purpose: older versions and backups
    // allow it, and moving it could shift the day of the month. The list shows the first
    // payment that actually counts (see nextPayment).
  }
  return errors;
}

/** Builds the entry to save. Call only with a form that passed `validateForm`. */
export function toEntry(
  v: EntryFormValues,
  original: Entry | undefined,
  nowTimestamp: string,
  newId: () => string,
): Entry {
  const oneTime = v.frequency === 'one-time';
  // Keep the stored anchor day (e.g. 31) unless the user picked a different due date. A weekly
  // entry's stored day means nothing for a month-based rhythm (it's just the day it started), so
  // a weekly bill takes its day from the due date shown.
  const anchorDay =
    original && original.nextDueDate === v.nextDueDate && original.frequency !== 'weekly'
      ? original.anchorDay
      : parseISO(v.nextDueDate).d;
  const notes = v.notes.trim();
  // Not on the form, but part of the entry: payments earlier saves left out stay left out.
  // (Saving then updates them; see recordSkipped.)
  const kept = original?.skipped ? { skipped: original.skipped } : {};
  // Earlier prices are per payment, so they only make sense while the rhythm stays the same.
  // How a new amount affects them is decided in resolvePrice.
  const prices =
    original?.earlierPrices && original.frequency === v.frequency ? { earlierPrices: original.earlierPrices } : {};

  return {
    ...kept,
    ...prices,
    id: original?.id ?? newId(),
    name: v.name.trim(),
    amountCents: parseAmount(v.amount) ?? 0,
    type: v.type,
    frequency: v.frequency,
    categoryId: v.categoryId,
    nextDueDate: v.nextDueDate,
    anchorDay,
    startDate: oneTime ? v.nextDueDate : v.startDate,
    endDate: oneTime || v.endDate === '' ? undefined : v.endDate,
    active: v.active,
    notes: notes === '' ? undefined : notes,
    createdAt: original?.createdAt ?? nowTimestamp,
    updatedAt: nowTimestamp,
  };
}
