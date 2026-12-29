/** Changing what a recurring entry costs without rewriting the payments already made. */
import { addDays } from './dates';
import { amountOn, nextPayment, recordSkipped, rollForward } from './schedule';
import type { Entry, ISODate } from './types';

/**
 * How a new amount applies: `from` a date on, keeping the old price for payments before it, or
 * as a correction of the latest price (a typo), which has no history of its own.
 */
export type PriceChange = { kind: 'from'; date: ISODate } | { kind: 'correct' };

/** Sets the earlier prices, leaving out steps where the price doesn't change. */
function withHistory(entry: Entry, earlier: NonNullable<Entry['earlierPrices']>): Entry {
  const { earlierPrices: _, ...rest } = entry;
  const kept = earlier.filter((p, i) => p.amountCents !== (earlier[i + 1]?.amountCents ?? entry.amountCents));
  return kept.length > 0 ? { ...rest, earlierPrices: kept } : rest;
}

export function changePrice(entry: Entry, amountCents: number, change: PriceChange): Entry {
  const earlier = entry.earlierPrices ?? [];
  if (change.kind === 'correct') return withHistory({ ...entry, amountCents }, earlier);
  // The new price holds from its date on, so any change recorded for later is replaced.
  const before = earlier.filter((p) => p.until < change.date);
  const old = amountOn(entry, addDays(change.date, -1));
  return withHistory({ ...entry, amountCents }, [...before, { amountCents: old, until: change.date }]);
}

/** Removes earlier prices (named by their `until`); their payments get the price after them. */
export function withoutPrices(entry: Entry, untils: ISODate[]): Entry {
  return withHistory(entry, (entry.earlierPrices ?? []).filter((p) => !untils.includes(p.until)));
}

/** The price part of the edit form. What isn't set follows the defaults in `resolvePrice`. */
export interface PriceForm {
  mode?: PriceChange['kind'];
  from?: ISODate;
  /** Earlier prices taken off the list, by their `until`. */
  removed?: ISODate[];
}

/** What the form shows when the amount was changed. */
export interface PriceChoice {
  mode: PriceChange['kind'];
  from: ISODate;
  /** The price payments before `from` keep; null when they had more than one. */
  keeps: number | null;
  /** Whether any payment falls on or after `from`; if not, the new price changes nothing. */
  reaches: boolean;
  /** Whether price changes recorded for after `from` are replaced by the new price. */
  replaces: boolean;
  /** When the latest price began, i.e. what a correction covers; null for every payment. */
  since: ISODate | null;
}

/**
 * Works out an edited entry's prices. `draft` is the entry built from the form and `stored` the
 * current one; fields nobody edited are the same in both (see editForm).
 *
 * By default a new amount starts with the next payment, or today if none is left. Only an entry
 * with no payments so far defaults to a correction: rewriting payments already made must always
 * be the user's own choice, never a side effect of editing another field. A new frequency drops
 * the history: prices are per payment, and the rhythm of the past changes with it.
 */
export function resolvePrice(
  draft: Entry,
  stored: Entry,
  form: PriceForm,
  today: ISODate,
): { entry: Entry; choice: PriceChoice | null } {
  const typed = draft.amountCents;
  if (draft.frequency === 'one-time' || draft.frequency !== stored.frequency) {
    return { entry: withHistory(draft, []), choice: null };
  }

  const before = withoutPrices(
    { ...draft, amountCents: stored.amountCents, earlierPrices: stored.earlierPrices },
    form.removed ?? [],
  );
  if (typed === before.amountCents) return { entry: before, choice: null };

  // As it will be once saved, so the default is the payment the list will show as next.
  const saved = recordSkipped(rollForward(before, today), today);
  const next = nextPayment(saved, today);
  const first = nextPayment(saved, saved.startDate);
  const hasPast = first !== null && (next === null || first < next);
  const mode = form.mode ?? (hasPast || form.from !== undefined ? 'from' : 'correct');
  const from = form.from ?? next ?? today;
  const earlier = before.earlierPrices ?? [];
  const choice: PriceChoice = {
    mode,
    from,
    keeps: from === '' || earlier.some((p) => p.until < from) ? null : amountOn(before, addDays(from, -1)),
    reaches: from === '' || nextPayment(saved, from) !== null,
    replaces: from !== '' && earlier.some((p) => p.until > from),
    since: earlier.at(-1)?.until ?? null,
  };
  // Still picking a date, or no payment left to charge the new price: it would never apply, so
  // recording it would only show a price nobody pays in lists, averages and the CSV.
  if (mode === 'from' && (from === '' || !choice.reaches)) return { entry: before, choice };
  return { entry: changePrice(before, typed, mode === 'from' ? { kind: 'from', date: from } : { kind: 'correct' }), choice };
}
