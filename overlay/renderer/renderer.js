// GearforgeOverlay renderer: the meter core, ported from Gearforge's web DPS
// page (dps.html, the "contained split" design) with the round-3 layout from
// dps_designs.html variant A (metro floor timeline, chance row under the DPS,
// Total row inside the table, floating close). Data arrives as complete JSONL
// lines over the preload bridge; this file only parses and draws.
"use strict";

const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const kfmt = n => n >= 10000 ? (n / 1000).toFixed(1) + "k" : n >= 1000 ? (n / 1000).toFixed(2) + "k" : Math.round(n);
const tfmt = ms => { const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const ELEMS = ["fire", "cold", "lightning", "void", "physical", "explosive", "healing", "shielding"];
const ecolor = t => `var(--e-${ELEMS.includes(t) ? t : "physical"})`;

// floor type -> stop colour on the metro timeline. Shape+colour language
// (Danny 2026-08-20): combat = grey circle, random events = lightning-gold
// circle, chest = gold square, boss/miniboss = red diamond, gathering =
// green diamond, upgrade = blue square. Shapes come from the CSS class.
const TYPE = {
  combat:   "var(--dim)",
  miniboss: "var(--danger)",
  boss:     "var(--danger)",
  treasure: "var(--gold)",
  relic:    "var(--accent)",
  gathering:"var(--e-healing)",
  event:    "var(--e-lightning)",
};
const typeOf = sub => sub.startsWith("random_event") ? "event" : (TYPE[sub] ? sub : "combat");

// ---------- icons: one async probe chain per name ----------
// Ability icons are NOT bundled (no game art in this repo); they load at
// runtime from the Gearforge site. Probing uses <img> loads rather than
// fetch() so no CORS headers are needed on the site.
const SITE = "https://gearforge.dannyseabra.design/";
const ICON = new Map();
function iconCandidates(name) {
  const underscored = name.trim().replace(/\s+/g, "_");
  return [
    SITE + "icons/abilities/" + underscored.toLowerCase() + ".png",
    SITE + "icons/abilities/" + name.toLowerCase().replace(/\s+/g, "") + ".png",
    SITE + "icons/" + encodeURIComponent(underscored) + "_icon.png",
  ];
}
function resolveIcon(name) {
  if (ICON.has(name)) return;
  ICON.set(name, undefined);
  const cands = iconCandidates(name);
  let i = 0;
  const tryNext = () => {
    if (i >= cands.length) {
      ICON.set(name, null);
      // a full miss retries later rather than sticking a "?" forever
      setTimeout(() => { if (ICON.get(name) === null) ICON.delete(name); }, 15000);
      render();
      return;
    }
    const img = new Image();
    const src = cands[i++];
    img.onload = () => { ICON.set(name, src); render(); };
    img.onerror = tryNext;
    img.src = src;
  };
  tryNext();
}
function iconImg(name) {
  resolveIcon(name);
  const u = ICON.get(name);
  return u ? `<img class="ico" src="${u}" alt="">` : `<span class="icoph">?</span>`;
}

// ---------- run state ----------
let abil = new Map();       // name -> {dmg, elem, N:{n,dmg}, C:{n,dmg}, H:{n,dmg}, D:{n,dmg}}
let totals = { dmg: 0, crits: 0, heavies: 0, count: 0, devs: 0 };
let util = { heal: { n: 0, eff: 0, over: 0 }, shield: { n: 0, amt: 0 } };
let lastT = 0, phase = "", running = false;
let dungeonName = "", partySize = 0, clientVersion = "";
// combat-only clock: idle after a wave, treasure/upgrade/gather rooms count
// toward neither time nor DPS. ENCOUNTER_START/END bracket real combat
// server-side; non-combat encounter subtypes never open the clock.
// Accumulated per-event rather than per-span: run_elapsed_ms keeps advancing
// while the game is PAUSED, so a span would swallow pauses. Combat streams
// events at least every ~500ms batch; any silent gap beyond PAUSE_GAP is
// treated as not-fighting (pause) and contributes nothing.
let rooms = [];             // {idx, name, sub, cp} - cp = combat clock at room end
let combatMs = 0, inCombat = false, lastEvT = 0;
const PAUSE_GAP = 3000;
const NONCOMBAT = new Set(["treasure", "relic", "gathering", "gather", "shop", "rest"]);
const combatClock = () => combatMs;

function reset() {
  abil = new Map();
  totals = { dmg: 0, crits: 0, heavies: 0, count: 0, devs: 0 };
  util = { heal: { n: 0, eff: 0, over: 0 }, shield: { n: 0, amt: 0 } };
  lastT = 0; phase = ""; running = true;
  dungeonName = ""; partySize = 0; clientVersion = "";
  rooms = []; combatMs = 0; inCombat = false; lastEvT = 0;
}
function roomSub(idx, sub) {
  if (!sub) return;
  const r = rooms.find(r => r.idx === idx && !r.sub);
  if (r) r.sub = sub;
}
function closeCombat() { inCombat = false; armIdle(); }
function enterCombat() { inCombat = true; wakeIdle(); }

// ---------- idle mode (settings popover): fade / collapse / hide out of combat ----------
// inCombat only moves when a log line arrives, so the delay is a plain timer
// armed when combat closes and cancelled the moment it reopens.
let prefs = { opacity: 1, idleMode: "off", idleDelay: 5, idleFade: 0.15 };
let idleTimer = null, idleActive = false, hovering = false;
// a faded overlay comes back to full while the mouse is over it, so it can
// still be used between fights; it drops again when the mouse leaves
function applyOpacity() {
  const faded = idleActive && prefs.idleMode === "fade" && !hovering;
  document.body.style.opacity = faded ? prefs.idleFade : prefs.opacity;
}
const root = document.documentElement;
root.addEventListener("mouseenter", () => { hovering = true; applyOpacity(); });
root.addEventListener("mouseover", () => { if (!hovering) { hovering = true; applyOpacity(); } });
root.addEventListener("mouseleave", () => { hovering = false; applyOpacity(); });
function setIdle(on) {
  if (on === idleActive) return;
  idleActive = on;
  document.body.classList.toggle("idle-collapse", on && prefs.idleMode === "collapse");
  applyOpacity();
  if (prefs.idleMode === "hide") window.gfdps.idle(on);
}
function armIdle() {
  if (prefs.idleMode === "off" || idleTimer) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (!inCombat) setIdle(true);
  }, prefs.idleDelay * 1000);
}
function wakeIdle() {
  clearTimeout(idleTimer); idleTimer = null;
  setIdle(false);
}

