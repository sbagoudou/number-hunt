/*
 * Number hunt: background music, synthesised live with Web Audio so there are no files to load.
 *
 * A four-bar loop in A minor (Am F C G). It plays calm while a number is being called, gets fuller
 * (melody and drums) while someone searches, and speeds up when the searcher is low on time.
 * The page tells it which of those applies through the getMood callback, read every few milliseconds.
 */
const NumberHuntMusic = (() => {
  const VOLUME = 0.5;
  const TEMPO = 100;
  const TEMPO_LOW_TIME = 132;
  const STEPS = 64; // four bars of sixteenth notes

  // MIDI note numbers
  const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
  const ROOTS = [45, 41, 36, 43];
  const ARPEGGIO = [0, 1, 2, 1, 0, 1, 2, 1];
  // [step in the loop, note]
  const MELODY = [
    [0, 76], [3, 74], [6, 72], [10, 69],
    [16, 72], [19, 69], [22, 65], [26, 69],
    [32, 67], [35, 72], [38, 76], [42, 74],
    [48, 74], [51, 71], [54, 67], [60, 69],
  ];

  const hz = (note) => 440 * Math.pow(2, (note - 69) / 12);

  function create(getMood) {
    let ctx = null;
    let out = null;
    let noise = null;
    let scheduler = 0;
    let stopTimer = 0;
    let step = 0;
    let nextTime = 0;
    let on = false;

    function init() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      ctx = new AudioCtx();
      out = ctx.createGain();
      out.gain.value = 0;
      out.connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate * 0.1, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      return true;
    }

    // a quick attack, then an exponential fade over dur seconds
    function envelope(t, vol, dur) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      g.connect(out);
      return g;
    }

    function tone(type, note, t, dur, vol, lowpass) {
      const osc = ctx.createOscillator();
      const g = envelope(t, vol, dur);
      osc.type = type;
      osc.frequency.value = hz(note);
      if (lowpass) {
        const filter = ctx.createBiquadFilter();
        filter.frequency.value = lowpass;
        osc.connect(filter).connect(g);
      } else {
        osc.connect(g);
      }
      osc.start(t);
      osc.stop(t + dur + 0.05);
    }

    function hat(t, vol) {
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      src.buffer = noise;
      filter.type = 'highpass';
      filter.frequency.value = 7000;
      src.connect(filter).connect(envelope(t, vol, 0.05));
      src.start(t);
      src.stop(t + 0.08);
    }

    function kick(t) {
      const osc = ctx.createOscillator();
      osc.frequency.setValueAtTime(130, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      osc.connect(envelope(t, 0.45, 0.25));
      osc.start(t);
      osc.stop(t + 0.3);
    }

    // everything that sounds on step s of the loop, starting at time t; dt is one sixteenth note
    function playStep(s, t, dt, busy) {
      const bar = s >> 4;
      const i = s & 15;
      const chord = CHORDS[bar];
      if (i % 4 === 0 || i === 10) tone('triangle', ROOTS[bar], t, dt * (i === 10 ? 2 : 3.5), 0.3);
      if (i === 0) for (const note of chord) tone('sine', note, t, dt * 16, 0.045);
      if (i % 2 === 0) tone('square', chord[ARPEGGIO[i >> 1]] + 12, t, dt * 1.5, busy ? 0.035 : 0.025, 1600);
      if (busy) {
        for (const [at, note] of MELODY) if (at === s) tone('triangle', note, t, dt * 3, 0.1, 3200);
        if (i % 2 === 0) hat(t, i % 4 === 2 ? 0.05 : 0.025);
        if (i === 0 || i === 8) kick(t);
      }
    }

    // schedules notes a little ahead of the audio clock, so timer jitter never makes a gap
    function pump() {
      const { busy, low } = getMood();
      const dt = 60 / (low ? TEMPO_LOW_TIME : TEMPO) / 4;
      if (nextTime < ctx.currentTime) nextTime = ctx.currentTime + 0.05;
      while (nextTime < ctx.currentTime + 0.15) {
        playStep(step, nextTime, dt, busy);
        nextTime += dt;
        step = (step + 1) % STEPS;
      }
    }

    function fadeTo(level, seconds) {
      out.gain.cancelScheduledValues(ctx.currentTime);
      out.gain.setTargetAtTime(level, ctx.currentTime, seconds);
    }

    return {
      // Browsers only let sound start from a tap or key press, so call this from one.
      set(value) {
        on = value;
        clearTimeout(stopTimer);
        if (on) {
          if (!ctx && !init()) return;
          ctx.resume();
          fadeTo(VOLUME, 0.15);
          if (!scheduler) {
            step = 0;
            nextTime = 0;
            scheduler = setInterval(pump, 25);
          }
        } else if (ctx) {
          fadeTo(0, 0.08);
          stopTimer = setTimeout(() => {
            clearInterval(scheduler);
            scheduler = 0;
            ctx.suspend();
          }, 500);
        }
      },
      // silence while the tab is hidden, and pick back up when it is visible again
      sleep() {
        if (ctx) ctx.suspend();
      },
      wake() {
        if (on && ctx) ctx.resume();
      },
    };
  }

  return { create };
})();
