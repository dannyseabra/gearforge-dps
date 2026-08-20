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

<p align="center">
  <img src="screenshots/overlay.png" width="360" alt="The overlay: floor timeline, DPS, crit/heavy/devastating chances, per-ability split bars, healing and shield lines">
</p>

![The overlay pinned over a boss fight](screenshots/ingame.jpg)

## How to install

No installer, no dependencies - each tool is a single portable exe.

1. Go to the [latest release](https://github.com/dannyseabra/gearforge-dps/releases/latest).
2. Download what you want:
   - **GearforgeOverlay.exe** - the in-game overlay meter (most people want this).
   - **GearforgeDPS.exe** - only if you prefer the web meter at
     [gearforge.dannyseabra.design/dps](https://gearforge.dannyseabra.design/dps);
     run it and the web page finds it automatically.
3. In Soulbound, enable **combat logging** in the game settings.
4. Double-click the exe. **Windows SmartScreen will warn on first run** - that
   is what Windows says about every program from a small developer without a
   paid code-signing certificate. Click "More info", then "Run anyway". You
   only see it once.
5. Play. The meter picks up each run by itself.

### Verify your download

Two independent checks, because "trust me" is not a security model:

- **Checksum.** In PowerShell: `Get-FileHash .\GearforgeOverlay.exe` - the
  SHA-256 must match the value published in the release notes.
- **VirusTotal.** Each release's notes link the VirusTotal report for the
  exact files uploaded (the link is keyed to the file's hash, so it can only
  ever show a scan of the very bytes you downloaded). The v0.1.0 overlay
  scored [0/67 - no vendor flagged it](https://www.virustotal.com/gui/file/5accf7566b8db54a7cdfc0136d1ee1a84c137407b79544f286490e414cfc2a61).
  If a future unsigned build ever trips a heuristic engine, the tie-breaker
  is this repo: read the source and build the exe yourself to compare.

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
