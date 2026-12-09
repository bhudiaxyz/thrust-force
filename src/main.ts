/**
 * Main — entry point and composition root: boot, menus and run flow, commands, frame loop, idle,
 * governor, hints, ghosts, haptics and music intensity.
 *
 * Purpose
 *   Wires the pure Game to the browser. Owns no rules: it builds the View, runs the menu → run →
 *   summary / game over → menu flow, feeds Game the merged input, routes Game events out to sound,
 *   effects and haptics, and drives one frame at a time.
 *
 * Operations
 *   - boot(): splash steps, each yielding a frame (a task in a hidden tab, so boot finishes in the
 *     background too) — "Igniting engines" (detectTier with the
 *     Options override, new View), "Charting planet 1" (attract Game), "Building caves" (rock in
 *     ~12 ms slices, a frame and a bar update between each), "Warming shaders" (View.warmup),
 *     "Loading fonts" (document.fonts.ready, capped at 1.5 s). Then the main menu.
 *   - showMenu(): the splash as main menu — Continue (next uncleared planet), New game (How to
 *     play first time), Planet select, Daily planet (layout seeded by today's date), Options,
 *     How to play.
 *   - startRun(n, seed?): a fresh Game; mode 'campaign' or 'daily'. Each planet load shows the
 *     intro card, loads that planet's ghost and resets the recorder (onPlanetLoaded).
 *   - Planet cleared ('complete' event) → showSummary() after the blast: campaign records stars
 *     and progress and keeps the run as the ghost if fastest, then Next planet or Main menu;
 *     daily records the day's best score.
 *   - Game over → #pause as the game-over card: run stats, Fly again (same planet, fresh lives),
 *     Share result, Main menu. Pause: Resume, Restart planet, Sound, Main menu.
 *   - frame(): dt capped at 1/20 s (× 0.75 with the slow assist) → game.update(steer) → HUD →
 *     minimap (15 Hz) → hints → ghost record / playback → govern → engine + music → view.sync.
 *   - howto(done): How to play's four pages (ui/menu.ts) in the sheet, Back / Next / Let's fly;
 *     the carousel pages animate their previews (render/preview.ts), stopped on every page change
 *     and on close. BINDINGS (the device's HELP rows) feeds its Controls page and the pause card.
 *   - tour(dt): behind the main menu the attract planet plays like a demo reel: the ship glides a
 *     smooth spline down the shaft into the pod chamber (TOUR_SPEED, TOUR_SECONDS), leaning and
 *     firing its engine, then the next planet, through every theme. A CSS tint dims it.
 *   - Idle: when nothing simulates (no run, or the menu tour is off: a sheet is open, or
 *     prefers-reduced-motion, or TOUR_IDLE_STOP s without input), the loop runs SETTLE seconds
 *     more, then stops and suspends audio; wake() restarts it. A slow interval polls gamepads so
 *     they can wake menus.
 *   - Battery: frames are capped at the tier's maxFps (60 on phones and tablets), and outside
 *     play drop to its idleFps after IDLE_AFTER s without input. A hidden tab suspends audio at
 *     once (it gets no frames, so the idle countdown can't); returning resumes it.
 *   - govern(): average frame > SLOW_MS for SLOW_FOR s → view.degrade(); GRACE s between steps.
 *   - watchContext(): lost WebGL context → reload once; a second loss within a minute → message.
 *   - Phones: startRun keeps the screen awake and enters full screen (player/device.ts); showMenu
 *     releases the wake lock; returning to a hidden tab mid-run re-takes it.
 *   - Ghosts: campaign planets and the daily planet ("d<yyyymmdd>") each keep the fastest run.
 *     The summary shows a campaign planet's best time ("New record" when beaten).
 *   - Feedback: shieldHit → red edge flash (flashEdge); hit → scorch mark; land → camera dip; menu highlight moves →
 *     uiMove tick, presses → uiSelect chirp (the first press anywhere unlocks audio).
 *   - highScores() / hallOfFame() / offerScore(g): two top-ten tables of campaign runs: High
 *     scores on this device (store/local_scores.ts) and the online Hall of Fame (store/remote_scores.ts, schema
 *     thrust_force; a note when the build has no Supabase settings). A campaign game over that
 *     makes either asks for a call sign once (save.name) and signs each it qualifies for, with
 *     the planet reached ("Planet 12 - Zoma"); Skip still keeps the run on this device.
 *   - registerServiceWorker(): production builds register public/sw.js for install / offline play.
 *
 * Usage
 *   Loaded by index.html as the only module script; expects its DOM ids (#app, #hud, #minimap,
 *   #joy, #touch, #boot / .ls-menu, #pause, #sheet, #intro). File order: imports, constants and
 *   state, functions, then the short start-up block at the end.
 *
 * Highlights
 *   - Keys: in menus ↑ ↓ move, Enter selects, Esc backs out; in play Esc / P pause, R restart
 *     (paused), Q main menu (paused), N minimap, M mute. Gamepads: Start pause, d-pad + A / B in
 *     menus. Touch: every menu is plain buttons; body.playing shows the touch controls only
 *     during a run.
 *   - window.__game / window.__running are read-only test hooks used by scripts/smoke.py.
 *
 * See also: core/game.ts, render/view.ts, ui/menu.ts, store/local_scores.ts, player/input.ts, ui/hud.ts,
 * ui/minimap.ts, fx/audio.ts, render/tier.ts; CONTRIBUTING.md "12. UI", "14. Frame loop, idle and boot".
 */
