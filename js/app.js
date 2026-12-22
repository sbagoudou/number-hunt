/*
 * Number hunt: the page. Owns the DOM, input, measuring text for the layout, saved settings, the
 * screen wake lock and the music button. Every change to the game goes through core.js; this file
 * calls it and then redraws.
 *
 * Drawing has two levels:
 *   build()  creates the number buttons; only after a layout or a resize
 *   sync()   applies the game state (found, last find, header, clocks, end card) to what is there
 * A find or an undo only syncs, so the ring drawing animation plays just for the number just found.
 */
(() => {
  const Core = NumberHuntCore;
  const STORAGE_KEY = 'numberhunt';

  // [family, weight, fallback]; the weights must match fonts/fonts.css
  const FONTS = [
    ['Abril Fatface', 400, 'serif'],
    ['Archivo Black', 400, 'sans-serif'],
    ['Bebas Neue', 400, 'sans-serif'],
    ['Black Ops One', 400, 'sans-serif'],
    ['Bungee', 400, 'sans-serif'],
    ['Caveat', 700, 'cursive'],
    ['Cinzel', 800, 'serif'],
    ['Dancing Script', 700, 'cursive'],
    ['Fredoka', 600, 'sans-serif'],
    ['Josefin Sans', 700, 'sans-serif'],
    ['Lobster', 400, 'cursive'],
    ['Monoton', 400, 'sans-serif'],
    ['Oswald', 600, 'sans-serif'],
    ['Pacifico', 400, 'cursive'],
    ['Permanent Marker', 400, 'cursive'],
    ['Playfair Display', 900, 'serif'],
    ['Press Start 2P', 400, 'monospace'],
    ['Righteous', 400, 'sans-serif'],
    ['Rubik Mono One', 400, 'sans-serif'],
    ['Shrikhand', 400, 'serif'],
    ['Silkscreen', 400, 'monospace'],
    ['Space Mono', 700, 'monospace'],
    ['Special Elite', 400, 'serif'],
    ['Zilla Slab', 700, 'serif'],
  ];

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
    dialog: $('#dlg'),
    form: $('#frm'),
    rangeNote: $('#rangeNote'),
    secsField: $('#secsF'),
    input: {
      p1: $('#sP1'),
      p2: $('#sP2'),
      count: $('#sCount'),
      min: $('#sMin'),
      max: $('#sMax'),
      timer: $('#sTimer'),
      secs: $('#sSecs'),
      tilt: $('#sTilt'),
    },
  };

  const escapeHtml = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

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
  // the board size the current layout was made for, and whether the end card is hidden to see the board
  const view = { W: 0, H: 0, peek: false };

  const music = NumberHuntMusic.create(() => ({
    busy: !!game && game.phase === 'search',
    low: !!game && Core.isLowOnTime(game),
  }));

  // --- settings storage ---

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

  function endMessage() {
    const { why, winner, loser } = game.end;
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

  function renderHeader() {
    const caller = playerName(game.turn);
    const seeker = playerName(Core.seekerOf(game));
    const setGo = (html) => {
      el.go.hidden = !html;
      if (html) el.go.innerHTML = html;
    };

    switch (game.phase) {
      case 'call':
        el.status.textContent = `${caller}, call out a number.`;
        el.sub.textContent = `${seeker}'s clock starts when you press Start.`;
        setGo(`Start ${escapeHtml(seeker)}'s clock <kbd>Space</kbd>`);
        break;
      case 'search':
        el.status.textContent = game.timer ? `${seeker}, find it.` : `${caller} calls, ${seeker} finds.`;
        el.sub.textContent = game.timer ? 'Tap the number to stop your clock.' : 'Tap the number when you spot it.';
        setGo(game.timer ? 'Pause' : '');
        break;
      case 'pause':
        el.status.textContent = 'Paused.';
        el.sub.textContent = `${seeker} is searching.`;
        setGo('Resume <kbd>Space</kbd>');
        break;
      case 'over': {
        const { title, text } = endMessage();
        el.status.textContent = el.overTitle.textContent = title;
        el.sub.textContent = el.overText.textContent = text;
        setGo('New board <kbd>Space</kbd>');
        el.overTally.innerHTML = [0, 1]
          .map(
            (i) =>
              `<div><b>${game.found[i]}</b>${escapeHtml(playerName(i))} found` +
              (game.timer ? `<small>${Core.formatTime(game.times[i])} left</small>` : '') +
              '</div>'
          )
          .join('');
        el.overUndo.hidden = !game.history.length;
        break;
      }
    }
    el.undo.disabled = !game.history.length;
    el.over.hidden = game.phase !== 'over' || view.peek;
    renderClocks();
  }

  function renderClocks() {
    const seeker = Core.seekerOf(game);
    const searching = game.timer && game.phase === 'search';
    el.clocks.forEach((clock, i) => {
      clock.querySelector('.nm').textContent = playerName(i);
      clock.querySelector('.tm').textContent = Core.formatTime(game.times[i]);
      clock.querySelector('.role').textContent =
        game.phase === 'over'
          ? `${game.found[i]} found`
          : `${i === game.turn ? 'calls' : 'searches'} · ${game.found[i]} found`;
      clock.classList.toggle('act', searching && i === seeker);
      clock.classList.toggle('low', searching && i === seeker && Core.isLowOnTime(game));
      clock.classList.toggle('out', game.phase === 'over' && game.end.loser === i);
    });
    document.body.classList.toggle('notimer', !game.timer);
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

  // --- actions ---

  function newGame() {
    game = Core.createGame(settings, FONTS.length);
    view.peek = false;
    layout();
  }

  // the big header button and the Space key: start, pause, resume, or a new board when the game is over
  function primary() {
    if (!game) return;
    if (game.phase === 'over') newGame();
    else if (Core.startSearch(game) || Core.pause(game)) renderHeader();
  }

  function pauseGame() {
    if (game && Core.pause(game)) renderHeader();
  }

  function pick(i) {
    const result = Core.pick(game, i);
    if (result === 'found') {
      sync();
    } else if (result === 'not-started') {
      nudge('Press Start first, then search.');
    } else if (result === 'paused') {
      nudge('Resume the clock first.');
    }
  }

  function undo() {
    if (!game || !Core.undo(game)) return;
    // an undo can reopen a finished game; the next ending should show its card again
    view.peek = false;
    sync();
  }

  function setMusic(on) {
    settings.music = on;
    saveSettings();
    music.set(on);
    renderMusicButton();
  }

  function renderMusicButton() {
    el.music.setAttribute('aria-pressed', settings.music);
    el.music.setAttribute('aria-label', settings.music ? 'Turn music off' : 'Turn music on');
  }

  // --- the clock ---

  let lastFrame = 0;
  function frame(t) {
    if (game) {
      // a long gap (a stalled tab) counts as at most a quarter second
      if (Core.tick(game, Math.min(250, t - lastFrame))) renderHeader();
      else if (game.timer && game.phase === 'search') renderClocks();
    }
    lastFrame = t;
    requestAnimationFrame(frame);
  }

  // --- input ---

  el.field.addEventListener('click', (e) => {
    const button = e.target.closest('.n');
    if (button && game) pick(Number(button.dataset.i));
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
    if (e.code === 'Space') {
      // Space belongs to the game, so a focused button must not also activate on keyup (see below)
      e.preventDefault();
      if (!e.repeat && game.phase !== 'search') primary();
    } else if (key === 'escape' || key === 'p') {
      pauseGame();
    } else if (key === 'z' && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (key === 'm' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      setMusic(!settings.music);
    }
  });
  document.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && !typing(e)) e.preventDefault();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pauseGame();
      music.sleep();
    } else {
      keepScreenOn();
      music.wake();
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

  const readForm = () => ({
    p1: el.input.p1.value,
    p2: el.input.p2.value,
    count: el.input.count.value,
    min: el.input.min.value,
    max: el.input.max.value,
    timer: el.input.timer.checked,
    secs: el.input.secs.value,
    tilt: el.input.tilt.checked,
    music: settings.music,
  });

  // explains how the range and count will be applied, using the same rules as Apply
  function updateFormNote() {
    const raw = readForm();
    const applied = Core.sanitizeSettings(raw);
    const size = applied.max - applied.min + 1;
    const range = `${applied.min} to ${applied.max}`;
    const sameEnds = raw.min !== '' && raw.max !== '' && Math.round(raw.min) === Math.round(raw.max);
    if (sameEnds) el.rangeNote.textContent = 'The range needs at least two numbers, so it will be widened by one.';
    else if (Number(raw.count) > size) el.rangeNote.textContent = `${range} holds only ${size} numbers, so the board will show ${size}.`;
    else el.rangeNote.textContent = `${range} holds ${size} numbers. Each appears at most once.`;
    el.secsField.hidden = !raw.timer;
  }

  el.settings.addEventListener('click', () => {
    pauseGame();
    const { input } = el;
    input.p1.value = settings.p1;
    input.p2.value = settings.p2;
    input.count.value = settings.count;
    input.min.value = settings.min;
    input.max.value = settings.max;
    input.timer.checked = settings.timer;
    input.secs.value = settings.secs;
    input.tilt.checked = settings.tilt;
    updateFormNote();
    el.dialog.showModal();
  });
  for (const input of [el.input.min, el.input.max, el.input.count, el.input.timer]) {
    input.addEventListener('input', updateFormNote);
  }
  $('#sCancel').addEventListener('click', () => el.dialog.close());
  el.form.addEventListener('submit', (e) => {
    e.preventDefault();
    settings = Core.sanitizeSettings(readForm());
    saveSettings();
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
      const resume = () => music.set(settings.music);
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
