# gearforge-dps

Open-source DPS tools for [Soulbound](https://soulbound.game), companions to
[Gearforge](https://gearforge.dannyseabra.design). Two small programs, one
repo, so every line of code you might run is inspectable:

- **overlay/** - GearforgeOverlay, a native in-game overlay DPS meter
  (Electron). A frameless always-on-top window that tails Soulbound's combat
  log and shows live per-ability damage with crit / heavy / devastating
  breakdowns, a room timeline, and healing/shield tracking.
- **bridge/** - GearforgeDPS bridge (Go), the tiny local companion for the
  web meter at gearforge.dannyseabra.design/dps. Browsers cannot read the
  game's log folder, so this serves it to the web page on 127.0.0.1 only.

## Why open source

Tools that read your game files deserve scrutiny. This code is public so you
can see exactly what it does - and, just as importantly, what it does not do.

**Your combat logs are read locally and nothing is uploaded.** The game
writes its combat log to your own disk (an officially sanctioned feature for
personal parse tools); these programs only ever read that file. The overlay's
sole network traffic is fetching ability icon images from the Gearforge site;
its renderer has a Content-Security-Policy with no `connect-src` at all. The
bridge listens on 127.0.0.1 only and accepts requests only from the Gearforge
site and localhost dev origins.

## GearforgeOverlay (overlay/)

Reads the newest `*.log` in `%LOCALAPPDATA%\worldwidewebb\combat_logs`
(override the folder with the `SBW_COMBAT_LOGS` environment variable). Enable
combat logging in the game's settings first.

Hotkeys (global):

| Keys | Action |
| --- | --- |
| `Ctrl+Alt+D` | Toggle click-through (mouse ignores the overlay; header turns gold) |
| `Ctrl+Alt+Up` / `Ctrl+Alt+Down` | Nudge opacity (0.4 to 1.0) |

Drag the window by its header strip. The floating X above the panel hides
the overlay to the tray; the tray icon has Show/Hide, Click-through, About,
and Quit. Position, size, and opacity are remembered. The log dropdown
replays any previous run; "Live" follows the newest. The timeline across the
top shows each floor as a numbered stop: shape and colour give the room type
(combat circle, gold chest square, red boss diamond, green gathering diamond,
blue upgrade square), with the combat clock at each floor's end underneath.

Build:

```
cd overlay
npm ci
npm run build     # portable exe in overlay/dist/GearforgeOverlay.exe
```

Or run from source with `npm start`.

## Bridge (bridge/)

Build:

```
cd bridge
go build -o GearforgeDPS.exe
```

It is a console program on purpose: the window shows what it is reading and
serving, and closing the window stops it.

## Notices

This project is an independent creation and is not affiliated with, endorsed,
or sponsored by Soulbound.

Created using Soulbound content under the terms of the Soulbound Fan Content
Policy. This content is not officially affiliated with or endorsed by
Soulbound.

No game art ships in this repository; the overlay loads ability icons at
runtime from the Gearforge site.

## License

MIT - see [LICENSE](LICENSE).
