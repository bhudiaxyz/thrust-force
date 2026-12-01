/**
 * Game — rules, physics and state for one play session: ship, pod, bullets, threats, reactor,
 * checkpoints, score and stats.
 *
 * Purpose
 *   The simulation. The ship rotates, thrusts against gravity (which may pull up on reversed
 *   planets) and keeps its momentum. SHIELD protects from bullets and works the tractor beam:
 *   near the pod it latches it onto a rigid tow rod, near a fuel cell it drains fuel. Turrets
 *   (some leading their shots), homing mines and cycling laser gates defend the planet.
 *   Shooting the reactor stuns the turrets; enough hits make it go critical. Leaving through the
 *   sky with the pod (or with the reactor critical) completes the planet.
 *
 * Operations
 *   - update(dt, input): accumulates real time (capped 0.25 s) and runs fixed 1/120 s step()s.
 *   - step(): phase timers → flight (rotate, auto-level assist, fuel, thrust, gravity, drag) →
 *     pod + rod() → tractor beam → firing → checkpoints → mines → turrets → reactor countdown →
 *     collisions (land / crash, pad refuel, laser gates) → exit. moveBullets() runs every step,
 *     compacting survivors in place.
 *   - Landing is gravity-relative: slow, nose away from gravity, moving toward the surface, only
 *     the rear touching. Resting on a pad refuels (CFG.padRefuel).
 *   - On completion: result (bonuses, time vs par, 0–3 stars) and run stats update; the phase
 *     stays 'complete' until next() loads the following planet (main.ts's summary card).
 *   - Death: crash, pod in rock, turret / reactor contact, unshielded bullet or mine, an active
 *     laser gate, or the reactor blowing while still below. Respawn at the last checkpoint
 *     passed (else the entrance); a critical reactor rebuilds the planet.
 *   - rod(a, ma, b, mb, len) (rigid constraint, position + velocity projection by inverse mass)
 *     and hull(x, y, a) (six collision points) are exported for checks.
 *   - A shot absorbed by the shield emits 'shieldHit' (main.ts flashes the screen edges).
 *   - Respawn protection: for CFG.spawnGuard (1.5 s) after a respawn (guard), enemy shots, mines
 *     and laser gates can't hurt the ship; rock, turret bodies and the reactor still can.
 *   - Turret wind-up: a turret that spots the ship arms (Turret.armed, its eye glows) and fires
 *     CFG.windup (0.6 s) later only if it still sees it, so no shot comes without warning.
 *   - Landing readout: each step sets ground (rock 0..4 below the rear, or -1) and landOk (slow and
 *     upright enough to land), for the HUD.
 *   - Faster restarts: after CFG.skipDeathAfter (0.7 s) of the death pause, thrust or fire skips
 *     the rest.
 *
 * Usage
 *   const g = new Game(n, seed?); g.onEvent = (e, x, y) => ...; g.assist = options.assist; each
 *   frame g.update(dt, input), then read ship, pod, bullets, level, phase, time, checkpoint,
 *   onPad, fuel, score, result, stats. main.ts owns it; view / hud / minimap only read it.
 *
 * Highlights
 *   - Pure: no three.js or DOM; scripts/check.ts drives it headless.
 *   - Input is five booleans; devices are player/input.ts's problem. Effects leave only through
 *     onEvent(GameEvent, x, y).
 *   - The rod length is the grab distance (min 2), so latching never yanks a resting pod into
 *     the floor. All feel constants are in CFG; per-planet behaviour comes from level.diff.
 *
 * See also: world/level.ts, main.ts, render/view.ts, scripts/check.ts; CONTRIBUTING.md "6. Game rules
 * and physics", "17. Tuning reference".
 */
import { gateOn, generateLevel, lineOfSight, solidAt, type Level, type Pt } from "../world/level";

export interface Input {
    left: boolean;
    right: boolean;
    thrust: boolean;
    fire: boolean;
    shield: boolean;
}
export interface Body {
    x: number;
    y: number;
    vx: number;
    vy: number;
}
export interface Bullet extends Body {
    life: number;
    enemy: boolean;
}
export type GameEvent =
    | "shoot"
    | "enemyShoot"
    | "hit"
    | "boom"
    | "bigBoom"
    | "attach"
    | "fuel"
    | "land"
    | "alarm"
    | "critical"
    | "complete"
    | "extra"
    | "checkpoint"
    | "pad"
    | "shieldHit"
    | "gameover";
