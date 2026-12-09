/**
 * check — headless asserts for the pure modules: level, difficulty, game rules, tiers, blocks,
 * themes, names, and the gameplay additions (checkpoints, pads, threats, reverse gravity, daily).
 *
 * Purpose
 *   The smallest set of checks that fail if the core logic breaks, runnable without a browser.
 *
 * Operations
 *   1. Planets 1..100: a ship-sized (3x3 air) flood fill reaches the pod and reactor from the
 *      start; turrets and fuel sit in air; at least two turrets; generation is deterministic.
 *   2. rod() holds its length to 1e-9 over 2000 steps of falling and sideways thrust.
 *   3. A tilted idle ship falls, crashes once, loses a life and respawns.
 *   4. Grabbing the pod from closer than the rod length doesn't crash and lifts it; carrying it
 *      above exitY completes the planet with a result, waits, and next() loads planet 2.
 *   5. GPU renderer strings (current and ~7-year-old devices) classify into the expected tiers;
 *      mobile tiers cap rendering at 60 fps and every tier idles below its cap.
 *   6. Block types: all eleven appear across planets 1..24, each planet shows at least three
 *      region types; topsoil only on the surface; ore / crystal only exposed; a colour shift
 *      per type.
 *   7. Difficulty never eases planet to planet (including mines, gates, lead aim), saturates at
 *      MAX_DIFFICULTY_AT, and planet 1 is roomy.
 *   8. Themes distinct within a cycle and cycling; evenGlow lands on NEON_LUMA.
 *   9. Planet names: 100 unique hand-picked; planets 1..200 all distinct (no near-duplicates);
 *      the daily name avoids every hand-picked one; every name one capitalised word, stable.
 *  10. Checkpoints become the respawn point; resting on a pad refuels; mines from planet 11, gates
 *      from 21, no leading turrets before 31, reversed gravity on 20 (never in band 1); band 1
 *      stays gentle and band 2 is a clear step up; an upside-down ceiling landing works on a
 *      reversed planet; a daily seed changes the layout deterministically.
 *  11. The ghost turns the short way across ±180°; thrust skips the death pause only after the
 *      first 0.7 s; a shot absorbed by the shield emits shieldHit and isn't fatal.
 *  12. Respawn protection stops a shot and lapses; a turret that sees the ship arms, holds its
 *      fire through the wind-up, then fires; the landing readout (ground, landOk); best times.
 *  13. High scores: the Hall of Fame is offline without Supabase settings, and who qualifies for
 *      it; the local table keeps the top ten, best first, ties to the earlier run.
 *
 * Usage
 *   npm run check  (node --import ./scripts/ts-resolve.mjs scripts/check.ts). Prints
 *   "check: ok" or throws an AssertionError naming the failing case.
 *
 * Highlights
 *   - Runs on Node's native TypeScript support; ts-resolve.mjs adds .ts to extensionless imports.
 *   - The browser-side counterpart is scripts/smoke.py (menus, desktop, phone, landscape).
 *
 * See also: src/world/level.ts, src/core/game.ts, src/render/tier.ts, src/render/rock.ts,
 * src/core/palette.ts, src/world/names.ts, scripts/smoke.py; CONTRIBUTING.md "15. Checks and tooling".
 */
import assert from "node:assert/strict";
import { difficulty, generateLevel, MAX_DIFFICULTY_AT, solidAt, type Difficulty } from "../src/world/level";
import { COLORS, evenGlow, NEON_LUMA, PLANET_THEMES, themeFor } from "../src/core/palette";
import { dailyName, PLANET_NAMES, planetName, tooSimilar } from "../src/world/names";
import { CFG, Game, rod, type Input, type Result } from "../src/core/game";
import { classifyGpu, TIER_SETTINGS } from "../src/render/tier";
import {
    addLocalScore,
    ghostPose,
    GHOST_DT,
    LOCAL_MAX,
    localQualifies,
    recordResult,
    save,
    type Ghost,
} from "../src/store/local_scores";
import { BLOCK, blockAt } from "../src/render/rock";
import { scoreboard, type ScoreRow } from "../src/store/remote_scores";

