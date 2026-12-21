import mongoose from 'mongoose';
import Session from '../model/Session.js';
import Person from '../model/People.js';
import ImportJob from '../model/ImportJob.js';
import { keyOf } from './personResolver.js';
import { recomputeStatsForPersonIds } from './statsService.js';

// "Which new players do you want to save?"
//
// Imports only link seats to players the user already has
// (personResolver.js). Every other opponent is imported with no personId,
// and the job is marked playerReview: 'pending'. This module lists those
// opponents and saves the ones the user picks: it creates each player,
// links them to their seats in all of the user's ACR/PokerNow hands (not
// just this import's), then computes their stats.
//
// Everything is derived from the saved hands rather than remembered from
// the import, so a job resumed after a restart reviews the same way.

// Sites whose opponents carry real, persistent names. The GGPoker parser
// replaces opponents with per-hand seat labels (handImportPipeline.js),
// so there's nobody there to save.
export const REVIEWABLE_SOURCES = ['ACR', 'POKERNOW'];

// Only what the review reads: the hands themselves are large.
const SEAT_FIELDS = {
  source: 1,
  'hands.players.name': 1,
  'hands.players.personId': 1,
  'hands.players.isHero': 1,
  'hands.players.isSittingOut': 1,
};

// Seats an opponent was in that no player is linked to.
function* unlinkedSeats(session) {
  for (const hand of session.hands || []) {
    for (const seat of hand.players || []) {
      if (seat.isHero || seat.isSittingOut || seat.personId) continue;
      if (seat.name == null || !String(seat.name).trim()) continue;
      yield seat;
    }
  }
}

/**
 * The unlinked opponents in these sessions, one entry per name (matched
 * case-insensitively, first-seen casing shown), most hands first.
 * `key` is what the client sends back to choose a player.
 */
export async function findUnsavedPlayers(userId, sessionIds) {
  if (sessionIds.length === 0) return [];
  const sessions = await Session.find({
    _id: { $in: sessionIds },
    userId,
    source: { $in: REVIEWABLE_SOURCES },
  }).select(SEAT_FIELDS).lean();

  const byKey = new Map();
  for (const session of sessions) {
    for (const seat of unlinkedSeats(session)) {
      const key = keyOf(seat.name);
      let entry = byKey.get(key);
      if (!entry) {
        entry = { key, name: String(seat.name).trim(), hands: 0, sources: new Set() };
        byKey.set(key, entry);
      }
      entry.hands += 1;
      entry.sources.add(session.source);
    }
  }

  return [...byKey.values()]
    .map(entry => ({ ...entry, sources: [...entry.sources].sort() }))
    .sort((a, b) => b.hands - a.hands || a.key.localeCompare(b.key));
}

const sessionIdsOf = (jobs) =>
  jobs.flatMap(job => (job.files || []).map(file => file.sessionId).filter(Boolean));

const markReviewed = (userId, jobs) =>
  ImportJob.updateMany(
    { _id: { $in: jobs.map(job => job._id) }, userId },
    { $set: { playerReview: 'done' } }
  );

/**
 * Everything waiting for review, across all of the user's pending imports
 * (one dialog, not one per import), or null when there's nothing to ask.
 */
export async function getPlayerReview(userId) {
  const jobs = await ImportJob.find({ userId, playerReview: 'pending' })
    .select('_id files.sessionId')
    .lean();
  if (jobs.length === 0) return null;

  const players = await findUnsavedPlayers(userId, sessionIdsOf(jobs));
  if (players.length === 0) {
    // Every opponent got linked some other way since (an earlier review
    // saved them, say), so there's nothing left to ask about.
    await markReviewed(userId, jobs);
    return null;
  }
  return { jobIds: jobs.map(job => job._id), players };
}

// For each wanted name: every one of the user's reviewable sessions with
// an unlinked seat of that name, and the exact spellings used there. The
// update below matches those spellings exactly, which an index-free
// case-insensitive regex per name couldn't do in one pass.
async function seatsByKey(userId, wantedKeys) {
  const sessions = await Session.find({ userId, source: { $in: REVIEWABLE_SOURCES } })
    .select(SEAT_FIELDS)
    .lean();

  const byKey = new Map();
  for (const session of sessions) {
    for (const seat of unlinkedSeats(session)) {
      const key = keyOf(seat.name);
      if (!wantedKeys.has(key)) continue;
      let entry = byKey.get(key);
      if (!entry) {
        entry = { sessionIds: new Set(), spellings: new Set() };
        byKey.set(key, entry);
      }
      entry.sessionIds.add(String(session._id));
      entry.spellings.add(seat.name);
    }
  }
  return byKey;
}

// Uses the case-insensitive (userId, name) index on Person, so a player
// the user already has under another casing is reused, not duplicated.
async function findOrCreatePlayer(userId, name) {
  const existing = await Person.findOne({ userId, name })
    .collation({ locale: 'en', strength: 2 })
    .select('_id')
    .lean();
  if (existing) return existing._id;
  const created = await Person.create({ userId, name });
  return created._id;
}

/**
 * Saves the chosen players (`keys`, from getPlayerReview) and marks the
 * jobs reviewed. An empty `keys` is "skip them all". Only names that are
 * actually unsaved in these imports can be created this way; anything
 * else in `keys` is ignored.
 */
export async function savePlayerReview(userId, { jobIds, keys }) {
  const jobs = await ImportJob.find({ _id: { $in: jobIds }, userId, playerReview: 'pending' })
    .select('_id files.sessionId')
    .lean();
  // Already answered, e.g. in another tab.
  if (jobs.length === 0) return { saved: 0 };

  const wanted = new Set(keys.map(keyOf));
  const chosen = wanted.size === 0
    ? []
    : (await findUnsavedPlayers(userId, sessionIdsOf(jobs))).filter(p => wanted.has(p.key));

  const personIds = [];
  if (chosen.length > 0) {
    const seats = await seatsByKey(userId, new Set(chosen.map(p => p.key)));
    const userObjectId = new mongoose.Types.ObjectId(String(userId));

    for (const player of chosen) {
      const personId = await findOrCreatePlayer(userId, player.name);
      personIds.push(personId);

      const target = seats.get(player.key);
      if (!target) continue;
      // Raw driver, so the arrayFilters reach Mongo exactly as written.
      await Session.collection.updateMany(
        {
          _id: { $in: [...target.sessionIds].map(id => new mongoose.Types.ObjectId(id)) },
          userId: userObjectId,
        },
        { $set: { 'hands.$[].players.$[seat].personId': personId } },
        {
          arrayFilters: [{
            'seat.name': { $in: [...target.spellings] },
            'seat.personId': null,
            'seat.isHero': { $ne: true },
            'seat.isSittingOut': { $ne: true },
          }],
        }
      );
    }

    await recomputeStatsForPersonIds(userId, new Set(personIds.map(String)), false);
  }

  await markReviewed(userId, jobs);
  return { saved: personIds.length };
}
