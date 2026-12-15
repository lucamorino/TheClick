import '@soundworks/helpers/polyfills.js';
import '@soundworks/helpers/catch-unhandled-errors.js';
import { Server } from '@soundworks/core/server.js';
import { loadConfig, configureHttpRouter } from '@soundworks/helpers/server.js';
import pluginSync from '@soundworks/plugin-sync/server.js';
import pluginPlatformInit from '@soundworks/plugin-platform-init/server.js';

import metronomeDescription from './lib/metronome-state.js';
import { getSegments, timeAtBeat, beatAtTime } from './lib/timeline.js';

// Delay between a `play` command and the first beat, in seconds. Leaves time
// for the state to reach every client before beat 0 must be scheduled.
const START_DELAY = 0.5;
// Minimum delay before an internal tempo / metre change takes effect, in
// seconds. Must exceed the players' scheduler lookahead plus network latency.
const CHANGE_MARGIN = 0.3;

// - General documentation: https://soundworks.dev/
// - API documentation:     https://soundworks.dev/api
// - Issue Tracker:         https://github.com/collective-soundworks/soundworks/issues
// - Wizard & Tools:        `npx soundworks`

const config = loadConfig(process.env.ENV, import.meta.url);

console.log(`
--------------------------------------------------------
- launching "${config.app.name}" in "${process.env.ENV || 'default'}" environment
- [pid: ${process.pid}]
--------------------------------------------------------
`);

const server = new Server(config);
configureHttpRouter(server);

// The server clock is the master clock of the synchronised timeline
server.pluginManager.register('sync', pluginSync);
server.pluginManager.register('platform-init', pluginPlatformInit);

server.stateManager.defineClass('metronome', metronomeDescription);

// Turn commands into timeline segments, cf. `src/lib/timeline.js`
server.stateManager.registerUpdateHook('metronome', async (updates, values) => {
  const out = await processCommands(updates, values);
  // An empty update would leave the requester's `set()` pending forever:
  // abort explicitly instead (the requester receives the current values).
  return Object.keys(out).length > 0 ? out : null;
});

async function processCommands(updates, values) {
  const sync = await server.pluginManager.get('sync');
  const now = sync.getSyncTime();
  const segments = getSegments(values);
  const { play, stop, dawReport, ...rest } = updates;
  const out = { ...rest };

  // switching source always stops the metronome
  if ('source' in updates && updates.source !== values.source) {
    // the timeline is reset; in DAW mode, tempo and metre come from the DAW
    // reports only
    const ignored = ['anchorBeat', 'anchorSyncTime', 'barOriginBeat'];

    if (updates.source === 'daw') {
      ignored.push('bpm', 'beatsPerBar');
    }

    ignored.forEach(name => delete out[name]);

    return { ...out, playing: false, prevSegment: null, prevMetre: null };
  }

  const source = values.source;

  // --- DAW master clock ------------------------------------------------------
  if (source === 'daw') {
    // tempo, metre and play state are driven by the DAW only
    delete out.bpm;
    delete out.beatsPerBar;

    if (dawReport) {
      const offset = values.dawOffsetMs / 1000;
      const anchorSyncTime = dawReport.anchorSyncTime + offset;

      if (dawReport.playing && values.playing && dawReport.bpm !== values.bpm) {
        // keep the old segment for beats already announced with the old tempo
        out.prevSegment = segments.current;
      } else if (!values.playing) {
        out.prevSegment = null;
      }

      Object.assign(out, {
        prevMetre: null,
        playing: dawReport.playing,
        bpm: dawReport.bpm,
        beatsPerBar: dawReport.beatsPerBar,
        barOriginBeat: dawReport.barOriginBeat,
        anchorBeat: dawReport.anchorBeat,
        anchorSyncTime,
      });
    }

    if ('dawOffsetMs' in updates && values.playing) {
      // shift the current anchor by the offset difference
      const delta = (updates.dawOffsetMs - values.dawOffsetMs) / 1000;
      out.anchorSyncTime = values.anchorSyncTime + delta;
      out.prevSegment = null;
    }

    return out;
  }

  // --- internal master clock -------------------------------------------------
  delete out.anchorBeat;
  delete out.anchorSyncTime;
  delete out.barOriginBeat;
  delete out.prevSegment;
  delete out.prevMetre;
  delete out.playing;

  if (play && !values.playing) {
    return {
      ...out,
      playing: true,
      anchorBeat: 0,
      anchorSyncTime: now + START_DELAY,
      barOriginBeat: 0,
      prevSegment: null,
      prevMetre: null,
    };
  }

  if (stop && values.playing) {
    return { ...out, playing: false, prevSegment: null, prevMetre: null };
  }

  if (!values.playing) {
    return out;
  }

  // While playing, a tempo change takes effect on the first beat after
  // `now + CHANGE_MARGIN`, a metre change on the first bar line after it, so
  // that every client applies them on the same beat.
  const tempoChanged = 'bpm' in updates && updates.bpm !== values.bpm;
  const metreChanged = 'beatsPerBar' in updates && updates.beatsPerBar !== values.beatsPerBar;

  if (tempoChanged || metreChanged) {
    const switchBeat = Math.ceil(beatAtTime(segments, now + CHANGE_MARGIN));
    const switchTime = timeAtBeat(segments, switchBeat);

    if (tempoChanged) {
      out.prevSegment = segments.current;
      out.anchorBeat = switchBeat;
      out.anchorSyncTime = switchTime;
    }

    if (metreChanged) {
      const { barOriginBeat, beatsPerBar } = values;
      const barsElapsed = Math.ceil((switchBeat - barOriginBeat) / beatsPerBar);
      out.barOriginBeat = barOriginBeat + barsElapsed * beatsPerBar;
      out.prevMetre = { beatsPerBar, barOriginBeat };
    }
  }

  return out;
}

await server.start();

// Track the DAW bridge (Max `metronome` client)
const metronome = await server.stateManager.create('metronome');

server.onClientConnect(client => {
  if (client.role === 'metronome') {
    metronome.set({ dawBridgeConnected: true });
  }
});

server.onClientDisconnect(client => {
  if (client.role === 'metronome') {
    metronome.set({ dawBridgeConnected: false });

    if (metronome.get('source') === 'daw') {
      metronome.set({ dawReport: { ...metronome.getValues(), playing: false } });
    }
  }
});

