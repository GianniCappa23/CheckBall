const psrc = p => (window.PORTRAITS && window.PORTRAITS[p]) || p;
const ssrc = p => (window.SILHOUETTES && window.SILHOUETTES[p]) || p;
"use strict";
/* CheckBall — daily NBA games. All puzzle data is pre-harvested real data. */
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

const DATA = {};
async function loadData(name) {
  if (DATA[name]) return DATA[name];
  const r = await fetch("data/" + name + ".json");
  if (!r.ok) throw new Error("missing data/" + name + ".json");
  DATA[name] = await r.json();
  return DATA[name];
}

/* ---------- dates & daily selection ---------- */
function dateKey(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function todayKey() { return dateKey(new Date()); }
function dayNumber(key) {
  const [y, m, d] = key.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}
function puzzleForDate(bank, key) { return bank[((dayNumber(key) % bank.length) + bank.length) % bank.length]; }
function weekIndex(key) { return Math.floor(dayNumber(key) / 7); }
function fmtDate(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
function seededShuffle(arr, seedStr) {
  let h = 2166136261;
  for (const ch of seedStr) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822519); h ^= h >>> 13; return ((h >>> 0) % 100000) / 100000; };
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/* ---------- state ---------- */
const SKEY = "checkball_state_v1";
function loadState() {
  try { return JSON.parse(localStorage.getItem(SKEY)) || { games: {} }; } catch (e) { return { games: {} }; }
}
function saveState(s) { localStorage.setItem(SKEY, JSON.stringify(s)); }
function gameState(id) {
  const s = loadState();
  if (!s.games[id]) s.games[id] = { streak: 0, lastWinDate: null, results: {} };
  return s.games[id];
}
function recordResult(id, key, won, summary) {
  const s = loadState();
  if (!s.games[id]) s.games[id] = { streak: 0, lastWinDate: null, results: {} };
  const g = s.games[id];
  g.results[key] = { won, summary, at: Date.now() };
  if (key === todayKey()) {
    if (won) {
      const y = new Date(); y.setDate(y.getDate() - 1);
      g.streak = (g.lastWinDate === dateKey(y) || g.lastWinDate === key) ? (g.lastWinDate === key ? g.streak : g.streak + 1) : 1;
      g.lastWinDate = key;
    } else if (g.lastWinDate !== key) {
      g.streak = 0;
    }
  }
  saveState(s);
  renderStreakPill();
}
function totalStreak() {
  const s = loadState();
  return Object.values(s.games).reduce((a, g) => a + (g.streak || 0), 0);
}
function renderStreakPill() { const el = $("#streakTotal"); if (el) el.textContent = totalStreak(); }
function isPremium() {
  const q = (location.hash.split("?")[1] || "") + "&" + (location.search || "");
  return new URLSearchParams(q).get("premium") === "1";
}

/* ---------- per-puzzle play state (one attempt per puzzle, resumable) ----------
   state.plays["<gameId>:<dateKey>"] = { finished, won, hintsUsed, ...game-specific }.
   Written on every guess/pick/hint so a reload resumes exactly where the
   player left off; a finished entry renders the finished view forever. */
function getPlay(id, date) {
  const s = loadState();
  return (s.plays && s.plays[id + ":" + date]) || null;
}
function setPlay(id, date, play) {
  const s = loadState();
  if (!s.plays) s.plays = {};
  s.plays[id + ":" + date] = play;
  saveState(s);
}
/* Results recorded before play-state existed (streak store only). */
function legacyResult(id, date) { return gameState(id).results[date] || null; }
function hintsLine(n) { return n > 0 ? `\nHints used: ${n}` : ""; }

/* ---------- hint wallet ----------
   Standard: 3 hints, refilling back to 3 every 14 days from `anchor`.
   Premium (?premium=1): a separate 3-per-calendar-day balance (`prem`/`premDay`);
   the standard balance is never touched while Premium is on, and vice versa. */
const WKEY = "checkball_hints_v1";
function addDaysKey(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.getUTCFullYear() + "-" + String(dt.getUTCMonth() + 1).padStart(2, "0") + "-" + String(dt.getUTCDate()).padStart(2, "0");
}
function currentWallet() {
  let w = null;
  try { w = JSON.parse(localStorage.getItem(WKEY)); } catch (e) {}
  if (!w || typeof w !== "object" || typeof w.std !== "number" || !w.anchor) {
    w = { std: 3, anchor: todayKey(), premDay: null, prem: 3 };
    localStorage.setItem(WKEY, JSON.stringify(w));
  }
  let dirty = false;
  const today = todayKey();
  const elapsed = dayNumber(today) - dayNumber(w.anchor);
  if (elapsed >= 14) {
    w.std = 3;
    w.anchor = addDaysKey(w.anchor, Math.floor(elapsed / 14) * 14);
    dirty = true;
  } else if (elapsed < 0) { w.anchor = today; dirty = true; }
  if (typeof w.prem !== "number") { w.prem = 3; dirty = true; }
  const premium = isPremium();
  if (premium && w.premDay !== today) { w.prem = 3; w.premDay = today; dirty = true; }
  if (dirty) localStorage.setItem(WKEY, JSON.stringify(w));
  return { w, premium, balance: premium ? w.prem : w.std, nextRefill: addDaysKey(w.anchor, 14) };
}
function hintInfo() { const c = currentWallet(); return { balance: c.balance, premium: c.premium, nextRefill: c.nextRefill }; }
function spendHint() {
  const c = currentWallet();
  if (c.balance <= 0) return false;
  if (c.premium) c.w.prem -= 1; else c.w.std -= 1;
  localStorage.setItem(WKEY, JSON.stringify(c.w));
  renderHintPill();
  return true;
}
function renderHintPill() { const el = $("#hintTotal"); if (el) el.textContent = hintInfo().balance; }
function hintBarHTML(btnId, label, unavailable) {
  const info = hintInfo();
  let note = unavailable || "";
  if (!note && info.balance <= 0) {
    note = info.premium
      ? "Out of hints — Premium hints reset to 3 tomorrow."
      : `Out of hints — free hints refill to 3 on ${fmtDate(info.nextRefill)}. Premium members get 3 hints every day.`;
  }
  const disabled = !!unavailable || info.balance <= 0;
  return `<div class="hint-bar"><span class="hint-bal">💡 ${info.balance} hint${info.balance === 1 ? "" : "s"} left${info.premium ? " · Premium daily" : ""}</span>
    <button type="button" class="btn ghost" id="${btnId}" ${disabled ? "disabled" : ""}>${label}</button>
    ${note ? `<span class="small">${esc(note)}</span>` : ""}</div>`;
}
/* Trade Tree blank hint: first letters + word/letter counts — a nudge, not the name. */
function blankHintText(answer) {
  const words = String(answer).trim().split(/\s+/);
  const initials = words.map(w => w[0].toUpperCase()).join(" · ");
  const letters = String(answer).replace(/[^A-Za-zÀ-ÿ]/g, "").length;
  return `Starts with ${initials} — ${words.length} word${words.length > 1 ? "s" : ""}, ${letters} letters.`;
}

/* ---------- shared autocomplete combobox ----------
   HoopGrids-style guessing menu: type to filter, tap/click a row or use
   ↑/↓ + Enter to pick. getItems(query) returns matches as
   [{primary, secondary, value}]; onPick(item) decides what a pick means
   (fill the input, submit a selection…). Used by Shot Chart's guess box
   and Stat Twin hard mode's player search. */
function attachCombobox(input, drop, getItems, onPick) {
  const wrap = input.parentElement;
  let items = [], active = -1, open = false, suppressFocus = false;
  function close() {
    open = false; active = -1;
    drop.classList.add("hidden"); drop.innerHTML = "";
    input.setAttribute("aria-expanded", "false");
  }
  function render() {
    const q = input.value.trim();
    if (!q) return close();
    items = getItems(q);
    open = true;
    drop.classList.remove("hidden");
    input.setAttribute("aria-expanded", "true");
    if (!items.length) {
      active = -1;
      drop.innerHTML = `<div class="combo-empty">No players match &ldquo;${esc(q)}&rdquo; — check the spelling, or try just a surname.</div>`;
      return;
    }
    drop.innerHTML = items.map((it, i) => `<button type="button" class="combo-item${i === active ? " active" : ""}" data-i="${i}" role="option" aria-selected="${i === active}">
      <span class="combo-name">${esc(it.primary)}</span>${it.secondary ? `<span class="combo-sub">${esc(it.secondary)}</span>` : ""}</button>`).join("");
    $$(".combo-item", drop).forEach(b => b.addEventListener("click", () => pick(Number(b.dataset.i))));
  }
  function pick(i) {
    const it = items[i];
    if (!it) return;
    close();
    suppressFocus = true; // the focus() below must not re-open the menu
    onPick(it);
    input.focus();
  }
  input.addEventListener("input", () => { active = -1; render(); });
  input.addEventListener("focus", () => {
    if (suppressFocus) { suppressFocus = false; return; }
    if (input.value.trim()) render();
  });
  input.addEventListener("keydown", e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!open) render();
      if (!open || !items.length) return;
      e.preventDefault();
      active = e.key === "ArrowDown" ? (active + 1) % items.length : (active - 1 + items.length) % items.length;
      render();
      const el = drop.querySelector(".combo-item.active");
      if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      if (open && active >= 0) { e.preventDefault(); pick(active); }
    } else if (e.key === "Escape") {
      close();
    }
  });
  const onDocClick = e => {
    if (!input.isConnected) { document.removeEventListener("click", onDocClick); return; }
    if (open && wrap && !wrap.contains(e.target)) close();
  };
  document.addEventListener("click", onDocClick);
  return { close };
}