for (let n = 1; n <= 100; n++) {
    const lv = generateLevel(n);
    const open = (x: number, y: number) => {
        for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) if (solidAt(lv, x + dx + 0.5, y + dy + 0.5)) return false;
        return true;
    };
    const seen = new Uint8Array(lv.w * lv.h);
    const q = [[Math.floor(lv.start.x), Math.floor(lv.start.y)]];
    seen[q[0][1] * lv.w + q[0][0]] = 1;
    while (q.length) {
        const [x, y] = q.pop()!;
        for (const [nx, ny] of [
            [x + 1, y],
            [x - 1, y],
            [x, y + 1],
            [x, y - 1],
        ]) {
            if (nx < 0 || ny < 0 || nx >= lv.w || ny >= lv.h || seen[ny * lv.w + nx] || !open(nx, ny)) continue;
            seen[ny * lv.w + nx] = 1;
            q.push([nx, ny]);
        }
    }
    const reach = (x: number, y: number) => {
        for (let dy = 0; dy <= 3; dy++)
            for (let dx = -2; dx <= 2; dx++) if (seen[(Math.floor(y) + dy) * lv.w + Math.floor(x) + dx]) return true;
        return false;
    };
    assert.ok(reach(lv.pod.x, lv.pod.y), `level ${n}: pod unreachable`);
    assert.ok(reach(lv.reactor.x, lv.reactor.y + 2), `level ${n}: reactor unreachable`);
    assert.ok(lv.turrets.length >= 2, `level ${n}: only ${lv.turrets.length} turrets`);
    for (const t of lv.turrets) assert.ok(!solidAt(lv, t.x, t.y), `level ${n}: turret in rock`);
    for (const f of lv.fuel) assert.ok(!solidAt(lv, f.x, f.y), `level ${n}: fuel in rock`);
    assert.deepEqual(generateLevel(n).grid, lv.grid, `level ${n}: not deterministic`);
}

{
    const a = { x: 0, y: 0, vx: 0, vy: 0 },
        b = { x: 0, y: -4.5, vx: 0, vy: 0 };
    for (let i = 0; i < 2000; i++) {
        const h = 1 / 120;
        a.vx += 12 * h;
        a.vy -= 5 * h;
        b.vy -= 5 * h;
        a.x += a.vx * h;
        a.y += a.vy * h;
        b.x += b.vx * h;
        b.y += b.vy * h;
        rod(a, 1, b, 1.6, 4.5);
        assert.ok(Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - 4.5) < 1e-9, "rod stretched");
    }
}

{
    const g = new Game(1);
    const idle: Input = { left: false, right: false, thrust: false, fire: false, shield: false };
    let booms = 0;
    g.onEvent = (e) => e === "bigBoom" && booms++;
    // Tilt the ship so it can't land softly, then let it fall.
    g.ship.a = 1.2;
    for (let i = 0; i < 120 * 20 && booms === 0; i++) g.update(1 / 120, idle);
    assert.equal(booms, 1, "idle ship should crash");
    assert.equal(g.lives, 2);
    for (let i = 0; i < 120 * 3; i++) g.update(1 / 120, idle);
    assert.equal(g.phase, "play", "should respawn");
}

{
    // Grab the pod from a hover closer than the rod length, then lift it clear: no crash.
    const g = new Game(1);
    let died = false;
    g.onEvent = (e) => e === "bigBoom" && (died = true);
    const lv = g.level;
    lv.turrets.length = 0;
    Object.assign(g.ship, { x: lv.pod.x, y: lv.pod.y + 3.2, vx: 0, vy: 0, a: 0 });
    const grab: Input = { left: false, right: false, thrust: false, fire: false, shield: true };
    // Hover: thrust half the time to roughly cancel gravity, while holding the beam.
    for (let i = 0; i < 120 * 3; i++) g.update(1 / 120, { ...grab, thrust: g.ship.vy < 0.8 });
    assert.ok(g.pod.attached, "pod not attached");
    assert.ok(!died, "grabbing the pod crashed");
    assert.ok(g.pod.y > lv.pod.y + 0.3, "pod not lifted");

    // Carry it out through the sky: level completes, bonus paid, next planet loads.
    Object.assign(g.ship, { x: lv.w / 2, y: lv.exitY + 0.5, vx: 0, vy: 0 });
    Object.assign(g.pod, { x: lv.w / 2, y: lv.exitY + 0.5 - g.pod.len, vx: 0, vy: 0 });
    g.update(1 / 60, grab);
    assert.equal(g.phase, "complete");
    assert.ok(g.score >= 4500, `bonus not paid: ${g.score}`);
    assert.ok(g.result && g.result.pod && g.result.stars >= 1, "result not recorded");
    for (let i = 0; i < 120 * 4; i++) g.update(1 / 120, grab);
    assert.equal(g.levelNo, 1, "should wait on the summary, not advance by itself");
    g.next();
    assert.equal(g.levelNo, 2, "next planet not loaded");
}

