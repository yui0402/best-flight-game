# Skybound Courier

[![make.fun bounty](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/yui0402/best-flight-game/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/yui0402/best-flight-game/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

An island mail-run flight game built for the
[make.fun best flight game bounty](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200).

You fly a little high-wing courier plane around a golden-hour archipelago:
take off from the strip, deliver through eight glowing rings in order, then
land back on the runway and stop. Centre-of-ring passes, a smooth arrival,
a fast round and fuel left in the tank all pay. Heavy landings bend the
airframe, the tank drains with the throttle, and the sea is unforgiving.

Everything is generated in code — seeded low-poly terrain, a software 3D
renderer on Canvas 2D, an arcade flight model with lift and stall, and
procedural WebAudio engine/wind sound. No assets, no dependencies, no
network requests.

## Controls

- **Shift / Ctrl** — throttle up / down (mouse wheel works too)
- **↑ ↓** pitch, **← →** roll, **A / D** rudder — or hold the mouse and steer
- **C** camera (chase / cockpit), **B** wheel brake, **P** pause, **M** mute, **R** restart

## Run

Open `game/index.html` in a desktop browser, or serve the folder:

```sh
npx serve game
```

`node main.ts` copies `game/` and `screenshots/` to the output directory and
writes `dossier.json` for the bounty scorer.

## Layout

- `game/js/render3d.js` — software 3D renderer (flat shading, fog, billboards)
- `game/js/world.js` — island terrain, sea, runway, rings, trees, clouds
- `game/js/aircraft.js` — flight model and the plane's low-poly model
- `game/js/hud.js` — instruments, minimap, cockpit dashboard
- `game/js/missions.js` — ring order, fuel, damage, landing judgement, score
- `game/js/audio.js` — procedural engine, wind and chimes
- `game/js/main.js` — input, cameras, game loop

MIT licensed.
