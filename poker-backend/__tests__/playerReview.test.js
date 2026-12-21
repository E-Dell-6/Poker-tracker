import { describe, it, expect, vi, beforeEach } from 'vitest';

// The "which new players do you want to save?" review. Pins the rules:
// who gets listed (unlinked opponents only, never hero/sitting-out, never
// GGPoker), how they're grouped and sorted, that only names actually in
// the import can be saved, and that answering - saving or skipping -
// marks the imports reviewed exactly once.

const lean = (value) => ({ select: () => ({ lean: async () => value }) });

const mockSession = { find: vi.fn(), collection: { updateMany: vi.fn() } };
const mockPerson = { findOne: vi.fn(), create: vi.fn() };
const mockImportJob = { find: vi.fn(), updateMany: vi.fn() };
const mockRecompute = vi.fn();

vi.mock('../model/Session.js', () => ({ default: mockSession }));
vi.mock('../model/People.js', () => ({ default: mockPerson }));
vi.mock('../model/ImportJob.js', () => ({ default: mockImportJob }));
vi.mock('../services/statsService.js', () => ({ recomputeStatsForPersonIds: mockRecompute }));

const { findUnsavedPlayers, getPlayerReview, savePlayerReview } = await import('../services/playerReview.js');

const USER = '64b000000000000000000001';
const SESSION_A = '64b0000000000000000000aa';
const SESSION_OLD = '64b0000000000000000000bb';
const JOB = '64b0000000000000000000cc';

const seat = (name, extra = {}) => ({ name, ...extra });
const session = (_id, source, ...hands) => ({ _id, source, hands: hands.map(players => ({ players })) });

const importSession = session(SESSION_A, 'ACR',
  [seat('Me', { isHero: true }), seat('Stranger'), seat('Known', { personId: 'p-known' })],
  [seat('Me', { isHero: true }), seat('stranger'), seat('Idle', { isSittingOut: true })],
  [seat('Me', { isHero: true }), seat('Friend'), seat('Stranger')],
);
const pokerNowSession = session('64b0000000000000000000dd', 'POKERNOW', [seat('Friend')]);

beforeEach(() => {
  vi.clearAllMocks();
  mockImportJob.find.mockReturnValue(lean([{ _id: JOB, files: [{ sessionId: SESSION_A }] }]));
  mockImportJob.updateMany.mockResolvedValue({});
  mockPerson.findOne.mockReturnValue({ collation: () => ({ select: () => ({ lean: async () => null }) }) });
  mockPerson.create.mockImplementation(async ({ name }) => ({ _id: `p-${name.toLowerCase()}` }));
  mockSession.collection.updateMany.mockResolvedValue({});
});

describe('findUnsavedPlayers', () => {
  it('lists unlinked opponents once per name, most hands first, with their sites', async () => {
    mockSession.find.mockReturnValue(lean([importSession, pokerNowSession]));
    const players = await findUnsavedPlayers(USER, [SESSION_A]);

    expect(players).toEqual([
      // "Stranger" and "stranger" are one player; first-seen casing shown.
      { key: 'stranger', name: 'Stranger', hands: 3, sources: ['ACR'] },
      { key: 'friend', name: 'Friend', hands: 2, sources: ['ACR', 'POKERNOW'] },
    ]);
  });

  it('only asks Mongo for ACR and PokerNow sessions', async () => {
    mockSession.find.mockReturnValue(lean([]));
    await findUnsavedPlayers(USER, [SESSION_A]);
    expect(mockSession.find.mock.calls[0][0].source).toEqual({ $in: ['ACR', 'POKERNOW'] });
  });

  it('asks nothing when there are no sessions', async () => {
    expect(await findUnsavedPlayers(USER, [])).toEqual([]);
    expect(mockSession.find).not.toHaveBeenCalled();
  });
});

