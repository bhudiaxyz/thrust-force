/**
 * View — three.js presentation of a Game: scene, meshes, particles, chase camera, post-FX.
 *
 * Purpose
 *   Draws the game side-on in 2.5D. Rock cells are instanced voxel boxes (depth 3) textured
 *   with pixel-art block types and outlined with HDR neon strips on every air-facing edge; a
 *   dark back wall fills the tunnels, stars sit behind the sky, a light rides with the ship, and
 *   bloom, shadows, MSAA, bump relief and cave dust finish the look on tiers that can afford
 *   them. Each planet takes its palette from palette.ts.
 *
 * Operations
 *   - constructor(parent, tierSettings): renderer (no canvas MSAA: anti-aliasing happens on the
 *     multisampled composer target instead), ACES tone mapping, optional soft PCF shadows,
 *     lights, the persistent ship / pod / rod / beam / bullet objects, the Effects (fx.ts),
 *     shared rock + edge materials, and the composer (RenderPass → UnrealBloomPass → OutputPass).
 *   - build(level) (private): when game.level changes identity, disposes the old level, builds
 *     the cheap parts at once (back wall, stars, pedestal, turrets, fuel cells, reactor) and
 *     queues the rock as horizontal CHUNK-row slices.
 *     Stars are three STAR_LAYERS at very different depths (z -6..-16, -40..-80, -160..-320),
 *     so they slide at ~75%, ~35% and ~12% of the playfield's speed: a strong parallax.
 *   - pump(budgetMs, focusY): builds queued rock chunks nearest the ship first until the time
 *     budget is spent (always at least one). sync() calls it with the tier's buildMs, so a new
 *     planet streams in over a few frames instead of freezing one; boot calls it with Infinity.
 *   - warmup(): compiles every shader, including objects that start hidden (flame, shield,
 *     rings, rod, beam, debris), one of every fixture model (mines and gates first appear on
 *     later planets) and the shimmer pass, so nothing hitches mid-game.
 *   - Per planet it also builds landing pads (glow while refuelling), checkpoint beacons (light
 *     up once passed), mines (spiked, eye and red halo pulse faster when hunting) and laser gates
 *     (emitters + beam, flickering just before switching on); setGhost(pose) shows the best-run
 *     ghost. Every model comes from render/models.ts (shared with How to play's previews); the
 *     pod's lightning is advanced each frame (podCrackle), the gate bolts and pad guides animate
 *     themselves.
 *   - sync(game, dt): pumps chunks, poses everything from game state, moves the chase camera
 *     and the shadow-casting sun, updates the effects (fx.ts), then renders. Also: the tractor
 *     beam's cone and motes, the straining tow rod with its pulse (updateRod), turret eyes
 *     flaring through the wind-up, the shield ring blinking during respawn protection, the pull-
 *     back near an unlatched pod (POD_ZOOM), a critical reactor's lightning and its red-bleeding
 *     neon edges, and the heat-shimmer pass (high tier) around the engine.
 *   - scorch(x, y) → Effects.scorch; project(x, y, out): world → screen for the HUD markers.
 *   - burst() / explode(): delegate to Effects (sparks; layered voxel explosions).
 *   - degrade(): one step down in cost (DPR → shadows → bloom); returns false when nothing is
 *     left. Called by main.ts's frame-time governor.
 *   - resize(): sizes the canvas and targets; the pixel ratio is the tier's dprCap, lowered to
 *     keep within maxPixels (big tablets, 4K laptops) and by degrade(). Window resize events
 *     only mark it due; the next sync() applies it once.
 *   - prime(game): builds the planet without rendering (boot: stream rock, then warm up).
 *   - Shadows re-render every ts.shadowEvery frames (2 on mobile-high). The composer renders to
 *     HalfFloat where the GPU supports it, else 8-bit.
 *   - The back wall is desaturated (HSL −0.35) so strongly tinted themes (Sulphur) don't haze.
 *   - Depth: rock and the back wall darken with depth (depthFade, to ~55% at the floor); a faint
 *     horizon glow band in the planet's neon sits behind the surface line.
 *   - landed(strength): a short camera dip after a clean landing. setRockTime drives the breathing
 *     ore / crystal glow each frame.
 *
 * Usage
 *   main.ts creates one View with TIER_SETTINGS[tier]; at boot: sync(attract, 0), pump(Infinity),
 *   await warmup(); then sync(game ?? attract, dt) every active frame, explode()/burst() from
 *   game events, degrade() when the governor asks.
 *
 * Highlights
 *   - Read-only with respect to Game; never writes game state.
 *   - What glows is decided by one rule: neon materials are toneMapped:false with HDR colours
 *     (>1), so they cross the bloom threshold (0.82) while lit surfaces mostly don't.
 *   - Rock chunks are separate InstancedMeshes, so three.js frustum-culls the ones off screen
 *     (and outside the shadow camera): typically 2-3 of 8-12 are drawn.
 *   - The per-frame path allocates nothing (scratch objects, element-wise buffer writes, cached
 *     turret barrels).
 *   - The camera sits 4 units below its look-at point so floors show their tops and tunnels
 *     read as 3D; portrait screens pull the camera back (z = 30 / aspect).
 *   - The chase target is clamped so the view stays inside the built rock (MARGIN beyond the
 *     sides and bottom) for the current aspect, so full screen vs browser bars and portrait vs
 *     landscape never show the void past the planet.
 *
 * See also: core/game.ts (state it draws), fx/effects.ts, render/rock.ts, core/palette.ts, render/tier.ts, main.ts; CONTRIBUTING.md
 * "7. Rendering".
 */
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { CFG, type Game } from "../core/game";
import { gateIn, gateOn, GATE_WARN, isAir, isRock, solidAt, type Level } from "../world/level";
import { dotTexture, Effects, pointsLayer } from "../fx/effects";
import type { TierSettings } from "./tier";
import { BLOCK, blockAt, rockMaterial, setRockTime, TINTLESS, wallMaterial } from "./rock";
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
import { COLORS, evenGlow, themeFor, type RGB } from "../core/palette";