export type Phase = "play" | "dead" | "complete" | "over";

/** Player assists (Options): gentler game speed, auto-levelling near the ground, free shield. */
export interface Assist {
    slow: boolean; // main.ts runs the game at 75% speed
    autoLevel: boolean;
    freeShield: boolean;
}
export const NO_ASSIST: Assist = { slow: false, autoLevel: false, freeShield: false };

/** One planet's outcome, for the summary card and medals. */
export interface Result {
    n: number;
    name: string;
    time: number;
    par: number;
    pod: boolean;
    reactor: boolean;
    podBonus: number;
    reactorBonus: number;
    timeBonus: number;
    total: number;
    /** 0..3: pod recovered, reactor destroyed, under par time. */
    stars: number;
    deaths: number;
}

/** Whole-run totals, for the game-over card. */
export interface RunStats {
    planets: number;
    pods: number;
    reactors: number;
    turrets: number;
    mines: number;
    deaths: number;
    time: number;
}

export const CFG = {
    thrust: 15,
    turn: 4.3,
    drag: 0.04,
    fuelMax: 100,
    thrustBurn: 4.5,
    shieldBurn: 8,
    rodLen: 4.5,
    podMass: 1.6,
    grab: 5.5,
    bulletSpeed: 24,
    reload: 0.17,
    reactorTime: 10,
    stun: 4,
    padRefuel: 15, // fuel per second while landed on a pad
    skipDeathAfter: 0.7, // seconds of the death pause before thrust / fire skips the rest
    checkpointReach: 5, // how close a switchback must be passed to count
    mineSight: 12,
    mineSpeed: 2.4,
    spawnGuard: 1.5, // seconds after a respawn when shots, mines and gates can't hurt the ship
    windup: 0.6, // seconds a turret's eye glows between spotting the ship and firing
};
const STEP = 1 / 120;

// Ship hull in local space (nose up): nose, nose-side midpoints, then bottom corners and middle.
const HULL: [number, number][] = [
    [0, 0.95],
    [-0.35, 0.15],
    [0.35, 0.15],
    [-0.7, -0.6],
    [0.7, -0.6],
    [0, -0.4],
];

export function hull(x: number, y: number, a: number): [number, number][] {
    const c = Math.cos(a),
        s = Math.sin(a);
    return HULL.map(([hx, hy]) => [x + hx * c - hy * s, y + hx * s + hy * c]);
}

