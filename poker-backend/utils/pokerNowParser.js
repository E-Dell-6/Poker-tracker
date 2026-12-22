import { parse } from 'csv-parse/sync';
import { createEmptyAction, createEmptyHand, createEmptyPlayer } from './DefaultSchemas.js';
import { computeHandProfits } from './handProfitCalculator.js';
import { detectAllIn } from './allInDetector.js';
import { computeAllInEV } from './evCalculator.js';

// `computeEv: false` skips the all-in EV computation below. That call is
// by far the most expensive thing per hand - a preflop all-in runs 5000
// Monte Carlo trials, each evaluating all C(7,5)=21 five-card subsets per
// player, so one hand can cost ~210k evaluations - and it blocks the event
// loop for every other request while it runs. Bulk imports turn it off
// here and run it as a separate pass that yields between chunks (see
// services/importRunner.js). Defaults to true so every existing caller,
// and the parser tests, behave exactly as before.
//
// PokerNow exports carry no site hand id, so hands from here always
// leave `handId` null and fall back to whole-file dedup.
export function parsePokerNowLog(csvContent, { computeEv = true } = {}) {
    const records = parse(csvContent, {
        columns: true,
        skip_empty_lines: true
    });

    if (records.length > 0 && records[0].entry === undefined) {
        throw new Error("CSV missing 'entry' column.");
    }

    const sortedRecords = records.sort((a, b) => Number(a.order) - Number(b.order));


    let globalHeroName = null;
    let tempHeroCards = null;

    for (const record of sortedRecords) {
        const line = String(record.entry || "");
        if (line.startsWith("Your hand is ")) {
            tempHeroCards = getHoleCards(line).sort().join(',');
        }
        if (line.includes(" shows a ") && tempHeroCards) {
            const shownCards = extractShownCards(line).sort().join(',');
            if (shownCards === tempHeroCards) {
                globalHeroName = getPlayerName(line);
                break;
            }
        }
        if (line.toLowerCase().startsWith("-- ending hand")) tempHeroCards = null;
    }

    // PokerNow never logs a "sitting out" marker the way ACR does — a
    // player who sits out a hand is just absent from that hand's "Player
    // stacks:" line entirely. Detecting them requires knowing who's part
    // of the session at all, so pre-scan every "Player stacks:" line up
    // front (same two-pass approach as the hero detection above) and keep
    // each name's most recently seen seat number.
    const sessionPlayerSeats = new Map();
    for (const record of sortedRecords) {
        const line = String(record.entry || "");
        if (!line.startsWith("Player stacks:")) continue;
        for (const p of parsePlayerStacks(line.substring(15))) {
            if (p.name) sessionPlayerSeats.set(p.name, p.seat);
        }
    }

    const hands = [];
    let currentHand = null;
    let handNumber = 1;
    let currentStreet = 'PREFLOP';
    // Tracks each player's total committed amount on the CURRENT street.
    // PokerNow logs "calls X" as the player's new TOTAL for the street
    // (same convention as "raises to X"), not the chips added by this
    // action. HandReplayer expects action.amount for a CALL to be the
    // increment (matching ACR's log format), so we normalize it here at
    // parse time using this tracker.
    let streetBets = {};

    for (const record of sortedRecords) {
        const line = String(record.entry || "");
        if (line === "" || line.startsWith("Game Config") || line.startsWith("The admin") || line.startsWith("*")) continue;

        if (line.startsWith("-- starting hand")) {
            if (currentHand) {
                computeHandProfits(currentHand);
                detectAllIn(currentHand);
                currentHand.allInEV = computeEv ? computeAllInEV(currentHand) : null;
                hands.push(currentHand);
            }
            currentHand = createEmptyHand();
            currentHand.handIndex = handNumber++;
            currentHand.datePlayed = record.at;

            const gameTypeStr = getGameType(line);
            currentHand.gameType = gameTypeStr === "No Limit Texas Hold'em" ? 'NLH' : 'PLO';
            currentStreet = 'PREFLOP';
            streetBets = {};

            const dealerName = getDealerName(line);
            if (dealerName) currentHand.dealerName = dealerName;

            if (globalHeroName) currentHand.heroName = globalHeroName;
            continue;
        }

        if (!currentHand) continue;

        if (line.startsWith("Player stacks:")) {
            currentHand.players = parsePlayerStacks(line.substring(15));

            if (globalHeroName) {
                const hp = currentHand.players.find(p => p.name === globalHeroName);
                if (hp) hp.isHero = true;
            }

            if (currentHand.dealerName) {
                const dp = currentHand.players.find(p => p.name === currentHand.dealerName);
                if (dp) dp.isDealer = true;
            }

            // Anyone known to be part of this session (seen in at least one
            // "Player stacks:" line anywhere in the log) but missing from
            // THIS hand's list was sitting out this hand. Record them
            // explicitly instead of letting them silently vanish, so
            // "sitting out" is distinguishable from "never at this table".
            for (const [name, seat] of sessionPlayerSeats.entries()) {
                if (currentHand.players.some(p => p.name === name)) continue;
                const sittingOutPlayer = createEmptyPlayer();
                sittingOutPlayer.name = name;
                sittingOutPlayer.seat = seat ?? null;
                sittingOutPlayer.stack = null;
                sittingOutPlayer.isSittingOut = true;
                currentHand.players.push(sittingOutPlayer);
            }

            continue;
        }

        if (line.startsWith("Your hand is ")) {
            const cards = getHoleCards(line);
            if (globalHeroName) {
                const hp = currentHand.players?.find(p => p.name === globalHeroName);
                if (hp) {
                    hp.holeCards = cards;
                    hp.isHero = true;
                }
            }
            continue;
        }

        if (line.startsWith("Flop:")) {
            currentHand.board.flop = extractBoardCards(line);
            currentStreet = "FLOP";
            streetBets = {};
            continue;
        }
        if (line.startsWith("Turn:")) {
            currentHand.board.turn = extractBoardCards(line);
            currentStreet = "TURN";
            streetBets = {};
            continue;
        }
        if (line.startsWith("River:")) {
            currentHand.board.river = extractBoardCards(line);
            currentStreet = "RIVER";
            streetBets = {};
            continue;
        }


        if (line.includes(" shows a ")) {
            const playerName = getPlayerName(line);
            const cards = extractShownCards(line);
            if (playerName && currentHand.players) {
                const player = currentHand.players.find(p => p.name === playerName);
                if (player) {
                    player.showedHand = cards;
                }
            }
  
            const action = createEmptyAction();
            action.street = currentStreet;
            action.actionType = "SHOW_HAND";
            action.player = playerName;
            action.amount = 0;
            const prevPot = currentHand.actions.length > 0
                ? currentHand.actions[currentHand.actions.length - 1].potSizeAfter
                : 0;
            action.potSizeAfter = prevPot;
            currentHand.actions.push(action);
            continue;
        }

     
        if (line.includes(" mucks a hand")) {
            const playerName = getPlayerName(line);
            const action = createEmptyAction();
            action.street = currentStreet;
            action.actionType = "MUCK";
            action.player = playerName;
            action.amount = 0;
            const prevPot = currentHand.actions.length > 0
                ? currentHand.actions[currentHand.actions.length - 1].potSizeAfter
                : 0;
            action.potSizeAfter = prevPot;
            currentHand.actions.push(action);
            continue;
        }

      
        if (/calls|raises|posts|bets|checks|folds/.test(line)) {
            getAction(line, currentHand.actions, currentStreet, streetBets);
            continue;
        }

        
        if (line.includes(" collected ") || line.startsWith("Uncalled bet of")) {
            let winnerName = getPlayerName(line);
            let amountStr = line.includes("collected")
                ? line.split(" collected ")[1].split(" ")[0]
                : line.split("Uncalled bet of ")[1].split(" returned")[0];
            let winAmount = parseAmount(amountStr);

            if (winnerName) {
                if (!currentHand.winners.includes(winnerName)) currentHand.winners.push(winnerName);
                const wp = currentHand.players.find(p => p.name === winnerName);
                if (wp) wp.winnings = parseAmount((wp.winnings || 0) + winAmount);
                currentHand.finalPotSize = parseAmount(currentHand.finalPotSize + winAmount);
            }
            continue;
        }

        if (line.toLowerCase().startsWith("-- ending hand")) {
            computeHandProfits(currentHand);
            detectAllIn(currentHand);
            currentHand.allInEV = computeEv ? computeAllInEV(currentHand) : null;
            hands.push(currentHand);
            currentHand = null;
            continue;
        }
    }

    if (currentHand) {
        computeHandProfits(currentHand);
        detectAllIn(currentHand);
        currentHand.allInEV = computeEv ? computeAllInEV(currentHand) : null;
        hands.push(currentHand);
    }
    return hands;
}


