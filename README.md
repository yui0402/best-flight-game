# Skybound Courier

[![make.fun bounty](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/yui0402/best-flight-game/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/yui0402/best-flight-game/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

An island mail-run flight game, built for the
[make.fun best flight game bounty](https://make.fun/bounty/best-flight-game-20261219-1200).

Golden hour over a little archipelago. You fly the evening mail in a
high-wing courier: take off from the east-coast strip, thread all eight
glowing delivery rings around the island in order, then bring her home —
land on the runway and roll to a stop before the fuel runs dry.

Centre hits, a greased landing, spare fuel and an unbent airframe all pay
bonus. The throttle is a real decision: flat out is fast but thirsty, and
an empty tank turns the courier into a glider. Mind the stall, the hills
and the sea.

## Run

The game is static files with no build step and no network requests.
Serve the `game/` folder with any static server and open it in a desktop
browser, for example:

```sh
npx serve game        # or: python3 -m http.server -d game
```

Then open the printed URL. Add `?shot=1` … `?shot=4` to stage the four
screenshot scenes (physics frozen, HUD live).

To produce the bounty hand-in (copies `game/` and `screenshots/` to the
output directory and writes `dossier.json`):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Controls

| Input | Action |
| --- | --- |
| Shift / Ctrl | throttle up / down |
| ↑ / ↓ | pitch (push to descend, pull to climb) |
| ← / → | roll and turn |
| A / D | rudder (ground steering too) |
| Mouse hold + move | steer |
| Mouse wheel | throttle |
| B | brake |
| C | chase / cockpit camera |
| P | pause |
| R | restart the run |
| M | mute |

## How it is built

Canvas 2D with a small flat-shaded software 3D renderer — no libraries,
no assets, everything generated from a seed: the island heightfield, the
village, the lighthouse, the clouds, and the procedural engine/wind audio.

```
game/
  index.html        page shell and overlay cards (title / pause / end)
  css/style.css     overlay styling
  js/render3d.js    camera, polygon batch, fog, golden-hour sky and clouds
  js/world.js       seeded archipelago, runway, buildings, trees, rings
  js/aircraft.js    the mail plane model and the arcade flight model
  js/missions.js    ring sequence, scoring, fuel and airframe rules
  js/hud.js         tapes, attitude ball, minimap, cockpit gauges
  js/audio.js       procedural WebAudio engine, wind and chimes
  js/main.js        input, cameras, game loop, screenshot staging
main.ts             bounty hand-in entrypoint (writes dossier.json)
vendor/             make.fun game library (kit file, unmodified)
screenshots/        four staged renders of the game
```

Built with an AI agent for [make.fun](https://make.fun); the entry page is
the [best flight game bounty](https://make.fun/bounty/best-flight-game-20261219-1200).
MIT licensed — see `LICENSE`.
