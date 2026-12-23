import React, { useState, useRef, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Camera, X, Star, Plus, Upload, FileUp, FolderUp } from "lucide-react";
import { Layout } from "../../components/Layout";
import { useIsLoggedIn } from "../../hooks/useIsLoggedIn";
import { useImport } from "../../context/ImportContext";
import { ImportLogCta } from "../../components/ui/ImportLogCta";
import { SessionLog } from "../../components/SessionLog";
import { HandSearchMenu } from "../../components/HandSearchMenu";
import { CardSearchBar } from "../../components/CardSearchBar";
import { Tabs } from "../../components/ui/Tabs";
import { Pagination } from "../../components/ui/Pagination";
import { SessionListSkeleton } from "./SessionListSkeleton";
import { HandSearchResults } from "./HandSearchResults";
import { formatSignedMajorUnits } from "../../utils/formatMoney";
import { MAX_BOARD_CARDS, MAX_HOLE_CARDS, parseCardQuery } from "../../utils/cardQuery";
import { searchHands } from "../../api/handSearch";
import { uploadImage } from "../../api/uploads";
import { getPeople, createPerson } from "../../api/people";
import { getSessions, getSessionStakes, mapSessionPlayer, updateSession } from "../../api/sessions";
import "./History.css";

const gameFilters = ["All", "NLH", "PLO", "Heads-Up"];
const PAGE_SIZE = 50;
const HAND_SEARCH_LIMIT = 200;

// What the file picker will let you select.
//
// A mobile picker doesn't filter on the extension - it filters on the MIME
// type its file provider reports, and for a hand history that type is
// rarely the one you'd guess: a PokerNow .csv comes out of iOS Files as
// text/comma-separated-values, out of Android's Downloads/Drive providers
// as an Excel type or bare application/octet-stream. None of those match
// ".csv,.txt", so the picker greyed out the only file the user was there
// to upload. Naming the MIME types alongside the extensions covers the
// providers that report an honest text type.
//
// The ones that report octet-stream can't be covered that way, and on a
// phone there's no drag-and-drop to fall back to, so a touch device gets
// no accept= at all (ACCEPT_ANY) - the same position the folder picker
// below has always been in. Nothing is lost by it: screenFiles
// (api/imports.js) rejects a non-.csv/.txt pick by name before any upload
// starts, and the server re-checks both the extension and the file's
// actual bytes, so accept= was never the gate - only a convenience.
const IMPORT_ACCEPT =
  ".csv,.txt,text/csv,text/plain,text/comma-separated-values,application/csv,application/vnd.ms-excel";
const ACCEPT_ANY = undefined;

// Coarse pointer rather than a user-agent sniff or a width breakpoint:
// the question is which picker the OS opens, and a device driven by a
// finger is exactly the set that opens the OS file browser.
const prefersUnfilteredPicker = () =>
  typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;

