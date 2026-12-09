/**
 * Menu — the main menu, dialog sheets (planet select, options, how to play, planet summary),
 * and the planet intro card.
 *
 * Purpose
 *   All screen-level UI that isn't the HUD or pause dialog, as small DOM builders over two hosts
 *   in index.html: .ls-menu (the splash doubles as the main menu) and #sheet (a modal dialog
 *   styled like #pause). main.ts owns the flow; this module only renders and reports choices.
 *
 * Operations
 *   - renderMainMenu(items): buttons into .ls-menu; the first enabled one takes focus.
 *   - showSheet({ title, body, actions, onBack }): opens #sheet with a body (HTML string or
 *     Node) and a row of action buttons; returns close(). Esc / gamepad B = onBack.
 *   - menuNav(dir) / menuSelect() / menuBack(): keyboard arrows and gamepad d-pad / A / B move
 *     focus through the visible menu or sheet (scrolling the item into view: the main menu scrolls
 *     on portrait phones) and press the focused control.
 *   - planetSelectBody(cleared, stars, onPick): a grid of unlocked planets (cleared + 1) with
 *     names and medal stars.
 *   - optionsBody(opts, onChange): sliders, selects and toggles bound to an Options object.
 *   - howtoBody(page, controls): How to play's four pages (HOWTO_PAGES): the rules, the
 *     controls, "Obstacles & dangers" and "Ship & helpers". The last two are carousels: one
 *     animated preview (render/preview.ts) at a time, ◀ ▶ to step through; wireCarousels(root)
 *     hooks them up. main.ts pages through them in a sheet.
 *   - summaryBody(result, best): bonus rows that count up, stars, par time, deaths.
 *   - showIntro(level, themeName): the 2.8 s planet title card with stats and a map preview.
 *
 * Usage
 *   main.ts: renderMainMenu on boot and on return to the menu; showSheet for every sub-screen;
 *   showIntro when a planet loads; menuNav / menuSelect / menuBack from keys and gamepads.
 *
 * Highlights
 *   - Everything is plain buttons and inputs, so mouse, touch, keyboard (Tab, arrows, Enter)
 *     and gamepads all work; focus moves into each sheet and returns when it closes.
 *   - Text comes in through textContent or escaped templates; planet names are generated, but
 *     nothing user-supplied is ever injected as HTML.
 *
 * See also: main.ts (flow), store/local_scores.ts (options, progress), ui/minimap.ts (preview), index.html
 * (#sheet, #intro, .ls-menu), styles.css; CONTRIBUTING.md "12. UI".
 */
import type { Result } from "../core/game";
import type { Level } from "../world/level";
import { Minimap } from "./minimap";
import { planetName } from "../world/names";
import type { Options } from "../store/local_scores";
import { isTouch } from "../player/input";
import type { PreviewId } from "../render/preview";
import type { ScoreRow } from "../store/remote_scores";

let onSheetBack: (() => void) | null = null; // the open sheet's Esc / B action
let introTimer = 0;

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export const starText = (n: number) => "★".repeat(n) + "☆".repeat(3 - n);
export const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

// ---- Main menu --------------------------------------------------------------------------------

export interface MenuItem {
    label: string;
    hint?: string;
    disabled?: boolean;
    action: () => void;
}

export function renderMainMenu(items: MenuItem[]) {
    const nav = $(".ls-menu");
    nav.replaceChildren(
        ...items.map((it) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "menu-btn";
            b.disabled = !!it.disabled;
            b.innerHTML = `<span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ""}`;
            b.addEventListener("click", (e) => {
                e.stopPropagation();
                it.action();
            });
            return b;
        })
    );
    nav.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus({ preventScroll: true });
}

// ---- Sheets -----------------------------------------------------------------------------------

export interface SheetAction {
    label: string;
    kbd?: string;
    primary?: boolean;
    action: () => void;
}

export const sheetOpen = () => $("#sheet").classList.contains("open");

