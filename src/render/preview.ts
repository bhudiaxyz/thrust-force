/**
 * Preview — animated turntables of the ship and planet fixtures, for How to play's carousels.
 *
 * Purpose
 *   Shows each object as it looks in play (the same models, render/models.ts), so players
 *   recognise turrets, mines, gates and friends in a cave.
 *
 * Operations
 *   - PREVIEWS: the ids a canvas can show (ship, pod, fuel, pad, beacon, turret, mine, gate,
 *     reactor).
 *   - animatePreviews(root): animates every canvas[data-preview] under root with ONE small WebGL
 *     renderer. Each frame it reads the canvas's current data-preview (a carousel just changes
 *     the attribute), poses that model (flame flicker, barrel sweep, eye pulse, gate cycle…),
 *     turns it slowly, renders and copies the image into the canvas. Models are built on first
 *     view, scaled to fit, and cached. Returns stop(), which ends the loop and frees the renderer,
 *     models and GPU context.
 *
 * Usage
 *   main.ts: const stop = animatePreviews(sheetBody); … stop() when the page or sheet closes.
 *
 * Highlights
 *   - Exists only while How to play is open: no cost during play.
 *   - No spare WebGL context (or none at all): the canvas stays blank and the text still
 *     describes the object.
 *   - prefers-reduced-motion: renders a still pose and doesn't turn.
 *   - Draws at PREVIEW_FPS (30), not the display rate.
 *
 * See also: render/models.ts, ui/menu.ts (howtoPage, wireCarousels), main.ts (howto).
 */
import * as THREE from "three";
import { COLORS } from "../core/palette";
import {
    beaconModel,
    fuelModel,
    gateModel,
    mineModel,
    padModel,
    podModel,
    reactorModel,
    shipModel,
    turretModel,
} from "./models";

const SIZE = 192;
/** Turntable frame rate: the models turn slowly, so 30 fps looks the same and costs half. */
const PREVIEW_FPS = 30;
/** Every model is scaled so its largest dimension is this many units (the view is ~2.8 tall). */
const FIT = 2;

export const PREVIEWS = ["ship", "pod", "fuel", "pad", "beacon", "turret", "mine", "gate", "reactor"] as const;
export type PreviewId = (typeof PREVIEWS)[number];

interface Shown {
    group: THREE.Group;
    pose: (t: number) => void;
}

function build(id: PreviewId): Shown {
    const C = COLORS.fixture;
    const still = () => {};
    switch (id) {
        case "ship": {
            const s = shipModel();
            return {
                group: s.group,
                pose: (t) => {
                    // Thrust for 1.6 s, then shield for 1.6 s, as in play.
                    const thrusting = t % 3.2 < 1.6;
                    s.flame.visible = thrusting;
                    s.flame.scale.set(1, 0.8 + Math.random() * 0.6, 1);
                    s.flame.position.y = -0.4 - s.flame.scale.y * 0.5;
                    s.shield.visible = !thrusting;
                    s.shield.rotation.z = t * 3;
                },
            };
        }
        case "pod": {
            const { group, crackle } = podModel();
            let last = 0;
            return {
                group,
                pose: (t) => {
                    crackle(t - last);
                    last = t;
                },
            };
        }
        case "fuel":
            return { group: fuelModel(), pose: still };
        case "pad": {
            const m = padModel();
            return {
                group: wrap(m),
                pose: (t) => {
                    const k = 0.6 + 0.4 * Math.sin(t * 4);
                    (m.material as THREE.MeshBasicMaterial).color.setRGB(C.pad[0] * k, C.pad[1] * k, C.pad[2] * k);
                },
            };
        }
        case "beacon": {
            const b = beaconModel();
            return {
                group: b.group,
                pose: (t) => {
                    b.shell.rotation.y = t * 2;
                    // Unpassed, then lit (passed), as in play.
                    b.tint(t % 4 < 2 ? C.checkpoint : C.checkpointOn);
                },
            };
        }
        case "turret": {
            const { group, barrel } = turretModel();
            return { group, pose: (t) => (barrel.rotation.z = Math.sin(t * 1.3) * 1.1) };
        }
        case "mine": {
            const g = mineModel();
            const eye = g.getObjectByName("eye") as THREE.Mesh;
            const halo = g.getObjectByName("halo") as THREE.Sprite;
            return {
                group: g,
                pose: (t) => {
                    const k = 0.4 + 0.6 * Math.abs(Math.sin(t * 5));
                    const e = C.mineEye;
                    (eye.material as THREE.MeshBasicMaterial).color.setRGB(e[0] * k, e[1] * k, e[2] * k);
                    halo.material.opacity = 0.2 + 0.4 * k;
                },
            };
        }
        case "gate": {
            const { group, beam, mat } = gateModel(5);
            return {
                group,
                pose: (t) => {
                    // On for 55% of a 3 s cycle, flickering for the 0.4 s before it switches on.
                    const c = t % 3;
                    beam.visible = c < 1.65 || (c > 2.6 && Math.sin(t * 60) > 0);
                    mat.opacity = c < 1.65 ? 1 : 0.4;
                },
            };
        }
        case "reactor": {
            const { group, core } = reactorModel();
            const b = C.reactorCoreBase,
                w = C.reactorCoreSwing;
            return {
                group,
                pose: (t) => {
                    const p = 0.5 + 0.5 * Math.sin(t * 3);
                    (core.material as THREE.MeshBasicMaterial).color.setRGB(
                        b[0] + w[0] * p,
                        b[1] + w[1] * p,
                        b[2] + w[2] * p
                    );
                },
            };
        }
    }
}

