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
    const played = st.results[key];
    const tags = [`<span class="tag ${g.sunday ? "sunday" : "hot"}">${g.sunday ? "Sunday feature" : "Daily"}</span>`];
    if (played) tags.push(`<span class="tag done">${played.won ? "Solved today ✓" : "Played today"}</span>`);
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
  const prior = gameState("shotchart").results[date];
  let guesses = [], finished = false, won = false;
  const MAX = 6;
  const nameList = [...new Set(data.puzzles.map(p => p.player))];

  function hintsHTML() {
    const rows = [];
    const unlocked = guesses.length; // wrong guesses so far
    const seasonRow = `<div class="hint-row ${unlocked >= 1 || finished ? "" : "locked"}"><span class="hint-k">Season</span><span>${unlocked >= 1 || finished ? esc(pz.season) + " · " + esc(pz.team) : "Locked — miss a guess to reveal"}</span></div>`;
    const st = pz.stats || {};
    const statLine = st.PTS ? `${st.PTS} PTS · ${st.TRB} REB · ${st.AST} AST · ${st["FG%"]} FG% · ${st["3P%"]} 3P% · ${st.MP} MPG` : "—";
    const statsRow = `<div class="hint-row ${unlocked >= 2 || finished ? "" : "locked"}"><span class="hint-k">Stat line</span><span>${unlocked >= 2 || finished ? esc(statLine) : "Locked"}</span></div>`;
    const accRow = `<div class="hint-row ${unlocked >= 3 || finished ? "" : "locked"}"><span class="hint-k">That year</span><span>${unlocked >= 3 || finished ? esc(pz.accolades.join(" · ")) : "Locked"}</span></div>`;
    let sil;
    if (!(unlocked >= 4 || finished)) {
      sil = "Locked";
    } else if (finished && pz.portrait) {
      sil = `<img src="${esc(psrc(pz.portrait))}" alt="${esc(pz.player)}" style="height:170px">`;
    } else if (pz.silhouette) {
      sil = `<img src="${esc(ssrc(pz.silhouette))}" alt="Player silhouette" style="height:170px">`;
    } else {
      sil = `No era portrait on file — bonus hint: he did this for the ${esc(pz.team)}.`;
    }
    const silRow = `<div class="hint-row ${unlocked >= 4 || finished ? "" : "locked"}"><span class="hint-k">Silhouette</span><span>${sil}</span></div>`;
    rows.push(seasonRow, statsRow, accRow, silRow);
    return rows.join("");
  }
  function render(msg, msgCls) {
    view.innerHTML = gameShell(g, date, archive, `
      <div class="court-wrap">${courtSVG(pz.shots, finished)}</div>
      ${guessDots(guesses.length, MAX, won)}
      <div class="hint-stack">${hintsHTML()}</div>
      ${finished ? resultHTML() : `
      <form class="guess-form" id="scForm">
        <input class="guess-input" id="scGuess" list="scNames" placeholder="Whose season is this?" autocomplete="off">
        <datalist id="scNames">${nameList.map(n => `<option value="${esc(n)}">`).join("")}</datalist>
        <button class="btn" type="submit">Guess (${guesses.length}/${MAX})</button>
      </form>
      <p class="feedback ${msgCls || ""}">${esc(msg || "")}</p>`}
    `);
    const form = $("#scForm");
    if (form) form.addEventListener("submit", e => { e.preventDefault(); submitGuess(); });
    const inp = $("#scGuess"); if (inp) inp.focus();
  }
  function resultHTML() {
    const line = won ? `Solved in ${guesses.length}/6` : `It was ${pz.player}`;
    return `<div class="result-hero"><p class="big">${won ? "🎯 " + line : "🚫 " + line}</p>
      <p class="sub">${esc(pz.player)} · ${esc(pz.season)} ${esc(pz.team)} — ${pz.shots.length.toLocaleString()} real shot attempts.
      ${pz.stats && pz.stats.PTS ? `Averaged ${pz.stats.PTS} points that season.` : ""}</p></div>
      <div class="row-flex center" style="justify-content:center">
        <button class="btn" id="scShare">Share result</button>
        <a class="btn ghost" href="#/">All games</a></div>`;
  }
  function finish(didWin) {
    finished = true; won = didWin;
    if (!archive) recordResult("shotchart", date, didWin, `Shot Chart: ${didWin ? "solved in " + guesses.length + "/6" : "missed"} (${pz.player}, ${pz.season})`);
    render();
    const sh = $("#scShare");
    if (sh) sh.addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Shot Chart", date,
      `${won ? "🎯 Solved in " + guesses.length + "/6" : "🚫 No good today"} — ${"🟧".repeat(Math.max(0, MAX - guesses.length))}${"⬛".repeat(guesses.length)}`)));
  }
  function submitGuess() {
    const v = ($("#scGuess").value || "").trim();
    if (!v) return;
    const norm = s => s.toLowerCase().replace(/[^a-z ]/g, "").trim();
    const lastName = pz.player.split(" ").slice(-1)[0];
    if (norm(v) === norm(pz.player) || norm(v) === norm(lastName)) { guesses.push(v); return finish(true); }
    guesses.push(v);
    if (guesses.length >= MAX) return finish(false);
    render(`Not ${v}. Hint ${guesses.length} unlocked below.`, "bad");
  }
  if (prior && !archive) {
    finished = true; won = prior.won; guesses = Array(won ? 3 : MAX).fill("·");
    render();
    const sh = $("#scShare"); if (sh) sh.addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Shot Chart", date, prior.summary)));
  } else render();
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
  let mode = "mc", done = false, outcomeText = "";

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
        <p class="sub">${esc(anchor.name)} (${esc(anchor.season)}) ↔ ${esc(twin.name)} (${esc(twin.season)}, ${esc(twin.team)}) — similarity <b>${pz.trueSim.toFixed(1)}%</b> by our model.<br>${outcomeText}</p></div>
        <div class="row-flex" style="justify-content:center"><button class="btn" id="twShare">Share result</button><a class="btn ghost" href="#/">All games</a></div>
        <p class="small mt">Method: each season is converted to percentile ranks (scoring, rebounding, playmaking, defence, efficiency, minutes) against its own league, then compared — so pace and three-point inflation across eras don't decide the match. Scores are ours, computed from Basketball-Reference season stats.</p>`;
    } else if (mode === "mc") {
      const cands = pz.candidates.map(ci => ({ p: players[ci.idx], sim: ci.sim }));
      body += `<div class="options-grid">${cands.map((c, i) => `
        <button class="option-btn" data-cand="${i}">
          <span class="opt-name">${esc(c.p.name)}</span>
          <span class="opt-sub">${esc(c.p.season)} · ${esc(c.p.team)} · ${esc(c.p.pos)}<br>${esc(statMini(c.p))}</span>
        </button>`).join("")}</div>
        <p class="small">One pick. Who is ${esc(anchor.name)}'s statistical twin?</p>`;
    } else {
      body += `<input class="guess-input" id="twSearch" placeholder="Search any player-season in the dataset…" autocomplete="off" style="width:100%">
        <div class="search-list mt" id="twList"></div>
        <p class="small mt">Pick any player-season. You're scored on how close your pick's similarity is to the true twin's.</p>`;
    }
    view.innerHTML = gameShell(g, date, archive, body);
    $("#tabMc").addEventListener("click", () => { mode = "mc"; render(); });
    $("#tabHard").addEventListener("click", () => { mode = "hard"; render(); });
    if (done) {
      $("#twShare").addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Stat Twin", date, outcomeText)));
      return;
    }
    if (mode === "mc") {
      $$(".option-btn").forEach(btn => btn.addEventListener("click", () => {
        const c = pz.candidates[Number(btn.dataset.cand)];
        const picked = players[c.idx];
        const correct = c.idx === pz.twin;
        done = true;
        outcomeText = correct
          ? `Nailed it — ${esc(picked.name)} is the twin at ${c.sim.toFixed(1)}%.`
          : `You picked ${esc(picked.name)} (${c.sim.toFixed(1)}% match) — close, but not the twin.`;
        if (!archive) recordResult("twin", date, correct, `Stat Twin (${rotation}): ${correct ? "found" : "missed"} ${twin.name} ${twin.season} — ${pz.trueSim.toFixed(1)}%`);
        render();
      }));
    } else {
      const list = $("#twList"), search = $("#twSearch");
      function drawList(q) {
        const items = players.map((p, i) => ({ p, i })).filter(x =>
          !q || x.p.name.toLowerCase().includes(q.toLowerCase())).slice(0, 40);
        list.innerHTML = items.map(x => `<button class="search-item" data-i="${x.i}">${esc(x.p.name)} <span>${esc(x.p.season)} · ${esc(x.p.team)}</span></button>`).join("")
          || `<p class="small" style="padding:12px">No matches in the dataset.</p>`;
        $$(".search-item", list).forEach(b => b.addEventListener("click", () => pickHard(Number(b.dataset.i))));
      }
      function pickHard(i) {
        const pick = players[i];
        const simPick = simFromVecs(anchor.vec, pick.vec);
        const pts = i === pz.twin ? 100 : Math.round((simPick / pz.trueSim) * 100);
        done = true;
        outcomeText = i === pz.twin
          ? `Perfect — you found the twin exactly. Score 100/100.`
          : `Your pick ${esc(pick.name)} (${esc(pick.season)}) scores ${simPick.toFixed(1)}% — worth ${pts}/100 against the true twin's ${pz.trueSim.toFixed(1)}%.`;
        if (!archive) recordResult("twin", date, pts >= 90, `Stat Twin hard (${rotation}): scored ${pts}/100 (twin: ${twin.name} ${twin.season})`);
        render();
      }
      search.addEventListener("input", () => drawList(search.value));
      drawList("");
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
  let guesses = [], finished = false, won = false, showWP = false;
  const MAX = 5;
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
  function render(msg, cls) {
    view.innerHTML = gameShell(g, date, archive, `
      <div class="court-wrap">${chartSVG(showWP ? pz.wp : pz.margin, showWP)}</div>
      <div class="row-flex mt">
        <button class="btn ghost" id="tgToggle">${showWP ? "Show margin curve" : "Show win probability"}</button>
        <span class="small">Two anonymous teams. One unforgettable night.</span></div>
      ${guessDots(guesses.length, MAX, won)}
      <div class="hint-stack">${cluesHTML()}</div>
      ${finished ? `
      <div class="result-hero"><p class="big">${won ? "📈 Called it!" : "📉 It was…"}</p>
      <p class="sub"><b>${esc(pz.label)}</b><br>Final: ${esc(pz.away)} ${pz.finalAway} @ ${esc(pz.home)} ${pz.finalHome}. ${esc(pz.stakes)}</p></div>
      <div class="row-flex" style="justify-content:center"><button class="btn" id="tgShare">Share result</button><a class="btn ghost" href="#/">All games</a></div>`
      : `
      <input class="guess-input" id="tgSearch" placeholder="Search the candidate games…" autocomplete="off" style="width:100%">
      <div class="search-list mt" id="tgList"></div>
      <p class="feedback ${cls || ""}">${esc(msg || "")}</p>`}
    `);
    $("#tgToggle").addEventListener("click", () => { showWP = !showWP; render(); });
    if (finished) {
      $("#tgShare").addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Name That Game", date,
        `${won ? "📈 Got it in " + guesses.length + "/5" : "📉 Missed it"} — ${pz.label}`)));
      return;
    }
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
  const opts2 = seededShuffle([pz.second, pz.third, pz.field[3], pz.field[4]].filter(Boolean), date + "ru2");
  const opts3 = seededShuffle(pz.field.slice(2, 5), date + "ru3");
  function render() {
    let body = `
      <div class="panel" style="background:var(--bg2)"><div class="anchor-flex">
        <div class="avatar">🥇</div><div>
          <div style="font-weight:800;font-size:1.25rem">${esc(pz.winner.player)} won the ${esc(pz.season)} ${esc(pz.award)}</div>
          <div class="small">Vote share ${pz.winner.share} · ${pz.winner.first != null ? pz.winner.first + " first-place votes" : ""}</div>
          <div class="small">…but who finished <b>second</b>?</div>
        </div></div></div>`;
    if (stage === 0) {
      body += `<div class="options-grid">${opts2.map((o, i) => `<button class="option-btn" data-i="${i}"><span class="opt-name">${esc(o.player)}</span><span class="opt-sub">Vote share: hidden until you pick</span></button>`).join("")}</div>`;
    } else {
      body += `<p class="feedback ${won2 ? "good" : "bad"} mt">${won2 ? `✓ Second was ${esc(pz.second.player)} (${pz.second.share} share).` : `✗ Second was ${esc(pz.second.player)} (${pz.second.share} share) — you picked wrong.`}</p>`;
      if (stage === 1) {
        body += `<p class="mt"><b>Bonus:</b> who finished third?</p>
          <div class="options-grid">${opts3.map((o, i) => `<button class="option-btn" data-i="${i}"><span class="opt-name">${esc(o.player)}</span></button>`).join("")}</div>`;
      } else {
        body += `<p class="feedback ${won3 ? "good" : "bad"}">${won3 ? `✓ Third was ${esc(pz.third.player)}. Full podium.` : `✗ Third was ${esc(pz.third.player)}.`}</p>
        <div class="result-hero"><p class="big">${won2 ? "🥈 Runner-Up found" : "🥈 Not this time"}</p>
        <p class="sub">${esc(pz.season)} ${esc(pz.award)}: 1. ${esc(pz.winner.player)} · 2. ${esc(pz.second.player)} · 3. ${esc(pz.third.player)}</p></div>
        <div class="row-flex" style="justify-content:center"><button class="btn" id="ruShare">Share result</button><a class="btn ghost" href="#/">All games</a></div>`;
      }
    }
    view.innerHTML = gameShell(g, date, archive, body);
    if (stage === 0) $$(".option-btn").forEach(b => b.addEventListener("click", () => {
      won2 = opts2[Number(b.dataset.i)].player === pz.second.player; stage = 1; render();
    }));
    else if (stage === 1) $$(".option-btn").forEach(b => b.addEventListener("click", () => {
      won3 = opts3[Number(b.dataset.i)].player === pz.third.player; stage = 2;
      if (!archive) recordResult("runnerup", date, won2, `Runner-Up ${pz.season} ${pz.award}: 2nd ${won2 ? "✓" : "✗"}${won3 ? ", 3rd ✓" : ""}`);
      render();
    }));
    else { const sh = $("#ruShare"); if (sh) sh.addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Runner-Up", date, `🥈 ${pz.season} ${pz.award} — 2nd: ${won2 ? "✓" : "✗"} · 3rd: ${won3 ? "✓" : "✗"}`))); }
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
  let checked = false, score = 0, blanks = 0;
  function render() {
    blanks = tree.nodes.filter(n => n.type === "blank").length;
    const hide = checked ? [] : tree.nodes.filter(n => n.type === "blank").map(n => n.answer);
    const tx = t => redactNames(t, hide);
    let body = isSunday ? "" : `<p class="small mb">🌳 Trade Tree is the Sunday feature — you're playing this week's tree in free play.</p>`;
    body += `<h3 style="margin:4px 0">${esc(tx(tree.title))}</h3><p class="small">${esc(tx(tree.intro))}</p><div class="tree-chain">`;
    tree.nodes.forEach((n, i) => {
      if (i > 0) body += `<div class="tree-link"></div>`;
      if (n.type === "fixed") {
        const what = tx(!checked && n.teaserWhat ? n.teaserWhat : n.what);
        const note = tx(!checked && n.teaserNote ? n.teaserNote : n.note);
        body += `<div class="tree-node"><div class="tn-what">${esc(what)}</div><div class="tn-note">${esc(note)}</div></div>`;
      } else {
        const sel = $(`#blank${i}`) ? $(`#blank${i}`).value : "";
        let cls = "blank-node", reveal = "";
        if (checked) {
          const ok = sel === n.answer; cls = ok ? "right" : "missed";
          reveal = ok ? `<div class="tn-note">✓ Correct.</div>` : `<div class="tn-note">✗ It was <b>${esc(n.answer)}</b>.</div>`;
        }
        body += `<div class="tree-node ${cls}"><div class="tn-what">❓ Who's missing?</div><div class="tn-note">${esc(tx(n.note))}</div>
          <select class="blank-select" id="blank${i}" ${checked ? "disabled" : ""}>
            <option value="">Choose the player…</option>
            ${seededShuffle(n.options.map(o => o.trim()), tree.id + i).map(o => `<option ${o === sel ? "selected" : ""} value="${esc(o)}">${esc(o)}</option>`).join("")}
          </select>${reveal}</div>`;
      }
    });
    body += `</div>`;
    if (!checked) body += `<button class="btn" id="treeCheck">Check my tree</button>`;
    else body += `<div class="result-hero"><p class="big">🌳 ${score}/${blanks} links right</p>
      <p class="sub">${esc(data.note)}</p></div>
      <div class="row-flex" style="justify-content:center"><button class="btn" id="trShare">Share result</button><a class="btn ghost" href="#/">All games</a></div>`;
    view.innerHTML = gameShell(g, date, archive, body);
    const chk = $("#treeCheck");
    if (chk) chk.addEventListener("click", () => {
      score = 0;
      tree.nodes.forEach((n, i) => { if (n.type === "blank" && $(`#blank${i}`).value === n.answer) score++; });
      checked = true;
      if (!archive && isSunday) recordResult("tree", date, score === blanks, `Trade Tree "${tree.title}": ${score}/${blanks} links`);
      render();
    });
    const sh = $("#trShare");
    if (sh) sh.addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Trade Tree", date, `🌳 "${tree.title}" — ${score}/${blanks} links right`)));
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
      const res = st.results[k];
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
  <p class="small">CheckBall is a fan project. Not affiliated with the NBA.</p></div>`;
}

route();
