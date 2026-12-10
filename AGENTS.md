# AGENTS

Instructions for coding agents working in this repository. Explicit user instructions take priority.

## Project facts

- Gravity-and-inertia cave shooter (a heavy ship, a pod towed on a rigid rod, a reactor to crack, turrets, homing mines, laser gates, checkpoints and landing pads) on procedurally generated voxel planets: TypeScript, Vite, three.js, nipplejs; package manager npm. `CONTRIBUTING.md` is the design document; source file headers cite its sections (`CONTRIBUTING.md "7. Rendering"`). `README.md` is player-facing.
- Commands:
    - `npm run dev`: dev server on port 5180 (`/thrust-force/`).
    - `npm run typecheck`.
    - `npm run check`: headless asserts in `scripts/check.ts` (planets 1–100 reachable by a ship-sized flood fill, rod physics, crash / respawn, towing and completion, GPU tiers, block types and geology, the difficulty curve, warm-up and threat schedule, themes, names, checkpoints, pads, reversed gravity, ghosts, shields). This is the test suite; there is no test framework.
    - `npm run build`.
    - `python scripts/smoke.py [out_dir] [tier]`: Playwright browser smoke test (desktop, portrait and landscape phone, menus, How to play carousels, flight, touch stick and buttons, idle) with screenshots; needs `npm run preview` running on 5180.
    - `npm run format`: Prettier (run it on the files you touch only).
- Pure modules (no DOM, no three.js) run headless in `scripts/check.ts`: `core/game`, `core/random`, `core/palette`, `world/level`, `world/names`, the `render/tier` classifier and `render/rock`'s `blockAt` / `geology`. `render/` reads game state and never writes it. `main.ts` owns the flow; `ui/menu.ts` only renders and reports choices.
- Geometry is coupled; change it together. 1 grid cell = 1 world unit, y up, row 0 at the bottom; the outer `WALL` (3) columns are never carved. The generator's `minRadius` keeps every passage ship-sized, and check.ts proves it with a 3 × 3-air flood fill to the pod and reactor on planets 1–100. The collision hull (`HULL` in `core/game.ts`) matches the drawn arrowhead (`hullGeometry` in `render/models.ts`). Physics is a fixed 120 Hz step. The view clamps the camera so it never shows past the `MARGIN` (12) cells of rock built beyond the planet.
- Difficulty is `difficulty(n)` in `world/level.ts`: bands of `BAND` (10) planets up to `MAX_DIFFICULTY_AT` (100), a warm-up on planets 1–5 (`TRAINING`), mines from 11, laser gates from 21, leading turrets from 31, reversed gravity on 20, 30, 40… check.ts asserts the curve never eases and the schedule holds. When the schedule changes, update the README, `CONTRIBUTING.md` §5.1 and How to play's slide text (`DANGERS` / `HELPERS` in `ui/menu.ts`, "from planet N").
- Every model (ship, pod, turret, mine, gate, fuel cell, reactor, pad, beacon) is built in `render/models.ts` and shared by the game view and How to play's turntable previews (`render/preview.ts`). A new fixture goes there, plus a `PREVIEWS` id and a carousel slide. Don't duplicate model code.
- Every colour lives in `core/palette.ts` (the only exceptions are the pre-JS splash background and favicon in `index.html`). Glow comes from HDR colours on `toneMapped: false` materials crossing the bloom threshold; theme neons are evened to the same brightness by `evenGlow`. UI colours are written to CSS variables; `src/styles.css` derives its tints from them.
- The look is _Tron_-style neon edges over _Minecraft_-style voxel rock with pixel-art tiles painted at runtime (no image files for textures, no audio files: sound and music are synthesised). Keep fixture effects readable at a glance: red for danger, green for fuel and safe landing.
- Per-frame paths allocate nothing (`View.sync`, `Effects`, the bullet update); the HUD writes to the DOM only on change; the loop idles when nothing moves. Keep it that way.
- Rendering quality is tiered (`render/tier.ts`); test with `?tier=high|mobile-high|mid|low`. A frame-time governor steps quality down. The touch layout comes from `pointer: coarse` CSS in `src/styles.css`.
- High scores (this device, `save.scores` in `store/local_scores.ts`) and the Hall of Fame (online), both campaign runs only, as in bedrock-dash. `src/store/remote_scores.ts` is shared verbatim with the sibling games (keep it game-agnostic; fix it upstream in trench-run too); Thrust Force's board is the `thrust_force` schema, made by `db/high_scores.sql`. Supabase settings come from `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` (`.env.local`, git-ignored); without them the game is offline and sends nothing. Never write to the real board from tests: mock the REST endpoint.
- Keep the `tf-save` localStorage format backward-compatible (`store/local_scores.ts`: loading merges over defaults) and the per-planet ghosts (`tf-ghost-<n>`). Don't invalidate players' progress.
- All planets, names, art, sound and music are original. Don't copy layouts, names or assets from existing games.

