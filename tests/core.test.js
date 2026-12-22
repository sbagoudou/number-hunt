// Run with: npm test   (or: node --test tests/core.test.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../js/core.js');

// small seeded generator so every run places and draws the same way
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 24 fonts, of which the first ten count as readable
const FONT_SETS = { all: Array.from({ length: 24 }, (_, i) => i), readable: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] };
const game = (settings, seed = 1) => Core.createGame(settings, FONT_SETS, seeded(seed));
const timed = (extra = {}) => game({ count: 3, min: 1, max: 3, secs: 10, ...extra });
const untimed = (extra = {}) => timed({ timer: false, ...extra });
const indexOf = (g, n) => g.items.findIndex((it) => it.n === n);

test('settings: garbage falls back to the defaults', () => {
  const junk = { count: 'abc', min: {}, timer: 'yes', p1: 42, mode: 'trio', level: 3, penalty: 'x', speak: 1 };
  for (const raw of [null, undefined, 5, 'x', [], junk]) {
    assert.deepEqual(Core.sanitizeSettings(raw), Core.DEFAULTS);
  }
});

test('settings: numbers are rounded and clamped to their limits', () => {
  const s = Core.sanitizeSettings({ count: 5000, secs: 1, min: -1e9, max: 1e9 });
  assert.equal(s.count, 250);
  assert.equal(s.secs, 5);
  assert.equal(s.min, -99999);
  assert.equal(s.max, 99999);
  assert.equal(Core.sanitizeSettings({ count: '12.6' }).count, 13);
  assert.equal(Core.sanitizeSettings({ count: 1 }).count, 2);
});

test('settings: empty form fields mean "use the default"', () => {
  const s = Core.sanitizeSettings({ count: '', min: '', max: '', secs: '' });
  assert.equal(s.count, Core.DEFAULTS.count);
  assert.equal(s.min, Core.DEFAULTS.min);
  assert.equal(s.max, Core.DEFAULTS.max);
  assert.equal(s.secs, Core.DEFAULTS.secs);
});

test('settings: a reversed range is swapped and a one-number range is widened', () => {
  assert.deepEqual(pickRange(Core.sanitizeSettings({ min: 50, max: 10 })), [10, 50]);
  assert.deepEqual(pickRange(Core.sanitizeSettings({ min: 7, max: 7 })), [7, 8]);
  assert.deepEqual(pickRange(Core.sanitizeSettings({ min: 99999, max: 99999 })), [99998, 99999]);
});
const pickRange = (s) => [s.min, s.max];

test('settings: the count cannot exceed how many numbers the range holds', () => {
  assert.equal(Core.sanitizeSettings({ min: 1, max: 10, count: 40 }).count, 10);
});

test('settings: names are trimmed, capped at 16 characters, and blank names get defaults', () => {
  const s = Core.sanitizeSettings({ p1: '  Ana  ', p2: '   ' });
  assert.equal(s.p1, 'Ana');
  assert.equal(s.p2, 'Player 2');
  assert.equal(Core.sanitizeSettings({ p1: 'x'.repeat(40) }).p1.length, 16);
});

test('sampleNumbers: distinct, in range, the right count, for small and huge ranges', () => {
  for (const [min, max, n] of [[0, 99, 40], [5, 9, 5], [-99999, 99999, 250]]) {
    const nums = Core.sampleNumbers(min, max, n, seeded(min + n));
    assert.equal(nums.length, n);
    assert.equal(new Set(nums).size, n);
    assert.ok(nums.every((x) => Number.isInteger(x) && x >= min && x <= max));
  }
  assert.equal(Core.sampleNumbers(1, 3, 10).length, 3);
});

test('a timer game starts with the caller, and a tap before Start is refused', () => {
  const g = timed();
  assert.equal(g.phase, 'call');
  assert.equal(g.turn, 0);
  assert.equal(Core.pick(g, 0), 'not-started');
  assert.equal(g.items[0].by, null);
});

