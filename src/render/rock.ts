/**
 * Rock — voxel block types: a procedural pixel-art texture atlas, the rule that picks a block
 * type for each rock cell, and the instanced material that draws them.
 *
 * Purpose
 *   Gives the planet geology instead of flat-coloured cubes. Every rock cell becomes one of
 *   eleven block types, each painted as four 16x16 pixel-art variants at runtime (no image
 *   files), tinted by the planet palette through the per-instance colour.
 *
 * Operations
 *   - BLOCK: tile indices (Stone, Cobble, Strata, Gravel, Topsoil, Ore, Crystal, Basalt,
 *     Sandstone, Shale, Fossil).
 *   - geology(n): the planet's region types (3-4 drawn from Stone, Strata, Cobble, Gravel,
 *     Sandstone, Shale, Fossil), their shares and the region scale, so planets differ in
 *     character, not just colour. Deterministic, cached.
 *   - blockAt(lv, x, y): pure placement rule, layered top-down:
 *       surface skin (air above, at the surface)  → Topsoil
 *       up to 4 cells below the surface           → Gravel (subsoil)
 *       air-facing cells deeper than 6            → Crystal (~4%, deeper than 15) / Ore (~7%)
 *       the bottom ~22% of the planet (wavy edge) → Basalt
 *       everything else                           → the planet's geology(n) region types,
 *                                                   from low-frequency value noise
 *     Region noise is seeded by the level number, so each planet's strata differ but stay
 *     deterministic.
 *   - rockMaterial(bump): MeshStandardMaterial with the albedo atlas as map (and, when bump, as
 *     a bump map for pixel relief) and a matching emissive
 *     atlas (only ore flecks and crystal facets are lit, so they glow and bloom). onBeforeCompile
 *     reads the per-instance `aTile` attribute and derives tile-local UVs from object-space
 *     position on each face, so the 1x1x3 box repeats the tile 3 times along its depth instead
 *     of stretching it. Each cell also picks one of VARIANTS painted variants and may be
 *     mirrored, from a hash of its position, so neighbouring cells of one type don't repeat.
 *   - wallMaterial(color): the back wall gets the Stone tile on its own repeating texture
 *     (ShapeGeometry UVs are world units, so it repeats once per cell).
 *   - Breathing glow: the emissive (ore / crystal) pixels pulse slowly, each cell offset by its
 *     position (vPhase from instanceMatrix); setRockTime(mat, t) advances the uTime uniform.
 *
 * Usage
 *   view.ts build(): set geometry attribute aTile (InstancedBufferAttribute, 1 float per
 *   instance) from blockAt(), use rockMaterial(), and lighten setColorAt() for Ore/Crystal
 *   (TINTLESS) so their own colours show.
 *
 * Highlights
 *   - One draw call for all rock whatever the mix of types.
 *   - Nearest filtering, no mipmaps: crisp pixels, and fract()-based tiling causes no seams.
 *   - Textures are built once, lazily, on first use, and shared across levels.
 *   - blockAt is pure (no DOM), so scripts/check.ts can assert the layering.
 *
 * See also: render/view.ts (build), world/level.ts (grid, surface); CONTRIBUTING.md "7.2 Level meshes".
 */
import * as THREE from "three";
import { isAir, type Level } from "../world/level";
import { rng } from "../core/random";
import { COLORS } from "../core/palette";

export const BLOCK = {
    Stone: 0,
    Cobble: 1,
    Strata: 2,
    Gravel: 3,
    Topsoil: 4,
    Ore: 5,
    Crystal: 6,
    Basalt: 7,
    Sandstone: 8,
    Shale: 9,
    Fossil: 10,
};
const TILES = 11;
/** Painted variants per block type; each cell picks one (and a mirror) from its position. */
const VARIANTS = 4;
const S = 16;
/** Block types that carry their own colour: tint them close to white. */
export const TINTLESS = new Set([BLOCK.Ore, BLOCK.Crystal]);
/** Region types a planet's geology draws from (the rest are placed by rule: skin, ore, basalt). */
const REGIONS = [BLOCK.Stone, BLOCK.Strata, BLOCK.Cobble, BLOCK.Gravel, BLOCK.Sandstone, BLOCK.Shale, BLOCK.Fossil];
/** Atlas textures, built once on first use (getAtlas). */
let atlas: { map: THREE.Texture; glow: THREE.Texture; stone: THREE.Texture } | null = null;