import "./styles.css";
import { Game, type GameEvent } from "./core/game";
import { applyUiColors, COLORS, PLANET_THEMES, themeFor, type RGB } from "./core/palette";
import {
    ghostPose,
    GHOST_DT,
    loadGhost,
    persist,
    addLocalScore,
    localQualifies,
    recordResult,
    save,
    saveGhost,
    todaySeed,
    type Ghost,
} from "./store/local_scores";
import { isMuted, setEngine, setMusicIntensity, setVolumes, sfx, suspendAudio, toggleMute, unlock } from "./fx/audio";
import { enterFullscreen, keepAwake } from "./player/device";
import { clearInput, HELP, isTouch, pollPads, setPadHandler, setStickThrust, setupInput, steer } from "./player/input";
import { detectTier, TIER_SETTINGS, type Tier } from "./render/tier";
import { animatePreviews } from "./render/preview";
import { View } from "./render/view";
import { drawHud } from "./ui/hud";
import {
    clock,
    closeSheet,
    HOWTO_PAGES,
    howtoBody,
    menuBack,
    menuNav,
    menuSelect,
    optionsBody,
    planetSelectBody,
    renderMainMenu,
    wireCarousels,
    sheetOpen,
    showIntro,
    showSheet,
    summaryBody,
    scoresBody,
    nameForm,
} from "./ui/menu";
import { NAME_MAX, scoreboard, type ScoreRow } from "./store/remote_scores";
import { Minimap, setColourBlind } from "./ui/minimap";
import { planetName } from "./world/names";

// ---- Constants --------------------------------------------------------------------------------

const $ = (id: string) => document.getElementById(id)!;
const boot = $("boot"),
    pauseEl = $("pause"),
    hud = $("hud");
const minimap = new Minimap($("minimap"));

/** Small one-colour bursts per event; explosions get the full layered treatment (View.explode). */
const BURSTS: Partial<Record<GameEvent, [count: number, speed: number, rgb: RGB, life: number]>> = {
    hit: [6, 4, COLORS.fx.hit, 0.3],
    fuel: [30, 5, COLORS.fx.fuel, 0.8],
    attach: [24, 4, COLORS.fx.attach, 0.6],
    land: [22, 3, COLORS.fx.land, 0.6],
    checkpoint: [20, 4, COLORS.fixture.checkpointOn, 0.6],
    pad: [16, 3, COLORS.fixture.pad, 0.5],
};
/** Vibration (ms) per event; Android browsers honour it, iOS ignores it. */
const BUZZ: Partial<Record<GameEvent, number>> = {
    bigBoom: 220,
    boom: 40,
    land: 20,
    attach: 45,
    checkpoint: 15,
    pad: 12,
};

/** The device's control bindings as rows (pause dialog and How to play's Controls page). */
const BINDINGS = HELP.map(([k, v]) => `<div class="binding"><kbd>${k}</kbd><span>${v}</span></div>`).join("");
const DAILY_SEED = todaySeed();
const DAILY_N = 15 + (DAILY_SEED % 40); // difficulty of today's daily planet (bands 2-6)
const DAILY_KEY = String(DAILY_SEED);

/** Hints already shown this run (each fires once). */
const hintsShown = new Set<string>();
const KEY_NAME = isTouch ? { shield: "◎", fire: "●" } : { shield: "↓ / S / Shift", fire: "Space" };

const SETTLE = 1.5; // seconds the loop keeps drawing after play stops, before idling
/**
 * Idle (battery): outside play (menus, pause, game over), after IDLE_AFTER s with no input the
 * loop drops to the tier's idleFps; the menu backdrop tour stops altogether after TOUR_IDLE_STOP s,
 * so the loop then idles to zero. Any key, touch, pointer, wheel, gamepad press or resize wakes it.
 */
const IDLE_AFTER = 4,
    TOUR_IDLE_STOP = 120;
/** Menu backdrop: seconds per planet in the attract tour, and how many planets it cycles. */
const TOUR_SECONDS = 8,
    TOUR_SPEED = 10, // average glide speed (u/s), about a pilot's
    TOUR_PLANETS = PLANET_THEMES.length;
/** Reduced motion: the menu backdrop stays still (and the loop idles) instead of touring. */
const STILL = matchMedia("(prefers-reduced-motion: reduce)").matches;
const SLOW_MS = 26, // governor: frame time that counts as slow,
    SLOW_FOR = 2, // for this long,
    GRACE = 3; // then this long to settle after a quality step or a new planet