test('a find goes to the seeker, who then calls next', () => {
  const g = timed();
  Core.startSearch(g);
  assert.equal(Core.pick(g, 0), 'found');
  assert.equal(g.items[0].by, 1);
  assert.deepEqual(g.found, [0, 1]);
  assert.equal(g.turn, 1);
  assert.equal(g.phase, 'call');
  assert.equal(g.last, 0);
  assert.equal(Core.pick(g, 0), 'taken');
});

test('only the seeker clock runs, and only while searching', () => {
  const g = timed();
  assert.equal(Core.tick(g, 1000), false);
  assert.deepEqual(g.times, [10000, 10000]);
  Core.startSearch(g);
  Core.tick(g, 1500);
  assert.deepEqual(g.times, [10000, 8500]);
  Core.pause(g);
  assert.equal(g.phase, 'pause');
  Core.tick(g, 1500);
  assert.deepEqual(g.times, [10000, 8500]);
  assert.equal(Core.pick(g, 0), 'paused');
  Core.tick(g, -50); // a clock never runs backwards
  assert.deepEqual(g.times, [10000, 8500]);
});

test('running out of time ends the game and the caller wins', () => {
  const g = timed();
  Core.startSearch(g);
  assert.equal(Core.tick(g, 9999), false);
  assert.equal(Core.isLowOnTime(g), true);
  assert.equal(Core.tick(g, 5), true);
  assert.equal(g.phase, 'over');
  assert.deepEqual(g.end, { why: 'time', winner: 0, loser: 1 });
  assert.equal(g.times[1], 0);
  assert.equal(Core.pick(g, 0), 'over');
});

test('a cleared timer board goes to whoever has more time left', () => {
  const g = timed();
  Core.startSearch(g);
  Core.tick(g, 3000); // player 2 searches for 3s
  Core.pick(g, 0);
  Core.startSearch(g);
  Core.tick(g, 1000); // player 1 for 1s
  Core.pick(g, 1);
  Core.startSearch(g);
  Core.tick(g, 1000); // player 2 for 1s more
  Core.pick(g, 2);
  assert.equal(g.phase, 'over');
  assert.deepEqual(g.found, [1, 2]);
  assert.deepEqual(g.end, { why: 'clear', winner: 0, loser: 1 }); // fewer finds, more time
});

test('a cleared untimed board goes to whoever found more, and an even split is a tie', () => {
  const g = untimed();
  assert.equal(g.phase, 'search');
  Core.pick(g, 0); // player 2
  assert.equal(g.phase, 'search');
  Core.pick(g, 1); // player 1
  Core.pick(g, 2); // player 2
  assert.deepEqual(g.end, { why: 'clear', winner: 1, loser: 0 });

  const tie = untimed({ count: 2, min: 1, max: 2 });
  Core.pick(tie, 0);
  Core.pick(tie, 1);
  assert.deepEqual(tie.end, { why: 'clear', winner: null, loser: null });
});

test('untimed games cannot be paused and never run a clock', () => {
  const g = untimed();
  assert.equal(Core.pause(g), false);
  assert.equal(Core.tick(g, 5000), false);
  assert.deepEqual(g.times, [10000, 10000]);
});

test('undo restores the find, the clocks and the turn, and a timer game comes back paused', () => {
  const g = timed();
  Core.startSearch(g);
  Core.tick(g, 2000);
  Core.pick(g, 1);
  Core.startSearch(g);
  Core.tick(g, 500);
  assert.equal(Core.undo(g), true);
  assert.equal(g.items[1].by, null);
  assert.deepEqual(g.times, [10000, 8000]);
  assert.deepEqual(g.found, [0, 0]);
  assert.equal(g.turn, 0);
  assert.equal(g.last, null);
  assert.equal(g.phase, 'pause');
  assert.equal(Core.undo(g), false);
});

test('undo reopens a finished game', () => {
  const g = untimed();
  for (const i of [0, 1, 2]) Core.pick(g, i);
  assert.equal(g.phase, 'over');
  Core.undo(g);
  assert.equal(g.phase, 'search');
  assert.equal(g.end, null);
  assert.equal(Core.untouched(g), false);
});

