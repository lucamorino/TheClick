/**
 * Beat <-> sync-time mapping shared by the server and every client.
 *
 * The metronome timeline is described by a "segment" (constant tempo):
 *
 *   beat(t) = anchorBeat + (t - anchorSyncTime) * bpm / 60
 *
 * where `t` is a time in the synchronised clock (seconds, cf. plugin-sync).
 *
 * When the tempo changes, the new segment starts at `anchorBeat` and the
 * previous segment is kept (`prevSegment`) so that beats lying between "now"
 * and the switch point are still computed with the old tempo.
 */

/**
 * @param {object} values - Values of the `metronome` shared state.
 * @returns {{ current: object, prev: object|null }}
 */
export function getSegments(values) {
  const current = {
    bpm: values.bpm,
    anchorBeat: values.anchorBeat,
    anchorSyncTime: values.anchorSyncTime,
  };

  return { current, prev: values.prevSegment ?? null };
}

/**
 * Sync time at which a given beat occurs.
 */
export function timeAtBeat({ current, prev }, beat) {
  const seg = (prev && beat < current.anchorBeat) ? prev : current;
  return seg.anchorSyncTime + (beat - seg.anchorBeat) * 60 / seg.bpm;
}

/**
 * Beat position (fractional) at a given sync time.
 */
export function beatAtTime({ current, prev }, syncTime) {
  const seg = (prev && syncTime < current.anchorSyncTime) ? prev : current;
  return seg.anchorBeat + (syncTime - seg.anchorSyncTime) * seg.bpm / 60;
}

/**
 * Index (0-based) of an integer beat within its bar.
 *
 * @param {object} values - Values of the `metronome` shared state.
 * @param {number} beat
 */
export function beatInBar({ beatsPerBar, barOriginBeat, prevMetre }, beat) {
  const metre = (prevMetre && beat < barOriginBeat)
    ? prevMetre
    : { beatsPerBar, barOriginBeat };
  const n = Math.round(beat - metre.barOriginBeat);
  return ((n % metre.beatsPerBar) + metre.beatsPerBar) % metre.beatsPerBar;
}
