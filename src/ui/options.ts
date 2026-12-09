/**
 * Options — the Options sheet: Sound, Display, Controls (which side the joystick is on, on touch
 * screens) and Assists, one button per setting.
 *
 * Purpose
 *   Settings that aren't part of starting a game, out of the main menu so it stays short enough
 *   for a portrait phone. Opened from the main menu and the pause dialog.
 *
 * Operations
 *   - options(then, apply): opens the sheet over save.options; each press toggles or steps one
 *     value, rewrites only its own button (focus stays put) and calls apply(key); Done (or Esc)
 *     runs `then`.
 *
 * Usage
 *   main.ts: the main menu's Options entry and the pause dialog's; `apply` is applyOptions()
 *   (volumes, stick thrust, left-handed layout, colour-blind map, assists) and saves.
 *
 * Highlights
 *   - Quality is read once at boot (render/tier.ts detectTier), so a change offers Reload now.
 *   - Volumes and the stick push step through fixed values; one between steps (an older save's
 *     slider) moves to the step above it.
 *
 * See also: main.ts (applyOptions, menu, pause), store/local_scores.ts (Options), ui/menu.ts
 * (showSheet); CONTRIBUTING.md "12. UI".
 */
import { isTouch } from "../player/input";
import { save, type Options } from "../store/local_scores";
import { esc, showSheet } from "./menu";

/** The quality this page booted with: a different choice needs a reload. */
const BOOT_TIER = save.options.tier;

function optionsBody(o: Options, onChange: (key: string) => void) {
    const f = document.createElement("div");
    f.className = "options";
    // One button per setting, label left and value right like clucky-egg's: a press toggles or
    // steps to the next value and rewrites only its own text, so focus stays put.
    const item = (label: string, value: () => string, press: () => void, key: string) => {
        const b = document.createElement("button");
        b.type = "button";
        const draw = () => (b.innerHTML = `<span>${esc(label)}</span><small>${esc(value())}</small>`);
        b.addEventListener("click", () => {
            press();
            onChange(key);
            draw();
        });
        draw();
        f.append(b);
    };
    const toggle = (label: string, get: () => boolean, set: (v: boolean) => void, key: string) =>
        item(
            label,
            () => (get() ? "On" : "Off"),
            () => set(!get()),
            key
        );
    // The next step above the current value, wrapping; a value between steps (older saves'
    // sliders) moves to the step above it.
    const step = (steps: number[], v: number) => steps.find((s) => s > v + 1e-6) ?? steps[0];
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    const head = (t: string) => {
        const h = document.createElement("h3");
        h.textContent = t;
        f.append(h);
    };
    const VOLUME = [0, 0.25, 0.5, 0.75, 1];
    const PUSH = [0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95];
    const TIERS: [Options["tier"], string][] = [
        // main.ts sets data-tier to the tier this boot runs.
        ["auto", `Auto (${document.documentElement.dataset.tier ?? "detected"})`],
        ["high", "High"],
        ["mobile-high", "Mobile high"],
        ["mid", "Medium"],
        ["low", "Low"],
    ];
    const tierAt = () =>
        Math.max(
            0,
            TIERS.findIndex(([t]) => t === o.tier)
        );

    head("Sound");
    item(
        "Music",
        () => pct(o.music),
        () => (o.music = step(VOLUME, o.music)),
        "volume"
    );
    item(
        "Effects",
        () => pct(o.sfx),
        () => (o.sfx = step(VOLUME, o.sfx)),
        "volume"
    );

    head("Display");
    item(
        "Quality (on reload)",
        () => TIERS[tierAt()][1],
        () => (o.tier = TIERS[(tierAt() + 1) % TIERS.length][0]),
        "tier"
    );
    toggle(
        "Colour-blind minimap",
        () => o.colourBlind,
        (v) => (o.colourBlind = v),
        "colourBlind"
    );
    toggle(
        "Best-run ghost",
        () => o.ghost,
        (v) => (o.ghost = v),
        "ghost"
    );

    head("Controls");
    if (isTouch)
        item(
            "Joystick",
            () => (o.lefty ? "Right · buttons left" : "Left · buttons right"),
            () => (o.lefty = !o.lefty),
            "lefty"
        );
    item(
        "Stick push to thrust",
        () => pct(o.stickThrust),
        () => (o.stickThrust = step(PUSH, o.stickThrust)),
        "stick"
    );
    toggle(
        "Hints on early planets",
        () => o.hints,
        (v) => (o.hints = v),
        "hints"
    );

    head("Assists");
    toggle(
        "Slower game (75%)",
        () => o.assist.slow,
        (v) => (o.assist.slow = v),
        "assist"
    );
    toggle(
        "Auto-level near ground",
        () => o.assist.autoLevel,
        (v) => (o.assist.autoLevel = v),
        "assist"
    );
    toggle(
        "Shield uses no fuel",
        () => o.assist.freeShield,
        (v) => (o.assist.freeShield = v),
        "assist"
    );
    return f;
}

export function options(then: () => void, apply: (key: string) => void) {
    const draw = () =>
        showSheet({
            title: "Options",
            body: optionsBody(save.options, (key) => {
                apply(key);
                if (key !== "tier") return;
                // Redraw to add or drop Reload now, keeping focus on the Quality button.
                const at = () => [...document.querySelectorAll<HTMLElement>("#sheet .options button")];
                const i = at().indexOf(document.activeElement as HTMLElement);
                draw();
                at()[i]?.focus({ preventScroll: true });
            }),
            actions: [
                ...(save.options.tier !== BOOT_TIER ? [{ label: "Reload now", action: () => location.reload() }] : []),
                { label: "Done", kbd: "Esc", primary: true, action: then },
            ],
            onBack: then,
        });
    draw();
}
