// @vitest-environment jsdom
/**
 * Screen-level tests: the whole app rendered in a simulated browser with an in-memory
 * IndexedDB, driven the way a person would use it. "Today" is fixed to 11.11.2026.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { repository } from '../data';
import { createBackup } from '../domain/backup';
import { monthSummary } from '../domain/schedule';
import { DEFAULT_CATEGORIES, type Entry } from '../domain/types';

function entry(overrides: Partial<Entry>): Entry {
  return {
    id: 'rent',
    name: 'Rent',
    amountCents: 95000,
    type: 'expense',
    frequency: 'monthly',
    categoryId: 'housing',
    nextDueDate: '2026-12-01',
    anchorDay: 1,
    startDate: '2025-01-01',
    active: true,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    ...overrides,
  };
}

/** Opens the app at a route and waits until data has loaded. */
async function openApp(hash: string) {
  window.location.hash = hash;
  render(<App />);
  await screen.findByRole('heading', { level: 1 });
  return userEvent.setup();
}

/** Text with Intl's non-breaking spaces turned into ordinary ones, for readable assertions. */
const text = (el: HTMLElement) => (el.textContent ?? '').replace(/[  ]/g, ' ');

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 11, 10, 0) });
  await repository.init();
  await repository.replaceAll({ entries: [], categories: DEFAULT_CATEGORIES });
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('adding an entry', () => {
  it('shows the new entry in the list and in the overview totals', async () => {
    const user = await openApp('#/entry/new');

    await user.type(screen.getByLabelText('Amount'), '900,5');
    await user.type(screen.getByLabelText('Name'), 'Rent');
    await user.selectOptions(screen.getByLabelText('Category'), 'housing');
    fireEvent.change(screen.getByLabelText('Next due date'), { target: { value: '2026-12-01' } });
    await user.click(screen.getByRole('button', { name: 'Add entry' }));

    // Back on the list
    const row = (await screen.findByText('Rent')).closest('a')!;
    expect(text(row)).toContain('Housing, monthly');
    expect(text(row)).toContain('−900,50 €');
    expect(text(row)).toContain('10 806,00 € / year');

    // Overview: counted in the average month and listed as upcoming
    await user.click(screen.getAllByRole('link', { name: 'Overview' })[0]);
    const average = await screen.findByRole('region', { name: 'Average month' });
    expect(text(average)).toContain('−900,50 €');
    const upcoming = screen.getByRole('region', { name: 'Next 30 days' });
    expect(text(upcoming)).toContain('Tue 1.12.');
    expect(text(upcoming)).toContain('Rent');
  });

  it('refuses to save an empty form and explains why', async () => {
    const user = await openApp('#/entry/new');
    await user.click(screen.getByRole('button', { name: 'Add entry' }));

    expect(screen.getByText('Enter a name.')).toBeInTheDocument();
    expect(screen.getByText('Enter an amount, like 12,50.')).toBeInTheDocument();
    expect(await repository.listEntries()).toHaveLength(0);
  });
});

