/*
 * Number hunt: game rules.
 *
 * Plain functions over plain data, with no DOM access, so the rules can be tested in Node
 * (tests/core.test.js). In the page this classic script defines the global NumberHuntCore;
 * in Node the same object comes from module.exports.
 *
 * Game stages (game.phase):
 *   call    the caller says a number out loud; no clock runs (timer games only)
 *   search  the seeker hunts for it; in timer games the seeker's clock runs
 *   pause   a timer game on hold
 *   over    someone ran out of time or the board is cleared
 * game.turn is the caller and the other player is the seeker. Whoever finds a number calls next.
 * Only the functions below change game.phase.
 */
const NumberHuntCore = (() => {
  const LIMITS = {
    count: [2, 250],
    value: [-99999, 99999],
    secs: [5, 3600],
    nameLength: 16,
  };

  const DEFAULTS = Object.freeze({
    p1: 'Player 1',
    p2: 'Player 2',
    count: 50,
    min: 0,
    max: 99,
    timer: true,
    secs: 60,
    tilt: true,
    music: false,
  });

  // the clock warning and the faster music start below this
  const LOW_TIME_MS = 10000;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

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
      p1: text(src.p1, DEFAULTS.p1),
      p2: text(src.p2, DEFAULTS.p2),
      min,
      max,
      count: clamp(int(src.count, DEFAULTS.count), LIMITS.count[0], Math.min(LIMITS.count[1], max - min + 1)),
      timer: flag(src.timer, DEFAULTS.timer),
      secs: clamp(int(src.secs, DEFAULTS.secs), LIMITS.secs[0], LIMITS.secs[1]),
      tilt: flag(src.tilt, DEFAULTS.tilt),
      music: flag(src.music, DEFAULTS.music),
    };
  }

  // --- a new game ---

  // n different whole numbers from min..max, in random order
  function sampleNumbers(min, max, n, rand = Math.random) {
    const size = max - min + 1;
    n = Math.min(n, size);
    if (size <= Math.max(n * 4, 2000)) {
      const all = Array.from({ length: size }, (_, i) => min + i);
      for (let i = all.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [all[i], all[j]] = [all[j], all[i]];
      }
      return all.slice(0, n);
    }
    // a huge range: drawing at random rarely repeats, and shuffling it all would be wasteful
    const picked = new Set();
    while (picked.size < n) picked.add(min + Math.floor(rand() * size));
    return [...picked];
  }

  function createGame(settings, fontCount, rand = Math.random) {
    const s = sanitizeSettings(settings);
    const between = (a, b) => a + rand() * (b - a);
    return {
      timer: s.timer,
      items: sampleNumbers(s.min, s.max, s.count, rand).map((n) => ({
        n,
        font: Math.floor(rand() * fontCount),
        tilt: s.tilt ? Math.round(between(-28, 28)) : 0,
        ringTilt: Math.round(between(-10, 10)),
        by: null, // the player who found it
        // placed by packBoard: centre as a fraction of the board, and font size
        x: 0.5,
        y: 0.5,
        px: 0,
      })),
      times: [s.secs * 1000, s.secs * 1000],
      turn: 0,
      phase: s.timer ? 'call' : 'search',
      found: [0, 0],
      history: [],
      last: null, // the most recent find, drawn with a bolder ring
      end: null, // { why: 'time' | 'clear', winner, loser }; winner is null for a tie
    };
  }

  // --- play ---

  const seekerOf = (game) => 1 - game.turn;
  const untouched = (game) => game.items.every((item) => item.by === null);
  const isLowOnTime = (game) =>
    game.timer && game.phase === 'search' && game.times[seekerOf(game)] < LOW_TIME_MS;

  // Starts or resumes the seeker's search. Returns whether anything changed.
  function startSearch(game) {
    if (game.phase !== 'call' && game.phase !== 'pause') return false;
    game.phase = 'search';
    return true;
  }

  // Puts a running timer game on hold. Returns whether anything changed.
  function pause(game) {
    if (game.phase !== 'search' || !game.timer) return false;
    game.phase = 'pause';
    return true;
  }

  // The seeker taps number i. Returns 'found', or why the tap did nothing:
  // 'taken', 'over', 'not-started' or 'paused'.
  function pick(game, i) {
    const item = game.items[i];
    if (!item || item.by !== null) return 'taken';
    if (game.phase === 'over') return 'over';
    if (game.phase === 'call') return 'not-started';
    if (game.phase === 'pause') return 'paused';

    const seeker = seekerOf(game);
    game.history.push({ i, times: [...game.times], turn: game.turn, found: [...game.found], last: game.last });
    item.by = seeker;
    game.found[seeker]++;
    game.last = i;
    game.turn = seeker;
    game.phase = game.timer ? 'call' : 'search';
    if (game.items.every((it) => it.by !== null)) finishCleared(game);
    return 'found';
  }

  // A cleared board goes to whoever has more time left (timer games) or more finds (untimed games).
  function finishCleared(game) {
    const [a, b] = game.timer ? game.times : game.found;
    const winner = a === b ? null : a > b ? 0 : 1;
    game.phase = 'over';
    game.end = { why: 'clear', winner, loser: winner === null ? null : 1 - winner };
  }

  // Takes back the last find, with clocks and turns as they were at that moment. A timer game comes
  // back paused so no clock runs until the players are ready. Returns whether anything changed.
  function undo(game) {
    const h = game.history.pop();
    if (!h) return false;
    game.items[h.i].by = null;
    game.times = h.times;
    game.turn = h.turn;
    game.found = h.found;
    game.last = h.last;
    game.end = null;
    game.phase = game.timer ? 'pause' : 'search';
    return true;
  }

  // Runs the seeker's clock for dt milliseconds. Returns true when this ended the game.
  function tick(game, dt) {
    if (game.phase !== 'search' || !game.timer || !(dt > 0)) return false;
    const seeker = seekerOf(game);
    game.times[seeker] = Math.max(0, game.times[seeker] - dt);
    if (game.times[seeker] > 0) return false;
    game.phase = 'over';
    game.end = { why: 'time', winner: game.turn, loser: seeker };
    return true;
  }

  // 1:05 above ten seconds, 9.4 below
  function formatTime(ms) {
    ms = Math.max(0, ms);
    if (ms < LOW_TIME_MS) return (Math.ceil(ms / 100) / 10).toFixed(1);
    const s = Math.ceil(ms / 1000);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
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
    DEFAULTS,
    sanitizeSettings,
    sampleNumbers,
    createGame,
    seekerOf,
    untouched,
    isLowOnTime,
    startSearch,
    pause,
    pick,
    undo,
    tick,
    formatTime,
    packBoard,
    resizePlan,
  };
})();

if (typeof module === 'object' && module.exports) module.exports = NumberHuntCore;
