import { Link } from 'react-router-dom';
import { useData } from '../../data/dataContext';
import { formatCents, formatDayLabel } from '../../domain/format';
import type { Charge } from '../../domain/types';

/** Payments in date order. Dates before today are dimmed. */
export function ChargeList({ charges, empty }: { charges: Charge[]; empty: string }) {
  const { today, categoryName } = useData();

  if (charges.length === 0) {
    return <p className="border-y border-line py-4 text-muted">{empty}</p>;
  }
  return (
    <ul className="divide-y divide-line border-y border-line">
      {charges.map(({ entry, date }) => (
        <li key={`${entry.id}-${date}`}>
          <Link
            to={`/entry/${entry.id}`}
            className={`flex items-baseline gap-3 py-2.5 hover:bg-surface/60 ${date < today ? 'opacity-60' : ''}`}
          >
            {/* The date sits under the name rather than in its own column, so names have room. */}
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 break-words">{entry.name}</span>
              <span className="flex gap-2 text-sm text-muted">
                <span className={`num shrink-0 ${date === today ? 'font-medium text-ink' : ''}`}>
                  {formatDayLabel(date, today)}
                </span>
                <span className="min-w-0 truncate">{categoryName(entry.categoryId)}</span>
              </span>
            </span>
            <span className={`num shrink-0 ${entry.type === 'income' ? 'text-income' : 'text-expense'}`}>
              {entry.type === 'income' ? '+' : '−'}
              {formatCents(entry.amountCents)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