{
    const t = (renderer: string, mobile = false, cores = 8, memGB?: number) =>
        classifyGpu({ renderer, mobile, cores, memGB });
    // Battery: tiers phones and tablets land on cap rendering at 60 fps; every tier idles lower.
    for (const k of ["mobile-high", "mid", "low"] as const)
        assert.equal(TIER_SETTINGS[k].maxFps, 60, `${k} caps at 60`);
    for (const [k, s] of Object.entries(TIER_SETTINGS))
        assert.ok(s.idleFps > 0 && (s.maxFps === 0 || s.idleFps < s.maxFps), `${k}: idleFps below the cap`);
    // Fill budget: a 1080p-class phone or laptop screen fits every tier at a 1x ratio, and the
    // budgets never grow as tiers get cheaper; shadows refresh at least every other frame.
    const order = ["high", "mobile-high", "mid", "low"] as const;
    for (let i = 0; i < order.length; i++) {
        const s = TIER_SETTINGS[order[i]];
        assert.ok(s.maxPixels >= 1920 * 1080 && s.shadowEvery >= 1 && s.shadowEvery <= 2, `${order[i]}: budget`);
        if (i) assert.ok(s.maxPixels <= TIER_SETTINGS[order[i - 1]].maxPixels, `${order[i]}: budget grows`);
    }
    // Desktop / laptop.
    assert.equal(t("ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)"), "high");
    assert.equal(t("ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11)"), "high");
    assert.equal(t("ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 Ti Direct3D11)"), "mid"); // 2016 entry discrete
    assert.equal(t("ANGLE (NVIDIA, NVIDIA GeForce MX250 Direct3D11)"), "mid"); // 2019 laptop
    assert.equal(t("Apple M1"), "high");
    assert.equal(t("Apple GPU", false, 8), "high"); // Safari on Apple Silicon (8+ cores)
    assert.equal(t("Apple GPU", false, 4), "mid"); // Safari on an Intel Mac (UHD / Iris)
    assert.equal(t("ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)"), "mid");
    assert.equal(t("ANGLE (AMD, AMD Radeon(TM) Vega 8 Graphics Direct3D11)"), "mid"); // 2018-19 Ryzen laptop
    assert.equal(t("ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)"), "low"); // 2017-19 laptop
    assert.equal(t("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))"), "low");
    assert.equal(t("ANGLE (NVIDIA GeForce RTX 3060)", false, 8, 2), "low"); // 2 GB RAM
    // Phones and tablets.
    assert.equal(t("Apple GPU", true, 4), "mobile-high"); // any iPad / iPhone (Safari masks the model)
    assert.equal(t("Adreno (TM) 730", true), "mobile-high"); // Galaxy S22 (Snapdragon)
    assert.equal(t("Samsung Xclipse 920", true), "mobile-high"); // Galaxy S22 (Exynos)
    assert.equal(t("Adreno (TM) 740", true), "mobile-high");
    assert.equal(t("Mali-G710", true), "mobile-high"); // Pixel 7 / Dimensity 9000
    assert.equal(t("Adreno (TM) 640", true), "mid"); // Galaxy S10 (2019)
    assert.equal(t("Mali-G76", true), "mid"); // Galaxy S10 Exynos (2019)
    assert.equal(t("Mali-G78", true), "mid");
    assert.equal(t("Adreno (TM) 618", true), "low"); // budget 2019-20
    assert.equal(t("Mali-G52", true), "low");
}

