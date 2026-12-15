/**
 * Description of the `metronome` shared state class (owned by the server).
 *
 * Clients never compute the timeline themselves from the raw commands: they
 * send commands (`play`, `stop`, `bpm`, `dawReport`, ...) and the server update
 * hook (cf. `src/server.js`) turns them into a timeline segment
 * (`anchorBeat`, `anchorSyncTime`, `bpm`, `prevSegment`) that every player
 * extrapolates locally.
 */
export default {
  // where the master clock comes from
  source: {
    type: 'enum',
    list: ['internal', 'daw'],
    default: 'internal',
  },
  playing: {
    type: 'boolean',
    default: false,
  },
  bpm: {
    type: 'float',
    default: 120,
    min: 20,
    max: 400,
  },
  beatsPerBar: {
    type: 'integer',
    default: 4,
    min: 1,
    max: 16,
  },
  // integer beat on which a bar starts (accent reference)
  barOriginBeat: {
    type: 'float',
    default: 0,
  },
  // previous metre `{ beatsPerBar, barOriginBeat }`, valid for beats lower
  // than `barOriginBeat`
  prevMetre: {
    type: 'any',
    default: null,
    nullable: true,
  },
  // current timeline segment, cf. `src/lib/timeline.js`
  anchorBeat: {
    type: 'float',
    default: 0,
  },
  anchorSyncTime: {
    type: 'float',
    default: 0,
  },
  // previous segment `{ bpm, anchorBeat, anchorSyncTime }`, valid for beats
  // lower than `anchorBeat`
  prevSegment: {
    type: 'any',
    default: null,
    nullable: true,
  },
  // global offset applied to DAW anchors, in ms (positive = clicks later),
  // compensates the DAW -> Max -> node path and the DAW output latency
  dawOffsetMs: {
    type: 'float',
    default: 0,
    min: -500,
    max: 500,
  },
  // is the Max / DAW bridge client connected
  dawBridgeConnected: {
    type: 'boolean',
    default: false,
  },

  // --- commands -------------------------------------------------------------
  play: {
    type: 'boolean',
    event: true,
  },
  stop: {
    type: 'boolean',
    event: true,
  },
  // sent by the DAW bridge (`metronome` client):
  // `{ playing, bpm, beatsPerBar, anchorBeat, anchorSyncTime, barOriginBeat }`
  dawReport: {
    type: 'any',
    event: true,
  },
};