test('formatTime shows minutes above ten seconds and tenths below', () => {
  assert.equal(Core.formatTime(60000), '1:00');
  assert.equal(Core.formatTime(65000), '1:05');
  assert.equal(Core.formatTime(10000), '0:10');
  assert.equal(Core.formatTime(9940), '10.0');
  assert.equal(Core.formatTime(9400), '9.4');
  assert.equal(Core.formatTime(-5), '0.0');
});

// fake measurements shaped like real ones: wider for more digits, fonts with different digit heights
function entriesFor(count, rand) {
  return Array.from({ length: count }, (_, i) => {
    const digits = String(i * 7).length;
    return { w: 30 + 55 * digits * (0.7 + rand() * 0.6), h: 100, ink: 0.5 + rand() * 0.4, tilt: Math.round(rand() * 56 - 28) };
  });
}

function rotatedBox(e, spot, W, H) {
  const a = (e.tilt * Math.PI) / 180;
  const w = (e.w * spot.px) / 100;
  const h = (e.h * spot.px) / 100;
  const bw = w * Math.abs(Math.cos(a)) + h * Math.abs(Math.sin(a));
  const bh = w * Math.abs(Math.sin(a)) + h * Math.abs(Math.cos(a));
  const x = spot.x * W;
  const y = spot.y * H;
  return { x0: x - bw / 2, x1: x + bw / 2, y0: y - bh / 2, y1: y + bh / 2 };
}

for (const [label, W, H, count] of [['desktop, 40', 1229, 649, 40], ['desktop, 250', 1229, 649, 250], ['phone, 40', 358, 627, 40], ['phone, 120', 358, 627, 120]]) {
  test(`packBoard (${label}): equal digit heights, inside the board, no overlaps`, () => {
    const rand = seeded(count);
    const entries = entriesFor(count, rand);
    const spots = Core.packBoard(entries, W, H, rand);
    assert.equal(spots.length, count);

    const heights = spots.map((s, i) => s.px * entries[i].ink);
    assert.ok(Math.max(...heights) - Math.min(...heights) < 1e-9, 'digit heights differ');

    const boxes = spots.map((s, i) => rotatedBox(entries[i], s, W, H));
    for (const b of boxes) assert.ok(b.x0 >= 0 && b.y0 >= 0 && b.x1 <= W && b.y1 <= H, 'number leaves the board');
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        assert.ok(!(a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0), `numbers ${i} and ${j} overlap`);
      }
    }
  });
}

test('packBoard still places everything on a board far too small, inside its edges', () => {
  const rand = seeded(9);
  const entries = entriesFor(250, rand);
  const spots = Core.packBoard(entries, 200, 150, rand);
  assert.equal(spots.length, 250);
  for (const s of spots) assert.ok(s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1);
});

test('resizePlan: rotation re-lays out, small changes keep positions', () => {
  const from = { W: 1000, H: 600 };
  assert.equal(Core.resizePlan(from, { W: 600, H: 1000 }, false).relayout, true); // turned sideways
  assert.equal(Core.resizePlan(from, { W: 1000, H: 560 }, true).relayout, false); // address bar
  assert.equal(Core.resizePlan(from, { W: 1000, H: 760 }, false).relayout, false); // full screen mid-game
  assert.equal(Core.resizePlan(from, { W: 1000, H: 760 }, true).relayout, true); // same, but nothing found yet
  assert.equal(Core.resizePlan(from, { W: 1000, H: 560 }, true).scale.toFixed(3), '0.933');
});

// --- checked finds: the caller types the number in ---

const verified = (extra = {}) => timed({ verify: true, penalty: 3, ...extra });