{
    // Block types: every kind appears across planets 1-24, each planet shows at least three
    // region types (its own geology), topsoil only on the surface skin, ore/crystal only on
    // air-facing cells; every type has a colour shift.
    const seen = new Set<number>();
    const placed = new Set<number>([BLOCK.Topsoil, BLOCK.Ore, BLOCK.Crystal, BLOCK.Basalt]);
    for (let n = 1; n <= 24; n++) {
        const lv = generateLevel(n);
        const regions = new Set<number>();
        for (let y = 0; y < lv.h; y++)
            for (let x = 0; x < lv.w; x++) {
                if (!solidAt(lv, x + 0.5, y + 0.5)) continue;
                const b = blockAt(lv, x, y);
                seen.add(b);
                if (!placed.has(b)) regions.add(b);
                if (b === BLOCK.Topsoil) assert.ok(y >= lv.surface[x] - 1, `planet ${n}: topsoil buried at ${x},${y}`);
                if (b === BLOCK.Ore || b === BLOCK.Crystal) {
                    const exposed = [
                        [1, 0],
                        [-1, 0],
                        [0, 1],
                        [0, -1],
                    ].some(([dx, dy]) => !solidAt(lv, x + dx + 0.5, y + dy + 0.5));
                    assert.ok(exposed, `planet ${n}: ore/crystal hidden inside rock at ${x},${y}`);
                }
            }
        assert.ok(regions.size >= 3, `planet ${n}: only ${regions.size} rock region types`);
    }
    assert.equal(seen.size, Object.keys(BLOCK).length, `missing block types: ${[...seen]}`);
    assert.equal(COLORS.rock.typeTint.length, Object.keys(BLOCK).length, "a colour shift per block type");
}

{
    // Difficulty only ever gets harder planet to planet, saturating at MAX_DIFFICULTY_AT.
    const harder: (keyof Difficulty)[] = [
        "mines",
        "gates",
        "leadAim",
        "gravity",
        "depth",
        "turns",
        "turrets",
        "reactorHp",
        "bulletSpeed",
        "branches",
    ];
    const easier: (keyof Difficulty)[] = ["radius", "minRadius", "turretInterval", "aimSpread"];
    for (let n = 2; n <= MAX_DIFFICULTY_AT + 5; n++) {
        const a = difficulty(n - 1),
            b = difficulty(n);
        for (const k of harder) assert.ok(b[k] >= a[k], `${k} dropped at planet ${n}`);
        for (const k of easier) assert.ok(b[k] <= a[k], `${k} rose at planet ${n}`);
    }
    assert.deepEqual(difficulty(MAX_DIFFICULTY_AT), difficulty(MAX_DIFFICULTY_AT + 10));
    assert.ok(difficulty(1).minRadius > 4, "planet 1 should be roomy");
    // Warm-up: planets 1-5 train (light gravity, short wide shaft, slow inaccurate turrets);
    // planet 6 is back on the normal curve.
    const w1 = difficulty(1),
        w6 = difficulty(6);
    assert.ok(w1.gravity < 0.75 * w6.gravity, "planet 1 gravity should be well below planet 6");
    assert.ok(w1.turretInterval > 1.4 * w6.turretInterval, "planet 1 turrets should fire far less often");
    assert.ok(w1.depth < w6.depth - 15, "planet 1 should be a short shaft");
    assert.ok(Math.abs(w6.gravity - (2.4 + 4.8 * w6.t)) < 1e-9, "planet 6 should be on the normal curve");

    // Themes: consecutive planets never share a theme within a full cycle.
    const names = new Set(Array.from({ length: PLANET_THEMES.length }, (_, i) => themeFor(i + 1).name));
    assert.equal(names.size, PLANET_THEMES.length);
    assert.equal(themeFor(PLANET_THEMES.length + 1), themeFor(1), "themes should cycle");
    for (const t of PLANET_THEMES) {
        const [r, g, b] = evenGlow(t.neon);
        assert.ok(Math.abs(0.2126 * r + 0.7152 * g + 0.0722 * b - NEON_LUMA) < 1e-9, `${t.name}: uneven glow`);
    }
}