const C = COLORS;
const WHITE = new THREE.Color(1, 1, 1);

/** Rows per rock chunk: one InstancedMesh each, so off-screen chunks are culled. */
const CHUNK = 24;
const MARGIN = 12; // solid cells drawn beyond the grid's sides and bottom
/** Tow rod: line segments (for the travelling pulse). */
const ROD_N = 12;
/** Camera pull-back near an unlatched pod (× distance), and how close counts as near. */
const POD_ZOOM = 1.25,
    POD_NEAR = 14;
/** Heat shimmer: a full-screen pass that ripples the image around the engine while thrusting. */
const SHIMMER = {
    uniforms: {
        tDiffuse: { value: null },
        uCenter: { value: new THREE.Vector2(0.5, 0.5) },
        uRadius: { value: 0.05 },
        uAspect: { value: 1 },
        uStrength: { value: 0 },
        uTime: { value: 0 },
    },
    vertexShader: `varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D tDiffuse;
        uniform vec2 uCenter;
        uniform float uRadius, uAspect, uStrength, uTime;
        varying vec2 vUv;
        void main() {
            vec2 d = (vUv - uCenter) * vec2(uAspect, 1.0);
            float fall = smoothstep(uRadius, 0.0, length(d)) * uStrength;
            vec2 wob = vec2(sin(vUv.y * 140.0 + uTime * 23.0), cos(vUv.x * 120.0 + uTime * 19.0));
            gl_FragColor = texture2D(tDiffuse, vUv + wob * 0.0022 * fall);
        }`,
};
/** Camera distance from the playfield (landscape); stars use it to size their layers. */
const CAM_Z = 34;
/** Starfield layers: depth range, share of the tier's star count, point size and brightness. */
const STAR_LAYERS = [
    { near: 6, far: 16, share: 0.15, size: 0.3, bright: 1.2 }, // ~75% of playfield speed
    { near: 40, far: 80, share: 0.3, size: 0.55, bright: 1.0 }, // ~35%
    { near: 160, far: 320, share: 0.55, size: 2.2, bright: 0.8 }, // ~12%
];

/** Brightness factor by depth: 1 near the surface, about 0.55 at the planet's floor. */
function depthFade(y: number, h: number) {
    return 0.55 + 0.45 * Math.pow(Math.min(1, Math.max(0, y) / h), 0.8);
}

/** Vertical soft band (alpha mask) for the horizon glow; built once and shared. */
let horizonTex: THREE.Texture | null = null;
function horizonTexture() {
    if (horizonTex) return horizonTex;
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 128;
    const g = c.getContext("2d")!;
    const grad = g.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0, "rgba(255,255,255,0)");
    grad.addColorStop(0.55, "rgba(255,255,255,0.9)");
    grad.addColorStop(0.62, "rgba(255,255,255,1)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 128);
    horizonTex = new THREE.CanvasTexture(c);
    return horizonTex;
}

export class View {
    readonly renderer: THREE.WebGLRenderer;
    readonly scene = new THREE.Scene();
    readonly camera = new THREE.PerspectiveCamera(50, 1, 0.5, 400);
    private composer: EffectComposer;
    private bloom: UnrealBloomPass;
    private levelGroup = new THREE.Group();
    private builtFor: Level | null = null;
    private ship = new THREE.Group();
    private flame: THREE.Mesh;
    private shield: THREE.Mesh;
    private shipLight = new THREE.PointLight(C.light.ship, 14, 18, 1.4);
    private pod = new THREE.Group();
    private podCrackle: (dt: number) => void;
    private rodLine: THREE.Line;
    private beamLine: THREE.Line;
    private turrets: { grp: THREE.Group; barrel: THREE.Object3D; eye: THREE.Mesh; glow: THREE.Sprite }[] = [];
    /** Tractor beam: a soft cone from the ship to what it's draining. */
    private beamCone: THREE.Mesh;
    private reactorArcs!: THREE.Object3D;
    private reactorCrackle: (dt: number) => void = () => {};
    /** Camera pull-back factor (eases toward POD_ZOOM near an unlatched pod). */
    private zoom = 1;
    private shimmer: ShaderPass | null = null;
    private shimmerOn = 0;
    private fuel: THREE.Group[] = [];
    private reactor = new THREE.Group();
    private pads: THREE.Mesh[] = [];
    private beacons: ReturnType<typeof beaconModel>[] = [];
    private mines: { grp: THREE.Group; eye: THREE.MeshBasicMaterial; halo: THREE.SpriteMaterial }[] = [];
    /** Pixel-ratio ceiling: the device's, capped by the tier, lowered by degrade(). */
    private dprLimit: number;
    /** A resize waits for the next sync, so a burst of events reallocates the targets once. */
    private resizeDue = false;
    private frameNo = 0;
    private gates: { beam: THREE.Mesh; mat: THREE.MeshBasicMaterial }[] = [];
    private ghost = new THREE.Group();
    private ghostPose: { x: number; y: number; a: number } | null = null;
    /** Camera dip after a landing (world units), springing back to 0. */
    private dip = 0;
    private reactorCore!: THREE.Mesh;
    private reactorLight = new THREE.PointLight(C.light.reactor, 50, 18, 1.6);
    private bullets: THREE.Points;
    private sun = new THREE.DirectionalLight(C.light.sun, 1.6);
    private time = 0;
    private fx: Effects;
    private starTex = dotTexture();
    private neon: RGB = themeFor(1).neon;
    // Rock streaming (see build / pump) and the materials every planet shares.
    private jobs: number[] = []; // chunk start rows still to build
    private chunkCtx: { lv: Level; deep: THREE.Color; top: THREE.Color; surf: THREE.Color } | null = null;
    private rockMat: THREE.MeshStandardMaterial;
    private stripMat = new THREE.MeshBasicMaterial({ toneMapped: false });
    private boxGeo = new THREE.BoxGeometry(1, 1, 3);
    private unitBox = new THREE.BoxGeometry(1, 1, 1);