function apply(ev) {
  const d = ev.data || {};
  if (typeof ev.run_elapsed_ms === "number") {
    // event-by-event combat time, pause-proof (see PAUSE_GAP note above)
    if (inCombat && lastEvT)
      combatMs += Math.min(Math.max(ev.run_elapsed_ms - lastEvT, 0), PAUSE_GAP);
    lastEvT = Math.max(lastEvT, ev.run_elapsed_ms);
    lastT = Math.max(lastT, ev.run_elapsed_ms);
  }
  switch (ev.event) {
    case "LOG_HEADER": clientVersion = d.client_version || ""; break;
    case "RUN_START": reset(); wakeIdle(); lastT = ev.run_elapsed_ms || 0;
      dungeonName = d.dungeon_display_name || ""; partySize = d.party_size || 0;
      phase = dungeonName; break;
    case "ENCOUNTER_START": {
      const sub = d.encounter_subtype || d.room_subtype || "";
      roomSub(d.room_index, sub);
      // snapshot:true is a mid-encounter resync; it may still be our first
      // sight of an open encounter, so it can open the clock but not the phase
      if (!d.snapshot) phase = sub || phase;
      if (!NONCOMBAT.has(sub)) enterCombat();
      break;
    }
    case "ENCOUNTER_END": {
      const sub = d.encounter_subtype || d.room_subtype || "";
      roomSub(d.room_index, sub);
      if (!NONCOMBAT.has(sub)) closeCombat();
      break;
    }
    case "ROOM_START":
      if (!rooms.length || rooms[rooms.length - 1].idx !== d.room_index)
        rooms.push({ idx: d.room_index, name: d.room_name || "", sub: "", cp: null });
      phase = (d.room_name || "").replace(/^DC/, "");
      break;
    case "ROOM_END": {
      closeCombat();
      roomSub(d.room_index, d.room_subtype || "");
      const r = rooms.find(r => r.idx === d.room_index && r.cp === null);
      if (r) r.cp = combatMs;
      break;
    }
    case "RUN_END": closeCombat();
      phase = "ended: " + (d.reason || ""); running = false; break;
    // the game logs heals/shields in full but attributes them to "Unknown
    // Ability"; loadout knowledge stands in for naming the icons
    case "HEAL_DEALT":
      if ((d.source || {}).type !== "self") break;
      util.heal.n++; util.heal.eff += d.effective_amount || 0;
      util.heal.over += d.overheal_amount || 0;
      break;
    case "SHIELD_GAINED":
      if ((d.target || {}).type !== "self") break;
      util.shield.n++; util.shield.amt += d.amount || 0;
      break;
    case "DAMAGE_DEALT": {
      if ((d.source || {}).type !== "self") break;
      const amt = d.applied_amount || 0;
      totals.dmg += amt; totals.count++;
      if (d.is_crit) totals.crits++;
      if (d.is_heavy_hit) totals.heavies++;
      const nm = d.ability_display_name || d.weapon_display_name || "Unknown";
      let a = abil.get(nm);
      if (!a) { a = { dmg: 0, elem: d.impact_type || "physical",
                      N: {n:0, dmg:0}, C: {n:0, dmg:0}, H: {n:0, dmg:0}, D: {n:0, dmg:0} }; abil.set(nm, a); }
      a.dmg += amt;
      // devastating = crit AND heavy on the same hit
      const b = d.is_crit && d.is_heavy_hit ? a.D
              : d.is_crit ? a.C : d.is_heavy_hit ? a.H : a.N;
      b.n++; b.dmg += amt;
      if (d.is_crit && d.is_heavy_hit) totals.devs++;
      break;
    }
  }
}