describe('editing and deleting', () => {
  it('saves a new amount, then deletes the entry without asking', async () => {
    await repository.putEntry(entry({}));
    const user = await openApp('#/entry/rent');

    const amount = screen.getByLabelText('Amount');
    expect(amount).toHaveValue('950,00');
    await user.clear(amount);
    await user.type(amount, '1000');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const row = (await screen.findByText('Rent')).closest('a')!;
    expect(text(row)).toContain('−1 000,00 €');

    const confirm = vi.spyOn(window, 'confirm');
    await user.click(row);
    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    expect(confirm).not.toHaveBeenCalled();
    expect(await screen.findByText('No entries yet')).toBeInTheDocument();
    expect(screen.getByText('Deleted "Rent"')).toBeInTheDocument();
    expect(await repository.listEntries()).toHaveLength(0);
  });

  it('ends a subscription before its next charge', async () => {
    await repository.putEntry(entry({})); // charged on the 1st, next on 1.12.2026
    const user = await openApp('#/entry/rent');

    fireEvent.change(screen.getByLabelText('Ends (optional)'), { target: { value: '2026-11-30' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const row = (await screen.findByText('Rent')).closest('a')!;
    expect(text(row)).toContain('Ends 30.11.2026, no more payments');
    expect(text(row)).not.toContain('Next 1.12.2026');
    expect((await repository.listEntries())[0]).toMatchObject({ endDate: '2026-11-30', nextDueDate: '2026-12-01' });
  });

  it('shows no next payment once the last charge before the end date is made', async () => {
    // Last charge 1.11., ends 30.11., today is 11.11.: the stored due date stays 1.11.
    await repository.putEntry(entry({ nextDueDate: '2026-11-01', endDate: '2026-11-30' }));
    await openApp('#/list');

    const row = (await screen.findByText('Rent')).closest('a')!;
    expect(text(row)).toContain('Ends 30.11.2026, no more payments');
    expect(text(row)).not.toContain('Next');
  });

  it('saves an older entry whose due date is before its start date, keeping its day', async () => {
    // Allowed by earlier versions and by backups: a rhythm on the 31st starting in February.
    await repository.putEntry(entry({ nextDueDate: '2027-01-31', anchorDay: 31, startDate: '2027-02-01' }));
    const user = await openApp('#/entry/rent');

    const amount = screen.getByLabelText('Amount');
    await user.clear(amount);
    await user.type(amount, '1000');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const row = (await screen.findByText('Rent')).closest('a')!;
    expect(text(row)).toContain('Next 28.2.2027');
    expect((await repository.listEntries())[0]).toMatchObject({ amountCents: 100000, anchorDay: 31, nextDueDate: '2027-01-31' });
  });

  it('Undo restores the version that was deleted, not the older one on screen', async () => {
    await repository.putEntry(entry({}));
    const user = await openApp('#/entry/rent');
    // Another tab saves a new amount; this page still shows 950,00.
    await repository.putEntry(entry({ amountCents: 100000 }));

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));

    await screen.findByText('Rent');
    expect((await repository.listEntries())[0].amountCents).toBe(100000);
  });

  it('stays on the form with an error when the delete fails', async () => {
    await repository.putEntry(entry({}));
    const user = await openApp('#/entry/rent');
    vi.spyOn(repository, 'deleteEntry').mockRejectedValueOnce(new Error('Transaction aborted'));

    await user.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(`Couldn't delete "Rent". Nothing was changed`);
    expect(screen.getByRole('heading', { name: 'Edit entry' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect(await repository.listEntries()).toHaveLength(1);
  });

  it('still offers Undo when the delete is stored but reloading the screen fails', async () => {
    await repository.putEntry(entry({}));
    const user = await openApp('#/entry/rent');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const realList = repository.listEntries.bind(repository);
    vi.spyOn(repository, 'listEntries').mockRejectedValueOnce(new Error('Read failed')).mockImplementation(realList);

    await user.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(await repository.listEntries()).toHaveLength(0);
    // The screen catches up on its own.
    expect(await screen.findByText('No entries yet', {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('goes straight back to the list without flashing "Entry not found"', async () => {
    await repository.putEntry(entry({}));
    const user = await openApp('#/list');
    await user.click(await screen.findByText('Rent'));

    let flashed = false;
    const watcher = new MutationObserver(() => {
      if (document.body.textContent?.includes('Entry not found')) flashed = true;
    });
    watcher.observe(document.body, { childList: true, subtree: true, characterData: true });
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await screen.findByRole('button', { name: 'Undo' });
    watcher.disconnect();

    expect(flashed).toBe(false);
    expect(await screen.findByRole('heading', { name: 'Entries' })).toBeInTheDocument();
  });

  it('brings a deleted entry back exactly as it was with Undo', async () => {
    const rent = entry({ notes: 'Paid by e-invoice' });
    await repository.putEntry(rent);
    const user = await openApp('#/entry/rent');

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));

    expect(await screen.findByText('Rent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect(await repository.listEntries()).toEqual([rent]);
  });
});

describe('months', () => {
  const heading = () => screen.getByRole('heading', { level: 1 }).textContent;
  const swipe = (dx: number, dy = 0) => {
    const target = screen.getByRole('heading', { level: 1 });
    fireEvent.touchStart(target, { touches: [{ clientX: 200, clientY: 300 }] });
    fireEvent.touchEnd(target, { changedTouches: [{ clientX: 200 + dx, clientY: 300 + dy }] });
  };

  it('moves between months with the arrows and with swipes', async () => {
    await repository.putEntry(entry({}));
    const user = await openApp('#/month');
    expect(heading()).toBe('November 2026');

    await user.click(screen.getByRole('link', { name: 'Next month' }));
    expect(heading()).toBe('December 2026');

    swipe(-150); // swipe left: next month
    expect(await screen.findByRole('heading', { name: 'January 2027' })).toBeInTheDocument();

    swipe(150); // swipe right: previous month
    expect(await screen.findByRole('heading', { name: 'December 2026' })).toBeInTheDocument();

    swipe(40, 400); // scrolling down is not a swipe
    expect(heading()).toBe('December 2026');

    await user.click(screen.getByRole('link', { name: 'This month' }));
    expect(heading()).toBe('November 2026');
  });

  it('shows no charge before the due date you set, on later days too', async () => {
    // On 11.11., add a bill on the 20th with its next due date set to 20.12.
    const user = await openApp('#/entry/new');
    await user.type(screen.getByLabelText('Amount'), '20');
    await user.type(screen.getByLabelText('Name'), 'Gym');
    fireEvent.change(screen.getByLabelText('Next due date'), { target: { value: '2026-12-20' } });
    await user.click(screen.getByRole('button', { name: 'Add entry' }));
    await screen.findByText('Gym');

    cleanup();
    await openApp('#/month');
    expect(screen.getByText('Nothing lands in November.')).toBeInTheDocument();

    // On 25.11. the left-out 20.11. must not turn into a paid charge.
    cleanup();
    vi.setSystemTime(new Date(2026, 10, 25, 10, 0));
    await openApp('#/month');
    expect(screen.getByText('Nothing lands in November.')).toBeInTheDocument();

    cleanup();
    await openApp('#/month?m=2026-12');
    expect(text(screen.getByRole('region', { name: 'Payments' }))).toContain('Sun 20.12.');

    // Still on 25.11., rename it: an ordinary edit must keep 20.11. left out.
    cleanup();
    const editor = await openApp('#/list');
    await editor.click(await screen.findByText('Gym'));
    const name = await screen.findByLabelText('Name');
    await editor.clear(name);
    await editor.type(name, 'Gym membership');
    await editor.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Gym membership');

    cleanup();
    await openApp('#/month');
    expect(screen.getByText('Nothing lands in November.')).toBeInTheDocument();
  });

  it('shows a yearly bill only in its own month', async () => {
    await repository.putEntry(
      entry({ id: 'car', name: 'Car insurance', frequency: 'yearly', categoryId: 'insurance', amountCents: 48000, nextDueDate: '2027-03-15', anchorDay: 15 }),
    );
    await openApp('#/month?m=2027-02');
    expect(screen.queryByText('Car insurance')).not.toBeInTheDocument();

    cleanup();
    await openApp('#/month?m=2027-03');
    const payments = screen.getByRole('region', { name: 'Payments' });
    expect(text(payments)).toContain('Car insurance');
    expect(text(payments)).toContain('−480,00 €');
  });
});

describe('settings', () => {
  it('adds a category that can then be picked for an entry', async () => {
    const user = await openApp('#/settings');
    await user.type(screen.getByLabelText('New category name'), 'Pets');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Pets')).toBeInTheDocument();

    await user.click(screen.getAllByRole('link', { name: 'Add entry' })[0]);
    const category = await screen.findByLabelText('Category');
    expect(within(category).getByRole('option', { name: 'Pets' })).toBeInTheDocument();
  });

  it('closes the Undo bar when the data changes some other way, so an edit is never undone', async () => {
    await repository.putEntry(entry({}));
    const user = await openApp('#/settings');
    await user.click(within(screen.getByText('Housing').closest('li')!).getByRole('button', { name: 'Delete' }));
    await screen.findByRole('button', { name: 'Undo' });

    // Rent moved to Other; edit it while the Undo bar is still up.
    await user.click(screen.getAllByRole('link', { name: 'Entries' })[0]);
    await user.click(await screen.findByText('Rent'));
    const amount = await screen.findByLabelText('Amount');
    await user.clear(amount);
    await user.type(amount, '1000');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await screen.findByText('Rent');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect(await repository.listEntries()).toMatchObject([{ amountCents: 100000, categoryId: 'other' }]);
  });

  it('offers no stale Undo when a backup is restored while a delete is finishing', async () => {
    await repository.putEntry(entry({}));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const gym = entry({ id: 'gym', name: 'Gym', categoryId: 'other', amountCents: 3900 });
    const backup = new File([JSON.stringify(createBackup({ entries: [gym], categories: DEFAULT_CATEGORIES }, 'NOW'))], 'backup.json', {
      type: 'application/json',
    });
    await openApp('#/settings');

    // Start deleting Housing, and pick the backup before that delete has finished.
    fireEvent.click(within(screen.getByText('Housing').closest('li')!).getByRole('button', { name: 'Delete' }));
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [backup] } });

    expect(await screen.findByText('Imported 1 entries.')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 100)); // let the delete finish too
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect((await repository.listEntries()).map((e) => e.name)).toEqual(['Gym']);
  });

  it('does nothing on Undo once another tab has changed something, keeping that change', async () => {
    const rent = entry({});
    await repository.putEntry(rent);
    const user = await openApp('#/settings');
    await user.click(within(screen.getByText('Housing').closest('li')!).getByRole('button', { name: 'Delete' }));
    const undo = await screen.findByRole('button', { name: 'Undo' });

    // Another tab writes straight to the shared database: Rent (now in Other) gets a new amount.
    await repository.putEntry({ ...rent, categoryId: 'other', amountCents: 100000 });

    await user.click(undo);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('Housing')).not.toBeInTheDocument();
    expect(await repository.listEntries()).toMatchObject([{ categoryId: 'other', amountCents: 100000 }]);
  });

  it('Undo brings back a category as it was when deleted, even if renamed in another tab', async () => {
    const user = await openApp('#/settings');
    // Another tab renames Housing to Home; this page still says Housing.
    await repository.putCategory({ id: 'housing', name: 'Home', isDefault: true });

    await user.click(within(screen.getByText('Housing').closest('li')!).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Deleted "Home"')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));

    expect(await screen.findByText('Home')).toBeInTheDocument();
    expect((await repository.listCategories()).find((c) => c.id === 'housing')!.name).toBe('Home');
  });

  it('Undo moves back only what the delete moved, even if this page was out of date', async () => {
    await repository.putEntry(entry({}));
    const user = await openApp('#/settings');
    expect(text(screen.getByText('Housing').closest('li')!)).toContain('1 entry');

    // Another tab already moved Rent to Other; this page still shows Housing with 1 entry.
    await repository.putEntry(entry({ categoryId: 'other' }));

    await user.click(within(screen.getByText('Housing').closest('li')!).getByRole('button', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));

    expect(await screen.findByText('Housing')).toBeInTheDocument();
    expect((await repository.listEntries())[0].categoryId).toBe('other');
  });

  it('a quick second tap on Delete does not cancel the category Undo', async () => {
    await repository.putEntry(entry({}));
    const user = await openApp('#/settings');
    const del = within(screen.getByText('Housing').closest('li')!).getByRole('button', { name: 'Delete' });
    fireEvent.click(del);
    fireEvent.click(del);

    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Housing')).toBeInTheDocument();
    expect((await repository.listEntries())[0].categoryId).toBe('housing');
  });

  it('deletes a category, and Undo moves its entries back from Other', async () => {
    const rent = entry({});
    await repository.putEntry(rent);
    const user = await openApp('#/settings');
    const housingRow = () => screen.getByText('Housing').closest('li')!;

    await user.click(within(housingRow()).getByRole('button', { name: 'Delete' }));
    const undo = await screen.findByRole('button', { name: 'Undo' });
    expect(screen.queryByText('Housing')).not.toBeInTheDocument();
    expect(screen.getByText('Deleted "Housing", 1 entry moved to Other')).toBeInTheDocument();
    expect((await repository.listEntries())[0].categoryId).toBe('other');

    await user.click(undo);
    expect(await screen.findByText('Housing')).toBeInTheDocument();
    expect(text(housingRow())).toContain('1 entry');
    expect(await repository.listEntries()).toEqual([rent]);
  });
});

describe('backup reminder', () => {
  it('asks for a backup until one is saved, then stays quiet', async () => {
    const created = vi.fn((_blob: Blob) => 'blob:backup');
    URL.createObjectURL = created;
    URL.revokeObjectURL = vi.fn();
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await repository.putEntry(entry({}));
    const user = await openApp('#/');

    expect(screen.getByText("Your entries aren't backed up yet.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save backup' }));

    expect(clicked).toHaveBeenCalledOnce();
    const saved = JSON.parse(await created.mock.calls[0][0].text());
    expect(saved.entries.map((e: Entry) => e.name)).toEqual(['Rent']);
    expect(screen.queryByText(/backed up yet/)).not.toBeInTheDocument();

    // Still quiet after reopening the app, and Settings shows the date.
    cleanup();
    await openApp('#/');
    expect(screen.queryByRole('button', { name: 'Save backup' })).not.toBeInTheDocument();
    cleanup();
    await openApp('#/settings');
    expect(screen.getByText(/Last backup saved 11\.11\.2026\./)).toBeInTheDocument();
  });

  it('comes back 30 days after the last backup', async () => {
    localStorage.setItem('money-tracker:last-backup', '2026-10-12');
    await repository.putEntry(entry({}));
    await openApp('#/');
    expect(screen.getByText('Last backup 30 days ago.')).toBeInTheDocument();
  });
});

describe('sample data', () => {
  it('can be tried from the empty overview and removed again', async () => {
    const user = await openApp('#/');
    await user.click(screen.getByRole('button', { name: 'Try with sample data' }));

    expect(await screen.findByText("You're looking at sample data.")).toBeInTheDocument();
    expect(screen.queryByText(/backed up yet/)).not.toBeInTheDocument();
    expect(text(screen.getByRole('region', { name: 'Next 30 days' }))).toContain('Salary');

    await user.click(screen.getByRole('button', { name: 'Remove it' }));
    expect(await screen.findByRole('button', { name: 'Try with sample data' })).toBeInTheDocument();
    expect(await repository.listEntries()).toHaveLength(0);
  });

  it('a quick second tap on Remove does not cancel the sample-data Undo', async () => {
    const user = await openApp('#/?sample');
    const remove = await screen.findByRole('button', { name: 'Remove it' });
    fireEvent.click(remove);
    fireEvent.click(remove);

    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText("You're looking at sample data.")).toBeInTheDocument();
  });

  it('opens straight into sample data from a demo link', async () => {
    await openApp('#/list?sample');
    expect(await screen.findByText('Freelance invoices')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/list');
  });

  it('never mixes sample data into real entries', async () => {
    await repository.putEntry(entry({}));
    await openApp('#/list?sample');
    expect(await screen.findByText('Rent')).toBeInTheDocument();
    expect(screen.queryByText('Freelance invoices')).not.toBeInTheDocument();
    expect(await repository.listEntries()).toHaveLength(1);
  });
});

describe('a new day', () => {
  it('keeps the dates of a new entry started before midnight', async () => {
    vi.setSystemTime(new Date(2026, 11, 31, 23, 50));
    const user = await openApp('#/entry/new');
    await user.type(screen.getByLabelText('Amount'), '20');
    await user.type(screen.getByLabelText('Name'), 'Gym');

    vi.setSystemTime(new Date(2027, 0, 1, 0, 10));
    fireEvent.focus(window);
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.getByLabelText('Next due date')).toHaveValue('2026-12-31');
    await user.click(screen.getByRole('button', { name: 'Add entry' }));
    await screen.findByText('Gym');
    // Due on the 31st from December on, not on the 1st from January.
    expect((await repository.listEntries())[0]).toMatchObject({ startDate: '2026-12-01', anchorDay: 31 });
  });

  it('keeps the payment day when a form left open past midnight is saved', async () => {
    // Paid on the 31st, so due 28.2.2027; the form is open just before midnight.
    vi.setSystemTime(new Date(2027, 1, 28, 23, 50));
    await repository.putEntry(entry({ nextDueDate: '2027-02-28', anchorDay: 31 }));
    const user = await openApp('#/entry/rent');

    // After midnight the automatic update moves the stored due date to 31.3.
    vi.setSystemTime(new Date(2027, 2, 1, 8, 0));
    fireEvent.focus(window);
    await waitFor(async () => expect((await repository.listEntries())[0].nextDueDate).toBe('2027-03-31'));

    // Only the amount is changed.
    const amount = screen.getByLabelText('Amount');
    await user.clear(amount);
    await user.type(amount, '1000');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await screen.findByText('Rent');
    expect((await repository.listEntries())[0]).toMatchObject({ amountCents: 100000, nextDueDate: '2027-03-31', anchorDay: 31 });
  });

  it('moves on when the window gets focus again', async () => {
    vi.setSystemTime(new Date(2026, 10, 30, 23, 50));
    await openApp('#/');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('November 2026');

    vi.setSystemTime(new Date(2026, 11, 1, 8, 0));
    fireEvent.focus(window);
    expect(await screen.findByRole('heading', { name: 'December 2026' })).toBeInTheDocument();
  });

  it('moves on by itself when the app stays open past midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date(2026, 10, 30, 23, 59, 30) });
    await openApp('#/');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('November 2026');

    await act(async () => vi.advanceTimersByTime(60_000));
    expect(await screen.findByRole('heading', { name: 'December 2026' })).toBeInTheDocument();
  });
});

describe('filtering entries on a phone', () => {
  it('keeps the filters behind one button, and says what is on when they are closed', async () => {
    await repository.putEntries([
      entry({}),
      entry({ id: 'salary', name: 'Salary', type: 'income', categoryId: 'other', amountCents: 285000 }),
    ]);
    const user = await openApp('#/list');
    const button = screen.getByRole('button', { name: 'Filter' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();

    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByRole('radio', { name: 'Expenses' }));
    await user.selectOptions(screen.getByLabelText('Category'), 'housing');
    expect(screen.queryByText('Salary')).not.toBeInTheDocument();

    // Closed again: the list is still filtered, so the reason has to be visible.
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Expenses, category "Housing"')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('Salary')).toBeInTheDocument();
    expect(screen.queryByText('Expenses, category "Housing"')).not.toBeInTheDocument();
    expect(window.location.hash).toBe('#/list');
  });
});

describe('a month slightly over budget', () => {
  it('keeps the "Income ends" label inside the bar', async () => {
    // Income 1 000 €, expenses 1 050 €: the marker sits at 95 %, close to the right edge.
    await repository.putEntries([
      entry({ id: 'salary', name: 'Salary', type: 'income', amountCents: 100000 }),
      entry({ amountCents: 105000 }),
    ]);
    await openApp('#/');
    // Shifted left by the same share of its own width, so its right edge can't pass the bar's.
    expect(screen.getByText('Income ends').style.transform).toMatch(/^translateX\(-95\.2/);
  });
});

describe('when the device cannot store a change', () => {
  const full = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  const failOnce = (method: 'putEntry' | 'putCategory' | 'deleteCategory' | 'replaceAll' | 'restoreMissing' | 'deleteEntries') =>
    vi.spyOn(repository, method).mockRejectedValueOnce(full());

  it('keeps the form open with what was typed, and saves on the next try', async () => {
    await repository.putEntry(entry({}));
    const user = await openApp('#/entry/rent');
    failOnce('putEntry');
    await user.type(screen.getByLabelText('Name'), ' and water');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn\'t save "Rent and water". Nothing was changed.');
    expect(screen.getByLabelText('Name')).toHaveValue('Rent and water');

    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Rent and water')).toBeInTheDocument();
  });

  it('says so for a new category, keeping its name in the field', async () => {
    const user = await openApp('#/settings');
    failOnce('putCategory');
    await user.type(screen.getByLabelText('New category name'), 'Pets');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn\'t add "Pets". Nothing was changed.');
    expect(screen.getByLabelText('New category name')).toHaveValue('Pets');
  });

  it('says so when renaming a category', async () => {
    const user = await openApp('#/settings');
    failOnce('putCategory');
    await user.click(screen.getAllByRole('button', { name: 'Rename' })[0]);
    await user.type(screen.getByLabelText('New name for Food'), 's');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn\'t rename "Food". Nothing was changed.');
    expect(screen.getByLabelText('New name for Food')).toHaveValue('Foods');
  });

  it('says so when deleting a category, until a delete works', async () => {
    const user = await openApp('#/settings');
    failOnce('deleteCategory');
    await user.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    // In the row that was tapped: the end of a long list could be off screen.
    const row = screen.getByText('Food').closest('li')!;
    expect(await within(row).findByRole('alert')).toHaveTextContent('Couldn\'t delete "Food". Nothing was changed.');

    await user.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    expect(await screen.findByText('Deleted "Food"')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says so when a backup cannot be restored, and leaves the data alone', async () => {
    await repository.putEntry(entry({}));
    const user = await openApp('#/settings');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    failOnce('replaceAll');
    const backup = JSON.stringify(createBackup({ entries: [], categories: DEFAULT_CATEGORIES }, 'NOW'));
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await user.upload(input, new File([backup], 'backup.json', { type: 'application/json' }));
    expect(await screen.findByText(/Couldn't restore backup.json. Nothing was changed./)).toBeInTheDocument();
    expect(await repository.listEntries()).toHaveLength(1);
  });

  it('says so when the sample data cannot be loaded or removed', async () => {
    const user = await openApp('#/');
    failOnce('restoreMissing');
    await user.click(screen.getByRole('button', { name: 'Try with sample data' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the sample data. Nothing was changed.");

    await user.click(screen.getByRole('button', { name: 'Try with sample data' }));
    failOnce('deleteEntries');
    await user.click(await screen.findByRole('button', { name: 'Remove it' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't remove the sample data. Nothing was changed.");
  });

  it('says so when the demo link cannot load the sample data, and the button still can', async () => {
    failOnce('restoreMissing');
    const user = await openApp('#/list?sample');
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the sample data. Nothing was changed.");
    expect(window.location.hash).toBe('#/');

    await user.click(screen.getByRole('button', { name: 'Try with sample data' }));
    expect(await screen.findByText("You're looking at sample data.")).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('scrolls to the message when an entry is saved with Enter', async () => {
    await repository.putEntry(entry({}));
    const shown: Element[] = [];
    // jsdom doesn't have it.
    Element.prototype.scrollIntoView = function () {
      shown.push(this);
    };
    try {
      const user = await openApp('#/entry/rent');
      failOnce('putEntry');
      await user.type(screen.getByLabelText('Name'), '{Enter}');
      expect(shown).toContain(await screen.findByRole('alert'));
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('still opens, with the right dates, when passed due dates cannot be stored', async () => {
    await repository.putEntry(entry({ nextDueDate: '2026-11-01' }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(repository, 'catchUp').mockRejectedValueOnce(full());
    await openApp('#/list');
    expect(text((await screen.findByText('Rent')).closest('a')!)).toContain('Next 1.12.2026');
  });

  it('puts the pause day of an older entry in a backup, even when it cannot be stored', async () => {
    const created = vi.fn((_blob: Blob) => 'blob:backup');
    URL.createObjectURL = created;
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await repository.putEntry(entry({ active: false, updatedAt: new Date(2026, 9, 20, 12).toISOString() }));
    vi.spyOn(repository, 'catchUp').mockRejectedValue(full());

    const user = await openApp('#/settings');
    await user.click(screen.getByRole('button', { name: 'Save backup' }));
    const saved = JSON.parse(await created.mock.calls[0][0].text());
    expect(saved.entries[0].pausedOn).toBe('2026-10-20');
  });

  it('brings a deleted entry back on the second try when the first Undo fails', async () => {
    await repository.putEntry(entry({}));
    const user = await openApp('#/entry/rent');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    failOnce('restoreMissing');
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Rent')).toBeInTheDocument();
    expect(await repository.listEntries()).toHaveLength(1);
  });
});

describe('pausing an entry', () => {
  const gym = entry({ id: 'gym', name: 'Gym', amountCents: 3900, nextDueDate: '2026-12-05', anchorDay: 5 });
  const payments = async (month: string) => {
    await openApp(`#/month?m=${month}`);
    const list = text(await screen.findByRole('region', { name: 'Payments' }));
    cleanup();
    return list;
  };
  const togglePause = async () => {
    const user = await openApp('#/entry/gym');
    await user.click(screen.getByRole('checkbox', { name: /Paused/ }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('heading', { name: 'Entries' });
  };

  it('keeps past months, and leaves the paused ones empty after it is turned back on', async () => {
    await repository.putEntry(gym);
    await togglePause();
    expect(await screen.findByText('Paused')).toBeInTheDocument();
    cleanup();
    expect(await payments('2026-10')).toContain('−39,00 €');
    expect(await payments('2026-12')).toContain('Nothing lands in December');

    vi.setSystemTime(new Date(2027, 2, 10, 10, 0));
    await openApp('#/entry/gym');
    expect(screen.getByText(/Paused on 11.11.2026/)).toBeInTheDocument();
    cleanup();
    await togglePause();
    cleanup();
    expect(await payments('2026-10')).toContain('−39,00 €');
    expect(await payments('2027-01')).toContain('Nothing lands in January');
    expect(await payments('2027-04')).toContain('−39,00 €');
  });
});

describe('saving just after midnight, before the screen has moved on', () => {
  const bill = entry({ nextDueDate: '2026-11-12', anchorDay: 12 });
  const openThenMidnight = async (stored: Entry) => {
    await repository.putEntry(stored);
    const user = await openApp('#/entry/rent');
    return { user, midnight: () => vi.setSystemTime(new Date(2026, 10, 12, 0, 0, 30)) };
  };
  const save = async (user: Awaited<ReturnType<typeof openApp>>) => {
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('heading', { name: 'Entries' });
    return (await repository.listEntries())[0];
  };

  it('pauses from the new day, keeping the payment due on it', async () => {
    const { user, midnight } = await openThenMidnight(bill);
    midnight();
    await user.click(screen.getByRole('checkbox', { name: /Paused/ }));
    const saved = await save(user);
    expect(saved.pausedOn).toBe('2026-11-12');
    expect(monthSummary([saved], 2026, 11).expenseCents).toBe(95000);
  });

  it('turns it back on from the new day, leaving out the payment of the day before', async () => {
    const yesterday = entry({ nextDueDate: '2026-11-11', anchorDay: 11, active: false, pausedOn: '2026-11-01' });
    const { user, midnight } = await openThenMidnight(yesterday);
    midnight();
    await user.click(screen.getByRole('checkbox', { name: /Paused/ }));
    expect(monthSummary([await save(user)], 2026, 11).expenseCents).toBe(0);
  });

  it('still starts a new price on the date the form showed', async () => {
    const { user, midnight } = await openThenMidnight(entry({ nextDueDate: '2026-11-11', anchorDay: 11 }));
    await user.clear(screen.getByLabelText('Amount'));
    await user.type(screen.getByLabelText('Amount'), '1000');
    expect(document.querySelector('#priceFrom')).toHaveValue('2026-11-11');
    midnight();
    expect((await save(user)).earlierPrices).toEqual([{ amountCents: 95000, until: '2026-11-11' }]);
  });
});

describe('pausing a one-time entry', () => {
  it('says it counts on its own date once it is back on', async () => {
    const tyres = { name: 'Tyres', frequency: 'one-time', nextDueDate: '2026-11-20', startDate: '2026-11-20' } as const;
    await repository.putEntry(entry({ ...tyres, active: false, pausedOn: '2026-11-10' }));
    const user = await openApp('#/entry/rent');
    await user.click(screen.getByRole('checkbox', { name: /Paused/ }));
    expect(screen.getByText('Back on. It counts on its due date.')).toBeInTheDocument();
  });
});

describe('changing a price', () => {
  /** Opens Rent (950 € on the 1st, next 1.12.2026) and types a new amount. */
  async function editAmount(amount: string) {
    const user = await openApp('#/entry/rent');
    const field = screen.getByLabelText('Amount');
    await user.clear(field);
    if (amount) await user.type(field, amount);
    return user;
  }
  const payments = async (month: string) => {
    cleanup();
    await openApp(`#/month?m=${month}`);
    return text(screen.getByRole('region', { name: 'Payments' }));
  };

  it('starts with the next payment, leaves past months alone, and can be taken back', async () => {
    await repository.putEntry(entry({}));
    let user = await editAmount('1000');
    expect(screen.getByLabelText('New amount from')).toHaveValue('2026-12-01');
    expect(screen.getByText('Payments before this stay at 950,00 €.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(text((await screen.findByText('Rent')).closest('a')!)).toContain('−1 000,00 €');

    expect(await payments('2026-11')).toContain('−950,00 €');
    expect(await payments('2026-12')).toContain('−1 000,00 €');

    // The old price is listed; removing it gives those payments the new one.
    cleanup();
    user = await openApp('#/entry/rent');
    expect(screen.queryByLabelText('New amount from')).not.toBeInTheDocument();
    expect(text(screen.getByRole('list', { name: 'Earlier prices' }))).toContain('950,00 € until 30.11.2026');
    await user.click(screen.getByRole('button', { name: /^Remove/ }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Rent');
    expect(await payments('2026-11')).toContain('−1 000,00 €');
  });

  it('does not overstate what stays the same when there were several prices', async () => {
    await repository.putEntry(entry({ amountCents: 100000, earlierPrices: [{ amountCents: 95000, until: '2026-06-01' }] }));
    await editAmount('1050');
    expect(screen.getByText('Payments before this keep their earlier prices.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New amount from'), { target: { value: '2026-03-01' } });
    expect(screen.getByText('Payments before this stay at 950,00 €. Later price changes are replaced.')).toBeInTheDocument();
  });

  it('can correct every payment instead', async () => {
    await repository.putEntry(entry({}));
    const user = await editAmount('1000');
    await user.click(screen.getByRole('radio', { name: 'All payments' }));
    expect(screen.getByText('Changes every payment, past ones too.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Rent');
    expect(await payments('2026-11')).toContain('−1 000,00 €');
  });

  it('keeps past payments when the bill is also ended before its next payment', async () => {
    await repository.putEntry(entry({}));
    const user = await editAmount('1000');
    fireEvent.change(screen.getByLabelText('New amount from'), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText('Ends (optional)'), { target: { value: '2026-11-30' } });
    expect(screen.getByRole('radio', { name: 'From a date' })).toBeChecked();
    expect(screen.getByLabelText('New amount from')).toHaveValue('2026-11-01');
    expect(screen.queryByText(/No payments are left/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New amount from'), { target: { value: '2026-11-02' } });
    expect(screen.getByText(/No payments are left from this date on, so nothing changes\./)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New amount from'), { target: { value: '2026-11-01' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Rent');
    expect(await payments('2026-10')).toContain('−950,00 €');
    expect(await payments('2026-11')).toContain('−1 000,00 €');
  });

  it('asks for a date rather than saving without one, and copes with a half-filled form', async () => {
    await repository.putEntry(entry({}));
    const user = await editAmount('1000');
    fireEvent.change(screen.getByLabelText('New amount from'), { target: { value: '' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText('Pick a date.')).toBeInTheDocument();
    expect(await repository.listEntries()).toEqual([entry({})]);

    fireEvent.change(screen.getByLabelText('Next due date'), { target: { value: '' } });
    await user.clear(screen.getByLabelText('Amount'));
    expect(screen.queryByLabelText('New amount from')).not.toBeInTheDocument();
  });

  /** Another tab saves to the shared database, and this one reloads. */
  async function otherTabSaves(changed: Entry, ready: () => void) {
    await repository.putEntry(changed);
    fireEvent.focus(window);
    await waitFor(ready);
  }
  const yearly = entry({ amountCents: 120000, frequency: 'yearly' });

  it('follows another tab in every field that was not edited here', async () => {
    await repository.putEntry(entry({ amountCents: 10000 }));
    const user = await openApp('#/entry/rent');
    await user.clear(screen.getByLabelText('Name'));
    await user.type(screen.getByLabelText('Name'), 'Flat');
    // 100 € a month becomes 1 200 € a year elsewhere: the two must not be mixed.
    await otherTabSaves(yearly, () => expect(screen.getByLabelText('How often')).toHaveValue('yearly'));
    expect(screen.getByLabelText('Amount')).toHaveValue('1200,00');
    expect(screen.getByLabelText('Name')).toHaveValue('Flat');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Flat');
    expect((await repository.listEntries())[0]).toMatchObject({ name: 'Flat', amountCents: 120000, frequency: 'yearly' });
  });

  it('keeps an edited amount together with the frequency it was typed for', async () => {
    await repository.putEntry(entry({ amountCents: 10000 }));
    const user = await editAmount('110');
    await otherTabSaves({ ...yearly, name: 'Flat' }, () => expect(screen.getByLabelText('Name')).toHaveValue('Flat'));
    expect(screen.getByLabelText('Amount')).toHaveValue('110');
    expect(screen.getByLabelText('How often')).toHaveValue('monthly');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Flat');
    expect((await repository.listEntries())[0]).toMatchObject({ amountCents: 11000, frequency: 'monthly' });
  });

  it('goes back to a date when a chosen correction would reach further than it said', async () => {
    const raised = entry({ amountCents: 100000, earlierPrices: [{ amountCents: 95000, until: '2026-10-01' }] });
    await repository.putEntry(raised);
    const user = await editAmount('1010');
    await user.click(screen.getByRole('radio', { name: 'Since 1.10.2026' }));
    expect(screen.getByRole('radio', { name: 'Since 1.10.2026' })).toBeChecked();
    await otherTabSaves(entry({ amountCents: 100000 }), () =>
      expect(screen.getByRole('radio', { name: 'All payments' })).toBeInTheDocument(),
    );
    expect(screen.getByRole('radio', { name: 'From a date' })).toBeChecked();
  });

  it('warns that a new frequency removes the earlier prices', async () => {
    await repository.putEntry(entry({ amountCents: 100000, earlierPrices: [{ amountCents: 95000, until: '2026-12-01' }] }));
    const user = await openApp('#/entry/rent');
    await user.selectOptions(screen.getByLabelText('How often'), 'quarterly');
    expect(screen.getByText(/This also changes past payments, so earlier prices are removed/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Rent');
    expect((await repository.listEntries())[0]).not.toHaveProperty('earlierPrices');
  });
});
