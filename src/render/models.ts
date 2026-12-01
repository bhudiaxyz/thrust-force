/**
 * Models — the three.js meshes for the ship, pod and every planet fixture.
 *
 * Purpose
 *   One place that builds each model, so the game view and How to play's turntable previews
 *   always show the same thing.
 *
 * Operations
 *   - hullGeometry(): the ship's extruded arrowhead (nose +y), shared by the ship and its ghost.
 *   - shipModel(): hull, neon outline, canopy, flame cone and shield ring; returns the parts
 *     View animates (flame, shield) with the group.
 *   - podModel(): orb, ring and crackling lightning; returns crackle(dt), which View and the
 *     preview call each frame.
 *   - turretModel() (dome, eye, barrel; returns the barrel), mineModel() (eye named
 *     "eye"), gateModel(width) (emitters at both ends, returns the beam and its material),
 *     fuelModel(), reactorModel() (returns the core, and lightning arcs + crackle(dt) that View
 *     shows while it's critical), padModel() (a mesh resting on the
 *     origin), beaconModel().
 *
 * Usage
 *   render/view.ts builds the scene from these; render/preview.ts shows them in How to play.
 *
 * Highlights
 *   - Every call makes fresh geometry and materials, so a caller can dispose of what it built
 *     (the preview frees everything on close) without touching the game's models.
 *   - Neon parts use toneMapped: false with HDR colours from palette.ts, so they bloom in play.
 *
 * See also: render/view.ts, render/preview.ts, core/palette.ts; CONTRIBUTING.md "7. Rendering".
 */
import * as THREE from "three";
import { COLORS, type RGB } from "../core/palette";

const C = COLORS;

export const neonMat = ([r, g, b]: RGB) =>
    new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), toneMapped: false });
const metal = (color: number, metalness = 0.7, roughness = 0.35) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness });

export function hullGeometry() {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0.95);
    shape.lineTo(0.72, -0.62);
    shape.lineTo(0, -0.32);
    shape.lineTo(-0.72, -0.62);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: 0.5,
        bevelEnabled: true,
        bevelSize: 0.05,
        bevelThickness: 0.08,
        bevelSegments: 1,
    });
    geo.translate(0, 0, -0.25);
    return geo;
}

export function shipModel() {
    const hullGeo = hullGeometry();
    const hull = new THREE.Mesh(hullGeo, metal(C.ship.hull));
    hull.castShadow = true;
    const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(hullGeo, 30),
        new THREE.LineBasicMaterial({ color: new THREE.Color(...C.ship.outline), toneMapped: false })
    );
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), neonMat(C.ship.canopy));
    canopy.position.set(0, 0.2, 0.32);
    const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.28, 1, 10),
        new THREE.MeshBasicMaterial({
            color: new THREE.Color(...C.ship.flame),
            toneMapped: false,
            transparent: true,
            opacity: 0.9,
            blending: THREE.AdditiveBlending,
        })
    );
    flame.rotation.z = Math.PI;
    const shield = new THREE.Mesh(
        new THREE.RingGeometry(1.2, 1.32, 48),
        new THREE.MeshBasicMaterial({
            color: new THREE.Color(...C.ship.shield),
            toneMapped: false,
            transparent: true,
            opacity: 0.8,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
        })
    );
    const group = new THREE.Group();
    group.add(hull, edges, canopy, flame, shield);
    return { group, hullGeo, edges, flame, shield };
}

/** Lightning: points per bolt, and the shortest / longest flash (s). */
const ARC_PTS = 8,
    ARC_MIN = 0.06,
    ARC_MAX = 0.14;

/** Soft round glow (alpha mask) shared by every glow sprite; built once, never disposed. */
let glowTex: THREE.Texture | null = null;
function glowTexture() {
    if (glowTex) return glowTex;
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d")!;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.35, "rgba(255,255,255,0.45)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    glowTex = new THREE.CanvasTexture(c);
    return glowTex;
}

/** A camera-facing additive glow `size` units across in an HDR colour (blooms in play). */
export function glowSprite(rgb: RGB, size: number, opacity = 1) {
    const s = new THREE.Sprite(
        new THREE.SpriteMaterial({
            map: glowTexture(),
            color: new THREE.Color(...rgb),
            transparent: true,
            opacity,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
        })
    );
    s.scale.set(size, size, 1);
    return s;
}

