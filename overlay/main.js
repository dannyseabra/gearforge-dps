// GearforgeOverlay main process: a frameless always-on-top DPS meter for
// Soulbound. It tails the game's own combat log (a local file, officially
// sanctioned for personal parse tools) and ships complete lines to the
// renderer over a contextBridge IPC channel. Read-only; nothing is uploaded.
//
// Security posture (deliberate, this is an open-source trust project):
//   - contextIsolation: true, nodeIntegration: false, sandbox: true
//   - the renderer gets a tiny whitelisted API (see preload.js), no Node
//   - the only network traffic the app makes is <img> loads of ability icons
//     from gearforge.dannyseabra.design (see renderer/index.html's CSP)
"use strict";

const { app, BrowserWindow, Tray, Menu, dialog, globalShortcut, ipcMain, screen, nativeImage } = require("electron");
const fs = require("fs");
const path = require("path");

const LOGS_DIR = process.env.SBW_COMBAT_LOGS ||
  path.join(process.env.LOCALAPPDATA || "", "worldwidewebb", "combat_logs");
const POLL_MS = 250;        // tail cadence
const LIST_MS = 2000;       // dropdown listing cadence
const MAX_READ = 4 * 1024 * 1024; // per-tick read cap; a 27MB backlog streams over a few ticks

// ---------- settings (position/size/opacity/idle mode) ----------
const settingsPath = () => path.join(app.getPath("userData"), "settings.json");
let settings = {};
function loadSettings() {
  try { settings = JSON.parse(fs.readFileSync(settingsPath(), "utf8")); } catch { settings = {}; }
}
let saveTimer = null;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2)); } catch {}
  }, 250);
}

// ---------- window ----------
let win = null, tray = null;
let clickThrough = false;

function visibleOnSomeDisplay(b) {
  return screen.getAllDisplays().some(d => {
    const a = d.workArea;
    return b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y;
  });
}

function createWindow() {
  // height includes the 36px transparent strip that floats the close button
  // above the panel frame (round-3 design)
  const bounds = { width: 420, height: 596, ...(settings.bounds || {}) };
  if (bounds.x !== undefined && !visibleOnSomeDisplay(bounds)) { delete bounds.x; delete bounds.y; }
  win = new BrowserWindow({
    ...bounds,
    frame: false,
    resizable: true,
    alwaysOnTop: true,
    transparent: true,  // only #panel paints; the strip above it shows the game
    icon: path.join(__dirname, "assets", "gearforge.ico"), // Danny's pixel gear
    minWidth: 280,
    minHeight: 236,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setAlwaysOnTop(true, "screen-saver"); // stays above borderless-fullscreen games
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  win.removeMenu();
  const remember = () => { if (!win.isMinimized()) { settings.bounds = win.getBounds(); saveSettings(); } };
  win.on("moved", remember);
  win.on("resized", remember);
  win.on("closed", () => { win = null; });
}

const clampOpacity = v => Math.min(1.0, Math.max(0.4, Math.round(v * 10) / 10));
// opacity is CSS-applied by the renderer: the window is transparent (for the
// floating close button), and win.setOpacity is unreliable on transparent
// windows on Windows
function sendOpacity() {
  if (win && !win.isDestroyed())
    win.webContents.send("gfdps:opacity", clampOpacity(settings.opacity ?? 1));
}
function nudgeOpacity(delta) {
  if (!win) return;
  settings.opacity = clampOpacity((settings.opacity ?? 1) + delta);
  sendOpacity();
  sendSettings(); // keeps the popover's slider in step with the hotkey
  saveSettings();
}

// ---------- renderer-editable prefs (the settings popover) ----------
// The renderer sends partial patches; main validates every field, stores it,
// and echoes the full clamped object back. Nothing from the page is trusted.
const IDLE_MODES = ["off", "fade", "collapse", "hide"];
const DEFAULTS = { opacity: 1, idleMode: "off", idleDelay: 5, idleFade: 0.15 };
const num = (v, lo, hi, dflt) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt;
function prefs() {
  return {
    opacity: clampOpacity(settings.opacity ?? DEFAULTS.opacity),
    idleMode: IDLE_MODES.includes(settings.idleMode) ? settings.idleMode : DEFAULTS.idleMode,
    idleDelay: Math.round(num(settings.idleDelay, 0, 30, DEFAULTS.idleDelay)),
    idleFade: Math.round(num(settings.idleFade, 0, 0.5, DEFAULTS.idleFade) * 20) / 20,
  };
}
function sendSettings() { send("gfdps:settings", prefs()); }

function setClickThrough(on) {
  clickThrough = on;
  if (!win) return;
  // forward:true keeps mouse-move events flowing so hover tooltips in the
  // game underneath behave; the overlay itself ignores all mouse input
  win.setIgnoreMouseEvents(on, { forward: true });
  win.webContents.send("gfdps:clickthrough", on);
  buildTray();
}

// ---------- tray ----------
function showAbout() {
  dialog.showMessageBox({
    type: "info",
    title: "About GearforgeOverlay",
    message: "GearforgeOverlay " + app.getVersion(),
    detail:
      "Open-source overlay DPS meter for Soulbound.\n" +
      "Combat logs are read locally from this computer; nothing is uploaded.\n" +
      "Source: https://github.com/dannyseabra/gearforge-dps\n\n" +
      "Hotkeys:\n" +
      "  Ctrl+Alt+D - toggle click-through\n" +
      "  Ctrl+Alt+Up / Ctrl+Alt+Down - opacity\n\n" +
      "This project is an independent creation and is not affiliated with, " +
      "endorsed, or sponsored by Soulbound.\n\n" +
      "Created using Soulbound content under the terms of the Soulbound Fan " +
      "Content Policy. This content is not officially affiliated with or " +
      "endorsed by Soulbound.",
  });
}

function buildTray() {
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "assets", "gear-tray.png")));
    tray.setToolTip("GearforgeOverlay");
    tray.on("click", () => { if (win) win.isVisible() ? win.hide() : win.show(); });
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Show/Hide", click: () => { if (win) win.isVisible() ? win.hide() : win.show(); } },
    { label: "Click-through (Ctrl+Alt+D)", type: "checkbox", checked: clickThrough,
      click: () => setClickThrough(!clickThrough) },
    { type: "separator" },
    { label: "About", click: showAbout },
    { type: "separator" },
    { label: "Quit", click: () => app.quit() },
  ]));
}