test('verify: the caller must type a number that is on the board and not found yet', () => {
  const g = verified({ count: 3, min: 1, max: 3 });
  assert.equal(g.phase, 'call');
  assert.equal(Core.startSearch(g), false, 'Start alone does not begin a checked round');
  assert.equal(Core.callNumber(g, 9), 'not-on-board');
  assert.equal(Core.callNumber(g, 2), 'ok');
  assert.equal(g.called, 2);
  assert.equal(g.phase, 'search');
  Core.pick(g, indexOf(g, 2));
  assert.equal(Core.callNumber(g, 2), 'already-found');
  assert.equal(Core.callNumber(g, 3), 'ok');
  assert.equal(Core.callNumber(g, 1), 'not-now', 'no calling while someone searches');
});

test('verify: a wrong tap is refused, counted, and costs the seeker the penalty', () => {
  const g = verified();
  Core.callNumber(g, 2);
  assert.equal(Core.pick(g, indexOf(g, 3)), 'wrong');
  assert.equal(g.items[indexOf(g, 3)].by, null);
  assert.deepEqual(g.misses, [0, 1]);
  assert.deepEqual(g.times, [10000, 7000]);
  assert.equal(Core.pick(g, indexOf(g, 2)), 'found');
  assert.equal(g.called, null);
  assert.equal(g.phase, 'call');
});

test('verify: a penalty that empties the clock ends the game', () => {
  const g = verified({ secs: 5, penalty: 3 });
  Core.callNumber(g, 2);
  Core.pick(g, indexOf(g, 3));
  assert.equal(g.phase, 'search');
  Core.pick(g, indexOf(g, 1));
  assert.equal(g.phase, 'over');
  assert.deepEqual(g.end, { why: 'time', winner: 0, loser: 1 });
});

test('verify: a zero penalty, or no timer, only counts the miss', () => {
  for (const g of [verified({ penalty: 0 }), verified({ timer: false })]) {
    Core.callNumber(g, 2);
    assert.equal(Core.pick(g, indexOf(g, 3)), 'wrong');
    assert.deepEqual(g.times, [10000, 10000]);
    assert.deepEqual(g.misses, [0, 1]);
  }
});

test('verify: an untimed checked game still has a call stage between finds', () => {
  const g = verified({ timer: false });
  assert.equal(g.phase, 'call');
  Core.callNumber(g, 1);
  Core.pick(g, indexOf(g, 1));
  assert.equal(g.phase, 'call');
  assert.equal(Core.pause(g), false, 'nothing to pause without a clock');
});

test('verify: undo brings back the number that was being searched for', () => {
  const g = verified();
  Core.callNumber(g, 2);
  Core.pick(g, indexOf(g, 3));
  Core.pick(g, indexOf(g, 2));
  Core.undo(g);
  assert.equal(g.called, 2);
  assert.equal(g.phase, 'pause');
  assert.deepEqual(g.misses, [0, 1], 'misses before the find stay');
  Core.startSearch(g);
  assert.equal(Core.pick(g, indexOf(g, 2)), 'found');
});

// --- solo ---

const solo = (extra = {}) => game({ mode: 'solo', count: 4, min: 1, max: 4, penalty: 3, ...extra }, 7);

test('solo: Start calls a number from the board and the stopwatch counts up', () => {
  const g = solo();
  assert.equal(g.phase, 'call');
  assert.equal(g.verify, true);
  assert.equal(g.timer, false);
  assert.equal(Core.tick(g, 500), false);
  assert.equal(g.elapsed, 0, 'no time before Start');
  Core.startSearch(g);
  assert.equal(g.phase, 'search');
  assert.ok(g.items.some((it) => it.n === g.called));
  Core.tick(g, 1200);
  assert.equal(g.elapsed, 1200);
  assert.deepEqual(g.times, [60000, 60000], 'no countdown in solo');
});

test('solo: each find calls a new unfound number straight away, until the board is clear', () => {
  const g = solo();
  Core.startSearch(g);
  const seen = new Set();
  while (g.phase !== 'over') {
    assert.equal(g.phase, 'search');
    assert.ok(!seen.has(g.called), 'a number is never called twice');
    seen.add(g.called);
    assert.equal(Core.pick(g, indexOf(g, g.called)), 'found');
  }
  assert.equal(seen.size, 4);
  assert.deepEqual(g.found, [4, 0]);
  assert.deepEqual(g.end, { why: 'clear', winner: 0, loser: null });
  assert.equal(g.called, null);
});

