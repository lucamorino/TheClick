# `TheClick`

A shared metronome for ensembles: every musician's device plays the same click, synchronised on a common clock (`@soundworks/plugin-sync`), with an optional DAW (Ableton Live, Reaper) as master clock.

> **Status: first draft.** Tested in headless Chromium only. See [Open points](#open-points).

## Clients

| Role | Runtime | URL | Purpose |
|---|---|---|---|
| `player` | browser | `/` | Musician device: click, beat display, volume, per-device latency compensation |
| `controller` | browser | `/controller` | Master clock selection, play / stop, tempo, metre, DAW offset |
| `metronome` | node (in Max `node.script`) | — | DAW bridge: turns DAW transport reports into the shared timeline |

## How it works

- The server owns a single `metronome` shared state (`src/lib/metronome-state.js`). Clients send commands (`play`, `stop`, `bpm`, `beatsPerBar`, `dawReport`), and a server update hook (`src/server.js`) turns them into a **timeline segment**: `beat(t) = anchorBeat + (t − anchorSyncTime) · bpm / 60`, with `t` in the synchronised clock (`src/lib/timeline.js`).
- No per-beat messages are sent. Each player extrapolates the beat grid itself and schedules the clicks with a look-ahead scheduler (`@ircam/sc-scheduling`) on its audio clock.
- **Internal clock**:
  - Playback starts 0.5 s after `play`.
  - Tempo changes take effect on the first beat at least 0.3 s ahead.
  - Metre changes take effect on the first bar line at least 0.3 s ahead.
  - All devices therefore switch on the same beat.
- **DAW clock**: the `metronome` client timestamps each transport report from Max with the sync clock. It estimates the DAW timeline using the least-delayed report over a sliding window (`src/lib/daw-clock.js`), and re-publishes an anchor only when the tempo, play state or metre changes, or the estimate moves by more than 2 ms.
- Clicks: `public/assets/samples/_click_hi.wav` on the downbeat, `_click_lo.wav` on the other beats.

## Usage

```bash
npm install
npm run dev
```

- Musicians open `http://<server-ip>:8000/` and tap to start the audio.
  - Connect **a few seconds before playing**: the clock sync needs ~5–10 s to settle (the status line shows `sync`).
- The conductor or engineer opens `http://<server-ip>:8000/controller`.

### Latency compensation (per device)

Each player has a *latency compensation* slider (ms, stored in the browser). Clicks are emitted that much earlier, so that they are *heard* on the beat. The default is the browser's reported `outputLatency` / `baseLatency`, which is often incomplete. Refine it by ear against a reference device, or record several devices with one microphone. Do not use Bluetooth headphones: they add 100–300 ms of variable latency.

### DAW as master clock

1. Open `node-metronome.maxpat` in Max (Max for Live device in Live, or standalone Max alongside Reaper) and send `script start` to the `node.script` object.
2. Send the bridge this message periodically (~every 20 ms) and on every transport change:

   ```
   daw <playing 0|1> <bpm> <beatsPerBar> <beat> <beatInBar>
   ```

   - `beat`: absolute position in beats since the song start (fractional), e.g. `ticks / 480` from `[transport]`.
   - `beatInBar`: position within the bar in beats (0-based, fractional), e.g. `(beats − 1) + units / resolution` from `[transport]`.
3. In the controller, select `daw` as master clock. Adjust *DAW offset* until the phones' clicks line up with the DAW's audio output.

## Open points

- **Max patch not updated yet**: `node-metronome.maxpat` still contains the template's `hello` test. The `[transport]` → `daw …` message chain (Max for Live), and a MIDI clock / SPP source for Reaper, remain to be built.
- **Unverified in Max**: `node-metronome.js` now resolves the app root from `import.meta.url`. This relies on Max's `node.script` honouring `"type": "module"`.
- **Reaper**: there is no direct path yet (no native Ableton Link as far as I know). Options are MIDI clock + SPP into Max, or Reaper's OSC output for state only.
- **DAW tempo ramps**: every tempo change restarts the estimation window, so continuous ramps are tracked with ~1 report of jitter (a few ms).
- **DAW start**: the first beat after the DAW starts may be late or skipped, because the report reaches the phones after that beat has started. A count-in in the DAW avoids this.
- **Time signatures**: the beat unit is the DAW's beat. Denominators other than 4 have not been considered.
- **Validation on real devices** (iOS / Android, venue Wi-Fi) is still to be done. Measured so far, headless Chromium on one machine:
  - devices within ≤ 0.8 ms of each other once sync has settled;
  - ~10 ms jumps during the first seconds of sync.

---

Thanks for using soundworks!

## Links / Resources

- [General Documentation / Tutorials](https://soundworks.dev/)
- [API](https://soundworks.dev/api)
- [Examples](https://github.com/collective-soundworks/soundworks-examples)
- [Issue Tracker](https://github.com/collective-soundworks/soundworks/issues)
- [Working with Max/MSP](https://github.com/collective-soundworks/soundworks-max)

## Soundworks wizard

The soundworks wizard is a interactive command line tool that gives you access to a bunch of high-level routines, such as:

- Create and configure new clients
- Install / uninstall plugins and related libraries
- Find some documentation
- Create environment config files
- etc.

```bash
npx soundworks
```

## Available npm scripts

### `npm run dev`

Launch the application in development mode. Watch file system, compile and/or bundle files on change, and restart the server when needed.

### `npm run build`

Build the application. Compile and bundle the sources without launching the server.

### `npm run start`

Launch the server without building the application. Basically a shortcut for `node ./.build/server/index.js`.

### `npm run watch [name]` _(node clients only)_

Launch the `[name]` client and restart when the sources are updated. 

For example, if you are developing an application with a node client, you should run the `dev` script (to build the sources and start the server) in one terminal:

```bash
npm run dev
```

And launch and watch the node client(s) (e.g. called `thing`) in another terminal. The client will automatically restart when the sources are re-compiled by the `dev` script:

```bash
npm run watch thing
```

## Configuring the build

Browser clients are compiled using [swc](https://swc.rs/). By default, builds are made with the `es2022` target which supports a number of modern JavaScript features.

If you need to support older browsers, you can configure the build in the `.swcrc` file (cf. [https://swc.rs/docs/configuration/swcrc](https://swc.rs/docs/configuration/swcrc))

## Environment variables

### `ENV`

Define which environment config file should be used to run the application. Environment config files are located in the `/config` directory, are prefixed with `env-`. 

For example, given the following config files:

```
├─ config
│  ├─ env-default.json
│  └─ env-prod.json   
```

To start the server the `/config/env-prod.js` configuration file, you should run:

```bash
ENV=prod npm run start
``` 

If no `env` file is found, the application will generate a default config suitable for most development uses.

### `PORT`

Override the port defined in the config file. 

For example, to launch the server on port `3000` whatever the `port` value defined in the default configuration file, you should run:

```bash
PORT=3000 npm run start
```

## Emulating clients

In development it can be convenient to emulate several clients in the same browser window or same terminal

### Browsers clients

To emulate several browser clients in the same window, just append the query parameter `?emulate=[num_clients]` to the URL. For example to launch 10 clients side by side in the same window, you should run:

```
http://127.0.0.1:8000?emulate=10
```

### Node clients

To emulate several node clients in the same terminal, you can use the `EMULATE=[num_clients]` environment variable. For example to launch 10 clients in parallel from the same terminal, you should run:

```bash
EMULATE=10 npm run watch thing
```

## Credits

[soundworks](https://soundworks.dev) is developed by the ISMM team at Ircam

## License

[BSD-3-Clause](./LICENSE)
