/**
 * Scores — the High scores and Hall of Fame sheets, and the call-sign prompt at game over.
 *
 * Purpose
 *   Two top-ten tables of campaign runs, as in bedrock-dash: High scores on this device
 *   (store/local_scores.ts) and the online Hall of Fame (store/remote_scores.ts, schema
 *   thrust_force). A campaign game over that makes either asks for a call sign once and signs
 *   each table it qualifies for. Daily runs don't count: one planet's score doesn't compare with
 *   a campaign's.
 *
 * Operations
 *   - highScores(then, mine?): this device's table; `mine` is highlighted, `then` runs on Back.
 *   - hallOfFame(then, mine?): the online table, or a note when the build has no Supabase
 *     settings or the server can't be reached.
 *   - offerScore(g, current, refocus): at game over, the call-sign prompt if the score makes
 *     either table; `current()` says the run is still the live one, `refocus` returns to the
 *     game-over card.
 *
 * Usage
 *   main.ts: the main menu's High scores / Hall of fame entries, and offerScore on "gameover".
 *
 * Highlights
 *   - Both tables show the planet reached as "Planet 12 - Zoma". Skip still keeps the run on
 *     this device, under the last call sign used (save.name).
 *
 * See also: store/local_scores.ts (addLocalScore), store/remote_scores.ts, ui/menu.ts
 * (showSheet); CONTRIBUTING.md "12. UI".
 */
import type { Game } from "../core/game";
import { addLocalScore, localQualifies, persist, save } from "../store/local_scores";
import { NAME_MAX, scoreboard, type ScoreRow } from "../store/remote_scores";
import { closeSheet, esc, sheetOpen, showSheet } from "./menu";

/** The Hall of Fame: the thrust_force schema on the shared games Supabase project. */
const board = scoreboard("thrust_force");

/** A table as a ranked list; `mine` (the row just signed) is highlighted. */
function scoresBody(rows: ScoreRow[], mine?: ScoreRow, empty = "No scores yet. Be the first on the board.") {
    if (!rows.length) return `<p class="cr-note">${esc(empty)}</p>`;
    const li = (r: ScoreRow) =>
        `<li${r === mine ? ` class="mine"` : ""}><span>${esc(r.username)}</span><em>${esc(r.level_reached ?? "")}</em><b>${r.score.toLocaleString()}</b></li>`;
    return `<ol class="scores">${rows.map(li).join("")}</ol>`;
}

/** A scores sheet; `then` runs on Back (the menu, or the game-over card regaining focus). */
function scoresSheet(title: string, body: string, then: () => void) {
    showSheet({ title, body, actions: [{ label: "Back", kbd: "Esc", primary: true, action: then }], onBack: then });
}

/** This device's High scores (save.scores); `mine` is highlighted. */
export function highScores(then: () => void, mine?: ScoreRow) {
    const note = save.best
        ? `<p class="cr-note">On this device. Your best is ${save.best.toLocaleString()}.</p>`
        : `<p class="cr-note">On this device.</p>`;
    scoresSheet("High scores", note + scoresBody(save.scores, mine, "No scores yet. Finish a game to set one."), then);
}

/** The online Hall of Fame; the row matching `mine` is highlighted. */
export async function hallOfFame(then: () => void, mine?: { username: string; score: number }) {
    const open = (body: string) => scoresSheet("Hall of fame", body, then);
    if (!board.enabled) return open(`<p class="cr-note">The Hall of Fame isn't available in this version.</p>`);
    open(`<p class="cr-note">Loading&hellip;</p>`);
    try {
        const rows = await board.top();
        const hit = mine && rows.find((r) => r.username === mine.username && r.score === mine.score);
        if (sheetOpen()) open(scoresBody(rows, hit));
    } catch (err) {
        console.warn(err);
        if (sheetOpen()) open(`<p class="cr-note">The Hall of Fame can't be reached right now.</p>`);
    }
}

/**
 * At a campaign game over: if the score makes this device's High scores or the online Hall of
 * Fame, one call-sign prompt signs each table it qualifies for, then shows the best table it made.
 * `refocus` closes the sheet and returns to the game-over card.
 */
export async function offerScore(g: Game, current: () => boolean, refocus: () => void) {
    const local = localQualifies(g.score);
    let fame = false;
    if (board.enabled)
        try {
            fame = board.qualifies(g.score, await board.top());
        } catch (err) {
            console.warn(err);
        }
    if (!current() || (!local && !fame) || sheetOpen()) return;
    const level = `Planet ${g.levelNo} - ${g.level.name}`;
    const made =
        fame && local ? "your High scores and the Hall of Fame" : fame ? "the Hall of Fame" : "your High scores";
    const form = document.createElement("form");
    form.className = "name-form";
    form.innerHTML = `<p class="cr-note">${g.score.toLocaleString()} points makes ${esc(made)}. Sign it, pilot.</p>
<label for="hs-name">Call sign</label>
<input id="hs-name" name="name" maxlength="${NAME_MAX}" autocomplete="nickname" spellcheck="false" required />`;
    const input = form.querySelector("input")!;
    input.value = save.name;
    const send = async () => {
        const name = input.value.trim().slice(0, NAME_MAX);
        if (!name) return input.focus();
        save.name = name;
        persist();
        const row = local ? addLocalScore(name, g.score, level) : undefined;
        if (fame)
            try {
                await board.submit(name, g.score, level);
            } catch (err) {
                console.warn(err);
            }
        if (!sheetOpen()) return;
        if (fame) void hallOfFame(refocus, { username: name, score: g.score });
        else highScores(refocus, row);
    };
    const skip = () => {
        if (local) addLocalScore(save.name || "Pilot", g.score, level);
        refocus();
    };
    form.addEventListener("submit", (e) => (e.preventDefault(), void send()));
    showSheet({
        title: "New high score",
        body: form,
        actions: [
            { label: "Submit", kbd: "Enter", primary: true, action: () => void send() },
            { label: "Skip", kbd: "Esc", action: skip },
        ],
        onBack: skip,
    });
    input.focus({ preventScroll: true });
    input.select();
}
