import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useData } from '../../data/dataContext';
import { formatCents, formatDate } from '../../domain/format';
import { DEFAULT_LIST_FILTER, describeFilter, filterAndSort, parseListFilter, type ListFilter } from '../../domain/listing';
import { currentAmount, isEnded, monthlyEquivalent, nextPayment, yearlyEquivalent } from '../../domain/schedule';
import { FREQUENCIES, FREQUENCY_LABELS, type Entry } from '../../domain/types';
import { Segmented } from '../components/form';
import { PageHeader } from '../components/PageHeader';

const selectClass =
  'min-w-0 rounded-lg border border-line bg-surface py-2 pr-8 pl-3 text-base text-ink md:py-1.5 md:text-sm focus:border-accent focus:outline-none';

/** Filters live in the URL so they survive opening an entry and coming back. */
function useListFilter(categoryIds: string[]): [ListFilter, (patch: Partial<ListFilter>) => void] {
  const [params, setParams] = useSearchParams();
  const readFilter = (p: URLSearchParams) =>
    parseListFilter(
      { type: p.get('type'), category: p.get('category'), frequency: p.get('frequency'), sort: p.get('sort') },
      categoryIds,
    );
  // Track the newest params ourselves: React Router's setter reads the params from the
  // render it came from, so two quick changes would otherwise overwrite each other.
  const latest = useRef(params);
  latest.current = params;

  const update = (patch: Partial<ListFilter>) => {
    const next = { ...readFilter(latest.current), ...patch };
    const p = new URLSearchParams();
    if (next.type !== 'all') p.set('type', next.type);
    if (next.categoryId !== 'all') p.set('category', next.categoryId);
    if (next.frequency !== 'all') p.set('frequency', next.frequency);
    if (next.sort !== DEFAULT_LIST_FILTER.sort) p.set('sort', next.sort);
    latest.current = p;
    setParams(p, { replace: true });
  };
  return [readFilter(params), update];
}

export function ListPage() {
  const { entries, categories, categoryName, today } = useData();
  const [filter, update] = useListFilter(categories.map((c) => c.id));
  const shown = filterAndSort(entries, filter, today);
  const filtering = filter.type !== 'all' || filter.categoryId !== 'all' || filter.frequency !== 'all';
  // On phones the controls are folded away so the list starts at the top; wide screens always
  // show them. While folded, a line says what is on, so nothing is hidden without a reason.
  const [open, setOpen] = useState(false);
  const active = describeFilter(filter, categoryName);

  return (
    <>
      <PageHeader title="Entries">
        <div className="flex items-center gap-3">
          <span className="num text-sm text-muted">
            {shown.length === entries.length ? entries.length : `${shown.length} of ${entries.length}`}
          </span>
          {entries.length > 0 && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls="entry-filters"
              onClick={() => setOpen(!open)}
              className={`rounded-full border px-4 py-2 font-medium md:hidden ${
                open ? 'border-ink bg-ink text-bg' : 'border-line bg-surface'
              }`}
            >
              Filter
            </button>
          )}
        </div>
      </PageHeader>

      {entries.length === 0 ? (
        <EmptyState />
      ) : (
        <>
          {active && !open && (
            <div className="-mt-3 mb-2 flex items-center justify-between gap-3 text-sm md:hidden">
              <span className="min-w-0 text-muted">{active}</span>
              <button
                type="button"
                onClick={() => update(DEFAULT_LIST_FILTER)}
                className="-mr-2 shrink-0 px-2 py-2.5 font-medium text-accent"
              >
                Clear
              </button>
            </div>
          )}
          <div id="entry-filters" className={`mb-4 flex-col gap-3 md:flex md:max-w-md ${open ? 'flex' : 'hidden'}`}>
            <Segmented
              label="Show"
              size="sm"
              value={filter.type}
              onChange={(type) => update({ type })}
              options={[
                { value: 'all', label: 'All' },
                { value: 'expense', label: 'Expenses' },
                { value: 'income', label: 'Income' },
              ]}
            />
            <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap">
              <select
                aria-label="Category"
                value={filter.categoryId}
                onChange={(e) => update({ categoryId: e.target.value })}
                className={selectClass}
              >
                <option value="all">All categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="How often"
                value={filter.frequency}
                onChange={(e) => update({ frequency: e.target.value as ListFilter['frequency'] })}
                className={selectClass}
              >
                <option value="all">Any frequency</option>
                {FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {FREQUENCY_LABELS[f]}
                  </option>
                ))}
              </select>
              <select
                aria-label="Sort by"
                value={filter.sort}
                onChange={(e) => update({ sort: e.target.value as ListFilter['sort'] })}
                className={`${selectClass} col-span-2`}
              >
                <option value="due">Sort by due date</option>
                <option value="amount">Sort by amount</option>
              </select>
            </div>
          </div>

          {shown.length === 0 ? (
            <p className="py-8 text-muted">
              Nothing matches these filters.{' '}
              {filtering && (
                <button
                  type="button"
                  className="text-accent underline"
                  onClick={() => update({ type: 'all', categoryId: 'all', frequency: 'all' })}
                >
                  Clear filters
                </button>
              )}
            </p>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {shown.map((e) => (
                <EntryRow key={e.id} entry={e} />
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

function EntryRow({ entry }: { entry: Entry }) {
  const { categoryName, today } = useData();
  const ended = isEnded(entry, today);
  const dormant = !entry.active || ended;
  const oneTime = entry.frequency === 'one-time';
  const next = nextPayment(entry, today);
  const amount = currentAmount(entry, today);
  const sign = entry.type === 'income' ? '+' : '−';

  return (
    <li>
      <Link
        to={`/entry/${entry.id}`}
        className={`flex items-start justify-between gap-4 px-4 py-3.5 hover:bg-bg/60 ${dormant ? 'opacity-55' : ''}`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="line-clamp-2 min-w-0 font-medium">{entry.name}</span>
            {!entry.active && <Badge>Paused</Badge>}
            {entry.active && ended && <Badge>Ended</Badge>}
          </div>
          <div className="text-sm text-muted">
            {categoryName(entry.categoryId)}, {FREQUENCY_LABELS[entry.frequency].toLowerCase()}
          </div>
          {!ended && (
            <div className="num text-sm text-muted">
              {next !== null
                ? `${oneTime ? 'On' : 'Next'} ${formatDate(next)}`
                : `Ends ${formatDate(entry.endDate!)}, no more payments`}
            </div>
          )}
        </div>
        <div className="num shrink-0 text-right">
          <div className={`font-semibold ${entry.type === 'income' ? 'text-income' : 'text-expense'}`}>
            {sign}
            {formatCents(amount)}
          </div>
          {!oneTime && (
            <>
              <div className="text-sm text-muted">{formatCents(monthlyEquivalent(amount, entry.frequency))} / month</div>
              <div className="text-sm text-muted">{formatCents(yearlyEquivalent(amount, entry.frequency))} / year</div>
            </>
          )}
        </div>
      </Link>
    </li>
  );
}

function Badge({ children }: { children: string }) {
  return <span className="shrink-0 rounded-md border border-line px-1.5 text-xs text-muted">{children}</span>;
}

function EmptyState() {
  return (
    <div className="rounded-2xl border border-dashed border-line px-6 py-10">
      <p className="font-medium">No entries yet</p>
      <p className="mt-1 text-muted">
        Add your rent, subscriptions, insurance and salary to see what's left over each month.
      </p>
      <Link
        to="/entry/new"
        className="mt-4 inline-block rounded-xl bg-accent px-4 py-2.5 font-medium text-accent-ink"
      >
        Add your first entry
      </Link>
    </div>
  );
}