const INITIAL_TIER = save.options.tier;
const STEPS = ["Igniting engines", "Charting planet 1", "Building caves", "Warming shaders", "Loading fonts"];
const bar = document.querySelector<HTMLElement>(".ls-bar span")!,
    tip = document.querySelector(".ls-tip")!;

// ---- State ------------------------------------------------------------------------------------

let view: View;
let settings = TIER_SETTINGS.high; // replaced by the detected tier's at boot
let attract: Game;
// Attract tour: time on the current planet, and its flight path (start → switchbacks → pod).
let tourT = 0;
let tourPath: { x: number; y: number }[] = [];
let tourLen = 0;
let game: Game | null = null;
let mode: "campaign" | "daily" = "campaign";
let paused = false;
// Ghosts: the stored best run for this planet, and the one being recorded.
let introFor: unknown = null;
let ghost: Ghost | null = null;
let rec: number[] = [];
let recNext = 0;
// Frame loop + idle.
let last = performance.now();
let idleFor = 0;
let running = false;
// Frame-rate cap: time since the last drawn frame, carried over so a 90 Hz screen still averages
// the cap; and when anything last woke the loop (input), for the idle throttle.
let owed = 0;
let lastFrame = 0;
let lastInput = performance.now();
let lastMap = 0;
// Governor.
let avgMs = 16,
    slowFor = 0,
    graceUntil = 0,
    lastGov = 0,
    govLevel: unknown = null;

// ---- Options ----------------------------------------------------------------------------------

function applyOptions(changed?: string) {
    const o = save.options;
    setVolumes(o.music, o.sfx);
    setStickThrust(o.stickThrust);
    document.body.classList.toggle("lefty", o.lefty);
    setColourBlind(o.colourBlind);
    if (game) game.assist = o.assist;
    if (changed === "ghost" && !o.ghost) ghost = null;
    persist();
}

// ---- Events -----------------------------------------------------------------------------------

function onEvent(e: GameEvent, x: number, y: number) {
    sfx[e]?.();
    if (e === "bigBoom" || e === "boom") view.explode(x, y, e === "bigBoom");
    const b = BURSTS[e];
    if (b) view.burst(x, y, ...b);
    const buzz = BUZZ[e];
    if (buzz) navigator.vibrate?.(buzz);
    if (e === "land") view.landed(0.6);
    if (e === "hit") view.scorch(x, y);
    if (e === "shieldHit") flashEdge();
    if (e === "complete") setTimeout(showSummary, 1400);
    if (e === "gameover") {
        setPause(true);
        if (game && mode === "campaign") void offerScore(game);
    }
}

/** World → screen for the HUD's edge markers. */
const project = (x: number, y: number, out: { x: number; y: number }) => view.project(x, y, out);

/** A brief red flash around the screen edges (shield took a hit). */
function flashEdge() {
    const v = $("vignette");
    v.classList.remove("flash");
    void v.offsetWidth; // restart the animation
    v.classList.add("flash");
}

// ---- Runs and menus ---------------------------------------------------------------------------

function startRun(n: number, seed?: number) {
    unlock();
    enterFullscreen();
    void keepAwake(true);
    closeSheet();
    mode = seed === undefined ? "campaign" : "daily";
    game = new Game(n, seed);
    game.onEvent = onEvent;
    game.assist = save.options.assist;
    introFor = null;
    hintsShown.clear();
    setPause(false);
    hud.hidden = false;
    $("minimap").hidden = false;
    document.body.classList.add("playing");
    boot.classList.add("dismissed");
    setTimeout(() => game && boot.classList.add("gone"), 700);
}

function showMenu() {
    void keepAwake(false);
    game = null;
    paused = false;
    pauseEl.classList.remove("open");
    closeSheet();
    hud.hidden = true;
    $("minimap").hidden = true;
    document.body.classList.remove("playing");
    boot.classList.remove("dismissed", "gone");
    boot.classList.add("ready");
    document.querySelector(".ls-best")!.textContent = save.best ? `Best ${save.best.toLocaleString()}` : "";
    const next = save.cleared + 1;
    renderMainMenu([
        ...(save.cleared > 0
            ? [{ label: "Continue", hint: `Planet ${next}: ${planetName(next)}`, action: () => startRun(next) }]
            : []),
        { label: "New game", hint: "From planet 1", action: newGame },
        { label: "Planet select", hint: `${save.cleared} cleared`, action: planetSelect },
        {
            label: "Daily planet",
            hint: save.daily[DAILY_KEY]
                ? `Today's best ${save.daily[DAILY_KEY].toLocaleString()}`
                : "Same for all today",
            action: () => startRun(DAILY_N, DAILY_SEED),
        },
        { label: "High scores", action: () => highScores(showMenu) },
        { label: "Hall of fame", action: () => void hallOfFame(showMenu) },
        { label: "Options", action: () => options(showMenu) },
        { label: "How to play", action: () => howto(showMenu) },
    ]);
    wake();
}