/* ---------- modal / share ---------- */
function showModal(html) { const m = $("#modal"); m.innerHTML = `<div class="modal-card">${html}</div>`; m.classList.remove("hidden"); }
function hideModal() { $("#modal").classList.add("hidden"); }
document.addEventListener("click", e => { if (e.target.id === "modal") hideModal(); });
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch (e) {
    const ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta);
    ta.select(); let ok = false; try { ok = document.execCommand("copy"); } catch (_) {}
    ta.remove(); return ok;
  }
}
function shareBlock(gameTitle, key, lines) {
  const text = `🏀 CheckBall — ${gameTitle}\n${fmtDate(key)}\n${lines}\ncheckballgame.com`;
  return `<div class="share-box">${esc(text)}</div>
    <div class="row-flex"><button class="btn" id="copyShare">Copy result</button>
    <button class="btn ghost" onclick="hideModal()">Close</button></div>`;
}

/* ---------- router ---------- */
const view = $("#view");
function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, qs] = raw.split("?");
  const params = new URLSearchParams(qs || "");
  return { parts: path.split("/").filter(Boolean), params };
}
window.addEventListener("hashchange", route);
async function route() {
  hideModal();
  const { parts, params } = parseRoute();
  renderStreakPill();
  renderHintPill();
  try {
    if (parts.length === 0) return renderHome();
    if (parts[0] === "game") return renderGame(parts[1], params);
    if (parts[0] === "archive") return renderArchive(parts[1]);
    if (parts[0] === "about") return renderAbout();
    return renderHome();
  } catch (e) {
    view.innerHTML = `<div class="panel"><h2>Something's off</h2><p class="small">${esc(e.message)}</p><p><a class="btn" href="#/">Back home</a></p></div>`;
  }
}

const GAMES = [
  { id: "shotchart", icon: "🎯", name: "Shot Chart", desc: "A real full-season NBA shot chart, name stripped off. Six guesses, and every miss peels back another hint.", tag: "Daily · Hero game" },
  { id: "thatgame", icon: "📈", name: "Name That Game", desc: "One famous playoff game reduced to its scoring-margin curve. No teams, no date — just the shape of the night.", tag: "Daily" },
  { id: "twin", icon: "👥", name: "Stat Twin", desc: "Two stat lines, decades apart, nearly identical. Our own similarity model, computed from real season stats.", tag: "Daily" },
  { id: "runnerup", icon: "🥈", name: "Runner-Up", desc: "Everyone remembers who won the MVP. Ball knowers remember who finished second.", tag: "Daily" },
  { id: "tree", icon: "🌳", name: "Trade Tree", desc: "Trace what a trade eventually became, link by link. The Sunday deep-cut.", tag: "Sundays", sunday: true },
];

async function renderHome() {
  const key = todayKey();
  const cards = GAMES.map(g => {
    const st = gameState(g.id);
    const play = getPlay(g.id, key);
    const played = st.results[key] || (play && play.finished ? { won: !!play.won } : null);
    const tags = [`<span class="tag ${g.sunday ? "sunday" : "hot"}">${g.sunday ? "Sunday feature" : "Daily"}</span>`];
    if (played) tags.push(`<span class="tag done">${played.won ? "Solved today ✓" : "Played today"}</span>`);
    else if (play) tags.push(`<span class="tag">In progress</span>`);
    if (st.streak > 0) tags.push(`<span class="tag">🔥 ${st.streak}</span>`);
    return `<button class="game-card" onclick="location.hash='#/game/${g.id}'">
      <span class="gc-icon">${g.icon}</span><h3>${g.name}</h3><p>${g.desc}</p>
      <span class="gc-meta">${tags.join("")}</span></button>`;
  }).join("");
  view.innerHTML = `
    <p class="hero-date">${fmtDate(key)}</p>
    <h1 class="hero-title">Five games. Real numbers. No hiding.</h1>
    <p class="hero-sub">Every puzzle on CheckBall is built from genuine NBA data — real shot coordinates, real play-by-play, real award votes. The only thing missing is the answer. That's your job.</p>
    <div class="game-grid">${cards}</div>
    <p class="small mt">New puzzles drop daily at midnight, your time. Past puzzles live in the <a href="#/archive" style="text-decoration:underline">Archive</a>.</p>`;
}

async function renderGame(id, params) {
  const date = params.get("date") || todayKey();
  const archive = !!params.get("date");
  if (id === "shotchart") return gameShotChart(date, archive);
  if (id === "twin") return gameTwin(date, archive);
  if (id === "thatgame") return gameThatGame(date, archive);
  if (id === "runnerup") return gameRunnerUp(date, archive);
  if (id === "tree") return gameTree(date, archive);
  return renderHome();
}

