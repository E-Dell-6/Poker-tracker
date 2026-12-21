import Person from '../model/People.js';
import { QUOTA } from '../config/limits.js';

// Links imported seats to the user's EXISTING players. It never creates
// one: which new opponents become players is the user's choice, made after
// the import in the "save players" review (services/playerReview.js).
// Their hands are imported either way, with personId left unset.
//
// Loads the user's Person set once per JOB (not per file) into a Map, so
// linking a 20k-hand folder costs one query rather than one per seat.
// mongod runs on the same 1-2 cores as Node here, so per-seat lookups
// weren't just latency, they were CPU stolen from serving requests.
//
// Matching is keyed on name.trim().toLowerCase(), so "AlexSexy" and
// "alexsexy" from different exports resolve to one Person. Players that
// are sitting out, are the hero, or already carry a personId are left
// untouched, so a manual re-link is never clobbered by a re-import.

export function keyOf(name) {
  return String(name).trim().toLowerCase();
}

export async function createPersonResolver(userId) {
  const existing = await Person.find({ userId }).select('name').lean();

  const byKey = new Map();
  for (const person of existing) {
    // A pre-existing collection can already hold two casings of the same
    // name (nothing enforced uniqueness before). Keep the first, so the
    // choice is deterministic.
    const key = keyOf(person.name);
    if (!byKey.has(key)) byKey.set(key, person._id);
  }

  // Distinct names seen this job that matched no existing player.
  const unknownKeys = new Set();

  return {
    get unknownCount() { return unknownKeys.size; },

    // Mutates `hands` in place, setting player.personId where the name
    // matches an existing player. Call once per file - the Map and the
    // unknown-name tally persist across calls, which is the whole point.
    async attach(hands) {
      const fileUnknown = new Set();
      for (const hand of hands) {
        for (const player of hand.players || []) {
          if (player.isSittingOut || player.isHero || player.personId) continue;
          if (player.name == null) continue;
          const key = keyOf(player.name);
          const id = byKey.get(key);
          if (id) player.personId = id;
          else if (!unknownKeys.has(key)) fileUnknown.add(key);
        }
      }

      // No player is created here any more, but a file with thousands of
      // distinct names is still almost certainly not a real hand history
      // (or a parser misread), and it would flood the review list. The
      // file that would cross the cap fails without counting toward it.
      const total = unknownKeys.size + fileUnknown.size;
      if (total > QUOTA.NEW_PERSONS_PER_JOB) {
        throw new Error(
          `This import contains ${total} unknown players, ` +
          `over the limit of ${QUOTA.NEW_PERSONS_PER_JOB}. This usually means the file ` +
          `isn't a hand history, or player names weren't parsed correctly.`
        );
      }
      fileUnknown.forEach(key => unknownKeys.add(key));
    },
  };
}