function newGame() {
    if (save.seenHowto) return startRun(1);
    howto(() => {
        save.seenHowto = true;
        persist();
        startRun(1);
    });
}

function howto(done: () => void) {
    const pages = HOWTO_PAGES.length;
    // The carousel pages animate their previews with a small WebGL renderer, freed on every page
    // change and when How to play closes.
    let stopPreviews = () => {};
    const leave = (next: () => void) => () => {
        stopPreviews();
        stopPreviews = () => {};
        next();
    };
    const page = (i: number): void => {
        showSheet({
            title: "How to play",
            body: howtoBody(i, BINDINGS),
            actions: [
                ...(i > 0 ? [{ label: "Back", action: leave(() => page(i - 1)) }] : []),
                i < pages - 1
                    ? { label: "Next", kbd: "Enter", primary: true, action: leave(() => page(i + 1)) }
                    : { label: "Let's fly", kbd: "Enter", primary: true, action: leave(done) },
            ],
            onBack: leave(i > 0 ? () => page(i - 1) : done),
        });
        const body = document.querySelector<HTMLElement>("#sheet .sheet-body")!;
        wireCarousels(body);
        stopPreviews = animatePreviews(body);
    };
    page(0);
}

// ---- High scores (this device) and Hall of fame (online, store/remote_scores.ts) ------------------------

/** The Hall of Fame: the thrust_force schema on the shared games Supabase project. */
const board = scoreboard("thrust_force");

/** A scores sheet; `back` runs on Back (the menu, or the game-over card regaining focus). */
function scoresSheet(title: string, body: string, back: () => void) {
    showSheet({ title, body, actions: [{ label: "Back", kbd: "Esc", primary: true, action: back }], onBack: back });
}

/** This device's High scores (save.scores); `mine` is highlighted. */
function highScores(back: () => void, mine?: ScoreRow) {
    const note = save.best
        ? `<p class="cr-note">On this device. Your best is ${save.best.toLocaleString()}.</p>`
        : `<p class="cr-note">On this device.</p>`;
    scoresSheet("High scores", note + scoresBody(save.scores, mine, "No scores yet. Finish a game to set one."), back);
}