let evCount = 0; // parsed (non-BATCH) events, reported to main for diagnostics
function ingest(lines) {
  for (const line of lines) {
    if (!line) continue;
    let ev; try { ev = JSON.parse(line); } catch { continue; }
    if (!ev.event || ev.event.startsWith("BATCH_")) continue;
    evCount++;
    apply(ev);
  }
}

// ---------- render (round 3: metro timeline, chance row, total-in-table) ----------
function renderTimeline() {
  // metro line: numbered stops, shape+colour = room type, bold checkpoint
  // time under each, gold ring = current floor (its time ticks live)
  document.getElementById("tline").hidden = !rooms.length;
  document.getElementById("track").innerHTML = rooms.map((r, i) => {
    const ty = typeOf(r.sub || "combat");
    const cur = r.cp === null && running;
    return `<div class="stop ${ty}${cur ? " cur" : " done"}" style="--tcol:${TYPE[ty]}" title="${esc(r.name)}">
      <div class="node"><span class="n">${i + 1}</span></div>
      <div class="t">${tfmt(r.cp === null ? combatClock() : r.cp)}</div></div>`;
  }).join("");
}
function render() {
  // combat clock: damage over time actually spent in combat encounters
  const ms = Math.max(combatClock(), 1);
  document.getElementById("dps").textContent = kfmt(combatMs || inCombat ? totals.dmg / (ms / 1000) : 0);
  document.getElementById("elapsed").textContent = tfmt(combatClock());
  renderTimeline();
  // chance row in bucket colours (replaced the footer legend + stats)
  document.getElementById("cCrit").textContent = critPct() + "%";
  document.getElementById("cHeavy").textContent = heavyPct() + "%";
  document.getElementById("cDev").textContent =
    (totals.count ? Math.round(100 * totals.devs / totals.count) : 0) + "%";
  const hasData = abil.size > 0;
  document.getElementById("idle").style.display = hasData ? "none" : "block";
  document.getElementById("bars").style.display = hasData ? "block" : "none";
  if (!hasData) return;
  const rows = [...abil.entries()].sort((x, y) => y[1].dmg - x[1].dmg).slice(0, 8);
  const top = rows.length ? rows[0][1].dmg : 1;
  document.getElementById("bars").innerHTML = rows.map(([nm, a], i) => {
    const share = totals.dmg ? Math.round(100 * a.dmg / totals.dmg) : 0;
    const p = k => a.dmg ? 100 * (a[k] || { dmg: 0 }).dmg / a.dmg : 0;
    return `<div class="bar" data-ab="${esc(nm)}">
      <div class="seg" style="--w:${100 * a.dmg / top};--c:${ecolor(a.elem)}">
        <i class="sN" style="width:${p("N")}%"></i><i class="sC" style="width:${p("C")}%"></i>
        <i class="sH" style="width:${p("H")}%"></i><i class="sD" style="width:${p("D")}%"></i></div>
      <div class="txt">${iconImg(nm)}<span class="nm">${i + 1}. ${esc(nm)}</span>
      <span class="val">${kfmt(a.dmg)} · ${share}%</span></div></div>`;
  }).join("")
  // Total inside the table, under the lowest ability, behind a separator
  + `<div class="udiv"></div><div class="trow"><span>Total damage</span><b>${kfmt(totals.dmg)}</b></div>`
  + utilityRows();
}
const critPct = () => totals.count ? Math.round(100 * totals.crits / totals.count) : 0;
const heavyPct = () => totals.count ? Math.round(100 * totals.heavies / totals.count) : 0;

