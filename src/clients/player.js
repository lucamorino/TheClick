import '@soundworks/helpers/polyfills.js';
import { Client } from '@soundworks/core/client.js';
import { loadConfig, launcher } from '@soundworks/helpers/browser.js';
import pluginPlatformInit from '@soundworks/plugin-platform-init/client.js';
import pluginSync from '@soundworks/plugin-sync/client.js';
import { Scheduler } from '@ircam/sc-scheduling';
import { html, render } from 'lit';
import '@ircam/sc-components/sc-slider.js';
import '@ircam/sc-components/sc-toggle.js';
import '@ircam/sc-components/sc-text.js';

import { getSegments, timeAtBeat, beatAtTime, beatInBar } from '../lib/timeline.js';

// - General documentation: https://soundworks.dev/
// - API documentation:     https://soundworks.dev/api
// - Issue Tracker:         https://github.com/collective-soundworks/soundworks/issues
// - Wizard & Tools:        `npx soundworks`

// Scheduler settings, in seconds. LOOKAHEAD must stay well below the server's
// CHANGE_MARGIN (cf. src/server.js).
const SCHEDULER_PERIOD = 0.025;
const SCHEDULER_LOOKAHEAD = 0.1;
// A rescheduled click moving by less than this (s) is left untouched
const RESCHEDULE_TOLERANCE = 0.003;
// Minimum delay (s) between "now" and a newly scheduled click
const MIN_SCHEDULE_DELAY = 0.005;

const SAMPLES = {
  accent: 'assets/samples/_click_hi.wav',
  beat: 'assets/samples/_click_lo.wav',
};

const STORAGE_KEY = 'theclick:player';

function loadSettings(audioContext) {
  // Default latency compensation from what the browser reports, often
  // incomplete: the musician must refine it by ear (cf. README).
  const reported = (audioContext.outputLatency || audioContext.baseLatency || 0) * 1000;
  const defaults = {
    latencyMs: Math.round(reported),
    volume: 0.8,
    muted: false,
  };

  try {
    return Object.assign(defaults, JSON.parse(localStorage.getItem(STORAGE_KEY)));
  } catch {
    return defaults;
  }
}

