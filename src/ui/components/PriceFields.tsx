import { addDays } from '../../domain/dates';
import { formatCents, formatDate } from '../../domain/format';
import type { PriceChoice, PriceForm } from '../../domain/prices';
import type { EarlierPrice } from '../../domain/types';
import { Field, inputClass, Segmented } from './form';

/** What picking this date does, to the payments before it and to later price changes. */
function priceHint(choice: PriceChoice): string {
  if (!choice.reaches) return 'No payments are left from this date on, so nothing changes.';
  const before =
    choice.keeps === null
      ? 'Payments before this keep their earlier prices.'
      : `Payments before this stay at ${formatCents(choice.keeps)}.`;
  return choice.replaces ? `${before} Later price changes are replaced.` : before;
}

/** Under a changed amount: whether it's a new price from a date on, or a correction. */
export function PriceChangeFields({
  choice,
  onChange,
  error,
}: {
  choice: PriceChoice;
  onChange: (patch: PriceForm) => void;
  error?: string;
}) {
  const since = choice.since && formatDate(choice.since);
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-line px-4 py-4">
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">Which payments get the new amount?</p>
        <Segmented
          label="Which payments get the new amount?"
          size="sm"
          value={choice.mode}
          onChange={(mode) => onChange({ mode, since: choice.since })}
          options={[
            { value: 'from', label: 'From a date' },
            { value: 'correct', label: since ? `Since ${since}` : 'All payments' },
          ]}
        />
      </div>
      {choice.mode === 'from' ? (
        <Field
          label="New amount from"
          htmlFor="priceFrom"
          error={error}
          hint={priceHint(choice)}
        >
          <input
            id="priceFrom"
            type="date"
            value={choice.from}
            onChange={(e) => onChange({ from: e.target.value })}
            className={inputClass}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'priceFrom-error' : undefined}
          />
        </Field>
      ) : (
        <p className="text-sm text-muted">
          {since
            ? `Corrects the price that began ${since}. Earlier prices stay as they are.`
            : 'Changes every payment, past ones too.'}
        </p>
      )}
    </div>
  );
}

/** What the entry cost before, newest first, each removable in case it was a mistake. */
export function EarlierPrices({ prices, onRemove }: { prices: EarlierPrice[]; onRemove: (until: string) => void }) {
  return (
    <div>
      <p id="earlier-prices" className="text-sm font-medium">
        Earlier prices
      </p>
      <ul aria-labelledby="earlier-prices" className="mt-1 divide-y divide-line border-y border-line">
        {[...prices].reverse().map((p) => {
          const text = `${formatCents(p.amountCents)} until ${formatDate(addDays(p.until, -1))}`;
          return (
            <li key={p.until} className="flex items-center justify-between gap-3">
              <span className="num">{text}</span>
              <button
                type="button"
                onClick={() => onRemove(p.until)}
                aria-label={`Remove ${text}`}
                className="-mr-2 px-2 py-2.5 text-sm text-expense"
              >
                Remove
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
