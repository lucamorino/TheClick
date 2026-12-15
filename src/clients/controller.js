import '@soundworks/helpers/polyfills.js';
import { Client } from '@soundworks/core/client.js';
import { loadConfig, launcher } from '@soundworks/helpers/browser.js';
import { html, render } from 'lit';
import '@ircam/sc-components/sc-transport.js';
import '@ircam/sc-components/sc-number.js';
import '@ircam/sc-components/sc-radio.js';
import '@ircam/sc-components/sc-tap-tempo.js';

// Conductor / sound engineer interface: chooses the master clock and, in
// `internal` mode, drives play / stop / tempo / metre.

async function main($container) {
  const config = loadConfig();
  const client = new Client(config);

  // cf. https://soundworks.dev/tools/helpers.html#browserlauncher
  launcher.register(client, { initScreensContainer: $container });

  await client.start();

  const metronome = await client.stateManager.attach('metronome');
  metronome.onUpdate(() => renderApp(), true);

  function renderApp() {
    const values = metronome.getValues();
    const internal = values.source === 'internal';

    render(html`
      <div class="controller-layout">
        <header>
          <h1>${client.config.app.name} | controller</h1>
        </header>
        <section class="controller">
          <label>
            <span>master clock</span>
            <sc-radio
              .options=${['internal', 'daw']}
              .value=${values.source}
              @change=${e => metronome.set({ source: e.detail.value })}
            ></sc-radio>
          </label>
          <p class="hint">
            DAW bridge: ${values.dawBridgeConnected ? 'connected' : 'not connected'}
          </p>

          <label>
            <span>transport</span>
            <sc-transport
              .buttons=${['play', 'stop']}
              .value=${values.playing ? 'play' : 'stop'}
              ?disabled=${!internal}
              @change=${e => metronome.set({ [e.detail.value]: true })}
            ></sc-transport>
          </label>

          <label>
            <span>bpm</span>
            <sc-number
              min="20" max="400"
              .value=${values.bpm}
              ?readonly=${!internal}
              @change=${e => metronome.set({ bpm: e.detail.value })}
            ></sc-number>
            <sc-tap-tempo
              ?disabled=${!internal}
              @change=${e => metronome.set({ bpm: Math.round(e.detail.value) })}
            ></sc-tap-tempo>
          </label>

          <label>
            <span>beats per bar</span>
            <sc-number
              min="1" max="16" integer
              .value=${values.beatsPerBar}
              ?readonly=${!internal}
              @change=${e => metronome.set({ beatsPerBar: e.detail.value })}
            ></sc-number>
          </label>

          <label>
            <span>DAW offset (ms, + = later)</span>
            <sc-number
              min="-500" max="500"
              .value=${values.dawOffsetMs}
              ?readonly=${internal}
              @change=${e => metronome.set({ dawOffsetMs: e.detail.value })}
            ></sc-number>
          </label>
        </section>
      </div>
    `, $container);
  }

  renderApp();
}

launcher.execute(main, {
  numClients: parseInt(new URLSearchParams(window.location.search).get('emulate') || '') || 1,
});
