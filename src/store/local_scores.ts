/**
 * Local scores — everything the game remembers between visits, in localStorage: progress, medals,
 * best times, daily-planet bests, this device's High scores, options, and ghost runs.
 *
 * Purpose
 *   One typed place for persistence, so no other module touches localStorage keys directly
 *   (audio's mute flag excepted, which predates it).
 *
 * Operations
 *   - save: the loaded SaveData (cleared = highest planet completed, stars per planet, best score,
 *     daily bests by date, seenHowto, options). persist() writes it back as JSON ('tf-save').
 *   - recordResult(result): updates cleared, best stars for that planet; returns true for a new best.
 *   - Options: music / sfx volume, quality tier override, stick thrust threshold, left-handed touch
 *     layout, colour-blind markers, hints, ghost, and the three assists.
 *   - Ghosts: a ghost is the ship's (x, y, angle) sampled every GHOST_DT seconds of planet time
 *     on the fastest completion, and the fastest time per planet (bestTime). saveGhost /
 *     loadGhost store one ghost per campaign planet ('tf-ghost-<n>') or daily planet
 *     ('tf-ghost-d<yyyymmdd>') as
 *     base64 Int16 triples (x, y × 50, angle × 1000), about 5 kB for a 90 s run.
 *   - localQualifies(score) / addLocalScore(name, score, level): this device's High scores table
 *     (save.scores: the top LOCAL_MAX campaign runs, best first, ties to the earlier run; the
 *     online Hall of Fame is store/remote_scores.ts). save.name is the call sign last signed.
 *   - todaySeed(): yyyymmdd as a number, the daily planet's layout seed.
 *   - ghostPose interpolates the angle the short way round, so a ghost never spins when its
 *     recorded heading crosses ±180°.
 *   - Headless (no window, e.g. scripts/check.ts): load() returns defaults without touching
 *     storage.
 *
 * Usage
 *   main.ts reads save.options at boot, calls recordResult() on each completed planet,
 *   saveGhost() when a run beats the stored one, persist() after changes.
 *
 * Highlights
 *   - Defensive load: missing or corrupt JSON falls back to defaults, merged field by field, so
 *     adding an option never breaks an old save.
 *   - Storage can be unavailable (private mode, quota): every write is try/caught; the game
 *     just doesn't remember.
 *
 * See also: main.ts, ui/menu.ts (planet select, options); CONTRIBUTING.md "12. UI".
 */
import type { Assist, Result } from "../core/game";
import type { ScoreRow } from "./remote_scores";

export interface Options {
    music: number;
    sfx: number;
    tier: "auto" | "high" | "mobile-high" | "mid" | "low";
    stickThrust: number; // stick push that also thrusts, 0.6..0.95
    lefty: boolean; // touch: stick on the right, buttons on the left
    colourBlind: boolean; // minimap markers in a colour-blind-safe set
    hints: boolean;
    ghost: boolean;
    assist: Assist;
}

export interface SaveData {
    cleared: number;
    stars: Record<number, number>;
    /** Fastest completion time (s) per campaign planet. */
    bestTime: Record<number, number>;
    best: number;
    daily: Record<string, number>;
    /** Call sign last signed on a high-score table. */
    name: string;
    /** This device's High scores (campaign runs), best first: the same rows as the Hall of Fame's. */
    scores: ScoreRow[];
    seenHowto: boolean;
    options: Options;
}

export const GHOST_DT = 0.1;
/** How many runs the local High scores table keeps. */
export const LOCAL_MAX = 10;

const DEFAULTS: SaveData = {
    cleared: 0,
    stars: {},
    bestTime: {},
    best: 0,
    daily: {},
    name: "",
    scores: [],
    seenHowto: false,
    options: {
        music: 0.5,
        sfx: 1,
        tier: "auto",
        stickThrust: 0.75,
        lefty: false,
        colourBlind: false,
        hints: true,
        ghost: true,
        assist: { slow: false, autoLevel: false, freeShield: false },
    },
};

/** The loaded save (function declarations hoist, so load() is defined below). */
export const save: SaveData = load();