export function showSheet(o: { title: string; body: string | Node; actions: SheetAction[]; onBack?: () => void }) {
    const sheet = $("#sheet");
    $("#sheet-title").textContent = o.title;
    const body = $("#sheet .sheet-body");
    if (typeof o.body === "string") body.innerHTML = o.body;
    else body.replaceChildren(o.body);
    $("#sheet .sheet-actions").replaceChildren(
        ...o.actions.map((a) => {
            const b = document.createElement("button");
            b.type = "button";
            if (a.primary) b.className = "primary";
            b.innerHTML = `<span>${esc(a.label)}</span>${a.kbd ? `<kbd>${esc(a.kbd)}</kbd>` : ""}`;
            b.addEventListener("click", a.action);
            return b;
        })
    );
    onSheetBack = o.onBack ?? null;
    sheet.classList.add("open");
    const first =
        sheet.querySelector<HTMLElement>(".sheet-actions .primary") ??
        sheet.querySelector<HTMLElement>(
            ".sheet-body button, .sheet-body input, .sheet-body select, .sheet-actions button"
        );
    first?.focus({ preventScroll: true });
    return closeSheet;
}

export function closeSheet() {
    $("#sheet").classList.remove("open");
    onSheetBack = null;
}

/** Focusable controls in whichever menu is on top (sheet, else the main menu). */
function focusables(): HTMLElement[] {
    const root = sheetOpen() ? $("#sheet") : $("#pause").classList.contains("open") ? $("#pause") : $(".ls-menu");
    return [...root.querySelectorAll<HTMLElement>("button:not([disabled]), input, select")].filter(
        (e) => e.offsetParent !== null
    );
}

export function menuNav(dir: 1 | -1) {
    const els = focusables();
    if (!els.length) return;
    const i = els.indexOf(document.activeElement as HTMLElement);
    const el = els[(i + dir + els.length) % els.length];
    el.focus({ preventScroll: true });
    // The main menu scrolls on portrait phones: bring the highlighted item into view (only as far
    // as needed, so nothing jumps when it's already visible).
    el.scrollIntoView({ block: "nearest" });
}

export function menuSelect() {
    const el = document.activeElement as HTMLElement | null;
    if (el && focusables().includes(el)) el.click();
}

export function menuBack() {
    onSheetBack?.();
}

// ---- Planet select ----------------------------------------------------------------------------

export function planetSelectBody(cleared: number, stars: Record<number, number>, onPick: (n: number) => void) {
    const grid = document.createElement("div");
    grid.className = "planet-grid";
    for (let n = 1; n <= cleared + 1; n++) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "planet-btn";
        b.innerHTML = `<b>${n}</b><span>${esc(planetName(n))}</span><i>${n <= cleared ? starText(stars[n] ?? 0) : "new"}</i>`;
        b.addEventListener("click", () => onPick(n));
        grid.append(b);
    }
    return grid;
}

// ---- Options ----------------------------------------------------------------------------------

