# Number hunt

A number-finding party game. Numbers are scattered across the screen in 24 different fonts and angles, all
drawn at the same height so none stands out.

- **Two players:** one player calls a number and the other races to find and tap it while a chess-style
  clock runs. Found numbers get circled in the finder's colour, and the finder calls next. With
  **Caller types the number** on, the caller enters the number on a keypad instead of saying it; the game
  then shows the number to find, refuses wrong taps and can take time off for each one.
- **Solo:** the game calls random numbers (and can say them out loud) and a stopwatch runs until the board
  is clear. Wrong taps add time. Your best time is kept for each board setup.

Three difficulty levels: **Easy** uses the clearer fonts and gentle tilts, **Normal** uses all 24 fonts,
and **Hard** fills most of the board with lookalikes such as 68 and 86, 17 and 71, or 5 and −5.

## Play

Open `index.html` in a browser. It also works straight from disk and offline, because the fonts are bundled.

| Key | Action |
| --- | --- |
| Space | Start the clock, resume, or start a new board when the game is over |
| 0–9, −, Backspace, Enter | Type on the caller's keypad |
| Esc or P | Pause |
| Cmd/Ctrl + Z | Undo the last find |
| M | Background music on or off |

Settings (the gear button) choose two players or solo, the difficulty, the names, how many numbers and
their range, the time per player or no timer, whether the caller types the number and what a wrong tap
costs, whether numbers are tilted, and the sound effects. They are remembered in the browser.

## How it is built

No build step and no dependencies. The scripts are classic `<script>` tags rather than ES modules so the
game also runs from `file://`.

| Path | What it holds |
| --- | --- |
| `index.html` | Markup |
| `css/style.css` | Styles, light and dark |
| `js/core.js` | The game rules and the board layout. No DOM access, so it is tested in Node |
| `js/audio.js` | Background music and sound effects, synthesised with Web Audio |
| `js/app.js` | The page: drawing, input, the keypad, measuring text, saved settings and best times, speech |
| `fonts/` | Self-hosted fonts; the 24 board fonts are subset to digits and the minus sign |
| `tests/core.test.js` | Tests for `core.js` |

All changes to the game go through `core.js` (`startSearch`, `callNumber`, `pause`, `pick`, `undo`, `tick`), which
also documents the game stages. `app.js` calls those and then redraws: `build()` creates the number
buttons after a layout or resize, and `sync()` applies the game state to them.

## Test

```sh
npm test
```

Needs Node 22 or newer; nothing to install.

## Fonts

All fonts come from Google Fonts and are licensed under the SIL Open Font License or Apache 2.0.