## Working

- Read the files the user names first, then expand only as far as needed (callers, consumers, the related check). Use `rg` and targeted globs; skip `node_modules`, `dist` and lockfiles.
- Make the smallest change that fully solves the task. No unrelated refactors, cleanup, dependency changes or formatting.
- Follow existing conventions and reuse existing helpers before adding new ones (for example `solidAt` / `isRock` / `isAir` for every rock test, `glowSprite` and `lightning` in `render/models.ts`). Avoid abstractions for a single use.
- No `any`, `@ts-ignore` or loosened compiler settings to make code compile. Use assertions only where the invariant is real.
- Browser code: no Node-only APIs. Clean up listeners, observers, timers and GPU resources when their lifecycle ends (How to play's previews free their renderer on every page change). Avoid allocation and DOM queries in the frame loop.
- **Options is always the last item** in every menu that offers it (the main menu in `showMenu()`, the pause dialog's `<nav>` in `index.html`), so players find it at the bottom. Add new entries above it.
- Keep accessibility: focus indicators, labels, keyboard and gamepad navigation (menus are plain buttons, `ui/menu.ts`), 44 px touch targets, and `prefers-reduced-motion` (the splash and intro animations, the menu backdrop tour and the preview turntables stop).
- Insert names and labels with `textContent` or the existing escaper (`esc` in `ui/menu.ts`), never raw HTML.
- Don't add, remove or upgrade dependencies unless the task needs it.

## Comments and docs

- Substantive source files start with a structured header: Purpose, Operations, Usage, Highlights, See also. Keep it accurate when the file changes; don't add one to `index.html`, `styles.css`, config or build files.
- Inline comments explain non-obvious constraints, invariants and browser or GPU quirks, never what the code plainly does. No diary notes or instructions to agents in source.
- When a change invalidates documentation, update it in the same change. Technical detail goes in `CONTRIBUTING.md`. `README.md` stays player-facing. Controls shown in-game come from `HELP` in `player/input.ts` (pause card, How to play's Controls page, the splash hint line).

## Testing and verification

- New rules, physics, geometry, generation or difficulty changes get an assert in `scripts/check.ts`. Keep checks deterministic. Never weaken an assert to make it pass; when a tuning value changes on purpose, update the expected value and say so.
- After a change, run the narrowest relevant check: usually `npm run typecheck` and `npm run check`. Add `npm run build` and the smoke test for UI, entry-point or build changes.
- Visual changes: look at the running app (Playwright screenshots work with `--use-angle=swiftshader`) on a desktop viewport and a touch phone in both orientations; for fixtures, also check How to play's previews. Software GL runs at a few fps, so poll game state (`window.__game`, `window.__running`) instead of sleeping.
- If something can't be verified, say exactly what and why. Don't claim it works.

## Safety

- Preserve user changes unrelated to the task. Don't revert code because it differs from what you expected.
- Never commit, push, change branches, rewrite history or delete files unless asked.
- Don't bypass hooks or checks (`--no-verify`, disabled asserts).
- Never expose secrets. Browser-exposed env values are public.

## Reporting

- Be concise. Give the root cause first on failures, and state what was verified and what wasn't.
- Keep post-change summaries short (about five bullets). Reviews, plans and explanations the user asks for can be as long as they need.