/**
 * Crackling lightning: `arcs` jagged bolts of ARC_PTS points, redrawn every 60-140 ms (each bolt
 * lit 80% of the time) with a per-frame flicker. point(k, f, out) places bolt k at f (0..1 along
 * it); it is called with f = 0 first, so it can pick that bolt's endpoints then. Bolts are
 * brightest mid-way and fade where they meet their ends. crackle(dt) animates; no allocation.
 */
function lightning(arcs: number, rgb: RGB, point: (k: number, f: number, out: THREE.Vector3) => void) {
    const pos = new Float32Array(arcs * (ARC_PTS - 1) * 2 * 3);
    const col = new Float32Array(pos.length);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const mat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
    });
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    const p = new THREE.Vector3(),
        q = new THREE.Vector3();
    let wait = 0;
    const crackle = (dt: number) => {
        mat.opacity = 0.55 + Math.random() * 0.45;
        if ((wait -= dt) > 0) return;
        wait = ARC_MIN + Math.random() * (ARC_MAX - ARC_MIN);
        let v = 0;
        for (let k = 0; k < arcs; k++) {
            const bright = Math.random() < 0.8 ? 0.7 + Math.random() * 0.8 : 0;
            for (let j = 0; j < ARC_PTS; j++) {
                const f = j / (ARC_PTS - 1);
                point(k, f, q);
                if (j) {
                    p.toArray(pos, v * 3);
                    q.toArray(pos, v * 3 + 3);
                    const w = bright * (0.4 + Math.sin(Math.PI * f));
                    for (let e = 0; e < 6; e++) col[v * 3 + e] = rgb[e % 3] * w;
                    v += 2;
                }
                p.copy(q);
            }
        }
        geo.attributes.position.needsUpdate = true;
        geo.attributes.color.needsUpdate = true;
    };
    crackle(0);
    return { lines, crackle };
}

/** Run `step(dt)` whenever `obj` renders (self-animating effects need no wiring in callers). */
function animateOnRender(obj: THREE.Object3D, step: (dt: number, t: number) => void) {
    let last = -1;
    obj.onBeforeRender = () => {
        const t = performance.now() / 1000;
        if (last >= 0 && t !== last) step(Math.min(0.1, t - last), t);
        last = t;
    };
}

/**
 * Pod: glossy orb in a neon ring, with crackling lightning around it: each bolt jumps between
 * two points on the orb's surface, bowing out and jittering, so it wraps the pod in 3D.
 * crackle(dt) animates it each frame.
 */
export function podModel() {
    const R = 0.6;
    const orb = new THREE.Mesh(new THREE.SphereGeometry(R, 24, 16), metal(C.pod.body, 0.8, 0.25));
    orb.castShadow = true;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.06, 8, 32), neonMat(C.pod.ring));
    const a = new THREE.Vector3(),
        b = new THREE.Vector3();
    const { lines, crackle } = lightning(4, C.pod.arc, (_k, f, out) => {
        if (f === 0) {
            // A random surface point, and one part-way from it toward another random direction.
            a.randomDirection();
            b.randomDirection()
                .sub(a)
                .multiplyScalar(0.6 + Math.random() * 0.9)
                .add(a)
                .normalize();
        }
        const inner = f > 0 && f < 1;
        const r = R + 0.04 + 0.22 * Math.sin(Math.PI * f) + (inner ? Math.random() * 0.1 : 0);
        out.copy(a).lerp(b, f).normalize().multiplyScalar(r);
    });
    const group = new THREE.Group();
    group.add(orb, ring, lines);
    return { group, crackle };
}

/** Floor turret, origin at the mount point; rotate by π for a ceiling mount. A red danger glow. */
export function turretModel() {
    const mat = metal(C.fixture.turret, 0.5, 0.4);
    mat.emissive.setRGB(...C.fixture.turretRim); // a faint red heat, so it reads as hostile
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.6, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat);
    dome.position.y = -0.45;
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), neonMat(C.fixture.turretEye));
    eye.position.set(0, -0.15, 0.45);
    const barrelGeo = new THREE.CylinderGeometry(0.1, 0.12, 0.9, 8);
    barrelGeo.translate(0, 0.45, 0);
    const barrel = new THREE.Mesh(barrelGeo, mat);
    barrel.position.y = -0.1;
    dome.castShadow = barrel.castShadow = true;
    const glow = glowSprite(C.fixture.danger, 2.4, 0.55);
    glow.position.set(0, -0.25, -0.5);
    const group = new THREE.Group();
    group.add(glow, dome, eye, barrel);
    return { group, barrel, eye, glow };
}

