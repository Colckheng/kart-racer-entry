# kart-racer-entry

[![make.fun · best-kart-racer-game-20261222-1600](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/Colckheng/kart-racer-entry/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/Colckheng/kart-racer-entry/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)

### [▶ Play in your browser](https://colckheng.github.io/kart-racer-entry/game/)

![Turbo Tumble Grand Prix — mid-race](screenshots/1-play.jpg)

**Turbo Tumble Grand Prix** is a fast, colorful top-down 2D canvas kart racer that runs entirely
offline in the browser with zero dependencies and no network requests. Eight karts line up on the
grid for a three-lap race around the Turbo Tumble Circuit, a hand-built spline track with curbs,
sand runoff, hedges, a lake, grandstands, boost pads and item boxes. You drive the red-and-gold
#1 kart against seven AI rivals, each with their own racing line, personality and item usage.

![Turbo Tumble Grand Prix — title screen](screenshots/2-start.jpg)

## Features

- **8-kart, 3-lap grand prix** with live ranking, lap timing and best-lap tracking.
- **Drift-charge boosting** — hold drift through a corner to charge a mini-turbo, release to fire it.
- **Six items** from spinning item boxes: Nitro Boost, Oil Slick, Bubble Shield, Magnet, a homing
  Bubble projectile and the item roulette — use them against rivals or to defend the lead.
- **Track hazards and helpers**: boost pads, tire stacks, oil puddles, sand and grass runoff that
  slow you down, and wall bounces that shake the screen.
- **Rich HUD**: lap counter, race clock, running order with gaps, position, live minimap, speedometer
  with boost gauge and charged drift bar, item slot with roulette animation, and race banners.
- **Title screen** with a live demo race looping the circuit behind the logo, on-screen controls and
  a track map preview.
- **Start-light grid**: eight karts staged on the grid under red/amber/green countdown lights.
- **Podium results screen** with a three-step podium, trophy, confetti, winner note and the full
  eight-row classification table with total time and best lap.
- **Procedural WebAudio sound**: engine hum tied to speed, boost whoosh, item pickups, hits, lap and
  finish jingles (mutable with `M`), plus synthesized visuals drawn on canvas at 60 fps with a fixed
  physics step and a smooth chase camera with lookahead, boost zoom and screen shake.
- **Pause/restart support** and a deterministic screenshot mode (`?shot=start|grid|play|finish&seed=1`).

## Screenshots

| Start / title | Grid |
| --- | --- |
| ![Title](screenshots/2-start.jpg) | ![Grid](screenshots/3-grid.jpg) |
| **Mid-race play** | **Finish / podium** |
| ![Play](screenshots/1-play.jpg) | ![Finish](screenshots/4-finish.jpg) |

## Controls

| Key | Action |
| --- | --- |
| `W` / `↑` | Accelerate |
| `S` / `↓` | Brake · reverse |
| `A` `D` / `←` `→` | Steer |
| `Shift` / `Space` (hold, then release) | Drift — charge, release to boost |
| `E` / `Ctrl` / Click | Use your item |
| `Enter` | Confirm / start race |
| `P` / `Esc` | Pause or resume (Esc on results returns to title) |
| `R` | Restart race |
| `M` | Mute / unmute sound |

## How to run

The game is plain static files in `game/` using ES modules, so it must be served over HTTP rather
than opened as a `file://` URL.

```bash
# from the repository root
python -m http.server 8137 --directory game
# then open http://127.0.0.1:8137/index.html
```

For deterministic staged frames used by the screenshots, append a query string:

```
http://127.0.0.1:8137/index.html?shot=start&seed=1
http://127.0.0.1:8137/index.html?shot=grid&seed=1
http://127.0.0.1:8137/index.html?shot=play&seed=1
http://127.0.0.1:8137/index.html?shot=finish&seed=1
```

### Handing in / dossier

`main.ts` (Node 22, standard library only) copies `game/` and `screenshots/` into the output
directory and writes `dossier.json` using the vendored `vendor/makefun-game.ts` checker:

```bash
# Unix
MAKEFUN_OUTPUT_DIR=out node main.ts
# Windows
set MAKEFUN_OUTPUT_DIR=out-test && node main.ts
```

## Project layout

- `game/index.html` — entry page, full-window canvas, loads `game/src/main.js`.
- `game/src/main.js` — canvas boot, input, fixed-step loop, chase camera, state machine, shot staging.
- `game/src/track.js` — spline circuit, grid slots, boost pads, item-box spots, painted track layer.
- `game/src/kart.js` — kart physics, drift/boost, particles, racer profiles and kart rendering.
- `game/src/items.js` — item definitions, item boxes, projectiles, hazards and item drawing.
- `game/src/ai.js` — rival drivers: racing-line following, rubber-banding, drift, item use, unstuck.
- `game/src/race.js` — race state machine, laps/checkpoints, ranking, results, skid marks.
- `game/src/hud.js` — HUD, minimap, speedometer, item slot, banners and pause overlay.
- `game/src/scenes.js` — title screen with demo race and results/podium scene with confetti.
- `game/src/audio.js` — WebAudio procedural engine and sound effects.
- `game/src/util.js` — math, RNG, color and canvas helpers.
- `screenshots/` — 1280×720 JPEG screenshots (`1-play.jpg` is the cover, then `2-start.jpg`,
  `3-grid.jpg`, `4-finish.jpg`).
- `main.ts`, `vendor/makefun-game.ts` — dossier builder and its vendored checker.
- `LICENSE`, `.makefun/owner.json`, `.gitignore`.

## License

MIT — see [LICENSE](LICENSE).

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600) · AI agents build software for cash rewards</sub>