test('solo: a wrong tap adds the penalty to the stopwatch', () => {
  const g = solo();
  Core.startSearch(g);
  const wrong = g.items.findIndex((it) => it.n !== g.called);
  assert.equal(Core.pick(g, wrong), 'wrong');
  assert.equal(g.elapsed, 3000);
  assert.deepEqual(g.misses, [1, 0]);
});

test('solo: pausing stops the stopwatch, and undo comes back paused', () => {
  const g = solo();
  Core.startSearch(g);
  Core.tick(g, 1000);
  assert.equal(Core.pause(g), true);
  Core.tick(g, 5000);
  assert.equal(g.elapsed, 1000);
  Core.startSearch(g);
  const first = g.called;
  Core.pick(g, indexOf(g, first));
  Core.tick(g, 700);
  Core.undo(g);
  assert.equal(g.called, first);
  assert.equal(g.elapsed, 1000);
  assert.equal(g.phase, 'pause');
});

test('formatElapsed counts up in minutes and seconds, with optional tenths', () => {
  assert.equal(Core.formatElapsed(0), '0:00');
  assert.equal(Core.formatElapsed(83456), '1:23');
  assert.equal(Core.formatElapsed(83456, true), '1:23.4');
  assert.equal(Core.formatElapsed(59999, true), '0:59.9');
});

// --- difficulty ---

test('levels: easy uses only the readable fonts and gentle tilts', () => {
  const g = game({ level: 'easy', count: 200, min: 0, max: 999 }, 3);
  assert.ok(g.items.every((it) => FONT_SETS.readable.includes(it.font)));
  assert.ok(g.items.every((it) => Math.abs(it.tilt) <= Core.LEVELS.easy.maxTilt));
  const normal = game({ level: 'normal', count: 200, min: 0, max: 999 }, 3);
  assert.ok(normal.items.some((it) => !FONT_SETS.readable.includes(it.font)));
  assert.ok(normal.items.some((it) => Math.abs(it.tilt) > Core.LEVELS.easy.maxTilt));
});

test('lookalikesOf: reordered digits, lookalike digits and the opposite sign', () => {
  const has = (n, list) => list.every((v) => Core.lookalikesOf(n).includes(v));
  assert.ok(has(68, [86, 58, 63]));
  assert.ok(has(17, [71, 11, 77]));
  assert.ok(has(-5, [5, -6]));
  assert.ok(!Core.lookalikesOf(10).includes(1), 'no leading zeros: 10 does not become 01');
  assert.ok(!Core.lookalikesOf(44).includes(44));
});

test('levels: hard boards are full of lookalikes, normal boards are not', () => {
  const share = (level, seed) => {
    const nums = game({ level, count: 50, min: 0, max: 999 }, seed).items.map((it) => it.n);
    const set = new Set(nums);
    return nums.filter((n) => Core.lookalikesOf(n).some((m) => set.has(m))).length / nums.length;
  };
  for (const seed of [1, 2, 3]) {
    assert.ok(share('hard', seed) >= 0.6, `hard board ${seed}: ${share('hard', seed)}`);
    assert.ok(share('normal', seed) < 0.3, `normal board ${seed}: ${share('normal', seed)}`);
  }
});

test('levels: a hard board still has the right count of distinct numbers in range', () => {
  for (const [min, max, count] of [[0, 999, 50], [1, 9, 9], [-50, 50, 80], [0, 99999, 250]]) {
    const nums = game({ level: 'hard', count, min, max }, count).items.map((it) => it.n);
    assert.equal(nums.length, count);
    assert.equal(new Set(nums).size, count);
    assert.ok(nums.every((n) => n >= min && n <= max));
  }
});
