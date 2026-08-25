// The renderer's entire window into the system. Nothing here can read
// arbitrary files or open sockets: main does the log reading and pushes
// complete lines; the renderer can only pick which log to follow and report
// its parse count back (used for smoke tests / diagnostics).
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("gfdps", {
  onLines: cb => ipcRenderer.on("gfdps:lines", (e, lines) => cb(lines)),
  onReset: cb => ipcRenderer.on("gfdps:reset", (e, info) => cb(info)),
  onFiles: cb => ipcRenderer.on("gfdps:files", (e, names) => cb(names)),
  onStatus: cb => ipcRenderer.on("gfdps:status", (e, text) => cb(text)),
  onClickThrough: cb => ipcRenderer.on("gfdps:clickthrough", (e, on) => cb(on)),
  onOpacity: cb => ipcRenderer.on("gfdps:opacity", (e, v) => cb(v)),
  onSettings: cb => ipcRenderer.on("gfdps:settings", (e, s) => cb(s)),
  setPick: name => ipcRenderer.send("gfdps:pick", String(name || "")),
  setSettings: patch => ipcRenderer.send("gfdps:settings", patch),
  idle: on => ipcRenderer.send("gfdps:idle", !!on), // "hide" idle mode only
  report: info => ipcRenderer.send("gfdps:report", info),
  hide: () => ipcRenderer.send("gfdps:hide"),
});
