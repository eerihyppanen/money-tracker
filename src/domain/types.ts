export type EntryType = 'expense' | 'income';

export type Frequency =
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'semi-annually'
  | 'yearly'
  | 'one-time';

export const FREQUENCIES: Frequency[] = [
  'weekly',
  'monthly',
  'quarterly',
  'semi-annually',
  'yearly',
  'one-time',
];

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  'semi-annually': 'Semi-annually',
  yearly: 'Yearly',
  'one-time': 'One-time',
};

/** A calendar date as 'YYYY-MM-DD'. Plain strings avoid timezone bugs and sort correctly. */
export type ISODate = string;

export interface Entry {
  id: string;
  name: string;
  /**
   * The latest price: always a positive integer number of cents; the sign comes from `type`.
   * For what a given payment costs use `amountOn`, or `currentAmount` for the price now.
   */
  amountCents: number;
  /**
   * What payments cost before the latest price, oldest first: each applies up to, not including,
   * its `until`. Absent when the price never changed.
   */
  earlierPrices?: EarlierPrice[];
  type: EntryType;
  frequency: Frequency;
  categoryId: string;
  nextDueDate: ISODate;
  /** The intended day of month (1–31). Month-based steps clamp to shorter months but return to this day. */
  anchorDay: number;
  startDate: ISODate;
  endDate?: ISODate;
  /** False while paused. */
  active: boolean;
  /**
   * The day it was paused, while it is: payments up to and including that day still count. Null when
   * that day is not known, so none do. Entries paused by older versions get it when the app
   * opens; read it with `pausedDay`. Turning the entry back on moves the paused time to `skipped`.
   */
  pausedOn?: ISODate | null;
  notes?: string;
  /**
   * Date ranges [from, to) in which the rhythm charges nothing. Recorded when the entry is saved
   * with a due date further ahead than its next regular payment (see recordSkipped), so those
   * payments stay out on every later day too; and for the time it was paused (see recordPause).
   * Absent when there are none.
   */
  skipped?: DateRange[];
  createdAt: string;
  updatedAt: string;
}

/** A price that applied to payments before `until`. */
export interface EarlierPrice {
  amountCents: number;
  until: ISODate;
}

/** From `from` up to, but not including, `to`. */
export interface DateRange {
  from: ISODate;
  to: ISODate;
}

export interface Category {
  id: string;
  name: string;
  isDefault: boolean;
}

export const OTHER_CATEGORY_ID = 'other';

export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'housing', name: 'Housing', isDefault: true },
  { id: 'subscriptions', name: 'Subscriptions', isDefault: true },
  { id: 'insurance', name: 'Insurance', isDefault: true },
  { id: 'transport', name: 'Transport', isDefault: true },
  { id: 'food', name: 'Food', isDefault: true },
  { id: OTHER_CATEGORY_ID, name: 'Other', isDefault: true },
];

/** One payment landing on a specific date. */
export interface Charge {
  entry: Entry;
  date: ISODate;
  /** What this payment costs, by the price that applies on its date. */
  amountCents: number;
}
