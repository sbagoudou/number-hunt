/*
 * Number hunt: the page. Owns the DOM, input, measuring text for the layout, saved settings and best
 * times, speech, sound and the screen wake lock. Every change to the game goes through core.js; this
 * file calls it and then redraws.
 *
 * Drawing has two levels:
 *   build()  creates the number buttons; only after a layout or a resize
 *   sync()   applies the game state (found, last find, header, clocks, keypad, end card) to what is there
 * A find or an undo only syncs, so the ring drawing animation plays just for the number just found.
 */
(() => {
  const Core = NumberHuntCore;
  const STORAGE_KEY = 'numberhunt';
  const BEST_KEY = 'numberhunt-best';

  // [family, weight, fallback, readable]. Weights must match fonts/fonts.css. Easy boards use only the
  // readable fonts: no outlines, pixels, stencils or scripts.
  const FONTS = [
    ['Abril Fatface', 400, 'serif', true],
    ['Archivo Black', 400, 'sans-serif', true],
    ['Bebas Neue', 400, 'sans-serif', true],
    ['Black Ops One', 400, 'sans-serif', false],
    ['Bungee', 400, 'sans-serif', true],
    ['Caveat', 700, 'cursive', false],
    ['Cinzel', 800, 'serif', true],
    ['Dancing Script', 700, 'cursive', false],
    ['Fredoka', 600, 'sans-serif', true],
    ['Josefin Sans', 700, 'sans-serif', true],
    ['Lobster', 400, 'cursive', false],
    ['Monoton', 400, 'sans-serif', false],
    ['Oswald', 600, 'sans-serif', true],
    ['Pacifico', 400, 'cursive', false],
    ['Permanent Marker', 400, 'cursive', false],
    ['Playfair Display', 900, 'serif', true],
    ['Press Start 2P', 400, 'monospace', false],
    ['Righteous', 400, 'sans-serif', true],
    ['Rubik Mono One', 400, 'sans-serif', false],
    ['Shrikhand', 400, 'serif', false],
    ['Silkscreen', 400, 'monospace', false],
    ['Space Mono', 700, 'monospace', true],
    ['Special Elite', 400, 'serif', false],
    ['Zilla Slab', 700, 'serif', true],
  ];
  const FONT_SETS = {
    all: FONTS.map((_, i) => i),
    readable: FONTS.flatMap((f, i) => (f[3] ? [i] : [])),
  };

  const LEVEL_NOTES = {
    easy: 'Clearer fonts and gentle tilts.',
    normal: 'All 24 fonts.',
    hard: 'Most numbers come with lookalikes, like 68 and 86 or 17 and 71. Works best with a wide range such as 0 to 999.',
  };

  const $ = (sel) => document.querySelector(sel);
  const el = {
    field: $('#field'),
    measure: $('#meas'),
    status: $('#status'),
    sub: $('#sub'),
    clocks: [$('#c0'), $('#c1')],
    go: $('#go'),
    undo: $('#undo'),
    newBoard: $('#new'),
    music: $('#mus'),
    settings: $('#cfg'),
    fullscreen: $('#fs'),
    over: $('#over'),
    overTitle: $('#oT'),
    overText: $('#oS'),
    overTally: $('#oTally'),
    overNew: $('#oNew'),
    overPeek: $('#oPeek'),
    overUndo: $('#oUndo'),
    pad: $('#pad'),
    padOut: $('#padOut'),
    padMsg: $('#padMsg'),
    padNeg: $('#padNeg'),
    dialog: $('#dlg'),
    form: $('#frm'),
    rangeNote: $('#rangeNote'),
    levelNote: $('#levelNote'),
    show: {
      p2: $('#p2F'),
      timer: $('#timerF'),
      secs: $('#secsF'),
      verify: $('#verifyF'),
      verifyNote: $('#verifyNote'),
      penalty: $('#penaltyF'),
      speak: $('#speakF'),
    },
    p1Label: $('#p1Label'),
    penaltyLabel: $('#penaltyLabel'),
    input: {
      p1: $('#sP1'),
      p2: $('#sP2'),
      count: $('#sCount'),
      min: $('#sMin'),
      max: $('#sMax'),
      timer: $('#sTimer'),
      secs: $('#sSecs'),
      verify: $('#sVerify'),
      penalty: $('#sPenalty'),
      speak: $('#sSpeak'),
      tilt: $('#sTilt'),
      sfx: $('#sSfx'),
    },
  };

  const escapeHtml = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // the hand-drawn ring around a found number: a little more than one turn, slightly spiralling
  const RING = (() => {
    let d = '';
    for (let i = 0; i <= 60; i++) {
      const t = 3.5 + (Math.PI * 2 * 1.1 * i) / 60;
      const k = 1 + (0.05 * i) / 60;
      d += (i ? 'L' : 'M') + (50 + 46 * k * Math.cos(t)).toFixed(1) + ' ' + (30 + 25 * k * Math.sin(t)).toFixed(1);
    }
    return d;
  })();

  let settings = loadSettings();
  let game = null;
  let ready = false;
  const view = {
    W: 0, // the board size the current layout was made for
    H: 0,
    peek: false, // the end card is hidden to look at the board
    solo: null, // { time, best, isBest } once a solo board is cleared
  };
  const pad = { digits: '', negative: false, top: false };

  const audio = NumberHuntAudio.create(() => ({
    busy: !!game && game.phase === 'search',
    low: !!game && Core.isLowOnTime(game),
  }));
  audio.setEffects(settings.sfx);

  // --- storage ---

  function loadSettings() {
    try {
      return Core.sanitizeSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'));
    } catch {
      return Core.sanitizeSettings({});
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // private mode or blocked storage: the settings just won't be remembered
    }
  }

  // best solo times in ms, one per board setup
  const bestKey = () => `${game.board.count}:${game.board.min}..${game.board.max}:${game.level}`;
  function loadBests() {
    try {
      const v = JSON.parse(localStorage.getItem(BEST_KEY) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch {
      return {};
    }
  }
  function recordSoloTime() {
    const bests = loadBests();
    const key = bestKey();
    const old = Number.isFinite(bests[key]) && bests[key] > 0 ? bests[key] : null;
    const isBest = old === null || game.elapsed < old;
    if (isBest) {
      bests[key] = Math.round(game.elapsed);
      try {
        localStorage.setItem(BEST_KEY, JSON.stringify(bests));
      } catch {
        // not remembered
      }
    }
    view.solo = { time: game.elapsed, best: isBest ? game.elapsed : old, isBest, beaten: old };
  }

  const playerName = (i) => (i ? settings.p2 : settings.p1);

  // --- layout ---

  function boardSize() {
    const r = el.field.getBoundingClientRect();
    return { W: r.width, H: r.height };
  }

  const fontCss = (item, px) => {
    const [family, weight, fallback] = FONTS[item.font];
    return `${weight} ${px}px "${family}", ${fallback}`;
  };

  // a number's text box at a 100px font size; it scales linearly with font size
  function measureBox(item) {
    el.measure.style.font = fontCss(item, 100);
    el.measure.textContent = item.n;
    return { w: el.measure.offsetWidth, h: el.measure.offsetHeight };
  }

  // how tall the number's digits actually draw, per px of font size
  const inkCtx = document.createElement('canvas').getContext('2d');
  function measureInk(item) {
    inkCtx.font = fontCss(item, 100);
    const m = inkCtx.measureText(String(item.n));
    const ink = (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) / 100;
    return ink > 0.2 && ink < 2 ? ink : 0.7;
  }

  function layout() {
    const { W, H } = boardSize();
    if (W < 40 || H < 40) {
      // not on screen yet; the resize observer lays it out once it is
      view.W = 0;
      build();
      return;
    }
    const entries = game.items.map((item) => ({ ...measureBox(item), ink: measureInk(item), tilt: item.tilt }));
    Core.packBoard(entries, W, H).forEach((spot, i) => Object.assign(game.items[i], spot));
    view.W = W;
    view.H = H;
    build();
  }

  function onResize() {
    if (!ready || !game) return;
    const { W, H } = boardSize();
    if (W < 40 || H < 40) return;
    if (!view.W) return layout();
    const fresh = Core.untouched(game) && game.phase !== 'over';
    if (Core.resizePlan(view, { W, H }, fresh).relayout) layout();
    else build();
  }

  // --- drawing ---

  function build() {
    const { W, H } = boardSize();
    const scale = view.W ? Math.min(W / view.W, H / view.H) : 1;
    el.field.innerHTML = game.items
      .map((item, i) => {
        // numbers already found show their ring without replaying the drawing animation
        const cls = 'n' + (item.by !== null ? ' drawn' : '');
        const style =
          `left:${(item.x * 100).toFixed(3)}%;top:${(item.y * 100).toFixed(3)}%;` +
          `font:${escapeHtml(fontCss(item, ((item.px || 16) * scale).toFixed(1)))};` +
          `transform:translate(-50%,-50%) rotate(${item.tilt}deg);--rr:${item.ringTilt}deg`;
        return (
          `<button type="button" class="${cls}" data-i="${i}" style="${style}">` +
          `<span class="t">${escapeHtml(item.n)}</span>` +
          `<svg class="ring" viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">` +
          `<path d="${RING}" pathLength="100" vector-effect="non-scaling-stroke"/></svg></button>`
        );
      })
      .join('');
    sync();
  }

  function sync() {
    for (const button of el.field.children) {
      const i = Number(button.dataset.i);
      const item = game.items[i];
      const found = item.by !== null;
      button.classList.toggle('on', found);
      button.classList.toggle('p0', item.by === 0);
      button.classList.toggle('p1', item.by === 1);
      button.classList.toggle('last', game.last === i);
      if (!found) button.classList.remove('drawn');
      button.setAttribute('aria-label', (found ? 'Found ' : '') + item.n);
    }
    renderHeader();
  }

  const calledHtml = () => `<b class="called">${escapeHtml(game.called)}</b>`;

  function endMessage() {
    const { why, winner, loser } = game.end;
    if (Core.isSolo(game)) {
      const { time, best, isBest, beaten } = view.solo;
      const misses = game.misses[0];
      const missText = misses
        ? `${plural(misses, 'wrong tap')}${game.penalty ? `, +${(misses * game.penalty) / 1000} s` : ''}. `
        : 'No wrong taps. ';
      let bestText = `Your best on this board is ${Core.formatElapsed(best, true)}.`;
      if (isBest) bestText = beaten ? `New best, ${((beaten - time) / 1000).toFixed(1)} s faster.` : 'Your first time on this board.';
      return { title: `Cleared in ${Core.formatElapsed(time, true)}`, text: missText + bestText };
    }
    if (why === 'time') return { title: `${playerName(winner)} wins`, text: `${playerName(loser)} ran out of time.` };
    if (winner === null) {
      return {
        title: "It's a tie",
        text: game.timer
          ? 'Board cleared with the same time left on both clocks.'
          : 'Board cleared with the same number of finds.',
      };
    }
    return {
      title: `${playerName(winner)} wins`,
      text: game.timer
        ? `Board cleared. ${playerName(winner)} has more time left on the clock, so they win.`
        : 'Board cleared. Most numbers found wins.',
    };
  }

  function endTally() {
    const cell = (big, label, small = '') =>
      `<div><b>${escapeHtml(big)}</b>${escapeHtml(label)}${small ? `<small>${escapeHtml(small)}</small>` : ''}</div>`;
    if (Core.isSolo(game)) {
      return (
        cell(Core.formatElapsed(view.solo.time, true), 'time') +
        cell(game.misses[0], game.misses[0] === 1 ? 'wrong tap' : 'wrong taps') +
        cell(Core.formatElapsed(view.solo.best, true), 'best')
      );
    }
    return [0, 1]
      .map((i) => {
        const extras = [];
        if (game.timer) extras.push(`${Core.formatTime(game.times[i])} left`);
        if (game.verify) extras.push(plural(game.misses[i], 'wrong tap'));
        return cell(game.found[i], `${playerName(i)} found`, extras.join(' · '));
      })
      .join('');
  }

  function renderHeader() {
    const solo = Core.isSolo(game);
    const caller = playerName(game.turn);
    const seeker = playerName(Core.seekerOf(game));
    const setGo = (html) => {
      el.go.hidden = !html;
      if (html) el.go.innerHTML = html;
    };
    const say = (statusHtml, sub) => {
      el.status.innerHTML = statusHtml;
      el.sub.textContent = sub;
    };

    switch (game.phase) {
      case 'call':
        if (solo) {
          say('Ready?', 'Press Start and the game calls a number for you to find.');
          setGo('Start <kbd>Space</kbd>');
        } else if (game.verify) {
          say(`${escapeHtml(caller)}, type the number you call.`, `${seeker} searches once you press Start.`);
          setGo('');
        } else {
          say(`${escapeHtml(caller)}, call out a number.`, `${seeker}'s clock starts when you press Start.`);
          setGo(`Start ${escapeHtml(seeker)}'s clock <kbd>Space</kbd>`);
        }
        break;
      case 'search':
        if (solo) say(`Find ${calledHtml()}`, 'Tap it as fast as you can.');
        else if (game.verify) say(`${escapeHtml(seeker)}, find ${calledHtml()}`, game.timer ? 'Tap it to stop your clock.' : 'Tap it when you spot it.');
        else if (game.timer) say(`${escapeHtml(seeker)}, find it.`, 'Tap the number to stop your clock.');
        else say(`${escapeHtml(caller)} calls, ${escapeHtml(seeker)} finds.`, 'Tap the number when you spot it.');
        setGo(game.timer || solo ? 'Pause' : '');
        break;
      case 'pause':
        say('Paused.', solo ? `Looking for ${game.called}.` : `${seeker} is searching.`);
        setGo('Resume <kbd>Space</kbd>');
        break;
      case 'over': {
        const { title, text } = endMessage();
        el.overTitle.textContent = title;
        el.overText.textContent = text;
        say(escapeHtml(title), text);
        setGo('New board <kbd>Space</kbd>');
        el.overTally.innerHTML = endTally();
        el.overUndo.hidden = solo || !game.history.length;
        break;
      }
    }
    el.undo.hidden = solo;
    el.undo.disabled = !game.history.length;
    el.over.hidden = game.phase !== 'over' || view.peek;
    renderPad();
    renderClocks();
  }

  function renderClocks() {
    const solo = Core.isSolo(game);
    const seeker = Core.seekerOf(game);
    const running = game.phase === 'search' && (game.timer || solo);
    document.body.classList.toggle('solo', solo);
    document.body.classList.toggle('notimer', !game.timer && !solo);
    el.clocks.forEach((clock, i) => {
      clock.querySelector('.nm').textContent = playerName(i);
      clock.querySelector('.tm').textContent = solo
        ? Core.formatElapsed(game.elapsed, game.phase === 'over')
        : Core.formatTime(game.times[i]);
      let role;
      if (solo) role = `${game.found[0]} of ${game.items.length} found`;
      else if (game.phase === 'over') role = `${game.found[i]} found`;
      else role = `${i === game.turn ? 'calls' : 'searches'} · ${game.found[i]} found`;
      clock.querySelector('.role').textContent = role;
      clock.classList.toggle('act', running && i === seeker);
      clock.classList.toggle('low', running && i === seeker && Core.isLowOnTime(game));
      clock.classList.toggle('out', game.phase === 'over' && game.end.loser === i);
    });
  }

  // a short shake and a hint in the header, then back to the normal text
  let hintTimer = 0;
  function nudge(message) {
    el.sub.textContent = message;
    el.status.classList.remove('nudge');
    void el.status.offsetWidth; // restart the animation
    el.status.classList.add('nudge');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(renderHeader, 1800);
  }

  // --- keypad (two players, "Caller types the number" on) ---

  const padOpen = () => !Core.isSolo(game) && game.verify && game.phase === 'call';

  function renderPad() {
    const open = padOpen();
    el.pad.hidden = !open;
    if (!open) return;
    el.padNeg.hidden = game.board.min >= 0;
    el.pad.classList.toggle('top', pad.top);
    $('#padMove').setAttribute('aria-label', pad.top ? 'Move the keypad to the bottom' : 'Move the keypad to the top');
    el.padNeg.setAttribute('aria-pressed', pad.negative);
    el.padOut.textContent = pad.digits ? (pad.negative ? '−' : '') + pad.digits : '';
  }

  function padMessage(text) {
    el.padMsg.textContent = text;
    if (!text) return;
    el.pad.classList.remove('shake');
    void el.pad.offsetWidth;
    el.pad.classList.add('shake');
  }

  function padKey(key) {
    if (!padOpen()) return;
    if (key === 'go') return padSubmit();
    if (key === 'move') {
      // the keypad covers part of the board; moving it shows the numbers underneath
      pad.top = !pad.top;
      return renderPad();
    }
    audio.play('key');
    padMessage('');
    if (key === 'back') pad.digits = pad.digits.slice(0, -1);
    else if (key === 'neg') pad.negative = !pad.negative && game.board.min < 0;
    else if (/^\d$/.test(key) && pad.digits.length < 5) pad.digits = pad.digits === '0' ? key : pad.digits + key;
    renderPad();
  }

  function padSubmit() {
    if (!pad.digits) {
      padMessage('Type a number first.');
      return;
    }
    const value = Number(pad.digits) * (pad.negative ? -1 : 1) || 0;
    const result = Core.callNumber(game, value);
    if (result === 'ok') {
      pad.digits = '';
      pad.negative = false;
      padMessage('');
      audio.play('start');
      renderHeader();
      return;
    }
    audio.play('wrong');
    padMessage(result === 'already-found' ? `${value} was already found.` : `${value} isn't on the board.`);
  }

  // --- speech (solo) ---

  function speak(n) {
    if (!settings.speak || !Core.isSolo(game) || !('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const words = new SpeechSynthesisUtterance(n < 0 ? `minus ${-n}` : String(n));
    words.rate = 1.05;
    speechSynthesis.speak(words);
  }

  // --- actions ---

  function newGame() {
    game = Core.createGame(settings, FONT_SETS);
    view.peek = false;
    view.solo = null;
    pad.digits = '';
    pad.negative = false;
    el.padMsg.textContent = '';
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    layout();
  }

  // the big header button and the Space key: start, pause, resume, or a new board when the game is over
  function primary() {
    if (!game) return;
    if (game.phase === 'over') return newGame();
    if (padOpen()) return padSubmit();
    const wasCalling = game.phase === 'call';
    if (Core.startSearch(game)) {
      audio.play('start');
      renderHeader();
      if (wasCalling) speak(game.called);
    } else if (Core.pause(game)) {
      renderHeader();
    }
  }

  function pauseGame() {
    if (game && Core.pause(game)) renderHeader();
  }

  function onGameOver() {
    if (Core.isSolo(game)) recordSoloTime();
    audio.play('end');
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  function flagMiss(i) {
    const button = el.field.querySelector(`.n[data-i="${i}"]`);
    if (!button) return;
    button.classList.remove('miss');
    void button.offsetWidth;
    button.classList.add('miss');
    setTimeout(() => button.classList.remove('miss'), 600);
  }

  function pick(i) {
    const wanted = game.called;
    const result = Core.pick(game, i);
    if (result === 'found') {
      if (game.phase === 'over') onGameOver();
      else audio.play('find');
      sync();
      if (Core.isSolo(game) && game.phase === 'search') speak(game.called);
    } else if (result === 'wrong') {
      flagMiss(i);
      audio.play('wrong');
      if (game.phase === 'over') {
        onGameOver();
        renderHeader();
        return;
      }
      let cost = '';
      if (game.penalty && Core.isSolo(game)) cost = ` +${game.penalty / 1000} s.`;
      else if (game.penalty && game.timer) cost = ` −${game.penalty / 1000} s.`;
      nudge(`That's ${game.items[i].n}, not ${wanted}.${cost}`);
      renderClocks();
    } else if (result === 'not-started') {
      if (padOpen()) nudge('Type the number on the keypad first.');
      else nudge(Core.isSolo(game) ? 'Press Start first.' : 'Press Start first, then search.');
    } else if (result === 'paused') {
      nudge('Resume the clock first.');
    }
  }

  function undo() {
    if (!game || Core.isSolo(game) || !Core.undo(game)) return;
    // an undo can reopen a finished game; the next ending should show its card again
    view.peek = false;
    sync();
  }

  function setMusic(on) {
    settings.music = on;
    saveSettings();
    audio.setMusic(on);
    renderMusicButton();
  }

  function renderMusicButton() {
    el.music.setAttribute('aria-pressed', settings.music);
    el.music.setAttribute('aria-label', settings.music ? 'Turn music off' : 'Turn music on');
  }

  // --- the clock ---

  let lastFrame = 0;
  let lastTickSecond = null;
  function frame(t) {
    if (game) {
      // a long gap (a stalled tab) counts as at most a quarter second
      if (Core.tick(game, Math.min(250, t - lastFrame))) {
        onGameOver();
        renderHeader();
      } else if (game.phase === 'search' && (game.timer || Core.isSolo(game))) {
        renderClocks();
      }
      countdownTicks();
    }
    lastFrame = t;
    requestAnimationFrame(frame);
  }

  // a tick each second through the seeker's last ten seconds
  function countdownTicks() {
    if (!Core.isLowOnTime(game)) {
      lastTickSecond = null;
      return;
    }
    const second = Math.ceil(game.times[Core.seekerOf(game)] / 1000);
    if (lastTickSecond !== null && second !== lastTickSecond) audio.play('tick');
    lastTickSecond = second;
  }

  // --- input ---

  el.field.addEventListener('click', (e) => {
    const button = e.target.closest('.n');
    if (button && game) pick(Number(button.dataset.i));
  });
  el.pad.addEventListener('click', (e) => {
    const key = e.target.closest('[data-k]');
    if (key) padKey(key.dataset.k);
  });
  el.go.addEventListener('click', primary);
  el.undo.addEventListener('click', undo);
  el.overUndo.addEventListener('click', undo);
  el.newBoard.addEventListener('click', newGame);
  el.overNew.addEventListener('click', newGame);
  el.overPeek.addEventListener('click', () => {
    view.peek = true;
    renderHeader();
  });
  el.music.addEventListener('click', () => setMusic(!settings.music));

  const typing = (e) => el.dialog.open || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
  document.addEventListener('keydown', (e) => {
    if (typing(e) || !game) return;
    const key = e.key.toLowerCase();
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;

    if (padOpen() && plain) {
      if (/^\d$/.test(key)) return padKey(key);
      if (key === '-') return padKey('neg');
      if (key === 'backspace') {
        e.preventDefault();
        return padKey('back');
      }
      if (key === 'enter') {
        e.preventDefault();
        return padKey('go');
      }
    }
    if (e.code === 'Space') {
      // Space belongs to the game, so a focused button must not also activate on keyup (see below)
      e.preventDefault();
      if (!e.repeat && game.phase !== 'search') primary();
    } else if (key === 'escape' || key === 'p') {
      pauseGame();
    } else if (key === 'z' && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (key === 'm' && plain) {
      setMusic(!settings.music);
    }
  });
  document.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && !typing(e)) e.preventDefault();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pauseGame();
      audio.sleep();
      if ('speechSynthesis' in window) speechSynthesis.cancel();
    } else {
      keepScreenOn();
      audio.wake();
    }
  });

  // --- full screen ---

  if (!document.fullscreenEnabled) el.fullscreen.hidden = true;
  el.fullscreen.addEventListener('click', () => {
    const request = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen();
    request.catch(() => {});
  });
  document.addEventListener('fullscreenchange', () => {
    const label = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
    el.fullscreen.setAttribute('aria-label', label);
    el.fullscreen.title = label;
  });

  // --- keep a phone's screen on while the board is out on the table ---

  let wakeLock = null;
  async function keepScreenOn() {
    if (wakeLock || !navigator.wakeLock || document.hidden) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
      });
    } catch {
      // refused (battery saver, or no permission): the screen just follows its normal timeout
    }
  }
  document.addEventListener('pointerdown', keepScreenOn, { once: true });

  // --- settings dialog ---

  const radio = (name) => el.form.querySelector(`input[name="${name}"]:checked`)?.value;
  const setRadio = (name, value) => {
    for (const input of el.form.querySelectorAll(`input[name="${name}"]`)) input.checked = input.value === value;
  };

  const readForm = () => ({
    mode: radio('mode'),
    level: radio('level'),
    p1: el.input.p1.value,
    p2: el.input.p2.value,
    count: el.input.count.value,
    min: el.input.min.value,
    max: el.input.max.value,
    timer: el.input.timer.checked,
    secs: el.input.secs.value,
    verify: el.input.verify.checked,
    penalty: el.input.penalty.value,
    speak: el.input.speak.checked,
    tilt: el.input.tilt.checked,
    sfx: el.input.sfx.checked,
    music: settings.music,
  });

  // shows only the settings that apply, and explains how the range and count will be used
  function updateForm() {
    const raw = readForm();
    const applied = Core.sanitizeSettings(raw);
    const solo = applied.mode === 'solo';

    el.show.p2.hidden = solo;
    el.p1Label.textContent = solo ? 'Your name' : 'Player 1';
    el.show.timer.hidden = solo;
    el.show.secs.hidden = solo || !applied.timer;
    el.show.verify.hidden = solo;
    el.show.verifyNote.hidden = solo || !applied.verify;
    el.show.penalty.hidden = !solo && !(applied.verify && applied.timer);
    el.penaltyLabel.textContent = solo ? 'Seconds added per wrong tap' : 'Seconds lost per wrong tap';
    el.show.speak.hidden = !solo;
    el.levelNote.textContent = LEVEL_NOTES[applied.level];

    const size = applied.max - applied.min + 1;
    const range = `${applied.min} to ${applied.max}`;
    const sameEnds = raw.min !== '' && raw.max !== '' && Math.round(raw.min) === Math.round(raw.max);
    if (sameEnds) el.rangeNote.textContent = 'The range needs at least two numbers, so it will be widened by one.';
    else if (Number(raw.count) > size) el.rangeNote.textContent = `${range} holds only ${size} numbers, so the board will show ${size}.`;
    else el.rangeNote.textContent = `${range} holds ${size} numbers. Each appears at most once.`;
  }

  el.settings.addEventListener('click', () => {
    pauseGame();
    const { input } = el;
    setRadio('mode', settings.mode);
    setRadio('level', settings.level);
    input.p1.value = settings.p1;
    input.p2.value = settings.p2;
    input.count.value = settings.count;
    input.min.value = settings.min;
    input.max.value = settings.max;
    input.timer.checked = settings.timer;
    input.secs.value = settings.secs;
    input.verify.checked = settings.verify;
    input.penalty.value = settings.penalty;
    input.speak.checked = settings.speak;
    input.tilt.checked = settings.tilt;
    input.sfx.checked = settings.sfx;
    updateForm();
    el.dialog.showModal();
  });
  el.form.addEventListener('input', updateForm);
  $('#sCancel').addEventListener('click', () => el.dialog.close());
  el.form.addEventListener('submit', (e) => {
    e.preventDefault();
    settings = Core.sanitizeSettings(readForm());
    saveSettings();
    audio.setEffects(settings.sfx);
    el.dialog.close();
    newGame();
  });

  // --- start ---

  let resizeTimer = 0;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(onResize, 120);
  }).observe(el.field);

  async function start() {
    // the layout measures text, so wait for the board fonts (they are small and local; give up after 2.5s)
    let fontsLoaded = false;
    const fonts = Promise.all(
      FONTS.map(([family, weight]) => document.fonts.load(`${weight} 40px "${family}"`, '0123456789').catch(() => {}))
    ).then(() => {
      fontsLoaded = true;
    });
    await Promise.race([fonts, new Promise((resolve) => setTimeout(resolve, 2500))]);

    ready = true;
    newGame();
    requestAnimationFrame((t) => {
      lastFrame = t;
      requestAnimationFrame(frame);
    });
    keepScreenOn();

    renderMusicButton();
    if (settings.music) {
      // music saved as on can only start after the first tap or key press
      const resume = () => audio.setMusic(settings.music);
      document.addEventListener('pointerdown', resume, { once: true });
      document.addEventListener('keydown', resume, { once: true });
    }

    // fonts that arrive late change the text sizes, so redo an untouched board with real measurements
    if (!fontsLoaded) {
      fonts.then(() => {
        if (game.phase !== 'over' && Core.untouched(game)) layout();
      });
    }
  }

  start();
})();
