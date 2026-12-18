// GameRecon — every game, where to watch it, and live play-by-play.
// Data comes from our server (/api/*), which wraps ESPN's public feeds.

// ---------- config (filled at boot from /api/config) ----------
let SPORTS = [], LEAGUES = [], SPORT_BY_ID = {}, LEAGUE_BY_ID = {};
// Lucide icons (ISC license), drawn with currentColor.
const ICON = Object.fromEntries(Object.entries({
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
}).map(([k, d]) => [k, `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`]));
const SESSION_NAME = { FP1: "Practice 1", FP2: "Practice 2", FP3: "Practice 3", Qual: "Qualifying", SS: "Sprint Qualifying", SR: "Sprint", Race: "Race" };

// ---------- state ----------
const state = {
  picks: new Map(),   // "league:id" -> { pick: "home"|"away", result: 1|0|null }
  record: null,
  view: "today",
  sport: "all",
  search: "",
  selectedDate: startOfDay(new Date()),
  calMonth: startOfMonth(new Date()),
  user: null,
  prefs: loadGuestPrefs(),
};

// ---------- date helpers ----------
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function ymd(d) { return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; }
function sameDay(a, b) { return a && b && ymd(a) === ymd(b); }
const fmtTime = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const fmtDay = (d) => d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
const fmtShortDay = (d) => d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });

// ---------- tiny utils ----------
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

async function api(path, { method = "GET", body, keepalive = false } = {}) {
  const r = await fetch(path, {
    method,
    keepalive,
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}

// ---------- preferences ----------
// Guests keep prefs in localStorage; signed-in users keep them on their account.
function blankPrefs() { return { favorites: new Set(), favNames: {}, sportOrder: null, area: "", services: new Set(), theme: "" }; }
function prefsFromJSON(p) {
  return { favorites: new Set(p?.favorites || []), favNames: p?.favNames || {}, sportOrder: p?.sportOrder || null, area: p?.area || "",
    services: new Set(p?.services || []), theme: p?.theme || "" };
}
function prefsToJSON(p) {
  return { favorites: [...p.favorites], favNames: p.favNames, sportOrder: p.sportOrder, area: p.area,
    services: [...p.services], theme: p.theme };
}
function loadGuestPrefs() {
  try {
    const raw = localStorage.getItem("gt:prefs");
    const theme = localStorage.getItem("gt:theme") || "";
    if (raw) return prefsFromJSON({ ...JSON.parse(raw), theme });
    const legacy = JSON.parse(localStorage.getItem("gt:favorites") || "[]"); // v1 format
    return prefsFromJSON({ favorites: legacy, theme });
  } catch { return blankPrefs(); }
}
let saveTimer;
let unsaved = false;
let saveChain = Promise.resolve();
function savePrefs() {
  if (!state.user) {
    try { localStorage.setItem("gt:prefs", JSON.stringify(prefsToJSON(state.prefs))); hideSaveError(); }
    catch { showSaveError("This browser is blocking storage."); }
    return;
  }
  unsaved = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSaves, 300);
}
// One save at a time, so an older save can't land after a newer one.
function flushSaves() {
  clearTimeout(saveTimer);
  return (saveChain = saveChain.then(() => sendSave()));
}
async function sendSave(keepalive = false) {
  if (!unsaved || !state.user) return;
  unsaved = false;
  try {
    await api("/api/me", { method: "PUT", keepalive, body: { name: state.user.name, prefs: prefsToJSON(state.prefs) } });
    if (!unsaved) hideSaveError();
  } catch (ex) {
    unsaved = true;
    showSaveError(ex instanceof TypeError ? "Check your connection." : ex.message);
  }
}
// Leaving the page: send now; keepalive lets the request outlive the tab.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") { clearTimeout(saveTimer); sendSave(true); }
});

function showSaveError(why) {
  const el = $("#saveError");
  $("#saveErrorText").textContent = `Couldn't save your changes. ${why}`;
  // Everything outside an open modal dialog is covered and unclickable, so show it inside.
  (document.querySelector("dialog[open]") || document.body).append(el);
  el.hidden = false;
}
function hideSaveError() { $("#saveError").hidden = true; }
document.addEventListener("close", () => document.body.append($("#saveError")), true);
$("#saveRetry").onclick = () => (state.user ? flushSaves() : savePrefs());

const teamKey = (league, id) => `${league}:${id}`;
const playerKey = (sport, id) => `${sport}:p${id}`;
const isFav = (k) => state.prefs.favorites.has(k);
function toggleFav(k, name) {
  const f = state.prefs.favorites;
  if (f.has(k)) { f.delete(k); delete state.prefs.favNames[k]; }
  else { f.add(k); if (name) state.prefs.favNames[k] = name; }
  savePrefs();
}

function sportOrder() {
  const pop = popularOrder(state.prefs.area).filter((s) => SPORT_BY_ID[s]);
  const rest = SPORTS.map((s) => s.id).filter((s) => !pop.includes(s));
  const base = [...pop, ...rest];
  const custom = (state.prefs.sportOrder || []).filter((s) => SPORT_BY_ID[s]);
  return custom.length ? [...custom, ...base.filter((s) => !custom.includes(s))] : base;
}

// ---------- data ----------
const dayCache = new Map();

function hydrate(ev) {
  ev.date = ev.date ? new Date(ev.date) : null;
  for (const list of [ev.matches, ev.fights, ev.sessions]) for (const x of list || []) x.date = x.date ? new Date(x.date) : null;
  return ev;
}

function fetchDay(date, { fresh = false } = {}) {
  const k = ymd(date);
  const hit = dayCache.get(k);
  if (hit && !fresh && Date.now() - hit.t < 60_000) return hit.p;
  const p = api(`/api/day?date=${k}`).then((d) => d.events.map(hydrate)).catch(() => (hit ? hit.p : []));
  dayCache.set(k, { t: Date.now(), p });
  return p;
}

function rollup(parts) {
  const s = parts.map((p) => p.state);
  return s.includes("in") ? "in" : s.length && s.every((x) => x === "post") ? "post" : "pre";
}
const minDate = (xs) => xs.reduce((m, x) => (x.date && (!m || x.date < m) ? x.date : m), null);

// Multi-day events (tennis tournaments, race weekends) only show the parts on that day.
function forDay(events, d) {
  const out = [];
  for (const ev of events) {
    if (ev.kind === "tennis") {
      const ms = ev.matches.filter((m) => sameDay(m.date, d));
      if (ms.length) out.push({ ...ev, matches: ms, start: minDate(ms), state: rollup(ms) });
    } else if (ev.kind === "fights") {
      if (ev.fights.some((f) => sameDay(f.date, d))) out.push({ ...ev, start: minDate(ev.fights) });
    } else if (ev.kind === "race") {
      const ss = ev.sessions.filter((s) => sameDay(s.date, d));
      if (ss.length) out.push({ ...ev, today: ss.map((s) => s.id), start: minDate(ss), state: rollup(ss) });
    } else {
      out.push({ ...ev, start: ev.date });
    }
  }
  return out;
}

function applyFilters(events) {
  const q = state.search.trim().toLowerCase();
  const hit = (s) => s && s.toLowerCase().includes(q);
  const res = [];
  for (const ev of events) {
    if (state.sport !== "all" && ev.sport !== state.sport) continue;
    if (!q) { res.push(ev); continue; }
    if (hit(ev.name) || [ev.home, ev.away].some((t) => t && (hit(t.name) || hit(t.abbr)))) { res.push(ev); continue; }
    if (ev.matches) {
      const ms = ev.matches.filter((m) => m.players.some((p) => hit(p.name)));
      if (ms.length) res.push({ ...ev, matches: ms });
    } else if (ev.fights?.some((f) => f.fighters.some((p) => hit(p.name)))) res.push(ev);
  }
  return res;
}