function getDealerName(entry) {
    const dealerMatch = entry.match(/\(dealer:\s*"([^"]+)"\)/);
    if (!dealerMatch) return null;
    return dealerMatch[1].split(' @ ')[0].trim();
}

export function extractBoardCards(entry) {
    let cardPart = entry;
    const colonIndex = entry.indexOf(':');
    if (colonIndex !== -1) cardPart = entry.substring(colonIndex + 1);

    return cardPart
        .replace('[', ',')
        .replace(']', '')
        .split(',')
        .map(c => c.trim())
        .filter(c => c.length > 0)
        .map(convertToStandardNotation);
}

function extractShownCards(entry) {
    const cardPart = entry.split(" shows a ")[1];
    if (!cardPart) return [];
    return cardPart.replace('.', '').split(', ').map(convertToStandardNotation);
}

function getPlayerName(entry) {
    const match = entry.match(/"([^"]+)"/);
    if (!match) return null;
    return match[1].split(' @ ')[0].trim();
}

function getHoleCards(entry) {
    return entry.substring(13).trim().split(', ').map(convertToStandardNotation);
}

const suitMap = { '♥': 'h', '♦': 'd', '♣': 'c', '♠': 's' };
function convertToStandardNotation(card) {
    const suit = card.slice(-1);
    let rank = card.slice(0, -1);
    if (rank === '10') rank = 'T';
    return `${rank}${suitMap[suit] || suit}`;
}