// ---------- combat log tailer ----------
// Newest .log in LOGS_DIR (or an explicit renderer pick), polled every 250ms
// with a byte offset. Only complete lines are shipped; the trailing partial
// line waits for its newline. A shrink or a different newest file resets.
const tail = { pick: "", file: "", offset: 0, partial: "" };
let rendererReady = false; // no lines are shipped until the page can hear them

function listLogs() {
  let entries;
  try { entries = fs.readdirSync(LOGS_DIR); } catch { return null; } // folder missing
  const out = [];
  for (const name of entries) {
    if (!name.endsWith(".log")) continue;
    try {
      const st = fs.statSync(path.join(LOGS_DIR, name));
      if (st.isFile()) out.push({ name, mtime: st.mtimeMs, size: st.size });
    } catch {}
  }
  out.sort((a, b) => b.mtime - a.mtime); // newest first
  return out;
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function tailTick() {
  if (!rendererReady) return;
  const files = listLogs();
  if (files === null) { send("gfdps:status", "logs folder not found: " + LOGS_DIR); return; }
  if (!files.length) { send("gfdps:status", "no logs yet"); return; }
  let target = files[0];
  if (tail.pick) {
    const p = files.find(f => f.name === tail.pick);
    if (p) target = p;
  }
  if (target.name !== tail.file) {
    tail.file = target.name; tail.offset = 0; tail.partial = "";
    console.log(`tailing ${target.name} (${target.size} bytes)`);
    send("gfdps:reset", { file: target.name });
  }
  let size;
  try { size = fs.statSync(path.join(LOGS_DIR, target.name)).size; } catch { return; }
  if (size < tail.offset) { // rotation/truncate
    tail.offset = 0; tail.partial = "";
    console.log(`log shrank, re-tailing ${target.name} (${size} bytes)`);
    send("gfdps:reset", { file: target.name });
  }
  if (size <= tail.offset) return;
  const want = Math.min(size - tail.offset, MAX_READ);
  const buf = Buffer.alloc(want);
  let read = 0, fd;
  try {
    fd = fs.openSync(path.join(LOGS_DIR, target.name), "r");
    read = fs.readSync(fd, buf, 0, want, tail.offset);
  } catch { return; }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
  if (read <= 0) return;
  tail.offset += read;
  const lines = (tail.partial + buf.toString("utf8", 0, read)).split("\n");
  tail.partial = lines.pop(); // keep the incomplete trailing line
  if (lines.length) send("gfdps:lines", lines);
}

function listTick() {
  const files = listLogs();
  send("gfdps:files", (files || []).map(f => f.name));
}

// ---------- IPC from the renderer ----------
ipcMain.on("gfdps:pick", (e, name) => {
  tail.pick = String(name || "");
  tail.file = ""; // force a re-tail (full read) of the new target next tick
});
// the floating X hides to the tray; Quit stays in the tray menu
ipcMain.on("gfdps:hide", () => { if (win) win.hide(); });
ipcMain.on("gfdps:settings", (e, patch) => {
  if (!patch || typeof patch !== "object") return;
  for (const k of Object.keys(DEFAULTS)) if (k in patch) settings[k] = patch[k];
  Object.assign(settings, prefs()); // store the clamped values, not the raw patch
  saveSettings();
  sendSettings();
});
// idle "hide" mode: the renderer decides when (it owns combat state), main
// does the window work. showInactive so the game keeps keyboard focus.
ipcMain.on("gfdps:idle", (e, on) => {
  if (!win || win.isDestroyed()) return;
  if (on) win.hide(); else if (!win.isVisible()) win.showInactive();
});
ipcMain.on("gfdps:report", (e, info) => {
  // smoke-test observability: the renderer confirms what it has parsed
  if (info && info.ready) {
    // sent on every page load: start (or restart, after a reload) the stream
    // from byte 0 so the renderer never misses the head of the file
    rendererReady = true;
    tail.file = "";
    sendOpacity(); // the renderer applies the remembered opacity via CSS
    sendSettings();
    console.log("renderer ready");
  } else {
    console.log(`renderer parsed ${info.events} events from ${info.file || "?"}`);
  }
});

// ---------- app lifecycle ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => { if (win) { win.show(); win.focus(); } });
  app.whenReady().then(() => {
    loadSettings();
    createWindow();
    buildTray();
    globalShortcut.register("Control+Alt+D", () => setClickThrough(!clickThrough));
    globalShortcut.register("Control+Alt+Up", () => nudgeOpacity(+0.1));
    globalShortcut.register("Control+Alt+Down", () => nudgeOpacity(-0.1));
    setInterval(tailTick, POLL_MS);
    setInterval(listTick, LIST_MS);
    listTick();
    console.log("reading:", LOGS_DIR);
  });
  app.on("will-quit", () => globalShortcut.unregisterAll());
  app.on("window-all-closed", () => app.quit());
}