export function optionsBody(o: Options, onChange: (key: string) => void) {
    const f = document.createElement("div");
    f.className = "options";
    const row = (label: string, control: HTMLElement, note = "") => {
        const l = document.createElement("label");
        l.className = "opt";
        l.innerHTML = `<span>${esc(label)}${note ? `<small>${esc(note)}</small>` : ""}</span>`;
        l.append(control);
        f.append(l);
    };
    const range = (val: number, min: number, max: number, step: number, set: (v: number) => void, key: string) => {
        const i = document.createElement("input");
        Object.assign(i, { type: "range", min, max, step, value: String(val) });
        i.addEventListener("input", () => {
            set(Number(i.value));
            onChange(key);
        });
        return i;
    };
    const check = (val: boolean, set: (v: boolean) => void, key: string) => {
        const i = document.createElement("input");
        i.type = "checkbox";
        i.checked = val;
        i.addEventListener("change", () => {
            set(i.checked);
            onChange(key);
        });
        return i;
    };
    const head = (t: string) => {
        const h = document.createElement("h3");
        h.textContent = t;
        f.append(h);
    };

    head("Sound");
    row(
        "Music",
        range(o.music, 0, 1, 0.05, (v) => (o.music = v), "volume")
    );
    row(
        "Effects",
        range(o.sfx, 0, 1, 0.05, (v) => (o.sfx = v), "volume")
    );

    head("Display");
    const tier = document.createElement("select");
    for (const [v, t] of [
        // main.ts sets data-tier to the tier this boot runs.
        ["auto", `Auto (${document.documentElement.dataset.tier ?? "recommended"})`],
        ["high", "High"],
        ["mobile-high", "Mobile high"],
        ["mid", "Medium"],
        ["low", "Low"],
    ])
        tier.add(new Option(t, v, false, o.tier === v));
    tier.addEventListener("change", () => {
        o.tier = tier.value as Options["tier"];
        onChange("tier");
    });
    row("Quality", tier, "Applies after reload");
    row(
        "Colour-blind minimap",
        check(o.colourBlind, (v) => (o.colourBlind = v), "colourBlind")
    );
    row(
        "Show best-run ghost",
        check(o.ghost, (v) => (o.ghost = v), "ghost")
    );

    head("Controls");
    row(
        "Stick thrust point",
        range(o.stickThrust, 0.6, 0.95, 0.05, (v) => (o.stickThrust = v), "stick"),
        "How far the touch / gamepad stick is pushed before it also thrusts"
    );
    if (isTouch)
        row(
            "Left-handed layout",
            check(o.lefty, (v) => (o.lefty = v), "lefty"),
            "Joystick on the right, thrust, fire and shield on the left"
        );
    row(
        "Hints on early planets",
        check(o.hints, (v) => (o.hints = v), "hints")
    );

    head("Assists");
    row(
        "Slower game (75%)",
        check(o.assist.slow, (v) => (o.assist.slow = v), "assist")
    );
    row(
        "Auto-level near the ground",
        check(o.assist.autoLevel, (v) => (o.assist.autoLevel = v), "assist")
    );
    row(
        "Shield uses no fuel",
        check(o.assist.freeShield, (v) => (o.assist.freeShield = v), "assist")
    );
    return f;
}

// ---- How to play ------------------------------------------------------------------------------

/** How to play's four pages, in order: the rules, the controls, the dangers, ship and helpers. */
export const HOWTO_PAGES = ["How to play", "Controls", "Obstacles & dangers", "Ship & helpers"];

interface Slide {
    id: PreviewId;
    name: string;
    meta: string;
    blurb: string;
}

/** The dangers, in the order a pilot meets them. */
const DANGERS: Slide[] = [
    {
        id: "turret",
        name: "Turret",
        meta: "from planet 1",
        blurb: "Its eye flares red for a moment before it fires at you, so watch for the glow. One shot destroys it for 750. Every hit on the reactor silences them all for 4 seconds. From planet 31 some lead their shots, so keep changing speed.",
    },
    {
        id: "mine",
        name: "Homing mine",
        meta: "from planet 11",
        blurb: "Waits until you come into sight within 12 units, then hunts you. Touching one is fatal unless your shield is up, which destroys it for 200. Shoot it from a distance.",
    },
    {
        id: "gate",
        name: "Laser gate",
        meta: "from planet 21",
        blurb: "Switches on and off across a tunnel and flickers just before it comes on. The beam destroys your ship or the towed pod, and shields don't help. Time your pass.",
    },
    {
        id: "reactor",
        name: "Reactor",
        meta: "in the deepest chamber",
        blurb: "Each hit costs it a point and stuns the turrets. At zero it goes critical: you have 10 seconds to leave the planet, for a big bonus. Don't fly into it.",
    },
];

/** You and the things that help you. */
const HELPERS: Slide[] = [
    {
        id: "ship",
        name: "Your ship",
        meta: "thrust · fire · shield",
        blurb: "Rotate, thrust and fight gravity; it keeps every bit of speed you give it. Thrust and the shield both burn fuel, and the shield doubles as your tractor beam.",
    },
    {
        id: "pod",
        name: "The pod",
        meta: "your goal",
        blurb: "Rests on a pedestal in the deepest chamber. Hold shield near it to latch on. It hangs on a rigid rod and outweighs you, so it swings. Tow it out through the sky.",
    },
    {
        id: "fuel",
        name: "Fuel cell",
        meta: "35 fuel each",
        blurb: "Hover just above one and hold shield: the beam drains it into your tank and pays 300. Shooting it destroys it, fuel and all.",
    },
    {
        id: "pad",
        name: "Landing pad",
        meta: "refuels",
        blurb: "Touch down gently on a green pad and rest there to refuel at 15 a second.",
    },
    {
        id: "beacon",
        name: "Checkpoint",
        meta: "at each switchback",
        blurb: "Fly past a beacon and it lights up. Lose a ship and you start again there, with at least 40 fuel.",
    },
];