/** The online Hall of Fame; the row matching `mine` is highlighted. */
async function hallOfFame(back: () => void, mine?: { username: string; score: number }) {
    const open = (body: string) => scoresSheet("Hall of fame", body, back);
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
 * Skipping still keeps the run on this device (under the last call sign used). Daily runs don't
 * count: one planet's score doesn't compare with a campaign's.
 */
async function offerScore(g: Game) {
    const local = localQualifies(g.score);
    let fame = false;
    if (board.enabled)
        try {
            fame = board.qualifies(g.score, await board.top());
        } catch (err) {
            console.warn(err);
        }
    if (game !== g || (!local && !fame) || sheetOpen()) return;
    // How far the run got, as both tables show it: "Planet 12 - Zoma".
    const level = `Planet ${g.levelNo} - ${g.level.name}`;
    const refocus = () => (closeSheet(), setPause(true));
    const made =
        fame && local ? "your High scores and the Hall of Fame" : fame ? "the Hall of Fame" : "your High scores";
    const form = nameForm(g.score, made, save.name, NAME_MAX);
    const input = form.querySelector("input")!;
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

function planetSelect() {
    showSheet({
        title: "Planet select",
        body: planetSelectBody(save.cleared, save.stars, (n) => startRun(n)),
        actions: [{ label: "Back", kbd: "Esc", action: showMenu }],
        onBack: showMenu,
    });
}

function options(back: () => void) {
    showSheet({
        title: "Options",
        body: optionsBody(save.options, (key) => {
            applyOptions(key);
            if (key === "tier") $("sheet-title").textContent = "Options — reload to apply quality";
        }),
        actions: [
            ...(save.options.tier !== INITIAL_TIER ? [{ label: "Reload now", action: () => location.reload() }] : []),
            { label: "Done", kbd: "Esc", primary: true, action: back },
        ],
        onBack: back,
    });
}

function showSummary() {
    const g = game;
    if (!g || !g.result || g.phase !== "complete") return;
    const r = g.result;
    if (mode === "campaign") {
        const { better, fastest, best } = recordResult(r);
        if (save.options.ghost && (!ghost || r.time < ghost.time)) saveGhost(r.n, r.time, rec);
        showSheet({
            title: `Planet ${r.n}: ${r.name} cleared`,
            body: summaryBody(r, better, { best, fastest }),
            actions: [
                { label: "Main menu", action: showMenu },
                { label: "Next planet", kbd: "Enter", primary: true, action: () => (closeSheet(), g.next()) },
            ],
            onBack: showMenu,
        });
    } else {
        const prev = save.daily[DAILY_KEY] ?? 0;
        save.daily[DAILY_KEY] = Math.max(prev, g.score);
        save.best = Math.max(save.best, g.score);
        persist();
        if (save.options.ghost && (!ghost || r.time < ghost.time)) saveGhost(`d${DAILY_SEED}`, r.time, rec);
        showSheet({
            title: `Daily planet: ${r.name} cleared`,
            body: summaryBody(r, g.score > prev),
            actions: [{ label: "Main menu", kbd: "Enter", primary: true, action: showMenu }],
            onBack: showMenu,
        });
    }
}

function setPause(open: boolean) {
    const over = !!game && game.phase === "over";
    if (game && game.score > save.best) {
        save.best = game.score;
        persist();
    }
    paused = open;
    pauseEl.dataset.kind = over ? "over" : "pause";
    $("pause-title").textContent = over ? "Mission over" : "Paused";
    document.querySelector("#pause .p-score")!.textContent = game
        ? `Score ${game.score.toLocaleString()} · Planet ${game.levelNo}: ${game.level.name} · Best ${save.best.toLocaleString()}`
        : "";
    if (over && game) {
        const s = game.stats;
        document.querySelector("#pause .p-stats")!.innerHTML = [
            ["Planets cleared", s.planets],
            ["Pods recovered", s.pods],
            ["Reactors destroyed", s.reactors],
            ["Turrets destroyed", s.turrets],
            ["Mines cleared", s.mines],
            ["Flight time", clock(s.time)],
        ]
            .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`)
            .join("");
    }
    $("pause-restart").querySelector("span")!.textContent = over ? "Fly again" : "Restart planet";
    $("pause-share").querySelector("span")!.textContent = "Share result";
    $("pause-mute").querySelector("span")!.textContent = `Sound ${isMuted() ? "off" : "on"}`;
    pauseEl.classList.toggle("open", open);
    wake();
    if (open) (over ? $("pause-restart") : $("pause-resume")).focus({ preventScroll: true });
    else unlock();
}

function restart() {
    if (!game) return;
    startRun(game.levelNo, mode === "daily" ? DAILY_SEED : undefined);
}

async function share() {
    if (!game) return;
    const s = game.stats;
    const text = `Thrust Force: reached Planet ${game.levelNo} (${game.level.name}) with ${game.score.toLocaleString()} points. ${s.planets} planets cleared, ${s.reactors} reactors destroyed.`;
    const label = $("pause-share").querySelector("span")!;
    try {
        if (navigator.share) await navigator.share({ text, url: location.href });
        else {
            await navigator.clipboard.writeText(`${text} ${location.href}`);
            label.textContent = "Copied!";
        }
    } catch {
        label.textContent = "Couldn't share";
    }
}

// ---- Commands ---------------------------------------------------------------------------------

function onKey(e: KeyboardEvent) {
    if (e.repeat) return;
    const vertical = e.code === "ArrowDown" || e.code === "ArrowUp";
    if (sheetOpen()) {
        if (e.code === "Escape") menuBack();
        else if (vertical) menuNav(e.code === "ArrowDown" ? 1 : -1);
        return;
    }
    if (!game) {
        if (vertical) menuNav(e.code === "ArrowDown" ? 1 : -1);
        return;
    }
    const over = game.phase === "over";
    if (paused && vertical) menuNav(e.code === "ArrowDown" ? 1 : -1);
    else if (e.code === "Escape" || e.code === "KeyP") {
        if (!over) setPause(!paused);
    } else if ((e.code === "KeyR" && paused) || (e.code === "Enter" && over)) restart();
    else if (e.code === "KeyQ" && paused) showMenu();
    else if (e.code === "KeyN") minimap.toggle();
    else if (e.code === "KeyM") {
        toggleMute();
        if (paused) setPause(true);
    }
}

function onPad(b: "pause" | "up" | "down" | "select" | "back") {
    wake();
    const inMenu = sheetOpen() || !game || paused;
    if (b === "pause") {
        if (game && game.phase !== "over" && !sheetOpen()) setPause(!paused);
    } else if (!inMenu) return;
    else if (b === "up" || b === "down") menuNav(b === "down" ? 1 : -1);
    else if (b === "select") menuSelect();
    else if (b === "back") {
        if (sheetOpen()) menuBack();
        else if (paused && game?.phase !== "over") setPause(false);
    }
}

function wireEvents() {
    addEventListener("keydown", onKey);
    $("pause-resume").addEventListener("click", () => setPause(false));
    $("pause-restart").addEventListener("click", restart);
    $("pause-share").addEventListener("click", share);
    $("pause-menu").addEventListener("click", showMenu);
    // The run stays paused under the sheet; Done reopens the pause dialog.
    $("pause-options").addEventListener("click", () => {
        pauseEl.classList.remove("open");
        options(() => (closeSheet(), setPause(true)));
    });
    $("pause-mute").addEventListener("click", () => {
        toggleMute();
        setPause(true);
    });
    pauseEl.addEventListener("click", (e) => {
        if (e.target === pauseEl && game?.phase !== "over") setPause(false);
    });
    $("t-pause").addEventListener("click", () => {
        if (game && game.phase !== "over") setPause(true);
    });
    setPadHandler(onPad);
    // Gamepads can't wake an idle loop by events, so poll their buttons slowly while idle.
    setInterval(() => !running && pollPads(), 120);
    // Any input or resize wakes an idle loop; losing focus or hiding the tab pauses the game.
    for (const ev of ["keydown", "pointerdown", "pointermove", "wheel", "resize"] as const)
        addEventListener(ev, wake, { passive: true });
    addEventListener("blur", () => {
        clearInput();
        if (game && game.phase === "play" && !sheetOpen()) setPause(true);
    });
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
            if (game && game.phase === "play" && !paused && !sheetOpen()) setPause(true);
            // Hidden tabs get no animation frames, so the idle countdown never runs: silence the
            // audio (and its scheduler) now rather than playing on in the background.
            suspendAudio();
            return;
        }
        if (game) void keepAwake(true); // browsers drop the lock when hidden
        if (!game || !paused) unlock(); // back to the menu tour or a run: sound resumes
        wake();
    });
    // Menu sounds: a tick when the highlight moves (keyboard, gamepad or mouse), a chirp on select.
    let lastHover: Element | null = null;
    const MENU_CTRL = ".menu-btn, #sheet button, #pause button";
    document.addEventListener("focusin", (e) => {
        const t = e.target as Element;
        if (t.matches(MENU_CTRL) && t !== lastHover) sfx.uiMove();
        lastHover = t;
    });
    document.addEventListener("pointerover", (e) => {
        const t = (e.target as Element).closest(MENU_CTRL);
        if (t && t !== lastHover) {
            lastHover = t;
            sfx.uiMove();
        }
    });
    document.addEventListener("click", (e) => (e.target as Element).closest(MENU_CTRL) && sfx.uiSelect(), true);
    // The first press anywhere unlocks audio, so menus can make sound before a run starts.
    addEventListener("pointerdown", unlock, { once: true });
    addEventListener("keydown", unlock, { once: true });
}

// ---- Hints (early planets) --------------------------------------------------------------------

function hints(g: Game) {
    if (!save.options.hints || mode !== "campaign" || g.levelNo > 2 || g.phase !== "play") return;
    const s = g.ship,
        lv = g.level;
    const hint = (id: string, when: boolean, msg: string) => {
        if (!when || hintsShown.has(id) || g.messageTime > 0.5) return;
        hintsShown.add(id);
        g.say(msg, 4);
    };
    hint(
        "pod",
        !g.pod.attached && Math.hypot(s.x - g.pod.x, s.y - g.pod.y) < 9,
        `Hold ${KEY_NAME.shield} near the pod to latch on`
    );
    hint("out", g.pod.attached, "Now fly up and out through the sky with it");
    hint("fuel", g.fuel < 35, `Low fuel: land on a green pad, or hover over a fuel cell holding ${KEY_NAME.shield}`);
    hint(
        "turret",
        lv.turrets.some((t) => t.alive && Math.hypot(t.x - s.x, t.y - s.y) < lv.diff.turretRange),
        `Turrets fire when they see you: shoot them (${KEY_NAME.fire}) or shield`
    );
    hint("checkpoint", g.checkpoint === 0, "Checkpoint: you'll respawn here");
}

// ---- Ghosts -----------------------------------------------------------------------------------

function onPlanetLoaded(g: Game) {
    introFor = g.level;
    showIntro(g.level, themeFor(g.levelNo).name, mode === "daily" ? "Daily planet" : `Planet ${g.levelNo}`);
    ghost = save.options.ghost ? loadGhost(mode === "daily" ? `d${DAILY_SEED}` : g.levelNo) : null;
    rec = [];
    recNext = 0;
}

function recordGhost(g: Game) {
    while (g.time >= recNext && (g.phase === "play" || g.phase === "dead")) {
        rec.push(g.ship.x, g.ship.y, Math.atan2(Math.sin(g.ship.a), Math.cos(g.ship.a)));
        recNext += GHOST_DT;
    }
}

// ---- Frame loop, idle, governor ---------------------------------------------------------------

function wake() {
    idleFor = 0;
    lastInput = performance.now();
    if (running || !view) return;
    running = true;
    last = lastFrame = lastInput;
    owed = 1000; // draw the first frame at once
    requestAnimationFrame(frame);
}

function frame(now: number) {
    // Cap the render rate: the tier's maxFps in play, idleFps once nobody has touched anything for
    // IDLE_AFTER s outside play. Skipped frames re-arm and return before any work.
    const playing = !!game && !paused && game.phase === "play";
    const quiet = !playing && (now - lastInput) / 1000 > IDLE_AFTER;
    const fps = quiet ? settings.idleFps : settings.maxFps;
    if (fps) {
        owed += now - lastFrame;
        lastFrame = now;
        const min = 1000 / fps;
        if (owed < min - 1) {
            requestAnimationFrame(frame);
            return;
        }
        owed = Math.min(owed - min, min);
    }
    let dt = Math.min((now - last) / 1000, 1 / 20);
    last = now;
    // Behind the main menu (no run, no sheet open) the attract planet tours, so the loop stays on,
    // until TOUR_IDLE_STOP s without input.
    const touring = !game && !STILL && !sheetOpen() && (now - lastInput) / 1000 < TOUR_IDLE_STOP;
    const active = (!!game && !paused) || touring;
    idleFor = active ? 0 : idleFor + dt;
    if (idleFor > SETTLE) {
        running = false;
        suspendAudio();
        return;
    }
    requestAnimationFrame(frame);
    if (game && active) {
        if (game.level !== introFor) onPlanetLoaded(game);
        if (game.assist.slow) dt *= 0.75;
        game.update(dt, steer(game.ship.a));
        drawHud(game, project);
        hints(game);
        recordGhost(game);
        const gp = ghost ? ghostPose(ghost, game.time) : null;
        view.setGhost(gp);
        minimap.ghost = gp;
        if (now - lastMap > 66) {
            lastMap = now; // the minimap is coarse: 15 Hz is plenty
            minimap.draw(game);
        }
        govern(now, game);
    } else if (!game) {
        view.setGhost(null);
        if (touring) tour(dt);
    }
    setEngine(!!game && active && game.thrusting && game.phase === "play");
    setMusicIntensity(game ? (game.critical >= 0 ? 1 : 0.2) : 0);
    view.sync(game ?? attract, paused ? 0 : dt);
}

/**
 * Menu backdrop like a demo reel: fly the attract ship along the current planet's shaft so the
 * camera tours it, then move on to the next planet, through every theme. The path is a smooth
 * Catmull-Rom curve through the start, the switchbacks (each leg is carved tunnel) and the pod
 * chamber; the ship covers its last TOUR_SPEED × TOUR_SECONDS units, surging and easing, drifting
 * a little side to side, leaning into turns and firing its engine when it brakes. The attract
 * Game is never simulated.
 */
function tour(dt: number) {
    tourT += dt;
    if (tourT > TOUR_SECONDS || !tourPath.length) {
        if (tourPath.length) attract = new Game((attract.levelNo % TOUR_PLANETS) + 1);
        tourT = 0;
        const lv = attract.level;
        tourPath = spline([lv.start, ...lv.checkpoints, { x: lv.pod.x, y: lv.pod.y + 2.5 }]);
        tourLen = 0;
        for (let i = 1; i < tourPath.length; i++)
            tourLen += Math.hypot(tourPath[i].x - tourPath[i - 1].x, tourPath[i].y - tourPath[i - 1].y);
    }
    // Progress u: eased in and out, with a gentle surge (still always forward: the sine term's
    // slope never outweighs the ease's in the middle, and both vanish at the ends).
    const k = Math.min(1, tourT / TOUR_SECONDS);
    const u = k * k * (3 - 2 * k) + 0.03 * Math.sin(6 * Math.PI * k);
    const span = Math.min(tourLen, TOUR_SPEED * TOUR_SECONDS);
    let d = tourLen - span + span * u;
    let x = tourPath[tourPath.length - 1].x,
        y = tourPath[tourPath.length - 1].y,
        nx = 0,
        ny = 0;
    for (let i = 1; i < tourPath.length; i++) {
        const a = tourPath[i - 1],
            b = tourPath[i];
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        if (d <= len) {
            x = a.x + ((b.x - a.x) * d) / len;
            y = a.y + ((b.y - a.y) * d) / len;
            nx = -(b.y - a.y) / len; // normal to the path, for the side-to-side drift
            ny = (b.x - a.x) / len;
            break;
        }
        d -= len;
    }
    const drift = 0.9 * Math.sin(tourT * 1.3) * Math.sin(Math.PI * k);
    x += nx * drift;
    y += ny * drift;
    // Velocity (smoothed) and acceleration drive the lean and the engine, like a pilot flying.
    const s = attract.ship;
    const h = Math.max(dt, 1e-3);
    const vx = s.vx + ((x - s.x) / h - s.vx) * Math.min(1, dt * 8),
        vy = s.vy + ((y - s.y) / h - s.vy) * Math.min(1, dt * 8);
    const ax = (vx - s.vx) / h,
        ay = (vy - s.vy) / h;
    const lean = Math.max(-0.7, Math.min(0.7, -vx * 0.05 - ax * 0.06));
    s.a += (lean - s.a) * Math.min(1, dt * 4);
    attract.thrusting = tourT > 0.3 && ay > 1.2; // braking a descent, or climbing
    Object.assign(s, { x, y, vx, vy });
}

/** A Catmull-Rom curve through pts, sampled 10 times per segment. */
function spline(pts: { x: number; y: number }[]) {
    const out: { x: number; y: number }[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)],
            p1 = pts[i],
            p2 = pts[i + 1],
            p3 = pts[Math.min(pts.length - 1, i + 2)];
        for (let j = 0; j < 10; j++) {
            const t = j / 10,
                t2 = t * t,
                t3 = t2 * t;
            const c = (a: number, b: number, e: number, f: number) =>
                0.5 * (2 * b + (e - a) * t + (2 * a - 5 * b + 4 * e - f) * t2 + (3 * b - a - 3 * e + f) * t3);
            out.push({ x: c(p0.x, p1.x, p2.x, p3.x), y: c(p0.y, p1.y, p2.y, p3.y) });
        }
    }
    out.push(pts[pts.length - 1]);
    return out;
}

function govern(now: number, g: Game) {
    const ms = now - lastGov;
    lastGov = now;
    if (ms > 250 || document.hidden) return; // first frame after a pause / tab switch
    if (g.level !== govLevel) {
        govLevel = g.level; // new planet: rock is streaming in, don't judge yet
        graceUntil = now + GRACE * 1000;
    }
    avgMs += (ms - avgMs) * 0.05;
    if (now < graceUntil) return;
    slowFor = avgMs > SLOW_MS ? slowFor + ms / 1000 : 0;
    if (slowFor < SLOW_FOR) return;
    slowFor = 0;
    graceUntil = now + GRACE * 1000;
    if (view.degrade()) console.info(`[thrust-force] slow frames (${avgMs.toFixed(1)} ms): quality stepped down`);
}

// ---- Boot -------------------------------------------------------------------------------------

/**
 * Yield to the browser: the next animation frame (so the splash paints), or, in a hidden tab
 * (which gets no animation frames), the next task, so boot still finishes in the background.
 */
function nextFrame() {
    return new Promise<void>((r) => (document.hidden ? setTimeout(r) : requestAnimationFrame(() => r())));
}

/** Show boot step i (progress k within it, 0..1), then yield a frame so the bar paints. */
async function step(i: number, k = 0) {
    tip.textContent = `${STEPS[i]}…`;
    bar.style.width = `${((i + k) / STEPS.length) * 100}%`;
    await nextFrame();
}

function fail(msg: string) {
    boot.classList.remove("ready", "dismissed", "gone");
    const sub = document.querySelector(".ls-sub")!;
    sub.classList.add("error");
    sub.textContent = msg;
}

/** Installable / offline play (public/sw.js). Production builds only: never on the dev server. */
function registerServiceWorker() {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
}

function watchContext(canvas: HTMLCanvasElement) {
    canvas.addEventListener("webglcontextlost", (e) => {
        e.preventDefault();
        if (!sessionStorage.getItem("tf-ctx-reload")) {
            sessionStorage.setItem("tf-ctx-reload", "1");
            location.reload();
        } else fail("The graphics context was lost. Close other tabs or apps and reload the page.");
    });
    setTimeout(() => sessionStorage.removeItem("tf-ctx-reload"), 60000);
}

async function startup() {
    try {
        await step(0);
        const tier = detectTier(INITIAL_TIER === "auto" ? undefined : (INITIAL_TIER as Tier));
        if (tier === "none")
            return fail(
                "This browser or device has no WebGL2, which Thrust Force needs. Try a current Chrome, Edge, Firefox or Safari."
            );
        document.documentElement.dataset.tier = tier;
        settings = TIER_SETTINGS[tier];
        view = new View($("app"), settings);
        watchContext(view.renderer.domElement);
        await step(1);
        attract = new Game(1);
        await step(2);
        // Rock in ~12 ms slices with a frame between, so the bar moves and the splash stays
        // animated even on a phone where the whole planet takes a few hundred ms to build.
        // prime(), not sync(): nothing is drawn until warmup() has compiled the shaders in
        // parallel, so no frame stalls on a synchronous compile.
        view.prime(attract); // cheap parts now; rock chunks queued
        const total = view.pendingChunks;
        while (view.pendingChunks > 0) {
            view.pump(12, attract.ship.y);
            await step(2, 1 - view.pendingChunks / total);
        }
        await step(3);
        await view.warmup();
        // Wait for the web fonts (capped) so menu labels don't reflow when they arrive.
        await step(4);
        await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))]);
        bar.style.width = "100%";
        applyOptions();
        showMenu();
        registerServiceWorker();
    } catch (err) {
        fail(`Could not start WebGL: ${(err as Error).message}. Adding ?tier=low to the address may help.`);
    }
}

// ---- Start-up ---------------------------------------------------------------------------------

applyUiColors();
setupInput();
document.querySelector("#pause .bindings")!.innerHTML = BINDINGS;
document.querySelector(".ls-controls")!.textContent = HELP.slice(0, 4)
    .map(([k, v]) => `${k} ${v}`)
    .join("   ·   ");
wireEvents();
void startup();

// Test hooks (scripts/smoke.py reads state through these).
Object.defineProperty(window, "__game", { get: () => game });
Object.defineProperty(window, "__running", { get: () => running });