// ---------- teams index (names/logos for the picker & profile) ----------
let teamsPromise;
const teamIndex = new Map();
function loadTeams() {
  teamsPromise ??= fetch("teams.json").then((r) => r.json()).catch(() => ({})).then((all) => {
    for (const [lid, teams] of Object.entries(all)) for (const t of teams) teamIndex.set(teamKey(lid, t.id), t);
    return all;
  });
  return teamsPromise;
}

// ---------- where to watch ----------
function watchOptions(ev) {
  const groups = ev.nets.map((n) => {
    const where =
      n.market === "Home" && ev.home ? `Local · ${ev.home.short} area` :
      n.market === "Away" && ev.away ? `Local · ${ev.away.short} area` : "National";
    return { network: n.name, where, local: n.market === "Home" || n.market === "Away", options: servicesForNetwork(n.name) };
  });
  const oom = OUT_OF_MARKET[ev.league];
  if (oom && groups.length && groups.every((g) => g.local)) {
    groups.push({ network: "Outside the local area", where: "Out-of-market", options: [{ key: oom, ...SERVICES[oom] }] });
  }
  const mine = ownedServices([...state.prefs.services]);
  const have = groups.flatMap((g) => g.options.filter((o) => mine.has(o.key)).map((o) => ({
    name: o.key === "antenna" ? "antenna" : o.name,
    limit: g.where === "Out-of-market" ? "outside the teams' local areas"
      : g.local ? `in the ${g.where.replace("Local · ", "")}`
      : isKnownNetwork(g.network) ? "" : "check your channel lineup",
  })));
  const priced = groups.flatMap((g) => g.options).filter((o) => o.price != null);
  const cheapest = [...priced].sort((a, b) => a.price - b.price)[0];
  const shown = new Set();
  for (const g of groups) {
    g.repeats = g.options.filter((o) => shown.has(o.key)).map((o) => o.name);
    g.options = g.options.filter((o) => !shown.has(o.key));
    g.options.forEach((o) => shown.add(o.key));
  }
  return { groups, cheapest, mine, have: have.find((h) => !h.limit) || have[0] };
}

function watchBox(ev) {
  const { groups, cheapest, mine, have } = watchOptions(ev);
  if (!groups.length) {
    return `<div class="watch-box"><div class="box-title">Where To Watch</div>
      <div class="watch-empty">Broadcast not announced yet. Check back closer to game time.</div></div>`;
  }
  const cheapestTxt = cheapest ? (cheapest.price === 0 ? "Free option" : `From ~$${cheapest.price.toFixed(2)}/mo`) : "";
  return `
    <div class="watch-box">
      <div class="box-title"><span>Where To Watch</span><span class="cheapest">${cheapestTxt}</span></div>
      ${have && ev.state !== "post" ? `<div class="watch-have">${have.limit ? "May be on your" : "✓ You can watch on"} ${esc(have.name)}${have.limit ? ` <span class="muted">(${esc(have.limit)})</span>` : ""}</div>` : ""}
      ${ev.netsGuess ? `<div class="guess-note">Usual broadcaster — confirm closer to the event</div>` : ""}
      ${groups.map((g) => `
        <div class="net">
          <div class="net-head"><span class="net-name">${esc(g.network)}</span><span class="net-market">${esc(g.where)}</span></div>
          ${g.options.map((o) => `
            <a class="opt" href="${esc(o.url)}" target="_blank" rel="noopener">
              <span class="opt-name">${esc(o.name)}</span>
              <span class="opt-price ${o.kind === "free" ? "free" : ""}">${esc(priceLabel(o))}</span>
              <span class="opt-sub"><span class="kind ${o.kind}">${KIND_LABEL[o.kind]}</span>${mine.has(o.key) ? `<span class="kind mine">✓ Yours</span>` : ""}${esc(o.note || "")}</span>
            </a>`).join("")}
          ${g.repeats.length ? `<div class="opt-sub">Also on ${esc(g.repeats.join(", "))} (above)</div>` : ""}
        </div>`).join("")}
    </div>`;
}

// ---------- play-by-play ----------
const playsCache = new Map();   // "league:id" -> { t, plays }
const pbpEvents = new Map();    // "league:id" -> event (for team abbreviations / live state)
const pbpOpen = new Set();      // expanded boxes
const pbpInflight = new Set();
const hlTeam = new Map();       // "league:id" -> "all" | "away" | "home" (Highlights filter)

// Key moments: scores (not in basketball, where every basket is one), injuries, turnovers, big gains,
// ejections, cards, and lead changes. Returns plays (newest first) tagged with why they matter.
function highlights(plays, ev) {
  const hoops = /basketball|nba|wnba/i.test(ev?.league || "") || /basketball/i.test(ev?.sport || "");
  const out = [];
  for (let i = 0; i < plays.length; i++) {
    const p = plays[i], t = p.text, prev = plays[i + 1];
    let tag = "";
    if (/injur/i.test(t)) tag = "Injury";
    else if (/ejected|flagrant|red card/i.test(t)) tag = "Ejection";
    else if (/intercept|fumble.*recover|turnover on downs|safety/i.test(t)) tag = "Turnover";
    else if (/yellow card/i.test(t)) tag = "Card";
    else if (p.scoring && !hoops) tag = /home run|homers/i.test(t) ? "Home run" : "Score";
    else if ((+(t.match(/for (\d+) yards?/i)?.[1]) || 0) >= 20) tag = "Big play";
    else if (prev && p.home != null && prev.home != null) {
      const lead = Math.sign(p.home - p.away), was = Math.sign(prev.home - prev.away);
      if (lead && was && lead !== was) tag = "Lead change";
    }
    if (tag) out.push({ ...p, tag });
  }
  return out;
}

function hlBox(key, c, ev) {
  const all = highlights(c.plays, ev);
  const side = hlTeam.get(key) || "all";
  const hasTeams = ev?.home?.id && all.some((p) => p.team);
  const want = side === "all" || !hasTeams ? null : String(ev[side].id);
  const list = want ? all.filter((p) => String(p.team) === want) : all;
  const chip = (s, label) => `<button type="button" class="hl-chip ${side === s ? "on" : ""}" data-hl-team="${esc(key)}|${s}">${esc(label)}</button>`;
  const chips = hasTeams ? `<span class="hl-chips">${chip("all", "All")}${chip("away", ev.away.abbr || "Away")}${chip("home", ev.home.abbr || "Home")}</span>` : "";
  return `<div class="hl"><div class="box-title"><span>Highlights</span>${chips}</div>
    ${list.length ? `<ol class="pbp-list open hl-list">${list.map((p) => playRow(p, ev)).join("")}</ol>`
      : `<div class="muted small hl-empty">No big moments${want ? " for this team" : ""} yet.</div>`}</div>`;
}

function pbpBox(ev) {
  const key = `${ev.league}:${ev.id}`;
  pbpEvents.set(key, ev);
  return `<div class="pbp" data-pbp="${esc(key)}">${pbpInner(key)}</div>`;
}

function pbpInner(key) {
  const ev = pbpEvents.get(key);
  const live = ev?.state === "in" ? `<span class="live-dot">● Live</span>` : "";
  const head = `<div class="box-title"><span>Play-by-Play</span>${live}</div>`;
  const c = playsCache.get(key);
  if (!c) return `${head}<div class="muted small">Loading plays…</div>`;
  if (!c.plays.length) return `${head}<div class="muted small">No plays posted yet.</div>`;
  const open = pbpOpen.has(key);
  const shown = open ? c.plays : c.plays.slice(0, 3);
  const list = `<ol class="pbp-list ${open ? "open" : ""}" ${open ? "" : `data-pbp-toggle="${esc(key)}" title="See all plays"`}>
      ${shown.map((p) => playRow(p, ev)).join("")}
    </ol>`;
  const toggle = `<button type="button" class="pbp-toggle" data-pbp-toggle="${esc(key)}">
      ${open ? "Show less ▴" : `See all ${c.plays.length} plays + highlights ▾`}</button>`;
  if (!open) return `${head}${list}${toggle}`;
  return `<div class="pbp-split"><div class="pbp-main">${head}${list}</div>${hlBox(key, c, ev)}</div>${toggle}`;
}

