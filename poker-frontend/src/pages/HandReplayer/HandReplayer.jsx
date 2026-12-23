import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AlertTriangle, X, Link2, Check, ChevronLeft, ChevronRight, Eye, ArrowLeft, StickyNote, Star } from "lucide-react";
import "./HandReplayer.css";

import PokerTable from "./PokerTable";
import PlayerSeat from "./PlayerSeat";
import ShareMenu from "./ShareMenu";
import Controller from "../../components/Controller";

import { getSharedHand, createShareLink, deleteShareLink } from "../../api/share";
import { updateHandNotes } from "../../api/sessions";
import { getFavourites, toggleFavourite } from "../../api/favourites";
import { getSeatStyle, getDealerButtonStyle, isDealerButtonAboveSeat, reorderPlayersForDisplay } from "../../utils/getSeatStyle";
import { formatAmount, formatSignedAmount } from "../../utils/formatMoney";
import { PublicHandViewerSkeleton } from "./PublicHandViewerSkeleton";
import { HandleStars } from "../../components/HandleStars";

// Matches SessionLog.jsx's own local copy of this same helper (no shared
// home for it yet) - renders hole cards as compact suit-colored text
// (e.g. "A♠") instead of image card graphics, so this panel's hand rows
// read like the rest of the app's hand summaries.
const SUIT_SYMBOLS = { s: "♠", h: "♥", d: "♦", c: "♣" };
const cardLabel = (card) => `${card.slice(0, -1)}${SUIT_SYMBOLS[card.slice(-1)] || card.slice(-1)}`;
const isRedCard = (card) => "hd".includes(card.slice(-1));

function getHandProfit(hand) {
  const hero = hand.players?.find((p) => p.isHero);
  if (!hero) return null;
  if (typeof hero.profitLoss === "number") return hero.profitLoss;
  const won = hand.winners?.includes(hero.name);
  if (won) return hand.finalPotSize ?? 0;
  return null;
}

const HAND_FILTERS = [
  { key: "flop",  label: "Saw Flop" },
  { key: "allin", label: "All-In"   },
  { key: "3bet",  label: "3-Bet"    },
  { key: "4bet",  label: "4-Bet"    },
  { key: "5bet",  label: "5-Bet"    },
  { key: "6bet",  label: "6-Bet"    },
];

function sawFlop(hand) {
  return hand.board?.flop?.length > 0;
}

function hadAllIn(hand) {
  if (hand.hasAllIn || hand.allIn) return true;
  const players = hand.players ?? [];
  for (const p of players) {
    if (p.winnings > 0 && p.winnings > p.stack) return true;
  }
  const actions = hand.actions ?? [];
  for (const a of actions) {
    if (a.actionType === "RAISE" || a.actionType === "CALL" || a.actionType === "BET") {
      const player = players.find(p => p.name === a.player);
      if (player && a.amount >= player.stack) return true;
    }
  }
  return false;
}

function countPreflopRaises(hand) {
  return (hand.actions ?? []).filter(
    a => a.street === "PREFLOP" && a.actionType === "RAISE"
  ).length;
}

function handMatchesFilter(hand, filter) {
  switch (filter) {
    case "flop":  return sawFlop(hand);
    case "allin": return hadAllIn(hand);
    case "3bet":  return countPreflopRaises(hand) >= 2;
    case "4bet":  return countPreflopRaises(hand) >= 3;
    case "5bet":  return countPreflopRaises(hand) >= 4;
    case "6bet":  return countPreflopRaises(hand) >= 5;
    default:      return true;
  }
}

function getAvailableFilters(hands) {
  return HAND_FILTERS.filter(f => hands.some(h => handMatchesFilter(h, f.key)));
}

export function PublicHandViewer() {
  const [hand, setHand] = useState(null);
  const [status, setStatus] = useState("loading");
  const navigate = useNavigate();

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("hand");
    if (!id) { setStatus("notfound"); return; }

    (async () => {
      try {
        const hand = await getSharedHand(id);
        if (!hand) { setStatus("notfound"); return; }
        setHand(hand);
        setStatus("found");
      } catch {
        setStatus("notfound");
      }
    })();
  }, []);

  if (status === "loading") {
    return <PublicHandViewerSkeleton />;
  }

  if (status === "notfound") {
    return (
      <div className="hand-replayer public-loading">
        <div className="public-status public-status--error">
          <AlertTriangle className="public-status-icon" size={20} />
          <span>This hand replay is no longer available or the link is invalid.</span>
        </div>
        <button className="exit-button exit-button--static" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> Back to PokerFlow
        </button>
      </div>
    );
  }

  return <HandReplayerCore hand={hand} session={null} isPublic={true} navigate={navigate} />;
}