const hash = (x: number, y: number, s: number) => {
    const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
    return v - Math.floor(v);
};
/** Smooth value noise in [0, 1]. */
function noise(x: number, y: number, s: number) {
    const xi = Math.floor(x),
        yi = Math.floor(y);
    const fx = x - xi,
        fy = y - yi;
    const u = fx * fx * (3 - 2 * fx),
        v = fy * fy * (3 - 2 * fy);
    const a = hash(xi, yi, s),
        b = hash(xi + 1, yi, s),
        c = hash(xi, yi + 1, s),
        d = hash(xi + 1, yi + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/**
 * A planet's geology, from its number: 3-4 region types drawn from REGIONS with their shares of
 * the rock (Fossil beds are rarer), and the noise scale of the regions (broad or patchy).
 * Deterministic; cached per planet number.
 */
const geologies = new Map<number, { types: number[]; cuts: number[]; scale: number }>();
export function geology(n: number) {
    let g = geologies.get(n);
    if (g) return g;
    const r = rng(n * 131 + 17);
    const pool = [...REGIONS];
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const types = pool.slice(0, r() < 0.5 ? 3 : 4);
    const weights = types.map((t) => (0.6 + r() * 0.8) * (t === BLOCK.Fossil ? 0.5 : 1));
    const sum = weights.reduce((a, b) => a + b, 0);
    let acc = 0;
    const cuts = weights.map((w) => (acc += w / sum));
    g = { types, cuts, scale: 0.6 + r() * 0.8 };
    geologies.set(n, g);
    return g;
}

export function blockAt(lv: Level, x: number, y: number): number {
    const { h } = lv;
    const air = (xx: number, yy: number) => isAir(lv, xx, yy);
    const depth = lv.surface[x] - 1 - y; // 0 = the surface skin row
    if (depth <= 0) return air(x, y + 1) ? BLOCK.Topsoil : BLOCK.Gravel;
    if (depth < 4) return BLOCK.Gravel;
    const exposed = air(x + 1, y) || air(x - 1, y) || air(x, y + 1) || air(x, y - 1);
    if (exposed && depth > 6) {
        const r = hash(x, y, lv.n + 9);
        if (r < 0.04 && depth > 15) return BLOCK.Crystal;
        if (r < 0.11) return BLOCK.Ore;
    }
    if (y < h * 0.22 + 6 * noise(x * 0.1, 0, lv.n)) return BLOCK.Basalt;
    const g = geology(lv.n);
    // Noise values bunch around the middle, so stretch them before reading the cumulative shares.
    const n = noise(x * 0.07 * g.scale, y * 0.09 * g.scale, lv.n * 3.1);
    const u = Math.min(0.999, Math.max(0, (n - 0.2) / 0.6));
    for (let i = 0; i < g.types.length; i++) if (u < g.cuts[i]) return g.types[i];
    return g.types[g.types.length - 1];
}

// ---- Atlas ------------------------------------------------------------------------------------

type RGB = [number, number, number];

/**
 * Draws every tile into an albedo and an emissive ImageData, (TILES * VARIANTS * S) x S: block
 * type t's variant v sits in column t * VARIANTS + v. Each variant is painted with fresh random
 * detail, so neighbouring cells of one type don't repeat.
 */
function paintAtlas() {
    const W = TILES * VARIANTS * S;
    const albedo = new ImageData(W, S),
        glow = new ImageData(W, S);
    const put = (img: ImageData, c: number, x: number, y: number, rgb: RGB) => {
        const i = (((y + S) % S) * W + c * S + ((x + S) % S)) * 4;
        img.data[i] = rgb[0];
        img.data[i + 1] = rgb[1];
        img.data[i + 2] = rgb[2];
        img.data[i + 3] = 255;
    };
    const grey = (v: number): RGB => [v, v, v];
    const fill = (c: number, f: (x: number, y: number) => number) => {
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) put(albedo, c, x, y, grey(f(x, y)));
    };
    for (let i = 3; i < glow.data.length; i += 4) glow.data[i] = 255; // emissive: opaque black

    const r = rng(4242);
    const jit = (amp: number) => (r() - 0.5) * 2 * amp;
    const ri = (n: number) => Math.floor(r() * n);

    // Speckled grey with hairline cracks (Stone, and the base of Ore and Fossil).
    const stone = (c: number) => {
        const base = 186 + jit(10);
        fill(c, () => base + jit(22));
        for (let k = 0; k < 1 + ri(3); k++) {
            let x = ri(S),
                y = ri(S);
            for (let s = 0; s < 5 + ri(5); s++) {
                put(albedo, c, x, y, grey(140));
                x += r() < 0.5 ? 1 : 0;
                y += r() < 0.6 ? 1 : -1;
            }
        }
        for (let k = 0; k < 4 + ri(5); k++) put(albedo, c, ri(S), ri(S), grey(236));
    };

    const painters: Record<number, (c: number, v: number) => void> = {
        // Stone: speckled grey with hairline cracks.
        [BLOCK.Stone]: stone,

        // Cobble: Voronoi cells (wrapped, so the tile repeats seamlessly) with dark mortar.
        [BLOCK.Cobble]: (c) => {
            const seeds = Array.from({ length: 5 + ri(3) }, () => [r() * S, r() * S, 175 + r() * 40]);
            fill(c, (x, y) => {
                const ds = seeds
                    .map(([sx, sy, v]) => {
                        const dx = Math.min(Math.abs(x + 0.5 - sx), S - Math.abs(x + 0.5 - sx));
                        const dy = Math.min(Math.abs(y + 0.5 - sy), S - Math.abs(y + 0.5 - sy));
                        return [Math.hypot(dx, dy), v];
                    })
                    .sort((a, b) => a[0] - b[0]);
                return ds[1][0] - ds[0][0] < 1.3 ? 110 : ds[0][1] - ds[0][0] * 4 + jit(8);
            });
        },

        // Strata: horizontal sediment bands with a slight wobble.
        [BLOCK.Strata]: (c) => {
            const bands = Array.from({ length: S }, () => 160 + r() * 70);
            const amp = 0.6 + r() * 1.2,
                ph = r() * Math.PI * 2;
            fill(c, (x, y) => {
                const yy = (y + Math.round(Math.sin((x / S) * Math.PI * 2 + ph) * amp) + S) % S;
                return bands[yy - (yy % 2)] + jit(10);
            });
        },

        // Gravel: dense light and dark pebbles.
        [BLOCK.Gravel]: (c) => {
            fill(c, () => 165 + jit(15));
            for (let k = 0; k < 28 + ri(14); k++) {
                const x = ri(S),
                    y = ri(S),
                    v = r() < 0.5 ? 225 : 125;
                put(albedo, c, x, y, grey(v));
                put(albedo, c, x + 1, y, grey(v - 15));
            }
        },

        // Topsoil: bright crust with drips over speckled earth (canvas row 0 = top of the face).
        [BLOCK.Topsoil]: (c) => {
            for (let x = 0; x < S; x++) {
                const crust = 3 + ri(3) + (r() < 0.2 ? 2 : 0);
                for (let y = 0; y < S; y++) put(albedo, c, x, y, grey(y < crust ? 245 + jit(8) : 175 + jit(20)));
            }
            for (let k = 0; k < 8; k++) put(albedo, c, ri(S), 7 + ri(9), grey(120));
        },

        // Ore: stone with amber veins that also glow.
        [BLOCK.Ore]: (c) => {
            stone(c);
            for (let k = 0; k < 3 + ri(3); k++) {
                let x = ri(S),
                    y = ri(S);
                for (let s = 0; s < 4; s++) {
                    put(albedo, c, x, y, COLORS.rock.oreAlbedo);
                    put(glow, c, x, y, COLORS.rock.oreGlow);
                    x += ri(3) - 1;
                    y += ri(3) - 1;
                }
            }
        },

        // Crystal: dark matrix with bright cyan diamond facets that glow.
        [BLOCK.Crystal]: (c) => {
            fill(c, () => 95 + jit(12));
            for (let k = 0; k < 3; k++) {
                const cx = ri(S),
                    cy = ri(S),
                    rad = 2 + ri(3);
                for (let y = -rad; y <= rad; y++)
                    for (let x = -rad; x <= rad; x++) {
                        const d = Math.abs(x) + Math.abs(y);
                        if (d > rad) continue;
                        const rgb: RGB =
                            d === rad
                                ? COLORS.rock.crystalEdge
                                : x < 0
                                  ? COLORS.rock.crystalLit
                                  : COLORS.rock.crystalFace;
                        put(albedo, c, cx + x, cy + y, rgb);
                        put(glow, c, cx + x, cy + y, d === rad ? COLORS.rock.crystalGlowEdge : COLORS.rock.crystalGlow);
                    }
            }
        },

        // Basalt: vertical columns with dark joints.
        [BLOCK.Basalt]: (c) => {
            for (let k = 0; k < 4; k++) {
                const v = 150 + r() * 30,
                    joint = ri(S);
                for (let y = 0; y < S; y++)
                    for (let x = k * 4; x < k * 4 + 4; x++) {
                        const edge = x === k * 4 || y === joint;
                        put(albedo, c, x, y, grey(edge ? 95 : v + (x === k * 4 + 1 ? 18 : 0) + jit(6)));
                    }
            }
        },

        // Sandstone: cross-bedding, four sets of fine laminae slanting alternately, divided by
        // darker bedding planes.
        [BLOCK.Sandstone]: (c) => {
            const tone = Array.from({ length: 4 }, () => 188 + jit(14));
            const off = ri(4);
            fill(c, (x, y) => {
                const set = Math.floor(((y + off) % S) / 4);
                if ((y + off) % 4 === 0) return 150 + jit(6);
                const lam = (((x * (set % 2 ? 1 : -1) + y * 2) % 4) + 4) % 4;
                return tone[set] + (lam === 0 ? 22 : lam === 2 ? -10 : 0) + jit(5);
            });
        },

        // Shale: thin dark plates in 2-px layers, lit along their tops, with flaky breaks.
        [BLOCK.Shale]: (c) => {
            const plate = Array.from({ length: S / 2 }, () => 128 + jit(16));
            fill(c, (_x, y) => plate[y >> 1] + (y % 2 === 0 ? 24 : 0) + jit(5));
            for (let k = 0; k < 6 + ri(4); k++) {
                const x = ri(S),
                    y = ri(S / 2) * 2;
                put(albedo, c, x, y, grey(92));
                put(albedo, c, x, y + 1, grey(92));
            }
        },

        // Fossil: stone with a spiral shell imprint (and sometimes a second, smaller one).
        [BLOCK.Fossil]: (c, v) => {
            stone(c);
            const shells = v % 2 ? 2 : 1;
            for (let k = 0; k < shells; k++) {
                const cx = 4 + ri(8),
                    cy = 4 + ri(8),
                    size = k ? 0.32 : 0.5,
                    turn = r() < 0.5 ? 1 : -1;
                for (let th = 0; th < Math.PI * 5; th += 0.12) {
                    const rad = size * (0.6 + th * 0.9);
                    const x = Math.round(cx + Math.cos(th * turn) * rad),
                        y = Math.round(cy + Math.sin(th * turn) * rad);
                    put(albedo, c, x, y, grey(122));
                    put(albedo, c, x + 1, y, grey(222)); // the lit rim of the groove
                }
            }
        },
    };
    for (let t = 0; t < TILES; t++) for (let v = 0; v < VARIANTS; v++) painters[t](t * VARIANTS + v, v);
    return { albedo, glow };
}

function texture(img: ImageData, repeat = false) {
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    c.getContext("2d")!.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
}

function getAtlas() {
    if (atlas) return atlas;
    const { albedo, glow } = paintAtlas();
    // The back wall's texture: the first Stone variant cut out on its own so it can repeat.
    const stone = new ImageData(S, S);
    const W = TILES * VARIANTS * S,
        c0 = BLOCK.Stone * VARIANTS * S;
    for (let y = 0; y < S; y++) stone.data.set(albedo.data.subarray((y * W + c0) * 4, (y * W + c0 + S) * 4), y * S * 4);
    atlas = { map: texture(albedo), glow: texture(glow), stone: texture(stone, true) };
    return atlas;
}

/**
 * The rock material. bump = pixel relief: the albedo atlas doubles as a bump map, so dark
 * cracks, mortar and joints read as recessed under the ship's light (high tiers only).
 * Create once per View and reuse across planets: the shader then compiles once.
 */
export function rockMaterial(bump: boolean) {
    const { map, glow } = getAtlas();
    const mat = new THREE.MeshStandardMaterial({
        map,
        emissiveMap: glow,
        emissive: 0xffffff, // multiplier for the emissive atlas, not a colour
        emissiveIntensity: 1.8,
        roughness: 0.85,
        metalness: 0.05,
        ...(bump ? { bumpMap: map, bumpScale: 2.5 } : {}),
    });
    // Tells three.js the patched shader differs per bump setting (programs are cached by key).
    mat.customProgramCacheKey = () => `rock-${bump}`;
    mat.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = { value: 0 };
        mat.userData.shader = sh; // setRockTime() reaches the uniform through this
        sh.vertexShader = sh.vertexShader
            .replace(
                "#include <common>",
                "#include <common>\nattribute float aTile;\nvarying float vTile;\nvarying vec2 vLocal;\nvarying float vPhase;\nvarying float vVar;\nvarying float vFlip;"
            )
            .replace(
                "#include <uv_vertex>",
                `#include <uv_vertex>
                vTile = aTile;
                vPhase = dot(instanceMatrix[3].xy, vec2(0.71, 0.37)); // per-cell pulse offset
                // Per cell: which painted variant, and whether to mirror it (breaks up repeats).
                float cellHash = fract(sin(dot(instanceMatrix[3].xy, vec2(12.9898, 78.233))) * 43758.5453);
                vVar = floor(cellHash * ${VARIANTS}.0);
                vFlip = fract(cellHash * 7.0) < 0.5 ? -1.0 : 1.0;
                vec3 lp = position + vec3(0.5, 0.5, 1.5);
                vLocal = abs(normal.z) > 0.5 ? lp.xy : abs(normal.x) > 0.5 ? lp.zy : lp.xz;`
            );
        sh.fragmentShader = sh.fragmentShader
            .replace(
                "#include <common>",
                `#include <common>
                varying float vTile;
                varying vec2 vLocal;
                varying float vPhase;
                varying float vVar;
                varying float vFlip;
                uniform float uTime;
                vec2 tileUv() {
                    float lx = vFlip < 0.0 ? 1.0 - fract(vLocal.x) : fract(vLocal.x);
                    return vec2((lx + vTile * ${VARIANTS}.0 + vVar) / ${TILES * VARIANTS}.0, fract(vLocal.y));
                }`
            )
            .replace("#include <map_fragment>", "diffuseColor *= texture2D(map, tileUv());")
            .replace(
                "#include <emissivemap_fragment>",
                "totalEmissiveRadiance *= texture2D(emissiveMap, tileUv()).rgb * (0.7 + 0.3 * sin(uTime * 1.6 + vPhase));"
            )
            // Bump: sample the atlas through tileUv(), but take screen-space derivatives from the
            // continuous vLocal (scaled to atlas units) so fract() wrap-arounds aren't seen as
            // cliffs in the height field.
            .replace(
                "#include <bumpmap_pars_fragment>",
                `#ifdef USE_BUMPMAP
                uniform sampler2D bumpMap;
                uniform float bumpScale;
                vec2 dHdxy_fwd() {
                    // Mirrored cells read the atlas right to left, so flip x's derivatives too.
                    vec2 dSTdx = dFdx(vLocal) * vec2(vFlip, 1.0) / vec2(${TILES * VARIANTS}.0, 1.0);
                    vec2 dSTdy = dFdy(vLocal) * vec2(vFlip, 1.0) / vec2(${TILES * VARIANTS}.0, 1.0);
                    vec2 uv = tileUv();
                    float Hll = bumpScale * texture2D(bumpMap, uv).x;
                    float dBx = bumpScale * texture2D(bumpMap, uv + dSTdx).x - Hll;
                    float dBy = bumpScale * texture2D(bumpMap, uv + dSTdy).x - Hll;
                    return vec2(dBx, dBy);
                }
                ${THREE.ShaderChunk.bumpmap_pars_fragment.slice(THREE.ShaderChunk.bumpmap_pars_fragment.indexOf("vec3 perturbNormalArb"))}`
            );
    };
    return mat;
}

export function wallMaterial(color: THREE.Color) {
    return new THREE.MeshStandardMaterial({ map: getAtlas().stone, color, roughness: 1 });
}

/** Advance the breathing pulse of ore and crystal glow (call once per frame with seconds). */
export function setRockTime(mat: THREE.Material, t: number) {
    const sh = mat.userData.shader as { uniforms: { uTime: { value: number } } } | undefined;
    if (sh) sh.uniforms.uTime.value = t;
}