{
    // Planet names: the 100 hand-picked ones are unique; every name is one capitalised word.
    assert.equal(PLANET_NAMES.length, MAX_DIFFICULTY_AT, "one hand-picked name per planet up to full difficulty");
    assert.equal(new Set(PLANET_NAMES).size, PLANET_NAMES.length, "duplicate planet name");
    // Distinct, not just unique: no two names (hand-picked or generated, planets 1..200) are one
    // edit apart or share their first three letters; the daily name avoids every hand-picked one.
    const all = Array.from({ length: 200 }, (_, i) => planetName(i + 1));
    for (let i = 0; i < all.length; i++)
        for (let j = i + 1; j < all.length; j++)
            assert.ok(
                !tooSimilar(all[i], all[j]),
                `planets ${i + 1} "${all[i]}" and ${j + 1} "${all[j]}" are too alike`
            );
    const daily = dailyName(20261123);
    assert.ok(!PLANET_NAMES.some((n) => tooSimilar(n, daily)), `daily name "${daily}" too close to a planet name`);
    for (let n = 1; n <= 300; n++) assert.match(planetName(n), /^[A-Z][a-z]+$/, `planet ${n}: "${planetName(n)}"`);
    assert.equal(planetName(1), "Avren");
    assert.equal(planetName(77), planetName(77), "generated names must be stable");
    assert.equal(generateLevel(3).name, planetName(3));
}

{
    // Checkpoints: passing one makes it the respawn point.
    const g = new Game(5);
    const idle: Input = { left: false, right: false, thrust: false, fire: false, shield: false };
    g.level.turrets.length = 0;
    g.level.mines.length = 0;
    const cp = g.level.checkpoints[1];
    assert.ok(cp, "planet 5 should have checkpoints");
    Object.assign(g.ship, { x: cp.x, y: cp.y, vx: 0, vy: 0, a: 1.4 });
    g.update(1 / 120, idle);
    assert.equal(g.checkpoint, 1, "checkpoint not taken");
    for (let i = 0; i < 120 * 20 && g.phase === "play"; i++) g.update(1 / 120, idle); // tilted: crashes
    for (let i = 0; i < 120 * 3 && g.phase !== "play"; i++) g.update(1 / 120, idle);
    assert.ok(Math.hypot(g.ship.x - cp.x, g.ship.y - cp.y) < 3, "should respawn at the checkpoint");

    // Pads: landing on one refuels.
    const pg = new Game(3);
    pg.level.turrets.length = 0;
    const pad = pg.level.pads[0];
    assert.ok(pad, "planet 3 should have a pad");
    Object.assign(pg.ship, { x: pad.x, y: pad.y + 1.2, vx: 0, vy: -1, a: 0 });
    pg.fuel = 10;
    for (let i = 0; i < 120 * 2; i++) pg.update(1 / 120, idle);
    assert.equal(pg.phase, "play", "pad landing crashed");
    assert.ok(pg.fuel > 25, `pad did not refuel: ${pg.fuel}`);

    // Threats arrive band by band; reversed gravity on each band's last planet from 20.
    assert.equal(generateLevel(10).mines.length, 0);
    assert.ok(generateLevel(11).mines.length > 0, "mines from planet 11 (band 2)");
    assert.equal(generateLevel(20).gates.length, 0);
    assert.ok(generateLevel(21).gates.length > 0, "gates from planet 21 (band 3)");
    assert.ok(!generateLevel(30).turrets.some((t) => t.lead), "no leading turrets before band 4");
    assert.ok(generateLevel(10).gravity > 0, "band 1 never reverses gravity");
    assert.ok(generateLevel(20).gravity < 0 && generateLevel(21).gravity > 0, "reverse gravity on planet 20");

    // Bands: planets 1-10 stay gentle; each band starts with a clear step up.
    const b1 = difficulty(1),
        b10 = difficulty(10),
        b11 = difficulty(11);
    assert.ok(b10.t < 0.05, `band 1 should stay near the easiest settings (t ${b10.t.toFixed(3)})`);
    assert.ok(b11.t - b10.t > 3 * (b10.t - b1.t), "band 2 should be a clear step up from band 1");
    assert.equal(difficulty(100).t, 1);

    // Reversed gravity: an upside-down slow touchdown on a ceiling lands.
    const rg = new Game(20);
    rg.level.turrets.length = 0;
    rg.level.mines.length = 0;
    const lv = rg.level;
    let spot: { x: number; y: number } | null = null;
    for (let y = 20; y < lv.h - 40 && !spot; y++)
        for (let x = 10; x < lv.w - 10 && !spot; x++)
            if (
                [-1, 0, 1].every((d) => solidAt(lv, x + d + 0.5, y + 1.5) && !solidAt(lv, x + d + 0.5, y + 0.5)) &&
                [-2, -1].every((d) => !solidAt(lv, x + 0.5, y + d + 0.5))
            )
                spot = { x: x + 0.5, y: y + 0.4 };
    assert.ok(spot, "no ceiling found on planet 20");
    Object.assign(rg.ship, { x: spot.x, y: spot.y - 0.5, vx: 0, vy: 1, a: Math.PI });
    for (let i = 0; i < 120; i++) rg.update(1 / 120, idle);
    assert.equal(rg.phase, "play", "upside-down ceiling landing should not crash");

    // Daily planet: a seed changes the layout and name, deterministically.
    const d1 = generateLevel(12, { seed: 20261120 }),
        d2 = generateLevel(12, { seed: 20261120 });
    assert.deepEqual(d1.grid, d2.grid);
    assert.notDeepEqual(d1.grid, generateLevel(12).grid);
    assert.match(d1.name, /^[A-Z][a-z]+$/);
}

