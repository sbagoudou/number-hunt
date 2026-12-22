/*
 * Number hunt: sound. Background music and sound effects, all synthesised live with Web Audio so
 * there are no files to load. They share one audio context and have separate volume controls.
 *
 * The music is a four-bar loop in A minor (Am F C G). It plays calm while a number is being called,
 * gets fuller (melody and drums) while someone searches, and speeds up when the searcher is low on
 * time. The page tells it which of those applies through the getMood callback.
 *
 * Browsers only let sound start from a tap or key press, so the first setMusic(true) or play() call
 * should come from one.
 */
const NumberHuntAudio = (() => {
  const MUSIC_VOLUME = 0.5;
  const EFFECTS_VOLUME = 0.7;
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
    let musicOut = null;
    let effectsOut = null;
    let noise = null;
    let scheduler = 0;
    let stopTimer = 0;
    let step = 0;
    let nextTime = 0;
    let musicOn = false;
    let effectsOn = true;

    function ready() {
      if (ctx) return true;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      ctx = new AudioCtx();
      const master = ctx.createDynamicsCompressor();
      master.connect(ctx.destination);
      musicOut = ctx.createGain();
      musicOut.gain.value = 0;
      musicOut.connect(master);
      effectsOut = ctx.createGain();
      effectsOut.gain.value = EFFECTS_VOLUME;
      effectsOut.connect(master);
      noise = ctx.createBuffer(1, ctx.sampleRate * 0.1, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      return true;
    }

    // --- building blocks ---

    // a quick attack, then an exponential fade over dur seconds
    function envelope(t, vol, dur, dest) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      g.connect(dest);
      return g;
    }

    // one note; `glideTo` slides the pitch to another note over the note's length
    function tone({ type = 'sine', note, glideTo, t, dur, vol, lowpass, dest = musicOut }) {
      const osc = ctx.createOscillator();
      const g = envelope(t, vol, dur, dest);
      osc.type = type;
      osc.frequency.setValueAtTime(hz(note), t);
      if (glideTo !== undefined) osc.frequency.exponentialRampToValueAtTime(hz(glideTo), t + dur);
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
      src.connect(filter).connect(envelope(t, vol, 0.05, musicOut));
      src.start(t);
      src.stop(t + 0.08);
    }

    // --- music ---

    // everything that sounds on step s of the loop, starting at time t; dt is one sixteenth note
    function playStep(s, t, dt, busy) {
      const bar = s >> 4;
      const i = s & 15;
      const chord = CHORDS[bar];
      if (i % 4 === 0 || i === 10) {
        tone({ type: 'triangle', note: ROOTS[bar], t, dur: dt * (i === 10 ? 2 : 3.5), vol: 0.3 });
      }
      if (i === 0) for (const note of chord) tone({ note, t, dur: dt * 16, vol: 0.045 });
      if (i % 2 === 0) {
        tone({ type: 'square', note: chord[ARPEGGIO[i >> 1]] + 12, t, dur: dt * 1.5, vol: busy ? 0.035 : 0.025, lowpass: 1600 });
      }
      if (busy) {
        for (const [at, note] of MELODY) {
          if (at === s) tone({ type: 'triangle', note, t, dur: dt * 3, vol: 0.1, lowpass: 3200 });
        }
        if (i % 2 === 0) hat(t, i % 4 === 2 ? 0.05 : 0.025);
        // kick drum: a fast pitch drop
        if (i === 0 || i === 8) tone({ note: 48, glideTo: 28, t, dur: 0.25, vol: 0.45 });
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

    function fadeMusic(level, seconds) {
      musicOut.gain.cancelScheduledValues(ctx.currentTime);
      musicOut.gain.setTargetAtTime(level, ctx.currentTime, seconds);
    }

    // --- sound effects ---

    const EFFECTS = {
      // a find: two quick rising notes
      find(t) {
        tone({ type: 'triangle', note: 84, t, dur: 0.12, vol: 0.3, dest: effectsOut });
        tone({ type: 'triangle', note: 88, t: t + 0.07, dur: 0.2, vol: 0.3, dest: effectsOut });
      },
      // a wrong tap: a low falling buzz
      wrong(t) {
        tone({ type: 'sawtooth', note: 53, glideTo: 41, t, dur: 0.22, vol: 0.22, lowpass: 900, dest: effectsOut });
      },
      // the countdown in a seeker's last ten seconds
      tick(t) {
        tone({ note: 96, t, dur: 0.05, vol: 0.14, dest: effectsOut });
      },
      // a search starts
      start(t) {
        tone({ note: 76, t, dur: 0.1, vol: 0.2, dest: effectsOut });
        tone({ note: 83, t: t + 0.05, dur: 0.14, vol: 0.2, dest: effectsOut });
      },
      // a keypad press
      key(t) {
        tone({ note: 79, t, dur: 0.035, vol: 0.1, dest: effectsOut });
      },
      // the game is over
      end(t) {
        [72, 76, 79, 84].forEach((note, i) =>
          tone({ type: 'triangle', note, t: t + i * 0.09, dur: 0.4, vol: 0.24, dest: effectsOut })
        );
      },
    };

    return {
      setMusic(on) {
        musicOn = on;
        clearTimeout(stopTimer);
        if (on) {
          if (!ready()) return;
          ctx.resume();
          fadeMusic(MUSIC_VOLUME, 0.15);
          if (!scheduler) {
            step = 0;
            nextTime = 0;
            scheduler = setInterval(pump, 25);
          }
        } else if (ctx) {
          fadeMusic(0, 0.08);
          stopTimer = setTimeout(() => {
            clearInterval(scheduler);
            scheduler = 0;
          }, 500);
        }
      },
      setEffects(on) {
        effectsOn = on;
      },
      play(name) {
        if (!effectsOn || !EFFECTS[name] || !ready()) return;
        ctx.resume();
        EFFECTS[name](ctx.currentTime + 0.01);
      },
      // silence while the tab is hidden, and pick back up when it is visible again
      sleep() {
        if (ctx) ctx.suspend();
      },
      wake() {
        if (ctx && (musicOn || effectsOn)) ctx.resume();
      },
    };
  }

  return { create };
})();