function gameShell(g, date, archive, inner) {
  return `<a class="back-link" href="#/">← All games</a>
    <div class="panel">
      <div class="game-head"><h2>${g.icon} ${g.name}</h2>
      <p>${fmtDate(date)}${archive ? " · Archive puzzle" : ""}</p></div>
      ${inner}
    </div>
    <div class="ad-slot ad-footer" aria-hidden="true">(Ads will be here)</div>`;
}
function guessDots(used, total, won) {
  return `<div class="guess-bar">${Array.from({ length: total }, (_, i) =>
    `<span class="guess-dot ${won && i < used ? "won" : i < used ? "used" : ""}"></span>`).join("")}</div>`;
}

/* ================= SHOT CHART ================= */
function courtSVG(shots, reveal) {
  const pts = shots.filter(s => s[1] <= 430).map(s => {
    const x = s[0] + 250, y = 427.5 - s[1];
    if (s[2]) return `<circle cx="${x}" cy="${y}" r="3.1" fill="#3ecf6e" opacity="0.6"/>`;
    const d = 2.9;
    return `<path d="M${(x - d).toFixed(1)} ${(y - d).toFixed(1)} L${(x + d).toFixed(1)} ${(y + d).toFixed(1)} M${(x + d).toFixed(1)} ${(y - d).toFixed(1)} L${(x - d).toFixed(1)} ${(y + d).toFixed(1)}" stroke="#f4536a" stroke-width="1.6" stroke-linecap="round" fill="none" opacity="0.7"/>`;
  }).join("");
  return `<svg viewBox="0 0 500 470" width="100%" role="img" aria-label="Shot chart">
    <rect x="1" y="1" width="498" height="468" fill="none" stroke="#39445a" stroke-width="2"/>
    <rect x="170" y="280" width="160" height="190" fill="none" stroke="#39445a" stroke-width="2"/>
    <circle cx="250" cy="280" r="60" fill="none" stroke="#39445a" stroke-width="2"/>
    <path d="M30 470 V330 M470 470 V330" stroke="#39445a" stroke-width="2"/>
    <path d="M30 330 A237.5 237.5 0 0 1 470 330" fill="none" stroke="#39445a" stroke-width="2"/>
    <path d="M210 470 A40 40 0 0 1 290 470" fill="none" stroke="#39445a" stroke-width="2"/>
    <rect x="220" y="426" width="60" height="4" fill="#39445a"/>
    <circle cx="250" cy="422.5" r="8" fill="none" stroke="#ff6b35" stroke-width="2.5"/>
    <circle cx="250" cy="0" r="60" fill="none" stroke="#39445a" stroke-width="2"/>
    ${pts}</svg>
  <p class="kbd-note">Green circles went in, red X's missed. Full-court heaves beyond half-court aren't plotted.</p>`;
}

async function gameShotChart(date, archive) {
  const g = GAMES[0];
  const data = await loadData("shots");
  const pz = puzzleForDate(data.puzzles, date);
  const MAX = 6;
  /* Guessing menu is fed by the full Stat Twin player pool (every qualified
     player-season), not just the puzzle bank — same data file, cached. */
  const poolRows = ((await loadData("twin_players")).players || []).map(p => Array.isArray(p)
    ? { name: p[0], season: p[1], team: p[2], pos: p[3] } : p);
  function scItems(q) {
    const ql = q.toLowerCase();
    const wordStart = r => r.name.toLowerCase().split(/\s+/).some(w => w.startsWith(ql)) ? 0 : 1;
    return poolRows
      .filter(r => r.name.toLowerCase().includes(ql))
      .sort((a, b) => wordStart(a) - wordStart(b) || b.season.localeCompare(a.season))
      .slice(0, 12)
      .map(r => ({ primary: r.name, secondary: `${r.season} · ${r.team} · ${r.pos}`, value: r.name }));
  }
  let guesses = [], wrong = 0, bonus = 0, finished = false, won = false, hintsUsed = 0, legacySummary = null;
  const play = getPlay("shotchart", date);
  if (play) {
    guesses = play.guesses || []; wrong = play.wrong || 0; bonus = play.bonus || 0;
    finished = !!play.finished; won = !!play.won; hintsUsed = play.hintsUsed || 0;
  } else {
    const prior = legacyResult("shotchart", date);
    if (prior) { finished = true; won = prior.won; legacySummary = prior.summary; guesses = Array(won ? 3 : MAX).fill("·"); wrong = won ? 2 : MAX; }
  }
  function save() { setPlay("shotchart", date, { guesses, wrong, bonus, finished, won, hintsUsed }); }
  function unlocked() { return Math.min(4, wrong + bonus); }

  function hintsHTML() {
    const rows = [];
    const u = unlocked();
    const seasonRow = `<div class="hint-row ${u >= 1 || finished ? "" : "locked"}"><span class="hint-k">Season</span><span>${u >= 1 || finished ? esc(pz.season) + " · " + esc(pz.team) : "Locked — miss a guess to reveal"}</span></div>`;
    const st = pz.stats || {};
    const statLine = st.PTS ? `${st.PTS} PTS · ${st.TRB} REB · ${st.AST} AST · ${st["FG%"]} FG% · ${st["3P%"]} 3P% · ${st.MP} MPG` : "—";
    const statsRow = `<div class="hint-row ${u >= 2 || finished ? "" : "locked"}"><span class="hint-k">Stat line</span><span>${u >= 2 || finished ? esc(statLine) : "Locked"}</span></div>`;
    const accRow = `<div class="hint-row ${u >= 3 || finished ? "" : "locked"}"><span class="hint-k">That year</span><span>${u >= 3 || finished ? esc(pz.accolades.join(" · ")) : "Locked"}</span></div>`;
    let sil;
    if (!(u >= 4 || finished)) {
      sil = "Locked";
    } else if (finished && pz.portrait) {
      sil = `<img src="${esc(psrc(pz.portrait))}" alt="${esc(pz.player)}" style="height:170px">`;
    } else if (pz.silhouette) {
      sil = `<img src="${esc(ssrc(pz.silhouette))}" alt="Player silhouette" style="height:170px">`;
    } else {
      sil = `No era portrait on file — bonus hint: he did this for the ${esc(pz.team)}.`;
    }
    const silRow = `<div class="hint-row ${u >= 4 || finished ? "" : "locked"}"><span class="hint-k">Silhouette</span><span>${sil}</span></div>`;
    rows.push(seasonRow, statsRow, accRow, silRow);
    return rows.join("");
  }
  function resultHTML() {
    const line = won ? `Solved in ${guesses.length}/6` : `It was ${pz.player}`;
    return `<div class="result-hero"><p class="big">${won ? "🎯 " + line : "🚫 " + line}</p>
      <p class="sub">${esc(pz.player)} · ${esc(pz.season)} ${esc(pz.team)} — ${pz.shots.length.toLocaleString()} real shot attempts.
      ${pz.stats && pz.stats.PTS ? `Averaged ${pz.stats.PTS} points that season.` : ""}</p>
      ${hintsUsed ? `<p class="sub">💡 Hints used: ${hintsUsed}</p>` : ""}</div>
      <div class="row-flex center" style="justify-content:center">
        <button class="btn" id="scShare">Share result</button>
        <a class="btn ghost" href="#/">All games</a></div>`;
  }
  function shareText() {
    if (legacySummary) return legacySummary;
    return `${won ? "🎯 Solved in " + guesses.length + "/6" : "🚫 No good today"} — ${"🟧".repeat(Math.max(0, MAX - guesses.length))}${"⬛".repeat(guesses.length)}${hintsLine(hintsUsed)}`;
  }
  function render(msg, msgCls) {
    view.innerHTML = gameShell(g, date, archive, `
      <div class="court-wrap">${courtSVG(pz.shots, finished)}</div>
      ${guessDots(guesses.length, MAX, won)}
      <div class="hint-stack">${hintsHTML()}</div>
      ${finished ? resultHTML() : `
      <form class="guess-form" id="scForm">
        <div class="combo">
          <input class="guess-input" id="scGuess" placeholder="Whose season is this?" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="scDrop" aria-autocomplete="list">
          <div class="combo-drop hidden" id="scDrop" role="listbox"></div>
        </div>
        <button class="btn" type="submit">Guess (${guesses.length}/${MAX})</button>
      </form>
      ${hintBarHTML("scHint", "💡 Use hint — unlock the next layer", unlocked() >= 4 ? "Every hint layer is already unlocked." : "")}
      <p class="feedback ${msgCls || ""}">${esc(msg || "")}</p>`}
    `);
    const form = $("#scForm");
    if (form) form.addEventListener("submit", e => { e.preventDefault(); submitGuess(); });
    const hb = $("#scHint");
    if (hb) hb.addEventListener("click", () => {
      if (!spendHint()) return;
      bonus++; hintsUsed++; save();
      render("Hint spent — a new layer is unlocked below.", "good");
    });
    const sh = $("#scShare");
    if (sh) sh.addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Shot Chart", date, shareText())));
    const inp = $("#scGuess");
    if (inp) {
      attachCombobox(inp, $("#scDrop"), scItems, it => { inp.value = it.value; });
      inp.focus();
    }
  }
  function finish(didWin) {
    finished = true; won = didWin;
    if (!archive) recordResult("shotchart", date, didWin, `Shot Chart: ${didWin ? "solved in " + guesses.length + "/6" : "missed"} (${pz.player}, ${pz.season})`);
    save();
    render();
  }
  function submitGuess() {
    const v = ($("#scGuess").value || "").trim();
    if (!v) return;
    const norm = s => s.toLowerCase().replace(/[^a-z ]/g, "").trim();
    const lastName = pz.player.split(" ").slice(-1)[0];
    if (norm(v) === norm(pz.player) || norm(v) === norm(lastName)) { guesses.push(v); return finish(true); }
    guesses.push(v); wrong++;
    if (guesses.length >= MAX) return finish(false);
    save();
    render(`Not ${v}. Hint ${unlocked()} unlocked below.`, "bad");
  }
  render();
}