describe('getPlayerReview', () => {
  it('returns the pending imports and their unsaved players', async () => {
    mockSession.find.mockReturnValue(lean([importSession]));
    const review = await getPlayerReview(USER);
    expect(review.jobIds).toEqual([JOB]);
    expect(review.players.map(p => p.key)).toEqual(['stranger', 'friend']);
  });

  it('closes an import whose opponents all got linked since, instead of asking', async () => {
    mockSession.find.mockReturnValue(lean([session(SESSION_A, 'ACR', [seat('Known', { personId: 'p1' })])]));
    expect(await getPlayerReview(USER)).toBeNull();
    expect(mockImportJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER }),
      { $set: { playerReview: 'done' } }
    );
  });

  it('returns null without scanning sessions when nothing is pending', async () => {
    mockImportJob.find.mockReturnValue(lean([]));
    expect(await getPlayerReview(USER)).toBeNull();
    expect(mockSession.find).not.toHaveBeenCalled();
  });
});

describe('savePlayerReview', () => {
  it('creates only chosen names that are in the import, links them, and computes their stats', async () => {
    const olderImport = session(SESSION_OLD, 'ACR', [seat('STRANGER')]);
    mockSession.find
      .mockReturnValueOnce(lean([importSession]))                 // the import's unsaved players
      .mockReturnValueOnce(lean([importSession, olderImport]));   // every seat to link

    const result = await savePlayerReview(USER, { jobIds: [JOB], keys: ['STRANGER', 'not-in-import'] });

    expect(result).toEqual({ saved: 1 });
    expect(mockPerson.create).toHaveBeenCalledTimes(1);
    expect(mockPerson.create).toHaveBeenCalledWith({ userId: USER, name: 'Stranger' });

    // One update, covering the older import too, matching every spelling.
    expect(mockSession.collection.updateMany).toHaveBeenCalledTimes(1);
    const [filter, update, options] = mockSession.collection.updateMany.mock.calls[0];
    expect(filter._id.$in.map(String).sort()).toEqual([SESSION_A, SESSION_OLD].sort());
    expect(update).toEqual({ $set: { 'hands.$[].players.$[seat].personId': 'p-stranger' } });
    expect(options.arrayFilters[0]['seat.name'].$in.sort()).toEqual(['STRANGER', 'Stranger', 'stranger'].sort());
    expect(options.arrayFilters[0]['seat.personId']).toBeNull();

    expect(mockRecompute).toHaveBeenCalledWith(USER, new Set(['p-stranger']), false);
    expect(mockImportJob.updateMany).toHaveBeenCalledWith(expect.anything(), { $set: { playerReview: 'done' } });
  });

  it('reuses a player the user already has under another casing', async () => {
    mockSession.find.mockReturnValueOnce(lean([importSession])).mockReturnValueOnce(lean([importSession]));
    mockPerson.findOne.mockReturnValue({ collation: () => ({ select: () => ({ lean: async () => ({ _id: 'p-old' }) }) }) });

    await savePlayerReview(USER, { jobIds: [JOB], keys: ['friend'] });

    expect(mockPerson.create).not.toHaveBeenCalled();
    expect(mockSession.collection.updateMany.mock.calls[0][1]).toEqual({ $set: { 'hands.$[].players.$[seat].personId': 'p-old' } });
  });

  it('skip-all creates nothing and marks the import reviewed', async () => {
    const result = await savePlayerReview(USER, { jobIds: [JOB], keys: [] });

    expect(result).toEqual({ saved: 0 });
    expect(mockSession.find).not.toHaveBeenCalled();
    expect(mockPerson.create).not.toHaveBeenCalled();
    expect(mockRecompute).not.toHaveBeenCalled();
    expect(mockImportJob.updateMany).toHaveBeenCalledTimes(1);
  });

  it('does nothing for an import that was already answered (another tab)', async () => {
    mockImportJob.find.mockReturnValue(lean([]));
    expect(await savePlayerReview(USER, { jobIds: [JOB], keys: ['stranger'] })).toEqual({ saved: 0 });
    expect(mockPerson.create).not.toHaveBeenCalled();
    expect(mockImportJob.updateMany).not.toHaveBeenCalled();
  });
});