{
    // Ghost: interpolating across ±180° takes the short way (no full spin).
    const g: Ghost = { time: 1, samples: new Int16Array([0, 0, 3100, 0, 0, -3100, 0, 0, -3100]) };
    const mid = ghostPose(g, GHOST_DT / 2)!;
    assert.ok(Math.abs(Math.abs(mid.a) - 3.14) < 0.05, `ghost should turn through ±π, got ${mid.a.toFixed(2)}`);

    // Faster restarts: thrust skips the death pause, but only after the first moment.
    const fr = new Game(1);
    const idle: Input = { left: false, right: false, thrust: false, fire: false, shield: false };
    const thrust: Input = { ...idle, thrust: true };
    fr.ship.a = 1.3;
    for (let i = 0; i < 120 * 20 && fr.phase === "play"; i++) fr.update(1 / 120, idle);
    assert.equal(fr.phase, "dead");
    for (let i = 0; i < 30; i++) fr.update(1 / 120, thrust); // 0.25 s: too soon to skip
    assert.equal(fr.phase, "dead", "death pause should not be skippable immediately");
    for (let i = 0; i < 120 && fr.phase === "dead"; i++) fr.update(1 / 120, thrust);
    assert.equal(fr.phase, "play", "thrust should skip the rest of the death pause");

    // A shot absorbed by the shield is reported (for the edge flash), not fatal.
    const sh = new Game(1);
    sh.level.turrets.length = 0;
    let shieldHits = 0;
    sh.onEvent = (e) => e === "shieldHit" && shieldHits++;
    Object.assign(sh.ship, { x: sh.level.start.x, y: sh.level.start.y, vx: 0, vy: 0, a: 0 });
    sh.update(3 / 120, { ...idle, shield: true }); // raise the shield first
    sh.guard = 0; // the shield must do the absorbing, not respawn protection
    sh.bullets.push({ x: sh.ship.x + 0.5, y: sh.ship.y, vx: 0, vy: 0, life: 1, enemy: true });
    sh.update(1 / 120, { ...idle, shield: true });
    assert.equal(shieldHits, 1);
    assert.equal(sh.phase, "play");
}