const SETS: Record<string, Slide[]> = { dangers: DANGERS, helpers: HELPERS };

/** One carousel: an animated preview (render/preview.ts) with ◀ ▶ to step through a set. */
function carousel(set: string, note: string) {
    const label = set === "helpers" ? "item" : "danger";
    return `<div class="cr-card" data-set="${set}">
  <canvas data-preview="${SETS[set][0].id}" width="192" height="192" aria-hidden="true"></canvas>
  <div class="cr-row">
    <button type="button" class="cr-nav" data-step="-1" aria-label="Previous ${label}">◀</button>
    <span class="cr-count"></span>
    <button type="button" class="cr-nav" data-step="1" aria-label="Next ${label}">▶</button>
  </div>
  <div class="cr-text" aria-live="polite"><b></b><span class="cr-meta"></span><p></p></div>
</div>
<p class="cr-note">${esc(note)}</p>`;
}

/**
 * How to play page `page` (0..3). `controls` is the device's bindings rows (main.ts renders
 * HELP). Call wireCarousels(root) after inserting it.
 */
export function howtoBody(page: number, controls: string) {
    const k = isTouch
        ? { aim: "the stick", thrust: "▲ (or push the stick fully)", fire: "●", shield: "◎" }
        : { aim: "← → / A D", thrust: "↑ / W", fire: "Space", shield: "↓ / S / Shift" };
    const pages = [
        `<ol class="howto-rules">
  <li><b>Fly with momentum.</b> Rotate with ${esc(k.aim)} and thrust with ${esc(k.thrust)}. Gravity never lets go, and your ship keeps every bit of speed.</li>
  <li><b>Land gently.</b> Touch down slowly and upright to land; anything else is a crash.</li>
  <li><b>Tow the pod out.</b> Hold ${esc(k.shield)} near the pod in the deepest chamber to latch on, then fly it out through the sky to clear the planet.</li>
  <li><b>Mind your fuel.</b> Thrust and shield burn it. Refuel on green pads or by holding ${esc(k.shield)} over fuel cells. Arrows at the screen edge point to the pod, and to fuel when you run low.</li>
  <li><b>Crack the reactor</b> with ${esc(k.fire)} for a big bonus, then escape within 10 seconds.</li>
  <li><b>Earn three medals:</b> the pod, the reactor and beating par time. Planets 1 to 5 are a warm-up with light gravity and slow turrets. After a crash you're protected from shots, mines and gates for a moment.</li>
</ol>`,
        `<div class="bindings">${controls}</div>`,
        carousel(
            "dangers",
            "Rock is the commonest danger: any touch except a gentle upright landing is a crash. From planet 20, the last planet of every ten reverses gravity, so you land upside down on ceilings."
        ),
        carousel("helpers", "An extra ship comes every 10,000 points."),
    ];
    return `<div class="howto"><p class="ht-step">${page + 1} / ${pages.length} · ${esc(HOWTO_PAGES[page])}</p>${pages[page]}</div>`;
}

export function wireCarousels(root: HTMLElement) {
    for (const card of root.querySelectorAll<HTMLElement>(".cr-card")) {
        const slides = SETS[card.dataset.set!];
        let i = 0;
        const show = () => {
            const c = slides[i];
            card.querySelector("canvas")!.dataset.preview = c.id;
            card.querySelector(".cr-text b")!.textContent = c.name;
            card.querySelector(".cr-meta")!.textContent = c.meta;
            card.querySelector(".cr-text p")!.textContent = c.blurb;
            card.querySelector(".cr-count")!.textContent = `${i + 1} / ${slides.length}`;
        };
        card.querySelectorAll<HTMLButtonElement>(".cr-nav").forEach((b) =>
            b.addEventListener("click", () => {
                i = (i + Number(b.dataset.step) + slides.length) % slides.length;
                show();
            })
        );
        show();
    }
}

// ---- High scores ------------------------------------------------------------------------------