function playRow(p, ev) {
  const score = p.away != null && p.home != null && ev?.home
    ? `<span class="pscore">${esc(ev.away.abbr || "AWY")} ${p.away} – ${p.home} ${esc(ev.home.abbr || "HOM")}</span>` : "";
  return `<li class="play ${p.scoring ? "scoring" : ""}">
    <span class="when">${esc(p.when)}${p.tag ? `<span class="hl-tag hl-${p.tag.toLowerCase().replace(/\s+/g, "-")}">${esc(p.tag)}</span>` : ""}</span>
    <span class="ptext">${esc(p.text.trim())}</span>${score}</li>`;
}

async function loadPlays(key, { force = false } = {}) {
  const ev = pbpEvents.get(key);
  const c = playsCache.get(key);
  const maxAge = ev?.state === "in" ? 25_000 : Infinity;
  if (c && !force && Date.now() - c.t < maxAge) return paintPbp(key);
  if (pbpInflight.has(key)) return;
  pbpInflight.add(key);
  try {
    const [league, id] = key.split(":");
    const d = await api(`/api/plays?league=${league}&id=${id}`);
    playsCache.set(key, { t: Date.now(), plays: d.plays, winprob: d.winprob || [], stats: d.stats || [] });
  } catch {
    if (!c) playsCache.set(key, { t: Date.now(), plays: [], winprob: [], stats: [] });
  } finally {
    pbpInflight.delete(key);
  }
  paintPbp(key);
}

function paintPbp(key) {
  document.querySelectorAll(`.gx[data-gx="${CSS.escape(key)}"]`).forEach((el) => { el.innerHTML = gxInner(key); });
  document.querySelectorAll(`.pbp[data-pbp="${CSS.escape(key)}"]`).forEach((el) => {
    const scrolls = [...el.querySelectorAll(".pbp-list")].map((l) => l.scrollTop);
    el.innerHTML = pbpInner(key);
    el.querySelectorAll(".pbp-list").forEach((l, i) => { if (scrolls[i]) l.scrollTop = scrolls[i]; });
  });
}

// Live refreshes re-render cards; keep any open play list where the reader left it.
function keepPbpScroll(fn) {
  const saved = [...document.querySelectorAll(".pbp")].map((el) => [el.dataset.pbp, el.querySelector(".pbp-list.open")?.scrollTop]).filter(([, s]) => s);
  fn();
  for (const [k, s] of saved) {
    document.querySelectorAll(`.pbp[data-pbp="${CSS.escape(k)}"] .pbp-list.open`).forEach((l) => { l.scrollTop = s; });
  }
}

// Only fetch plays for boxes that scroll into view.
const pbpObserver = new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) loadPlays(en.target.dataset.pbp);
}, { rootMargin: "300px" });
function observePbp() {
  pbpObserver.disconnect();
  document.querySelectorAll(".pbp").forEach((el) => pbpObserver.observe(el));
}

// ---------- game extras: win probability, momentum, team stats (from the plays fetch) ----------
const pct = (x) => Math.round(x * 100);
const pctLabel = (n) => (n > 99 ? ">99" : n < 1 ? "<1" : String(n));
function statNum(v) {
  const m = /^(\d+):(\d+)$/.exec(v);  // possession time "31:47"
  return m ? +m[1] * 60 + +m[2] : parseFloat(v);
}

function gxInner(key) {
  const ev = pbpEvents.get(key), c = playsCache.get(key);
  if (!ev || !c) return "";
  const a = esc(ev.away.abbr || ev.away.short), h = esc(ev.home.abbr || ev.home.short);
  const wp = c.winprob, last = wp[wp.length - 1];
  let out = "";
  if (last != null) {
    const H = pct(last), A = 100 - H;
    // Momentum: home win chance over the game; above the middle line = home ahead.
    const pts = wp.map((p, i) => `${(i / Math.max(wp.length - 1, 1) * 100).toFixed(1)},${((1 - p) * 40).toFixed(1)}`).join(" ");
    out += `
      <div class="wp" aria-label="Win probability: ${a} ${A}%, ${h} ${H}%">
        <div class="wp-head"><span>${a} <b>${pctLabel(A)}%</b></span><span class="gx-title">${ev.state === "post" ? "Win probability (final)" : "Win probability"}</span><span><b>${pctLabel(H)}%</b> ${h}</span></div>
        <div class="wp-bar"><span class="wp-away" style="width:${A}%"></span><span class="wp-home" style="width:${H}%"></span></div>
        ${wp.length > 2 ? `<svg class="momentum" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
          <line x1="0" y1="20" x2="100" y2="20" class="mid"/><polyline points="${pts}"/></svg>
          <div class="momentum-key"><span>${h} ahead ↑</span><span>Game flow</span><span>↓ ${a} ahead</span></div>` : ""}
      </div>`;
  }
  if (c.stats.length) {
    out += `<div class="gstats">${c.stats.map((s) => {
      const x = statNum(s.away), y = statNum(s.home), tot = x + y;
      const aw = tot > 0 ? (x / tot) * 100 : 50;
      return `<div class="gstat">
        <span class="gs-v ${x > y ? "lead" : ""}">${esc(s.away)}</span>
        <span class="gs-l">${esc(s.label)}<span class="gs-bar"><span class="gs-a" style="width:${aw.toFixed(0)}%"></span><span class="gs-h" style="width:${(100 - aw).toFixed(0)}%"></span></span></span>
        <span class="gs-v ${y > x ? "lead" : ""}">${esc(s.home)}</span></div>`;
    }).join("")}</div>`;
  }
  return out;
}

// Remember scores between refreshes so a team that just scored can flash for a few seconds.
const lastScores = new Map(); // uid -> { away, home, changed: "away"|"home"|"", at }
function scoreChange(ev) {
  const prev = lastScores.get(ev.uid);
  const now = { away: ev.away.score, home: ev.home.score, changed: prev?.changed || "", at: prev?.at || 0 };
  if (prev && ev.state === "in") {
    if (Number(ev.home.score) > Number(prev.home)) Object.assign(now, { changed: "home", at: Date.now() });
    else if (Number(ev.away.score) > Number(prev.away)) Object.assign(now, { changed: "away", at: Date.now() });
  }
  lastScores.set(ev.uid, now);
  return Date.now() - now.at < 6000 ? now.changed : "";
}

// ---------- picks (points only) ----------
async function loadPicks() {
  if (!state.user) { state.picks = new Map(); state.record = null; return; }
  try {
    const d = await api("/api/picks");
    state.picks = new Map(d.picks.map((p) => [`${p.league}:${p.event_id}`, p]));
    state.record = d.record;
  } catch { /* keep what we had */ }
}

function pickRow(ev) {
  const key = `${ev.league}:${ev.id}`, mine = state.picks.get(key);
  if (ev.state === "pre") {
    const btn = (which) => {
      const t = ev[which];
      return `<button type="button" class="pick-btn ${mine?.pick === which ? "on" : ""}" data-pick="${which}" data-pick-key="${esc(key)}"
        data-pick-day="${ymd(ev.date)}" aria-pressed="${mine?.pick === which}">${esc(t.short)}</button>`;
    };
    return `<div class="pickrow"><span class="pick-q">${mine ? "Your pick" : "Who wins?"}</span>${btn("away")}${btn("home")}${mine ? `<button type="button" class="link-btn" data-share-picks>Share</button>` : ""}</div>`;
  }
  if (!mine) return "";
  const res = mine.result === 1 ? `<span class="pick-res win">Correct +1</span>` : mine.result === 0 ? `<span class="pick-res lose">Missed</span>` : "";
  return `<div class="pickrow"><span class="pick-q">Your pick</span><b>${esc(ev[mine.pick].short)}</b>${res}</div>`;
}