    constructor(
        parent: HTMLElement,
        private ts: TierSettings
    ) {
        // No canvas MSAA: the image goes through the composer, whose render target is
        // multisampled instead (canvas MSAA would be wasted memory and fill).
        this.renderer = new THREE.WebGLRenderer({
            antialias: false,
            stencil: false,
            powerPreference: "high-performance",
        });
        this.dprLimit = Math.min(devicePixelRatio, ts.dprCap);
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        parent.appendChild(this.renderer.domElement);

        // Sun from upper-left-front. On the high tier it casts a soft shadow map that follows the
        // ship, so rock, ship and pod throw shadows onto the back wall and tunnel sides.
        this.scene.add(new THREE.HemisphereLight(C.light.hemiSky, C.light.hemiGround, 0.9));
        if (ts.shadowMap > 0) {
            this.renderer.shadowMap.enabled = true;
            this.renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoft is deprecated in r185
            this.renderer.shadowMap.autoUpdate = ts.shadowEvery <= 1;
            this.sun.shadow.radius = 3; // PCF blur, for soft edges
            this.sun.castShadow = true;
            this.sun.shadow.mapSize.set(ts.shadowMap, ts.shadowMap);
            const c = this.sun.shadow.camera;
            c.left = c.bottom = -32;
            c.right = c.top = 32;
            c.near = 1;
            c.far = 80;
            this.sun.shadow.bias = -0.0005;
            this.sun.shadow.normalBias = 0.03;
        }
        this.scene.add(this.sun, this.sun.target, this.levelGroup, this.ship, this.pod, this.reactor);

        // Ship: extruded arrowhead, neon outline, flame cone, shield ring (render/models.ts), riding light.
        const ship = shipModel();
        this.flame = ship.flame;
        this.shield = ship.shield;
        this.ship.add(ship.group);
        this.scene.add(this.shipLight);

        // Ghost of the best run: the same hull, translucent, no light or shadow.
        const ghostMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(...C.fixture.ghost),
            toneMapped: false,
            transparent: true,
            opacity: 0.28,
            depthWrite: false,
        });
        this.ghost.add(
            new THREE.Mesh(ship.hullGeo, ghostMat),
            new THREE.LineSegments(
                ship.edges.geometry,
                new THREE.LineBasicMaterial({
                    color: new THREE.Color(...C.fixture.ghost),
                    transparent: true,
                    opacity: 0.6,
                    toneMapped: false,
                })
            )
        );
        this.ghost.visible = false;
        this.scene.add(this.ghost);

        // Pod: glossy orb in a neon ring.
        const pod = podModel();
        this.podCrackle = pod.crackle;
        this.pod.add(pod.group);

        const lineMat = ([r, g, b]: RGB) =>
            new THREE.LineBasicMaterial({ color: new THREE.Color(r, g, b), toneMapped: false });
        const line = () => new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
        // The rod is ROD_N segments with vertex colours: brighter as it strains, with a pulse
        // running along it.
        const rodGeo = new THREE.BufferGeometry();
        rodGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((ROD_N + 1) * 3), 3));
        rodGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array((ROD_N + 1) * 3), 3));
        this.rodLine = new THREE.Line(rodGeo, new THREE.LineBasicMaterial({ vertexColors: true, toneMapped: false }));
        this.beamLine = new THREE.Line(line(), lineMat(C.pod.beam));
        // Beam cone: open, apex at the ship, unit length along +y (scaled to reach the target).
        const coneGeo = new THREE.CylinderGeometry(0.12, 0.85, 1, 18, 1, true);
        coneGeo.translate(0, 0.5, 0);
        this.beamCone = new THREE.Mesh(
            coneGeo,
            new THREE.MeshBasicMaterial({
                color: new THREE.Color(...C.fx.beamCone),
                transparent: true,
                opacity: 0.55,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                side: THREE.DoubleSide,
                toneMapped: false,
            })
        );
        this.beamCone.visible = false;
        this.beamCone.frustumCulled = false;
        this.scene.add(this.beamCone);
        this.rodLine.frustumCulled = this.beamLine.frustumCulled = false;
        this.scene.add(this.rodLine, this.beamLine);

        const tex = dotTexture();
        this.bullets = pointsLayer(400, 0.5, tex);
        this.scene.add(this.bullets);
        this.fx = new Effects(this.scene, ts, tex);

        this.rockMat = rockMaterial(ts.bump);
        this.rockMat.userData.shared = this.stripMat.userData.shared = true;

        // HalfFloat keeps HDR neon above 1 for bloom; samples = MSAA on WebGL2. A GPU that can't
        // render to half floats (some old phones) gets 8-bit: neon clips a little, but it draws.
        const ext = this.renderer.extensions;
        const hdr = ext.has("EXT_color_buffer_half_float") || ext.has("EXT_color_buffer_float");
        const target = new THREE.WebGLRenderTarget(1, 1, {
            type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
            samples: ts.msaa,
        });
        this.composer = new EffectComposer(this.renderer, target);
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.75, 0.38, 0.82);
        if (ts.bloom) this.composer.addPass(this.bloom);
        if (ts.shimmer) {
            this.shimmer = new ShaderPass(SHIMMER);
            this.shimmer.enabled = false;
            this.composer.addPass(this.shimmer);
        }
        this.composer.addPass(new OutputPass());
        this.resize();
        addEventListener("resize", () => (this.resizeDue = true));
    }

    resize() {
        this.resizeDue = false;
        const w = innerWidth,
            h = innerHeight;
        // Pixel budget: big tablets and 4K laptop screens would otherwise multiply every pass.
        const budget = Math.sqrt(this.ts.maxPixels / Math.max(1, w * h));
        this.renderer.setPixelRatio(Math.max(0.75, Math.min(this.dprLimit, budget)));
        this.renderer.setSize(w, h);
        this.composer.setPixelRatio(this.renderer.getPixelRatio());
        this.composer.setSize(w, h);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
    }

    private build(lv: Level) {
        this.levelGroup.traverse((o) => {
            if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.InstancedMesh) {
                if (o.geometry !== this.boxGeo && o.geometry !== this.unitBox) o.geometry.dispose();
                const m = o.material as THREE.Material;
                if (!m.userData.shared) m.dispose();
            }
        });
        this.levelGroup.clear();
        const pal = themeFor(lv.n);
        this.scene.background = new THREE.Color(pal.sky);
        const { w, h } = lv;

        // Rock: queued as CHUNK-row slices (including the MARGIN rows below the grid), built by
        // pump() nearest the ship first. Edge-strip colour is per planet, the material shared.
        this.neon = evenGlow(pal.neon);
        this.stripMat.color.setRGB(...this.neon);
        this.fx.setNeon(this.neon);
        const rockCol = new THREE.Color(pal.top);
        this.fx.setRockColour([rockCol.r * 1.6, rockCol.g * 1.6, rockCol.b * 1.6]);
        this.chunkCtx = {
            lv,
            deep: new THREE.Color(pal.deep),
            top: new THREE.Color(pal.top),
            surf: new THREE.Color(pal.surf),
        };
        this.jobs = [];
        for (let y0 = -MARGIN; y0 < h; y0 += CHUNK) this.jobs.push(y0);

        // Back wall behind the tunnels, shaped to the surface so the sky stays open.
        const back = new THREE.Shape();
        back.moveTo(0, 0);
        back.lineTo(w, 0);
        for (let x = w - 1; x >= 0; x--) back.lineTo(x + 0.5, lv.surface[x] - 1);
        const wall = new THREE.Mesh(
            new THREE.ShapeGeometry(back),
            wallMaterial(new THREE.Color(pal.deep).offsetHSL(0, -0.35, 0).multiplyScalar(0.6))
        );
        // Darker the deeper it goes (vertex colours multiply the wall colour), so a deep planet's
        // bottom feels deep.
        const wg = wall.geometry,
            wp = wg.attributes.position;
        const wc = new Float32Array(wp.count * 3);
        for (let i = 0; i < wp.count; i++) {
            const f = depthFade(wp.getY(i), h);
            wc.set([f, f, f], i * 3);
        }
        wg.setAttribute("color", new THREE.BufferAttribute(wc, 3));
        (wall.material as THREE.MeshStandardMaterial).vertexColors = true;
        wall.position.z = -1.45;
        wall.receiveShadow = true;
        this.levelGroup.add(wall);

        // Horizon glow: a soft band of the planet's neon behind the surface line, far back so it
        // parallaxes with the far stars.
        const horizonY = Math.min(...lv.surface);
        const glow = new THREE.Mesh(
            new THREE.PlaneGeometry(w * 6, 40),
            new THREE.MeshBasicMaterial({
                map: horizonTexture(),
                color: new THREE.Color(...this.neon).multiplyScalar(0.05),
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
                toneMapped: false,
            })
        );
        glow.position.set(w / 2, horizonY + 4, -120);
        this.levelGroup.add(glow);

        // Stars: STAR_LAYERS at very different depths. Under the perspective camera a layer at depth
        // d slides across the screen at CAM_Z / (CAM_Z + d) of the playfield's speed, so near, mid
        // and far layers move at clearly different rates: that difference is the parallax. Each
        // layer spreads wide enough to fill the view at its depth; far stars are drawn larger to
        // offset perspective shrinking.
        const tex = this.starTex;
        for (const L of STAR_LAYERS) {
            const n = Math.round(this.ts.stars * L.share);
            const sp = new Float32Array(n * 3),
                sc = new Float32Array(n * 3);
            for (let k = 0; k < n; k++) {
                const z = -(L.near + Math.random() * (L.far - L.near));
                const spread = (CAM_Z - z) / CAM_Z; // view size at this depth relative to z = 0
                sp[k * 3] = w / 2 + (Math.random() - 0.5) * (w + 60) * spread;
                sp[k * 3 + 1] = h - 20 + (Math.random() - 0.5) * (2 * 18 * spread + h * 0.6);
                sp[k * 3 + 2] = z;
                const v = L.bright * (0.4 + Math.random() * 1.4);
                sc[k * 3] = v * C.fx.star[0];
                sc[k * 3 + 1] = v * C.fx.star[1];
                sc[k * 3 + 2] = v * C.fx.star[2];
            }
            const sg = new THREE.BufferGeometry();
            sg.setAttribute("position", new THREE.BufferAttribute(sp, 3));
            sg.setAttribute("color", new THREE.BufferAttribute(sc, 3));
            const stars = new THREE.Points(
                sg,
                new THREE.PointsMaterial({
                    size: L.size,
                    vertexColors: true,
                    map: tex,
                    transparent: true,
                    toneMapped: false,
                })
            );
            stars.frustumCulled = false;
            this.levelGroup.add(stars);
        }

        // Pod pedestal.
        const ped = new THREE.Mesh(
            new THREE.CylinderGeometry(0.9, 1.1, 0.25, 16),
            new THREE.MeshStandardMaterial({ color: C.fixture.pedestal, metalness: 0.7, roughness: 0.4 })
        );
        ped.position.set(lv.pod.x, lv.pod.y - 0.62, 0);
        this.levelGroup.add(ped);

        // Turrets: dome + barrel, flipped for ceiling mounts.
        this.turrets = lv.turrets.map((t) => {
            const { group: g, barrel, eye, glow } = turretModel();
            g.position.set(t.x, t.y, 0);
            if (!t.up) g.rotation.z = Math.PI;
            this.levelGroup.add(g);
            return { grp: g, barrel, eye, glow };
        });

        // Landing pads: glowing slabs on their floors.
        this.pads = lv.pads.map((p) => {
            const m = padModel();
            m.position.set(p.x, p.y, 0);
            this.levelGroup.add(m);
            return m;
        });

        // Checkpoint beacons: small spinning crystals at each switchback.
        this.beacons = lv.checkpoints.map((c) => {
            const b = beaconModel();
            b.group.position.set(c.x, c.y, -0.8);
            this.levelGroup.add(b.group);
            return b;
        });

        // Mines: spiked dark spheres with a pulsing eye.
        this.mines = lv.mines.map(() => {
            const g = mineModel();
            this.levelGroup.add(g);
            const eye = (g.getObjectByName("eye") as THREE.Mesh).material as THREE.MeshBasicMaterial;
            const halo = (g.getObjectByName("halo") as THREE.Sprite).material;
            return { grp: g, eye, halo };
        });

        // Laser gates: emitters at both ends, a beam between (shown while on, flickering just before).
        this.gates = lv.gates.map((gt) => {
            const { group, beam, mat } = gateModel(gt.x1 - gt.x0);
            group.position.set((gt.x0 + gt.x1) / 2, gt.y, 0);
            this.levelGroup.add(group);
            return { beam, mat };
        });

        // Fuel cells.
        this.fuel = lv.fuel.map((f) => {
            const g = fuelModel();
            g.position.set(f.x, f.y, 0);
            this.levelGroup.add(g);
            return g;
        });

        // Reactor: base, dome, glowing core, chimney.
        this.reactor.clear();
        const reactor = reactorModel();
        this.reactorCore = reactor.core;
        this.reactorArcs = reactor.arcs;
        this.reactorCrackle = reactor.crackle;
        this.reactor.add(reactor.group, this.reactorLight);
        this.reactorLight.position.set(0, 2, 2);
        this.reactor.position.set(lv.reactor.x, lv.reactor.y, 0);
        this.reactor.visible = true;
        this.builtFor = lv;
        this.fx.reset();
    }

    /**
     * Build a game's planet (cheap parts now, rock queued for pump()) without rendering, so boot can
     * stream the rock and compile shaders in parallel (warmup) before the first frame is drawn.
     */
    prime(g: Game) {
        if (g.level !== this.builtFor) this.build(g.level);
    }

    /** Rock chunks still queued for the current planet. */
    get pendingChunks() {
        return this.jobs.length;
    }

    /** Build queued rock chunks, nearest to focusY first, until budgetMs is spent (min one). */
    pump(budgetMs: number, focusY: number) {
        const t0 = performance.now();
        while (this.jobs.length) {
            let best = 0;
            for (let k = 1; k < this.jobs.length; k++)
                if (Math.abs(this.jobs[k] + CHUNK / 2 - focusY) < Math.abs(this.jobs[best] + CHUNK / 2 - focusY))
                    best = k;
            const [y0] = this.jobs.splice(best, 1);
            this.buildChunk(y0, Math.min(y0 + CHUNK, this.chunkCtx!.lv.h));
            if (performance.now() - t0 >= budgetMs) break;
        }
    }

    /** One horizontal slice of rock: voxel instances + neon edge strips, as two InstancedMeshes. */
    private buildChunk(y0: number, y1: number) {
        const { lv, deep, top, surf } = this.chunkCtx!;
        const { w, h } = lv;
        const solid = (x: number, y: number) => isRock(lv, x, y);
        const air = (x: number, y: number) => isAir(lv, x, y);
        let count = 0;
        for (let y = y0; y < y1; y++) for (let x = -MARGIN; x < w + MARGIN; x++) if (solid(x, y)) count++;
        if (!count) return;
        const tiles = new Float32Array(count);
        const geo = this.boxGeo.clone(); // shares nothing mutable; holds this chunk's aTile attribute
        geo.setAttribute("aTile", new THREE.InstancedBufferAttribute(tiles, 1));
        const rock = new THREE.InstancedMesh(geo, this.rockMat, count);
        const m = this.tmpM,
            col = this.tmpC;
        const bars: number[] = []; // x, y, horiz(1/0) triples
        let i = 0;
        for (let y = y0; y < y1; y++)
            for (let x = -MARGIN; x < w + MARGIN; x++) {
                if (!solid(x, y)) continue;
                const inside = x >= 0 && x < w && y >= 0;
                const sx = Math.min(Math.max(x, 0), w - 1);
                const hash = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
                const jitter = (hash - Math.floor(hash)) * 0.18 - 0.09;
                m.makeTranslation(x + 0.5, y + 0.5, 0);
                rock.setMatrixAt(i, m);
                const tile = inside ? blockAt(lv, x, y) : BLOCK.Stone;
                tiles[i] = tile;
                col.copy(deep).lerp(top, Math.max(0, y) / h);
                col.multiplyScalar(depthFade(y, h));
                if (inside && y >= lv.surface[sx] - 4) col.lerp(surf, y >= lv.surface[sx] - 1 ? 1 : 0.45);
                if (!inside) col.multiplyScalar(0.7);
                // The tile textures average ~75% brightness, so lift the tint to keep the palette.
                col.multiplyScalar(1.45);
                const tt = C.rock.typeTint[tile];
                col.setRGB(col.r * tt[0], col.g * tt[1], col.b * tt[2]);
                if (TINTLESS.has(tile)) col.lerp(WHITE, C.rock.tintlessLift);
                col.offsetHSL(0, 0, jitter);
                rock.setColorAt(i++, col);
                if (air(x, y + 1)) bars.push(x + 0.5, y + 1, 1);
                if (air(x, y - 1)) bars.push(x + 0.5, y, 1);
                if (air(x + 1, y)) bars.push(x + 1, y + 0.5, 0);
                if (air(x - 1, y)) bars.push(x, y + 0.5, 0);
            }
        rock.castShadow = rock.receiveShadow = true;
        this.levelGroup.add(rock);
        if (!bars.length) return;
        const strips = new THREE.InstancedMesh(this.unitBox, this.stripMat, bars.length / 3);
        const sc = this.tmpS,
            q = this.tmpQ.identity(),
            p = this.tmpP;
        for (let k = 0; k < bars.length; k += 3) {
            const horiz = bars[k + 2] === 1;
            sc.set(horiz ? 1.04 : 0.1, horiz ? 0.1 : 1.04, 0.1);
            p.set(bars[k], bars[k + 1], 1.52);
            strips.setMatrixAt(k / 3, m.compose(p, q, sc));
        }
        this.levelGroup.add(strips);
    }

    /**
     * Compile every shader up front, including objects that start hidden, so the first thrust,
     * shield, tow or explosion doesn't stall on a shader compile mid-game.
     */
    async warmup() {
        const hidden = [
            this.flame,
            this.shield,
            this.rodLine,
            this.beamLine,
            this.beamCone,
            this.ghost,
            ...this.fx.hiddenObjects(),
        ];
        const was = hidden.map((o) => o.visible);
        hidden.forEach((o) => (o.visible = true));
        this.fx.setDebrisWarm(true);
        // One of every fixture model, so materials only later planets use (mines from 11, gates
        // from 21, a critical reactor's lightning) are compiled now, not mid-game.
        const samples = new THREE.Group();
        const reactor = reactorModel();
        reactor.arcs.visible = true;
        samples.add(
            mineModel(),
            gateModel(4).group,
            turretModel().group,
            fuelModel(),
            padModel(),
            beaconModel().group,
            reactor.group
        );
        samples.position.copy(this.camera.position).setZ(0);
        this.scene.add(samples);
        if (this.shimmer) this.shimmer.enabled = true;
        await this.renderer.compileAsync(this.scene, this.camera);
        await new Promise((r) => setTimeout(r)); // a breath for the page before the full frame
        this.renderer.shadowMap.needsUpdate = true;
        this.composer.render(0); // also builds the post-processing programs and targets
        if (this.shimmer) this.shimmer.enabled = false;
        this.scene.remove(samples);
        samples.traverse((o) => {
            const m = o as THREE.Mesh;
            m.geometry?.dispose();
            (m.material as THREE.Material | undefined)?.dispose();
        });
        hidden.forEach((o, k) => (o.visible = was[k]));
        this.fx.setDebrisWarm(false);
    }

    /**
     * One step down in GPU cost, for the frame-time governor. Order: pixel ratio (down to 1),
     * then shadows, then bloom. Returns false when there is nothing left to drop.
     */
    degrade(): boolean {
        const dpr = this.renderer.getPixelRatio();
        if (dpr > 1) {
            this.dprLimit = Math.max(1, dpr - 0.25);
            this.resize();
            return true;
        }
        if (this.renderer.shadowMap.enabled) {
            this.renderer.shadowMap.enabled = false;
            this.sun.castShadow = false;
            this.scene.traverse((o) => {
                const m = (o as THREE.Mesh).material as THREE.Material | undefined;
                if (m) m.needsUpdate = true;
            });
            return true;
        }
        if (this.composer.passes.includes(this.bloom)) {
            this.composer.removePass(this.bloom);
            return true;
        }
        return false;
    }

    /** Best-run ghost pose for this frame (null hides it). */
    /** A clean landing: a short camera dip, scaled by how hard it came down (0..1). */
    landed(strength = 0.5) {
        this.dip = Math.max(this.dip, 0.25 + 0.35 * strength);
    }

    setGhost(p: { x: number; y: number; a: number } | null) {
        this.ghostPose = p;
    }

    /** Sparks: see Effects.burst. */
    burst(x: number, y: number, n: number, speed: number, rgb: RGB, life = 1) {
        this.fx.burst(x, y, n, speed, rgb, life);
    }

    /** Layered voxel explosion: see Effects.explode. */
    explode(x: number, y: number, big: boolean) {
        const lv = this.builtFor;
        let nearRock = false;
        if (lv)
            for (let k = 0; k < 8 && !nearRock; k++) {
                const a = (k / 8) * Math.PI * 2;
                nearRock = solidAt(lv, x + Math.cos(a) * 2.2, y + Math.sin(a) * 2.2);
            }
        this.fx.explode(x, y, big, nearRock);
    }

    private tmpM = new THREE.Matrix4();
    private tmpQ = new THREE.Quaternion();
    private tmpP = new THREE.Vector3();
    private tmpS = new THREE.Vector3();
    private tmpC = new THREE.Color();

    sync(g: Game, dt: number) {
        if (this.resizeDue) this.resize();
        const lv = g.level;
        if (lv !== this.builtFor) this.build(lv);
        const s = g.ship;
        if (this.jobs.length) this.pump(this.ts.buildMs, s.y);
        this.time += dt;
        const alive = g.phase === "play" || g.phase === "complete";

        this.ship.visible = alive;
        this.ship.position.set(s.x, s.y, 0);
        this.ship.rotation.z = s.a;
        this.flame.visible = g.thrusting;
        this.flame.scale.set(1, 0.8 + Math.random() * 0.6, 1);
        this.flame.position.y = -0.4 - this.flame.scale.y * 0.5;
        // Respawn protection shows as the shield ring, blinking.
        this.shield.visible = g.shielding || (g.guard > 0 && Math.floor(this.time * 12) % 2 === 0);
        this.shield.rotation.z = this.time * 3;
        this.shipLight.position.set(s.x, s.y, 7);
        this.sun.target.position.set(s.x, s.y, 0);
        this.sun.position.set(s.x - 12, s.y + 30, 36);
        this.shipLight.intensity = alive ? (g.thrusting ? 26 : 14) : 0;
        if (g.thrusting && alive) {
            const dx = Math.sin(s.a),
                dy = -Math.cos(s.a);
            for (let k = 0; k < 2; k++) this.fx.exhaust(s.x + dx * 0.6, s.y + dy * 0.6, s.vx + dx * 9, s.vy + dy * 9);
        }

        const p = g.pod;
        // The ship trail starts just past the rear wing tips (hull y −0.62), not inside the hull.
        const TAIL = 0.85;
        this.fx.trail(0, s.x + Math.sin(s.a) * TAIL, s.y - Math.cos(s.a) * TAIL, alive, g.thrusting && alive, dt);
        this.fx.trail(1, p.x, p.y, p.attached && alive, false, dt);
        this.pod.visible = p.attached ? alive : true;
        this.pod.position.set(p.x, p.y, 0);
        this.pod.rotation.y = this.time;
        if (this.pod.visible) this.podCrackle(dt);
        this.updateRod(g, p.attached && alive);
        this.setLine(this.beamLine, s, g.beam ?? s, !!g.beam && alive);
        this.beamCone.visible = !!g.beam && alive;
        if (g.beam && alive) {
            const bx = g.beam.x - s.x,
                by = g.beam.y - s.y;
            const len = Math.hypot(bx, by) || 1;
            this.beamCone.position.set(s.x, s.y, 0);
            this.beamCone.rotation.set(0, 0, Math.atan2(by, bx) - Math.PI / 2);
            this.beamCone.scale.set(1, len, 1);
            (this.beamCone.material as THREE.MeshBasicMaterial).opacity = 0.4 + 0.2 * Math.sin(this.time * 20);
            // Motes stream up the beam from the cell into the ship.
            if (Math.random() < 0.7) {
                const sp = 6 + Math.random() * 3;
                this.fx.mote(
                    g.beam.x + (Math.random() - 0.5) * 0.8,
                    g.beam.y + 0.3,
                    (-bx / len) * sp,
                    (-by / len) * sp,
                    C.fx.fuel,
                    len / sp
                );
            }
        }

        lv.turrets.forEach((t, k) => {
            const { grp, barrel } = this.turrets[k];
            grp.visible = t.alive;
            const ang = Math.atan2(s.y - t.y, s.x - t.x) - Math.PI / 2 - grp.rotation.z;
            barrel.rotation.z = Math.max(-1.3, Math.min(1.3, Math.atan2(Math.sin(ang), Math.cos(ang))));
            // Winding up to fire: the eye flares and the danger glow swells.
            const { eye, glow } = this.turrets[k];
            const w = t.armed ? 1 - Math.max(0, t.cooldown) / CFG.windup : 0;
            const e = C.fixture.turretEye,
                f = 1 + 2.5 * w;
            (eye.material as THREE.MeshBasicMaterial).color.setRGB(e[0] * f, e[1] * f, e[2] * f);
            glow.material.opacity = 0.55 + 0.45 * w;
            glow.scale.setScalar(2.4 + 1.6 * w);
        });
        lv.fuel.forEach((f, k) => {
            this.fuel[k].visible = f.amount > 0;
            this.fuel[k].scale.y = 0.3 + 0.7 * (f.amount / 35);
        });
        const padGlow = g.onPad ? 1.6 + 0.4 * Math.sin(this.time * 10) : 1;
        this.pads.forEach((m) => {
            const [r, gg, b] = C.fixture.pad;
            (m.material as THREE.MeshBasicMaterial).color.setRGB(r * padGlow, gg * padGlow, b * padGlow);
        });
        this.beacons.forEach((b, k) => {
            b.shell.rotation.y = this.time * 1.5 + k;
            b.tint(k <= g.checkpoint ? C.fixture.checkpointOn : C.fixture.checkpoint);
        });
        lv.mines.forEach((m, k) => {
            const { grp, eye, halo } = this.mines[k];
            grp.visible = m.alive;
            if (!m.alive) return;
            grp.position.set(m.x, m.y, 0);
            grp.rotation.z = this.time * 0.8 + k;
            grp.rotation.y = this.time * 0.5;
            // Eye pulses faster when the mine is hunting (moved off its home spot).
            const hunting = Math.hypot(m.x - m.hx, m.y - m.hy) > 0.3;
            const v = 0.5 + 0.5 * Math.sin(this.time * (hunting ? 14 : 3));
            const [r, gg, b] = C.fixture.mineEye;
            eye.color.setRGB(r * (0.3 + v), gg * (0.3 + v), b * (0.3 + v));
            halo.opacity = 0.3 + 0.4 * v;
        });
        lv.gates.forEach((gt, k) => {
            const { beam, mat } = this.gates[k];
            const on = gateOn(gt, g.time);
            const soon = !on && gateIn(gt, g.time) < GATE_WARN;
            beam.visible = on || (soon && Math.floor(this.time * 30) % 2 === 0);
            mat.opacity = on ? 1 : 0.35;
        });
        this.ghost.visible = !!this.ghostPose;
        if (this.ghostPose) {
            this.ghost.position.set(this.ghostPose.x, this.ghostPose.y, 0.3);
            this.ghost.rotation.z = this.ghostPose.a;
        }

        const crit = g.critical >= 0;
        const pulse = crit
            ? 0.5 + 0.5 * Math.sin(this.time * 18)
            : g.stun > 0
              ? 0.2
              : 0.7 + 0.3 * Math.sin(this.time * 3);
        const [base, swing] = crit
            ? [C.fixture.reactorCriticalBase, C.fixture.reactorCriticalSwing]
            : [C.fixture.reactorCoreBase, C.fixture.reactorCoreSwing];
        (this.reactorCore.material as THREE.MeshBasicMaterial).color.setRGB(
            base[0] + swing[0] * pulse,
            base[1] + swing[1] * pulse,
            base[2] + swing[2] * pulse
        );
        this.reactorLight.color.set(crit ? C.light.reactorCritical : C.light.reactor);
        this.reactorLight.intensity = 20 + 60 * pulse;
        this.reactor.visible = !(crit && g.critical === 0);
        if (crit) this.fx.shake = Math.max(this.fx.shake, 0.15);
        // Critical: lightning off the core, and the planet's neon edges bleed to red as time runs out.
        this.reactorArcs.visible = crit;
        if (crit) this.reactorCrackle(dt);
        const red = crit ? (1 - g.critical / CFG.reactorTime) * (0.6 + 0.4 * pulse) : 0;
        const [er, eg, eb] = this.neon,
            [cr, cg, cb] = C.fixture.criticalEdge;
        this.stripMat.color.setRGB(er + (cr - er) * red, eg + (cg - eg) * red, eb + (cb - eb) * red);

        // Bullets.
        const bp = this.bullets.geometry.attributes.position.array as Float32Array;
        const bc = this.bullets.geometry.attributes.color.array as Float32Array;
        const nb = Math.min(g.bullets.length, 400);
        for (let k = 0; k < nb; k++) {
            const b = g.bullets[k];
            const c = b.enemy ? C.bullet.enemy : C.bullet.player;
            bp[k * 3] = b.x;
            bp[k * 3 + 1] = b.y;
            bp[k * 3 + 2] = 0.4;
            bc[k * 3] = c[0];
            bc[k * 3 + 1] = c[1];
            bc[k * 3 + 2] = c[2];
        }
        this.bullets.geometry.attributes.position.needsUpdate = true;
        this.bullets.geometry.attributes.color.needsUpdate = true;
        this.bullets.geometry.setDrawRange(0, nb);

        // Chase camera: lead with velocity, look slightly up from below for depth, shake.
        const aspect = this.camera.aspect;
        // Pull back a little near an unlatched pod, so lining up the beam is easier.
        const nearPod = !p.attached && alive && Math.hypot(p.x - s.x, p.y - s.y) < POD_NEAR;
        this.zoom += ((nearPod ? POD_ZOOM : 1) - this.zoom) * Math.min(1, dt * 2);
        const z = (aspect < 1 ? 30 / Math.max(aspect, 0.5) : CAM_Z) * this.zoom;
        // Keep the view inside the built rock (MARGIN beyond the sides and bottom) whatever the
        // screen shape: the visible half-size at the rock's back faces (z −1.5) depends on aspect,
        // so a tall portrait or wide landscape screen (full screen vs browser bars) stops earlier.
        const half = (z + 1.5) * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) + 0.5;
        const loX = half * aspect - MARGIN,
            hiX = lv.w + MARGIN - half * aspect;
        const vx = s.x + s.vx * 0.3;
        const tx = loX < hiX ? Math.min(Math.max(vx, loX), hiX) : lv.w / 2,
            ty = Math.max(s.y + s.vy * 0.3, half - MARGIN);
        const c = this.camera.position;
        const k = 1 - Math.exp(-dt * 4);
        if (this.time < 0.1 || Math.hypot(c.x - tx, c.y - ty) > 60) c.set(tx, ty, z);
        c.x += (tx - c.x) * k;
        c.y += (ty - 4 - c.y) * k;
        this.dip *= Math.exp(-dt * 7);
        c.y -= this.dip * Math.min(1, dt * 60);
        c.z = z;
        this.fx.shake *= Math.exp(-dt * 3);
        const sh = this.fx.shake;
        this.camera.lookAt(c.x + (Math.random() - 0.5) * sh, c.y + 4 + (Math.random() - 0.5) * sh, 0);

        if (this.shimmer) {
            this.shimmerOn += ((g.thrusting && alive ? 1 : 0) - this.shimmerOn) * Math.min(1, dt * 6);
            this.shimmer.enabled = this.shimmerOn > 0.02;
            if (this.shimmer.enabled) {
                const u = this.shimmer.uniforms;
                this.tmpP.set(s.x + Math.sin(s.a) * 1.4, s.y - Math.cos(s.a) * 1.4, 0).project(this.camera);
                (u.uCenter.value as THREE.Vector2).set(this.tmpP.x * 0.5 + 0.5, this.tmpP.y * 0.5 + 0.5);
                u.uRadius.value = 1.3 / (2 * z * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
                u.uAspect.value = aspect;
                u.uStrength.value = this.shimmerOn;
                u.uTime.value = this.time;
            }
        }

        setRockTime(this.rockMat, this.time);
        this.fx.update(dt, lv, c.x, c.y + 4, s.y < lv.h - 40);

        if (this.ts.shadowEvery > 1 && this.frameNo++ % this.ts.shadowEvery === 0)
            this.renderer.shadowMap.needsUpdate = true;
        this.composer.render(dt);
    }

    /** A glowing scorch where a shot hit rock (Effects.scorch). */
    scorch(x: number, y: number) {
        this.fx.scorch(x, y);
    }

    /** World point (x, y, 0) → normalised device coordinates (-1..1, y up) for the HUD markers. */
    project(x: number, y: number, out: { x: number; y: number }) {
        this.tmpP.set(x, y, 0).project(this.camera);
        out.x = this.tmpP.x;
        out.y = this.tmpP.y;
    }

    /** Tow rod: ROD_N segments, brighter as it strains (pod and ship moving apart), with a pulse. */
    private updateRod(g: Game, on: boolean) {
        this.rodLine.visible = on;
        if (!on) return;
        const s = g.ship,
            p = g.pod;
        const strain = Math.min(1, Math.hypot(p.vx - s.vx, p.vy - s.vy) / 6);
        const pos = this.rodLine.geometry.attributes.position.array as Float32Array;
        const col = this.rodLine.geometry.attributes.color.array as Float32Array;
        const [r, gg, b] = C.pod.rod;
        const ph = (this.time * 1.6) % 1;
        for (let i = 0; i <= ROD_N; i++) {
            const f = i / ROD_N;
            pos[i * 3] = s.x + (p.x - s.x) * f;
            pos[i * 3 + 1] = s.y + (p.y - s.y) * f;
            pos[i * 3 + 2] = 0;
            const v = 0.5 + 0.8 * strain + 1.2 * Math.exp(-((f - ph) ** 2) / 0.006);
            col[i * 3] = r * v;
            col[i * 3 + 1] = gg * v;
            col[i * 3 + 2] = b * v;
        }
        this.rodLine.geometry.attributes.position.needsUpdate = true;
        this.rodLine.geometry.attributes.color.needsUpdate = true;
    }

    private setLine(l: THREE.Line, a: { x: number; y: number }, b: { x: number; y: number }, on: boolean) {
        l.visible = on;
        if (!on) return;
        const arr = l.geometry.attributes.position.array as Float32Array;
        arr[0] = a.x;
        arr[1] = a.y;
        arr[3] = b.x;
        arr[4] = b.y;
        l.geometry.attributes.position.needsUpdate = true;
    }
}