function getGameType(entry) {
    const parts = entry.split(') ');
    return parts[1] ? parts[1].split(' (dealer')[0].trim() : "";
}

// PokerNow amounts are whole chips ("1,000") or, in decimal-stakes games,
// decimals ("0.20"). The old patterns only took whole numbers, so a
// decimal stack never matched (leaving createEmptyPlayer()'s -1) and
// "calls 0.20" parsed as 0. Rounded to 2dp so float noise never gets
// stored.
const AMOUNT = '\\d[\\d,]*(?:\\.\\d+)?';
function parseAmount(str) {
    return Math.round(parseFloat(String(str).replace(/,/g, '')) * 100) / 100;
}

function parsePlayerStacks(playerString) {
    return playerString.split(" | ").map(pStr => {
        const p = createEmptyPlayer();
        const seatMatch = pStr.match(/#(\d+)/);
        const nameMatch = pStr.match(/"([^"]+)"/);
        // Anchored to the name's closing quote so a "(...)" inside the
        // name itself can't be mistaken for the stack.
        const stackMatch = pStr.match(new RegExp(`"\\s*\\((${AMOUNT})\\)`));

        if (seatMatch) p.seat = parseInt(seatMatch[1]);
        if (nameMatch) p.name = nameMatch[1].split(' @ ')[0].trim();
        if (stackMatch) p.stack = parseAmount(stackMatch[1]);
        p.isSittingOut = false;
        return p;
    });
}

function getAction(entry, actionArr, street, streetBets = {}) {
    const action = createEmptyAction();
    action.street = street;
    action.player = getPlayerName(entry);

    if (entry.includes("small blind")) action.actionType = "POST_SB";
    else if (entry.includes("big blind")) action.actionType = "POST_BB";
    else if (entry.includes("calls")) action.actionType = "CALL";
    else if (entry.includes("raises")) action.actionType = "RAISE";
    else if (entry.includes("bets")) action.actionType = "BET";
    else if (entry.includes("folds")) action.actionType = "FOLD";
    else action.actionType = "CHECK";

    let amount = 0;
    const callMatch   = entry.match(new RegExp(`calls (${AMOUNT})`));
    const raiseMatch  = entry.match(new RegExp(`raises to (${AMOUNT})`));
    const betMatch    = entry.match(new RegExp(`bets (${AMOUNT})`));
    const blindMatch  = entry.match(new RegExp(`blind of (${AMOUNT})`));

    if (action.actionType === "CALL" && callMatch) {
        // PokerNow reports "calls X" as the player's new TOTAL for this
        // street (same convention as "raises to X"), not the chips added
        // by this action. Normalize to an increment here so it matches
        // what HandReplayer expects (and what the ACR parser produces),
        // regardless of how many chips this player already had in front
        // of them on this street (e.g. a 3-bet pot: raise, re-raise, call).
        const totalThisStreet = parseAmount(callMatch[1]);
        const alreadyInThisStreet = streetBets[action.player] || 0;
        amount = parseAmount(totalThisStreet - alreadyInThisStreet);
        streetBets[action.player] = totalThisStreet;
    }
    else if (action.actionType === "RAISE" && raiseMatch) {
        amount = parseAmount(raiseMatch[1]);
        streetBets[action.player] = amount;
    }
    else if (action.actionType === "BET" && betMatch) {
        amount = parseAmount(betMatch[1]);
        streetBets[action.player] = amount;
    }
    else if ((action.actionType === "POST_SB" || action.actionType === "POST_BB") && blindMatch) {
        amount = parseAmount(blindMatch[1]);
        streetBets[action.player] = amount;
    }

    action.amount = amount;
    const prevPot = actionArr.length > 0 ? actionArr[actionArr.length - 1].potSizeAfter : 0;
    action.potSizeAfter = parseAmount(prevPot + action.amount);
    actionArr.push(action);
}