async function makePick(btn) {
  if (!state.user) { openAuth("signup"); return; }
  const [league, id] = btn.dataset.pickKey.split(":");
  const prev = state.picks.get(btn.dataset.pickKey);
  state.picks.set(btn.dataset.pickKey, { league, event_id: id, pick: btn.dataset.pick, result: null });
  rerenderAll();
  try {
    await api("/api/picks", { method: "POST", body: { league, id, day: btn.dataset.pickDay, pick: btn.dataset.pick } });
  } catch (ex) {
    prev ? state.picks.set(btn.dataset.pickKey, prev) : state.picks.delete(btn.dataset.pickKey);
    rerenderAll();
    showSaveError(ex.message || "Couldn't save your pick");
  }
}

// "I picked X, Y, Z tonight. Beat me on GameRecon" — via the phone's share sheet, else the clipboard.
async function sharePicks(btn) {
  const today = startOfDay(new Date());
  const days = await Promise.all([0, 1, 2].map((i) => fetchDay(addDays(today, i))));
  const names = [];
  for (const ev of days.flat()) {
    const p = state.picks.get(`${ev.league}:${ev.id}`);
    if (p && ev.kind === "match" && ev.state !== "post" && !names.includes(ev[p.pick].short)) names.push(ev[p.pick].short);
  }
  const url = location.origin + "/";
  const text = names.length
    ? `My picks: ${names.slice(0, 6).join(", ")}${names.length > 6 ? ` +${names.length - 6} more` : ""}. Think you can beat me? Make yours on GameRecon`
    : "Pick tonight's winners with me on GameRecon";
  try {
    if (navigator.share) { await navigator.share({ title: "GameRecon picks", text, url }); return; }
    await navigator.clipboard.writeText(`${text} ${url}`);
    const old = btn.textContent;
    btn.textContent = "Copied — paste it in your group chat";
    setTimeout(() => { btn.textContent = old; }, 2500);
  } catch { /* share sheet closed */ }
}

async function picksView() {
  let leaders = [];
  try { leaders = (await api("/api/leaderboard")).leaders; } catch { /* shown as empty */ }
  const rec = state.record;
  const mine = state.user
    ? `<div class="pk-card"><div class="pk-big">${rec ? `${rec.correct}<span>/${rec.graded}</span>` : "0<span>/0</span>"}</div>
         <div><b>Your correct picks</b><div class="muted small">Pick a winner on any game before it starts. +1 point for each one you get right. Points only — no money, no prizes.</div></div>
         <button class="btn btn-primary" data-share-picks>Share my picks</button></div>`
    : `<div class="pk-card"><div><b>Pick winners, climb the leaderboard</b><div class="muted small">Tap a team under any upcoming game. +1 point for each correct pick. Points only — no money, no prizes.</div></div>
         <button class="btn btn-primary" data-open-auth>Sign up to play</button></div>`;
  const rows = leaders.length ? leaders.map((l, i) => `
      <li class="lb-row"><span class="lb-rank">${i + 1}</span><span class="lb-name">${esc(l.name)}</span>
        <span class="lb-score">${l.correct}<span class="muted"> / ${l.graded}</span></span></li>`).join("")
    : `<li class="empty">No graded picks yet. Make a pick on today's games — results post after the final.</li>`;
  return `${mine}<h3 class="lb-title">Leaderboard</h3><ol class="lb">${rows}</ol>`;
}

// ---------- cards ----------
function timeLabel(ev, { showDate = false } = {}) {
  const when = ev.start || ev.date;
  if (ev.state === "in") return `<span class="badge live">Live</span>${ev.statusText ? ` <span class="time">${esc(ev.statusText)}</span>` : ""}`;
  if (ev.state === "post") return `<span class="badge">${esc(ev.statusText || "Final")}</span>`;
  if (!when) return "";
  return `<span class="time">${showDate ? fmtShortDay(when) + " · " : ""}${ev.timeTBD ? "TBD" : fmtTime(when)}</span>`;
}

function star(k, name) {
  const on = isFav(k);
  return `<button type="button" class="star-btn ${on ? "on" : ""}" title="${on ? "Unpin" : "Pin"} ${esc(name)}" data-fav="${esc(k)}" data-name="${esc(name)}">${ICON.star}</button>`;
}

const cardId = (ev, pinned) => `${pinned ? "p" : "g"}-${ev.league}-${ev.id}`;
// Team colors (from ESPN, validated server-side as #rrggbb) paint the 3px bar on top of the card.
function teamColorStyle(ev) {
  const a = ev.away?.color, h = ev.home?.color;
  return a && h ? ` style="--c-away:${a};--c-home:${h}"` : "";
}

function cardShell(ev, main, opts = {}) {
  const favGame = opts.pinned;
  const colors = teamColorStyle(ev);
  return `
    <article id="${cardId(ev, opts.pinned)}" class="game ${favGame ? "is-pinned" : ""} ${ev.state === "in" ? "is-live" : ""} ${colors ? "has-colors" : ""}"${colors}>
      <div class="game-main">
        <div class="game-meta">
          ${opts.noTime ? (ev.state === "in" ? `<span class="badge live">Live</span>` : "") : timeLabel(ev, opts)}
          <span class="badge">${esc(LEAGUE_BY_ID[ev.league]?.name || "")}</span>
          ${ev.note ? `<span class="badge note">${esc(ev.note)}</span>` : ""}
        </div>
        ${main}
        <div class="venue muted">${esc(ev.venue)}${ev.link ? `${ev.venue ? " · " : ""}<a class="game-link" href="${esc(ev.link)}" target="_blank" rel="noopener">Details</a>` : ""}</div>
      </div>
      <aside class="side">
        ${watchBox(ev)}
        ${ev.plays ? pbpBox(ev) : ""}
      </aside>
    </article>`;
}

function matchCard(ev, opts) {
  const scored = scoreChange(ev);
  const showScore = ev.state !== "pre" && ev.away.score != null && ev.home.score != null;
  const side = (t, which) => {
    const other = which === "home" ? ev.away : ev.home;
    const dim = (ev.completed && t.winner === false) || (ev.state === "in" && Number(t.score) < Number(other.score));
    return `
      <div class="mu-team ${which} ${dim ? "dim" : ""} ${scored === which ? "scored" : ""}">
        ${t.logo ? `<img class="mu-logo" src="${esc(t.logo)}" alt="" loading="lazy">` : `<span class="logo-ph mu-logo"></span>`}
        <span class="mu-name"><span class="full">${esc(t.name)}</span><span class="short">${esc(t.short)}</span></span>
        <span class="mu-sub">${esc(t.record)}${star(teamKey(ev.league, t.id), t.name)}</span>
      </div>`;
  };
  const when = ev.start || ev.date;
  const center = showScore
    ? `<div class="mu-score"><span class="${scored === "away" ? "bump" : ""}">${esc(ev.away.score)}</span><span class="mu-dash">–</span><span class="${scored === "home" ? "bump" : ""}">${esc(ev.home.score)}</span></div>
       <div class="mu-status ${ev.state === "in" ? "live" : ""}">${esc(ev.state === "post" ? ev.statusText || "Final" : ev.statusText || "")}</div>
       ${scored ? `<div class="score-flash">${esc((scored === "home" ? ev.home : ev.away).short)} score!</div>` : ""}`
    : `<div class="mu-time">${ev.timeTBD || !when ? "TBD" : fmtTime(when)}</div><div class="mu-status">${when ? fmtShortDay(when) : ""}</div>`;
  if (ev.plays) pbpEvents.set(`${ev.league}:${ev.id}`, ev);
  const extras = ev.plays ? `<div class="gx" data-gx="${esc(`${ev.league}:${ev.id}`)}">${gxInner(`${ev.league}:${ev.id}`)}</div>` : "";
  return cardShell(ev, `<div class="matchup">${side(ev.away, "away")}<div class="mu-center">${center}</div>${side(ev.home, "home")}</div>${pickRow(ev)}${extras}`, { ...opts, noTime: true });
}

