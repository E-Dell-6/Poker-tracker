import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Tag } from './ui/Tag';
import { useImport } from '../context/ImportContext';
import { getPlayerReview, savePlayerReview } from '../api/imports';
import './PlayerReviewDialog.css';

// "Which new players do you want to save?" - shown after an ACR or PokerNow
// import whose opponents include anyone not already on the Players page.
// Imports never create players on their own (services/playerReview.js on
// the backend); this is where the user picks who's worth tracking.
//
// Lives next to <ImportStatus> above the router, because an import can be
// started from several pages and can finish after the user has moved on.
// It checks the server when the page changes and when an import finishes,
// so a review left unanswered (tab closed, "Decide later") comes back.

const SITE_LABEL = { ACR: 'ACR', POKERNOW: 'PokerNow' };

// PokerNow games are usually with people you know; ACR opponents are
// mostly strangers. So PokerNow players start ticked and ACR ones don't.
const startsTicked = (player) => player.sources.includes('POKERNOW');

// "Decide later" hides a review for the rest of this browser session.
// Keyed by its imports, so a newer import still asks.
const DEFERRED_KEY = 'pf:playerReviewDeferred';
const signatureOf = (review) => review.jobIds.join(',');

export function PlayerReviewDialog() {
  const { pathname } = useLocation();
  const { uploadStatus } = useImport();
  const [review, setReview] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  // Which review is on screen, so a re-check that returns the same one
  // (every page change re-checks) keeps the user's ticks.
  const shownRef = useRef(null);

  useEffect(() => {
    if (pathname === '/login') return undefined;
    let cancelled = false;
    getPlayerReview().then((next) => {
      if (cancelled) return;
      if (!next || sessionStorage.getItem(DEFERRED_KEY) === signatureOf(next)) {
        shownRef.current = null;
        setReview(null);
        return;
      }
      if (shownRef.current === signatureOf(next)) return;
      shownRef.current = signatureOf(next);
      setReview(next);
      setSelected(new Set(next.players.filter(startsTicked).map((p) => p.key)));
      setQuery('');
      setError(null);
    });
    return () => { cancelled = true; };
  }, [pathname, uploadStatus]);

  const visible = useMemo(() => {
    if (!review) return [];
    const q = query.trim().toLowerCase();
    return q ? review.players.filter((p) => p.name.toLowerCase().includes(q)) : review.players;
  }, [review, query]);

  if (!review) return null;

  const toggle = (key) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  // Applies to what the search shows, so "search, then select all" works.
  const setVisible = (on) => setSelected((prev) => {
    const next = new Set(prev);
    for (const p of visible) {
      if (on) next.add(p.key); else next.delete(p.key);
    }
    return next;
  });

  const close = () => {
    shownRef.current = null;
    setReview(null);
  };

  const decideLater = () => {
    sessionStorage.setItem(DEFERRED_KEY, signatureOf(review));
    close();
  };

  const submit = async (keys) => {
    setSaving(true);
    setError(null);
    try {
      await savePlayerReview(review.jobIds, keys);
      close();
    } catch (err) {
      setError(err.message || 'Could not save players. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const count = selected.size;
  const total = review.players.length;

  return (
    <Modal
      open
      onClose={decideLater}
      dismissible={!saving}
      size="lg"
      className="player-review"
      title="Save players from your import?"
      description="Ticked players are added to your Players page and linked to their hands. Everyone's hands are imported either way."
      footer={(
        <>
          <Button variant="ghost" onClick={decideLater} disabled={saving}>Decide later</Button>
          <Button onClick={() => submit([])} disabled={saving}>Skip all</Button>
          <Button
            variant="primary"
            onClick={() => submit([...selected])}
            disabled={count === 0}
            loading={saving}
          >
            {count === 1 ? 'Save 1 player' : `Save ${count} players`}
          </Button>
        </>
      )}
    >
      <div className="player-review-tools">
        <Input
          icon={Search}
          type="search"
          placeholder="Search players"
          aria-label="Search players"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-autofocus
        />
        <div className="player-review-bulk">
          <span className="player-review-count" aria-live="polite">{count} of {total} selected</span>
          <Button variant="ghost" size="sm" onClick={() => setVisible(true)}>Select all</Button>
          <Button variant="ghost" size="sm" onClick={() => setVisible(false)}>Clear</Button>
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="player-review-empty">No players match “{query}”.</p>
      ) : (
        <ul className="player-review-list">
          {visible.map((player) => (
            <li key={player.key}>
              <label className="player-review-row">
                <input
                  type="checkbox"
                  checked={selected.has(player.key)}
                  onChange={() => toggle(player.key)}
                />
                <span className="player-review-name">{player.name}</span>
                <span className="player-review-sites">
                  {player.sources.map((s) => <Tag key={s}>{SITE_LABEL[s] ?? s}</Tag>)}
                </span>
                <span className="player-review-hands">
                  {player.hands.toLocaleString()} {player.hands === 1 ? 'hand' : 'hands'}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}

      {error && <p className="player-review-error" role="alert">{error}</p>}
    </Modal>
  );
}

export default PlayerReviewDialog;
