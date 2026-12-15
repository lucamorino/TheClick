/**
 * Estimates the DAW timeline in the synchronised clock from periodic
 * transport reports (e.g. sent by Max at ~50 Hz).
 *
 * Every report `(beat, bpm)` received at sync time `t` gives an estimate of the
 * sync time of beat 0 under the current tempo:
 *
 *   origin = t - beat * 60 / bpm
 *
 * The delivery path (DAW -> Max -> node.script IPC -> event loop) only adds
 * delay, never advance, so the *smallest* origin over a short window is the
 * least delayed, hence the best, estimate (same reasoning as the
 * lowest-round-trip selection used by the sync algorithm).
 */
export default class DawClock {
  constructor({
    windowSize = 25,          // number of reports kept (~0.5 s at 50 Hz)
    reanchorThreshold = 0.002, // s, re-publish when the estimate moves more
    seekThreshold = 0.05,      // s, larger jumps are treated as a seek
  } = {}) {
    this.windowSize = windowSize;
    this.reanchorThreshold = reanchorThreshold;
    this.seekThreshold = seekThreshold;

    this.window = [];
    this.last = null;      // last report
    this.published = null; // last published origin
  }

  /**
   * @param {number} syncTime - Sync time at which the report was received.
   * @param {object} report
   * @param {boolean} report.playing
   * @param {number} report.bpm
   * @param {number} report.beatsPerBar
   * @param {number} report.beat - Absolute beat position (fractional) since
   *  the start of the song, in the DAW's beat unit.
   * @param {number} report.beatInBar - Position within the current bar, in
   *  beats (fractional, 0-based).
   * @returns {object|null} A `dawReport` to send to the server, or `null` if
   *  nothing needs to be published.
   */
  push(syncTime, { playing, bpm, beatsPerBar, beat, beatInBar }) {
    const last = this.last;
    this.last = { playing, bpm, beatsPerBar, beat, beatInBar };

    const stateChanged = last === null
      || playing !== last.playing
      || bpm !== last.bpm
      || beatsPerBar !== last.beatsPerBar;

    if (!playing) {
      this.window = [];
      this.published = null;
      return stateChanged ? this.#report(syncTime, beat, bpm, beatsPerBar, beatInBar, playing, null) : null;
    }

    const origin = syncTime - beat * 60 / bpm;

    if (stateChanged) {
      this.window = [];
    } else if (this.window.length > 0) {
      const estimate = Math.min(...this.window);
      // the DAW position jumped (seek, loop) -> start a new estimation
      if (Math.abs(origin - estimate) > this.seekThreshold) {
        this.window = [];
      }
    }

    const restarted = this.window.length === 0;

    this.window.push(origin);

    if (this.window.length > this.windowSize) {
      this.window.shift();
    }

    const estimate = Math.min(...this.window);

    if (
      stateChanged
      || restarted
      || this.published === null
      || Math.abs(estimate - this.published) > this.reanchorThreshold
    ) {
      this.published = estimate;
      return this.#report(syncTime, beat, bpm, beatsPerBar, beatInBar, playing, estimate);
    }

    return null;
  }

  #report(syncTime, beat, bpm, beatsPerBar, beatInBar, playing, origin) {
    // anchor on the current integer beat to keep numbers small
    const anchorBeat = Math.floor(beat);
    const anchorSyncTime = origin === null
      ? syncTime
      : origin + anchorBeat * 60 / bpm;

    return {
      playing,
      bpm,
      beatsPerBar,
      anchorBeat,
      anchorSyncTime,
      barOriginBeat: Math.round(beat - beatInBar),
    };
  }
}
