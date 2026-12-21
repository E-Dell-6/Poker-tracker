import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

// "Save players from your import?" Imports don't create players on their
// own any more; this dialog is where the user picks who to keep. PokerNow
// opponents start ticked (usually people you know), ACR ones don't.

const api = vi.hoisted(() => ({ getPlayerReview: vi.fn(), savePlayerReview: vi.fn() }));
vi.mock('../src/api/imports', () => api);
vi.mock('../src/context/ImportContext', () => ({ useImport: () => ({ uploadStatus: null }) }));

const { PlayerReviewDialog } = await import('../src/components/PlayerReviewDialog.jsx');

const REVIEW = {
  jobIds: ['job-1'],
  players: [
    { key: 'grinder99', name: 'Grinder99', hands: 412, sources: ['ACR'] },
    { key: 'aaron', name: 'aaron', hands: 37, sources: ['POKERNOW'] },
    { key: 'fishy', name: 'Fishy', hands: 1, sources: ['ACR'] },
  ],
};

const renderDialog = () => render(<MemoryRouter><PlayerReviewDialog /></MemoryRouter>);
const box = (name) => screen.getByRole('checkbox', { name: new RegExp(name) });

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  api.getPlayerReview.mockResolvedValue(REVIEW);
  api.savePlayerReview.mockResolvedValue({ saved: 1 });
});

describe('PlayerReviewDialog', () => {
  it('starts with PokerNow players ticked and ACR players unticked', async () => {
    renderDialog();
    await screen.findByRole('dialog', { name: /save players from your import/i });

    expect(box('aaron')).toBeChecked();
    expect(box('Grinder99')).not.toBeChecked();
    expect(box('Fishy')).not.toBeChecked();
    expect(screen.getByText('1 of 3 selected')).toBeInTheDocument();
    expect(within(box('Grinder99').closest('label')).getByText('412 hands')).toBeInTheDocument();
    expect(within(box('Fishy').closest('label')).getByText('1 hand')).toBeInTheDocument();
  });

  it('saves exactly the ticked players and closes', async () => {
    const user = userEvent.setup();
    renderDialog();
    await screen.findByRole('dialog');

    await user.click(box('Grinder99'));
    await user.click(screen.getByRole('button', { name: 'Save 2 players' }));

    expect(api.savePlayerReview).toHaveBeenCalledWith(['job-1'], expect.arrayContaining(['aaron', 'grinder99']));
    expect(api.savePlayerReview.mock.calls[0][1]).toHaveLength(2);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('select all only ticks the players the search shows', async () => {
    const user = userEvent.setup();
    renderDialog();
    await screen.findByRole('dialog');

    await user.type(screen.getByRole('searchbox', { name: 'Search players' }), 'fish');
    expect(screen.queryByRole('checkbox', { name: /Grinder99/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    await user.clear(screen.getByRole('searchbox', { name: 'Search players' }));

    expect(box('Fishy')).toBeChecked();
    expect(box('Grinder99')).not.toBeChecked();
    expect(box('aaron')).toBeChecked();
  });

  it('skip all saves nobody', async () => {
    const user = userEvent.setup();
    renderDialog();
    await screen.findByRole('dialog');

    await user.click(screen.getByRole('button', { name: 'Skip all' }));
    expect(api.savePlayerReview).toHaveBeenCalledWith(['job-1'], []);
  });

  it('can\'t save with nothing ticked', async () => {
    const user = userEvent.setup();
    renderDialog();
    await screen.findByRole('dialog');

    await user.click(box('aaron'));
    expect(screen.getByRole('button', { name: 'Save 0 players' })).toBeDisabled();
  });

  it('"Decide later" hides the review for the rest of the session', async () => {
    const user = userEvent.setup();
    const { unmount } = renderDialog();
    await screen.findByRole('dialog');

    await user.click(screen.getByRole('button', { name: 'Decide later' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(api.savePlayerReview).not.toHaveBeenCalled();

    unmount();
    renderDialog();
    await waitFor(() => expect(api.getPlayerReview).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a newer import still asks after "Decide later"', async () => {
    sessionStorage.setItem('pf:playerReviewDeferred', 'job-1');
    api.getPlayerReview.mockResolvedValue({ ...REVIEW, jobIds: ['job-1', 'job-2'] });
    renderDialog();
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('shows the error and stays open if saving fails', async () => {
    const user = userEvent.setup();
    api.savePlayerReview.mockRejectedValue(new Error('Could not save players'));
    renderDialog();
    await screen.findByRole('dialog');

    await user.click(screen.getByRole('button', { name: 'Save 1 player' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save players');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('renders nothing when there is nothing to review', async () => {
    api.getPlayerReview.mockResolvedValue(null);
    renderDialog();
    await waitFor(() => expect(api.getPlayerReview).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
