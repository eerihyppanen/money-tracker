import { useRef, useState } from 'react';
import { useData } from '../data/dataContext';
import { isSample, sampleEntries } from '../domain/sample';
import { OTHER_CATEGORY_ID } from '../domain/types';
import { couldnt } from './couldnt';
import { useUndo } from './undoContext';

/**
 * Loading and removing the example entries; real entries are never touched. Used once, by the
 * layout, which shares it with its pages: the demo link's failure then shows on the overview.
 */
export function useSampleData() {
  const { entries, categories, today, restore, deleteEntries, isLatestWrite } = useData();
  const showUndo = useUndo();
  const samples = entries.filter(isSample);
  const removing = useRef(false);
  /** Why the last load or removal didn't go through. */
  const [failure, setFailure] = useState<string | null>(null);

  /** Whether the example entries were loaded. */
  const load = async () => {
    setFailure(null);
    // Categories may have been renamed or deleted; anything unknown goes to Other.
    const known = new Set(categories.map((c) => c.id));
    const loaded = sampleEntries(today, new Date().toISOString()).map((e) =>
      known.has(e.categoryId) ? e : { ...e, categoryId: OTHER_CATEGORY_ID },
    );
    try {
      await restore({ entries: loaded });
      return true;
    } catch {
      setFailure(couldnt('load the sample data'));
      return false;
    }
  };

  const remove = async () => {
    // One removal at a time: a quick second tap would count as a newer change and cancel the
    // first one's Undo.
    if (removing.current) return;
    removing.current = true;
    setFailure(null);
    try {
      const change = await deleteEntries(samples.map((e) => e.id));
      if (change.deleted.length === 0) return;
      // Undo restores the stored versions that were really removed, not this screen's copies.
      showUndo('Removed the sample data', () => restore({ entries: change.deleted }, change), () => isLatestWrite(change));
    } catch {
      setFailure(couldnt('remove the sample data'));
    } finally {
      removing.current = false;
    }
  };

  return { hasSample: samples.length > 0, failure, load, remove };
}

export type SampleData = ReturnType<typeof useSampleData>;
