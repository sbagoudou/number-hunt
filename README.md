# Number hunt

A two-player party game. Numbers are scattered across the screen in 24 different fonts and angles, all drawn
at the same height so none stands out. One player calls a number out loud and the other races to find and
tap it while a chess-style clock runs. Found numbers get circled in the finder's colour, and the finder calls next.

## Play

Open `index.html` in a browser. It also works straight from disk and offline, because the fonts are bundled.

| Key | Action |
| --- | --- |
| Space | Start the clock, resume, or start a new board when the game is over |
| Esc or P | Pause |
| Cmd/Ctrl + Z | Undo the last find |
| M | Background music on or off |

Settings (the gear button) set the player names, how many numbers, their range, the time per player or no
timer, and whether numbers are tilted. They are remembered in the browser.

## How it is built

No build step and no dependencies. The scripts are classic `<script>` tags rather than ES modules so the
game also runs from `file://`.

| Path | What it holds |
| --- | --- |
| `index.html` | Markup |
| `css/style.css` | Styles, light and dark |
| `js/core.js` | The game rules and the board layout. No DOM access, so it is tested in Node |
| `js/music.js` | Background music, synthesised with Web Audio |
| `js/app.js` | The page: drawing, input, measuring text, saved settings |
| `fonts/` | Self-hosted fonts; the 24 board fonts are subset to digits and the minus sign |
| `tests/core.test.js` | Tests for `core.js` |

All changes to the game go through `core.js` (`startSearch`, `pause`, `pick`, `undo`, `tick`), which
also documents the game stages. `app.js` calls those and then redraws: `build()` creates the number
buttons after a layout or resize, and `sync()` applies the game state to them.

## Test

```sh
npm test
```

Needs Node 22 or newer; nothing to install.

## Fonts

All fonts come from Google Fonts and are licensed under the SIL Open Font License or Apache 2.0.
