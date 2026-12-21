import { describe, it, expect, vi, beforeEach } from 'vitest';

// The resolver links imported seats to the user's EXISTING players and
// never creates one - new opponents are the player review's job
// (services/playerReview.js). What matters: the same case-insensitive
// matching and skip rules as before, one query per job rather than per
// seat, and a cap on unknown names that a junk file can't slip past.

const mockPerson = {
  find: vi.fn(),
  insertMany: vi.fn(),
  create: vi.fn(),
};

vi.mock('../model/People.js', () => ({ default: mockPerson }));

const { createPersonResolver } = await import('../services/personResolver.js');
const { QUOTA } = await import('../config/limits.js');

function stubExisting(names) {
  mockPerson.find.mockReturnValue({
    select: () => ({ lean: async () => names.map(n => ({ _id: `existing-${n.toLowerCase()}`, name: n })) }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  stubExisting([]);
});

const hand = (...players) => ({ players });

describe('createPersonResolver', () => {
  it('loads the user\'s people exactly once, no matter how many files it handles', async () => {
    stubExisting(['Alice']);
    const resolver = await createPersonResolver('u1');
    await resolver.attach([hand({ name: 'Alice' })]);
    await resolver.attach([hand({ name: 'Bob' })]);
    await resolver.attach([hand({ name: 'Alice' })]);

    // One find for the whole job - this is the N+1 removal.
    expect(mockPerson.find).toHaveBeenCalledTimes(1);
  });

  it('never creates a player: new names are left unlinked for the review', async () => {
    const resolver = await createPersonResolver('u1');
    const h = hand({ name: 'Stranger' }, { name: 'Grinder99' });
    await resolver.attach([h]);

    expect(mockPerson.insertMany).not.toHaveBeenCalled();
    expect(mockPerson.create).not.toHaveBeenCalled();
    expect(h.players[0].personId).toBeUndefined();
    expect(h.players[1].personId).toBeUndefined();
  });

  it('matches existing people case-insensitively', async () => {
    stubExisting(['AlexSexy']);
    const resolver = await createPersonResolver('u1');
    const hands = [hand({ name: 'alexsexy' }), hand({ name: 'ALEXSEXY' }), hand({ name: '  AlexSexy  ' })];
    await resolver.attach(hands);

    for (const h of hands) {
      expect(h.players[0].personId).toBe('existing-alexsexy');
    }
    expect(resolver.unknownCount).toBe(0);
  });

  it('counts each unknown name once across files, whatever its casing', async () => {
    const resolver = await createPersonResolver('u1');
    await resolver.attach([hand({ name: 'Villain' }), hand({ name: 'villain' })]);
    await resolver.attach(Array.from({ length: 50 }, () => hand({ name: 'VILLAIN' })));
    await resolver.attach([hand({ name: 'Other' })]);

    expect(resolver.unknownCount).toBe(2);
  });

  it('skips hero, sitting-out, and already-linked players', async () => {
    stubExisting(['Hero', 'Idle']);
    const resolver = await createPersonResolver('u1');
    const h = hand(
      { name: 'Hero', isHero: true },
      { name: 'Idle', isSittingOut: true },
      { name: 'Relinked', personId: 'manually-set' },
      { name: 'Fresh' },
    );
    await resolver.attach([h]);

    // Even with a same-named player saved, hero and sitting-out seats stay unlinked.
    expect(h.players[0].personId).toBeUndefined();
    expect(h.players[1].personId).toBeUndefined();
    // A manual re-link must never be clobbered by a re-import.
    expect(h.players[2].personId).toBe('manually-set');
    expect(h.players[3].personId).toBeUndefined();
    expect(resolver.unknownCount).toBe(1);
  });

  it('tolerates a hand with no players array', async () => {
    const resolver = await createPersonResolver('u1');
    await expect(resolver.attach([{}, hand({ name: 'A' })])).resolves.not.toThrow();
  });

  it('refuses a file with more unknown names than the per-job cap', async () => {
    const resolver = await createPersonResolver('u1');
    const tooMany = Array.from({ length: QUOTA.NEW_PERSONS_PER_JOB + 1 }, (_, i) => hand({ name: `p${i}` }));

    await expect(resolver.attach(tooMany)).rejects.toThrow(/over the limit/);
  });

  it('counts unknown names cumulatively across files toward the cap', async () => {
    const resolver = await createPersonResolver('u1');
    const half = Math.floor(QUOTA.NEW_PERSONS_PER_JOB / 2);
    await resolver.attach(Array.from({ length: half }, (_, i) => hand({ name: `a${i}` })));
    expect(resolver.unknownCount).toBe(half);

    // A second file pushing the running total past the cap must fail even
    // though it is individually small enough...
    await expect(
      resolver.attach(Array.from({ length: half + 5 }, (_, i) => hand({ name: `b${i}` })))
    ).rejects.toThrow(/over the limit/);

    // ...and a file that failed doesn't count, so a normal one still fits.
    expect(resolver.unknownCount).toBe(half);
    await expect(resolver.attach([hand({ name: 'c0' })])).resolves.not.toThrow();
  });

  it('prefers the first of two pre-existing rows differing only in case', async () => {
    // Nothing enforced Person uniqueness before, so this state exists in
    // real data. It must resolve deterministically.
    stubExisting(['Fish', 'FISH']);
    const resolver = await createPersonResolver('u1');
    const h = hand({ name: 'fish' });
    await resolver.attach([h]);
    expect(h.players[0].personId).toBe('existing-fish');
  });
});