"use strict";
/* ================= STAT TWIN ================= */
function simFromVecs(a, b) {
  let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return Math.max(0, Math.min(99.9, 100 - (s / a.length) * 220));
}
function statMini(p) {
  const s = p.stats;
  return `${s.PTS} PTS · ${s.TRB} REB · ${s.AST} AST · ${s.STL} STL · ${s.BLK} BLK · ${s["FG%"]} FG%`;
}
function initials(name) { return name.split(" ").map(w => w[0]).slice(0, 2).join(""); }

async function gameTwin(date, archive) {
  const g = GAMES[2];
  const twins = await loadData("twins");
  const players = (await loadData("twin_players")).players.map(p => Array.isArray(p) ? {
    name: p[0], season: p[1], team: p[2], pos: p[3],
    vec: p[4].split(",").map(x => Number(x) / 100),
    stats: { PTS: p[5][0], TRB: p[5][1], AST: p[5][2], STL: p[5][3], BLK: p[5][4], "FG%": p[5][5] },
    portrait: p[6] || undefined } : p);
  const rotation = dayNumber(date) % 2 === 0 ? "era" : "current";
  const bank = twins[rotation] && twins[rotation].length ? twins[rotation] : twins.era;
  const pz = puzzleForDate(bank, date);
  const anchor = players[pz.anchor];
  const twin = players[pz.twin];
  let mode = "mc", done = false, outcomeText = "", hintsUsed = 0, won = false;
  let pickedCand = null, pickedIdx = null, elim = [], hardHints = 0;
  const play = getPlay("twin", date);
  if (play) {
    mode = play.mode || "mc"; done = !!play.finished; won = !!play.won;
    outcomeText = play.outcomeText || ""; hintsUsed = play.hintsUsed || 0;
    pickedCand = play.pickedCand != null ? play.pickedCand : null;
    pickedIdx = play.pickedIdx != null ? play.pickedIdx : null;
    elim = play.elim || []; hardHints = play.hardHints || 0;
  } else {
    const prior = legacyResult("twin", date);
    if (prior) { done = true; won = prior.won; outcomeText = prior.summary; }
  }
  function save() { setPlay("twin", date, { mode, finished: done, won, outcomeText, hintsUsed, pickedCand, pickedIdx, elim, hardHints }); }

  function anchorCard() {
    const av = anchor.portrait
      ? `<div class="avatar"><img src="${esc(psrc(anchor.portrait))}" alt=""></div>`
      : `<div class="avatar">${esc(initials(anchor.name))}</div>`;
    return `<div class="panel" style="background:var(--bg2)">
      <div class="anchor-flex">${av}<div>
        <div style="font-weight:800;font-size:1.25rem">${esc(anchor.name)}</div>
        <div class="small">${esc(anchor.season)} · ${esc(anchor.team)} · ${esc(anchor.pos)}</div>
        <div class="small">${esc(statMini(anchor))}</div>
      </div></div></div>`;
  }
  function render() {
    let body = anchorCard();
    body += `<div class="mode-tabs mt">
      <button class="mode-tab ${mode === "mc" ? "active" : ""}" id="tabMc">Multiple choice</button>
      <button class="mode-tab ${mode === "hard" ? "active" : ""}" id="tabHard">Hard mode — open list</button>
      <span class="tag ${rotation === "current" ? "hot" : ""}">${rotation === "current" ? "Current-season twins" : "Multi-era twins"}</span></div>`;
    if (done) {
      body += `<div class="result-hero"><p class="big">👥 The twin: ${esc(twin.name)}</p>
        <p class="sub">${esc(anchor.name)} (${esc(anchor.season)}) ↔ ${esc(twin.name)} (${esc(twin.season)}, ${esc(twin.team)}) — similarity <b>${pz.trueSim.toFixed(1)}%</b> by our model.<br>${outcomeText}</p>
        ${hintsUsed ? `<p class="sub">💡 Hints used: ${hintsUsed}</p>` : ""}</div>
        <div class="row-flex" style="justify-content:center"><button class="btn" id="twShare">Share result</button><a class="btn ghost" href="#/">All games</a></div>
        <p class="small mt">Method: each season is converted to percentile ranks (scoring, rebounding, playmaking, defence, efficiency, minutes) against its own league, then compared — so pace and three-point inflation across eras don't decide the match. Scores are ours, computed from Basketball-Reference season stats.</p>`;
    } else if (mode === "mc") {
      const cands = pz.candidates.map(ci => ({ p: players[ci.idx], sim: ci.sim, idx: ci.idx }));
      body += `<div class="options-grid">${cands.map((c, i) => elim.includes(c.idx)
        ? `<button class="option-btn eliminated" data-cand="${i}" disabled>
            <span class="opt-name">${esc(c.p.name)}</span>
            <span class="opt-sub">Eliminated by hint</span>
          </button>`
        : `<button class="option-btn" data-cand="${i}">
          <span class="opt-name">${esc(c.p.name)}</span>
          <span class="opt-sub">${esc(c.p.season)} · ${esc(c.p.team)} · ${esc(c.p.pos)}<br>${esc(statMini(c.p))}</span>
        </button>`).join("")}</div>
        ${hintBarHTML("twHint", "💡 Use hint — eliminate one candidate",
          cands.filter(c => c.idx !== pz.twin && !elim.includes(c.idx)).length <= 1 ? "Only one wrong candidate left — no more eliminations." : "")}
        <p class="small">One pick. Who is ${esc(anchor.name)}'s statistical twin?</p>`;
    } else {
      body += `${hardHints >= 1 ? `<div class="hint-row" style="margin-bottom:8px"><span class="hint-k">Hint</span><span>The twin played for <b>${esc(twin.team)}</b> (${esc(twin.season)}).</span></div>` : ""}
        ${hardHints >= 2 ? `<div class="hint-row" style="margin-bottom:8px"><span class="hint-k">Hint</span><span>The twin is a <b>${esc(twin.pos)}</b>.</span></div>` : ""}
        ${hintBarHTML("twHint", hardHints === 0 ? "💡 Use hint — reveal the twin's team" : "💡 Use hint — reveal the twin's position",
          hardHints >= 2 ? "Both hard-mode hints are revealed." : "")}
        <div class="combo">
          <input class="guess-input" id="twSearch" placeholder="Search any player-season in the dataset…" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="twDrop" aria-autocomplete="list">
          <div class="combo-drop hidden" id="twDrop" role="listbox"></div>
        </div>
        <p class="small mt">Pick any player-season. You're scored on how close your pick's similarity is to the true twin's.</p>`;
    }
    view.innerHTML = gameShell(g, date, archive, body);
    $("#tabMc").addEventListener("click", () => { mode = "mc"; save(); render(); });
    $("#tabHard").addEventListener("click", () => { mode = "hard"; save(); render(); });
    if (done) {
      $("#twShare").addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Stat Twin", date, outcomeText + hintsLine(hintsUsed))));
      return;
    }
    const hb = $("#twHint");
    if (hb) hb.addEventListener("click", () => {
      if (!spendHint()) return;
      hintsUsed++;
      if (mode === "mc") {
        const target = pz.candidates.find(c => c.idx !== pz.twin && !elim.includes(c.idx));
        if (target) elim.push(target.idx);
      } else {
        hardHints++;
      }
      save();
      render();
    });
    if (mode === "mc") {
      $$(".option-btn").forEach(btn => btn.addEventListener("click", () => {
        const c = pz.candidates[Number(btn.dataset.cand)];
        if (elim.includes(c.idx)) return;
        const picked = players[c.idx];
        const correct = c.idx === pz.twin;
        done = true; won = correct; pickedCand = c.idx;
        outcomeText = correct
          ? `Nailed it — ${esc(picked.name)} is the twin at ${c.sim.toFixed(1)}%.`
          : `You picked ${esc(picked.name)} (${c.sim.toFixed(1)}% match) — close, but not the twin.`;
        if (!archive) recordResult("twin", date, correct, `Stat Twin (${rotation}): ${correct ? "found" : "missed"} ${twin.name} ${twin.season} — ${pz.trueSim.toFixed(1)}%`);
        save();
        render();
      }));
    } else {
      const search = $("#twSearch");
      function pickHard(i) {
        const pick = players[i];
        const simPick = simFromVecs(anchor.vec, pick.vec);
        const pts = i === pz.twin ? 100 : Math.round((simPick / pz.trueSim) * 100);
        done = true; won = pts >= 90; pickedIdx = i;
        outcomeText = i === pz.twin
          ? `Perfect — you found the twin exactly. Score 100/100.`
          : `Your pick ${esc(pick.name)} (${esc(pick.season)}) scores ${simPick.toFixed(1)}% — worth ${pts}/100 against the true twin's ${pz.trueSim.toFixed(1)}%.`;
        if (!archive) recordResult("twin", date, pts >= 90, `Stat Twin hard (${rotation}): scored ${pts}/100 (twin: ${twin.name} ${twin.season})`);
        save();
        render();
      }
      attachCombobox(search, $("#twDrop"), q => {
        const ql = q.toLowerCase();
        return players.map((p, i) => ({ p, i }))
          .filter(x => x.p.name.toLowerCase().includes(ql))
          .slice(0, 40)
          .map(x => ({ primary: x.p.name, secondary: `${x.p.season} · ${x.p.team}`, value: x.i }));
      }, it => pickHard(it.value));
    }
  }
  render();
}