function sideBySide(players, sport, { sets = false } = {}) {
  return players.map((p) => `
    <div class="mplayer ${p.winner ? "win" : ""}">
      ${p.flag ? `<img src="${esc(p.flag)}" alt="" loading="lazy">` : `<span class="logo-ph sm"></span>`}
      <span class="pname">${esc(p.name)}</span>
      ${p.record ? `<span class="team-rec">${esc(p.record)}</span>` : ""}
      ${p.id ? star(playerKey(sport, p.id), p.name) : ""}
      ${sets && p.sets.length ? `<span class="sets">${p.sets.map((s) => `<b>${s}</b>`).join("")}</span>` : ""}
    </div>`).join("");
}

function subStatus(x) {
  if (x.state === "in") return `<span class="badge live">Live</span>`;
  if (x.state === "post") return `<span class="badge">${esc(x.statusText || "Final")}</span>`;
  return `<span class="time">${x.date ? fmtTime(x.date) : "TBD"}</span>`;
}

const stateRank = { in: 0, pre: 1, post: 2 };
function collapsible(uid, rows, limit, noun) {
  if (rows.length <= limit) return rows.join("");
  const open = pbpOpen.has(uid);
  return `<div class="more-wrap ${open ? "open" : ""}">${rows.map((r, i) => (i < limit ? r : `<div class="more-item">${r}</div>`)).join("")}</div>
    <button type="button" class="more-btn" data-more="${esc(uid)}" data-label="Show all ${rows.length} ${noun} ▾">${open ? "Show fewer ▴" : `Show all ${rows.length} ${noun} ▾`}</button>`;
}

function tennisCard(ev, opts) {
  const ms = [...ev.matches].sort((a, b) => stateRank[a.state] - stateRank[b.state] || (a.date || 0) - (b.date || 0));
  const rows = ms.map((m) => `
    <div class="mrow">
      <div class="mmeta">${subStatus(m)} <span class="muted">${esc([m.draw, m.round].filter(Boolean).join(" · "))}</span></div>
      ${sideBySide(m.players, "tennis", { sets: true })}
    </div>`);
  return cardShell(ev, `<h3 class="ev-title">${esc(ev.name)}</h3>${collapsible(ev.uid + ymd(ev.start || new Date()), rows, opts.pinned ? 3 : 5, "matches")}`, opts);
}

function fightsCard(ev, opts) {
  const rows = ev.fights.map((f, i) => `
    <div class="mrow">
      <div class="mmeta">${i === 0 && !opts.pinned ? `<span class="badge note">Main Event</span>` : ""}${subStatus(f)} <span class="muted">${esc(f.weight)}</span></div>
      ${sideBySide(f.fighters, "ufc")}
    </div>`);
  return cardShell(ev, `<h3 class="ev-title">${esc(ev.name)}</h3>${collapsible(ev.uid, rows, opts.pinned ? 3 : 4, "fights")}`, opts);
}

function raceCard(ev, opts) {
  const rows = ev.sessions.map((s) => `
    <div class="srow ${ev.today?.includes(s.id) ? "today" : ""}">
      <span class="sname">${esc(SESSION_NAME[s.name] || s.name)}</span>
      <span class="muted">${s.date ? `${fmtShortDay(s.date)} · ${fmtTime(s.date)}` : ""}</span>
      ${s.state !== "pre" ? subStatus(s) : ""}
      ${s.top.length && s.state === "post" ? `<span class="podium">${s.top.map((t, i) => `<span>${i + 1}. ${esc(t.name)}</span>`).join("")}</span>` : ""}
    </div>`).join("");
  return cardShell(ev, `<h3 class="ev-title">${esc(ev.name)}</h3><div class="sessions">${rows}</div>`, opts);
}

function golfCard(ev, opts) {
  const rows = ev.leaders.length ? `<div class="leaders">${ev.leaders.map((l, i) => `
    <div class="lrow"><span class="pos">${i + 1}</span>${l.flag ? `<img src="${esc(l.flag)}" alt="">` : ""}<span class="pname">${esc(l.name)}</span><b>${esc(l.score)}</b></div>`).join("")}</div>`
    : `<div class="muted small">Leaderboard appears once play starts.</div>`;
  return cardShell(ev, `<h3 class="ev-title">${esc(ev.name)}</h3>${rows}`, opts);
}

const CARD = { match: matchCard, tennis: tennisCard, fights: fightsCard, race: raceCard, golf: golfCard };
const card = (ev, opts = {}) => CARD[ev.kind](ev, opts);
const byStart = (a, b) => (a.start || 0) - (b.start || 0);
// Live games float to the top, then upcoming, then finished.
const byLiveThenStart = (a, b) => stateRank[a.state] - stateRank[b.state] || byStart(a, b);

function renderSections(events) {
  return sportOrder().map((sid) => {
    const evs = events.filter((e) => e.sport === sid).sort(byLiveThenStart);    if (!evs.length) return "";
    const sp = SPORT_BY_ID[sid];
    let body;
    if (sid === "soccer" || sid === "golf") {
      body = LEAGUES.filter((l) => l.sport === sid).map((l) => {
        const le = evs.filter((e) => e.league === l.id);
        return le.length ? `<div class="sub-head">${esc(l.name)} <span class="muted small">${le.length}</span></div>
          <div class="game-list">${le.map((e) => card(e)).join("")}</div>` : "";
      }).join("");
    } else {
      body = `<div class="game-list">${evs.map((e) => card(e)).join("")}</div>`;
    }
    return `<section class="sport-sec">
      <div class="league-head">${esc(sp.name)}
        <span class="muted small">${plural(evs.length, sid === "tennis" || sid === "golf" ? "event" : sid === "f1" || sid === "nascar" ? "race weekend" : "game")}</span></div>
      ${body}</section>`;
  }).join("");
}

const emptyMsg = () => `<div class="empty">No games found${state.sport !== "all" ? ` for ${esc(SPORT_BY_ID[state.sport].name)}` : ""}${state.search ? ` matching “${esc(state.search)}”` : ""}.</div>`;

// ---------- views ----------
let renderToken = 0;
async function render({ fresh = false } = {}) {
  const token = ++renderToken;
  const el = $("#games");
  $("#calendarPanel").hidden = state.view !== "calendar";
  if (state.view === "calendar") renderCalendar();
  const today = startOfDay(new Date());
  if (!fresh) el.innerHTML = `<div class="loading">Loading games…</div>`;

  let html;
  if (state.view === "picks") {
    $("#viewTitle").textContent = "Picks";
    $("#viewSub").textContent = "Points only";
    html = await picksView();
    if (token !== renderToken) return;
  } else if (state.view === "week") {
    $("#viewTitle").textContent = "This Week";
    $("#viewSub").textContent = `${fmtShortDay(today)} – ${fmtShortDay(addDays(today, 6))}`;
    const days = await Promise.all(Array.from({ length: 7 }, (_, i) => fetchDay(addDays(today, i), { fresh: fresh && i < 2 })));
    if (token !== renderToken) return;
    html = days.map((evs, i) => {
      const d = addDays(today, i);
      const list = applyFilters(forDay(evs, d));
      if (!list.length) return "";
      return `<div class="day-head">${i === 0 ? "Today · " : i === 1 ? "Tomorrow · " : ""}${fmtDay(d)}</div>${renderSections(list)}`;
    }).join("");
  } else {
    const d = state.view === "today" ? today : state.selectedDate;
    const list = applyFilters(forDay(await fetchDay(d, { fresh }), d));
    if (token !== renderToken) return;
    $("#viewTitle").textContent = sameDay(d, today) ? "Today" : fmtDay(d);
    $("#viewSub").textContent = `${sameDay(d, today) ? fmtDay(d) + " · " : ""}${plural(list.length, "event")}`;
    html = renderSections(list);
  }
  keepPbpScroll(() => { el.innerHTML = html || emptyMsg(); });
  observePbp();
}