function EditSession({ renamingState, usedPersonIds, onSelect, onCancel }) {
  const [people, setPeople] = useState([]);
  const [search, setSearch] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [isUploading, setIsUploading] = useState(false);

  useEffect(() => {
    getPeople()
      .then((data) => setPeople(data))
      .catch(() => {});
  }, []);

  const filtered = people.filter(
    (p) =>
      !usedPersonIds.includes(p._id) &&
      p.name.toLowerCase().includes(search.toLowerCase())
  );

  const handleImageChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { alert("Image must be under 5MB"); return; }
    if (!file.type.startsWith("image/")) { alert("Please select an image"); return; }
    setSelectedFile(file);
    const reader = new FileReader();
    reader.onloadend = () => setImagePreview(reader.result);
    reader.readAsDataURL(file);
  };

  const handleCreate = async () => {
    if (!newName.trim()) { alert("Please enter a name"); return; }
    setIsUploading(true);
    try {
      let imageUrl = "";
      if (selectedFile) imageUrl = await uploadImage(selectedFile);

      const newPerson = await createPerson({ name: newName, image: imageUrl });
      onSelect(newPerson);
    } catch (err) {
      alert(err.message);
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="player-search-overlay">
      <div className="player-search-modal">
        {!isCreating ? (
          <>
            <h3>Map "{renamingState.originalName}" to a person</h3>
            <input
              className="modal-input"
              placeholder="Search players..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoFocus
            />
            <div className="player-scroll-list">
              {filtered.length === 0 && (
                <p style={{ padding: "10px", color: "#888" }}>No players found.</p>
              )}
              {filtered.map((p) => (
                <div key={p._id} className="player-row" onClick={() => onSelect(p)}>
                  {p.image ? (
                    <img src={p.image} alt={p.name} className="player-avatar-small" />
                  ) : (
                    <div className="avatar-placeholder" />
                  )}
                  <span>{p.name}</span>
                </div>
              ))}
            </div>
            <button className="create-toggle-btn" onClick={() => setIsCreating(true)}>
              + Create New Person
            </button>
            <div className="button-group" style={{ marginTop: 10 }}>
              <button className="back-btn" onClick={onCancel}>Cancel</button>
            </div>
          </>
        ) : (
          <div className="create-form">
            <h3>Create New Person</h3>
            <input
              className="modal-input"
              placeholder="Name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              autoFocus
            />
            <input
              type="file"
              id="edit-session-img"
              accept="image/*"
              style={{ display: "none" }}
              onChange={handleImageChange}
            />
            <button
              type="button"
              className="back-btn"
              onClick={() => document.getElementById("edit-session-img").click()}
              disabled={isUploading}
            >
              <Camera size={14} /> {imagePreview ? "Change Image" : "Choose Image"}
            </button>
            {imagePreview && (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <img
                  src={imagePreview}
                  alt="preview"
                  style={{ width: 60, height: 60, borderRadius: 8, objectFit: "cover" }}
                />
                <button
                  type="button"
                  className="back-btn"
                  style={{ flex: "none", padding: "6px 10px" }}
                  onClick={() => { setSelectedFile(null); setImagePreview(null); }}
                  disabled={isUploading}
                >
                  <X size={14} />
                </button>
              </div>
            )}
            <div className="button-group">
              <button
                className="back-btn"
                onClick={() => { setIsCreating(false); setNewName(""); setSelectedFile(null); setImagePreview(null); }}
                disabled={isUploading}
              >
                Back
              </button>
              <button className="save-btn" onClick={handleCreate} disabled={isUploading}>
                {isUploading ? "Saving..." : "Create & Select"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function History() {
  const navigate = useNavigate();
  const isLoggedIn = useIsLoggedIn();
  const [sessions, setSessions] = useState([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [selectedGame, setSelectedGame] = useState("All");
  // The app-wide import state (ImportContext), shared with Layout's drop
  // zone and the status card - not a per-page instance, because an import
  // outlives this page. `uploadStatus` is a useEffect dependency below, so
  // a finished import refetches the session list however it was started.
  const { uploadStatus, uploadFiles } = useImport();
  // This page's own fetch failures, kept separate from the import's error -
  // that one reports itself app-wide via <ImportStatus>.
  const [error, setError] = useState(null);
  const fileInputRef = useRef(null);
  // Separate ref because an input carrying webkitdirectory can only select
  // folders - it can't also serve the multi-file picker, so "Import hands"
  // asks which one you want (see importMenu below) and opens that input.
  const folderInputRef = useRef(null);

  const [renamingState, setRenamingState] = useState(null);
  const [usedPersonIds, setUsedPersonIds] = useState([]);

  const [showStarredSessions, setShowStarredSessions] = useState(false);
  const [selectedStakes, setSelectedStakes] = useState("All");
  const [stakesOptions, setStakesOptions] = useState([]);

  // Filtering (game type, stakes, starred-only) is pushed server-side
  // alongside the pagination itself - both have to happen together in the
  // same query, or a filter would only ever see whichever page happened to
  // already be loaded. `summary` (hands/net-profit totals across the
  // *whole* filtered set, not just this page) backs the header subtitle
  // below.
  const fetchSessions = () => {
    return getSessions({ page, limit: PAGE_SIZE, gameType: selectedGame, stakes: selectedStakes, starred: showStarredSessions })
      .then((data) => {
        setSessions(Array.isArray(data.sessions) ? data.sessions : []);
        setTotal(data.total ?? 0);
        setSummary(data.summary ?? null);
      })
      .catch(() => setError("Server connection failed."))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchSessions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, selectedGame, selectedStakes, showStarredSessions, uploadStatus]);

  // Card search. The applied search lives in the URL, so opening a hand in
  // the replayer and coming back restores it. While one is active its
  // matching hands replace the session list, under the same game, stakes
  // and starred filters.
  const [searchParams, setSearchParams] = useSearchParams();
  const holeText = searchParams.get("cards") ?? "";
  const boardText = searchParams.get("board") ?? "";
  const isCardSearch = Boolean(holeText || boardText);
  // null while loading, otherwise { hands } or { error }.
  const [cardResults, setCardResults] = useState(null);

  useEffect(() => {
    setCardResults(null);
    if (!isCardSearch) return undefined;
    const hole = parseCardQuery(holeText, { max: MAX_HOLE_CARDS, allowSuited: true });
    const board = parseCardQuery(boardText, { max: MAX_BOARD_CARDS });
    // Only reachable from a hand-edited URL: the search bar won't submit
    // text it can't read, and shows the reason under the box.
    if (hole.error || board.error) {
      setCardResults({ error: hole.error || board.error });
      return undefined;
    }

    let cancelled = false;
    searchHands({
      gameType: selectedGame !== "All" ? selectedGame : undefined,
      stakes: selectedStakes !== "All" ? selectedStakes : undefined,
      starred: showStarredSessions,
      holeCards: hole.cards.join(","),
      suited: hole.suited,
      board: board.cards.join(","),
      limit: HAND_SEARCH_LIMIT,
    })
      .then((hands) => { if (!cancelled) setCardResults({ hands }); })
      .catch((err) => { if (!cancelled) setCardResults({ error: err.message }); });
    return () => { cancelled = true; };
  }, [isCardSearch, holeText, boardText, selectedGame, selectedStakes, showStarredSessions, uploadStatus]);

  const handleCardSearch = ({ holeCards, board }) => {
    const next = {};
    if (holeCards) next.cards = holeCards;
    if (board) next.board = board;
    setSearchParams(next);
  };

  // Options for the stakes filter <select> - fetched once (and again after
  // an upload, in case it introduced a new stakes level), not per
  // page/filter change.
  useEffect(() => {
    getSessionStakes()
      .then((data) => setStakesOptions(Array.isArray(data.stakes) ? data.stakes : []))
      .catch(() => {});
  }, [uploadStatus]);

  // Changing a filter resets to page 1 - otherwise a search/filter that
  // narrows the result set could strand you on a page number that no
  // longer exists. Wraps the raw setters rather than a separate effect, so
  // the filter change and the page reset land in the same render/fetch
  // instead of firing two fetches (one with the stale page, one correct).
  const handleGameChange = (game) => { setPage(1); setSelectedGame(game); };
  const handleStakesChange = (e) => { setPage(1); setSelectedStakes(e.target.value); };
  const handleToggleStarredFilter = () => { setPage(1); setShowStarredSessions((prev) => !prev); };

  const handleFileUpload = async (event) => {
    await uploadFiles(event.target.files);
    event.target.value = null;
  };

  const importMenu = [
    {
      label: "Choose files",
      description: "One or more .csv / .txt hand histories",
      icon: FileUp,
      onSelect: () => fileInputRef.current.click(),
    },
    {
      label: "Choose folder",
      description: "Every hand history inside a folder",
      icon: FolderUp,
      onSelect: () => folderInputRef.current.click(),
    },
  ];

  const onPlayerMapped = async (person) => {
    const { sessionId, originalName } = renamingState;
    try {
      await mapSessionPlayer(sessionId, { pokerNowName: originalName, personId: person._id });

      setSessions((prev) =>
        prev.map((s) => {
          if (s._id !== sessionId) return s;
          return {
            ...s,
            opponents: s.opponents.map((name) =>
              name === originalName ? person.name : name
            ),
            players: s.players
              ? s.players.map((p) =>
                  p.name === originalName ? { ...p, name: person.name } : p
                )
              : s.players,
          };
        })
      );

      setUsedPersonIds((prev) => [...prev, person._id]);
      setRenamingState(null);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleToggleSessionStar = async (session) => {
    const nextStarred = !session.starred;
    try {
      await updateSession(session._id, { starred: nextStarred });
      // Refetch rather than patch the local array in place - if the
      // "starred only" filter is active, un-starring a session has to
      // drop it from the current page (and the total count), which a
      // simple in-place update can't do correctly across pages.
      await fetchSessions();
    } catch (err) {
      console.error("Error toggling session star:", err);
    }
  };

  // Totals across the whole filtered set (not just the current page) come
  // from the server alongside the paginated rows - see fetchSessions()/
  // GET /api/sessions's $facet summary, which does the same per-session
  // currency-normalize-then-sum this subtitle used to do client-side over
  // a fully-loaded list.
  const subtitle = total > 0 && summary
    ? `${total} session${total === 1 ? '' : 's'} · ${summary.totalHands.toLocaleString()} hands · ${formatSignedMajorUnits(summary.netProfit, summary.currency)} net`
    : undefined;

  return (
    <Layout
      title="History"
      subtitle={subtitle}
      ctaLabel={uploadStatus === "uploading" ? "Processing..." : "Import hands"}
      ctaIcon={Upload}
      ctaMenu={importMenu}
    >
      <div className="history-container">
        {renamingState && (
          <EditSession
            renamingState={renamingState}
            usedPersonIds={usedPersonIds}
            onSelect={onPlayerMapped}
            onCancel={() => setRenamingState(null)}
          />
        )}

        {/* Two inputs, because one can't cover both cases: an input with
            webkitdirectory accepts ONLY folders. The "Import hands" CTA
            opens a menu that picks between them; both feed the same
            handleFileUpload. (Drag-and-drop of either still works too, via
            Layout's page-wide drop zone.) */}
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFileUpload}
          accept={prefersUnfilteredPicker() ? ACCEPT_ANY : IMPORT_ACCEPT}
          multiple
          className="visually-hidden-input"
        />

        {/* The attribute is lowercase-spelled for React's DOM property, and
            `directory` covers the non-WebKit spelling. A folder picker
            returns everything inside it, so no accept= here - screenFiles
            filters it down to .csv/.txt. */}
        <input
          type="file"
          ref={folderInputRef}
          onChange={handleFileUpload}
          webkitdirectory=""
          directory=""
          multiple
          className="visually-hidden-input"
        />

        {isLoggedIn !== false && (
          <CardSearchBar holeCards={holeText} board={boardText} onSearch={handleCardSearch} />
        )}

        <div className="filter-bar">
          <div className="filter-bar-primary">
            <Tabs options={gameFilters} active={selectedGame} onChange={handleGameChange} />
            {stakesOptions.length > 0 && (
              <select
                className="stakes-filter-select"
                value={selectedStakes}
                onChange={handleStakesChange}
                aria-label="Filter by stakes"
              >
                <option value="All">All stakes</option>
                {stakesOptions.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            )}
          </div>
          <div className="filter-bar-actions">
            {/* Was rendered off-screen entirely (position: absolute,
                anchored to a container removed in an earlier refactor) -
                flows in-place now, to the left of "Create Hand", so it
                can't escape the viewport the same way again. */}
            {error && <div className="filter-bar-error">{error}</div>}
            <button
              className="create-button"
              onClick={() => navigate("/hand-creator")}
            ><Plus size={15} /> Create Hand </button>
            <HandSearchMenu
              onHandClick={(hand, session) =>
                navigate("/hand-replay", { state: { hand, session } })
              }
            />
            <button
              className={`favourites-toggle ${showStarredSessions ? "active" : ""}`}
              onClick={handleToggleStarredFilter}
              title={showStarredSessions ? "Show all sessions" : "Show starred sessions"}
            >
              <Star size={16} fill={showStarredSessions ? "currentColor" : "none"} />
            </button>
          </div>
        </div>
        <hr />
        {isCardSearch && isLoggedIn !== false ? (
          cardResults === null ? (
            <SessionListSkeleton />
          ) : cardResults.error ? (
            <div className="no-sessions"><p>{cardResults.error}</p></div>
          ) : (
            <HandSearchResults
              results={cardResults.hands}
              limit={HAND_SEARCH_LIMIT}
              onHandClick={(hand, session) =>
                navigate("/hand-replay", { state: { hand, session } })
              }
            />
          )
        ) : loading ? (
          <SessionListSkeleton />
        ) : sessions.length === 0 && isLoggedIn === false ? (
          <ImportLogCta />
        ) : sessions.length === 0 ? (
          <div className="no-sessions">
            <p>No sessions found.</p>
          </div>
        ) : (
          <>
            <SessionLog
              sessions={sessions}
              onSessionsChange={() => fetchSessions()}
              onHandClick={(hand, session) =>
                navigate("/hand-replay", { state: { hand, session } })
              }
              onRenameRequest={(name, sid) =>
                setRenamingState({ originalName: name, sessionId: sid })
              }
              onToggleStar={handleToggleSessionStar}
            />
            <Pagination page={page} totalPages={Math.ceil(total / PAGE_SIZE)} onPageChange={setPage} />
          </>
        )}
      </div>
    </Layout>
  );
}