/* ================= NAME THAT GAME ================= */
function chartSVG(series, isWP) {
  const W = 720, H = 300, PAD = 8;
  const maxT = Math.max(...series.map(p => p[0]));
  const vals = series.map(p => p[1]);
  const maxV = isWP ? 100 : Math.max(15, ...vals.map(Math.abs));
  const minV = isWP ? 0 : -maxV;
  const X = t => PAD + (t / maxT) * (W - 2 * PAD);
  const Y = v => H - PAD - ((v - minV) / (maxV - minV)) * (H - 2 * PAD);
  const path = series.map((p, i) => `${i ? "L" : "M"}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(" ");
  const zero = isWP ? Y(50) : Y(0);
  const qLines = [0.25, 0.5, 0.75].map(f => {
    const x = X(maxT * f);
    return `<line x1="${x}" y1="${PAD}" x2="${x}" y2="${H - PAD}" stroke="#242d3f" stroke-width="1"/><text x="${x + 4}" y="${H - 12}" fill="#5d6879" font-size="11">Q${Math.round(f * 4)}</text>`;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Game flow chart">
    ${qLines}
    <line x1="${PAD}" y1="${zero}" x2="${W - PAD}" y2="${zero}" stroke="#39445a" stroke-width="1.5"/>
    <path d="${path}" fill="none" stroke="#ff6b35" stroke-width="2.4"/>
    <text x="${PAD + 2}" y="${PAD + 12}" fill="#9aa5b5" font-size="12">${isWP ? "Home win probability %" : "Home team lead (points)"}</text>
  </svg>`;
}

async function gameThatGame(date, archive) {
  const g = GAMES[1];
  const data = await loadData("games");
  const pz = puzzleForDate(data.games, date);
  const MAX = 5;
  let guesses = [], finished = false, won = false, showWP = false, facts = 0, hintsUsed = 0, legacySummary = null;
  const play = getPlay("thatgame", date);
  if (play) {
    guesses = play.guesses || []; finished = !!play.finished; won = !!play.won;
    facts = play.facts || 0; hintsUsed = play.hintsUsed || 0;
  } else {
    const prior = legacyResult("thatgame", date);
    if (prior) { finished = true; won = prior.won; legacySummary = prior.summary; guesses = won ? [pz.id] : Array(MAX).fill("·"); }
  }
  function save() { setPlay("thatgame", date, { guesses, finished, won, facts, hintsUsed }); }
  const winTeam = pz.finalHome > pz.finalAway ? pz.home : pz.away;
  const loseTeam = pz.finalHome > pz.finalAway ? pz.away : pz.home;
  const FACTS = [
    `The winner: <b>${esc(winTeam)}</b> took this game.`,
    `The other team on the floor: <b>${esc(loseTeam)}</b>.`,
  ];
  function cluesHTML() {
    const u = guesses.length;
    const rows = [
      ["Final margin", u >= 1 || finished ? `Decided by ${Math.abs(pz.finalHome - pz.finalAway)} points (${pz.finalAway}–${pz.finalHome}, away–home).` : null],
      ["Top scorer", u >= 2 || finished ? (pz.topScorer ? `${pz.topScorer.name} — ${pz.topScorer.points} points.` : "Not available for this one.") : null],
      ["The year", u >= 3 || finished ? `${pz.year}.` : null],
      ["The stage", u >= 4 || finished ? `${pz.round}${pz.gameNo ? ` — Game ${pz.gameNo}` : ""}.` : null],
    ];
    return rows.map(([k, v]) => `<div class="hint-row ${v ? "" : "locked"}"><span class="hint-k">${k}</span><span>${v ? esc(v) : "Locked — miss a guess to reveal"}</span></div>`).join("");
  }
  function shareText() {
    if (legacySummary) return legacySummary;
    return `${won ? "📈 Got it in " + guesses.length + "/5" : "📉 Missed it"} — ${pz.label}${hintsLine(hintsUsed)}`;
  }
  function render(msg, cls) {
    view.innerHTML = gameShell(g, date, archive, `
      <div class="court-wrap">${chartSVG(showWP ? pz.wp : pz.margin, showWP)}</div>
      <div class="row-flex mt">
        <button class="btn ghost" id="tgToggle">${showWP ? "Show margin curve" : "Show win probability"}</button>
        <span class="small">Two anonymous teams. One unforgettable night.</span></div>
      ${guessDots(guesses.length, MAX, won)}
      <div class="hint-stack">${cluesHTML()}</div>
      ${facts ? `<div class="hint-stack">${Array.from({ length: facts }, (_, i) => `<div class="hint-row"><span class="hint-k">Hint</span><span>${FACTS[i]}</span></div>`).join("")}</div>` : ""}
      ${finished ? `
      <div class="result-hero"><p class="big">${won ? "📈 Called it!" : "📉 It was…"}</p>
      <p class="sub"><b>${esc(pz.label)}</b><br>Final: ${esc(pz.away)} ${pz.finalAway} @ ${esc(pz.home)} ${pz.finalHome}. ${esc(pz.stakes)}</p>
      ${hintsUsed ? `<p class="sub">💡 Hints used: ${hintsUsed}</p>` : ""}</div>
      <div class="row-flex" style="justify-content:center"><button class="btn" id="tgShare">Share result</button><a class="btn ghost" href="#/">All games</a></div>`
      : `
      ${hintBarHTML("tgHint", "💡 Use hint — reveal a team", facts >= FACTS.length ? "Both team hints are already revealed." : "")}
      <input class="guess-input" id="tgSearch" placeholder="Search the candidate games…" autocomplete="off" style="width:100%">
      <div class="search-list mt" id="tgList"></div>
      <p class="feedback ${cls || ""}">${esc(msg || "")}</p>`}
    `);
    $("#tgToggle").addEventListener("click", () => { showWP = !showWP; render(); });
    if (finished) {
      $("#tgShare").addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Name That Game", date, shareText())));
      return;
    }
    const hb = $("#tgHint");
    if (hb) hb.addEventListener("click", () => {
      if (!spendHint()) return;
      facts++; hintsUsed++; save();
      render("Hint spent — a team is on the board above.", "good");
    });
    const list = $("#tgList"), search = $("#tgSearch");
    function draw(q) {
      const items = data.games.filter(x => !q || x.shortLabel.toLowerCase().includes(q.toLowerCase()));
      list.innerHTML = items.map(x => `<button class="search-item" data-id="${x.id}">${esc(x.shortLabel)} <span>${esc(x.round)}</span></button>`).join("");
      $$(".search-item", list).forEach(b => b.addEventListener("click", () => guess(b.dataset.id)));
    }
    function guess(id) {
      if (id === pz.id) { guesses.push(id); won = true; finished = true; }
      else { guesses.push(id); if (guesses.length >= MAX) { finished = true; } }
      if (finished && !archive) recordResult("thatgame", date, won, `Name That Game: ${won ? "got it in " + guesses.length + "/5" : "missed"} (${pz.label})`);
      save();
      render(finished ? "" : "Not that game. A new clue is on the board.", "bad");
    }
    search.addEventListener("input", () => draw(search.value));
    draw("");
  }
  render();
}

/* ================= RUNNER-UP ================= */
async function gameRunnerUp(date, archive) {
  const g = GAMES[3];
  const data = await loadData("runnerup");
  const pz = puzzleForDate(data.puzzles, date);
  let stage = 0, won2 = false, won3 = false; // stage 0: guess 2nd; 1: bonus 3rd; 2: done
  let pick2 = null, pick3 = null, elim2 = [], elim3 = [], hintsUsed = 0;
  const play = getPlay("runnerup", date);
  if (play) {
    stage = play.stage || 0; won2 = !!play.won2; won3 = !!play.won3;
    pick2 = play.pick2 != null ? play.pick2 : null; pick3 = play.pick3 != null ? play.pick3 : null;
    elim2 = play.elim2 || []; elim3 = play.elim3 || []; hintsUsed = play.hintsUsed || 0;
  } else {
    const prior = legacyResult("runnerup", date);
    if (prior) {
      stage = 2;
      won2 = /2nd ✓/.test(prior.summary);
      won3 = /, 3rd ✓/.test(prior.summary);
    }
  }
  function save() { setPlay("runnerup", date, { stage, won2, won3, pick2, pick3, elim2, elim3, hintsUsed, finished: stage === 2, won: won2 }); }
  const opts2 = seededShuffle([pz.second, pz.third, pz.field[3], pz.field[4]].filter(Boolean), date + "ru2");
  const opts3 = seededShuffle(pz.field.slice(2, 5), date + "ru3");
  function optBtn(o, elim, sub) {
    if (elim.includes(o.player)) return `<button class="option-btn eliminated" disabled><span class="opt-name">${esc(o.player)}</span><span class="opt-sub">Eliminated by hint</span></button>`;
    return `<button class="option-btn" data-p="${esc(o.player)}"><span class="opt-name">${esc(o.player)}</span>${sub ? `<span class="opt-sub">${sub}</span>` : ""}</button>`;
  }
  function render() {
    let body = `
      <div class="panel" style="background:var(--bg2)"><div class="anchor-flex">
        <div class="avatar">🥇</div><div>
          <div style="font-weight:800;font-size:1.25rem">${esc(pz.winner.player)} won the ${esc(pz.season)} ${esc(pz.award)}</div>
          <div class="small">Vote share ${pz.winner.share} · ${pz.winner.first != null ? pz.winner.first + " first-place votes" : ""}</div>
          <div class="small">…but who finished <b>second</b>?</div>
        </div></div></div>`;
    if (stage === 0) {
      body += `<div class="options-grid">${opts2.map(o => optBtn(o, elim2, "Vote share: hidden until you pick")).join("")}</div>
        ${hintBarHTML("ruHint", "💡 Use hint — eliminate one option",
          opts2.filter(o => o.player !== pz.second.player && !elim2.includes(o.player)).length <= 1 ? "Only one wrong option left — no more eliminations." : "")}`;
    } else {
      body += `<p class="feedback ${won2 ? "good" : "bad"} mt">${won2 ? `✓ Second was ${esc(pz.second.player)} (${pz.second.share} share).` : `✗ Second was ${esc(pz.second.player)} (${pz.second.share} share) — you picked wrong.`}</p>`;
      if (stage === 1) {
        body += `<p class="mt"><b>Bonus:</b> who finished third?</p>
          <div class="options-grid">${opts3.map(o => optBtn(o, elim3, "")).join("")}</div>
          ${hintBarHTML("ruHint", "💡 Use hint — eliminate one option",
            opts3.filter(o => o.player !== pz.third.player && !elim3.includes(o.player)).length <= 1 ? "Only one wrong option left — no more eliminations." : "")}`;
      } else {
        body += `<p class="feedback ${won3 ? "good" : "bad"}">${won3 ? `✓ Third was ${esc(pz.third.player)}. Full podium.` : `✗ Third was ${esc(pz.third.player)}.`}</p>
        <div class="result-hero"><p class="big">${won2 ? "🥈 Runner-Up found" : "🥈 Not this time"}</p>
        <p class="sub">${esc(pz.season)} ${esc(pz.award)}: 1. ${esc(pz.winner.player)} · 2. ${esc(pz.second.player)} · 3. ${esc(pz.third.player)}</p>
        ${hintsUsed ? `<p class="sub">💡 Hints used: ${hintsUsed}</p>` : ""}</div>
        <div class="row-flex" style="justify-content:center"><button class="btn" id="ruShare">Share result</button><a class="btn ghost" href="#/">All games</a></div>`;
      }
    }
    view.innerHTML = gameShell(g, date, archive, body);
    const hb = $("#ruHint");
    if (hb) hb.addEventListener("click", () => {
      if (!spendHint()) return;
      hintsUsed++;
      if (stage === 0) {
        const t = opts2.find(o => o.player !== pz.second.player && !elim2.includes(o.player));
        if (t) elim2.push(t.player);
      } else if (stage === 1) {
        const t = opts3.find(o => o.player !== pz.third.player && !elim3.includes(o.player));
        if (t) elim3.push(t.player);
      }
      save();
      render();
    });
    if (stage === 0) $$(".option-btn").forEach(b => b.addEventListener("click", () => {
      if (b.disabled) return;
      pick2 = b.dataset.p;
      won2 = pick2 === pz.second.player; stage = 1;
      save();
      render();
    }));
    else if (stage === 1) $$(".option-btn").forEach(b => b.addEventListener("click", () => {
      if (b.disabled) return;
      pick3 = b.dataset.p;
      won3 = pick3 === pz.third.player; stage = 2;
      if (!archive) recordResult("runnerup", date, won2, `Runner-Up ${pz.season} ${pz.award}: 2nd ${won2 ? "✓" : "✗"}${won3 ? ", 3rd ✓" : ""}`);
      save();
      render();
    }));
    else { const sh = $("#ruShare"); if (sh) sh.addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Runner-Up", date, `🥈 ${pz.season} ${pz.award} — 2nd: ${won2 ? "✓" : "✗"} · 3rd: ${won3 ? "✓" : "✗"}${hintsLine(hintsUsed)}`))); }
  }
  render();
}

/* ================= TRADE TREE ================= */
/* Replace an unsolved blank's full name / surname / first name with ??? so a
   tree's own narration can't give the answer away. Surname redaction skips a
   name directly preceded by another name (e.g. "Pau Gasol" stays intact when
   the blank is Marc Gasol). */
function redactNames(text, answers) {
  let out = String(text == null ? "" : text);
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const ans of answers) {
    const tokens = ans.replace(/\./g, "").split(/\s+/).filter(w => !/^(jr|sr|ii|iii|iv)$/i.test(w));
    if (!tokens.length) continue;
    const first = tokens[0], surname = tokens[tokens.length - 1];
    out = out.replace(new RegExp("\\b" + escRe(ans) + "\\b", "gi"), "???");
    if (surname.length > 2 && surname !== first)
      out = out.replace(new RegExp("(?<![A-Z][a-z]+ )\\b(?:" + escRe(surname) + "|" + escRe(surname.toLowerCase()) + ")\\b", "g"), "???");
    if (first.length > 2 && first !== surname)
      out = out.replace(new RegExp("\\b" + escRe(first) + "\\b", "gi"), "???");
  }
  return out;
}

async function gameTree(date, archive) {
  const g = GAMES[4];
  const data = await loadData("trees");
  const tree = data.trees[weekIndex(date) % data.trees.length];
  const isSunday = new Date(date + "T12:00:00").getDay() === 0;
  const totalBlanks = tree.nodes.filter(n => n.type === "blank").length;
  let checked = false, score = 0, blanks = totalBlanks;
  let sel = {}, hinted = {}, hintsUsed = 0, legacySummary = null;
  const play = getPlay("tree", date);
  if (play) {
    checked = !!play.checked; score = play.score || 0;
    sel = play.sel || {}; hinted = play.hinted || {}; hintsUsed = play.hintsUsed || 0;
  } else {
    const prior = legacyResult("tree", date);
    if (prior) {
      checked = true; legacySummary = prior.summary;
      const m = prior.summary.match(/(\d+)\/(\d+) links/);
      score = m ? Number(m[1]) : 0;
    }
  }
  function save() { setPlay("tree", date, { sel, checked, score, hinted, hintsUsed, finished: checked, won: checked && score === totalBlanks }); }
  function render() {
    blanks = totalBlanks;
    const hide = checked ? [] : tree.nodes.filter(n => n.type === "blank").map(n => n.answer);
    const tx = t => redactNames(t, hide);
    const info = hintInfo();
    let body = isSunday ? "" : `<p class="small mb">🌳 Trade Tree is the Sunday feature — you're playing this week's tree in free play.</p>`;
    body += `<h3 style="margin:4px 0">${esc(tx(tree.title))}</h3><p class="small">${esc(tx(tree.intro))}</p>`;
    if (!checked) {
      body += `<div class="hint-bar"><span class="hint-bal">💡 ${info.balance} hint${info.balance === 1 ? "" : "s"} left${info.premium ? " · Premium daily" : ""}</span>
        <span class="small">Spend 1 hint on any blank below to reveal its first letters and length.</span>
        ${info.balance <= 0 ? `<span class="small">${info.premium ? "Out of hints — Premium hints reset to 3 tomorrow." : `Out of hints — free hints refill to 3 on ${fmtDate(info.nextRefill)}. Premium members get 3 hints every day.`}</span>` : ""}</div>`;
    }
    body += `<div class="tree-chain">`;
    tree.nodes.forEach((n, i) => {
      if (i > 0) body += `<div class="tree-link"></div>`;
      if (n.type === "fixed") {
        const what = tx(!checked && n.teaserWhat ? n.teaserWhat : n.what);
        const note = tx(!checked && n.teaserNote ? n.teaserNote : n.note);
        body += `<div class="tree-node"><div class="tn-what">${esc(what)}</div><div class="tn-note">${esc(note)}</div></div>`;
      } else {
        const cur = sel[i] || "";
        let cls = "blank-node", reveal = "";
        if (checked) {
          const ok = cur === n.answer; cls = ok ? "right" : "missed";
          reveal = ok ? `<div class="tn-note">✓ Correct.</div>` : `<div class="tn-note">✗ It was <b>${esc(n.answer)}</b>.</div>`;
        }
        body += `<div class="tree-node ${cls}"><div class="tn-what">❓ Who's missing?</div><div class="tn-note">${esc(tx(n.note))}</div>
          <select class="blank-select" id="blank${i}" ${checked ? "disabled" : ""}>
            <option value="">Choose the player…</option>
            ${seededShuffle(n.options.map(o => o.trim()), tree.id + i).map(o => `<option ${o === cur ? "selected" : ""} value="${esc(o)}">${esc(o)}</option>`).join("")}
          </select>${reveal}
          ${checked ? "" : hinted[i]
            ? `<div class="tn-note">💡 ${esc(blankHintText(n.answer))}</div>`
            : `<button type="button" class="btn ghost small-btn tree-hint" data-i="${i}" ${info.balance <= 0 ? "disabled" : ""}>💡 Hint — first letters</button>`}</div>`;
      }
    });
    body += `</div>`;
    if (!checked) body += `<button class="btn" id="treeCheck">Check my tree</button>`;
    else body += `<div class="result-hero"><p class="big">🌳 ${score}/${blanks} links right</p>
      <p class="sub">${esc(data.note)}</p>
      ${hintsUsed ? `<p class="sub">💡 Hints used: ${hintsUsed}</p>` : ""}</div>
      <div class="row-flex" style="justify-content:center"><button class="btn" id="trShare">Share result</button><a class="btn ghost" href="#/">All games</a></div>`;
    view.innerHTML = gameShell(g, date, archive, body);
    $$(".blank-select").forEach(s => s.addEventListener("change", () => {
      sel[s.id.replace("blank", "")] = s.value;
      save();
    }));
    $$(".tree-hint").forEach(b => b.addEventListener("click", () => {
      if (!spendHint()) return;
      hinted[b.dataset.i] = true; hintsUsed++;
      save();
      render();
    }));
    const chk = $("#treeCheck");
    if (chk) chk.addEventListener("click", () => {
      tree.nodes.forEach((n, i) => {
        if (n.type === "blank") { const el = $(`#blank${i}`); if (el) sel[i] = el.value; }
      });
      score = 0;
      tree.nodes.forEach((n, i) => { if (n.type === "blank" && sel[i] === n.answer) score++; });
      checked = true;
      if (!archive && isSunday) recordResult("tree", date, score === blanks, `Trade Tree "${tree.title}": ${score}/${blanks} links`);
      save();
      render();
    });
    const sh = $("#trShare");
    if (sh) sh.addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Trade Tree", date,
      legacySummary || `🌳 "${tree.title}" — ${score}/${blanks} links right${hintsLine(hintsUsed)}`)));
  }
  render();
}