function saveSettings(settings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

async function loadSamples(audioContext) {
  const buffers = {};

  for (let [name, url] of Object.entries(SAMPLES)) {
    const response = await fetch(url);
    const arrayBuffer = await response.arrayBuffer();
    buffers[name] = await audioContext.decodeAudioData(arrayBuffer);
  }

  return buffers;
}

async function main($container) {
  const config = loadConfig();
  const client = new Client(config);

  const audioContext = new AudioContext({ latencyHint: 'interactive' });

  client.pluginManager.register('platform-init', pluginPlatformInit, { audioContext });
  // the local clock is the audio clock, so sync time converts directly to
  // `audioContext.currentTime`. Start sync only once the audio context runs.
  client.pluginManager.register('sync', pluginSync, {
    getTimeFunction: () => audioContext.currentTime,
  }, ['platform-init']);

  // cf. https://soundworks.dev/tools/helpers.html#browserlauncher
  launcher.register(client, { initScreensContainer: $container });

  await client.start();

  const sync = await client.pluginManager.get('sync');
  const metronome = await client.stateManager.attach('metronome');
  const buffers = await loadSamples(audioContext);
  const settings = loadSettings(audioContext);

  const output = audioContext.createGain();
  output.gain.value = settings.muted ? 0 : settings.volume;
  output.connect(audioContext.destination);

  let syncReport = sync.getReport();
  sync.onReport(report => {
    syncReport = report;
    renderApp();
  });

  // ---------------------------------------------------------------------------
  // Click engine
  // ---------------------------------------------------------------------------
  // The scheduler runs in the sync timeline, shifted earlier by the latency
  // compensation: a beat due at sync time `t` is emitted at `t - latency` so
  // that it is *heard* at `t`.
  const latency = () => settings.latencyMs / 1000;

  const scheduler = new Scheduler(() => sync.getSyncTime(), {
    period: SCHEDULER_PERIOD,
    lookahead: SCHEDULER_LOOKAHEAD,
    currentTimeToProcessorTimeFunction: syncTime => sync.getLocalTime(syncTime),
  });

  let nextBeat = null;           // next integer beat to schedule
  const pending = new Map();     // beat -> { src, emitTime }
  let visualBeat = { index: -1, inBar: -1 };

  function scheduleClick(beat, emitTime, audioTime) {
    const inBar = beatInBar(metronome.getValues(), beat);

    const src = audioContext.createBufferSource();
    src.buffer = inBar === 0 ? buffers.accent : buffers.beat;
    src.connect(output);
    src.start(audioTime);
    src.onended = () => pending.delete(beat);

    // visual feedback at the (uncompensated) beat time, i.e. when it is heard
    const beatTime = emitTime + latency();
    const delayMs = Math.max(0, (beatTime - sync.getSyncTime()) * 1000);
    const timeoutId = setTimeout(() => {
      visualBeat = { index: beat, inBar };
      renderApp();
    }, delayMs);

    pending.set(beat, { src, emitTime, timeoutId });
  }

  function clickEngine(emitTime, audioTime) {
    scheduleClick(nextBeat, emitTime, audioTime);
    nextBeat += 1;

    return timeAtBeat(getSegments(metronome.getValues()), nextBeat) - latency();
  }

  function cancelPending(fromBeat = -Infinity) {
    for (let [beat, { src, timeoutId }] of pending) {
      if (beat >= fromBeat) {
        clearTimeout(timeoutId);
        src.onended = null;
        src.stop();
        pending.delete(beat);
      }
    }
  }

  // Called on every relevant state update: realigns the click engine on the
  // (possibly new) timeline without duplicating or dropping beats.
  function resync() {
    if (scheduler.has(clickEngine)) {
      scheduler.remove(clickEngine);
    }

    const values = metronome.getValues();

    if (!values.playing) {
      cancelPending();
      nextBeat = null;
      return;
    }

    const segments = getSegments(values);
    const now = sync.getSyncTime();

    // cancel already scheduled clicks whose time moved (e.g. DAW re-anchor)
    let firstInvalid = Infinity;

    for (let [beat, { emitTime }] of pending) {
      const newEmitTime = timeAtBeat(segments, beat) - latency();

      if (Math.abs(newEmitTime - emitTime) > RESCHEDULE_TOLERANCE) {
        firstInvalid = Math.min(firstInvalid, beat);
      }
    }

    cancelPending(firstInvalid);

    if (nextBeat !== null) {
      nextBeat = Math.min(nextBeat, firstInvalid);
    }

    // first beat that can still be emitted in time
    let candidate = Math.ceil(beatAtTime(segments, now + latency() + MIN_SCHEDULE_DELAY) - 1e-9);

    // playback starts at the anchor when there is no previous segment
    if (values.prevSegment === null) {
      candidate = Math.max(candidate, Math.ceil(values.anchorBeat - 1e-9));
    }

    if (nextBeat !== null) {
      // keep the beat numbering unless the timeline jumped (e.g. DAW seek)
      if (Math.abs(nextBeat - candidate) <= 1) {
        candidate = Math.max(candidate, nextBeat);
      } else {
        cancelPending();
      }
    }

    nextBeat = candidate;
    scheduler.add(clickEngine, timeAtBeat(segments, nextBeat) - latency());
  }

  const timelineParams = [
    'playing', 'bpm', 'beatsPerBar', 'barOriginBeat', 'prevMetre',
    'anchorBeat', 'anchorSyncTime', 'prevSegment',
  ];

  metronome.onUpdate(updates => {
    if (timelineParams.some(name => name in updates)) {
      resync();
    }

    renderApp();
  }, true);

  // ---------------------------------------------------------------------------
  // View
  // ---------------------------------------------------------------------------
  function updateSettings(updates) {
    Object.assign(settings, updates);
    saveSettings(settings);
    output.gain.setTargetAtTime(settings.muted ? 0 : settings.volume, audioContext.currentTime, 0.01);
  }

  function renderApp() {
    const values = metronome.getValues();
    const beats = Array.from({ length: values.beatsPerBar }, (_, i) => i);
    const travelMs = syncReport ? (syncReport.travelDuration * 1000).toFixed(1) : '-';

    render(html`
      <div class="simple-layout player">
        <header>
          <h1>${client.config.app.name}</h1>
          <p class="status">
            ${values.playing ? 'playing' : 'stopped'}
            · ${values.bpm.toFixed(1)} bpm
            · ${values.beatsPerBar} beats/bar
            · source: ${values.source}
          </p>
        </header>

        <div class="beats">
          ${beats.map(i => html`
            <div class="beat ${i === 0 ? 'accent' : ''} ${values.playing && visualBeat.inBar === i ? 'active' : ''}">
              ${i + 1}
            </div>
          `)}
        </div>

        <div class="controls">
          <label>
            <span>volume</span>
            <sc-slider
              min="0" max="1"
              .value=${settings.volume}
              @input=${e => updateSettings({ volume: e.detail.value })}
            ></sc-slider>
          </label>
          <label>
            <span>mute (visual only)</span>
            <sc-toggle
              .active=${settings.muted}
              @change=${e => updateSettings({ muted: e.detail.value })}
            ></sc-toggle>
          </label>
          <label>
            <span>latency compensation: ${settings.latencyMs} ms</span>
            <sc-slider
              min="0" max="400" step="1" number-box
              .value=${settings.latencyMs}
              @change=${e => {
                updateSettings({ latencyMs: Math.round(e.detail.value) });
                resync();
                renderApp();
              }}
            ></sc-slider>
          </label>
        </div>

        <p class="sync-infos">
          sync: ${syncReport ? `${syncReport.status} / ${syncReport.connection}` : 'waiting'}
          · round trip ${travelMs} ms
          · output latency reported ${((audioContext.outputLatency || audioContext.baseLatency || 0) * 1000).toFixed(1)} ms
        </p>
      </div>
    `, $container);
  }

  renderApp();
}

// The launcher allows to launch multiple clients in the same browser window
// e.g. `http://127.0.0.1:8000?emulate=10` to run 10 clients side-by-side
launcher.execute(main, {
  numClients: parseInt(new URLSearchParams(window.location.search).get('emulate') || '') || 1,
});