/** Mine: spiked dark sphere, a pulsing eye ("eye") and a red danger glow ("halo"). */
export function mineModel() {
    const mat = new THREE.MeshStandardMaterial({
        color: C.fixture.mineBody,
        metalness: 0.6,
        roughness: 0.4,
        flatShading: true,
    });
    mat.emissive.setRGB(...C.fixture.turretRim);
    const spikes = new THREE.Mesh(new THREE.OctahedronGeometry(0.62, 0), mat);
    spikes.scale.set(0.8, 0.8, 0.8);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), neonMat(C.fixture.mineEye));
    eye.position.z = 0.45;
    eye.name = "eye";
    const halo = glowSprite(C.fixture.danger, 2.2, 0.5);
    halo.position.z = -0.4;
    halo.name = "halo";
    const group = new THREE.Group();
    group.add(halo, new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 0), mat), spikes, eye);
    return group;
}

/**
 * Laser gate `width` units wide, centred on the origin: an emitter at each end and the beam,
 * which carries a soft laser glow and crackling bolts along its length (children, so they show
 * and hide with it). The bolts animate themselves as they render.
 */
export function gateModel(width: number) {
    const emitGeo = new THREE.BoxGeometry(0.5, 0.6, 1.2);
    const emitMat = metal(C.fixture.gateEmitter);
    const mat = neonMat(C.fixture.gate);
    mat.transparent = true;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(width, 0.12, 0.12), mat);
    const [r, g, b] = C.fixture.gate;
    const glow = new THREE.Mesh(
        new THREE.BoxGeometry(width - 0.5, 0.55, 0.55),
        new THREE.MeshBasicMaterial({
            color: new THREE.Color(r * 0.3, g * 0.3, b * 0.3),
            transparent: true,
            opacity: 0.45,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
        })
    );
    // Bolts span the beam (or a stretch of it), jittering around it in y and z.
    let x0 = 0,
        x1 = 0;
    const span = width - 0.6;
    const { lines, crackle } = lightning(3, C.fixture.gateArc, (_k, f, out) => {
        if (f === 0) {
            const len = span * (0.35 + Math.random() * 0.65);
            x0 = -span / 2 + Math.random() * (span - len);
            x1 = x0 + len;
        }
        const j = f > 0 && f < 1 ? 1 : 0;
        out.set(x0 + (x1 - x0) * f, (Math.random() - 0.5) * 0.4 * j, (Math.random() - 0.5) * 0.5 * j);
    });
    animateOnRender(lines, (dt) => crackle(dt));
    beam.add(glow, lines);
    const group = new THREE.Group();
    group.add(beam);
    for (const x of [-width / 2 + 0.25, width / 2 - 0.25]) {
        const e = new THREE.Mesh(emitGeo, emitMat);
        e.position.x = x;
        group.add(e);
    }
    return { group, beam, mat };
}

/** Fuel cell: metal canister with a neon band, a faint green inner glow and a green halo. */
export function fuelModel() {
    const body = metal(C.fixture.fuelBody, 0.6, 0.4);
    body.emissive.setRGB(...C.fixture.fuelRim);
    const halo = glowSprite(C.fixture.fuelBand, 2.8, 0.6);
    halo.position.z = -0.6;
    const group = new THREE.Group();
    group.add(
        halo,
        new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), body),
        new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.18, 1.05), neonMat(C.fixture.fuelBand))
    );
    return group;
}