async function renderPinned({ fresh = false } = {}) {
  const section = $("#pinned");
  const favs = state.prefs.favorites;
  if (!favs.size) { section.hidden = true; return; }
  section.hidden = false;
  const today = startOfDay(new Date());
  const days = await Promise.all(Array.from({ length: 7 }, (_, i) => fetchDay(addDays(today, i), { fresh: fresh && i < 2 })));

  const picked = new Set();
  const items = new Map(); // event uid+day -> item
  days.forEach((evs, i) => {
    const d = addDays(today, i);
    for (const ev of forDay(evs, d).sort(byStart)) {
      if (ev.state === "post" && i > 0) continue;
      const take = (k) => favs.has(k) && !picked.has(k) && picked.add(k);
      if (ev.kind === "match") {
        if ([ev.home, ev.away].map((t) => take(teamKey(ev.league, t.id))).some(Boolean)) items.set(ev.uid, ev);
      } else if (ev.kind === "tennis" || ev.kind === "fights") {
        const list = ev.kind === "tennis" ? ev.matches : ev.fights;
        const people = ev.kind === "tennis" ? "players" : "fighters";
        const mine = list.filter((m) => m.state !== "post" || i === 0)
          .filter((m) => m[people].map((p) => take(playerKey(ev.sport, p.id))).some(Boolean));
        if (mine.length) {
          const key = ev.uid + i;
          const prev = items.get(key);
          const merged = [...(prev ? prev[ev.kind === "tennis" ? "matches" : "fights"] : []), ...mine];
          items.set(key, { ...ev, [ev.kind === "tennis" ? "matches" : "fights"]: merged, start: minDate(merged) });
        }
      }
    }
  });
  const list = [...items.values()].sort(byStart);
  keepPbpScroll(() => {
    $("#pinnedList").innerHTML = list.length
      ? list.map((ev) => card(ev, { showDate: true, pinned: true })).join("")
      : `<div class="empty">None of your pinned teams or players are scheduled in the next 7 days.</div>`;
  });
  observePbp();
}

function renderChips() {
  const items = [{ id: "all", name: "All sports" }, ...sportOrder().map((id) => SPORT_BY_ID[id])];
  $("#sportChips").innerHTML = items.map((s) =>
    `<button class="chip ${state.sport === s.id ? "active" : ""}" data-sport="${s.id}">${esc(s.name)}</button>`).join("");
  const { region, guessed } = regionFor(state.prefs.area);
  $("#orderHint").innerHTML = state.prefs.sportOrder
    ? `Showing sports in <b>your order</b>.`
    : `Sports ordered by what's popular in <b>${REGION_LABEL[region]}</b>${guessed ? " (from your time zone)" : ""} · <a href="#" data-open-order>change</a>`;
  if (!state.prefs.services.size) $("#orderHint").innerHTML += ` · <a href="#" data-open-services>Pick your streaming services</a> to see what you can already watch.`;
}

function renderCalendar() {
  const m = state.calMonth;
  $("#calTitle").textContent = m.toLocaleDateString([], { month: "long", year: "numeric" });
  const start = addDays(m, -m.getDay());
  const today = startOfDay(new Date());
  const dows = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => `<div class="cal-dow">${d}</div>`).join("");
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = addDays(start, i);
    const cls = ["cal-day", d.getMonth() !== m.getMonth() && "other", sameDay(d, today) && "today", sameDay(d, state.selectedDate) && "selected"].filter(Boolean).join(" ");
    return `<button class="${cls}" data-date="${d.toISOString()}">${d.getDate()}</button>`;
  }).join("");
  $("#calGrid").innerHTML = dows + days;
}

// ---------- live now rail ----------
// Every live team game today, as compact scoreboard tiles; click jumps to the full card.
async function renderLiveRail({ fresh = false } = {}) {
  const today = startOfDay(new Date());
  const events = forDay(await fetchDay(today, { fresh }), today);
  const order = sportOrder();
  const live = events
    .filter((e) => e.state === "in" && e.kind === "match")
    .sort((a, b) => order.indexOf(a.sport) - order.indexOf(b.sport) || byStart(a, b));
  $("#liveRail").hidden = !live.length;
  $(".brand").classList.toggle("is-live", live.length > 0);
  $("#liveTiles").innerHTML = live.map((ev) => {
    const row = (t, o) => {
      const trailing = Number(t.score) < Number(o.score);
      return `<div class="lt-team ${trailing ? "trailing" : ""}">
        ${t.logo ? `<img src="${esc(t.logo)}" alt="" loading="lazy">` : `<span class="logo-ph sm"></span>`}
        <span>${esc(t.abbr || t.short)}</span><b>${esc(t.score ?? "")}</b></div>`;
    };
    return `<button type="button" class="live-tile" data-jump="${cardId(ev)}"${teamColorStyle(ev)}
        aria-label="${esc(ev.away.name)} at ${esc(ev.home.name)}, ${esc(ev.statusText)}">
      <div class="lt-meta"><span>${esc(LEAGUE_BY_ID[ev.league]?.name || "")}</span><span class="lt-status">${esc(ev.statusText)}</span></div>
      ${row(ev.away, ev.home)}${row(ev.home, ev.away)}
    </button>`;
  }).join("");
}

async function jumpToCard(id) {
  let el = document.getElementById(id);
  if (!el && (state.view !== "today" || state.sport !== "all" || state.search)) {
    // The game isn't in the current view: go to Today / All sports, then jump.
    state.view = "today"; state.sport = "all"; state.search = ""; $("#search").value = "";
    document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x.dataset.view === "today"));
    renderChips();
    await render();
    el = document.getElementById(id);
  }
  if (!el) return;
  el.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  el.animate?.([{ outline: "2px solid var(--live)" }, { outline: "2px solid transparent" }], { duration: 1600 });
}

// ---------- theme ----------
function setTheme(theme) {
  if (theme === "light") document.documentElement.dataset.theme = "light"; else delete document.documentElement.dataset.theme;
  try { localStorage.setItem("gt:theme", theme); } catch {}
  applyThemeButton();
}
function applyThemeButton() {
  const light = document.documentElement.dataset.theme === "light";
  const b = $("#themeToggle");
  b.innerHTML = light ? ICON.moon : ICON.sun;
  b.setAttribute("aria-label", light ? "Switch to dark mode" : "Switch to light mode");
  document.querySelector('meta[name="theme-color"]').content = light ? "#f3f4f6" : "#121315";
}
$("#themeToggle").onclick = () => {
  state.prefs.theme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  setTheme(state.prefs.theme);
  savePrefs();
};
applyThemeButton();

function rerenderAll(opts) { renderChips(); render(opts); renderPinned(opts); renderLiveRail(opts); }

// ---------- team picker ----------
let pickerLeague = "mlb";
async function renderTeamPicker() {
  const all = await loadTeams();
  const leagues = LEAGUES.filter((l) => all[l.id]?.length);
  $("#teamLeagueChips").innerHTML = leagues.map((l) =>
    `<button type="button" class="chip ${pickerLeague === l.id ? "active" : ""}" data-pick-league="${l.id}">${esc(l.name)}</button>`).join("");
  const q = $("#teamSearch").value.trim().toLowerCase();
  const teams = (all[pickerLeague] || []).filter((t) => !q || t.name.toLowerCase().includes(q)).slice(0, 400);
  $("#teamGrid").innerHTML = teams.map((t) => {
    const k = teamKey(pickerLeague, t.id);
    return `<button type="button" class="team-pick ${isFav(k) ? "on" : ""}" data-fav="${esc(k)}" data-name="${esc(t.name)}">
      ${t.logo ? `<img src="${esc(t.logo)}" alt="" loading="lazy">` : ""}${esc(t.name)}<span class="s">${ICON.star}</span></button>`;
  }).join("") || `<div class="muted">No teams found.</div>`;
  $("#teamsSaveNote").textContent = state.user ? "Saved to your account" : "Saved on this device · sign in to sync";
}