/* ================= ARCHIVE & ABOUT ================= */
async function renderArchive(gameId) {
  const key = todayKey();
  let body = `<a class="back-link" href="#/">← All games</a><h2 style="font-family:var(--font-display);margin:4px 0">Archive</h2>
    <p class="small">Today's puzzles are free for everyone. The back catalogue is a CheckBall Premium perk — during this local preview, add <b>?premium=1</b> to the URL to simulate Premium.</p>
    <div class="mode-tabs">${GAMES.map(g => `<button class="mode-tab ${gameId === g.id ? "active" : ""}" onclick="location.hash='#/archive/${g.id}'">${g.icon} ${g.name}</button>`).join("")}</div>`;
  if (gameId) {
    const g = GAMES.find(x => x.id === gameId);
    const st = gameState(gameId);
    const prem = isPremium();
    let rows = "";
    for (let back = 0; back < 14; back++) {
      const d = new Date(); d.setDate(d.getDate() - back);
      const k = dateKey(d);
      const fp = getPlay(gameId, k);
      const res = st.results[k] || (fp && fp.finished ? { won: !!fp.won } : null);
      const locked = back > 0 && !prem;
      rows += `<button class="archive-item" data-k="${k}" data-locked="${locked ? 1 : 0}">
        <span>${fmtDate(k)}${back === 0 ? " · Today" : ""}</span>
        <span>${res ? (res.won ? "✓ Solved" : "Played") : locked ? `<span class="lock">🔒 Premium</span>` : "Play"}</span></button>`;
    }
    body += rows;
    view.innerHTML = body;
    $$(".archive-item").forEach(b => b.addEventListener("click", () => {
      if (b.dataset.locked === "1") {
        showModal(`<h3 style="margin-top:0">🔒 CheckBall Premium</h3>
          <p class="small">The full archive — every past puzzle, every game — is a Premium perk, alongside an ad-free site. Subscriptions aren't switched on in this preview build.</p>
          <p class="small">For review only: reload with <b>?premium=1</b> in the address bar to simulate Premium and open any archive puzzle.</p>
          <button class="btn ghost" onclick="hideModal()">Close</button>`);
      } else if (b.dataset.k === key) location.hash = `#/game/${gameId}`;
      else location.hash = `#/game/${gameId}?date=${b.dataset.k}${prem ? "&premium=1" : ""}`;
    }));
  } else {
    body += `<p class="small">Pick a game above to browse its past puzzles.</p>`;
    view.innerHTML = body;
  }
}