export function HandReplayer() {
  const { state } = useLocation();
  const navigate = useNavigate();
  return (
    <HandReplayerCore
      hand={state?.hand}
      session={state?.session}
      isPublic={false}
      navigate={navigate}
    />
  );
}

// Mirrors SHARE.LINK_TTL_SECONDS in the backend's config/limits.js. The
// server is what enforces it; this is only so the person handing the link
// to someone else knows it has a shelf life.
const SHARE_LINK_TTL_DAYS = 90;

function ShareModal({ hand, session, onClose }) {
  const [shareId, setShareId] = useState(null);
  const [isShared, setIsShared] = useState(false);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [revokeLoading, setRevokeLoading] = useState(false);
  const overlayRef = useRef(null);

  useEffect(() => {
    if (!hand?._id) return;
    const saved = localStorage.getItem(`share:${hand._id}`);
    if (saved) { setShareId(saved); setIsShared(true); }
  }, [hand?._id]);

  const shareUrl = shareId ? `${window.location.origin}/hand-replay?hand=${shareId}` : null;

  const handleShare = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const id = await createShareLink(hand, session?.userId);
      localStorage.setItem(`share:${hand._id}`, id);
      setShareId(id);
      setIsShared(true);
    } catch (e) {
      console.error("Failed to share hand:", e);
      alert("Failed to create share link. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleRevoke = async () => {
    if (!shareId || revokeLoading) return;
    setRevokeLoading(true);
    try {
      await deleteShareLink(shareId, session?.userId);
      localStorage.removeItem(`share:${hand._id}`);
      setShareId(null);
      setIsShared(false);
      setCopied(false);
    } catch (e) {
      console.error("Failed to revoke share:", e);
      alert("Failed to revoke share link. Please try again.");
    } finally {
      setRevokeLoading(false);
    }
  };

  const handleCopy = () => {
    if (!shareUrl) return;
    navigator.clipboard.writeText(shareUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div
      className="share-modal-overlay"
      ref={overlayRef}
      onClick={(e) => { if (e.target === overlayRef.current) onClose(); }}
    >
      <div className="share-modal">
        <div className="share-modal-header">
          <h3 className="share-modal-title">Share Hand Replay</h3>
          <button className="share-modal-close" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="share-modal-body">
          {!isShared ? (
            <>
              <p className="share-modal-desc">
                Anyone with the link will be able to view this hand replay without logging in.
                The link stops working {SHARE_LINK_TTL_DAYS} days after you create it.
              </p>
              <button
                className="share-modal-enable-btn"
                onClick={handleShare}
                disabled={loading}
              >
                {loading ? "Creating link…" : <><Link2 size={14} /> Create share link</>}
              </button>
            </>
          ) : (
            <>
              <div className="share-modal-status">
                <span className="share-modal-status-dot" />
                <span className="share-modal-status-text">Anyone with the link can view</span>
              </div>

              <div className="share-modal-link-row">
                <a
                  className="share-modal-url"
                  href={shareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {shareUrl}
                </a>
                <button className="share-modal-copy-btn" onClick={handleCopy}>
                  {copied ? <><Check size={14} /> Copied!</> : "Copy"}
                </button>
              </div>

              <p className="share-modal-expiry">
                Expires {SHARE_LINK_TTL_DAYS} days after creation.
              </p>

              <button
                className="share-modal-revoke-btn"
                onClick={handleRevoke}
                disabled={revokeLoading}
              >
                {revokeLoading ? "Revoking…" : "Remove access"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function NotesModal({ hand, sessionId, onClose, onSaved }) {
  const [notes, setNotes] = useState(hand?.notes || "");
  const [saving, setSaving] = useState(false);
  const overlayRef = useRef(null);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const updatedHand = await updateHandNotes(sessionId, hand._id, notes);
      onSaved(updatedHand.notes ?? notes);
      onClose();
    } catch (e) {
      console.error("Failed to save hand notes:", e);
      alert("Failed to save notes. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="notes-modal-overlay"
      ref={overlayRef}
      onClick={(e) => { if (e.target === overlayRef.current) onClose(); }}
    >
      <div className="notes-modal">
        <div className="notes-modal-header">
          <h3 className="notes-modal-title">Hand Notes</h3>
          <button className="notes-modal-close" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="notes-modal-body">
          <textarea
            className="notes-textarea"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Add notes about this hand..."
            rows={6}
            autoFocus
          />
          <div className="notes-actions">
            <button className="cancel-notes-btn" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button className="save-notes-btn" onClick={handleSave} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function HandReplayerCore({ hand, session, isPublic, navigate }) {
  // Where the replay was last moved to. Read it through `actionIndex`
  // (below), which never sits before the blinds are in.
  const [requestedIndex, setActionIndex] = useState(0);
  const [historyCollapse, setHistoryCollapse] = useState(true);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showNotesModal, setShowNotesModal] = useState(false);
  const [currentHandNotes, setCurrentHandNotes] = useState(hand?.notes || "");
  const [activeFilter, setActiveFilter] = useState(null);

  const allHands = session?.hands ?? [];
  const visibleHands = activeFilter
    ? allHands.filter(h => handMatchesFilter(h, activeFilter))
    : allHands;
  const currentVisibleIdx = visibleHands.findIndex(h => h._id === hand?._id);
  const prevVisibleHand = currentVisibleIdx > 0 ? visibleHands[currentVisibleIdx - 1] : null;
  const nextVisibleHand = currentVisibleIdx !== -1 && currentVisibleIdx < visibleHands.length - 1
    ? visibleHands[currentVisibleIdx + 1]
    : null;


  const [isHandShared, setIsHandShared] = useState(false);
  useEffect(() => {
    if (!hand?._id) return;
    setIsHandShared(Boolean(localStorage.getItem(`share:${hand._id}`)));
    setShowShareModal(false);
    setShowNotesModal(false);
    setCurrentHandNotes(hand.notes || "");
    setActionIndex(0);
  }, [hand?._id]);

  const [favouriteHandIds, setFavouriteHandIds] = useState(new Set());
  useEffect(() => {
    if (isPublic) return;
    getFavourites()
      .then((favourites) => {
        const ids = favourites.map((h) => (typeof h === "string" ? h : h._id));
        setFavouriteHandIds(new Set(ids));
      })
      .catch((err) => console.error("Failed to fetch favourites:", err));
  }, [isPublic]);

  const handleFavouriteToggle = (handId, isFavourited) => {
    setFavouriteHandIds((prev) => {
      const next = new Set(prev);
      if (isFavourited) next.add(handId);
      else next.delete(handId);
      return next;
    });
  };

  const isCurrentHandStarred = favouriteHandIds.has(hand?._id);
  const handleCurrentHandStarToggle = async () => {
    if (!hand?._id) return;
    const newStatus = !isCurrentHandStarred;
    handleFavouriteToggle(hand._id, newStatus);
    try {
      const data = await toggleFavourite(hand._id);
      handleFavouriteToggle(hand._id, data.isFavorited);
    } catch (err) {
      console.error("Failed to star hand:", err);
      handleFavouriteToggle(hand._id, !newStatus);
    }
  };

  const actions = hand?.actions || [];

  const actionsWithReveals = useMemo(() => {
    const augmented = [];
    let lastStreet = "PREFLOP";
    actions.forEach((action) => {
      if (action.street && action.street !== lastStreet) {
        augmented.push({ actionType: "reveal", street: action.street, revealStreet: action.street });
        lastStreet = action.street;
      }
      augmented.push(action);
    });
    return augmented;
  }, [actions]);

  const initialIndex = useMemo(() => {
    const idx = actionsWithReveals.findIndex(
      (a) => a.actionType !== "POST_SB" && a.actionType !== "POST_BB"
    );
    return idx === -1 ? 0 : idx;
  }, [actionsWithReveals]);

  // The blinds go in before anyone acts, so posting them is never a step of
  // its own: a hand opens with them already posted (a new hand resets
  // requestedIndex to 0, which reads as this too), and Prev stops there.
  const actionIndex = Math.max(requestedIndex, initialIndex);

  // Index within actionsWithReveals where each street begins, so the
  // controller can show real street-by-street progress instead of a raw
  // action count, and let people jump straight to a street.
  const streetStartIndex = useMemo(() => {
    const marks = { PREFLOP: initialIndex, FLOP: null, TURN: null, RIVER: null };
    actionsWithReveals.forEach((a, i) => {
      if (a.actionType === "reveal" && marks[a.revealStreet] == null) {
        marks[a.revealStreet] = i + 1; // land on the first action of that street
      }
    });
    return marks;
  }, [actionsWithReveals, initialIndex]);

  const derivedState = useMemo(() => {
    const players = JSON.parse(JSON.stringify(hand.players));
    let currentBoard = [], currentSecondBoard = [];
    let firstRunoutComplete = false, showSecondBoard = false;
    let bets = {}, folded = {}, shownPlayerHand = [];
    let maxBet = 0, checked = [];
    let pot = 0, currentStreetBets = 0;

    actionsWithReveals.slice(0, actionIndex).forEach((action) => {
      if (action.actionType === "reveal") {
        pot += currentStreetBets;
        currentStreetBets = 0; bets = {}; checked = []; maxBet = 0;
        const s = action.revealStreet;
        if (s === "FLOP") currentBoard = [...(hand.board.flop || [])];
        else if (s === "TURN") currentBoard = [...(hand.board.turn || [])];
        else if (s === "RIVER") { currentBoard = [...(hand.board.river || [])]; firstRunoutComplete = true; }
        return;
      }
      if (!action.player) return;
      const amount = Number(action.amount) || 0;
      const player = players.find((p) => p.name === action.player);
      if (!player) return;
      const previousBet = bets[action.player] || 0;

      if (action.actionType === "POST_SB" || action.actionType === "POST_BB") {
        bets[action.player] = amount; maxBet = Math.max(maxBet, amount);
        player.stack -= amount; currentStreetBets += amount; return;
      }
      if (action.actionType === "BET" || action.actionType === "RAISE") {
        const add = amount - previousBet;
        bets[action.player] = amount; maxBet = amount;
        player.stack -= add; currentStreetBets += add;
        const ci = checked.indexOf(action.player); if (ci > -1) checked.splice(ci, 1); return;
      }
      if (action.actionType === "CHECK") { checked.push(action.player); return; }
      if (action.actionType === "CALL") {
        // action.amount for a CALL is the increment the player adds this
        // action (e.g. "calls $0.16"), not a running total like BET/RAISE.
        // Their new street total is what they already had in plus this call.
        const newTotal = previousBet + amount;
        bets[action.player] = newTotal; maxBet = Math.max(maxBet, newTotal);
        player.stack -= amount; currentStreetBets += amount;
        const ci = checked.indexOf(action.player); if (ci > -1) checked.splice(ci, 1); return;
      }
      if (action.actionType === "FOLD") { folded[action.player] = true; return; }
      if (action.actionType === "SHOW_HAND") { shownPlayerHand.push(action.player); bets = {}; return; }
    });

    if (actionIndex >= actionsWithReveals.length && hand.board) {
      if (hand.board.river?.length > 0) { currentBoard = [...hand.board.river]; firstRunoutComplete = true; }
      else if (hand.board.turn?.length > 0) currentBoard = [...hand.board.turn];
      else if (hand.board.flop?.length > 0) currentBoard = [...hand.board.flop];
    }

    if (currentBoard.length === 5) firstRunoutComplete = true;

    if (firstRunoutComplete && hand.isRunTwice && hand.secondBoard) {
      showSecondBoard = true;
      const { flop = [], turn = [], river = [] } = hand.secondBoard;
      if (river.length > 0) currentSecondBoard = [...river];
      else if (turn.length > 0) currentSecondBoard = [...turn];
      else if (flop.length > 0) currentSecondBoard = [...flop];
    }

    return { players, currentBoard, currentBetAmount: bets, maxBet, folded, shownPlayerHand, pot: pot + currentStreetBets, checked, showSecondBoard, currentSecondBoard };
  }, [actionIndex, actionsWithReveals, hand]);

  const allBlinds = actionsWithReveals
    .filter((a) => a.actionType === "POST_SB" || a.actionType === "POST_BB")
    .map((a) => a.amount);
  const bigBlind = Math.max(...allBlinds, 0);

  const displayedPlayers = reorderPlayersForDisplay(derivedState.players);
  const currency = session?.currency || "CHIPS"; // 'USD' (ACR, cents) or 'CHIPS' (PokerNow, raw)

  const seatNodes = displayedPlayers.map((player, index) => (
    <PlayerSeat
      key={player.name}
      player={player}
      style={getSeatStyle(index, displayedPlayers.length)}
      showDealerButton={player.isDealer && isDealerButtonAboveSeat(index, displayedPlayers.length)}
      betAmount={derivedState.currentBetAmount[player.name] || 0}
      currency={currency}
      isFolded={derivedState.folded[player.name] === true}
      winners={actionIndex === actionsWithReveals.length ? hand?.winners : null}
      isChecked={derivedState.checked.includes(player.name)}
      shownPlayerHand={
        derivedState.shownPlayerHand.includes(player.name) ? player.showedHand : null
      }
      isPublic={isPublic}
    />
  ));

  const dealerIndex = displayedPlayers.findIndex((p) => p.isDealer);
  // The bottom seat draws its own dealer button (see PlayerSeat) so its chips can sit above it.
  const dealerButtonNode = dealerIndex !== -1 && !isDealerButtonAboveSeat(dealerIndex, displayedPlayers.length) ? (
    <div
      key="dealer-button"
      className="dealer-button"
      style={getDealerButtonStyle(dealerIndex, displayedPlayers.length)}
    >
      D
    </div>
  ) : null;

  return (
    <div className="hand-replayer">
      <div className="controller-wrapper">
        <Controller
          onNext={() => setActionIndex(Math.min(actionIndex + 1, actionsWithReveals.length))}
          onPrev={() => setActionIndex(Math.max(actionIndex - 1, initialIndex))}
          onSeek={(idx) => setActionIndex(Math.max(initialIndex, Math.min(idx, actionsWithReveals.length)))}
          actionIndex={actionIndex}
          totalActions={actionsWithReveals.length}
          initialIndex={initialIndex}
          streetStartIndex={streetStartIndex}
        />
      </div>

      {/* Exit — always available, private and public */}
      <button
        className="exit-button"
        onClick={() => navigate(isPublic ? '/' : '/history')}
        title="Exit replay"
      >
        <ArrowLeft size={16} /> Exit
      </button>

      {!isPublic && (prevVisibleHand || nextVisibleHand) && (
        <div className="hand-nav-btns">
          <button
            className="hand-nav-btn"
            disabled={!prevVisibleHand}
            onClick={() => navigate('/hand-replay', { state: { hand: prevVisibleHand, session } })}
          >
<ChevronLeft size={16} /> Prev Hand
          </button>
          {activeFilter && (
            <span className="hand-nav-filter-label">
              {HAND_FILTERS.find(f => f.key === activeFilter)?.label} ({currentVisibleIdx + 1}/{visibleHands.length})
            </span>
          )}
          <button
            className="hand-nav-btn"
            disabled={!nextVisibleHand}
            onClick={() => navigate('/hand-replay', { state: { hand: nextVisibleHand, session } })}
          >
            Next Hand <ChevronRight size={16} />
          </button>
        </div>
      )}

      {/* Share menu (GTO Wizard export / shareable link) — private mode only */}
      {!isPublic && (
        <ShareMenu
          hand={hand}
          isShared={isHandShared}
          onCreateLink={() => setShowShareModal(true)}
        />
      )}

      {showShareModal && !isPublic && (
        <ShareModal
          hand={hand}
          session={session}
          onClose={() => {
            setShowShareModal(false);
            setIsHandShared(Boolean(localStorage.getItem(`share:${hand._id}`)));
          }}
        />
      )}

      {/* Notes button — private mode only */}
      {!isPublic && (
        <button
          className={`notes-button ${currentHandNotes ? "notes-button--has-notes" : ""}`}
          onClick={() => setShowNotesModal(true)}
          title="Add notes to this hand"
        >
          <StickyNote size={14} /> {currentHandNotes ? "Notes" : "Add Notes"}
        </button>
      )}

      {/* Star button — private mode only */}
      {!isPublic && (
        <button
          className={`star-toggle-button ${isCurrentHandStarred ? "star-toggle-button--starred" : ""}`}
          onClick={handleCurrentHandStarToggle}
          title={isCurrentHandStarred ? "Remove from favourites" : "Add to favourites"}
        >
          <Star size={14} fill={isCurrentHandStarred ? "currentColor" : "none"} />
          {isCurrentHandStarred ? "Starred" : "Star"}
        </button>
      )}

      {showNotesModal && !isPublic && (
        <NotesModal
          hand={hand}
          sessionId={session?._id}
          onClose={() => setShowNotesModal(false)}
          onSaved={(notes) => {
            hand.notes = notes;
            setCurrentHandNotes(notes);
          }}
        />
      )}

      {/* Public badge */}
      {isPublic && (
        <div className="public-badge"><Eye size={14} /> Public replay</div>
      )}

      {/* Menu button — private only */}
      {!isPublic && (
        <button className="history-button" onClick={() => setHistoryCollapse(c => !c)}>
          Menu
        </button>
      )}

      {!isPublic && (
        <div className={!historyCollapse ? "history" : "nothing"}>
          {session?.hands ? (() => {
            const availableFilters = getAvailableFilters(allHands);

            return (
              <>
                {availableFilters.length > 0 && (
                  <div className="hand-filter-bar">
                    {availableFilters.map(f => (
                      <button
                        key={f.key}
                        className={`hand-filter-btn ${activeFilter === f.key ? "active" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveFilter(prev => prev === f.key ? null : f.key);
                        }}
                      >
                        {f.label}
                        <span className="hand-filter-count">
                          {allHands.filter(h => handMatchesFilter(h, f.key)).length}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <ul className="hands-list">
                  {visibleHands.length === 0 && (
                    <li className="hands-empty-filter">No hands match this filter.</li>
                  )}
                  {visibleHands.map((h, i) => {
                    const hero = h.players.find((p) => p.isHero);
                    const isActive = h._id === hand?._id;
                    const handProfit = getHandProfit(h);
                    return (
                      <li
                        key={i}
                        className={`hand-item ${isActive ? "active-hand" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate('/hand-replay', { state: { hand: h, session } });
                        }}
                      >
                        <span className="hand-index">#{h.handIndex || i + 1}</span>
                        <div className="hand-cards">
                          {hero && hero.holeCards?.length > 0 ? (
                            hero.holeCards.map((card, ci) => (
                              <span key={ci} className={`hand-card ${isRedCard(card) ? "red" : ""}`}>
                                {cardLabel(card)}
                              </span>
                            ))
                          ) : (
                            <span className="no-cards">No Cards</span>
                          )}
                        </div>
                        <span className="hand-winner">Winner: {h.winners?.join(", ") || "—"}</span>
                        <div className="hand-pot">
                          <span className="pot-label">Pot:</span>
                          <strong>{formatAmount(h.finalPotSize, currency)}</strong>
                        </div>
                        {handProfit !== null && (
                          <div className={`hand-profit ${handProfit >= 0 ? "win" : "loss"}`}>
                            {formatSignedAmount(handProfit, currency)}
                          </div>
                        )}
                        <HandleStars
                          hand={h}
                          isStarred={favouriteHandIds.has(h._id)}
                          onToggle={handleFavouriteToggle}
                        />
                      </li>
                    );
                  })}
                </ul>
              </>
            );
          })() : (
            <p style={{ color: 'var(--muted)', padding: '20px', fontSize: 13 }}>No session data available</p>
          )}
        </div>
      )}

      <div className="table-container">
        <PokerTable
          board={derivedState.currentBoard}
          pot={derivedState.pot}
          bigBlind={bigBlind}
          currency={currency}
          winners={actionIndex === actionsWithReveals.length ? hand?.winners : null}
          secondBoard={derivedState.showSecondBoard ? derivedState.currentSecondBoard : null}
          seats={dealerButtonNode ? [...seatNodes, dealerButtonNode] : seatNodes}
        />
      </div>
    </div>
  );
}