const wrap = (o: THREE.Object3D) => new THREE.Group().add(o);

export function animatePreviews(root: HTMLElement): () => void {
    const canvases = [...root.querySelectorAll<HTMLCanvasElement>("canvas[data-preview]")];
    if (!canvases.length) return () => {};
    let renderer: THREE.WebGLRenderer;
    try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    } catch {
        return () => {};
    }
    renderer.setPixelRatio(1);
    renderer.setSize(SIZE, SIZE, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(COLORS.light.hemiSky, COLORS.light.hemiGround, 2.2));
    const key = new THREE.DirectionalLight(COLORS.light.sun, 2.4);
    key.position.set(3, 5, 4);
    scene.add(key);
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
    camera.position.set(0, 0.9, 5.4);
    camera.lookAt(0, 0, 0);

    const models = new Map<string, Shown & { holder: THREE.Group }>();
    const modelFor = (id: string) => {
        let m = models.get(id);
        if (!m) {
            const shown = build((PREVIEWS as readonly string[]).includes(id) ? (id as PreviewId) : "ship");
            // Centre and scale to FIT inside a holder that the turntable spins.
            const box = new THREE.Box3().setFromObject(shown.group);
            const size = box.getSize(new THREE.Vector3());
            const k = FIT / Math.max(size.x, size.y, size.z, 0.01);
            shown.group.position.copy(box.getCenter(new THREE.Vector3()).multiplyScalar(-k));
            shown.group.scale.setScalar(k);
            const holder = new THREE.Group().add(shown.group);
            holder.visible = false;
            scene.add(holder);
            m = { ...shown, holder };
            models.set(id, m);
        }
        return m;
    };

    // Reduced motion: still render (so a changed slide shows), but hold the pose and the turn.
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0,
        last = performance.now(),
        t = 0.8;
    const frame = (now: number) => {
        raf = requestAnimationFrame(frame);
        // A slow turntable needs no more than PREVIEW_FPS (battery on phones and tablets).
        if (now - last < 1000 / PREVIEW_FPS - 1) return;
        const dt = still ? 0 : Math.max(0, Math.min(0.1, (now - last) / 1000));
        last = now;
        t += dt;
        for (const cv of canvases) {
            if (!cv.offsetParent) continue; // hidden: don't spend a render on it
            const m = modelFor(cv.dataset.preview ?? "ship");
            m.holder.visible = true;
            m.holder.rotation.y = -0.5 + Math.sin(t * 0.6) * 0.7;
            m.pose(t);
            renderer.render(scene, camera);
            const ctx = cv.getContext("2d")!;
            ctx.clearRect(0, 0, cv.width, cv.height);
            ctx.drawImage(renderer.domElement, 0, 0, cv.width, cv.height);
            m.holder.visible = false;
        }
    };
    raf = requestAnimationFrame(frame);

    return () => {
        cancelAnimationFrame(raf);
        scene.traverse((o) => {
            const mesh = o as THREE.Mesh;
            mesh.geometry?.dispose();
            const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
            if (mat) for (const mm of Array.isArray(mat) ? mat : [mat]) mm.dispose();
        });
        renderer.dispose();
        renderer.forceContextLoss();
    };
}
