import React, { useState, useMemo, useEffect, useRef } from "react";
import { Link2, Check, ExternalLink } from "lucide-react";

import { buildGtoWizardExport, getPreflopLine } from "../../utils/gtoWizardLink";
import { getGtoPreflopCodes } from "../../api/gto";

// The replayer's Share button. It used to open the share-link modal
// straight away; now it opens a two-item menu:
//   1. Export to GTO Wizard - a plain link to the hand's whole line, opening
//      at its last action
//   2. Create shareable link - opens the existing ShareModal (onCreateLink)
// Private mode only (HandReplayer doesn't render it for public replays).
export default function ShareMenu({ hand, isShared, onCreateLink }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);

  // GTO Wizard's own preflop codes for the hand, from the backend's GTO
  // tree, and where the hand leaves that tree if it does - asked for as
  // soon as the hand loads, so they're in by the time the menu opens.
  // `tree` stays null if the lookup fails; the export then falls back to
  // the sizes it knows.
  const preflopLine = useMemo(() => getPreflopLine(hand), [hand]);
  const [lookup, setLookup] = useState({ line: null, tree: null });
  useEffect(() => {
    if (!preflopLine) return undefined;
    let cancelled = false;
    getGtoPreflopCodes(preflopLine).then(
      (res) => {
        if (cancelled) return;
        const tree = Array.isArray(res.codes) ? { codes: res.codes, leavesAt: res.found ? null : res.leavesAt } : null;
        setLookup({ line: preflopLine, tree });
      },
      () => { if (!cancelled) setLookup({ line: preflopLine, tree: null }); },
    );
    return () => { cancelled = true; };
  }, [preflopLine]);
  const sizesReady = !preflopLine || lookup.line === preflopLine;

  const gto = useMemo(
    () => buildGtoWizardExport(hand, { tree: sizesReady ? lookup.tree : null }),
    [hand, lookup, sizesReady],
  );

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // A different hand (prev/next navigation) shouldn't keep the old menu open.
  useEffect(() => { setOpen(false); }, [hand?._id]);

  let gtoHint;
  let gtoNote;
  if (gto.ok && !sizesReady) {
    gtoHint = "Matching GTO Wizard's sizes…";
  } else if (gto.ok && gto.leftTreeAt) {
    gtoHint = `GTO has no ${gto.leftTreeAt.replace("'s ", " ")} here: opens at that decision`;
    gtoNote = "GTO Wizard has no solution past an action its tree doesn't have, so the link stops at the decision where this hand left it.";
  } else if (gto.ok) {
    if (gto.includesPostflop) gtoHint = "Preflop and postflop, at the last action";
    else if (gto.postflopSkipped === "multiway") gtoHint = "Preflop only (multiway pot)";
    else gtoHint = "Preflop line, at the last action";

    const notes = [];
    if (gto.snapped) notes.push("Raise sizes were moved to the size GTO Wizard has for that spot.");
    if (gto.unverified) notes.push("Some sizes may not exist in GTO Wizard's tree; it will say \"no solution\" at the first one that doesn't.");
    gtoNote = notes.join(" ") || undefined;
  } else {
    gtoHint = gto.reason;
  }
  const gtoLinkReady = gto.ok && sizesReady;

  return (
    <div className="share-menu" ref={rootRef}>
      <button
        ref={buttonRef}
        className={`share-button ${isShared ? "share-button--shared" : ""}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Share or export this hand replay"
      >
        {isShared ? <><Check size={14} /> Shared</> : <><Link2 size={14} /> Share</>}
      </button>

      {open && (
        <div className="share-menu-list" role="menu">
          {gtoLinkReady ? (
            <a
              className="share-menu-item"
              role="menuitem"
              href={gto.url}
              target="_blank"
              rel="noopener noreferrer"
              title={gtoNote}
              onClick={() => setOpen(false)}
            >
              <ExternalLink size={16} className="share-menu-icon" />
              <span className="share-menu-text">
                <span className="share-menu-label">Export to GTO Wizard</span>
                <span className="share-menu-hint">{gtoHint}</span>
              </span>
            </a>
          ) : (
            <button className="share-menu-item" role="menuitem" disabled>
              <ExternalLink size={16} className="share-menu-icon" />
              <span className="share-menu-text">
                <span className="share-menu-label">Export to GTO Wizard</span>
                <span className="share-menu-hint">{gtoHint}</span>
              </span>
            </button>
          )}

          <button
            className="share-menu-item"
            role="menuitem"
            onClick={() => { setOpen(false); onCreateLink(); }}
          >
            <Link2 size={16} className="share-menu-icon" />
            <span className="share-menu-text">
              <span className="share-menu-label">{isShared ? "View shareable link" : "Create shareable link"}</span>
              <span className="share-menu-hint">Anyone with the link can watch this replay</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
