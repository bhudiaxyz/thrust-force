# Thrust Force

A browser-based variant of the classic Thrust: tow the pod, crack the reactor, escape the planet.

It takes its inspiration from the classic Commodore Amiga-era thrust-and-gravity games, primarily Jeremy Smith's _Thrust_ (1986) and Stephan Wenzler's _Gravity Force_ (1989). Its look borrows from _Tron_ (1982), for the glowing neon lines that trace dark geometry, and from _Minecraft_ (2009), for the voxel blocks and pixel-art rock textures. The planets, art, sound and code here are all original.

Thrust Force is a gravity-and-inertia cave shooter built with Three.js, TypeScript and Vite. Steer a heavy little ship down a winding shaft into a hostile planet, latch onto the pod with your tractor beam, and haul it back out to space while it swings on its tow rod. Every gram of momentum is yours to manage: overshoot a turn and you meet the rock. A hundred procedurally generated planets climb from a five-planet warm-up to heavy gravity, deep twisting shafts, homing mines, laser gates and sharp-shooting turrets, all in glowing neon over voxel rock. It plays in the browser on desktop, tablet and phone, and installs as an app for offline play.

## Highlights

- **Real inertia**: rotate, thrust and fight gravity. A slow, upright touchdown lands; anything else crashes.
- **Tow-rod physics**: the pod outweighs your ship and hangs on a rigid rod, so carrying it means swinging a pendulum through the tunnels.
- **Reactor gambit**: each hit on the reactor briefly stuns the turrets. Hit it enough times and it goes critical, leaving ten seconds to get out. Escape and the planet goes with it, for a big bonus.
- **A gentle start, a long climb**: planets 1 to 5 are a warm-up with light gravity, short wide shafts and slow, inaccurate turrets. Over 100 planets, climbing in bands of ten, gravity grows, the shafts get deeper and twistier with dead ends, loops and open caverns, and the turrets multiply and sharpen their aim.
- **New threats as you go**: homing mines from planet 11, cycling laser gates from planet 21, turrets that lead their shots from planet 31, and reversed gravity on the last planet of each band from planet 20, where you land upside down on ceilings.
- **Checkpoints and landing pads**: glowing beacons at each switchback become your respawn point, and gentle touchdowns on green pads refuel you. After a crash you're briefly protected from shots, mines and gates.
- **Fair warning**: turrets flare red for a moment before they fire, a landing readout tells you whether a touchdown will land, and arrows at the screen edge point to the pod and, when you're low, to fuel.
- **Medals and planet select**: earn up to three stars per planet (pod recovered, reactor destroyed, beating par time), then replay any planet you've unlocked, racing a translucent ghost of your best run and your best time.
- **High scores and Hall of fame**: two top-ten tables of campaign runs, **High scores** on your device and the online **Hall of fame**. A game good enough for either asks your call sign once and goes on each it makes, with the planet you reached ("Planet 12 - Zoma").
- **Daily planet**: a fresh layout every day, the same for everyone, with your best score and a ghost of your best run for the day kept.
- **Every planet has its own name and look**: _Planet 1: Avren_, _Planet 2: Kesra_ and so on, each with one of 24 colour themes.
- **Voxel geology**: rock is built from pixel-art blocks (topsoil, gravel, stone, strata, cobble, sandstone, shale, fossil beds and basalt), each painted in several variants, with glowing ore veins and crystals in the cave walls. Every planet has its own mix of rock types.
- **Neon voxel look**: glowing edge lines, a light that rides with your ship, an engine trail that breaks up into sparks, heat shimmer behind the engine, glowing scorch marks where shots hit rock, a reactor meltdown that turns the caves red, breathing ore and crystals, drifting coloured dust in the caves, caves that darken with depth, bloom, shadows and dramatic voxel explosions with tumbling embers, rock debris and shockwaves.
- **Fixtures you can read at a glance**: lightning crackles around the pod (towed on a rod that glows as it strains), the tractor beam shines down in a cone, turrets and mines glow red with danger, fuel cells glow green, landing pads project "land here" chevrons, checkpoints are glowing crystals, and laser gates crackle along their beams.
- **Feedback you can feel**: the screen edges flash when your shield takes a hit and pulse on low fuel or a critical reactor; landings dip the camera; menus tick and chirp; press thrust to skip the death pause.
- **Minimap**: the whole planet in the corner, with you, the pod, the reactor, turrets and fuel. It folds away to an icon on small screens.
- **Fuel matters**: thrust and shield both burn fuel. Land on pads, or hover over fuel cells with the tractor beam, to refuel.
- **Synthesised sound and music**: every effect and a procedural soundtrack, which speeds up when the reactor goes critical, are generated live with WebAudio. There are no audio files.
- **Menus that work everywhere**: main menu over a dimmed tour of the planets, planet select, options, a four-page How to play (rules, controls, and carousels of animated 3D previews of every danger and helper), planet intro cards, end-of-planet summaries and game-over stats with sharing, all usable by mouse, keyboard, touch or gamepad.
- **Options and assists**: music and effects volume, quality override, stick sensitivity, a left-handed touch layout, colour-blind-friendly minimap markers, hints, and assists (slower game, auto-levelling, free shield) to make it easier.
- **Gamepads and haptics**: standard gamepads fly the ship and drive the menus; Android phones vibrate on crashes, landings and lock-ons.
- **Install it**: add it to your home screen for a full-screen launch and offline play. On phones the screen stays awake during a run.
- **Runs everywhere**: desktop, laptop, tablet and phone, including devices about 7 years old. Quality adapts to the GPU and steps itself down if frames run slow. Override it with `?tier=high|mobile-high|mid|low`.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5180/thrust-force/
```

Architecture and all technical detail are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Controls

### Desktop

| Key                | Action                                                   |
| ------------------ | -------------------------------------------------------- |
| ← → · A D          | Rotate                                                   |
| ↑ · W              | Thrust                                                   |
| Space              | Fire                                                     |
| ↓ · S · Left Shift | Shield + tractor beam (grabs the pod, drains fuel cells) |
| Esc · P            | Pause / resume                                           |
| R (while paused)   | Restart planet                                           |
| Q (while paused)   | Main menu                                                |
| M                  | Sound on / off                                           |
| N                  | Minimap on / off                                         |
| ↑ ↓ · Enter · Esc  | Move · choose · back, in menus                           |
| Enter (game over)  | Fly again                                                |

### Touch / mobile

| Control                | Action                                       |
| ---------------------- | -------------------------------------------- |
| Joypad (bottom left)   | Point the ship's nose in the stick direction |
| Stick pushed fully out | Thrust while steering                        |
| ▲                      | Thrust                                       |
| ●                      | Fire                                         |
| ◎                      | Shield + tractor beam                        |
| ❚❚                     | Pause                                        |
| Map icon               | Open / close the minimap                     |

Every menu is tappable. The joypad sits in the bottom-left corner and the buttons in the bottom right; the left-handed option in Options mirrors the layout. The view fits the screen in full screen or with the browser bars showing, portrait or landscape.

### Gamepad

| Control                      | Action                                        |
| ---------------------------- | --------------------------------------------- |
| Left stick                   | Point the nose (pushed fully: thrust as well) |
| D-pad ← →                    | Rotate                                        |
| A · right trigger            | Thrust                                        |
| X · right bumper             | Fire                                          |
| B · left trigger             | Shield + tractor beam                         |
| Start                        | Pause / resume                                |
| D-pad ↑ ↓ · A · B (in menus) | Move · choose · back                          |

## How to play

1. Fly down through the shaft. Turrets fire when they can see you; shoot them or keep your shield up.
2. Hover near the pod in the chamber and hold the shield/tractor to latch on.
3. Fly back up and out through the sky with the pod in tow.
4. Optionally, shoot the reactor until it goes critical, then race out before it blows.
5. Beat the par time for the third star. Glowing beacons are checkpoints; green pads refuel you.

## License

Released under the [MIT License](LICENSE). _Thrust_ is a trademark of its owners; this is an independent, non-commercial homage. All levels, names, characters, art, sound and music are original and generated in code.