/** Reactor, origin on the floor at its centre: base, dome, glowing core, chimney. */
export function reactorModel() {
    const mat = metal(C.fixture.reactorBody);
    const base = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.8, 2.4), mat);
    base.position.y = 0.4;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1.3, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat);
    dome.position.y = 0.8;
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.55, 16, 12), neonMat(C.fixture.reactorCoreSwing));
    core.position.set(0, 1.2, 1.05);
    const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 2.6, 12), mat);
    chimney.position.set(1.2, 1.9, -0.4);
    base.castShadow = dome.castShadow = chimney.castShadow = true;
    const group = new THREE.Group();
    // Critical: lightning leaps from the core across the dome (hidden until View shows it).
    const a = new THREE.Vector3();
    const { lines: arcs, crackle } = lightning(5, C.fixture.reactorArc, (_k, f, out) => {
        if (f === 0) {
            // A random point on the upper dome, facing the camera.
            a.randomDirection();
            a.y = Math.abs(a.y);
            a.z = Math.abs(a.z);
            a.normalize().multiplyScalar(1.35).add(dome.position);
        }
        const j = f > 0 && f < 1 ? 0.25 : 0;
        out.lerpVectors(core.position, a, f).addScalar((Math.random() - 0.5) * j);
    });
    arcs.visible = false;
    group.add(base, dome, core, chimney, arcs);
    return { group, core, arcs, crackle };
}

/**
 * Landing pad: a glowing slab resting on the origin (the floor point), with "land here" guides:
 * blinking lights at its four corners and three holographic chevrons above it that drift down
 * onto the pad and fade, on a loop. The guides animate themselves as they render.
 */
export function padModel() {
    const geo = new THREE.BoxGeometry(3, 0.14, 2.6);
    geo.translate(0, 0.07, 0);
    const slab = new THREE.Mesh(geo, neonMat(C.fixture.pad));
    const add = (rgb: RGB) =>
        new THREE.MeshBasicMaterial({
            color: new THREE.Color(...rgb),
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
            side: THREE.DoubleSide,
        });
    // A chevron: a flat V pointing down, 1.2 wide.
    const v = new THREE.Shape();
    v.moveTo(-0.6, 0.3);
    v.lineTo(0, -0.05);
    v.lineTo(0.6, 0.3);
    v.lineTo(0.6, 0.12);
    v.lineTo(0, -0.23);
    v.lineTo(-0.6, 0.12);
    v.closePath();
    const vGeo = new THREE.ShapeGeometry(v);
    for (let k = 0; k < 3; k++) {
        const m = add(C.fixture.padGuide);
        const ch = new THREE.Mesh(vGeo, m);
        animateOnRender(ch, (_dt, t) => {
            const ph = (t * 0.6 + k / 3) % 1; // 0 high above → 1 at the pad
            ch.position.set(0, 2.4 - 2 * ph, 0.4);
            m.opacity = Math.sin(Math.PI * ph) * 0.8;
        });
        slab.add(ch);
    }
    const lightGeo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
    for (const [x, z] of [
        [-1.4, -1.2],
        [1.4, -1.2],
        [-1.4, 1.2],
        [1.4, 1.2],
    ]) {
        const m = add(C.fixture.padGuide);
        const light = new THREE.Mesh(lightGeo, m);
        light.position.set(x, 0.22, z);
        animateOnRender(light, (_dt, t) => (m.opacity = 0.35 + 0.65 * (Math.sin(t * 5 + x) > 0 ? 1 : 0.2)));
        slab.add(light);
    }
    return slab;
}

/**
 * Checkpoint beacon: a lit, faceted crystal (catches the light rather than reading flat) around
 * a glowing core, with a soft halo. tint(rgb) sets its colour (passed or not).
 */
export function beaconModel() {
    const shellMat = new THREE.MeshStandardMaterial({
        color: 0xb8c8d8,
        metalness: 0.35,
        roughness: 0.12,
        flatShading: true,
        transparent: true,
        opacity: 0.85,
    });
    const shell = new THREE.Mesh(new THREE.OctahedronGeometry(0.38, 0), shellMat);
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), neonMat(C.fixture.checkpoint));
    const halo = glowSprite(C.fixture.checkpoint, 1.5, 0.4);
    const group = new THREE.Group();
    group.add(halo, shell, core);
    const tint = ([r, g, b]: RGB) => {
        (core.material as THREE.MeshBasicMaterial).color.setRGB(r, g, b);
        shellMat.emissive.setRGB(r * 0.3, g * 0.3, b * 0.3);
        halo.material.color.setRGB(r, g, b);
    };
    tint(C.fixture.checkpoint);
    return { group, shell, tint };
}
