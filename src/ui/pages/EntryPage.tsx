import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useData } from '../../data/dataContext';
import { newId } from '../../data/ids';
import { isValidISO, todayISO } from '../../domain/dates';
import {
  NO_EDITS,
  editForm,
  emptyForm,
  formValues,
  fromEntry,
  toEntry,
  validateForm,
  type EntryFormValues,
  type FormEdits,
  type FormErrors,
} from '../../domain/entryForm';
import { formatCents, formatDate, parseAmount } from '../../domain/format';
import { resolvePrice, type PriceForm } from '../../domain/prices';
import { monthlyEquivalent, pausedDay, recordPause, yearlyEquivalent } from '../../domain/schedule';
import { FREQUENCIES, FREQUENCY_LABELS, type Entry, type ISODate } from '../../domain/types';
import { Field, inputClass, Segmented } from '../components/form';
import { PageHeader } from '../components/PageHeader';
import { EarlierPrices, PriceChangeFields } from '../components/PriceFields';
import { Problem } from '../components/Problem';
import { couldnt } from '../couldnt';
import { useUndo } from '../undoContext';

export function EntryPage() {
  const { id } = useParams();
  const { entries } = useData();
  const original = id ? entries.find((e) => e.id === id) : undefined;
  // While this entry is being deleted from here, its disappearing is expected: show nothing
  // for the moment before leaving, rather than flashing "Entry not found".
  const [deletingId, setDeletingId] = useState<string | null>(null);

  if (id && !original) {
    if (deletingId === id) return null;
    return (
      <>
        <PageHeader title="Entry not found" />
        <p className="text-muted">
          This entry may have been deleted.{' '}
          <Link to="/list" className="text-accent underline">
            Go to entries
          </Link>
        </p>
      </>
    );
  }
  // Keyed so switching between entries resets the form state.
  return (
    <EntryForm key={id ?? 'new'} original={original} onDeleting={(busy) => setDeletingId(busy ? (id ?? null) : null)} />
  );
}

/** What the Paused box means for this entry as it is now ticked. */
function pauseHint(original: Entry, active: boolean, oneTime: boolean): string {
  const since = pausedDay(original);
  if (original.active) return 'Nothing more is charged until you turn it back on. Past payments stay.';
  if (since === null) return 'Nothing is charged until you turn it back on.';
  if (active && oneTime) return 'Back on. It counts on its due date.';
  return active
    ? `Back on from today. Nothing is charged for the time since ${formatDate(since)}.`
    : `Paused on ${formatDate(since)}. Nothing is charged after that until you turn it back on.`;
}

