/*
 * Number hunt: game rules.
 *
 * Plain functions over plain data, with no DOM access, so the rules can be tested in Node
 * (tests/core.test.js). In the page this classic script defines the global NumberHuntCore;
 * in Node the same object comes from module.exports.
 *
 * Two modes:
 *   duo   two players. game.turn is the caller and the other player is the seeker; whoever finds
 *         a number calls next. With `verify` on, the caller types the number in, so the game knows
 *         what to look for and can refuse wrong taps.
 *   solo  one player. The game calls random numbers and a stopwatch counts up.
 *
 * Game stages (game.phase):
 *   call    duo: the caller picks a number (says it, or types it in with verify on); no clock runs.
 *           solo: waiting for the player to start.
 *   search  the seeker hunts for the number; their clock runs
 *   pause   on hold
 *   over    a clock ran out or the board is cleared
 * Only the functions below change game.phase.
 */
const NumberHuntCore = (() => {
  const LIMITS = {
    count: [2, 250],
    value: [-99999, 99999],
    secs: [5, 3600],
    penalty: [0, 30],
    nameLength: 16,
  };

  const MODES = ['duo', 'solo'];

  /*
   * Difficulty levels.
   *   fonts           'readable' limits the board to the clearer fonts (the page says which those are)
   *   maxTilt         the largest rotation in degrees, when tilting is on
   *   lookalikeShare  the part of the board filled with groups of easily confused numbers
   */
  const LEVELS = {
    easy: { fonts: 'readable', maxTilt: 12, lookalikeShare: 0 },
    normal: { fonts: 'all', maxTilt: 28, lookalikeShare: 0 },
    hard: { fonts: 'all', maxTilt: 28, lookalikeShare: 0.7 },
  };

  const DEFAULTS = Object.freeze({
    mode: 'duo',
    level: 'normal',
    p1: 'Player 1',
    p2: 'Player 2',
    count: 50,
    min: 0,
    max: 99,
    timer: true,
    secs: 60,
    verify: false, // duo: the caller types the number and wrong taps are refused
    penalty: 3, // seconds lost (duo, timer on) or added (solo) per wrong tap
    tilt: true,
    speak: true, // solo: say each number out loud
    sfx: true,
    music: false,
  });

  // the clock warning, the countdown ticks and the faster music start below this
  const LOW_TIME_MS = 10000;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function shuffle(list, rand) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  // --- settings ---

  // Settings arrive from the form, from localStorage written by an older version, or from a hand edit,
  // so every field is checked and anything unusable falls back to its default.
  function sanitizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const int = (v, fallback) => {
      if (v === '' || v === null || v === undefined || typeof v === 'boolean') return fallback;
      const n = Math.round(Number(v));
      return Number.isFinite(n) ? n : fallback;
    };
    const text = (v, fallback) =>
      typeof v === 'string' && v.trim() ? v.trim().slice(0, LIMITS.nameLength) : fallback;
    const flag = (v, fallback) => (typeof v === 'boolean' ? v : fallback);
    const oneOf = (v, options, fallback) => (options.includes(v) ? v : fallback);

    const [lo, hi] = LIMITS.value;
    let min = clamp(int(src.min, DEFAULTS.min), lo, hi);
    let max = clamp(int(src.max, DEFAULTS.max), lo, hi);
    if (min > max) [min, max] = [max, min];
    // a board needs at least two different numbers
    if (min === max) {
      if (max < hi) max++;
      else min--;
    }

    return {
      mode: oneOf(src.mode, MODES, DEFAULTS.mode),
      level: oneOf(src.level, Object.keys(LEVELS), DEFAULTS.level),
      p1: text(src.p1, DEFAULTS.p1),
      p2: text(src.p2, DEFAULTS.p2),
      min,
      max,
      count: clamp(int(src.count, DEFAULTS.count), LIMITS.count[0], Math.min(LIMITS.count[1], max - min + 1)),
      timer: flag(src.timer, DEFAULTS.timer),
      secs: clamp(int(src.secs, DEFAULTS.secs), LIMITS.secs[0], LIMITS.secs[1]),
      verify: flag(src.verify, DEFAULTS.verify),
      penalty: clamp(int(src.penalty, DEFAULTS.penalty), LIMITS.penalty[0], LIMITS.penalty[1]),
      tilt: flag(src.tilt, DEFAULTS.tilt),
      speak: flag(src.speak, DEFAULTS.speak),
      sfx: flag(src.sfx, DEFAULTS.sfx),
      music: flag(src.music, DEFAULTS.music),
    };
  }

  // --- choosing the numbers ---

  // n different whole numbers from min..max, in random order
  function sampleNumbers(min, max, n, rand = Math.random) {
    const size = max - min + 1;
    n = Math.min(n, size);
    if (size <= Math.max(n * 4, 2000)) {
      return shuffle(Array.from({ length: size }, (_, i) => min + i), rand).slice(0, n);
    }
    // a huge range: drawing at random rarely repeats, and shuffling it all would be wasteful
    const picked = new Set();
    while (picked.size < n) picked.add(min + Math.floor(rand() * size));
    return [...picked];
  }

  // digits that are easy to mix up in decorative fonts
  const CONFUSABLE = { 1: '7', 7: '1', 3: '8', 8: '3', 5: '6', 6: '5' };

  function permutations(s) {
    if (s.length <= 1) return [s];
    const out = new Set();
    for (let i = 0; i < s.length; i++) {
      for (const rest of permutations(s.slice(0, i) + s.slice(i + 1))) out.add(s[i] + rest);
    }
    return [...out];
  }

  // Numbers easily mistaken for n: its digits reordered (68 and 86), one digit swapped for a
  // lookalike digit (17 and 11, 38 and 33), and the same number with the other sign (-5 and 5).
  function lookalikesOf(n) {
    const negative = n < 0;
    const digits = String(Math.abs(n));
    const out = new Set();
    const add = (str) => {
      if (str.length > 1 && str[0] === '0') return;
      const v = Number(str) * (negative ? -1 : 1) || 0;
      if (v !== n) out.add(v);
    };
    if (digits.length <= 6) for (const p of permutations(digits)) add(p);
    for (let i = 0; i < digits.length; i++) {
      const swap = CONFUSABLE[digits[i]];
      if (swap) add(digits.slice(0, i) + swap + digits.slice(i + 1));
    }
    if (n !== 0) out.add(-n);
    return [...out];
  }

  // Like sampleNumbers, but about `share` of the board comes in groups of two or three lookalikes.
  // A range with few lookalikes in it (1 to 9, say) simply gets fewer groups.
  function sampleWithLookalikes(min, max, n, share, rand = Math.random) {
    const size = max - min + 1;
    n = Math.min(n, size);
    const target = Math.round(n * share);
    const chosen = new Set();
    for (let tries = 0; target - chosen.size >= 2 && tries < n * 30; tries++) {
      const seed = min + Math.floor(rand() * size);
      if (chosen.has(seed)) continue;
      const mates = shuffle(
        lookalikesOf(seed).filter((v) => v >= min && v <= max && !chosen.has(v)),
        rand
      );
      if (!mates.length) continue;
      chosen.add(seed);
      for (const m of mates.slice(0, Math.min(2, target - chosen.size))) chosen.add(m);
    }
    // the rest of the board is ordinary random numbers
    for (const v of sampleNumbers(min, max, Math.min(size, n + chosen.size), rand)) {
      if (chosen.size >= n) break;
      chosen.add(v);
    }
    return shuffle([...chosen], rand);
  }

  // --- a new game ---

  // fontSets: { all: [font indices], readable: [font indices] }, supplied by the page
  function createGame(settings, fontSets, rand = Math.random) {
    const s = sanitizeSettings(settings);
    const level = LEVELS[s.level];
    const solo = s.mode === 'solo';
    const fonts = level.fonts === 'readable' && fontSets.readable.length ? fontSets.readable : fontSets.all;
    const between = (a, b) => a + rand() * (b - a);
    const numbers = level.lookalikeShare
      ? sampleWithLookalikes(s.min, s.max, s.count, level.lookalikeShare, rand)
      : sampleNumbers(s.min, s.max, s.count, rand);

    return {
      mode: s.mode,
      level: s.level,
      board: { count: numbers.length, min: s.min, max: s.max },
      timer: !solo && s.timer, // a countdown per player (duo only)
      verify: solo || s.verify, // the game knows the number to find and refuses wrong taps
      penalty: s.penalty * 1000,
      items: numbers.map((n) => ({
        n,
        font: fonts[Math.floor(rand() * fonts.length)],
        tilt: s.tilt ? Math.round(between(-level.maxTilt, level.maxTilt)) : 0,
        ringTilt: Math.round(between(-10, 10)),
        by: null, // the player who found it
        // placed by packBoard: centre as a fraction of the board, and font size
        x: 0.5,
        y: 0.5,
        px: 0,
      })),
      times: [s.secs * 1000, s.secs * 1000], // duo countdowns
      elapsed: 0, // solo stopwatch
      turn: 0,
      called: null, // the number to find, when the game knows it
      phase: solo || s.timer || s.verify ? 'call' : 'search',
      found: [0, 0],
      misses: [0, 0], // wrong taps
      history: [],
      last: null, // the most recent find, drawn with a bolder ring
      end: null, // { why: 'time' | 'clear', winner, loser }; winner is null for a tie
    };
  }

  // --- play ---

  const isSolo = (game) => game.mode === 'solo';
  const seekerOf = (game) => (isSolo(game) ? 0 : 1 - game.turn);
  const untouched = (game) => game.items.every((item) => item.by === null);
  const isLowOnTime = (game) =>
    game.timer && game.phase === 'search' && game.times[seekerOf(game)] < LOW_TIME_MS;

  function callRandom(game, rand) {
    const left = game.items.filter((item) => item.by === null);
    game.called = left[Math.floor(rand() * left.length)].n;
  }

  // Starts the search, or resumes it. Solo games call their first number here. A duo game with
  // verify on starts through callNumber instead. Returns whether anything changed.
  function startSearch(game, rand = Math.random) {
    if (game.phase === 'pause') {
      game.phase = 'search';
      return true;
    }
    if (game.phase !== 'call') return false;
    if (isSolo(game)) callRandom(game, rand);
    else if (game.verify) return false;
    game.phase = 'search';
    return true;
  }

  // The caller types in the number they call (duo, verify on). Returns 'ok', or why it was refused:
  // 'not-on-board', 'already-found' or 'not-now'.
  function callNumber(game, value) {
    if (isSolo(game) || !game.verify || game.phase !== 'call') return 'not-now';
    const item = game.items.find((it) => it.n === value);
    if (!item) return 'not-on-board';
    if (item.by !== null) return 'already-found';
    game.called = value;
    game.phase = 'search';
    return 'ok';
  }

  // Puts a running clock on hold. Returns whether anything changed.
  function pause(game) {
    if (game.phase !== 'search' || !(game.timer || isSolo(game))) return false;
    game.phase = 'pause';
    return true;
  }

  // The seeker taps number i. Returns 'found' or 'wrong', or why the tap did nothing:
  // 'taken', 'over', 'not-started' or 'paused'. A wrong tap can end the game when its
  // penalty empties the seeker's clock; check game.phase.
  function pick(game, i, rand = Math.random) {
    const item = game.items[i];
    if (!item || item.by !== null) return 'taken';
    if (game.phase === 'over') return 'over';
    if (game.phase === 'call') return 'not-started';
    if (game.phase === 'pause') return 'paused';

    const seeker = seekerOf(game);
    if (game.verify && item.n !== game.called) {
      game.misses[seeker]++;
      if (isSolo(game)) {
        game.elapsed += game.penalty;
      } else if (game.timer && game.penalty) {
        game.times[seeker] = Math.max(0, game.times[seeker] - game.penalty);
        if (game.times[seeker] === 0) timeUp(game);
      }
      return 'wrong';
    }

    game.history.push({
      i,
      times: [...game.times],
      elapsed: game.elapsed,
      turn: game.turn,
      called: game.called,
      found: [...game.found],
      misses: [...game.misses],
      last: game.last,
    });
    item.by = seeker;
    game.found[seeker]++;
    game.last = i;

    if (game.items.every((it) => it.by !== null)) {
      finishCleared(game);
    } else if (isSolo(game)) {
      callRandom(game, rand); // straight on to the next number; the stopwatch keeps running
    } else {
      game.turn = seeker;
      game.called = null;
      game.phase = game.timer || game.verify ? 'call' : 'search';
    }
    return 'found';
  }

  function timeUp(game) {
    game.phase = 'over';
    game.end = { why: 'time', winner: game.turn, loser: seekerOf(game) };
  }

  // A cleared board: solo records the time; duo goes to whoever has more time left (timer games)
  // or more finds (untimed games).
  function finishCleared(game) {
    game.phase = 'over';
    game.called = null;
    if (isSolo(game)) {
      game.end = { why: 'clear', winner: 0, loser: null };
      return;
    }
    const [a, b] = game.timer ? game.times : game.found;
    const winner = a === b ? null : a > b ? 0 : 1;
    game.end = { why: 'clear', winner, loser: winner === null ? null : 1 - winner };
  }

  // Takes back the last find, with clocks, turns and the number being searched for as they were at
  // that moment. A game with a running clock comes back paused, so nothing runs until the players
  // are ready. Returns whether anything changed.
  function undo(game) {
    const h = game.history.pop();
    if (!h) return false;
    game.items[h.i].by = null;
    game.times = h.times;
    game.elapsed = h.elapsed;
    game.turn = h.turn;
    game.called = h.called;
    game.found = h.found;
    game.misses = h.misses;
    game.last = h.last;
    game.end = null;
    game.phase = game.timer || isSolo(game) ? 'pause' : 'search';
    return true;
  }

  // Runs the clock for dt milliseconds: the seeker's countdown in duo timer games, the stopwatch in
  // solo. Returns true when this ended the game.
  function tick(game, dt) {
    if (game.phase !== 'search' || !(dt > 0)) return false;
    if (isSolo(game)) {
      game.elapsed += dt;
      return false;
    }
    if (!game.timer) return false;
    const seeker = seekerOf(game);
    game.times[seeker] = Math.max(0, game.times[seeker] - dt);
    if (game.times[seeker] > 0) return false;
    timeUp(game);
    return true;
  }

  // a countdown: 1:05 above ten seconds, 9.4 below
  function formatTime(ms) {
    ms = Math.max(0, ms);
    if (ms < LOW_TIME_MS) return (Math.ceil(ms / 100) / 10).toFixed(1);
    const s = Math.ceil(ms / 1000);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  // a stopwatch: 1:23, or 1:23.4 with tenths
  function formatElapsed(ms, tenths = false) {
    const t = Math.floor(Math.max(0, ms) / 100);
    const s = Math.floor(t / 10);
    const text = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    return tenths ? `${text}.${t % 10}` : text;
  }

  // --- board layout ---

  /*
   * Places numbers on a W x H board so that none overlap, none leave the board, and every number's
   * digits stand equally tall, so no number is easier to spot than another.
   *
   * Each entry describes one number as measured at a 100px font size: w and h are its text box,
   * ink is how tall its digits actually draw per px of font size (fonts differ a lot here), and
   * tilt is its rotation in degrees. Returns [{ x, y, px }] in the same order: the centre as a
   * fraction of the board, and the font size in px.
   */
  function packBoard(entries, W, H, rand = Math.random) {
    const startHeight = Math.sqrt((W * H) / Math.max(1, entries.length)) * 0.42;
    // the widest numbers go first, which packs best
    const order = entries
      .map((_, i) => i)
      .sort((a, b) => entries[b].w / entries[b].ink - entries[a].w / entries[a].ink);
    // shrink every number evenly until they all fit; the last pass places whatever is left as best it can
    for (let pass = 0, scale = 1; ; pass++, scale *= 0.92) {
      const spots = tryPack(entries, order, W, H, startHeight * scale, pass === 10, rand);
      if (spots) return spots;
    }
  }

  function tryPack(entries, order, W, H, digitHeight, force, rand) {
    const grid = spatialGrid(W, H, Math.max(24, digitHeight * 2));
    const pad = Math.max(3, digitHeight * 0.18);
    const spots = new Array(entries.length);

    for (const i of order) {
      const e = entries[i];
      const px = digitHeight / e.ink;
      const angle = (e.tilt * Math.PI) / 180;
      const cos = Math.abs(Math.cos(angle));
      const sin = Math.abs(Math.sin(angle));
      const w = (e.w * px) / 100;
      const h = (e.h * px) / 100;
      // bounding box of the rotated text
      const bw = w * cos + h * sin;
      const bh = w * sin + h * cos;

      let spot = null;
      if (bw <= W - 4 && bh <= H - 4) {
        for (let t = 0; t < 250 && !spot; t++) {
          const x = bw / 2 + 2 + rand() * (W - bw - 4);
          const y = bh / 2 + 2 + rand() * (H - bh - 4);
          const box = { x0: x - bw / 2 - pad, x1: x + bw / 2 + pad, y0: y - bh / 2 - pad, y1: y + bh / 2 + pad };
          if (!grid.hits(box)) spot = { x, y, box };
        }
      }
      if (!spot) {
        if (!force) return null;
        const x = bw < W ? bw / 2 + rand() * (W - bw) : W / 2;
        const y = bh < H ? bh / 2 + rand() * (H - bh) : H / 2;
        spot = { x, y, box: { x0: x - bw / 2, x1: x + bw / 2, y0: y - bh / 2, y1: y + bh / 2 } };
      }
      grid.add(spot.box);
      spots[i] = { x: spot.x / W, y: spot.y / H, px };
    }
    return spots;
  }

  // Buckets boxes by grid cell so each candidate spot is only checked against nearby numbers.
  function spatialGrid(W, H, cell) {
    const cols = Math.ceil(W / cell) + 1;
    const rows = Math.ceil(H / cell) + 1;
    const buckets = new Map();
    const col = (v) => clamp(Math.floor(v / cell), 0, cols - 1);
    const row = (v) => clamp(Math.floor(v / cell), 0, rows - 1);
    const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

    function* cellsOf(box) {
      for (let c = col(box.x0); c <= col(box.x1); c++) {
        for (let r = row(box.y0); r <= row(box.y1); r++) yield c + r * cols;
      }
    }
    return {
      hits(box) {
        for (const key of cellsOf(box)) {
          if ((buckets.get(key) || []).some((other) => overlap(box, other))) return true;
        }
        return false;
      },
      add(box) {
        for (const key of cellsOf(box)) {
          if (buckets.has(key)) buckets.get(key).push(box);
          else buckets.set(key, [box]);
        }
      },
    };
  }

  /*
   * What to do when the board changes size. A big change in shape (a phone turning sideways) gets a
   * fresh layout; found numbers keep their rings because layout only moves numbers. A small change,
   * like a mobile address bar sliding away, keeps every number where the players last saw it and
   * scales the board by the tighter axis, so nothing overlaps and nothing leaves the board.
   * `fresh` means nobody has found anything yet, so moving numbers around costs nothing.
   */
  function resizePlan(from, to, fresh) {
    const rx = to.W / from.W;
    const ry = to.H / from.H;
    const scale = Math.min(rx, ry);
    const skew = Math.max(rx, ry) / scale;
    return { relayout: scale < 0.8 || (fresh && skew > 1.15), scale };
  }

  return {
    LIMITS,
    LEVELS,
    DEFAULTS,
    LOW_TIME_MS,
    sanitizeSettings,
    sampleNumbers,
    lookalikesOf,
    sampleWithLookalikes,
    createGame,
    isSolo,
    seekerOf,
    untouched,
    isLowOnTime,
    startSearch,
    callNumber,
    pause,
    pick,
    undo,
    tick,
    formatTime,
    formatElapsed,
    packBoard,
    resizePlan,
  };
})();

if (typeof module === 'object' && module.exports) module.exports = NumberHuntCore;