// utility abilities (healing / shielding) as their own section under a divider
function utilityRows() {
  const rows = [];
  if (util.heal.n) rows.push({ key: "heal", label: "Healing", icon: "Healing Pulse",
    elem: "healing", val: util.heal.eff });
  if (util.shield.n) rows.push({ key: "shield", label: "Shield", icon: "Fortify",
    elem: "shielding", val: util.shield.amt });
  if (!rows.length) return "";
  const top = Math.max(...rows.map(r => r.val), 1);
  return `<div class="udiv"></div>` + rows.map(r =>
    `<div class="bar" data-ut="${r.key}">
      <div class="seg" style="--w:${100 * r.val / top};--c:${ecolor(r.elem)}">
        <i class="sN" style="width:100%"></i></div>
      <div class="txt">${iconImg(r.icon)}<span class="nm">${r.label}</span>
      <span class="val">${kfmt(r.val)}</span></div></div>`).join("");
}

// ---------- hover breakdown ----------
const tip = document.getElementById("abTip");
function tipHtml(nm, a) {
  const row = (cls, label, b) => {
    const share = a.dmg ? Math.round(100 * b.dmg / a.dmg) : 0;
    const avg = b.n ? kfmt(b.dmg / b.n) : "-";
    return `<tr><td class="${cls}">${label}</td><td class="v">${b.n} hits</td>
      <td class="v">${kfmt(b.dmg)} · ${share}%</td><td class="v">avg ${avg}</td></tr>`;
  };
  return `<h3>${esc(nm)}</h3><table>
    ${row("kN", "Normal", a.N)}${row("kC", "Crit", a.C)}${row("kH", "Heavy", a.H)}${
    a.D && a.D.n ? row("kD", "Devastating", a.D) : ""}</table>`;
}
function utilTipHtml(key) {
  if (key === "heal") {
    const h = util.heal, avg = h.n ? kfmt(h.eff / h.n) : "-";
    const overPct = (h.eff + h.over) ? Math.round(100 * h.over / (h.eff + h.over)) : 0;
    return `<h3>Healing</h3><table>
      <tr><td class="kN">Heals</td><td class="v">${h.n}</td><td class="v">avg ${avg}</td></tr>
      <tr><td class="kN">Effective</td><td class="v" colspan="2">${kfmt(h.eff)}</td></tr>
      <tr><td class="kN">Overheal</td><td class="v" colspan="2">${kfmt(h.over)} · ${overPct}%</td></tr></table>`;
  }
  const s = util.shield, avg = s.n ? kfmt(s.amt / s.n) : "-";
  return `<h3>Shield</h3><table>
    <tr><td class="kN">Applications</td><td class="v">${s.n}</td><td class="v">avg ${avg}</td></tr>
    <tr><td class="kN">Total granted</td><td class="v" colspan="2">${kfmt(s.amt)}</td></tr></table>`;
}
document.getElementById("bars").addEventListener("pointerover", e => {
  const r = e.target.closest("[data-ab],[data-ut]");
  if (!r) { tip.style.display = "none"; return; }
  if (r.dataset.ut) { tip.innerHTML = utilTipHtml(r.dataset.ut); tip.style.display = "block"; return; }
  const a = abil.get(r.dataset.ab);
  if (!a) return;
  tip.innerHTML = tipHtml(r.dataset.ab, a);
  tip.style.display = "block";
});
document.getElementById("bars").addEventListener("pointermove", e => {
  if (tip.style.display !== "block") return;
  const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8);
  const y = Math.min(e.clientY + 14, innerHeight - tip.offsetHeight - 8);
  tip.style.left = x + "px"; tip.style.top = y + "px";
});
document.getElementById("bars").addEventListener("pointerleave", () => tip.style.display = "none");

