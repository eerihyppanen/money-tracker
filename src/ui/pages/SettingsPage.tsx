import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useData } from '../../data/dataContext';
import { newId } from '../../data/ids';
import { parseBackup, toCSV, validateCategoryName } from '../../domain/backup';
import { formatDate } from '../../domain/format';
import { OTHER_CATEGORY_ID, type Category } from '../../domain/types';
import { inputClass } from '../components/form';
import { PageHeader } from '../components/PageHeader';
import { Problem } from '../components/Problem';
import { SectionTitle } from '../components/SectionTitle';
import { couldnt } from '../couldnt';
import { reveal } from '../reveal';
import { useUndo } from '../undoContext';
import { download, useBackup } from '../useBackup';

type Status = { kind: 'ok' | 'error'; text: string } | null;

const buttonClass = 'rounded-xl border border-line bg-surface px-4 py-2.5 font-medium hover:border-accent';

export function SettingsPage() {
  const [status, setStatus] = useState<Status>(null);
  // At the end of the page, so on a phone it can be below what is on screen.
  const statusRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (status) reveal(statusRef.current);
  }, [status]);
  return (
    <>
      <PageHeader title="Settings" />
      <div className="flex max-w-xl flex-col gap-10">
        <Categories />
        <Backup onStatus={setStatus} />
        <p
          ref={statusRef}
          role="status"
          aria-live="polite"
          className={`scroll-mb-28 ${status?.kind === 'error' ? 'text-expense' : 'text-income'}`}
        >
          {status?.text}
        </p>
      </div>
    </>
  );
}

function Categories() {
  const { categories, entries, saveCategory, deleteCategory, undoCategoryDelete, isLatestWrite } = useData();
  const showUndo = useUndo();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const count = (id: string) => entries.filter((e) => e.categoryId === id).length;

  const onAdd = async (e: FormEvent) => {
    e.preventDefault();
    const problem = validateCategoryName(name, categories);
    setError(problem);
    if (problem) return;
    try {
      await saveCategory({ id: newId(), name: name.trim(), isDefault: false });
      setName('');
    } catch {
      setError(couldnt(`add "${name.trim()}"`));
    }
  };

  // One delete at a time: a quick second tap would count as a newer change and cancel the
  // first one's Undo. The ref blocks even a tap in the same instant; the state disables buttons.
  const deleteRunning = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<{ id: string; text: string } | null>(null);

  const onDelete = async (c: Category) => {
    if (deleteRunning.current) return;
    deleteRunning.current = true;
    setDeleting(true);
    setDeleteError(null);
    try {
      // The delete reports the category as stored and the entries it really moved to Other (this
      // page may be out of date if another tab changed something); Undo puts back exactly those.
      const change = await deleteCategory(c.id);
      const { deleted } = change;
      if (!deleted) return;
      const n = change.movedEntryIds.length;
      const note = n > 0 ? `, ${n} ${n === 1 ? 'entry' : 'entries'} moved to Other` : '';
      showUndo(
        `Deleted "${deleted.name}"${note}`,
        () => undoCategoryDelete(deleted, change.movedEntryIds, change),
        () => isLatestWrite(change),
      );
    } catch {
      setDeleteError({ id: c.id, text: couldnt(`delete "${c.name}"`) });
    } finally {
      deleteRunning.current = false;
      setDeleting(false);
    }
  };

  return (
    <section aria-labelledby="categories">
      <SectionTitle id="categories" title="Categories">
        Deleting a category moves its entries to Other.
      </SectionTitle>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {categories.map((c) => (
          <CategoryRow
            key={c.id}
            category={c}
            count={count(c.id)}
            onDelete={() => void onDelete(c)}
            deleting={deleting}
            problem={deleteError?.id === c.id ? deleteError.text : null}
          />
        ))}
      </ul>
      <form onSubmit={onAdd} noValidate className="mt-3 flex gap-2">
        <label htmlFor="new-category" className="sr-only">
          New category name
        </label>
        <input
          id="new-category"
          placeholder="New category, e.g. Pets"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'new-category-error' : undefined}
          className={inputClass}
        />
        <button type="submit" className="shrink-0 rounded-xl bg-accent px-4 font-medium text-accent-ink">
          Add
        </button>
      </form>
      {error && (
        <Problem id="new-category-error" className="mt-1.5">
          {error}
        </Problem>
      )}
    </section>
  );
}