function EntryForm({ original, onDeleting }: { original?: Entry; onDeleting: (busy: boolean) => void }) {
  const { today, categories, saveEntry, deleteEntry, restore, isLatestWrite } = useData();
  const showUndo = useUndo();
  const navigate = useNavigate();
  const location = useLocation();
  // `original` follows every stored change, and so do the fields that weren't edited here.
  // A new entry has nothing stored to follow: its defaults stay those of the day it was started.
  const [blank] = useState(() => emptyForm(today));
  const base = original ? fromEntry(original) : blank;
  const [edits, setEdits] = useState<FormEdits>(NO_EDITS);
  const values = formValues(base, edits);
  const [errors, setErrors] = useState<FormErrors>({});
  const [price, setPrice] = useState<PriceForm>({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /** Why the last save or delete didn't go through. */
  const [failure, setFailure] = useState<string | null>(null);

  const set = <K extends keyof EntryFormValues>(key: K, value: EntryFormValues[K]) => {
    const next = editForm(base, edits, key, value);
    setEdits(next);
    // After the first save attempt, re-check as the user fixes things.
    if (submitted) setErrors(validateForm(formValues(base, next)));
  };

  const goBack = () => (location.key !== 'default' ? navigate(-1) : navigate('/list'));

  const oneTime = values.frequency === 'one-time';
  const cents = parseAmount(values.amount);

  /** The entry this form would save, with its pause and prices worked out. New entries have neither. */
  const build = (v: EntryFormValues, day: ISODate, prices: PriceForm) => {
    const draft = toEntry(v, original, new Date().toISOString(), () => newId());
    return original
      ? resolvePrice(recordPause(draft, original, day), original, prices, day)
      : { entry: draft, choice: null };
  };
  // What to ask about a changed amount, shown while typing: fields that aren't filled in
  // properly yet count as unchanged.
  const choice = original
    ? build(
        {
          ...values,
          amount: cents ? values.amount : base.amount,
          nextDueDate: isValidISO(values.nextDueDate) ? values.nextDueDate : base.nextDueDate,
          startDate: isValidISO(values.startDate) ? values.startDate : base.startDate,
          endDate: values.endDate === '' || isValidISO(values.endDate) ? values.endDate : base.endDate,
        },
        today,
        price,
      ).choice
    : null;
  const priceDateMissing = choice?.mode === 'from' && !isValidISO(choice.from);

  const history = original?.earlierPrices ?? [];
  const sameRhythm = values.frequency === original?.frequency;
  const shownPrices = sameRhythm ? history.filter((p) => !price.removed?.includes(p.until)) : [];

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    const found = validateForm(values);
    setErrors(found);
    if (Object.keys(found).length > 0 || priceDateMissing) return;
    setFailure(null);
    setSaving(true);
    try {
      // Just after midnight `today` can still be yesterday for a moment, so a pause takes the day it
      // is now. The price is saved the way the form showed it, even where that came from a default.
      const shown = choice ? { ...price, mode: choice.mode, since: choice.since, from: choice.from } : price;
      await saveEntry(build(values, todayISO(), shown).entry);
    } catch {
      // Stay here with everything typed, so nothing looks saved that isn't.
      setFailure(couldnt(`save "${values.name.trim()}"`));
      return;
    } finally {
      setSaving(false);
    }
    goBack();
  };

  const onDelete = async () => {
    if (!original) return;
    setFailure(null);
    setDeleting(true);
    onDeleting(true);
    let change;
    try {
      change = await deleteEntry(original.id);
    } catch {
      // Stay here so nothing looks deleted that isn't.
      onDeleting(false);
      setDeleting(false);
      setFailure(couldnt(`delete "${original.name}"`));
      return;
    }
    goBack();
    // Undo restores what was really deleted: the stored version, which another tab may have
    // changed since this page loaded. Nothing deleted (already gone): no Undo.
    const [deleted] = change.deleted;
    if (!deleted) return;
    showUndo(`Deleted "${deleted.name}"`, () => restore({ entries: change.deleted }, change), () => isLatestWrite(change));
  };

  const preview =
    cents && !oneTime && values.frequency !== 'monthly'
      ? monthlyEquivalent(cents, values.frequency)
      : null;
  const yearly =
    cents && !oneTime ? yearlyEquivalent(cents, values.frequency) : null;

  const invalid = (key: keyof EntryFormValues) => ({
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `${key}-error` : undefined,
  });

  return (
    <form onSubmit={onSubmit} noValidate className="mx-auto max-w-xl">
      <PageHeader title={original ? 'Edit entry' : 'New entry'}>
        <button type="button" onClick={goBack} className="-mr-2 px-2 py-2 text-muted hover:text-ink">
          Cancel
        </button>
      </PageHeader>

      <div className="flex flex-col gap-5">
        <Segmented
          label="Type"
          value={values.type}
          onChange={(v) => set('type', v)}
          options={[
            { value: 'expense', label: 'Expense' },
            { value: 'income', label: 'Income' },
          ]}
        />

        <Field label="Amount" htmlFor="amount" error={errors.amount}>
          <div className="relative">
            <input
              id="amount"
              inputMode="decimal"
              autoComplete="off"
              autoFocus={!original}
              placeholder="0,00"
              value={values.amount}
              onChange={(e) => set('amount', e.target.value)}
              className={`${inputClass} num pr-10 text-3xl font-semibold tracking-tight ${
                values.type === 'income' ? 'text-income' : 'text-expense'
              }`}
              {...invalid('amount')}
            />
            <span className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-2xl text-muted">€</span>
          </div>
          {yearly !== null && !errors.amount && (
            <p className="num text-sm text-muted">
              {preview !== null && <>{formatCents(preview)} a month, </>}
              {formatCents(yearly)} a year
            </p>
          )}
        </Field>

        {choice && (
          <PriceChangeFields
            choice={choice}
            onChange={(patch) => setPrice({ ...price, ...patch })}
            error={submitted && priceDateMissing ? 'Pick a date.' : undefined}
          />
        )}
        {shownPrices.length > 0 && (
          <EarlierPrices
            prices={shownPrices}
            onRemove={(until) => setPrice({ ...price, removed: [...(price.removed ?? []), until] })}
          />
        )}

        <Field label="Name" htmlFor="name" error={errors.name}>
          <input
            id="name"
            autoComplete="off"
            autoCapitalize="sentences"
            placeholder={values.type === 'income' ? 'Salary' : 'Rent, Netflix, car insurance…'}
            value={values.name}
            onChange={(e) => set('name', e.target.value)}
            className={inputClass}
            {...invalid('name')}
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="How often" htmlFor="frequency">
            <select
              id="frequency"
              value={values.frequency}
              onChange={(e) => set('frequency', e.target.value as EntryFormValues['frequency'])}
              className={inputClass}
            >
              {FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {FREQUENCY_LABELS[f]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Category" htmlFor="category">
            <select
              id="category"
              value={values.categoryId}
              onChange={(e) => set('categoryId', e.target.value)}
              className={inputClass}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {!sameRhythm && history.length > 0 && (
          <p className="-mt-2 text-sm text-muted">
            This also changes past payments, so earlier prices are removed. To keep the past as it was, end this
            entry and add a new one instead.
          </p>
        )}

        <Field
          label={oneTime ? 'Date' : 'Next due date'}
          htmlFor="nextDueDate"
          error={errors.nextDueDate}
          hint={oneTime ? undefined : 'Later dates follow from this one automatically.'}
        >
          <input
            id="nextDueDate"
            type="date"
            value={values.nextDueDate}
            onChange={(e) => set('nextDueDate', e.target.value)}
            className={inputClass}
            {...invalid('nextDueDate')}
          />
        </Field>

        {!oneTime && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Started" htmlFor="startDate" error={errors.startDate}>
              <input
                id="startDate"
                type="date"
                value={values.startDate}
                onChange={(e) => set('startDate', e.target.value)}
                className={inputClass}
                {...invalid('startDate')}
              />
            </Field>
            <Field label="Ends (optional)" htmlFor="endDate" error={errors.endDate}>
              <input
                id="endDate"
                type="date"
                value={values.endDate}
                onChange={(e) => set('endDate', e.target.value)}
                className={inputClass}
                {...invalid('endDate')}
              />
            </Field>
          </div>
        )}

        <Field label="Notes" htmlFor="notes">
          <textarea
            id="notes"
            rows={2}
            value={values.notes}
            onChange={(e) => set('notes', e.target.value)}
            className={inputClass}
          />
        </Field>

        {original && (
          <label className="flex items-center justify-between gap-4 rounded-xl border border-line bg-surface px-4 py-3">
            <span>
              <span className="block font-medium">Paused</span>
              <span className="block text-sm text-muted">{pauseHint(original, values.active, oneTime)}</span>
            </span>
            <input
              type="checkbox"
              checked={!values.active}
              onChange={(e) => set('active', !e.target.checked)}
              className="size-6 shrink-0 accent-accent"
            />
          </label>
        )}
      </div>

      <div
        className="sticky z-10 -mx-4 mt-8 flex flex-wrap gap-3 bg-bg/95 px-4 py-3 backdrop-blur md:static md:mx-0 md:bg-transparent md:px-0"
        style={{ bottom: 'calc(env(safe-area-inset-bottom) + 64px)' }}
      >
        {/* In the bar with the buttons, which is always on screen on a phone. On a wider screen it
            may not be, e.g. after saving with Enter, so the message scrolls into view. */}
        {failure && <Problem className="w-full">{failure}</Problem>}
        {original && (
          <button
            type="button"
            onClick={() => void onDelete()}
            disabled={deleting}
            className="rounded-xl border border-line px-5 py-3 font-medium text-expense disabled:opacity-60"
          >
            Delete
          </button>
        )}
        <button
          type="submit"
          disabled={saving}
          className="flex-1 rounded-xl bg-accent px-5 py-3 font-medium text-accent-ink disabled:opacity-60"
        >
          {original ? 'Save changes' : 'Add entry'}
        </button>
      </div>
    </form>
  );
}