// ---------- accounts ----------
// Modes: login | signup | forgot (email me a link) | reset (arrived from the emailed link)
let authMode = "login";
let resetToken = null;
const AUTH_COPY = {
  login:  { submit: "Sign in",          blurb: "Sign in to sync your teams, services and settings on every device." },
  signup: { submit: "Create account",   blurb: "Create an account to keep your teams, services and settings on every device." },
  forgot: { submit: "Send reset link",  blurb: "Enter your account email and we'll send you a link to choose a new password." },
  reset:  { submit: "Save new password", blurb: "Choose a new password. You'll be signed out on your other devices." },
};
function setAuthMode(mode) {
  authMode = mode;
  const f = $("#authForm");
  document.querySelectorAll(".seg [data-auth-mode]").forEach((b) => b.classList.toggle("active", b.dataset.authMode === mode));
  $(".seg").hidden = mode === "reset";
  $("#nameField").hidden = mode !== "signup";
  $("#emailField").hidden = mode === "reset";
  $("#pwField").hidden = mode === "forgot";
  $("#pw2Field").hidden = mode !== "reset";
  $("#pwHint").hidden = !(mode === "signup" || mode === "reset");
  $("#pwLabel").textContent = mode === "reset" ? "New password" : "Password";
  f.password.autocomplete = mode === "login" ? "current-password" : "new-password";
  $("#forgotLink").hidden = mode !== "login";
  $("#backToLogin").hidden = mode !== "forgot";
  $("#authSubmit").hidden = false;
  $("#authSubmit").textContent = AUTH_COPY[mode].submit;
  $("#authBlurb").textContent = AUTH_COPY[mode].blurb;
  $("#authError").textContent = "";
  $("#authOk").hidden = true;
}
function openAuth(mode = "login") {
  setAuthMode(mode);
  if (!$("#authDialog").open) $("#authDialog").showModal();
  (mode === "reset" ? $("#authForm").password : $("#authForm").email).focus();
}

$("#authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const err = (m) => { $("#authError").textContent = m; };
  const email = f.email.value.trim();
  const pw = f.password.value;
  let path, body;
  if (authMode === "forgot") {
    if (!email) return err("Enter your email.");
    path = "forgot"; body = { email };
  } else if (authMode === "reset") {
    if (pw.length < 8) return err("Password must be at least 8 characters.");
    if (pw !== f.password2.value) return err("Passwords don't match.");
    path = "reset"; body = { token: resetToken, password: pw };
  } else {
    if (!email || !pw) return err("Enter your email and password.");
    if (authMode === "signup" && pw.length < 8) return err("Password must be at least 8 characters.");
    path = authMode; body = { email, password: pw, prefs: prefsToJSON(state.prefs) };
    if (authMode === "signup") body.name = f.name.value.trim();
  }
  err("");
  $("#authSubmit").disabled = true;
  try {
    const data = await api(`/api/auth/${path}`, { method: "POST", body });
    if (authMode === "forgot") {
      $("#authOk").textContent = `If an account exists for ${email}, a reset link is on its way. Check your inbox (and spam) — it expires in 1 hour.`;
      $("#authOk").hidden = false;
      $("#authSubmit").hidden = true;
      return;
    }
    resetToken = null;
    setUser(data.user);
    f.reset();
    $("#authDialog").close();
  } catch (ex) {
    err(ex.message);
  } finally {
    $("#authSubmit").disabled = false;
  }
});

function setUser(user) {
  clearTimeout(saveTimer);
  unsaved = false;
  hideSaveError();
  state.user = user;
  state.prefs = user ? prefsFromJSON(user.prefs) : loadGuestPrefs();
  if (state.prefs.theme) setTheme(state.prefs.theme);
  updateAuthBtn();
  rerenderAll();
  loadPicks().then(() => rerenderAll());
}

function initials(u) {
  const src = (u.name || u.email).trim();
  return src.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}
function updateAuthBtn() {
  const b = $("#authBtn");
  if (state.user) b.innerHTML = `<span class="avatar">${esc(initials(state.user))}</span><span class="hide-sm">${esc(state.user.name || "Profile")}</span>`;
  else b.textContent = "Sign in";
}

async function signOut() {
  await flushSaves();
  if (unsaved && !confirm("Your last changes couldn't be saved. Sign out anyway?")) return;
  await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => {});
  $("#profileDialog").close();
  setUser(null);
}

// ---------- profile ----------
function renderProfile() {
  const u = state.user;
  $("#pfAccount").innerHTML = u ? `
    <div class="pf-user">
      <span class="avatar lg">${esc(initials(u))}</span>
      <div class="pf-user-info">
        <label class="field compact"><span>Name</span><input id="pfName" value="${esc(u.name)}" maxlength="60"></label>
        <div class="muted small">${esc(u.email)}</div>
      </div>
      <button type="button" class="btn" id="signOut">Sign out</button>
    </div>` : `
    <div class="pf-guest">
      <div><b>You're browsing as a guest.</b><div class="muted small">Your picks are saved on this device. Create an account to keep them everywhere.</div></div>
      <div class="pf-guest-btns">
        <button type="button" class="btn btn-primary" data-auth-open="signup">Create account</button>
        <button type="button" class="btn" data-auth-open="login">Sign in</button>
      </div>
    </div>`;

  const { region } = regionFor("");
  const opts = [`<option value="">Automatic — ${esc(REGION_LABEL[region])} (time zone)</option>`,
    ...STATES.map(([c, n]) => `<option value="${c}">${esc(n)}</option>`),
    `<option value="CAN">Canada</option>`, `<option value="INTL">Outside North America</option>`];
  $("#areaSelect").innerHTML = opts.join("");
  $("#areaSelect").value = state.prefs.area || "";

  renderServiceChips();
  renderOrderList();
  renderFavChips();
}

function renderServiceChips() {
  // nhlOOM is left out: it's the same subscription as ESPN Select.
  $("#serviceChips").innerHTML = Object.entries(SERVICES).filter(([k]) => k !== "nhlOOM").map(([k, s]) => {
    const on = state.prefs.services.has(k);
    return `<button type="button" class="chip ${on ? "active" : ""}" data-service="${k}" aria-pressed="${on}">${on ? "✓ " : ""}${esc(s.name)}</button>`;
  }).join("");
}

function renderOrderList() {
  const order = sportOrder();
  const { region } = regionFor(state.prefs.area);
  $("#orderMode").textContent = state.prefs.sportOrder
    ? "Your custom order. Use the arrows to move a sport up or down."
    : `No preference set — using what's popular in ${REGION_LABEL[region]}. Move anything to make it yours.`;
  $("#resetOrder").hidden = !state.prefs.sportOrder;
  $("#orderList").innerHTML = order.map((id, i) => `
    <li class="order-item">
      <span class="order-num">${i + 1}</span>
      <span class="order-name">${esc(SPORT_BY_ID[id].name)}</span>
      <button type="button" class="icon-btn" data-move="${id}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="Move ${esc(SPORT_BY_ID[id].name)} up">▲</button>
      <button type="button" class="icon-btn" data-move="${id}" data-dir="1" ${i === order.length - 1 ? "disabled" : ""} aria-label="Move ${esc(SPORT_BY_ID[id].name)} down">▼</button>
    </li>`).join("");
}

