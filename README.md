# Slappy

Up to four people sit around a table and fling stretchy, sticky toy hands at paper money. Slap a bill, drag it back to your
mat, and rob the piles of everybody else. The first to $100 wins, or whoever has most after five minutes.

It runs in the browser. The physics, rules, bots and sounds are written in [Blood](https://github.com/anomalyco/blood) and
run as one WebAssembly module; the picture is drawn with WebGPU.

## How to play

| Do this | and |
|---|---|
| Hold the button and circle the mouse | the hand whirls on its cord |
| Let go when the hand flies at the money | it slaps down and sticks |
| Pull the mouse back | the bill comes along, if the grip holds |
| Hold the button while stuck | the hand peels off |

The game keeps the mouse while you play. Escape gives it back, and pauses a match against bots.

Bills are dealt one after another and grow from $1 to $50. A bill on a mat counts for its owner until somebody drags it off
again. When time runs out on a tie, play goes on until somebody is ahead.

Bots fill the empty seats. **Host a room** gives a code of four letters and a link for up to three others, who can also join
in the middle of a match. A bot takes over for anyone who leaves; the match ends when the host does.

You need a browser with WebGPU: a current Chrome, Edge or Safari.

## Run it with Docker

The image holds the finished game, so build that first (see below).

```
node tools/build.mjs
docker build -t slappy-hands .
docker run --rm -p 8080:8080 slappy-hands
```

or `docker compose up --build` in place of the last two. Then open http://localhost:8080/.

**Guests need HTTPS.** Browsers allow WebGPU only on `localhost` and on pages served over HTTPS. To play with others, put the
container behind something that adds HTTPS and passes WebSockets on, such as Caddy:

```
slappy.example.com {
	reverse_proxy localhost:8080
}
```

| Variable | Default | |
|---|---|---|
| `PORT` | `8080` | where the server listens |
| `HOST` | `0.0.0.0` | the address it listens on |
| `BASE_PATH` | | where the game lies on its site, such as `/slappy-hands`, behind a proxy that doesn't strip the path |
| `ICE_SERVERS` | `[]` | a JSON list of STUN or TURN servers for `RTCPeerConnection` |

The browsers of a room talk to each other directly where they can. Otherwise everything goes through the server, so rooms work
without any STUN or TURN server. `/health` answers `ok`.

## What you need to build it

- Node 22 or newer
- Blood, exactly the version in `tools/blood-version`. It is looked for in `~/.local/blood-<version>/bin`, then in the usual
  places; `BLOOD` can name the program.
- LLVM 23 (`clang` and `wasm-ld`), or `BLOOD_CC` and `BLOOD_WASM_LD`
- Chrome, only for the tests that look at the page

```
npm install
node tools/build.mjs        # makes web/slappy.wasm and web/gen/
npm start                   # http://localhost:8080/
```

| Script | |
|---|---|
| `node tools/test.mjs` | everything below that can fail: Blood's checks and tests, bot matches, a room, live play. `--quick` skips Chrome |
| `node tools/match.mjs 48 1` | 48 matches between bots of level 1, and how they went |
| `node tools/online.mjs` | a room of four pages, one of them on a bad line, compared step by step |
| `node tools/play.mjs` | plays with a real mouse; checks sound, results and frame times |
| `node tools/grab.mjs` | how often slaps that are aimed or timed badly still bring a bill home |
| `node tools/shots.mjs` | pictures of fixed scenes, into `captures/` |

`?tune` on the page's address shows sliders for the physics.

## How it works

```
src/soft/    the physics: gel hands, elastic cords, paper, and the stickiness between them
src/game/    table, bills, piles, score, clock
src/bot/     bots, which move the same mouse and button as a person
src/synth/   the sounds
src/abi.blood   all that the page can call
web/         the page; sim.js runs the module in a worker, gpu/ draws
server/      serves the page and connects rooms
tools/       build, tests, pictures
```

- **Physics.** Everything is solved together with XPBD, 60 steps a second of 12 parts each. A hand is a cage of 198 points in
  405 tetrahedra that keeps its volume, so it bulges when it lands and thins when it is pulled. Where it touches something,
  bonds form that hold well against sliding and badly against lifting, and break one at a time; peeling, slipping and
  tug-of-war follow from that. Two things are not physics: a throw bends toward a bill it would nearly hit, more for
  people than for bots (`TUNE_AIM`; 0 turns it off), and a bill you have won slides onto your pile by itself.
- **Picture.** The gel colors light by how far it goes through it, scatters it inside, bends what is behind it, and gathers
  sunlight into caustics on the table.
- **Rooms.** The physics gives the same result in every browser, so only the mouse and button of each player travel. Pages
  compare a checksum every second, and one that has come apart gets the whole match sent again.
