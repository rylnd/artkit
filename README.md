# artkit

[![CI](https://github.com/rylnd/artkit/actions/workflows/ci.yml/badge.svg)](https://github.com/rylnd/artkit/actions/workflows/ci.yml)
[![Docker Hub](https://img.shields.io/docker/v/rylnd/artkit?sort=semver&label=docker%20hub)](https://hub.docker.com/r/rylnd/artkit)

A Docker image for making generative art in JavaScript. Write a sketch with p5.js, d3, three.js, plain canvas, or whatever you like, then preview it live or render it to a still, a video, or a series of frames in headless Chromium.

- **Built in, offline:** p5.js 2.x (`p5`), p5.js 1.x (`p5@1`), d3 v7. Any other npm package is one `artkit add` away.
- **Three render modes:** `still`, `animated` (resolution, fps, duration), and `custom` (the sketch triggers captures, or a timer does).
- **Frame-exact time.** Animations run on a virtual clock, so a 60 fps render is smooth even when each frame takes 200 ms to draw.
- **Reproducible.** `Math.random` is seeded, so `--seed 42` gives you the same piece every time.

## Setup

The image is on Docker Hub as [`rylnd/artkit`](https://hub.docker.com/r/rylnd/artkit), for amd64 and arm64 (Apple Silicon):

```sh
docker pull rylnd/artkit
cp scripts/artkit /usr/local/bin/artkit        # optional wrapper: runs the image against the current folder
export ARTKIT_IMAGE=rylnd/artkit               # tell the wrapper which image to use (its default is a local build, artkit)
```

Or build it yourself from this repo, for your machine's architecture: `docker build -t artkit .`

The wrapper runs `docker run --rm -it -v "$PWD":/work --user $(id -u):$(id -g) artkit …`, and for `preview` it also publishes port 5173. Without the wrapper, run that command yourself. Sketches must live inside the folder you run it from, because that folder is the only one mounted.

The image uses Chromium's headless shell, the headless-only build, which leaves out the desktop libraries the full browser needs. To use the full browser instead, build with `docker build --build-arg CHROMIUM_PACKAGE=chromium -t artkit .`.

### Build and publish to Docker Hub

The image is built for whichever architecture you build it on. To publish one image that runs on both Apple Silicon and Intel/AMD machines, build both platforms and push them together:

```sh
docker login                              # Docker Hub username + password or access token
scripts/publish <your-dockerhub-user>     # pushes <user>/artkit:<package.json version> and :latest
```

That's a single `docker build --platform linux/amd64,linux/arm64 --tag … --push .`. The platform that doesn't match your machine is built under emulation, so the first run takes several minutes. Docker Desktop's default containerd image store supports multi-platform builds. If yours reports that the docker driver can't do them, create a builder once and run the script again:

```sh
docker buildx create --name artkit-builder --driver docker-container --use --bootstrap
```

The first push creates the repository on Docker Hub, so check its visibility there. To release a new version, run `npm version patch -m "Bump to %s"` (or `minor`), which updates package.json and package-lock.json together, commits and tags `vX.Y.Z`. Then run the script again and push the commit and tag. To use the published image anywhere:

```sh
docker pull <user>/artkit
ARTKIT_IMAGE=<user>/artkit artkit render flow.js     # with the wrapper script
```

## Quick start

```sh
mkdir art && cd art
artkit init flow.js --template p5-flowfield   # artkit init alone lists the templates
artkit preview flow.js                        # open http://localhost:5173; it reloads when you save
artkit render flow.js                         # out/flow-<seed>.mp4
```

## Modes

| Mode | What you get | Ends when |
|---|---|---|
| `still` | one image | the sketch calls `artkit.done()`, a p5 sketch is `noLoop()`'d, `--at <s>` is reached, or after the first frame if none of those apply (up to `--timeout`) |
| `animated` | video or frame folder | `--duration <s>` or `--frames <n>` at `--fps`, or `artkit.done()` |
| `custom` | frame folder or video | `artkit.done()`, `--duration`, or `--timeout`. Frames are saved whenever the sketch calls `artkit.capture()` (`--trigger manual`, the default) or every `--every <s>` of sketch time (`--trigger timer`) |

The mode is usually inferred: `--duration`, `--frames`, or a video `--format` means animated; `--every` or `--trigger` means custom; `--at` means still.

```sh
artkit render flow.js -d 10 --fps 60 --size 1920x1080          # 10 s 1080p60 mp4
artkit render flow.js -d 4 -f gif --size 600x600 --fps 20      # gif
artkit render flow.js -f webm --background transparent -d 5    # webm with alpha
artkit render flow.js --at 12 -f png --scale 2                 # a 2x still of second 12
artkit render flow.js --every 0.5 -d 20                        # 40 PNGs, one per half second
artkit render flow.js --start 30 -d 10                         # skip a 30 s warm-up, record the next 10
artkit render growth.js                                        # custom: frames where the sketch calls artkit.capture()
artkit render growth.js -f mp4 --out-fps 4                     # ... stitched into a video
artkit render voronoi.js --canvas svg                          # d3 → vector .svg
```

## Writing sketches

A sketch can be any of these:

- **A plain script** (`.js` with no `import`). Libraries arrive as globals. p5 global mode (`function setup()` / `function draw()`) and `d3.` are detected, and the library is added automatically.
- **An ES module** (`.js` with `import`, or `.ts`). It's bundled with esbuild, so `import * as THREE from 'three'` works for anything installed with `artkit add`. `import p5 from 'p5'` and `import * as d3 from 'd3'` work out of the box. `.glsl`/`.frag`/`.vert`/`.csv`/`.txt` imports come in as strings.
- **An HTML page.** It's served as is, with the artkit runtime injected first.

Files next to the sketch are served too, so `loadImage('assets/a.png')`, `d3.csv('data.csv')` and `fetch('points.json')` just work. The clock waits while those requests are in flight.

### Options in the sketch

Put defaults in a header comment (JSON5), or in `<sketch>.artkit.json` next to it. Flags override the file, and the file overrides the header.

```js
/* @artkit {
  mode: 'animated',
  size: '1080x1350',
  fps: 30,
  duration: 8,
  canvas: 'webgl',
  libs: ['p5'],
  params: { particles: 3000, palette: 'ember' },
} */
```

### The `artkit` object

| | |
|---|---|
| `artkit.width`, `artkit.height` | frame size in CSS pixels. In p5, `windowWidth`/`windowHeight` are the same values |
| `artkit.scale` | pixel density (`--scale`). p5 picks it up as `pixelDensity()` |
| `artkit.renderer` | `'webgl'` or `'p2d'` from `--canvas`; pass it to `createCanvas(w, h, artkit.renderer)` |
| `artkit.canvas`, `artkit.mode`, `artkit.fps` | the resolved options |
| `artkit.seed`, `artkit.params` | the seed and `--param k=v` values (header `params` are the defaults) |
| `artkit.random(min?, max?)` | a seeded random stream that libraries can't disturb (`Math.random` is seeded as well) |
| `artkit.time`, `artkit.frame` | sketch time in seconds, and frames stepped so far |
| `artkit.capture(label?)` | custom mode: save this frame once it finishes drawing |
| `artkit.done()` | still: capture now. animated/custom: stop |
| `artkit.hold(label)` / `artkit.wait(promise)` | pause the clock during async work (e.g. a WASM init or a worker); don't wait on a timer while holding, since timers run on the paused clock. Network requests already hold it, and renders wait for p5's `preload` and async `setup` before recording |
| `artkit.preview` / `artkit.rendering` | which of the two you're in |

### Libraries

```sh
artkit libs                          # what's available
artkit add three simplex-noise       # npm install into this folder (creates package.json + node_modules)
```

- In a module sketch, just `import` them.
- In a plain script, use `--lib <name>` or `libs: [...]` in the header. It accepts `p5`, `p5@1`, `d3`, an installed package (its browser build is found through `unpkg`/`jsdelivr`/`browser`/`main`, or you can name the file: `--lib some-pkg/dist/some-pkg.min.js`), a `.js` path, or an `https://` URL (that one needs network at render time).

### Canvas types (`--canvas`)

- `2d` (default) and `webgl`: these set `artkit.renderer` for p5. WebGL runs on SwiftShader, Chromium's software GPU, so heavy shaders render correctly but slowly.
- `svg`: for SVG art (d3 or hand-built). The default still format becomes `.svg`, which writes the page's SVG out as a vector file. `-f pdf` also gives vector output for SVG/DOM art; canvases go into the PDF as raster images.

## Output

| Mode | Formats (`-f`) | Default |
|---|---|---|
| still | `png` `jpg` `webp` `svg` `pdf` | `png` (`svg` with `--canvas svg`) |
| animated | `mp4` (H.264) `webm` (VP9, alpha if transparent) `gif` `mov` (ProRes 422 HQ, or 4444 with alpha) · `png` `jpg` `webp` frame folders | `mp4` |
| custom | `png` `jpg` `webp` `svg` folders · `mp4` `webm` `gif` `mov` (`--out-fps`, default 10) | `png` |

Files go to `./out/<name>-<seed>.<ext>` unless you pass `-o`. Frame folders contain `frame-00001.png` and so on, or `00003-label.png` for labelled captures. `--background transparent` keeps alpha in png/webp/webm/mov/gif.

Other knobs: `--quality` (jpg/webp, default 92), `--crf` (mp4 18 / webm 30, lower is better), `--selector canvas` (capture just that element's box), `--no-loop` (gif), `--fast` (capture JPEG frames instead of PNG for video, about 1.5-2x faster and near-lossless).

`artkit render --help` lists everything.

## Keeping a sketchbook

`artkit capture` renders a sketch just like `artkit render`, then files everything needed to make that exact piece again as a new entry in a separate git repo (your sketchbook) and commits it.

```sh
git init ~/code/github/artkit-sketchbook               # once
export ARTKIT_SKETCHBOOK=~/code/github/artkit-sketchbook  # e.g. in your shell profile
artkit capture flow.js --seed 42 --title "Ember flow" --message "Slower drift, warmer palette"
```

Each entry is a folder named `<date>-<title>` holding:

- the sketch and every local file the page loaded while rendering (shared helpers, images, data), at the same relative paths, so references like `../common/helpers.js` keep working
- `artkit.json`, the recipe: the settings, seed and library list that render used. `artkit render <entry>/artkit.json` renders the piece again
- `preview.png`: the still itself, or one frame of an animation (the last, or the one at `--poster <seconds>`)
- `package.json`, if the sketch imports npm packages, pinned to the versions used. Run `artkit add` in the entry to install them
- a `README.md` with the preview, seed, size and versions

The sketchbook's own `README.md` keeps a newest-first index of entries. Videos and other render outputs stay in `out/` and don't go into the sketchbook.

The wrapper makes the commit on your machine, so it uses your own git identity and settings. The message is `--message`, or one made from the title, seed and size. `--date YYYY-MM-DD` files an entry under an earlier date and dates its commit to match, for adding older work.

Built-in libraries are recorded by version, and rendering a recipe on an artkit that ships different versions prints a warning. Libraries loaded from URLs are recorded but not copied. Without the wrapper, mount the sketchbook into the container yourself, and artkit prints the git command to commit the entry.

## How time works

During a render, `requestAnimationFrame`, `performance.now`, `Date`, `setTimeout` and `setInterval` are all virtual: each frame, artkit advances the clock by exactly `1000/fps` ms, runs due timers and animation-frame callbacks, waits for them to settle, and only then takes the screenshot. That's why output is frame-exact and deterministic. Some things follow from it:

- **Base motion on time** (`millis()`, `deltaTime`, `performance.now()`) and it plays at the same speed at any `--fps`. Motion based on `frameCount` advances one step per output frame, so a sketch written for 60 fps plays at half speed in a 30 fps render.
- CSS animations/transitions, `<video>`, audio and Web Workers are **not** on the virtual clock. Drive those things from JS instead.
- `--clock real` (still/custom only) turns the virtual clock off, for sketches that depend on real time.
- `preview` always runs in real time, like a normal browser.

## Troubleshooting

- **"note: the sketch draws a 800x800 element but the frame is 1080x1080"** means the canvas size is hard-coded. Use `artkit.width/height` (or `windowWidth/windowHeight`), or pass `--size 800x800` or `--selector canvas`.
- **A still captured too early** (e.g. a looping p5 sketch that accumulates over time): use `--at <seconds>`, or call `artkit.done()` when it's finished.
- **"Timed out waiting on …"**: something held the clock too long (a request that never finishes, or a `hold()` that was never released). Raise `--hold-timeout` or fix the hold.
- **The sketch threw an error**: renders stop on uncaught errors by default; `--keep-going` ignores them.
- **Missing fonts**: the image ships DejaVu, Liberation and Noto Color Emoji. Load anything else with `@font-face`/`loadFont()` from the sketch folder.
- `ARTKIT_DEBUG=1` prints stack traces and what the clock is waiting on.
- **A render looks different from preview**: preview uses your own browser, while renders use the image's Chromium. Rebuilding with the full browser (see Setup) rules out the headless shell. `ARTKIT_HEADLESS=shell` or `=new` overrides which headless mode artkit picks for the binary at `CHROME_PATH`.

## Tests

```sh
scripts/test                               # builds artkit:test, then runs everything against it
ARTKIT_IMAGE=rylnd/artkit scripts/test     # or test an image you already have
```

That runs two suites:

- `test/e2e.test.mjs`, inside the image: the real CLI renders small sketches in `test/fixtures/`, and the tests check what comes out. That covers sizes and `--scale`, exact seeds, the virtual clock's frame timing, mp4 and GIF frame counts, transparency, SVG export, both custom triggers, ES-module bundling, p5 1 `preload` and p5 2 async `setup`, sketch errors, capture plus re-rendering its recipe, and the preview server.
- `test/wrapper.sh`, on your machine: `scripts/artkit capture` into a fresh sketchbook repo, checking the commit and that the entry renders the same again.

`npm test` runs the first suite without Docker, against your own Chrome and ffmpeg (set `CHROME_PATH` if Chrome isn't in a standard place). CI runs `scripts/test` on GitHub Actions for every push to `main` and every pull request, on both amd64 and arm64.

## Layout

```
Dockerfile, scripts/artkit      image + host wrapper
scripts/publish                 multi-arch build and push to Docker Hub
scripts/test, test/             end-to-end tests; .github/workflows/ci.yml runs them
bin/artkit.js, src/             CLI (config, page builder + esbuild, server, renderer, ffmpeg, preview, capture)
runtime/clock.js                virtual clock injected into the page
runtime/artkit.js               the artkit API, seeded random, p5 hooks
examples/                       templates for `artkit init`
```

Running it without Docker also works: Node 20+, `npm install`, ffmpeg on the PATH, and `CHROME_PATH` pointing at Chrome. Then `node bin/artkit.js …`.