{
    const idle: Input = { left: false, right: false, thrust: false, fire: false, shield: false };
    // Respawn protection: an enemy shot just after a respawn isn't fatal; once it lapses, it is.
    const g = new Game(1);
    g.level.turrets.length = 0;
    const shot = () => g.bullets.push({ x: g.ship.x + 0.4, y: g.ship.y, vx: 0, vy: 0, life: 1, enemy: true });
    g.respawn();
    shot();
    g.update(1 / 120, idle);
    assert.equal(g.phase, "play", "respawn protection should stop a shot");
    g.guard = 0;
    shot();
    g.update(1 / 120, idle);
    assert.equal(g.phase, "dead", "a shot after the protection lapses is fatal");

    // Turret wind-up: a turret that sees the ship arms first (no shot), then fires CFG.windup later.
    const tg = new Game(1);
    const tu = tg.level.turrets[0];
    tg.level.turrets.length = 0;
    tg.level.turrets.push(tu);
    tu.cooldown = 0;
    const up = tu.up ? 1 : -1;
    const hold = () => Object.assign(tg.ship, { x: tu.x, y: tu.y + 3 * up, vx: 0, vy: 0, a: 0 });
    hold();
    tg.update(1 / 120, idle);
    assert.ok(tu.armed, "a turret that sees the ship arms");
    for (let i = 0; i < 120 * (CFG.windup - 0.1); i++) (hold(), tg.update(1 / 120, idle));
    assert.ok(!tg.bullets.some((b) => b.enemy), "no shot during the wind-up");
    for (let i = 0; i < 120 * 0.2; i++) (hold(), tg.update(1 / 120, idle));
    assert.ok(
        tg.bullets.some((b) => b.enemy),
        "fires after the wind-up"
    );

    // Landing readout: slow and upright over the ground → landOk; tilted → not.
    const lg = new Game(1);
    lg.level.turrets.length = 0;
    const floor = lg.level.pod;
    Object.assign(lg.ship, { x: floor.x + 4, y: floor.y + 1.2, vx: 0, vy: -1, a: 0 });
    lg.update(1 / 120, idle);
    assert.ok(lg.ground >= 0 && lg.ground < 2, `ground under the ship (${lg.ground})`);
    assert.ok(lg.landOk, "slow and upright should read as a landing");
    Object.assign(lg.ship, { x: floor.x + 4, y: floor.y + 1.2, vx: 0, vy: -1, a: 0.8 });
    lg.update(1 / 120, idle);
    assert.ok(!lg.landOk, "tilted should not read as a landing");

    // Best time: the first clear sets it, a slower one keeps it, a faster one beats it.
    const res = (time: number) => ({ ...lg.level, n: 77, time, stars: 1 }) as unknown as Result;
    assert.deepEqual(recordResult(res(60)), { better: true, fastest: true, best: undefined });
    assert.equal(recordResult(res(70)).fastest, false);
    const r3 = recordResult(res(50));
    assert.ok(r3.fastest && r3.best === 60 && save.bestTime[77] === 50, "faster clear sets a new best time");
}

{
    // Online high scores: no Supabase settings (as here, under Node) means offline, no requests;
    // a score makes the board while it has room, then only by beating the last row.
    const board = scoreboard("thrust_force", 3);
    assert.equal(board.enabled, false, "no settings → offline");
    const row = (score: number): ScoreRow => ({ username: "x", score, played_at: "", level_reached: null });
    assert.ok(board.qualifies(10, [row(50), row(40)]), "room on the board");
    assert.ok(!board.qualifies(30, [row(50), row(40), row(30)]), "a tie with the last row doesn't qualify");
    assert.ok(board.qualifies(31, [row(50), row(40), row(30)]), "beating the last row qualifies");
    assert.ok(!board.qualifies(0, []), "zero never qualifies");
}

{
    // The local High scores table: best first, ties to the earlier run, the top LOCAL_MAX kept.
    save.scores = [];
    assert.ok(!localQualifies(0), "a zero score never makes the table");
    for (let i = 0; i < LOCAL_MAX + 2; i++)
        addLocalScore(`p${i}`, (i % 5) * 100 + 100, "Planet 1 - Avren", `2026-01-${10 + i}`);
    assert.equal(save.scores.length, LOCAL_MAX, "the table keeps the top ten");
    const sc = save.scores.map((r) => r.score);
    assert.deepEqual(
        sc,
        [...sc].sort((a, b) => b - a),
        "best first"
    );
    assert.equal(save.scores[0].username, "p4", "a tie goes to whoever got there first");
    assert.ok(!localQualifies(sc[sc.length - 1]), "equalling the lowest score doesn't knock it off");
    assert.equal(addLocalScore("x", 50, "Planet 1 - Avren"), undefined, "too low a score isn't added");
    assert.equal(addLocalScore("top", 9999, "Planet 9 - Zerith")?.username, "top", "a new best goes in");
    assert.equal(save.scores[0].username, "top");
}

console.log("check: ok");