/** Rigid rod between two bodies: positional and velocity correction weighted by inverse mass. */
export function rod(a: Body, ma: number, b: Body, mb: number, len: number) {
    const dx = b.x - a.x,
        dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 1e-6;
    const nx = dx / d,
        ny = dy / d;
    const wa = 1 / ma,
        wb = 1 / mb;
    const corr = (d - len) / (wa + wb);
    a.x += nx * corr * wa;
    a.y += ny * corr * wa;
    b.x -= nx * corr * wb;
    b.y -= ny * corr * wb;
    const j = ((b.vx - a.vx) * nx + (b.vy - a.vy) * ny) / (wa + wb);
    a.vx += nx * j * wa;
    a.vy += ny * j * wa;
    b.vx -= nx * j * wb;
    b.vy -= ny * j * wb;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

export class Game {
    level!: Level;
    levelNo = 1;
    score = 0;
    lives = 3;
    fuel = CFG.fuelMax;
    phase: Phase = "play";
    phaseTimer = 0;
    ship = { x: 0, y: 0, vx: 0, vy: 0, a: 0 };
    pod = { x: 0, y: 0, vx: 0, vy: 0, attached: false, len: CFG.rodLen };
    bullets: Bullet[] = [];
    thrusting = false;
    shielding = false;
    beam: Pt | null = null;
    reactorHp = 0;
    critical = -1; // seconds left, < 0 when the reactor is stable
    stun = 0;
    message = "";
    messageTime = 0;
    onEvent: (e: GameEvent, x: number, y: number) => void = () => {};
    assist: Assist = NO_ASSIST;
    /** Seconds since this planet loaded (drives gates, ghosts, the time medal). */
    time = 0;
    /** Index into level.checkpoints of the last one passed (-1 = none: respawn at the start). */
    checkpoint = -1;
    /** Landed on a pad this step (for the pad glow). */
    onPad = false;
    /** Respawn protection left (s): enemy shots, mines and gates can't hurt the ship. */
    guard = 0;
    /** Rock below the ship's rear, in gravity's direction: distance (0..4), or -1 if further. */
    ground = -1;
    /** Would touching down now land (slow enough and upright enough)? For the landing readout. */
    landOk = false;
    result: Result | null = null;
    stats: RunStats = { planets: 0, pods: 0, reactors: 0, turrets: 0, mines: 0, deaths: 0, time: 0 };
    /** Layout seed override (daily planet); undefined = the planet's own seed. */
    seed: number | undefined;
    private deaths = 0;
    private reload = 0;
    private acc = 0;
    private nextExtra = 10000;
    private resetLevel = false;
    private lastAlarm = 0;
    private nagTime = 0;

    constructor(levelNo = 1, seed?: number) {
        this.seed = seed;
        this.load(levelNo);
    }

    load(n: number) {
        this.levelNo = n;
        this.level = generateLevel(n, { seed: this.seed });
        this.time = 0;
        this.checkpoint = -1;
        this.deaths = 0;
        this.result = null;
        this.reactorHp = this.level.reactorHp;
        this.critical = -1;
        this.stun = 0;
        this.pod = { ...this.level.pod, vx: 0, vy: 0, attached: false, len: CFG.rodLen };
        this.respawn();
        // The arrival title is main.ts's intro card (menu.ts showIntro).
    }

    /** After a completed planet: load the next one (main.ts calls this from the summary card). */
    next() {
        if (this.phase === "complete") this.load(this.levelNo + 1);
    }

    respawn() {
        const cp = this.level.checkpoints[this.checkpoint];
        const s = cp ?? this.level.start;
        this.ship = { x: s.x, y: s.y, vx: 0, vy: 0, a: 0 };
        if (this.pod.attached) this.pod = { ...this.level.pod, vx: 0, vy: 0, attached: false, len: CFG.rodLen };
        this.fuel = Math.max(this.fuel, 40);
        this.bullets = [];
        this.phase = "play";
        this.guard = CFG.spawnGuard;
    }

    say(msg: string, t = 2.5) {
        this.message = msg;
        this.messageTime = t;
    }

    update(dt: number, input: Input) {
        this.acc = Math.min(this.acc + dt, 0.25);
        while (this.acc >= STEP) {
            this.acc -= STEP;
            this.step(STEP, input);
        }
    }

    private emit(e: GameEvent, p: Pt) {
        this.onEvent(e, p.x, p.y);
    }

    private addScore(v: number) {
        this.score += v;
        if (this.score >= this.nextExtra) {
            this.nextExtra += 10000;
            this.lives++;
            this.say("Extra ship!");
            this.emit("extra", this.ship);
        }
    }

    private die() {
        if (this.phase !== "play") return;
        this.emit("bigBoom", this.ship);
        if (this.pod.attached) this.emit("boom", this.pod);
        this.lives--;
        this.deaths++;
        this.stats.deaths++;
        this.phase = "dead";
        this.phaseTimer = 2.2;
        this.thrusting = this.shielding = false;
        this.beam = null;
        if (this.critical >= 0) this.resetLevel = true;
    }

    private step(h: number, inp: Input) {
        const lv = this.level,
            s = this.ship,
            pod = this.pod;
        this.messageTime -= h;
        this.moveBullets(h);

        if (this.phase === "dead") this.time += h;
        if (this.phase !== "play") {
            if (this.phase === "over" || this.phase === "complete") return;
            this.phaseTimer -= h;
            // Impatient pilots: after a moment, thrust or fire skips the rest of the death pause.
            const skip =
                this.phase === "dead" && (inp.thrust || inp.fire) && this.phaseTimer < 2.2 - CFG.skipDeathAfter;
            if (this.phaseTimer > 0 && !skip) return;
            if (this.lives <= 0) {
                this.phase = "over";
                this.emit("gameover", s);
                return;
            }
            if (this.resetLevel) {
                this.resetLevel = false;
                return this.load(this.levelNo);
            }
            return this.respawn();
        }

        this.time += h;
        this.stats.time += h;
        this.guard -= h;
        // "Down" is the way gravity pulls: -1 on reversed-gravity planets. Upright = nose away from it.
        const down = lv.gravity >= 0 ? 1 : -1;
        const upright = down > 0 ? 0 : Math.PI;

        // Flight.
        if (inp.left) s.a += CFG.turn * h;
        if (inp.right) s.a -= CFG.turn * h;
        if (this.assist.autoLevel && !inp.left && !inp.right && Math.hypot(s.vx, s.vy) < 6) {
            // Ease upright when rock is close below, so touchdowns are forgiving.
            if (solidAt(lv, s.x, s.y - 3 * down) || solidAt(lv, s.x, s.y - 2 * down))
                s.a = upright + wrap(s.a - upright) * (1 - 3 * h);
        }
        this.thrusting = inp.thrust && this.fuel > 0;
        this.shielding = inp.shield && (this.fuel > 0 || this.assist.freeShield);
        const shieldCost = this.shielding && !this.assist.freeShield ? CFG.shieldBurn : 0;
        this.fuel = Math.max(0, this.fuel - ((this.thrusting ? CFG.thrustBurn : 0) + shieldCost) * h);
        const t = this.thrusting ? CFG.thrust : 0;
        s.vx += -Math.sin(s.a) * t * h;
        s.vy += (Math.cos(s.a) * t - lv.gravity) * h;
        s.vx *= 1 - CFG.drag * h;
        s.vy *= 1 - CFG.drag * h;
        s.x += s.vx * h;
        s.y += s.vy * h;
        if (pod.attached) {
            pod.vy -= lv.gravity * h;
            pod.x += pod.vx * h;
            pod.y += pod.vy * h;
            rod(s, 1, pod, CFG.podMass, pod.len);
        }

        // Landing readout: rock within 4 units below the rear, and whether a touchdown would land.
        this.ground = -1;
        for (let d = 0; d <= 4; d += 0.5)
            if (solidAt(lv, s.x, s.y - (0.6 + d) * down)) {
                this.ground = d;
                break;
            }
        this.landOk = Math.hypot(s.vx, s.vy) < 5 && Math.abs(wrap(s.a - upright)) < 0.45;

        // Tractor beam.
        this.beam = null;
        if (this.shielding) {
            if (!pod.attached && dist(s, pod) < CFG.grab) {
                // The rod takes the grab distance as its length, so latching on never yanks the
                // pod into the floor or the ship into the pod.
                pod.attached = true;
                pod.vx = pod.vy = 0;
                pod.len = Math.max(2, dist(s, pod));
                this.say("Pod locked on — get it out!");
                this.emit("attach", pod);
            }
            for (const f of lv.fuel) {
                if (f.amount <= 0 || f.y > s.y || dist(s, f) > 4.5) continue;
                const take = Math.min(f.amount, 40 * h, CFG.fuelMax - this.fuel);
                f.amount -= take;
                this.fuel += take;
                this.beam = f;
                if (f.amount <= 0) {
                    this.addScore(300);
                    this.emit("fuel", f);
                }
                break;
            }
        }

        // Firing.
        this.reload -= h;
        if (inp.fire && this.reload <= 0) {
            this.reload = CFG.reload;
            const [nx, ny] = hull(s.x, s.y, s.a)[0];
            const dx = -Math.sin(s.a),
                dy = Math.cos(s.a);
            this.bullets.push({
                x: nx,
                y: ny,
                vx: s.vx + dx * CFG.bulletSpeed,
                vy: s.vy + dy * CFG.bulletSpeed,
                life: 1.4,
                enemy: false,
            });
            this.emit("shoot", s);
        }

        // Checkpoints: passing a lower switchback makes it the respawn point.
        for (let k = this.checkpoint + 1; k < lv.checkpoints.length; k++)
            if (dist(s, lv.checkpoints[k]) < CFG.checkpointReach) {
                this.checkpoint = k;
                this.say("Checkpoint", 1.5);
                this.emit("checkpoint", lv.checkpoints[k]);
            }

        // Mines: home in on a ship they can see, drift home otherwise; never move into rock.
        for (const m of lv.mines) {
            if (!m.alive) continue;
            const d = dist(m, s);
            let tx = m.hx,
                ty = m.hy,
                sp = 1;
            if (d < CFG.mineSight && lineOfSight(lv, m, s)) {
                tx = s.x;
                ty = s.y;
                sp = CFG.mineSpeed * (1 + lv.diff.t);
            }
            const dd = Math.hypot(tx - m.x, ty - m.y);
            if (dd > 0.05) {
                const nx = m.x + ((tx - m.x) / dd) * sp * h,
                    ny = m.y + ((ty - m.y) / dd) * sp * h;
                if (!solidAt(lv, nx, ny)) {
                    m.x = nx;
                    m.y = ny;
                }
            }
            if (d < 1.1) {
                m.alive = false;
                this.emit("boom", m);
                if (!this.shielding && this.guard <= 0) return this.die();
                this.stats.mines++;
                this.addScore(200);
            }
        }

        // Turrets.
        this.stun -= h;
        if (this.stun <= 0) {
            for (const tu of lv.turrets) {
                if (!tu.alive || (tu.cooldown -= h) > 0) continue;
                const dx = s.x - tu.x,
                    dy = s.y - tu.y;
                const d = Math.hypot(dx, dy);
                const sees = d <= lv.diff.turretRange && !(tu.up ? dy < -0.5 : dy > 0.5) && lineOfSight(lv, tu, s);
                // Fair warning: a turret that spots the ship arms first (its eye glows for
                // CFG.windup), then fires if it can still see it.
                if (!tu.armed) {
                    if (sees) {
                        tu.armed = true;
                        tu.cooldown = CFG.windup;
                    } else tu.cooldown = lv.diff.turretInterval * (0.7 + Math.random() * 0.6);
                    continue;
                }
                tu.armed = false;
                tu.cooldown = lv.diff.turretInterval * (0.7 + Math.random() * 0.6);
                if (!sees) continue;
                const sp = lv.diff.bulletSpeed;
                // Leading turrets aim where the ship will be when the shot arrives.
                const lead = tu.lead ? d / sp : 0;
                const ang =
                    Math.atan2(dy + s.vy * lead, dx + s.vx * lead) + (Math.random() - 0.5) * 2 * lv.diff.aimSpread;
                this.bullets.push({
                    x: tu.x + Math.cos(ang) * 0.8,
                    y: tu.y + Math.sin(ang) * 0.8,
                    vx: Math.cos(ang) * sp,
                    vy: Math.sin(ang) * sp,
                    life: 3,
                    enemy: true,
                });
                this.emit("enemyShoot", tu);
            }
        }

        // Reactor countdown.
        if (this.critical >= 0) {
            this.critical -= h;
            if (Math.ceil(this.critical) !== this.lastAlarm) {
                this.lastAlarm = Math.ceil(this.critical);
                this.emit("alarm", lv.reactor);
            }
            if (this.critical <= 0) {
                this.critical = 0;
                this.emit("bigBoom", lv.reactor);
                this.say("The planet is gone.");
                this.die();
                return;
            }
        }

        // Collisions: ship and pod against rock and fixtures. A landing is a slow touchdown with
        // the nose away from gravity, moving toward the surface, and only the rear touching.
        const pts = hull(s.x, s.y, s.a);
        const hits = pts.map(([x, y]) => solidAt(lv, x, y));
        const wasOnPad = this.onPad;
        this.onPad = false;
        if (hits.some(Boolean)) {
            const gentle = Math.hypot(s.vx, s.vy) < 5 && Math.abs(wrap(s.a - upright)) < 0.45 && s.vy * down <= 0.5;
            if (!gentle || hits[0] || hits[1] || hits[2]) return this.die();
            for (let k = 0; k < 60 && hull(s.x, s.y, s.a).some(([x, y]) => solidAt(lv, x, y)); k++) s.y += 0.02 * down;
            if (s.vy * down < -1) this.emit("land", s);
            s.vy = 0;
            s.vx *= 0.9;
            s.a = upright + wrap(s.a - upright) * 0.92;
        }
        // Landing pads refuel a ship resting on them. "Resting" = slow and within a hull height of
        // the pad surface: a landed ship only touches rock every few steps (it's nudged clear,
        // then gravity pulls it back), so contact alone would refuel in stutters.
        if (down > 0 && Math.hypot(s.vx, s.vy) < 1.5)
            for (const p of lv.pads)
                if (Math.abs(s.x - p.x) < 2 && s.y - p.y > 0 && s.y - p.y < 1.2) {
                    this.onPad = true;
                    this.fuel = Math.min(CFG.fuelMax, this.fuel + CFG.padRefuel * h);
                    if (!wasOnPad) this.emit("pad", p);
                }
        // Laser gates: an active beam destroys whatever crosses it (shields don't help).
        for (const g of lv.gates) {
            if (!gateOn(g, this.time) || this.guard > 0) continue;
            const crosses = (x: number, y: number) => Math.abs(y - g.y) < 0.35 && x > g.x0 && x < g.x1;
            if (pts.some(([x, y]) => crosses(x, y)) || (pod.attached && crosses(pod.x, pod.y))) return this.die();
        }
        for (const tu of lv.turrets) if (tu.alive && dist(s, tu) < 1.3) return this.die();
        if (dist(s, lv.reactor) < 2.4) return this.die();
        if (pod.attached) {
            for (let k = 0; k < 8; k++) {
                const a = (k / 8) * Math.PI * 2;
                if (solidAt(lv, pod.x + Math.cos(a) * 0.55, pod.y + Math.sin(a) * 0.55)) return this.die();
            }
        }

        // Exit through the sky.
        if (s.y > lv.exitY) {
            if (pod.attached || this.critical >= 0) {
                const reactor = this.critical >= 0;
                const podBonus = pod.attached ? 4000 + 500 * lv.n : 0;
                const reactorBonus = reactor ? 3000 + 500 * lv.n : 0;
                const timeBonus = Math.max(0, Math.round((lv.par - this.time) * 50));
                const total = podBonus + reactorBonus + timeBonus;
                this.addScore(total);
                this.result = {
                    n: lv.n,
                    name: lv.name,
                    time: this.time,
                    par: lv.par,
                    pod: pod.attached,
                    reactor,
                    podBonus,
                    reactorBonus,
                    timeBonus,
                    total,
                    stars: (pod.attached ? 1 : 0) + (reactor ? 1 : 0) + (this.time <= lv.par ? 1 : 0),
                    deaths: this.deaths,
                };
                this.stats.planets++;
                if (pod.attached) this.stats.pods++;
                if (reactor) this.stats.reactors++;
                if (reactor) this.emit("bigBoom", lv.reactor);
                this.phase = "complete";
                this.critical = -1;
                this.emit("complete", s);
            } else if (s.y > lv.exitY + 2) {
                s.y = lv.exitY + 2;
                s.vy = Math.min(s.vy, 0);
                if ((this.nagTime -= h) <= 0) {
                    this.say("Recover the pod first");
                    this.nagTime = 2;
                }
            }
        }
    }

    private moveBullets(h: number) {
        const lv = this.level,
            s = this.ship;
        const keep = (b: Bullet): boolean => {
            b.x += b.vx * h;
            b.y += b.vy * h;
            if ((b.life -= h) <= 0) return false;
            if (solidAt(lv, b.x, b.y)) {
                this.emit("hit", b);
                return false;
            }
            if (b.enemy) {
                if (this.phase !== "play" || dist(b, s) > 1) return true;
                if (!this.shielding && this.guard <= 0) this.die();
                else this.emit("shieldHit", b);
                return false;
            }
            for (const tu of lv.turrets)
                if (tu.alive && dist(b, tu) < 0.9) {
                    tu.alive = false;
                    this.stats.turrets++;
                    this.addScore(750);
                    this.emit("boom", tu);
                    return false;
                }
            for (const m of lv.mines)
                if (m.alive && dist(b, m) < 0.8) {
                    m.alive = false;
                    this.stats.mines++;
                    this.addScore(200);
                    this.emit("boom", m);
                    return false;
                }
            for (const f of lv.fuel)
                if (f.amount > 0 && dist(b, f) < 0.8) {
                    f.amount = 0;
                    this.addScore(150);
                    this.emit("boom", f);
                    return false;
                }
            const r = lv.reactor;
            if (dist(b, { x: r.x, y: r.y + 1 }) < 1.8) {
                this.emit("hit", b);
                if (this.critical < 0) {
                    this.stun = CFG.stun;
                    this.addScore(50);
                    if (--this.reactorHp <= 0) {
                        this.critical = CFG.reactorTime;
                        this.lastAlarm = 0;
                        this.say("Reactor critical — get out!", 3);
                        this.emit("critical", r);
                    }
                }
                return false;
            }
            return true;
        };
        // In-place compaction (no new array 120 times a second).
        let live = 0;
        for (const b of this.bullets) if (keep(b)) this.bullets[live++] = b;
        this.bullets.length = live;
    }
}