function renderAbout() {
  view.innerHTML = `<a class="back-link" href="#/">← All games</a>
  <div class="panel"><h2 style="margin-top:0">About CheckBall</h2>
  <p class="small">Five daily NBA games built entirely from real data. How each one works:</p>
  <p class="small"><b>🎯 Shot Chart</b> — full-season shot charts plotted from the NBA's own shot coordinates (NBA Stats). Every dot is a real field-goal attempt.</p>
  <p class="small"><b>📈 Name That Game</b> — scoring-margin curves computed from real play-by-play (PlayByPlayV3). Win probability is modelled from that real score sequence with a standard margin-and-clock model.</p>
  <p class="small"><b>👥 Stat Twin</b> — our own similarity model. Each player-season is converted to percentile ranks within its own season (so era pace and three-point volume don't cheat), across scoring, rebounding, playmaking, defence, efficiency and minutes, then matched across all seasons in the dataset. Season stats: Basketball-Reference. Similarity sites exist; every pairing here is computed by us from the raw numbers.</p>
  <p class="small"><b>🥈 Runner-Up</b> — official award-voting tables (Basketball-Reference): vote shares and first-place votes are the real published figures.</p>
  <p class="small"><b>🌳 Trade Tree</b> — hand-curated headline assets of each deal, checked against the documented transaction record. Minor pieces are omitted for playability, and the game says so.</p>
  <p class="small"><b>Portraits</b> — official NBA media-day headshots, used only when verified to match the puzzle's season and team. If we can't verify the era, the puzzle ships without a face rather than with the wrong one.</p>
  <p class="small"><b>💡 Hints &amp; one attempt</b> — every puzzle is one attempt: finish it and it stays finished, leave mid-game and you resume where you left off. Hints are shared across all games — free players get 3 hints, refilled back to 3 every two weeks; Premium members get 3 fresh hints every day. Using a hint is noted on your result.</p>
  <div class="yt-box"><div><b>Watch NBAnalytics on YouTube</b><span>The NBA analytics channel behind CheckBall — new videos and Shorts every week.</span></div><a class="btn yt-btn" href="https://www.youtube.com/@NBAnalytics23" target="_blank" rel="noopener">▶ @NBAnalytics23</a></div>
  <p class="small">CheckBall is a fan project. Not affiliated with the NBA.</p></div>`;
}

route();
