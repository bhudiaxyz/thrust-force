/**
 * Hud — the in-game heads-up display: score, planet, ships, fuel and reactor bars, countdown,
 * message line.
 *
 * Purpose
 *   Mirrors Game state into the #hud DOM overlay, cheaply enough to run every frame on phones.
 *
 * Operations
 *   - drawHud(game): computes each displayed value as a string and hands it to put(), which
 *     writes to the DOM only when the string differs from last time. Fuel width is rounded to
 *     0.5%, the reactor bar to 1% and message opacity to 0.01, so steady values cause no writes.
 *   - drawHud(game, project): also the landing readout (#h-land: "LANDING OK", "TOO FAST" or
 *     "LEVEL OUT" while within 3 units of the ground and heading for it, from game.ground /
 *     landOk) and edge markers: arrows at the screen edge toward the pod (until latched) and,
 *     under 60% fuel, the nearest fuel cell and pad, shown only while the target is off screen.
 *     project (View.project) maps world points to the screen. Both go through the change cache.
 *   - Screen-edge glow (#vignette): toggles 'low-fuel' (slow red pulse under 20 fuel) and
 *     'critical' (fast amber pulse during the reactor countdown) through the same change cache.
 *
 * Usage
 *   main.ts calls drawHud(game) every active frame after game.update().
 *
 * Highlights
 *   - Writing identical text or styles every frame still triggers style recalculation, which
 *     shows up as jank on phones; the cache makes a steady HUD free.
 *   - #hud is pointer-events: none, so it never intercepts touches meant for the game.
 *
 * See also: main.ts, core/game.ts, index.html (#hud), styles.css; CONTRIBUTING.md "12. UI".
 */
import { CFG, type Game } from "../core/game";

/** World → normalised device coordinates (-1..1, y up), supplied by the View. */
export type Project = (x: number, y: number, out: { x: number; y: number }) => void;
/** Edge markers: what each points at. Fuel and pads only show when the tank is under FUEL_HINT. */
const MARKS = ["pod", "fuel", "pad"] as const;
const FUEL_HINT = 60;
/** Screen inset (NDC) markers sit at, and the on-screen box inside which they hide. */
const EDGE_X = 0.9,
    EDGE_Y = 0.82;

const score = el("h-score"),
    lives = el("h-lives"),
    level = el("h-level"),
    fuel = el("h-fuel"),
    reactor = el("h-reactor"),
    count = el("h-count"),
    msg = el("h-msg"),
    vignette = el("vignette");
// Created here (not in index.html): the landing readout and one edge marker per MARKS kind.
const hud = el("hud");
const land = document.createElement("div");
land.id = "h-land";
land.setAttribute("aria-live", "polite");
const marks = MARKS.map((kind) => {
    const m = document.createElement("div");
    m.className = `edge-mark ${kind}`;
    m.setAttribute("aria-hidden", "true");
    m.innerHTML = `<span class="arrow">➤</span><span class="tag">${kind === "pod" ? "POD" : kind === "fuel" ? "FUEL" : "PAD"}</span>`;
    m.hidden = true;
    return m;
});
hud.append(land, ...marks);
const ndc = { x: 0, y: 0 };

const cache = new Map<string, string>();
function el(id: string) {
    return document.getElementById(id)!;
}

function put(key: string, v: string, write: (v: string) => void) {
    if (cache.get(key) === v) return;
    cache.set(key, v);
    write(v);
}

export function drawHud(g: Game, project?: Project) {
    put("score", g.score.toLocaleString(), (v) => (score.textContent = v));
    put("lives", "▲".repeat(Math.max(0, g.lives)), (v) => (lives.textContent = v));
    put("level", `Planet ${g.levelNo}: ${g.level.name}`, (v) => (level.textContent = v));
    put("fuel", `${Math.round((g.fuel / CFG.fuelMax) * 200) / 2}%`, (v) => (fuel.style.width = v));
    put("low", String(g.fuel < 20), (v) => fuel.classList.toggle("low", v === "true"));
    put("reactor", `${Math.round((g.reactorHp / g.level.reactorHp) * 100)}%`, (v) => (reactor.style.width = v));
    put("count", g.critical >= 0 ? g.critical.toFixed(1) : "", (v) => (count.textContent = v));
    put("msg", g.messageTime > 0 ? g.message : "", (v) => (msg.textContent = v));
    put("lowFuel", String(g.fuel < 20 && g.phase === "play"), (v) =>
        vignette.classList.toggle("low-fuel", v === "true")
    );
    put("critical", String(g.critical >= 0), (v) => vignette.classList.toggle("critical", v === "true"));
    put("msgA", Math.min(1, Math.max(0, g.messageTime * 2)).toFixed(2), (v) => (msg.style.opacity = v));
    drawLanding(g);
    if (project) drawMarks(g, project);
}

/** Near the ground and heading for it: "LANDING OK", or why a touchdown would crash. */
function drawLanding(g: Game) {
    const s = g.ship,
        down = g.level.gravity >= 0 ? 1 : -1;
    const show = g.phase === "play" && g.ground >= 0 && g.ground < 3 && s.vy * down < -0.3;
    const text = !show ? "" : g.landOk ? "LANDING OK" : Math.hypot(s.vx, s.vy) >= 5 ? "TOO FAST" : "LEVEL OUT";
    put("land", text, (v) => {
        land.textContent = v;
        land.className = v === "LANDING OK" ? "ok" : v ? "bad" : "";
    });
}

/** Arrows at the screen edge toward the pod (until latched) and, when low, fuel and a pad. */
function drawMarks(g: Game, project: Project) {
    const s = g.ship,
        lv = g.level,
        play = g.phase === "play";
    const nearest = <T extends { x: number; y: number }>(list: T[], ok: (t: T) => boolean) => {
        let best: T | null = null,
            bd = Infinity;
        for (const t of list) {
            const d = Math.hypot(t.x - s.x, t.y - s.y);
            if (ok(t) && d < bd) [best, bd] = [t, d];
        }
        return best;
    };
    const low = g.fuel < FUEL_HINT;
    const targets = [
        play && !g.pod.attached ? g.pod : null,
        play && low ? nearest(lv.fuel, (f) => f.amount > 0) : null,
        play && low && lv.gravity > 0 ? nearest(lv.pads, () => true) : null,
    ];
    targets.forEach((t, k) => {
        let v = "";
        if (t) {
            project(t.x, t.y, ndc);
            if (Math.abs(ndc.x) > EDGE_X || Math.abs(ndc.y) > EDGE_Y) {
                // Pull it onto the edge box along the line from the screen centre.
                const sc = Math.max(Math.abs(ndc.x) / EDGE_X, Math.abs(ndc.y) / EDGE_Y);
                const x = (ndc.x / sc) * 50 + 50,
                    y = 50 - (ndc.y / sc) * 50;
                const deg = Math.round((Math.atan2(-ndc.y, ndc.x) * 180) / Math.PI / 3) * 3;
                v = `${x.toFixed(1)}|${y.toFixed(1)}|${deg}`;
            }
        }
        put(`mark${k}`, v, (val) => {
            const m = marks[k];
            m.hidden = !val;
            if (!val) return;
            const [x, y, deg] = val.split("|");
            m.style.left = `${x}%`;
            m.style.top = `${y}%`;
            (m.firstElementChild as HTMLElement).style.transform = `rotate(${deg}deg)`;
        });
    });
}
