import { Link } from 'react-router-dom';
import { useData } from '../../data/dataContext';
import { backupReminder } from '../../domain/backup';
import { isSample } from '../../domain/sample';
import { formatCents, formatMonth } from '../../domain/format';
import { averageMonth, byCategory, currentAmount, isRecurringNow, monthProgress, upcoming, type Totals } from '../../domain/schedule';
import type { Entry } from '../../domain/types';
import { CategoryChart } from '../components/CategoryChart';
import { ChargeList } from '../components/ChargeList';
import { PageHeader } from '../components/PageHeader';
import { SectionTitle } from '../components/SectionTitle';
import { MonthStrip } from '../overview/MonthStrip';
import { useBackup } from '../useBackup';
import { useSampleData } from '../useSampleData';

export function OverviewPage() {
  const { entries, today } = useData();
  const progress = monthProgress(entries, today);
  const charges = upcoming(entries, today);
  const dueCents = charges.filter((c) => c.entry.type === 'expense').reduce((s, c) => s + c.amountCents, 0);

  return (
    <>
      <PageHeader title={formatMonth(progress.year, progress.month)} />

      {entries.length === 0 ? (
        <Welcome />
      ) : (
        <div className="flex flex-col gap-10">
          {entries.some(isSample) ? <SampleNotice /> : <BackupReminder />}
          <MonthStrip
            progress={progress}
            caption={
              progress.netCents < 0
                ? "This month's payments add up to more than this month's income."
                : 'After everything that lands this month.'
            }
          />
          <div className="grid grid-cols-1 gap-10 md:grid-cols-2 md:gap-8">
            <div className="flex flex-col gap-10">
              <AverageMonth totals={averageMonth(entries, today)} />
              <section aria-labelledby="by-category">
                <SectionTitle id="by-category" title="Expenses by category">
                  An average month, recurring entries only.
                </SectionTitle>
                <CategoryChart
                  label="Average monthly expenses by category"
                  rows={byCategory(entries, today).map((r) => ({ categoryId: r.categoryId, cents: r.monthlyCents }))}
                  names={recurringNamesByCategory(entries, today)}
                  empty="No recurring expenses yet."
                />
              </section>
            </div>
            <section aria-labelledby="upcoming">
              <SectionTitle id="upcoming" title="Next 30 days">
                {charges.length > 0 ? <span className="num">{formatCents(dueCents)} in payments due</span> : undefined}
              </SectionTitle>
              <ChargeList charges={charges} empty="Nothing due in the next 30 days." />
            </section>
          </div>
        </div>
      )}
    </>
  );
}

/** Names of the recurring expenses behind each category, biggest first. */
function recurringNamesByCategory(entries: Entry[], today: string): Map<string, string[]> {
  const names = new Map<string, string[]>();
  [...entries]
    .filter((e) => e.type === 'expense' && isRecurringNow(e, today))
    .sort((a, b) => currentAmount(b, today) - currentAmount(a, today))
    .forEach((e) => names.set(e.categoryId, [...(names.get(e.categoryId) ?? []), e.name]));
  return names;
}

function AverageMonth({ totals }: { totals: Totals }) {
  const negative = totals.netCents < 0;
  return (
    <section aria-labelledby="average-month">
      <SectionTitle id="average-month" title="Average month">
        Recurring entries spread evenly over a month, so yearly and quarterly bills count a little every
        month.
      </SectionTitle>
      <dl className="num divide-y divide-line border-y border-line">
        <Row label="Income" value={`+${formatCents(totals.incomeCents)}`} className="text-income" />
        <Row label="Expenses" value={`−${formatCents(totals.expenseCents)}`} className="text-expense" />
        <Row
          label={negative ? 'Shortfall' : 'Left over'}
          value={`${negative ? '−' : ''}${formatCents(Math.abs(totals.netCents))}`}
          className={`text-lg font-semibold ${negative ? 'text-expense' : 'text-income'}`}
        />
      </dl>
      <p className="num mt-2 text-sm text-muted">
        {negative ? 'Short by' : 'Adds up to'} {formatCents(Math.abs(totals.netCents) * 12)} a year.
      </p>
    </section>
  );
}

function Row({ label, value, className }: { label: string; value: string; className: string }) {
  return (
    <div className="flex items-baseline justify-between py-2.5">
      <dt>{label}</dt>
      <dd className={className}>{value}</dd>
    </div>
  );
}

/** One quiet line when this device's data has no recent backup; gone once one is saved. */
function BackupReminder() {
  const { entries, today } = useData();
  const { lastBackup, saveBackup } = useBackup();
  const reminder = backupReminder(lastBackup, today, entries.length);
  if (!reminder) return null;

  return (
    <p className="-mt-4 -mb-6 flex items-center justify-between gap-3 text-sm text-muted">
      <span>
        {reminder.kind === 'never'
          ? "Your entries aren't backed up yet."
          : `Last backup ${reminder.days} days ago.`}
      </span>
      <button type="button" onClick={saveBackup} className="-mr-2 shrink-0 px-2 py-2.5 font-medium text-accent">
        Save backup
      </button>
    </p>
  );
}

/** Shown instead of the backup reminder while the example entries are loaded. */
function SampleNotice() {
  const { failure, remove } = useSampleData();
  return (
    <div className="-mt-4 -mb-6 text-sm text-muted">
      <p className="flex items-center justify-between gap-3">
        <span>You're looking at sample data.</span>
        <button type="button" onClick={() => void remove()} className="-mr-2 shrink-0 px-2 py-2.5 font-medium text-accent">
          Remove it
        </button>
      </p>
      {failure && (
        <p role="alert" className="pb-2.5 text-expense">
          {failure}
        </p>
      )}
    </div>
  );
}

function Welcome() {
  const { failure, load } = useSampleData();
  return (
    <div className="rounded-2xl border border-dashed border-line px-6 py-10">
      <p className="text-xl font-semibold tracking-tight">See what's left over each month</p>
      <p className="mt-2 max-w-prose text-muted">
        Add your salary and your recurring costs, like rent, subscriptions and insurance. This page then
        shows what lands this month, what's coming up and what an average month looks like.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Link to="/entry/new" className="rounded-xl bg-accent px-4 py-2.5 font-medium text-accent-ink">
          Add your first entry
        </Link>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded-xl border border-line bg-surface px-4 py-2.5 font-medium hover:border-accent"
        >
          Try with sample data
        </button>
      </div>
      {failure && (
        <p role="alert" className="mt-4 text-sm text-expense">
          {failure}
        </p>
      )}
    </div>
  );
}