function favLabel(k) {
  const [lid, rest] = k.split(":");
  const t = teamIndex.get(k);
  const name = state.prefs.favNames[k] || t?.name || k;
  const where = rest.startsWith("p") ? SPORT_BY_ID[lid]?.name : LEAGUE_BY_ID[lid]?.name;
  return { name, where, logo: t?.logo };
}
function renderFavChips() {
  const favs = [...state.prefs.favorites];
  $("#favChips").innerHTML = favs.length ? favs.map((k) => {
    const f = favLabel(k);
    return `<span class="fav-chip">${f.logo ? `<img src="${esc(f.logo)}" alt="">` : ""}${esc(f.name)}<span class="muted small">${esc(f.where || "")}</span>
      <button type="button" class="x" data-unfav="${esc(k)}" aria-label="Unpin ${esc(f.name)}">${ICON.x}</button></span>`;
  }).join("") : `<div class="muted small">Nothing pinned yet. Use ★ My Teams or tap ★ on any team or player.</div>`;
}

async function openProfile(scrollTo) {
  await loadTeams();
  renderProfile();
  $("#profileDialog").showModal();
  if (scrollTo) $(scrollTo).scrollIntoView({ block: "center" });
}

$("#areaSelect").addEventListener("change", (e) => { state.prefs.area = e.target.value; savePrefs(); renderOrderList(); rerenderAll(); });
$("#resetOrder").onclick = () => { state.prefs.sportOrder = null; savePrefs(); renderOrderList(); rerenderAll(); };
$("#profileDialog").addEventListener("change", (e) => {
  if (e.target.id === "pfName" && state.user) {
    state.user.name = e.target.value.trim();
    updateAuthBtn();
    savePrefs();
  }
});

// ---------- events ----------
document.addEventListener("click", (e) => {
  const t = e.target;
  const fav = t.closest("[data-fav]");
  if (fav) {
    e.preventDefault();
    toggleFav(fav.dataset.fav, fav.dataset.name);
    if (fav.classList.contains("team-pick")) fav.classList.toggle("on");
    else rerenderAll({ fresh: false });
    return;
  }
  const unfav = t.closest("[data-unfav]");
  if (unfav) { toggleFav(unfav.dataset.unfav); renderFavChips(); rerenderAll(); return; }

  const svc = t.closest("[data-service]");
  if (svc) {
    const k = svc.dataset.service, s = state.prefs.services;
    s.has(k) ? s.delete(k) : s.add(k);
    savePrefs();
    renderServiceChips();
    $(`[data-service="${k}"]`).focus();
    rerenderAll();
    return;
  }

  const hl = t.closest("[data-hl-team]");
  if (hl) {
    const [k, s] = hl.dataset.hlTeam.split("|");
    hlTeam.set(k, s);
    paintPbp(k);
    return;
  }
  const pbp = t.closest("[data-pbp-toggle]");
  if (pbp) {
    const k = pbp.dataset.pbpToggle;
    pbpOpen.has(k) ? pbpOpen.delete(k) : pbpOpen.add(k);
    paintPbp(k);
    return;
  }
  const more = t.closest("[data-more]");
  if (more) {
    const k = more.dataset.more;
    const wrap = more.previousElementSibling;
    const open = !pbpOpen.has(k);
    open ? pbpOpen.add(k) : pbpOpen.delete(k);
    wrap.classList.toggle("open", open);
    more.textContent = open ? "Show fewer ▴" : more.dataset.label;
    return;
  }

  const pk = t.closest("[data-pick]");
  if (pk) { makePick(pk); return; }
  if (t.closest("[data-open-auth]")) { openAuth("signup"); return; }
  const share = t.closest("[data-share-picks]");
  if (share) { sharePicks(share); return; }

  const jump = t.closest("[data-jump]");
  if (jump) { jumpToCard(jump.dataset.jump); return; }

  const tab = t.closest(".tab");
  if (tab) {
    document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === tab));
    state.view = tab.dataset.view;
    render();
    return;
  }
  const chip = t.closest("[data-sport]");
  if (chip) { state.sport = chip.dataset.sport; renderChips(); render(); return; }
  const day = t.closest("[data-date]");
  if (day) { state.selectedDate = startOfDay(new Date(day.dataset.date)); state.calMonth = startOfMonth(state.selectedDate); render(); return; }
  const pl = t.closest("[data-pick-league]");
  if (pl) { pickerLeague = pl.dataset.pickLeague; renderTeamPicker(); return; }

  const move = t.closest("[data-move]");
  if (move) {
    const order = sportOrder();
    const i = order.indexOf(move.dataset.move);
    const j = i + Number(move.dataset.dir);
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    state.prefs.sportOrder = order;
    savePrefs();
    renderOrderList();
    rerenderAll();
    return;
  }
  if (t.closest("[data-open-order]")) { e.preventDefault(); openProfile("#orderList"); return; }
  if (t.closest("[data-open-services]")) { e.preventDefault(); openProfile("#serviceChips"); return; }
  const ao = t.closest("[data-auth-open]");
  if (ao) { $("#profileDialog").close(); openAuth(ao.dataset.authOpen); return; }
  if (t.closest("[data-auth-mode]")) { setAuthMode(t.closest("[data-auth-mode]").dataset.authMode); return; }
  if (t.closest("[data-close]")) { t.closest("dialog").close(); return; }
  if (t.id === "signOut") { signOut(); return; }
});

$("#calPrev").onclick = () => { state.calMonth = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() - 1, 1); renderCalendar(); };
$("#calNext").onclick = () => { state.calMonth = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() + 1, 1); renderCalendar(); };

let searchTimer;
$("#search").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.search = e.target.value; render(); }, 150);
});

$("#openTeams").onclick = () => { $("#teamsDialog").showModal(); renderTeamPicker(); };
$("#teamSearch").addEventListener("input", renderTeamPicker);
$("#teamsDialog").addEventListener("close", () => { $("#teamSearch").value = ""; rerenderAll(); });
$("#authBtn").onclick = () => (state.user ? openProfile() : openAuth("login"));
$("#openOrder").onclick = () => openProfile("#orderList");

// ---------- boot ----------
(async function boot() {
  const [cfg, me] = await Promise.all([
    api("/api/config"),
    api("/api/me").catch(() => ({ user: null })),
  ]);
  SPORTS = cfg.sports;
  LEAGUES = cfg.leagues;
  SPORT_BY_ID = Object.fromEntries(SPORTS.map((s) => [s.id, s]));
  LEAGUE_BY_ID = Object.fromEntries(LEAGUES.map((l) => [l.id, l]));
  loadTeams();
  if (me.user) { state.user = me.user; state.prefs = prefsFromJSON(me.user.prefs); if (state.prefs.theme) setTheme(state.prefs.theme); }
  updateAuthBtn();
  $("#pricesChecked").textContent = PRICES_CHECKED;
  rerenderAll();
  if (state.user) loadPicks().then(() => rerenderAll());

  // Arrived from an emailed reset link: take the token, then strip it from the address bar.
  const params = new URLSearchParams(location.search);
  if (params.has("reset")) {
    resetToken = params.get("reset");
    history.replaceState(null, "", location.pathname);  // keep the token out of history/bookmarks
    openAuth("reset");
  }

  // Live updates: while any game on screen is live, scores + plays refresh every 30s;
  // otherwise check every 2 minutes so games flip to live on their own.
  let tick = 0;
  setInterval(() => {
    tick++;
    const live = !!document.querySelector(".game.is-live, .live-tile");
    const showingToday = state.view !== "calendar" || sameDay(state.selectedDate, new Date());
    if (live || tick % 4 === 0) {
      // One fresh fetch of today per tick: the first caller refreshes it, the rest reuse it.
      if (showingToday) { render({ fresh: true }); renderPinned(); renderLiveRail(); }
      else renderLiveRail({ fresh: true });
    }
  }, 30_000);
  setInterval(() => {
    for (const [k, ev] of pbpEvents) if (ev.state === "in" && document.querySelector(`.pbp[data-pbp="${CSS.escape(k)}"]`)) loadPlays(k);
  }, 30_000);
})();