/** A high-score table as a ranked list; `mine` (the row just signed) is highlighted. */
export function scoresBody(rows: ScoreRow[], mine?: ScoreRow, empty = "No scores yet. Be the first on the board.") {
    if (!rows.length) return `<p class="cr-note">${esc(empty)}</p>`;
    const li = (r: ScoreRow) =>
        `<li${r === mine ? ` class="mine"` : ""}><span>${esc(r.username)}</span><em>${esc(r.level_reached ?? "")}</em><b>${r.score.toLocaleString()}</b></li>`;
    return `<ol class="scores">${rows.map(li).join("")}</ol>`;
}

/** The call-sign form shown at game over; `made` names the table(s) the score makes. */
export function nameForm(score: number, made: string, name: string, maxLength: number) {
    const form = document.createElement("form");
    form.className = "name-form";
    form.innerHTML = `<p class="cr-note">${score.toLocaleString()} points makes ${esc(made)}. Sign it, pilot.</p>
<label for="hs-name">Call sign</label>
<input id="hs-name" name="name" maxlength="${maxLength}" autocomplete="nickname" spellcheck="false" required />`;
    form.querySelector("input")!.value = name;
    return form;
}

// ---- Planet summary ---------------------------------------------------------------------------

/** times (campaign): the best time before this run, and whether this run beat it. */
export function summaryBody(r: Result, newBest: boolean, times?: { best?: number; fastest: boolean }) {
    const rows: [string, number, boolean][] = [
        ["Pod recovered", r.podBonus, r.pod],
        ["Planet destroyed", r.reactorBonus, r.reactor],
        [`Time ${clock(r.time)} (par ${clock(r.par)})`, r.timeBonus, r.time <= r.par],
    ];
    const el = document.createElement("div");
    el.className = "summary";
    el.innerHTML = `<p class="stars" aria-label="${r.stars} of 3 medals">${starText(r.stars)}</p>
        ${newBest ? `<p class="new-best">New best for this planet!</p>` : ""}
        <dl>${rows
            .map(([k, v, ok]) => `<dt class="${ok ? "" : "dim"}">${esc(k)}</dt><dd data-to="${v}">+0</dd>`)
            .join("")}<dt class="total">Total</dt><dd class="total" data-to="${r.total}">+0</dd></dl>
        <p class="deaths">${r.deaths ? `${r.deaths} ship${r.deaths > 1 ? "s" : ""} lost` : "Flawless — no ships lost"}</p>
        ${
            !times
                ? ""
                : times.fastest && times.best !== undefined
                  ? `<p class="best-time record">New record: ${clock(r.time)} (was ${clock(times.best)})</p>`
                  : times.best !== undefined
                    ? `<p class="best-time">Best time ${clock(times.best)}</p>`
                    : ""
        }`;
    // Count up each value over ~0.8 s.
    const t0 = performance.now();
    const tick = (now: number) => {
        const k = Math.min(1, (now - t0) / 800);
        el.querySelectorAll<HTMLElement>("dd").forEach((d) => {
            d.textContent = `+${Math.round(Number(d.dataset.to) * k).toLocaleString()}`;
        });
        if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return el;
}

// ---- Planet intro card ------------------------------------------------------------------------

export function showIntro(lv: Level, themeName: string, label = `Planet ${lv.n}`) {
    const card = $("#intro");
    $("#intro-num").textContent = label;
    $("#intro-name").textContent = lv.name;
    const g = Math.abs(lv.gravity).toFixed(1);
    const facts = [
        `${themeName} world`,
        `Gravity ${g}${lv.gravity < 0 ? " · reversed!" : ""}`,
        `${lv.turrets.length} turrets`,
        ...(lv.mines.length ? [`${lv.mines.length} mines`] : []),
        ...(lv.gates.length ? [`${lv.gates.length} laser gates`] : []),
        `Par ${clock(lv.par)}`,
    ];
    $("#intro-facts").replaceChildren(
        ...facts.map((t) => {
            const li = document.createElement("li");
            li.textContent = t;
            return li;
        })
    );
    Minimap.preview(lv, card.querySelector("canvas")!, 90, 130);
    card.classList.remove("show");
    void card.offsetWidth; // restart the CSS animation
    card.classList.add("show");
    clearTimeout(introTimer);
    introTimer = window.setTimeout(() => card.classList.remove("show"), 3200);
}