function CategoryRow({
  category,
  count,
  onDelete,
  deleting,
  problem,
}: {
  category: Category;
  count: number;
  onDelete: () => void;
  deleting: boolean;
  /** Why deleting this category didn't work. */
  problem: string | null;
}) {
  const { categories, saveCategory } = useData();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(category.name);
  const [error, setError] = useState<string | null>(null);

  const onSave = async (e: FormEvent) => {
    e.preventDefault();
    const problem = validateCategoryName(name, categories, category.id);
    setError(problem);
    if (problem) return;
    try {
      await saveCategory({ ...category, name: name.trim() });
      setEditing(false);
    } catch {
      setError(couldnt(`rename "${category.name}"`));
    }
  };

  if (editing) {
    return (
      <li className="px-4 py-3">
        <form onSubmit={onSave} noValidate className="flex gap-2">
          <label htmlFor={`rename-${category.id}`} className="sr-only">
            New name for {category.name}
          </label>
          <input
            id={`rename-${category.id}`}
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={error ? true : undefined}
            className={`${inputClass} py-2`}
          />
          <button type="submit" className="shrink-0 rounded-lg bg-accent px-3 font-medium text-accent-ink">
            Save
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(false);
              setName(category.name);
              setError(null);
            }}
            className="shrink-0 px-2 text-muted"
          >
            Cancel
          </button>
        </form>
        {error && <Problem className="mt-1.5">{error}</Problem>}
      </li>
    );
  }

  return (
    <li className="flex flex-wrap items-center gap-1 px-4 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate">{category.name}</span>
        <span className="num block text-sm text-muted">
          {count} {count === 1 ? 'entry' : 'entries'}
        </span>
      </span>
      <button type="button" onClick={() => setEditing(true)} className="px-3 py-2.5 text-sm text-accent">
        Rename
      </button>
      {category.id !== OTHER_CATEGORY_ID ? (
        <button
          type="button"
          onClick={onDelete}
          disabled={deleting}
          className="-mr-2 px-3 py-2.5 text-sm text-expense disabled:opacity-50"
        >
          Delete
        </button>
      ) : (
        // Other can't be deleted; an empty slot keeps its Rename in line with the rows above.
        <span aria-hidden="true" className="invisible -mr-2 px-3 text-sm">
          Delete
        </span>
      )}
      {problem && <Problem className="w-full pb-1.5">{problem}</Problem>}
    </li>
  );
}

function Backup({ onStatus }: { onStatus: (s: Status) => void }) {
  const { entries, categories, today, categoryName, replaceAll, storageStatus, requestPersistentStorage } =
    useData();
  const fileInput = useRef<HTMLInputElement>(null);
  const { lastBackup, saveBackup } = useBackup();

  const onExport = () => {
    saveBackup();
    onStatus({ kind: 'ok', text: `Backup saved with ${entries.length} entries.` });
  };

  const onCSV = () => {
    download(`money-tracker-${today}.csv`, toCSV(entries, categoryName, today), 'text/csv;charset=utf-8');
    onStatus({ kind: 'ok', text: `CSV saved with ${entries.length} entries.` });
  };

  const onImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow picking the same file again
    if (!file) return;
    let content: string;
    try {
      content = await file.text();
    } catch {
      onStatus({ kind: 'error', text: `Could not read ${file.name}.` });
      return;
    }
    const result = parseBackup(content);
    if (!result.ok) {
      onStatus({ kind: 'error', text: `Could not import ${file.name}: ${result.error}` });
      return;
    }
    const { entries: incoming, categories: incomingCategories } = result.data;
    const ok = window.confirm(
      `Replace everything on this device with the backup?\n\n` +
        `This device: ${entries.length} entries, ${categories.length} categories.\n` +
        `Backup: ${incoming.length} entries, ${incomingCategories.length} categories.\n\n` +
        `The current data will be gone. Export a backup first if you want to keep it.`,
    );
    if (!ok) return;
    try {
      await replaceAll(result.data);
    } catch {
      onStatus({ kind: 'error', text: couldnt(`restore ${file.name}`) });
      return;
    }
    onStatus({ kind: 'ok', text: [`Imported ${incoming.length} entries.`, ...result.warnings].join(' ') });
  };

  return (
    <section aria-labelledby="backup">
      <SectionTitle id="backup" title="Backup and export">
        Your data lives only on this device. Save a backup to keep it safe or to move it to another device.
      </SectionTitle>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onExport} className={buttonClass}>
          Save backup
        </button>
        <button type="button" onClick={() => fileInput.current?.click()} className={buttonClass}>
          Restore from backup
        </button>
        <button type="button" onClick={onCSV} className={buttonClass}>
          Export CSV
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          onChange={onImport}
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
        />
      </div>
      <p className="mt-2 text-sm text-muted">
        {lastBackup ? `Last backup saved ${formatDate(lastBackup)}. ` : 'No backup saved on this device yet. '}
        Restoring replaces everything on this device. The CSV opens in Excel or Numbers and can't be imported back.
      </p>
      {storageStatus === 'persistent' && (
        <p className="mt-4 text-sm">Your browser keeps this data permanently. It won't be cleared to free up space.</p>
      )}
      {storageStatus === 'best-effort' && (
        <div className="mt-4 rounded-xl border border-line px-4 py-3 text-sm">
          <p>
            Your browser may clear this data if the device runs low on space. Installing the app to your home
            screen usually stops that. Until then, save a backup now and then.
          </p>
          <button type="button" onClick={() => void requestPersistentStorage()} className="-mb-2.5 py-2.5 font-medium text-accent">
            Ask the browser to keep it
          </button>
        </div>
      )}
      {storageStatus === 'unsupported' && (
        <p className="mt-4 text-sm text-muted">
          This browser can't promise to keep the data, so save a backup now and then.
        </p>
      )}
    </section>
  );
}
