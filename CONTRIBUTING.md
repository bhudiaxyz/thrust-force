# Thrust Force: Design

This document covers how the game is built: module layout, data model, generation and difficulty, physics and threats, rendering, effects, theming, input, menus and progress, quality tiers and performance, tooling and deployment. The [README](README.md) covers what the game is and how to play it.

## Contents

1. [Goals and constraints](#1-goals-and-constraints)
2. [Stack and project layout](#2-stack-and-project-layout)
3. [Architecture](#3-architecture)
4. [Coordinate system and the grid](#4-coordinate-system-and-the-grid)
5. [Level generation and difficulty](#5-level-generation-and-difficulty)
6. [Game rules and physics (`core/game.ts`)](#6-game-rules-and-physics-coregamets)
7. [Rendering (`render/`)](#7-rendering-render)
8. [Effects (`fx/effects.ts`)](#8-effects-fxeffectsts)
9. [Palette and themes (`core/palette.ts`)](#9-palette-and-themes-corepalettets)
10. [Quality tiers, performance and stutter](#10-quality-tiers-performance-and-stutter)
11. [Input (`player/input.ts`)](#11-input-playerinputts)
12. [UI, menus and progress](#12-ui-menus-and-progress)
13. [Audio and music (`fx/audio.ts`)](#13-audio-and-music-fxaudiots)
14. [Frame loop, idle and boot (`main.ts`)](#14-frame-loop-idle-and-boot-maints)
15. [Checks and tooling](#15-checks-and-tooling)
16. [Build and deployment](#16-build-and-deployment)
17. [Tuning reference](#17-tuning-reference)
18. [Known limits and extension points](#18-known-limits-and-extension-points)

---

## 1. Goals and constraints

- **The genre's core feel**: rotation, thrust, gravity and momentum, with a heavy pod on a rigid rod. Everything else exists to stress that feel.
- **Original content**: levels, planet names, art and sound are all generated or written for this project. Classic Amiga thrust games inspired the mechanics; _Tron_ (neon lines on dark geometry) and _Minecraft_ (voxel blocks, pixel-art textures) inspired the look.
- **Small, plain code**: about 6,300 lines of TypeScript in 19 modules across six folders. There's no game engine, no ECS and no physics library. Rules are plain functions over plain objects.
- **Testable core**: the simulation and content generators (`world/level`, `core/game`, `world/names`, `core/random`, `core/palette`, the `render/tier` classifier, `render/rock`'s `blockAt`) touch no DOM, so they run headless under Node.
- **Everywhere**: static GitHub Pages hosting, desktop and mobile, smooth on devices about 7 years old, with extra fidelity on capable hardware.

## 2. Stack and project layout

| Piece      | Choice                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------- |
| Rendering  | three.js r185 (`WebGLRenderer`, `EffectComposer` on a multisampled target, `UnrealBloomPass`) |
| Language   | TypeScript 5, `strict`, ES2022 modules, bundler resolution                                    |
| Build      | Vite 8 (`base: '/thrust-force/'`, three.js split into its own chunk)                          |
| Touch      | nipplejs 1.x (static joypad)                                                                  |
| Sound      | WebAudio, synthesised at runtime (no assets)                                                  |
| Fonts      | Orbitron (display) and Inter (body), from Google Fonts                                        |
| Checks     | Node's native TypeScript runner + `node:assert`; Python Playwright for the browser smoke test |
| Formatting | Prettier per `.prettierrc` (4-space, double quotes, ES5 trailing commas, 120 columns)         |

```
index.html              DOM shell: #app, #hud, #minimap, #joy, #touch, #vignette, #boot (splash + main menu), #pause, #sheet, #intro; manifest + link-preview tags
src/
  main.ts               composition root: boot, menus and run flow, commands, frame loop, idle, governor, hints, ghosts
  styles.css            theme variables, HUD, minimap, splash / menu, dialogs, intro card, touch layout
  core/
    game.ts             rules + physics: flight, pod, threats, checkpoints, pads, results, stats (pure)
    palette.ts          every colour: 24 planet themes + fixed colours; UI colours → CSS variables
    random.ts           the shared seeded PRNG (pure)
  world/
    level.ts            difficulty curve, cave generator, isRock / isAir / solidAt / lineOfSight / gates (pure)
    names.ts            single-word planet names (pure)
  player/
    input.ts            keyboard, touch buttons, nipplejs stick, gamepads → Input; control help text
    device.ts           phones: screen wake lock during a run, full screen on touch devices
  render/
    view.ts             three.js scene: ship, pod, fixtures, threats, ghost, streamed rock, stars, camera, post-FX
    models.ts           every model (ship, pod, turret, mine, gate, fuel cell, reactor, pad, beacon) + glows, lightning
    preview.ts          How to play's animated turntables of those models (one small WebGL renderer)
    rock.ts             voxel block types: planet geology, placement rule, pixel-art atlas, instanced rock material
    tier.ts             GPU classification + per-tier quality table (classifier is pure)
  fx/
    effects.ts          sparks, voxel explosions, exhaust, ribbon trails, cave dust; shared sprite helpers
    audio.ts            WebAudio effects, engine rumble and procedural music
  store/
    local_scores.ts     localStorage: progress, medals, best times, daily bests, High scores, options, ghosts
    remote_scores.ts    the online Hall of Fame over Supabase's REST API (game-agnostic, from trench-run)
  ui/
    hud.ts              HUD writer (DOM writes only on change)
    menu.ts             main menu, dialog sheets (planet select, four-page how to play, summary), intro card
    options.ts          the Options sheet (main menu and pause), one button per setting
    scores.ts           High scores and Hall of fame sheets, the call-sign prompt at game over
    minimap.ts          2D-canvas planet map with live markers; static planet preview
db/
  high_scores.sql       the thrust_force schema: high_scores table, anon read + insert only
public/
  manifest.webmanifest  installable app (full screen, icons)
  sw.js                 service worker: offline play, never pins an old build
  icons/                app icons from the emblem, link-preview card (og-card.png)
scripts/
  check.ts              headless asserts (npm run check)
  smoke.py              Playwright browser smoke test (menus, desktop, phone, landscape, idle)
  ts-resolve.mjs        Node resolve hook: lets scripts import extensionless src/ modules
.github/workflows/deploy-pages.yml   build + deploy to GitHub Pages on push to main
```

Every source file opens with a header in the same shape: a summary line, then **Purpose**, **Operations**, **Usage**, **Highlights** and **See also**. Start there when reading a module. Inside each file the order is always imports → constants → `let` state → functions and classes (function declarations hoist, so constants may call them).

## 3. Architecture

The design follows one rule: **simulation and presentation don't share state they both write.**

```
   keyboard / touch / stick / gamepad ─► player/input.ts ─► steer(a) : Input
                                               │
                                               ▼
 main.ts ─────────────────────────► Game.update(dt, input) ─► Game state (plain objects)
    ▲                                         │                       │ read-only
    │                                  onEvent(e, x, y)               ├─► ui/hud.ts (DOM)
    │                                         ▼                       ├─► ui/minimap.ts (2D canvas)
    └── fx/audio.ts sfx[e] ◄──────────── main.ts ──► View.explode/burst  └─► View.sync ─► WebGL
                                                          │
                                                          └─► fx/effects.ts Effects
```

- **`Game`** owns all mutable gameplay state: ship, pod, bullets, fuel, score, lives, phase, reactor and level entities. It advances only through `update(dt, input)`.
- **`View`** reads a `Game` every frame and poses meshes to match. It never writes game state. When `game.level` changes identity (new planet or level reset), it rebuilds the level, streaming the rock in over a few frames (§7.2).
- **Events** carry the one-way information that can't be polled: explosions, shots, pickups. `Game.onEvent(e, x, y)` is one callback. `main.ts` maps each event to a sound (`sfx[e]`), a layered explosion (`boom` / `bigBoom` → `View.explode`) or a small burst (the `BURSTS` table).
- **`Input`** is five booleans (`left, right, thrust, fire, shield`). The game never sees devices; `player/input.ts` merges them (§11).
- **Content is data**: planets from `generateLevel(n)`, looks from `themeFor(n)`, names from `planetName(n)`, difficulty from `difficulty(n)`, all deterministic in `n` (and the daily seed).
- **Flow is main.ts's**: menu → run → summary / game over → menu (§12, §14); `ui/menu.ts` only renders and reports choices, and `store/local_scores.ts` remembers them.

The split keeps the logic checkable without a browser, and it lets the title screen draw a live, idle "attract" `Game` through the same `View`.

## 4. Coordinate system and the grid

- 1 grid cell = 1 world unit. `x` grows right and `y` grows up; row 0 is the bottom of the planet.
- A level is a `Uint8Array` of `w × h` cells, `1` = rock and `0` = air, indexed `grid[y * w + x]`. `w = 96`; `h = difficulty(n).depth + 34`, where the top 34 rows are open sky.
- **One rock rule, shared**: `isRock(grid, x, y)` on integer cells says left, right or below the grid is rock (walls, bedrock) and above it is air (the exit). `isAir` is "inside the playfield columns and not rock". `solidAt(lv, x, y)` is `isRock` on the containing cell, for world points. Every module (game, view, rock, minimap, fx, checks) uses these three; none re-implements the rule. They take a `Grid = Pick<Level, 'w' | 'h' | 'grid'>`, so the generator can use them before a `Level` exists.
- Three columns on each side (`WALL = 3`) are never carved, so the playfield is walled all the way up, sky included.
- `lineOfSight(grid, a, b)` samples the segment every 0.5 units with `solidAt`. Turrets use it to decide whether they can see the ship.
- The three.js scene uses the same coordinates. Rock voxels sit at `(x + 0.5, y + 0.5, 0)` and are 3 deep (z ∈ [−1.5, 1.5]); everything gameplay-relevant lives on z = 0.

## 5. Level generation and difficulty

### 5.1 The difficulty curve

`difficulty(n)` returns every knob for planet `n`. The curve climbs in **bands of 10 planets** (`BAND`) up to **planet 100** (`MAX_DIFFICULTY_AT`) and holds there. With `band = ⌊(n − 1) / 10⌋` and `within = ((n − 1) mod 10) / 9`, progress is `t = (band + 0.2·within) / 9.2`: inside a band difficulty creeps up only 20% of a band step, and each new band is a clear step up. Band 1 (planets 1–10) stays near the easiest settings, so new pilots learn the controls. Each knob is a linear blend `a + (b − a)·t`:

| Knob                   | Planet 1     | Planet 100 | Effect                                        |
| ---------------------- | ------------ | ---------- | --------------------------------------------- |
| `gravity`              | 2.4          | 7.2        | weight of the ship and pod                    |
| `depth`                | 80           | 250        | rows of planet under the sky                  |
| `turns`                | 2            | 9          | shaft switchbacks                             |
| `radius` / `minRadius` | 5.4 / 4.2    | 3.5 / 3.0  | tunnel width, and the narrowest pinch allowed |
| `wobble`               | 0.6          | 1.6        | radius wobble amplitude (pinches)             |
| `pocket`               | 30%          | 70%        | chance of a side pocket per switchback        |
| `branches`             | 0            | 5          | winding dead-end side passages                |
| `loops`                | 0            | 2          | alternate routes rejoining the shaft          |
| `caverns`              | 0            | 3          | open halls along the shaft                    |
| `turrets`              | 2            | 22         | turret count                                  |
| `turretInterval`       | 4.5 s        | 1.1 s      | mean time between shots                       |
| `turretRange`          | 20           | 32         | how far turrets see                           |
| `bulletSpeed`          | 7            | 15         | enemy bullet speed                            |
| `aimSpread`            | ±0.4 rad     | ±0.08 rad  | enemy aim error                               |
| `fuelCells`            | 3            | 7          | refuelling points                             |
| `reactorHp`            | 8            | 30         | hits to make the reactor critical             |
| `mines`                | 0 (until 11) | 2 → 10     | homing proximity mines, from planet 11        |
| `gates`                | 0 (until 21) | 1 → 6      | cycling laser gates, from planet 21           |
| `leadAim`              | 0 (until 31) | 30% → 90%  | turrets that lead their shots, from 31        |
| `reversed`             | 20, 30, 40 … | —          | gravity pulls up (each band's last planet)    |

**Warm-up** (`TRAINING_PLANETS` = 5): planets 1–5 ease the flying knobs further, blending from the `TRAINING` values on planet 1 to the curve by planet 6 (`ease = max(0, 1 − (n − 1) / 5)`, each knob `L + (TRAINING − L)·ease`). Planet 6 onwards is unaffected.

| Knob (warm-up)                | Planet 1  | Planet 5    | Planet 6 (curve) |
| ----------------------------- | --------- | ----------- | ---------------- |
| `gravity`                     | 1.6       | 2.28        | 2.46             |
| `depth`                       | 56        | 77          | 82               |
| `radius` / `minRadius`        | 6.2 / 4.8 | 5.55 / 4.31 | 5.38 / 4.19      |
| `wobble`                      | 0.3       | 0.55        | 0.61             |
| `turretInterval`              | 7 s       | 4.97 s      | 4.46 s           |
| `turretRange` / `bulletSpeed` | 14 / 4.5  | 18.9 / 6.56 | 20.1 / 7.1       |
| `aimSpread`                   | ±0.6      | ±0.44       | ±0.40            |
| `reactorHp`                   | 5         | 8           | 8                |

New mechanics arrive at the start of a band so each one gets introduced on its own: mines in band 2 (planet 11), laser gates in band 3 (21), leading turrets in band 4 (31), and gravity reverses on the last planet of each band from planet 20 (never in band 1). "Harder" means heavier gravity and more, faster, better-aimed turrets. "More complex to navigate" means deeper planets with more switchbacks, dead ends, loops, caverns and tighter, more wobbly tunnels. The curve is stored on the level as `lv.diff`; `game.ts` reads the turret knobs from it. `check.ts` asserts that no knob ever eases from one planet to the next, that band 1 stays gentle, that band 2 is a clear step up, and that the warm-up is in place (§15).

### 5.2 Generation

`generateLevel(n, { seed })` is deterministic: `rng(seed ?? n * 7919 + 1337)` from `core/random.ts` (mulberry32). A seed (the daily planet) changes the layout and name while difficulty still follows `n`. The steps run in this order:

1. **Fill** the grid with rock.
2. **Surface**: a two-sine heightline (`base + 4·sin(0.09x + p1) + 2.2·sin(0.23x + p2)`, random phases). Everything above it inside the walls becomes air.
3. **Chamber**: an ellipse (rx 22, ry 10) at a random `cx`. Below `floorY = 8` it's refilled with rock and a 35 × 6 box is cleared above, giving a **flat floor**. The pod goes at `cx − 9.5` (resting 0.75 above the floor) and the reactor at `cx + 9.5`.
4. **Shaft**: start at the entrance under the surface, then `turns` switchbacks alternating between the left (12–42% of the width) and right (58–88%) of the planet, evenly spaced in height down to `floorY + 22`, and finally the chamber.
5. **Carve** each leg with `stroke(a, b, radius, phase)`: discs every 0.5 units, radius `max(minRadius, radius + wobble·sin(0.35t + phase))`. The `minRadius` floor guarantees a ship-sized passage. Each switchback may get a **side pocket** (ellipse 6 × 3.2) on its outer side.
6. **Complexity**: `caverns` large ellipses (9–14 × 5–8) on switchbacks; `loops` second routes from switchback `i` to `i + 2` via a point mirrored to the far side of the planet (radius 85%); `branches` winding dead ends of 3–5 seven-unit segments with random turns, ending in a small pocket (radius 80%).
7. **Mount points**: scan for 3-wide flat floors (rock row below, three rows of air above) and ceilings (the mirror image).
8. **Placement**: `pick()` shuffles candidates and takes them greedily with a minimum spacing from everything already placed. The start, entrance, pod and reactor are pre-seeded, so nothing spawns on top of them. **Landing pads** are picked first (one on the surface away from the entrance, about one per three switchbacks inside), so turrets never sit on them. Turrets are 65% floor-mounted (a `lead` share aim ahead); ceiling turrets stay below the surface. Fuel cells hold 35 units each.
9. **Threats**: **mines** at random points along shaft legs, in open 3 × 3 air, at least 9 from other fixtures and 7 from checkpoints; **laser gates** across the tunnel row at the middle of a leg, where the air span is 5–26 cells wide (one per leg), each with its own period (3–4.5 s) and phase.
10. **Checkpoints** are the switchback points (the shaft's tunnel centres, so always open air); **par** is `25 + 0.3·depth + 5·turns` seconds.
11. **Name**: `planetName(n)` (§5.3); a daily seed names it from the seed instead.

The `Level` also holds the **mutable entity state** for that playthrough (turret `alive` / `cooldown`, fuel `amount`, mine position / `alive`). Resetting a planet means calling `generateLevel(n)` again (a few ms).

### 5.3 Planet names (`world/names.ts`)

Planets 1–100 take one of 100 hand-picked, invented single-word names (`PLANET_NAMES`: Avren, Kesra, Vael, Orin…), one per planet up to full difficulty. Beyond 100, a seeded syllable generator (`rng(n * 104729 + 7)`) builds 2–3 syllables: consonant + vowel, with a cluster (th, dr, kr, st) only at the start and an optional soft coda, so names stay pronounceable ("Stazan", "Norol"). Names are kept **distinct**, not just unique: `tooSimilar(a, b)` rejects two names one edit apart or sharing their first three letters. The hand-picked list obeys it, the generator retries with new seeds until a name clears every earlier planet's, and `dailyName(seed)` clears every hand-picked name. Selection is by index, so new names should be appended, not inserted. Names show as **"Planet 1: Avren"** on the intro card, HUD, summary and pause dialog.

## 6. Game rules and physics (`core/game.ts`)

### 6.1 Fixed timestep

`update(dt)` accumulates real time (capped at 0.25 s, so a stalled tab can't spiral) and runs `step(1/120)` as many times as needed. All physics are explicit Euler at 120 Hz. That rate is stable for the stiff rod constraint and deterministic per step, so behaviour doesn't depend on the display refresh rate.

### 6.2 Phases

| Phase      | Meaning                      | Exit                                                                                  |
| ---------- | ---------------------------- | ------------------------------------------------------------------------------------- |
| `play`     | normal flight                | death → `dead`; leave through the sky with the pod or a critical reactor → `complete` |
| `dead`     | 2.2 s explosion pause        | lives left → `respawn()` (or `load(n)` if the reactor was critical); none → `over`    |
| `complete` | planet cleared, `result` set | waits; main.ts's summary card calls `next()` → `load(n + 1)`                          |
| `over`     | final; main.ts shows dialog  | a new `Game` is created by main.ts                                                    |

After `skipDeathAfter` (0.7 s) of the death pause, thrust or fire skips the rest, so retries are quick. Bullets keep flying during the pauses, so explosions and stray shots finish naturally.

### 6.3 Ship flight

State is `{x, y, vx, vy, a}`, where `a = 0` means nose up and positive `a` is counter-clockwise; the nose direction is `(−sin a, cos a)`. Per step: rotate at ±4.3 rad/s; `thrusting` and `shielding` need fuel (4.5/s and 8/s); acceleration is thrust (15 u/s²) along the nose minus `gravity` (negative on reversed planets, so it pulls up); a light linear drag (4%/s) lets momentum settle; then the position integrates. With the **auto-level assist**, when no rotate key is held, the ship is slow and rock is within 2–3 units in gravity's direction, the angle eases toward upright.

### 6.4 Tow rod (two-body constraint)

`rod(a, ma, b, mb, len)` is a rigid distance constraint between the ship (mass 1) and the pod (mass 1.6), solved by inverse-mass weighting:

1. **Position projection**: move both bodies along the rod normal `n` by `(d − len) / (wa + wb)`, scaled by each body's inverse mass `w = 1/m`. The heavier pod moves less.
2. **Velocity projection**: remove the relative velocity along `n` with the same weighting. The rod then neither stretches nor compresses, but tangential motion stays free, so the pod swings like a pendulum and its momentum yanks the ship around.

The rod length is **the distance at the moment of grabbing** (min 2). A fixed length would yank a resting pod into the floor or drag the ship onto it; `check.ts` has a regression test for this.

### 6.5 Tractor beam and shield

These share one button. While `shielding`: an unattached pod within 5.5 latches on (`attach`); the first fuel cell below the ship within 4.5 drains at up to 40/s (`beam` is set for drawing; an emptied cell pays 300 and fires `fuel`); enemy bullets that reach the ship are absorbed, each firing a `shieldHit` event (main.ts flashes the screen edges red).

### 6.6 Weapons and turrets

- The player fires from the nose at ship velocity + 24 u/s, with 0.17 s reload and 1.4 s life.
- A turret fires when its cooldown expires, the ship is within `turretRange`, it's in the turret's hemisphere (floor turrets don't shoot down, ceiling turrets don't shoot up) and `lineOfSight` is clear. It aims at the ship ± `aimSpread`, at `bulletSpeed`, every `turretInterval` × a random 0.7–1.3.
- **Wind-up**: when a turret's cooldown runs out and it can see the ship, it first **arms** (`armed`): its eye flares and its red glow swells for `CFG.windup` (0.6 s), and only then fires, if it still sees the ship. So no shot comes without warning.
- **Stun**: every reactor hit silences all turrets for 4 s. Chipping at the reactor buys breathing room.

### 6.7 Reactor

A player bullet within 1.8 of the core costs 1 HP, pays 50 and stuns the turrets. At 0 HP, `critical = 10` s and a `critical` event fires; an `alarm` fires every whole second. If the countdown hits 0 with the ship still on the planet, you die and the planet is rebuilt on respawn.

### 6.8 Collisions and landing

The hull is six local points (nose, two nose-side midpoints, two rear corners, rear centre), rotated by `hull()`. Landing is **gravity-relative**: with `down = sign(gravity)` and `upright = 0` (or π when reversed), a hull point in rock is a **landing** when speed < 5, `|a − upright| < 0.45` rad and `vy·down ≤ 0.5` with none of the three front points touching (the ship is nudged clear along `down`, `vy` zeroed, `vx` damped, angle eased upright), and otherwise a **crash**. So on a reversed planet you land upside down on ceilings. Other deaths: touching a live turret (< 1.3) or the reactor (< 2.4), an unshielded bullet hit (< 1), or an attached pod in rock (8 points on a 0.55 circle). Player bullets hit rock, then turrets (750), fuel cells (150), then the reactor.

**Landing readout**: each step sets `ground` (rock 0–4 units below the rear in gravity's direction, else −1) and `landOk` (speed < 5 and within 0.45 rad of upright), so the HUD can say "LANDING OK", "TOO FAST" or "LEVEL OUT" before touchdown.

Bullets are updated **in place**: survivors are compacted to the front of the array, rather than `filter()` allocating a new array 120 times a second.

### 6.9 Exiting and scoring

Above `exitY` with the pod and/or a critical reactor, the planet completes: the pod is worth `4000 + 500n`, a destroyed planet `3000 + 500n`, and finishing under **par** adds `50` per second saved; all can be earned together. The `Result` records the bonuses, time, par, deaths and **stars** (one each for the pod, the reactor and beating par). With neither, a soft ceiling stops the ship and "Recover the pod first" shows. An extra ship comes every 10,000 points. Respawn is at the **last checkpoint passed** (else the entrance), a carried pod returns to its pedestal and fuel refills to at least 40. **Respawn protection** (`guard`, `CFG.spawnGuard` 1.5 s, from every respawn and planet start): enemy shots, mines and laser gates can't hurt the ship; rock, turret bodies and the reactor still can. The shield ring blinks while it lasts. `stats` totals the run (planets, pods, reactors, turrets, mines, deaths, flight time) for the game-over card.

### 6.10 Checkpoints, pads and threats

- **Checkpoints**: passing within 5 units of a switchback below the current one makes it the respawn point (`checkpoint` event, beacon lights up).
- **Landing pads**: a ship _resting_ on a pad (slow, within a hull height of its surface, normal gravity) refuels at 15/s. Resting rather than touching, because a landed ship only touches rock every few steps (it's nudged clear, then gravity pulls it back), so contact alone would refuel in stutters; a check covers this.
- **Mines** rest at home. Within 12 units with line of sight they home in at `2.4·(1 + t)` u/s, otherwise drift home at 1 u/s, never moving into rock. Contact explodes them: fatal unless shielded or protected after a respawn (shielding destroys it for 200). Bullets destroy them too.
- **Laser gates**: `gateOn(g, time)` is true for 55% of each cycle. An active beam destroys the ship or towed pod crossing it; shields don't help. They flicker for 0.4 s before switching on (`gateIn`).
- **Leading turrets** aim at `ship + velocity · (distance / bulletSpeed)`.
- **Assists** (`game.assist`, from Options): auto-level (above), a shield that costs no fuel, and a 75% game speed applied by main.ts to `dt`.

## 7. Rendering (`render/`)

### 7.1 Scene and look

- **Camera**: perspective, 50° FOV, z = `CAM_Z` 34 (30 / aspect on portrait screens). It chases `ship + 0.3·velocity` with exponential smoothing (`1 − e^(−4dt)`) and sits 4 units below its look-at point, so floors show their tops and tunnels read as 3D. `fx.shake` jitters the look-at target. Landscape screens see a fixed height (31.7 units) and portrait screens a fixed width (28 units, `z = 30 / aspect`, for aspects down to 0.5), so the other dimension follows the screen shape: going full screen or showing the browser bars changes how much is visible. The chase target is therefore **clamped** so the view never passes the rock built `MARGIN` (12) cells beyond the planet's sides and bottom, using the visible half-size at the rock's back faces for the current aspect. `resize()` (on every window resize, which full screen and rotation fire) updates the aspect.
- **Lights**: a hemisphere light, a directional sun that follows the ship (`ship + (−12, 30, 36)`), a cyan light riding 7 units in front of the ship (brighter when thrusting), a pulsing reactor light, and the explosion flash.
- **What glows**: ACES Filmic tone mapping. "Neon" materials use `toneMapped: false` with HDR colours (channels above 1), so they cross the bloom threshold (0.82) while lit surfaces mostly don't. That one rule decides what glows.
- **Lens vignette** (every tier but low): during play a static CSS radial gradient over the canvas (`#app::after`) darkens the corners slightly, drawing the eye to the ship; no render pass. `#vignette` is the separate danger glow.
- **Depth**: rock voxels and the back wall darken with depth (`depthFade`, to about 55% at the planet's floor), so a deep planet's bottom feels deep. The back wall is also desaturated (HSL −0.35) so strongly tinted themes such as Sulphur don't haze the tunnels. A faint horizon band of the planet's neon sits far back behind the surface line.
- **Landing dip**: `landed(strength)` gives the camera a short downward dip on a clean landing.
- **Pod zoom**: within `POD_NEAR` (14) of an unlatched pod the camera eases back to `POD_ZOOM` (1.25×) its distance, so lining up the beam is easier.
- **Stars**: three `STAR_LAYERS` at very different depths: near (z −6…−16, 15% of stars), mid (−40…−80, 30%) and far (−160…−320, 55%). Under the perspective camera a layer at depth `d` moves at `CAM_Z / (CAM_Z + d)` of the playfield's speed (about 75%, 35% and 12%), which gives a strong parallax. Each layer spreads in proportion to the view size at its depth, and far stars are drawn larger to offset perspective shrinking.

### 7.2 Level meshes and streaming

`build(level)` disposes the old level (except shared materials and geometry) and builds the cheap parts at once: the **back wall** (a `ShapeGeometry` along the surface at z −1.45, textured with the Stone tile), stars, pod pedestal, **turrets** (half-dome + eye + barrel, flipped for ceilings; barrel references are cached), **fuel cells** and the **reactor**. The rock is only **queued**:

- It's cut into horizontal slices of `CHUNK = 24` rows, including `MARGIN = 12` cells of extra rock beyond the sides and bottom, so the camera never sees void.
- `pump(budgetMs, focusY)` builds queued chunks **nearest the ship first** until the budget is spent (always at least one). `sync()` calls it with the tier's `buildMs` (3–8 ms), so a new planet streams in over a few frames instead of freezing one. At boot, behind the splash, `pump(Infinity)` builds everything.
- Each chunk is two `InstancedMesh`es: **rock voxels** (1×1×3 boxes, one per solid cell, a per-instance `aTile` block type and colour) and **neon edge strips** (1.04 × 0.1 × 0.1 bars at z 1.52 on every air-facing side, the signature _Tron_ outline). Separate chunks let three.js **frustum-cull** whatever is off screen or outside the shadow camera: typically 2–3 of 8–12 chunks draw.
- The rock material, strip material and box geometries are **shared across planets**, so their shaders compile once and nothing is re-uploaded.
- Rock colour: `deep → top` by height, `surf` blended over the top four rows, ×1.45 to offset the tiles' average brightness, a hash-based ±9% lightness jitter, and ore and crystal lifted towards white so their own colours show.

### 7.3 Voxel block types (`render/rock.ts`)

Eleven block types, each painted as **four variants** of a 16 × 16 pixel-art tile at runtime into one **atlas** (no image files; type `t`'s variant `v` is column `t·4 + v`). Albedo tiles are greyscale; the planet palette tints them through the per-instance colour, shifted slightly per type by `COLORS.rock.typeTint` (warm sandstone, cool shale and basalt…).

| Tile      | Look                                        | Where (`blockAt`)                              |
| --------- | ------------------------------------------- | ---------------------------------------------- |
| Topsoil   | bright crust with drips over earth          | surface skin (air above, at the surface)       |
| Gravel    | dense light and dark pebbles                | up to 4 cells under the surface; a region type |
| Stone     | speckled grey, hairline cracks              | region type                                    |
| Strata    | wobbling sediment bands                     | region type                                    |
| Cobble    | wrapped Voronoi cells with dark mortar      | region type                                    |
| Sandstone | cross-bedded laminae between bedding planes | region type                                    |
| Shale     | thin dark plates, lit tops, flaky breaks    | region type                                    |
| Fossil    | stone with spiral shell imprints            | region type (rarer)                            |
| Basalt    | vertical columns with dark joints           | bottom ~22% of the planet (wavy edge)          |
| Ore       | stone with **glowing** amber veins          | ~7% of air-facing cells deeper than 6          |
| Crystal   | dark matrix, **glowing** cyan facets        | ~4% of air-facing cells deeper than 15         |

**Geology per planet**: `geology(n)` (seeded, cached) draws 3–4 region types from Stone, Strata, Cobble, Gravel, Sandstone, Shale and Fossil, their shares of the rock (Fossil beds count half) and a region scale (broad or patchy), so planets differ in character, not just colour. Region noise is seeded by the planet number too. `rockMaterial(bump)` is a `MeshStandardMaterial` patched in `onBeforeCompile`:

- **Variants**: each cell picks one of the four variants and whether to mirror it, from a hash of its position (`instanceMatrix`), so neighbouring cells of one type never repeat.
- **Tile UVs**: the vertex shader derives tile-local coordinates from object-space position on each face (`vLocal`), so the 1×1×3 box repeats a tile 3 times along its depth instead of stretching it. The fragment shader picks the atlas tile with `aTile`, the variant and the mirror, and `fract()`. Nearest filtering without mipmaps keeps pixels crisp and makes the `fract` seams invisible.
- **Glow**: an emissive atlas lights only the ore and crystal pixels, so they bloom. They **breathe**: the emissive pulses slowly, each cell offset by its position (`vPhase` from `instanceMatrix`), driven by `setRockTime(mat, t)` each frame.
- **Bump relief** (high tiers): the albedo atlas doubles as a bump map. The bump chunk is replaced so it samples through `tileUv()` but takes screen-space derivatives from the continuous `vLocal`; otherwise every `fract()` wrap would read as a cliff in the height field. Mirrored cells flip the x derivative too. `customProgramCacheKey` keeps the bump and plain variants apart.

### 7.4 Per-frame posing (`sync`)

Every model is built by `render/models.ts`, shared with How to play's previews (§12.1); each call makes fresh geometry and materials. Ship (extruded arrowhead, neon `EdgesGeometry` outline, canopy, flickering flame cone, spinning shield ring), pod (metal orb, amber torus, **crackling lightning**) with the **tow rod** (12 segments with vertex colours: brighter as the pod and ship move apart, with a pulse running along it) and the **tractor beam** (a core line, a soft additive cone from the ship to the cell it drains, and green motes streaming up it), turret barrels tracking the ship (±1.3 rad), fuel-cell fill, reactor core (gentle pulse; dim while stunned; red strobe when critical; gone at 0; while critical, lightning leaps off the core and the planet's neon edges bleed toward `criticalEdge` red as the countdown runs out), turret eyes flaring during the wind-up, the shield ring blinking during respawn protection, and bullets (a `Points` layer refilled in place). Per planet it also draws **landing pads** (green slabs that pulse while refuelling), **checkpoint beacons** (spinning crystals that light up once passed), **mines** (spiked dark spheres whose red eye pulses faster when hunting) and **laser gates** (two emitters and a red beam, flickering just before it switches on).

Fixture effects (all in `models.ts`):

- **Glows**: `glowSprite(rgb, size, opacity)` is a camera-facing additive sprite over one cached radial texture. Turrets and mines carry a red **danger** glow and a faint red emissive heat on the body (the mine's halo pulses with its eye); fuel cells a green halo and a faint green inner glow; beacons a halo in their colour.
- **Lightning**: `lightning(arcs, rgb, point)` redraws jagged bolts every 60–140 ms (each lit 80% of the time) with a per-frame flicker, brightest mid-bolt. The pod's 4 bolts jump between points on its surface, bowing out, so they wrap it in 3D (`crackle(dt)`, called by View and the preview). A gate's 3 bolts span stretches of the beam, jittering around it, inside a soft laser-glow box; they're children of the beam, so they show and hide with it.
- **Pad guides**: three holographic chevrons drift down onto the pad and fade, on a loop, and four corner lights blink: "safe to land here".
- **Beacon**: a lit, faceted crystal shell (it catches the light instead of reading flat) around a glowing core; `tint(rgb)` sets unpassed / passed.
- Gate bolts and pad guides animate themselves from `onBeforeRender` (`animateOnRender`), so neither View nor the preview needs to drive them. The **ghost** is the hull drawn translucent, posed from `setGhost()` each frame. The per-frame path **allocates nothing**: scratch objects and element-wise buffer writes only.

### 7.5 Post-processing and shadows

- `EffectComposer` renders into a **`HalfFloat` render target with MSAA samples** from the tier (4 / 2 / 2 / 0). The canvas itself has no MSAA: with post-processing the canvas buffer is only a copy target, so its MSAA would cost memory and fill without anti-aliasing anything. HalfFloat keeps HDR neon above 1 for bloom; a GPU that can't render to half floats (no `EXT_color_buffer_half_float` / `_float`, some old phones) gets an 8-bit target instead, so neon clips a little but the game still draws.
- Passes: `RenderPass` → `UnrealBloomPass` (strength 0.75, radius 0.38, threshold 0.82; off on low) → heat shimmer (high tier, `shimmer`) → `OutputPass` (tone mapping, sRGB).
- **Heat shimmer**: a `ShaderPass` that ripples the image within ~1.3 units of the engine (projected to the screen each frame), easing in while thrusting. It's disabled whenever its strength is near zero, so it costs nothing at rest; `warmup()` enables it once to compile it.
- **Shadows** (high and mobile-high): the sun casts a PCF shadow map (`radius 3` blur; r185 deprecates `PCFSoftShadowMap`) of 4096² or 1024², with a ±32-unit frustum that follows the ship. Rock casts and receives, the back wall receives, and the ship, pod, turrets and reactor cast. The ship and pod throw shadows onto the tunnel's back wall. On mobile-high the map re-renders every other frame (`shadowEvery` 2: half the shadow cost for a frame's lag, invisible at 60 fps); high re-renders it every frame.

## 8. Effects (`fx/effects.ts`)

`Effects` owns every short-lived or ambient visual, built once as fixed pools:

- **Sparks**: a `Points` pool (size from the tier). `burst()` appends sparks with random direction and speed; `exhaust()` emits one backwards from the engine with the ship's velocity added. Each frame they integrate (40% gravity), fade by remaining life, and the live ones are **compacted** to the front so the draw range is exactly the live set. A full pool reuses random slots.
- **Explosions** (`explode(x, y, big)`; `big` for the ship or reactor, small for turrets and fuel cells), in layers:
    1. a flash point light (900 / 260) that lights the cave walls and decays as `e^(−7t)`
    2. white-hot, amber, red and planet-neon sparks
    3. two **shockwave rings**: neon, then amber, expanding with ease-out and fading
    4. up to 70 **tumbling voxel cubes**: 62% embers that cool white-hot → amber → red → soot along `COLORS.ember` (sampled with `ramp()`), 20% hull-grey chunks and 18% neon chunks. They fall, spin and **bounce off rock** (`solidAt`, losing energy), so they skitter along floors.
    5. camera shake (1.6 / 0.5).

    With `nearRock` (a blast against a wall), about 30% of the cubes take the planet's rock colour (`setRockColour`), tying explosions to the landscape.

- **Engine trails**: `trail(i, x, y, on, hot, dt)` draws two glowing triangle strips (0 = ship tail, starting just past the rear wing tips; 1 = towed pod) in the planet's neon, brighter while thrusting. Each point lives `TRAIL_LIFE` (0.45 s), so the tail tapers and fades a short way behind at any speed or frame rate; as the oldest points die they shed drifting neon sparks (60% each, while the trail is warm), so the tail breaks up instead of ending like a ribbon. A jump of more than 4 units (a respawn) restarts them.
- **Scorch marks**: `scorch(x, y)` (on every `hit` event) puts a glow on the voxel's front face where a shot struck rock, cooling amber → red → gone over 1.4 s; a round-robin pool of 32.
- `mote(x, y, vx, vy, rgb, life)` emits one spark at an exact velocity (the tractor beam's stream); `burst()` returns the slot it used, so `exhaust()` and `mote()` set the right spark's velocity even when the pool is full.
- **Cave dust** (high tiers): motes drifting in a 60 × 44 box that wraps around the camera, shown only inside the planet.
- **Dust clumps** (every tier: 40 / 28 / 20 / 12 clumps by tier, `clumps`): small clusters of `CLUMP_N` (8) faint motes within `CLUMP_R` (0.7) that drift as one in the same wrapped box, swirl slowly and breathe. Each clump takes one colour source for the planet (its neon, its rock, ore amber `clumpOre` or crystal cyan `clumpCrystal`), scaled by `CLUMP_DIM` (0.5) so they stay faint; `setNeon` / `setRockColour` recolour them on a new planet. They're depth-tested, so rock hides them and they only show in open cave.
- `hiddenObjects()` and `setDebrisWarm()` let `View.warmup()` compile these shaders before play (§10.3). `dotTexture()` and `pointsLayer()` are shared with `View` for bullets and stars.

## 9. Palette and themes (`core/palette.ts`)

All colours live here. No other module hard-codes one; the only exceptions are the pre-JS splash background and favicon in `index.html`.

- **Formats by destination**: hex for lit materials and lights; `RGB` (linear, > 1 = HDR) for neon materials, lines, particles and debris; `RGB8` (0–255) for canvas pixels (tile atlas, minimap); CSS strings for the minimap overlay and UI.
- **24 planet themes** (`PLANET_THEMES`, named: Amethyst, Ember, Verdigris, Glacier … Dune, Aurora). Each has `deep`, `top` and `surf` rock colours, a `neon` edge colour and a `sky`. `themeFor(n)` cycles through them in order, so every planet in a run of 24 looks different. Each theme pairs its rock with a contrasting neon.
- **Even glow**: theme neon values set hue only. `evenGlow()` rescales each to the same perceived brightness (`NEON_LUMA` 1.4, Rec. 709 luma), because at equal channel values yellow and green read far brighter than blue and would wash a cave out in bloom.
- **Fixed colours** (`COLORS`): lights, ship, pod, fixtures (reactor core base + pulse-swing pairs, pads, checkpoints, mines, gates, ghost), bullets, effects, the ember ramp, rock-tile accents, minimap (plus a colour-blind-safe override set, `minimapColourBlind`) and UI.
- **UI**: `applyUiColors()` writes `COLORS.ui` into CSS custom properties at startup. `styles.css` derives every tint from those with `color-mix(in srgb, var(--cyan) 35%, transparent)` and so on, so the UI re-themes from `palette.ts` too. The CSS keeps the same values as fallbacks, so the splash is right before JS runs.

## 10. Quality tiers, performance and stutter

### 10.1 Tiers (`render/tier.ts`)

A reduced version of the sibling voxel-planet project's scheme, with four tiers:

Each tier also sets a render cap and an idle rate (`maxFps` / `idleFps`): high uncapped / 30, mobile-high 60 / 20, mid 60 / 20, low 60 / 15 (§14.2); a **pixel budget** (`maxPixels`: high 8.9 MP ≈ 4K, mobile-high and mid 2.6 MP, low 2.1 MP): `View.resize()` lowers the pixel ratio below `dprCap` (to 0.75 at the least) when the drawing buffer would exceed it, so a 12.9" iPad Pro (2.6 MP instead of 3.1), a 5K iMac (8.9 instead of 14.7) or an iGPU laptop on a 4K screen (2.6 instead of 8.3) doesn't multiply the fill cost of every pass, while 1080p screens and phones are unchanged; and `shadowEvery` (§7.5). A 1080p screen fits every tier's budget at 1×; a check asserts it.

| Tier          | Typical hardware                                                                                             | DPR | MSAA | Bloom | Shadows | Bump | Dust | Particles | Build ms |
| ------------- | ------------------------------------------------------------------------------------------------------------ | --- | ---- | ----- | ------- | ---- | ---- | --------- | -------- |
| `high`        | desktop discrete GPU (GTX 1650+, RTX, RX), Apple Silicon Mac                                                 | 2   | 4×   | ✓     | 4096    | ✓    | 500  | 3000      | 8        |
| `mobile-high` | Galaxy S22 class (Adreno 7xx, Xclipse), Mali-G710+, every WebGL2 iPad / iPhone                               | 1.5 | 2×   | ✓     | 1024    | ✓    | 200  | 2000      | 5        |
| `mid`         | Iris Xe, Radeon / Vega iGPU, Arc iGPU, GTX 1050 / MX, Intel Macs; 2019–21 phones (Adreno 630–6xx, Mali-G76+) | 1.5 | 2×   | ✓     | –       | ✓    | 150  | 2000      | 5        |
| `low`         | Intel UHD / HD, budget phones (Adreno < 630, Mali-G5x), software GL, ≤ 2 GB RAM                              | 1   | –    | –     | –       | –    | –    | 900       | 3        |

- `detectTier()` opens a throwaway WebGL2 context with `powerPreference: 'high-performance'` (the same as the real renderer, so hybrid laptops are judged on the GPU actually used), reads `UNMASKED_RENDERER_WEBGL`, and releases the context. It returns `'none'` without WebGL2, and boot then explains why instead of failing obscurely.
- Mobile is detected by user agent, plus `maxTouchPoints > 1` on a "Macintosh" UA (iPadOS). Safari reports every Apple GPU as "Apple GPU", so all iPads and iPhones get mobile-high and the governor catches the oldest. On a Mac it means Apple Silicon (8+ cores: high) or an Intel Mac (fewer: mid, since its UHD / Iris GPU can't carry the high tier). WebGL2 is checked before a `?tier=` or Options override applies, so a forced tier never hides a missing WebGL2.
- `classifyGpu(probe)` is pure and asserted against real renderer strings back to about 2017–19 (GTX 1050, MX250, UHD 620, Vega 8, Galaxy S10 Adreno 640 / Mali-G76, budget Adreno 618 / Mali-G52) as well as current devices (§15). The Options **Quality** setting overrides it (applied on reload), and `?tier=high|mobile-high|mid|low` overrides both.

### 10.2 The frame-time governor (`main.ts`)

The tier is a guess; the governor corrects it on the device. While playing, it keeps an exponential average of the real frame interval. If that stays above **26 ms for 2 s**, it calls `View.degrade()`, which drops one step of cost: DPR −0.25 down to 1, then shadows (materials are flagged for recompile once), then bloom. After each step, and after each new planet (while rock streams in), it waits a **3 s grace** before judging again. It never steps back up, so quality can't oscillate. Frames after a pause or tab switch (> 250 ms) are ignored.

### 10.3 Stutter and freeze avoidance

- **Shader warm-up**: `View.warmup()` makes every normally-hidden object visible (flame, shield, rod, beam and cone, ghost, shockwave rings, one debris instance), adds one of every fixture model (so mines, gates and a critical reactor's lightning, which first appear on later planets, are compiled at boot), enables the shimmer pass, runs `renderer.compileAsync` (in parallel where `KHR_parallel_shader_compile` exists), yields a task, then one composer render (post-processing programs and targets), then restores visibility. Without it, the first thrust, shield or explosion would stall on a shader compile mid-game.
- **Streamed rock** (§7.2): planet changes cost a few milliseconds per frame instead of one long freeze.
- **Shared materials** across planets: no recompiles on a new planet.
- **No per-frame allocation** in `View`, `Effects` or the bullet update, which keeps the garbage collector quiet.
- **HUD writes only on change** (`hud.ts`): identical text or style writes still trigger style recalculation, which shows up as jank on phones.
- **Minimap at 15 Hz**, not every frame.
- **Resize events** only mark a resize due; the next `sync()` applies it once, so a burst (rotation, browser bars, entering full screen) reallocates the multisampled targets once.
- **No per-frame searches**: mines keep their eye and halo materials from `build()` rather than looking them up by name every frame.
- **Lost WebGL context** (GPU reset, driver update, memory pressure on phones): reload once automatically; a second loss within a minute shows a message instead of looping.

## 11. Input (`player/input.ts`)

All devices feed one `Input`:

- **Keyboard**: `KEYS` maps `KeyboardEvent.code` to a field. Codes are layout-independent (WASD works on AZERTY as the physical keys); arrows, WASD and Z/X are all bound; mapped keys `preventDefault` (no scrolling, no pressing a focused button). Game and menu commands (pause, restart, menu, mute, minimap, menu navigation) are handled in `main.ts`.
- **Touch buttons** (`#touch [data-k]`: ◎ shield, ● fire, ▲ thrust): `pointerdown` with `setPointerCapture` sets the field; `pointerup` / `pointercancel` clear it, so sliding a thumb off still releases. They (and the stick zone) only show during a run (`body.playing`). The **left-handed** option mirrors the layout (`body.lefty`).
- **Stick** (`#joy`, a 160 px square in the bottom-left corner; bottom right when left-handed): a nipplejs **static** joypad, always shown during a run, opposite the thrust, fire and shield buttons. `dynamicPage` re-measures its centre on every touch, because the zone is hidden when it's created and moves on rotation, full screen and the left-handed switch. It aims **absolutely**: `steer(a)` computes the target heading from the stick vector and presses left / right until the nose is within 0.06 rad of it. Pushes under 25% are ignored; past the **thrust point** (Options, 60–95%, default 75%) it also thrusts, so one thumb flies while the other fires and shields.
- **Gamepads** (standard mapping, polled in `steer()`): the left stick aims absolutely like the touch stick; d-pad left / right rotate; A or RT thrust; X or RB fire; B or LT shield. Start, d-pad up / down, A and B also fire edge-triggered `onPadButton` events that main.ts uses to pause and to move through menus. Because gamepads have no events to wake an idle loop, main.ts polls buttons every 120 ms while idle.
- `steer()` returns a _copy_ of the held state OR'd with the stick and pads, so neither can cancel a held key or button. `clearInput()` releases everything on window blur.
- `HELP` holds the device's `[key, action]` rows (`(pointer: coarse)` picks touch or keyboard). main.ts renders it into the splash hint line and pause dialog, so help and bindings live side by side.

## 12. UI, menus and progress

Plain DOM over the canvas, styled by `styles.css` from palette-driven CSS variables, with Orbitron for display text. Everything is ordinary buttons and inputs, so mouse, touch, keyboard (Tab, ↑ ↓, Enter, Esc) and gamepads (d-pad, A, B) all work.

### 12.1 Screens

- **Splash and main menu** (`#boot`): follows voxel-planet's boot screen, rethemed. A deep-space gradient with twinkling CSS stars and a masked cyan scan grid, an emblem of the ship inside two counter-rotating orbit rings with the amber pod circling (the favicon is the same emblem), the title, a rule and the tagline. The bar tracks **real boot steps** (§14.3); then `#boot.ready` swaps it for the **main menu** (`.ls-menu`) over the attract **tour**: **Continue** (the next uncleared planet), **New game** (How to play on first run), **Planet select**, **Daily planet**, **High scores**, **Hall of fame**, **How to play**, **Options** (hinted "Assist on" when an assist is), in the same order as mayhem-miner and clucky-egg. The menu is kept compact so the touring planet behind it stays in view: same-sized buttons (equal rows; a hint that wouldn't fit is cut short with an ellipsis rather than making its button taller; touch screens keep 44 px tap targets), labelled in Title Case (not the splash's spaced capitals, so the buttons stay short and every hint fits), in two columns on every screen. The arrangement follows bedrock-dash (after tribal-lands): the emblem centred on top, sized by one variable `--em` that its orbits, ship and pod scale with (150 px; 110 px up to 820 px tall; 96 px on portrait phones, 64 px on those 700 px tall or less), the two-line title, the rule, the tagline, the **best score** (always between the tagline and the menu), then the menu (about 520 px wide; on portrait phones the two columns share the width, with 11 px labels and hints giving way first). The whole splash is centred on the screen in either orientation, as in tribal-lands and bedrock-dash (`place-items: safe center`: it scrolls from the top only when it doesn't fit). On landscape phones (560 px tall or less) the emblem sits small beside a one-line title and the rule and tagline go, so the menu keeps the height. The whole menu shows without scrolling from a 320 × 568 phone to a 4K desktop, in both orientations (a 568 × 320 phone scrolls a few pixels). **Options is always the last item**, here and in the pause dialog. Wherever a menu does overflow (the page on a very short screen, the Options list, the planet grid), **scroll cues** (`scrollCues` in `ui/menu.ts`) show a ▲ / ▼ chevron on the edge with more beyond it; a tap scrolls by most of a page, and they hide when that edge is reached. They aren't focusable, since arrow keys and the d-pad already scroll the highlighted item into view. `menuNav()` scrolls a highlighted item into view if a screen is ever too short for it. Below 700 px of height the splash also compacts (smaller emblem and title, no tagline or control hints), so every item stays on screen; a smoke test asserts this for a landscape phone.
- **Menu backdrop tour** (`tour()` in main.ts): behind the main menu the attract planet plays like a demo reel. The ship glides a Catmull-Rom spline through the start, the switchbacks and the pod chamber, covering the last `TOUR_SPEED × TOUR_SECONDS` (10 u/s × 8 s) with a gentle surge, side-to-side drift, a lean into turns and its engine firing when it brakes; then the next planet, through every theme (24). The attract `Game` is never simulated. `#boot.ready` lays a 50% dark tint over it so it never competes with the menu. It pauses while a sheet is open and doesn't run with `prefers-reduced-motion`.
- **Sheets** (`#sheet`, `ui/menu.ts` `showSheet`): one modal dialog styled like pause (the CSS is shared via `:is(#pause, #sheet)`), above the splash. It hosts:
    - **Planet select**: a grid of planets 1 to cleared + 1, each with its name and medal stars.
    - **Options** (`ui/options.ts`, from the main menu and the pause dialog), arranged like clucky-egg's: one sheet button per setting, its name on the left and its value on the right, under Sound, Display, Controls and Assists. A press toggles it or steps to the next value: music and effects volume (0–100% in quarters), Quality (Auto names the detected tier; applies on reload, with a Reload now button), colour-blind minimap, best-run ghost, Joystick side (touch: "Left · buttons right" or "Right · buttons left"), stick push to thrust (60–95%), hints, and the three assists. Only the pressed button is redrawn, so keyboard and gamepad focus stays put. Changes apply live and persist.
    - **How to play**: four pages, stepped with Back / Next / Let's fly: **How to play** (the rules, worded for the device), **Controls** (the device's bindings, the same rows as the pause card), **Obstacles & dangers** (turret, homing mine, laser gate, reactor) and **Ship & helpers** (your ship, the pod, fuel cell, landing pad, checkpoint). The last two are carousels: one animated 3D preview at a time (`render/preview.ts`: the game's own models on a slow turntable, posed as in play: flame and shield, barrel sweep, eye pulse, gate cycle, core pulse, crackle), with ◀ n / N ▶ beneath it, a name, when it appears and what it does. One small WebGL renderer draws whichever canvas is visible; it's freed on every page change and when the sheet closes, and without a spare context the canvas just stays blank.
    - **Planet summary**: stars, bonus rows counting up (pod, planet destroyed, time vs par), total, "new best", ships lost, and (campaign) the planet's best time or "New record"; Next planet / Main menu (daily: Main menu).
- **Planet intro card** (`#intro`): on each planet load, a 3.2 s card under the HUD with the planet number and name, theme, gravity (and "reversed!"), turrets, mines, gates, par, and a pixel map preview (`Minimap.preview`).
- **HUD** (`ui/hud.ts`): score, "Planet n: Name", ships, fuel bar (blinks red under 20), reactor HP bar, critical countdown, a fading message line. It's `pointer-events: none`.
- **Landing readout** (`#h-land`, under the ship): within 3 units of the ground and heading for it, "LANDING OK" in green, or "TOO FAST" / "LEVEL OUT" in red (from `game.ground` / `landOk`).
- **Edge markers**: arrows at the screen edge (an inset box) pointing to the pod until it's latched and, under 60% fuel, the nearest fuel cell and pad, each with a small tag; shown only while the target is off screen. `View.project()` maps world points to the screen. Both go through the HUD's change cache.
- **Screen-edge glow** (`#vignette`, pure CSS over the canvas): a slow red pulse under 20 fuel (`low-fuel`), a fast amber pulse during the reactor countdown (`critical`), and a brief red flash when a shot hits the shield (`flash`).
- **Minimap** (`ui/minimap.ts`, bottom right): the planet baked once per level into a 1 px-per-cell canvas and blitted with nearest scaling. Markers: pads, checkpoints (dim / lit), gate lines, mines, the ghost, fuel, live turrets, reactor (red strobe when critical), pod, ship with heading tick, and a box for the camera view; a colour-blind-safe marker set via Options. Redrawn at 15 Hz. It collapses to a map icon only when the screen can't spare the room (open needs about 600 × 504 CSS px), so phones start iconified and tablets and desktops start open, until the player toggles it (N / tap).
- **Pause and game over** (`#pause`): Resume (Esc), Restart planet (R), Sound (M), Main menu (Q), and Options last, as on every menu (the same sheet as the main menu's; the run stays paused beneath it and Done returns to the pause dialog, so a player can switch the left-handed layout or volume mid-run), with the device's bindings and a short how-to. As the **game-over** card (`data-kind="over"`) it adds the run's stats (planets, pods, reactors, turrets, mines, flight time), **Fly again** (same planet, fresh lives) and **Share result** (`navigator.share`, else copied to the clipboard).
- **Hints** (Options, planets 1–2 only): one-time messages when the player first nears the pod, latches it, runs low on fuel, comes in turret range, or passes a checkpoint, worded for the device's controls.
- **Menu sounds**: a soft tick (`sfx.uiMove`) when the highlight moves by mouse, keys or gamepad, and a chirp (`sfx.uiSelect`) on select. The first press anywhere unlocks audio.
- **Phones** (`player/device.ts`): a run takes a Screen Wake Lock (released on the menu, re-taken when a hidden tab returns mid-run) and, on touch devices, enters full screen. Both are best-effort; iPhone Safari has no element full screen.
- **Haptics**: `navigator.vibrate` on crashes, explosions, landing, lock-on, checkpoints and pads (Android browsers; iOS ignores it).
- **Touch**: tap targets are at least 44 px on coarse pointers, keyboard hints are hidden there, and the touch flight controls show only during a run.
- **Accessibility basics**: `role="dialog"`, `aria-modal`, `aria-labelledby`, `aria-live` messages, labelled buttons, focus moved into each dialog, visible focus outlines, and `prefers-reduced-motion` stops splash and intro animation.

### 12.2 Progress, medals, daily planet and ghosts (`store/local_scores.ts`)

- **One save** (`localStorage['tf-save']`, JSON; under Node, with no `window`, `load()` returns defaults): planets cleared, best stars and best time per planet, best score, daily bests by date, the call sign last signed on a high-score table (`name`), this device's High scores (`scores`), whether How to play has been seen, and all options. Loading merges field by field over defaults, so new options never break an old save; every write is try/caught (private mode, quota).
- **Medals and best times**: `recordResult()` keeps the best star count and the fastest time (`bestTime`) per planet and raises `cleared`; Planet select and Continue read them.
- **Daily planet**: `todaySeed()` (yyyymmdd) seeds the layout; its difficulty is planet `15 + seed % 40` (bands 2–6). Everyone gets the same planet that day; the day's best score is kept.
- **Ghosts**: while a planet is played (campaign or daily), main.ts samples the ship (x, y, wrapped angle) every 0.1 s of planet time. On completion, if it beat the stored run, `saveGhost()` stores it (`tf-ghost-<n>`, or `tf-ghost-d<yyyymmdd>` for the daily planet; base64 Int16 triples, about 5 kB for 90 s). On the next attempt `ghostPose()` interpolates the stored run at the current planet time (the angle the short way round, so it never spins across ±180°), shown as a translucent ship and a minimap dot.

### 12.3 High scores and Hall of Fame (`store/local_scores.ts`, `store/remote_scores.ts`, `db/high_scores.sql`)

Two top-ten tables of **campaign** runs, as in bedrock-dash (daily runs don't count: one planet's score doesn't compare with a campaign's). Both are shown alike (`ui/scores.ts` `scoresBody`: rank, call sign, planet reached, score), with the run just signed highlighted.

- **High scores** is this device's: `tf-save` `scores` (`localQualifies`, `addLocalScore` in `store/local_scores.ts`; best first, ties to the earlier run, `LOCAL_MAX` (10) kept; asserted in `check.ts`). It always works, offline included, and notes your best score.
- **Hall of fame** is online, on the shared games Supabase project in Thrust Force's own schema, **`thrust_force`**. The client, `src/store/remote_scores.ts`, is copied unchanged from trench-run; it's game-agnostic and dependency-free. `scoreboard("thrust_force")` (main.ts) gives `top()` (the best 10, highest first, ties to whoever got there first), `qualifies(score, rows)` and `submit(username, score, level)` over PostgREST. The key goes in `apikey` only, so `sb_publishable_…` keys work; `Accept-Profile` / `Content-Profile` pick the schema; requests time out after 8 s.
- **Offline by default**: with `VITE_SUPABASE_URL` (an http(s) URL) and `VITE_SUPABASE_ANON_KEY` both set at build time, the Hall of Fame is online; otherwise it says it isn't available, and no request is ever made. Locally, put the two values in `.env.local` (git-ignored). For the GitHub Pages build they must be passed to the build step (for example as repository variables); `deploy-pages.yml` doesn't pass them yet, like trench-run's and bedrock-dash's.
- **Game over** (campaign): if the score makes either table, one "New high score" prompt asks for a call sign (1–16 characters, prefilled from `save.name`) and says which table(s) it makes; Submit signs each table it qualifies for with `level_reached` = the planet the run ended on (**"Planet 12 - Zoma"**), then shows the Hall of Fame if it made it, else High scores, with that row lit. **Skip** still keeps the run on this device, under the last call sign used. Back returns to the game-over card. Typing in the field isn't flying: `player/input.ts` leaves keys alone while a text field has focus.
- **Database**: `db/high_scores.sql` (trench-run's, with the schema set to `thrust_force`) creates the schema and table, an index for the ranking order, and access for the public key: read every row and insert `username`, `score`, `level_reached` only (`played_at` is stamped by the server), never update or delete, enforced by both table privileges and row-level security. Run it once in the Supabase SQL editor, then add `thrust_force` under Project Settings → Data API → Exposed schemas, or every request answers 406.
- **Menu layout**: see §12.1 (one or two columns of equal, compact buttons).
- `check.ts` asserts the local table's rules, that the Hall of Fame is offline without settings, and who qualifies for it.

## 13. Audio and music (`fx/audio.ts`)

- The `AudioContext` is created by `unlock()` on the first user gesture (launch or resume), as browsers require; before that every call is a no-op.
- `tone()` is an oscillator with an exponential pitch glide and decay. `noise()` plays a slice of a shared 2 s noise buffer through a low-pass sweeping down to 60 Hz, which gives explosions their tail. The engine is a looping noise source through a 420 Hz low-pass whose gain eases with `setTargetAtTime`, so it never clicks.
- `sfx` has one entry per `GameEvent`. Effects and music go through separate gains (Options volumes); mute is the master gain at 0, persisted in `localStorage['tf-muted']`. `suspendAudio()` suspends the context when the loop idles.
- **Procedural music**: a look-ahead scheduler (every 25 ms, scheduling 0.12 s ahead on the audio clock, so the beat stays steady even when frames hitch) plays a four-bar Am – F – C – G progression: a sawtooth bass on each beat, a quiet square arpeggio in 16ths, and noise hi-hats. `setMusicIntensity()` eases tempo from 96 to 132 BPM and brings in the hats; main.ts drives it to 1 while the reactor is critical.

## 14. Frame loop, idle and boot (`main.ts`)

### 14.1 Frame

`requestAnimationFrame` → `dt = min(Δ, 1/20)` (× 0.75 with the slow assist): when active, a newly loaded planet triggers the intro card and ghost load; then `game.update(dt, steer(a))` → `drawHud` → hints → ghost record and playback → minimap (15 Hz) → governor; then the engine sound, music intensity and `view.sync(game ?? attract, paused ? 0 : dt)`. Below 20 fps the game runs in slow motion rather than tunnelling through walls; the 120 Hz fixed step inside `Game` does the rest.

### 14.2 Idle

When nothing is simulating (splash, paused, game over, a sheet open over the menu; the menu itself counts as active while its backdrop tours, unless `prefers-reduced-motion`), the loop keeps drawing for `SETTLE` = 1.5 s so the camera, particles and debris come to rest, then **stops requesting frames** and suspends audio: no GPU or CPU work while idle. `wake()` restarts it on any key, pointer, wheel or resize, a gamepad press, a pause toggle or launch.

Battery on phones and tablets, the same scheme as the sibling projects:

- **Frame-rate cap** (`maxFps` per tier): mobile-high, mid and low render at most 60 fps, even on 90 / 120 Hz screens (the game steps at a fixed 120 Hz, so extra frames only cost heat). Skipped frames re-arm and return before any work; the time owed carries over, so a 90 Hz screen still averages 60. High (desktop) runs at the display's rate.
- **Idle throttle** (`idleFps`): outside play (menu, pause, game over), after `IDLE_AFTER` (4 s) without input the loop drops to 30 / 20 / 20 / 15 fps by tier; any input restores the cap at once.
- **Tour stop**: the menu backdrop tour stops after `TOUR_IDLE_STOP` (2 min) without input, so a menu left open idles to zero like any other screen.
- **Hidden tab**: hidden tabs get no animation frames, so the idle countdown would never run; `visibilitychange` suspends audio at once (a running game also pauses) and resumes it on return.
- **How to play previews** draw at 30 fps (`PREVIEW_FPS`).

A check asserts the mobile caps and that every tier idles below its cap.

### 14.3 Boot

`startup()` is an async sequence with a frame yield between steps (a task in a hidden tab, which gets no animation frames, so a game opened in a background tab still finishes loading), so the bar paints and the page stays responsive:

1. **Igniting engines**: `detectTier()` (Options override, or a no-WebGL2 message), `new View`, context-loss watch.
2. **Charting planet 1**: the attract `Game`.
3. **Building caves**: `view.prime()` builds the cheap parts and queues the rock without drawing anything (a first `sync` would render, and stall on compiling every shader synchronously before the warm-up could compile them in parallel); then the rock is built in **~12 ms slices with a frame yield and a bar update between each**, instead of one long task. On a phone the whole planet takes a few hundred milliseconds, which in one go would freeze the bar and the splash animation.
4. **Warming shaders**: `view.warmup()` (§10.3).
5. **Loading fonts**: `document.fonts.ready`, capped at 1.5 s, so menu labels don't reflow when the web font arrives.

Then options are applied and the main menu shows. Any error lands in the splash subtitle with a hint (`?tier=low`). `main.ts` itself is laid out as imports, constants, state, functions, and a short start-up block at the end (`applyUiColors`, `setupInput`, help text, `wireEvents`, `startup`).

## 15. Checks and tooling

- **`npm run check`** (`scripts/check.ts`, Node's native TypeScript; `ts-resolve.mjs` adds `.ts` to extensionless imports) asserts:
    1. Planets **1–100**: a flood fill through cells with a full 3 × 3 of air (ship-sized) reaches the pod and reactor from the start; turrets and fuel sit in air; there are at least two turrets; generation is deterministic.
    2. The rod holds its length to 1e-9 over 2000 steps of falling and sideways thrust.
    3. A tilted idle ship falls, crashes once, loses a life and respawns.
    4. Grabbing the pod from closer than the rod length doesn't crash and lifts it; carrying it above `exitY` completes the planet with a result, **waits** for the summary, and `next()` loads planet 2.
    5. GPU renderer strings for current and about 7-year-old devices map to the expected tiers.
    6. All eleven block types appear across planets 1–24; each planet shows at least three region types; topsoil only on the surface skin; ore and crystal only on air-facing cells; a colour shift per type.
    7. Difficulty never eases from one planet to the next (mines, gates and lead aim included), saturates at planet 100, and planet 1 is roomy; the warm-up holds (planet 1's gravity under 75% of planet 6's, its turrets firing far less often, a short shaft) and planet 6 is back on the curve.
    8. Theme names are distinct within a cycle, themes wrap, and `evenGlow` lands every neon on `NEON_LUMA`.
    9. The 100 hand-picked names are unique; planets 1–200 are all distinct (`tooSimilar`); the daily name avoids every hand-picked one; every name is one capitalised word, and generated names are stable.
    10. Passing a checkpoint makes it the respawn point; resting on a pad refuels; mines start on planet 11 and gates on 21; no leading turrets before 31; reversed gravity on 20 and never in band 1; band 1 stays gentle and band 2 is a clear step up; an upside-down slow ceiling touchdown lands on a reversed planet; a daily seed changes the layout deterministically.
    11. The ghost turns the short way across ±180°; thrust skips the death pause only after the first 0.7 s; a shot absorbed by the shield emits `shieldHit` and isn't fatal.
    12. Respawn protection stops a shot and then lapses; a turret that sees the ship arms, holds its fire through the wind-up and then fires; the landing readout (`ground`, `landOk`) for an upright and a tilted approach; best times (first clear, slower, faster).
- **`python scripts/smoke.py [out_dir] [tier]`**: Playwright (Chromium on SwiftShader) against `npm run preview`, with a preloaded save (3 planets cleared, tutorial seen). Desktop: Continue is offered; Options opens and closes; Planet select lists planets 1–4 and starts planet 2; the intro card shows; thrust, rotate, fire; pause, the loop **idling** while paused and waking on resume; the planet summary after towing the pod out, and Next planet; pause → Main menu. Emulated 412 × 860 touch phone: Options, How to play (four pages, stepping each carousel with ▶ and checking the slide changes), Planet select and pause → Main menu by tap; the nipplejs stick (steer, then full push → thrust); holding ◎ and ▲ and verifying release. Landscape 860 × 412 phone: every main-menu item is on screen, and Options works by tap. It fails on any page error and saves screenshots. Software GL runs at a few fps, so every check **polls** game state through `window.__game` / `window.__running` instead of sleeping, and boot waits up to 3 minutes (the high tier in software is slow).
- **`npm run typecheck`** and **`npm run format`** (Prettier with the repo's `.prettierrc`).

## 16. Build and deployment

- `npm run build` = `tsc --noEmit && vite build`. `dist/` holds ≈ 98 kB of game JS (≈ 36 kB gzipped) plus a ≈ 580 kB three.js chunk (≈ 150 kB gzipped), split so browsers keep three.js cached across game updates.
- `vite.config.ts` sets `base: '/thrust-force/'` to match `https://<user>.github.io/thrust-force/`. If you rename the repo, change `base`.
- `.github/workflows/deploy-pages.yml` runs on every push to `main` (or manually): checkout → Node 22 → `npm ci` → `npm run build` → upload `dist` → `actions/deploy-pages`. In the repo settings, set Pages → Source to **GitHub Actions**.
- **Installable / offline**: `public/manifest.webmanifest` (full screen, icons from the emblem) and `public/sw.js`, registered by main.ts in production builds only. Pages are network first (a new deploy shows on the next visit; the cache covers offline); hashed build assets, icons and fonts are cache first. Bump `CACHE` in `sw.js` to force a clean slate.
- **Link previews**: `index.html` carries description and Open Graph tags; `og:url` and `og:image` (`icons/og-card.png`) are absolute URLs, so update them along with `base` if the site moves.
- Licence: MIT (`LICENSE`).

## 17. Tuning reference

Feel constants are in `CFG` (`core/game.ts`); per-planet scaling is in `difficulty()` (§5.1); visual budgets are in `TIER_SETTINGS` (§10.1); colours are in `palette.ts` (§9).

| Constant                        | Value             | Effect                                        |
| ------------------------------- | ----------------- | --------------------------------------------- |
| `thrust`                        | 15 u/s²           | engine power (vs gravity 2.4 → 7.2)           |
| `turn`                          | 4.3 rad/s         | rotation speed                                |
| `drag`                          | 0.04 /s           | how long momentum lasts                       |
| `fuelMax`                       | 100               | tank size                                     |
| `thrustBurn` / `shieldBurn`     | 4.5 / 8 per s     | fuel economy                                  |
| `rodLen`                        | 4.5               | default rod length (actual = grab distance)   |
| `podMass`                       | 1.6               | pod weight relative to the ship               |
| `grab`                          | 5.5               | tractor reach for the pod                     |
| `bulletSpeed` / `reload`        | 24 / 0.17 s       | player gun                                    |
| `reactorTime`                   | 10 s              | escape window                                 |
| `stun`                          | 4 s               | turret silence per reactor hit                |
| `MAX_DIFFICULTY_AT`             | 100               | planet where the curve reaches full           |
| `BAND`                          | 10                | planets per difficulty band                   |
| `TRAINING_PLANETS`              | 5                 | warm-up planets easing toward the curve       |
| `TRAIL_LIFE`                    | 0.45 s            | how far behind the engine the trail fades     |
| `TOUR_SECONDS` / `TOUR_SPEED`   | 8 s / 10 u/s      | menu backdrop: time per planet / glide speed  |
| rock `VARIANTS`                 | 4                 | painted variants per block type               |
| `skipDeathAfter`                | 0.7 s             | death pause before thrust / fire skips it     |
| `NEON_LUMA`                     | 1.4               | perceived brightness of every theme's neon    |
| `CHUNK` / `MARGIN`              | 24 / 12 rows      | rock streaming slice size / extra rock        |
| governor                        | 26 ms · 2 s · 3 s | slow threshold · sustain · grace              |
| `padRefuel`                     | 15 /s             | landing-pad refuel rate                       |
| `checkpointReach`               | 5                 | how close a switchback counts as passed       |
| `mineSight` / `mineSpeed`       | 12 / 2.4 u/s      | mine detection range / base homing speed      |
| `GATE_ON` / `GATE_WARN`         | 55% / 0.4 s       | gate duty cycle / flicker before switching on |
| `GHOST_DT`                      | 0.1 s             | ghost sample interval                         |
| `IDLE_AFTER` / `TOUR_IDLE_STOP` | 4 s / 2 min       | idle throttle / menu tour stop (no input)     |
| `spawnGuard`                    | 1.5 s             | respawn protection                            |
| `windup`                        | 0.6 s             | turret warning glow before it fires           |
| `POD_NEAR` / `POD_ZOOM`         | 14 / 1.25×        | camera pull-back near an unlatched pod        |

## 18. Known limits and extension points

- **No versus mode.** Gravity Force's split-screen dogfight was deferred. It would fit the architecture: two ships in `Game`, two `Input`s (gamepads 1 and 2 are already polled), and a shared or split camera.
- **Indestructible terrain**: bullets stop at rock. Destructible cells would need a `grid` write plus rebuilding that cell's chunk (chunks make this cheap now).
- **The governor only steps down.** Stepping back up would need hysteresis to avoid flapping.
- **Themes cycle every 24 planets**; to theme by something else (difficulty band, depth), change `themeFor()`.
- **Test hooks** `window.__game` / `window.__running` are read-only getters for the smoke test. They're harmless in production and expose nothing that isn't already in memory.
