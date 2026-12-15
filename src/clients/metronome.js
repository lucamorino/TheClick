import '@soundworks/helpers/polyfills.js';
import { Client } from '@soundworks/core/client.js';
import { loadConfig } from '@soundworks/helpers/node.js';
import pluginSync from '@soundworks/plugin-sync/client.js';
import Max from 'max-api';

import DawClock from '../lib/daw-clock.js';

// - General documentation: https://soundworks.dev/
// - API documentation:     https://soundworks.dev/api
// - Issue Tracker:         https://github.com/collective-soundworks/soundworks/issues
// - Wizard & Tools:        `npx soundworks`

/**
 * DAW bridge.
 *
 * Warning: This client is meant to run within a Max node.script object
 * - https://docs.cycling74.com/reference/node.script/
 * - https://docs.cycling74.com/apiref/nodeformax/
 *
 * Expected message from the patch, sent periodically (e.g. every 20 ms) and on
 * every transport change:
 *
 *   daw <playing 0|1> <bpm> <beatsPerBar> <beat> <beatInBar>
 *
 * - `beat`: absolute position since the start of the song, in beats
 *   (fractional), e.g. `ticks / 480` from Max's `[transport]` object.
 * - `beatInBar`: position within the current bar, in beats (fractional,
 *   0-based), e.g. `(beats - 1) + units / resolution` from `[transport]`.
 */

const ENV = 'default';
const config = loadConfig(ENV, import.meta.url);
const client = new Client(config);

client.pluginManager.register('sync', pluginSync);

await client.start();

const sync = await client.pluginManager.get('sync');
const metronome = await client.stateManager.attach('metronome');
const dawClock = new DawClock();

Max.addHandler('daw', (playing, bpm, beatsPerBar, beat, beatInBar) => {
  // timestamp first, everything else adds delay
  const syncTime = sync.getSyncTime();

  if (!(bpm > 0) || !Number.isFinite(beat)) {
    return;
  }

  const report = dawClock.push(syncTime, {
    playing: !!playing,
    bpm,
    beatsPerBar: Math.max(1, Math.round(beatsPerBar)),
    beat,
    beatInBar: Number.isFinite(beatInBar) ? beatInBar : 0,
  });

  if (report !== null) {
    metronome.set({ dawReport: report });
  }
});

metronome.onUpdate(updates => {
  if ('source' in updates) {
    Max.outlet('source', updates.source);
  }
}, true);

Max.outlet('running', 1);
console.log(`${client.config.app.name}: DAW bridge connected`);