// ---------- log names ----------
// dungeon__Everdune_Arena__1__2026-08-20_15-56-46Z.log
function parseLog(name) {
  const m = String(name).match(/^[a-z]+__(.+?)__\d+__(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})Z\.log$/);
  if (!m) return null;
  return { dungeon: m[1].replace(/_/g, " "),
           startMs: Date.parse(`${m[2]}T${m[3]}:${m[4]}:${m[5]}Z`) };
}
function logLabel(name) {
  const p = parseLog(name);
  if (!p) return name;
  const stamp = new Date(p.startMs).toLocaleString(undefined,
    { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return `${p.dungeon} · ${stamp}`;
}
const logSel = document.getElementById("logSel");
let pick = "";                       // "" = live (follow newest)
let knownList = "";
function setListOptions(names) {
  const key = names.join("|");
  if (key === knownList) return;
  knownList = key;
  logSel.innerHTML = `<option value="">Live · follows newest run</option>` +
    names.map(n => `<option value="${esc(n)}">${esc(logLabel(n))}</option>`).join("");
  logSel.value = pick;
}
logSel.addEventListener("change", () => {
  pick = logSel.value;
  window.gfdps.setPick(pick);
  reset(); running = false; render();
});

// ---------- data source: the main process tails the log for us ----------
let file = "";
const status = document.getElementById("status");
function setStatus() {
  status.textContent = running ? (phase || "in run") : (phase || "waiting for a run");
  status.className = running ? "phase" : "";
}
window.gfdps.onReset(info => {
  file = info.file || "";
  reset();
  render(); setStatus();
});
window.gfdps.onLines(lines => {
  ingest(lines);
  render(); setStatus();
});
window.gfdps.onFiles(names => setListOptions(names));
window.gfdps.onStatus(text => {
  status.textContent = text; status.className = "stale";
  if (/not found/.test(text)) {
    document.getElementById("idle").innerHTML =
      `No combat logs found.<br>Enable combat logging in Soulbound's settings, then play a run.<br>
       Logs are read from <code>%LOCALAPPDATA%\\worldwidewebb\\combat_logs</code><br>
       (override with the <code>SBW_COMBAT_LOGS</code> environment variable).`;
  }
});
window.gfdps.onClickThrough(on => {
  document.body.classList.toggle("ct", on);
  document.getElementById("ctflag").hidden = !on;
});
// opacity is applied here rather than through win.setOpacity: the window is
// transparent (for the floating buttons), and CSS opacity behaves the same
// on every platform
window.gfdps.onOpacity(v => { prefs.opacity = v; applyOpacity(); });
// the floating X hides to the tray; Quit lives in the tray menu (an overlay
// that fully quits on X annoys re-openers)
document.getElementById("closeX").addEventListener("click", () => window.gfdps.hide());

// ---------- settings popover (the cog) ----------
const cogBtn = document.getElementById("cogBtn");
const settingsBox = document.getElementById("settings");
const ctl = {
  opacity: document.getElementById("setOpacity"), idle: document.getElementById("setIdle"),
  delay: document.getElementById("setDelay"), fade: document.getElementById("setFade"),
};
function showPrefs() {
  ctl.opacity.value = Math.round(prefs.opacity * 100);
  document.getElementById("setOpacityV").textContent = ctl.opacity.value + "%";
  ctl.idle.value = prefs.idleMode;
  ctl.delay.value = prefs.idleDelay;
  document.getElementById("setDelayV").textContent = prefs.idleDelay + "s";
  ctl.fade.value = Math.round(prefs.idleFade * 100);
  document.getElementById("setFadeV").textContent = ctl.fade.value + "%";
  const off = prefs.idleMode === "off";
  document.getElementById("delayRow").hidden = off;
  document.getElementById("fadeRow").hidden = prefs.idleMode !== "fade";
  document.getElementById("hideNote").hidden = prefs.idleMode !== "hide";
}
// main echoes the validated prefs after every patch; a mode change drops any
// idle state built under the old mode and re-arms if we are out of combat
window.gfdps.onSettings(s => {
  const modeChanged = s.idleMode !== prefs.idleMode;
  prefs = s;
  if (modeChanged) { wakeIdle(); if (!inCombat) armIdle(); }
  applyOpacity(); showPrefs();
});
const patch = p => window.gfdps.setSettings(p);
ctl.opacity.addEventListener("input", () => {
  prefs.opacity = ctl.opacity.value / 100; applyOpacity(); showPrefs();
  patch({ opacity: prefs.opacity });
});
ctl.idle.addEventListener("change", () => patch({ idleMode: ctl.idle.value }));
ctl.delay.addEventListener("input", () => {
  prefs.idleDelay = +ctl.delay.value; showPrefs(); patch({ idleDelay: prefs.idleDelay });
});
ctl.fade.addEventListener("input", () => {
  prefs.idleFade = ctl.fade.value / 100; applyOpacity(); showPrefs();
  patch({ idleFade: prefs.idleFade });
});
function toggleSettings(open) {
  const on = open ?? settingsBox.hidden;
  settingsBox.hidden = !on;
  cogBtn.classList.toggle("on", on);
  if (on) showPrefs();
}
cogBtn.addEventListener("click", () => toggleSettings());
// settings persist as they change; Save just confirms and closes
document.getElementById("setSave").addEventListener("click", () => toggleSettings(false));
document.addEventListener("pointerdown", e => {
  if (!settingsBox.hidden && !settingsBox.contains(e.target) && e.target !== cogBtn) toggleSettings(false);
});
document.addEventListener("keydown", e => { if (e.key === "Escape") toggleSettings(false); });

// diagnostics: tell main we are alive, then report the parse count when it
// changes (this is what the smoke test asserts on)
window.gfdps.report({ ready: true });
let reported = -1;
setInterval(() => {
  if (evCount !== reported) { reported = evCount; window.gfdps.report({ events: evCount, file }); }
}, 2000);
render(); setStatus();