function load(): SaveData {
    // Headless (scripts/check.ts under Node): no browser storage, so start from defaults.
    if (typeof window === "undefined") return structuredClone(DEFAULTS);
    try {
        const raw = JSON.parse(localStorage.getItem("tf-save") ?? "{}");
        const legacyBest = Number(localStorage.getItem("tf-best") ?? 0);
        return {
            ...DEFAULTS,
            ...raw,
            best: Math.max(raw.best ?? 0, legacyBest),
            options: {
                ...DEFAULTS.options,
                ...raw.options,
                assist: { ...DEFAULTS.options.assist, ...raw.options?.assist },
            },
        };
    } catch {
        return structuredClone(DEFAULTS);
    }
}

export function persist() {
    if (typeof window === "undefined") return; // headless (scripts/check.ts): nothing to store
    try {
        localStorage.setItem("tf-save", JSON.stringify(save));
    } catch {
        /* storage unavailable: play on without remembering */
    }
}

/**
 * Record a completed planet. better: it beats the stored stars; fastest: it beats the stored
 * best time (or is the first); best: the best time before this run (undefined on a first clear).
 */
export function recordResult(r: Result) {
    save.cleared = Math.max(save.cleared, r.n);
    const better = r.stars > (save.stars[r.n] ?? -1);
    if (better) save.stars[r.n] = r.stars;
    const best: number | undefined = save.bestTime[r.n];
    const fastest = best === undefined || r.time < best;
    if (fastest) save.bestTime[r.n] = r.time;
    persist();
    return { better, fastest, best };
}

/** Whether a score makes this device's High scores table. */
export const localQualifies = (score: number) =>
    score > 0 && (save.scores.length < LOCAL_MAX || score > save.scores[save.scores.length - 1].score);

/**
 * Adds a run to the local table: best first, ties to whoever got there first (like the Hall of
 * Fame), the top LOCAL_MAX kept. Returns the row (the table highlights it), or undefined if it
 * didn't make it.
 */
export function addLocalScore(username: string, score: number, level: string, at = new Date().toISOString()) {
    if (!localQualifies(score)) return undefined;
    const row: ScoreRow = { username, score, level_reached: level, played_at: at };
    save.scores = [...save.scores, row]
        .sort((a, b) => b.score - a.score || a.played_at.localeCompare(b.played_at))
        .slice(0, LOCAL_MAX);
    persist();
    return row;
}

export function todaySeed(d = new Date()) {
    return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

// ---- Ghosts -----------------------------------------------------------------------------------

export interface Ghost {
    time: number; // completion time it was recorded on
    samples: Int16Array; // x*50, y*50, a*1000 triples every GHOST_DT
}

/** Ghost storage key: a campaign planet number, or "d<yyyymmdd>" for a daily planet. */
export type GhostKey = number | string;

export function saveGhost(n: GhostKey, time: number, samples: number[]) {
    const q = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) q[i] = Math.round(samples[i] * (i % 3 === 2 ? 1000 : 50));
    let bin = "";
    const bytes = new Uint8Array(q.buffer);
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    try {
        localStorage.setItem(`tf-ghost-${n}`, JSON.stringify({ time, data: btoa(bin) }));
    } catch {
        /* quota: keep the old ghost */
    }
}

export function loadGhost(n: GhostKey): Ghost | null {
    try {
        const raw = localStorage.getItem(`tf-ghost-${n}`);
        if (!raw) return null;
        const { time, data } = JSON.parse(raw);
        const bin = atob(data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return { time, samples: new Int16Array(bytes.buffer) };
    } catch {
        return null;
    }
}

/** Ghost pose at planet time t (linear interpolation), or null past its end. */
export function ghostPose(g: Ghost, t: number): { x: number; y: number; a: number } | null {
    const f = t / GHOST_DT;
    const i = Math.floor(f);
    const n = g.samples.length / 3;
    if (i >= n - 1) return null;
    const k = f - i,
        s = g.samples;
    const at = (j: number, c: number) => s[j * 3 + c] / (c === 2 ? 1000 : 50);
    return {
        x: at(i, 0) + (at(i + 1, 0) - at(i, 0)) * k,
        y: at(i, 1) + (at(i + 1, 1) - at(i, 1)) * k,
        a: at(i, 2) + Math.atan2(Math.sin(at(i + 1, 2) - at(i, 2)), Math.cos(at(i + 1, 2) - at(i, 2))) * k,
    };
}
