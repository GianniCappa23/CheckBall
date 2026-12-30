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
/* Trade Tree weeks run Tuesday-to-Tuesday (the feature moved from Sunday
   to Tuesday, 30 Dec 2026). dayNumber 5 (1970-01-06) was a Tuesday, so a
   date's Tuesday is dayNumber - ((dayNumber - 5) mod 7). */
function isTuesdayKey(key) { return new Date(key + "T12:00:00").getDay() === 2; }
function tuesdayWeekIndex(key) {
  const dn = dayNumber(key);
  const sinceTue = (((dn - 5) % 7) + 7) % 7;
  return Math.floor((dn - sinceTue - 5) / 7);
}
function nextTuesdayKey(key) {
  const d = new Date(key + "T12:00:00");
  const delta = (((2 - d.getDay()) % 7) + 7) % 7 || 7;
  d.setDate(d.getDate() + delta);
  return dateKey(d);
}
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
  try {
    const raw = localStorage.getItem(SKEY);
    if (raw) return JSON.parse(raw) || { games: {} };
    /* Storage redundancy (Phase 1): localStorage was cleared but a
       cookie mirror survives — restore the play state from it. */
    const cm = cookieMirror();
    if (cm && cm.state) { localStorage.setItem(SKEY, cm.state); return JSON.parse(cm.state) || { games: {} }; }
    return { games: {} };
  } catch (e) { return { games: {} }; }
}
function saveState(s) { localStorage.setItem(SKEY, JSON.stringify(s)); mirrorWrite(); }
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
      /* Streak Freeze hook (Phase 1 store perk): streaks break lazily,
         right here, when the next win finds a gap since lastWinDate.
         If the gap is whole missed periods (days; weeks for the
         Tuesday tree), the streak was >= 2, and the player holds
         enough freezes (one per missed period), consume them and
         pretend the last win was "yesterday" — the streak survives.
         With no freezes held this is exactly the old behaviour. */
      const period = id === "tree" ? 7 : 1;
      const prevKey = period === 1 ? dateKey(y) : addDaysKey(key, -period);
      let lastWin = g.lastWinDate;
      if (lastWin && lastWin !== key) {
        const missed = Math.round((dayNumber(key) - dayNumber(lastWin)) / period) - 1;
        if (missed > 0 && g.streak >= 2 && consumeFreezes(missed)) lastWin = prevKey;
      }
      g.streak = (lastWin === prevKey || lastWin === key) ? (lastWin === key ? g.streak : g.streak + 1) : 1;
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

/* ================= BALL POINTS (Phase 1) =================
   Points, perks, cosmetics and achievements all live in ONE versioned
   store (checkball_bp_v1), separate from the play state, and are
   mirrored to a cookie + IndexedDB so a casual localStorage clear
   restores them (design doc loophole 1c). BP is awarded ONCE per
   game+date, the first time that play reaches a finished state; the
   award record is kept in bp.awards so result screens and shares can
   show it forever without ever re-awarding. */
const BPKEY = "checkball_bp_v1";
function defaultBP() {
  return { v: 1, balance: 0, totalEarned: 0, awards: {}, bonus: {}, opens: {},
    achievements: {}, achSeen: {},
    perks: { freezes: 0, reviveCredits: 0, archivePassDate: null },
    cosmetics: { owned: [], equipped: { theme: null, share: null, flame: null, court: null } } };
}
function loadBP() {
  let bp = null;
  try { bp = JSON.parse(localStorage.getItem(BPKEY)); } catch (e) {}
  if (!bp || typeof bp !== "object") {
    const cm = cookieMirror();
    if (cm && cm.bp) {
      try { bp = JSON.parse(cm.bp); localStorage.setItem(BPKEY, cm.bp); } catch (e) { bp = null; }
    }
  }
  if (!bp || typeof bp !== "object") bp = defaultBP();
  const d = defaultBP();
  for (const k of Object.keys(d)) if (bp[k] == null) bp[k] = d[k];
  bp.perks = Object.assign({}, d.perks, bp.perks || {});
  bp.cosmetics = Object.assign({}, d.cosmetics, bp.cosmetics || {});
  bp.cosmetics.equipped = Object.assign({}, d.cosmetics.equipped, (bp.cosmetics || {}).equipped || {});
  return bp;
}
function saveBP(bp) { localStorage.setItem(BPKEY, JSON.stringify(bp)); mirrorWrite(); }
function renderBPPill() { const el = $("#bpTotal"); if (el) el.textContent = loadBP().balance; }

/* ---------- storage mirrors (cookie + IndexedDB) ---------- */
function cookieMirror() {
  try {
    const m = document.cookie.match(/(?:^|; )checkball_mirror=([^;]*)/);
    return m ? JSON.parse(decodeURIComponent(m[1])) : null;
  } catch (e) { return null; }
}
function mirrorWrite() {
  try {
    /* The cookie copy of the BP store is COMPACT: balance, perks,
       cosmetics, achievements and daily-bonus flags — the parts that
       represent value. The award ledger and open-times are display /
       anti-farm data and would blow the ~4KB cookie cap as they grow;
       IndexedDB mirrors the FULL store for those. */
    let cookieBP = localStorage.getItem(BPKEY);
    try {
      const full = JSON.parse(cookieBP);
      if (full) { const c = Object.assign({}, full); delete c.awards; delete c.opens; delete c.achSeen; cookieBP = JSON.stringify(c); }
    } catch (e) {}
    const payload = { v: 1, bp: cookieBP, wallet: localStorage.getItem(WKEY) };
    const st = localStorage.getItem(SKEY);
    if (st && st.length < 2400) payload.state = st; // the full play state only fits in a cookie while it's young
    const s = encodeURIComponent(JSON.stringify(payload));
    if (s.length < 3800) document.cookie = "checkball_mirror=" + s + "; max-age=31536000; path=/; SameSite=Lax";
    idbMirrorWrite({ bp: localStorage.getItem(BPKEY), wallet: payload.wallet, state: st });
  } catch (e) {}
}
function idbMirrorWrite(snapshot) {
  try {
    if (!("indexedDB" in window)) return;
    const req = indexedDB.open("checkball_mirror", 1);
    req.onupgradeneeded = () => { try { req.result.createObjectStore("kv"); } catch (e) {} };
    req.onsuccess = () => {
      try {
        const tx = req.result.transaction("kv", "readwrite");
        tx.objectStore("kv").put(snapshot, "mirror");
      } catch (e) {}
    };
  } catch (e) {}
}
/* Async one-shot restore: if localStorage has no play state at all but
   IndexedDB holds a mirror (cookie too small / expired), restore and
   re-render. Runs once at startup; harmless when IDB is unavailable
   (e.g. the jsdom test env, which exercises the cookie path instead). */
function idbMirrorRestore() {
  try {
    if (!("indexedDB" in window) || localStorage.getItem(SKEY)) return;
    const req = indexedDB.open("checkball_mirror", 1);
    req.onupgradeneeded = () => { try { req.result.createObjectStore("kv"); } catch (e) {} };
    req.onsuccess = () => {
      try {
        const get = req.result.transaction("kv", "readonly").objectStore("kv").get("mirror");
        get.onsuccess = () => {
          const snap = get.result;
          if (snap && !localStorage.getItem(SKEY)) {
            try {
              if (snap.state) localStorage.setItem(SKEY, snap.state);
              if (snap.bp) localStorage.setItem(BPKEY, snap.bp);
              if (snap.wallet) localStorage.setItem(WKEY, snap.wallet);
              route();
            } catch (e) {}
          }
        };
      } catch (e) {}
    };
  } catch (e) {}
}

/* ---------- streaks & multipliers ---------- */
function streakMultOf(streak) { return 1 + Math.min(Math.max(streak || 0, 0), 10) * 0.1; }
/* The streak that's actually alive right now: the stored streak is
   only "current" if the last win was today or one period ago. One
   missed period is still shown as alive when a held freeze would
   cover it (the freeze is consumed at the next result — see
   recordResult); anything older is broken. */
function effectiveStreak(id) {
  const st = gameState(id);
  if (!st.lastWinDate || !st.streak) return 0;
  const period = id === "tree" ? 7 : 1;
  const gap = Math.floor((dayNumber(todayKey()) - dayNumber(st.lastWinDate)) / period);
  if (gap <= 1) return st.streak;
  const missed = gap - 1;
  if (st.streak >= 2 && loadBP().perks.freezes >= missed) return st.streak;
  return 0;
}

/* ---------- the earn engine ---------- */
function markOpened(id, date) {
  const bp = loadBP();
  const k = id + ":" + date;
  if (!bp.opens[k]) { bp.opens[k] = Date.now(); saveBP(bp); }
}
/* Award BP for a finished play. opts: { base, gateMin, floorSecs,
   revived, streakId }. Pipeline: speed gate (an implausibly fast
   finish drops the base to the game's minimum tier) → revive halving
   (floor) → × streak multiplier (that game's post-completion streak)
   → × 1.5 premium boost (Phase 1 premium is the ?premium=1 simulation
   and counts as cash premium; the record carries cashPremium so
   Phase 2 can split redeemed premium out). Rounded to whole BP,
   minimum 1 whenever the base is positive. */
function awardBP(gameId, date, opts) {
  const bp = loadBP();
  const akey = gameId + ":" + date;
  if (bp.awards[akey]) return bp.awards[akey];
  let base = Math.max(0, Math.floor(opts.base || 0));
  let gated = false;
  const opened = bp.opens[akey];
  if (opened && opts.floorSecs && base > (opts.gateMin || 0) && (Date.now() - opened) < opts.floorSecs * 1000) {
    base = opts.gateMin || 0; gated = true;
  }
  let revived = false;
  if (!gated && opts.revived && base > 0) { base = Math.floor(base / 2); revived = true; }
  const sm = streakMultOf(effectiveStreak(opts.streakId || gameId));
  const prem = isPremium();
  const pm = prem ? 1.5 : 1;
  const amt = base > 0 ? Math.max(1, Math.round(base * sm * pm)) : 0;
  const rec = { bp: amt, base, streakMult: Math.round(sm * 100) / 100, premMult: pm, revived, speedGated: gated, cashPremium: prem, at: Date.now() };
  bp.awards[akey] = rec;
  bp.balance += amt; bp.totalEarned += amt;
  saveBP(bp);
  checkDailyBonus(date);
  checkAchievements();
  renderBPPill();
  return rec;
}
function bpAwardFor(gameId, date) { return loadBP().awards[gameId + ":" + date] || null; }
function bpLineHTML(gameId, date) {
  const rec = bpAwardFor(gameId, date);
  if (!rec || (rec.bp <= 0 && !rec.speedGated)) return "";
  let line = `+${rec.bp} BP <span class="bp-detail">(base ${rec.base} × streak ${rec.streakMult.toFixed(1)}${rec.premMult > 1 ? " × premium 1.5" : ""})</span>`;
  if (rec.revived) line += `<br><span class="bp-detail">Revive used — points halved.</span>`;
  if (rec.speedGated) line += `<br><span class="bp-detail">Solved very fast — minimum points awarded.</span>`;
  return `<p class="sub bp-line">🪙 ${line}</p>`;
}
function bpShareLine(gameId, date) {
  const rec = bpAwardFor(gameId, date);
  return rec && rec.bp > 0 ? `\nBP earned: ${rec.bp}` : "";
}
/* All-daily-games bonus: +50 BP, once per date, the first time every
   daily game is finished for that date (Trade Tree joins the set on
   Tuesdays only; Shot Chart counts its Easy mode). Flat 50 — no
   multipliers, no revive halving. */
function dailyFinished(id, date) {
  const p = getPlay(id, date);
  if (p && p.finished) return true;
  return !!gameState(id).results[date];
}
function checkDailyBonus(date) {
  const bp = loadBP();
  if (bp.bonus[date]) return;
  const ids = ["shotchart", "thatgame", "twin", "runnerup"];
  if (isTuesdayKey(date)) ids.push("tree");
  if (!ids.every(id => dailyFinished(id, date))) return;
  bp.bonus[date] = 1;
  bp.balance += 50; bp.totalEarned += 50;
  saveBP(bp);
  renderBPPill();
}

/* ---------- achievements (free track) ---------- */
function countSolves() {
  const s = loadState();
  const seen = new Set();
  if (s.plays) for (const [k, p] of Object.entries(s.plays)) if (p && p.finished && p.won) seen.add(k);
  for (const [id, g] of Object.entries(s.games || {})) for (const [d, r] of Object.entries(g.results || {})) if (r && r.won) seen.add(id + ":" + d);
  return seen.size;
}
const ACHIEVEMENTS = [
  { id: "first-solve", name: "First Solve", bp: 10, desc: "Win any game, any day.",
    prog: () => `${Math.min(countSolves(), 1)} / 1 solves`, done: () => countSolves() >= 1 },
  { id: "perfect-hard", name: "First Perfect Hard", bp: 50, desc: "Score 100/100 in Shot Chart Hard.",
    prog: () => { const s = loadState(); const hit = s.plays && Object.entries(s.plays).some(([k, p]) => k.startsWith("shotchart-hard:") && p && p.finished && p.score >= 100); return hit ? "100 / 100" : "Best still to come"; },
    done: () => { const s = loadState(); return !!(s.plays && Object.entries(s.plays).some(([k, p]) => k.startsWith("shotchart-hard:") && p && p.finished && p.score >= 100)); } },
  { id: "streak-7", name: "7-Day Streak", bp: 40, desc: "Reach a 7 streak in any one game (7 weeks for Trade Tree).",
    prog: () => { const s = loadState(); const m = Math.max(0, ...Object.values(s.games || {}).map(g => g.streak || 0)); return `${Math.min(m, 7)} / 7`; },
    done: () => { const s = loadState(); return Object.values(s.games || {}).some(g => (g.streak || 0) >= 7); } },
  { id: "all-daily", name: "First Full House", bp: 25, desc: "Finish every daily game on one day (earns the +50 BP daily bonus too).",
    prog: () => Object.keys(loadBP().bonus).length ? "Done" : "0 / 1 full days", done: () => Object.keys(loadBP().bonus).length >= 1 },
  { id: "solves-25", name: "25 Total Solves", bp: 40, desc: "Win 25 puzzles across all games.",
    prog: () => `${Math.min(countSolves(), 25)} / 25 solves`, done: () => countSolves() >= 25 },
  { id: "first-tree", name: "First Trade Tree", bp: 20, desc: "Complete a Trade Tree on a Tuesday.",
    prog: () => { const s = loadState(); const hit = s.plays && Object.entries(s.plays).some(([k, p]) => k.startsWith("tree:") && p && p.finished); return hit ? "Completed" : "Not yet"; },
    done: () => { const s = loadState(); return !!(s.plays && Object.entries(s.plays).some(([k, p]) => k.startsWith("tree:") && p && p.finished)); } },
];
function checkAchievements() {
  const bp = loadBP();
  let changed = false;
  for (const a of ACHIEVEMENTS) {
    if (!bp.achievements[a.id] && a.done()) {
      bp.achievements[a.id] = { at: Date.now(), bp: a.bp };
      bp.balance += a.bp; bp.totalEarned += a.bp;
      changed = true;
    }
  }
  if (changed) { saveBP(bp); renderBPPill(); }
  return changed;
}
/* Toast lines for achievements unlocked but not yet shown; rendering
   them marks them seen, so each unlock is announced exactly once. */
function toastHTML() {
  const bp = loadBP();
  const fresh = ACHIEVEMENTS.filter(a => bp.achievements[a.id] && !bp.achSeen[a.id]);
  if (!fresh.length) return "";
  fresh.forEach(a => { bp.achSeen[a.id] = 1; });
  saveBP(bp);
  return `<div class="toast-stack">${fresh.map(a => `<div class="toast">🏆 Achievement unlocked: <b>${esc(a.name)}</b> — +${a.bp} BP</div>`).join("")}</div>`;
}

/* ---------- perk helpers (consumed by the existing systems) ---------- */
function consumeFreezes(n) {
  const bp = loadBP();
  if (bp.perks.freezes < n) return false;
  bp.perks.freezes -= n;
  saveBP(bp);
  return true;
}
function reviveCreditCount() { return loadBP().perks.reviveCredits; }
function useReviveCredit() {
  const bp = loadBP();
  if (bp.perks.reviveCredits <= 0) return false;
  bp.perks.reviveCredits -= 1;
  saveBP(bp);
  return true;
}
function hasArchivePass() { return loadBP().perks.archivePassDate === todayKey(); }

/* ---------- cosmetics ---------- */
const COSMETICS = [
  { id: "theme-neon", cat: "theme", key: "neon", name: "Neon Nights", kind: "App theme", price: 200, desc: "A neon-soaked night palette for the whole site." },
  { id: "theme-hardwood", cat: "theme", key: "hardwood", name: "Hardwood", kind: "App theme", price: 200, desc: "Warm parquet tones — the light theme." },
  { id: "share-gold", cat: "share", key: "gold", name: "Gold Card", kind: "Share-card theme", price: 300, desc: "Your share cards go gold." },
  { id: "flame-blue", cat: "flame", key: "blue", name: "Blue Flame", kind: "Flame style", price: 150, desc: "Streak flames burn blue (a CSS tint on the 🔥)." },
  { id: "flame-gold", cat: "flame", key: "gold", name: "Gold Flame", kind: "Flame style", price: 250, desc: "Streak flames burn gold (a CSS tint on the 🔥)." },
  { id: "court-frost", cat: "court", key: "frost", name: "Frost Court", kind: "Shot-chart court tint · Seasonal", price: 200, seasonal: true, desc: "An icy tint over the Shot Chart court. Summer Drop — on sale until 31 January." },
];
function seasonalAvailable(item) {
  if (!item.seasonal) return true;
  const m = new Date().getMonth(); // Dec (11) / Jan (0) window for the Summer Drop
  return m === 11 || m === 0;
}
function applyCosmetics() {
  const eq = loadBP().cosmetics.equipped;
  const de = document.documentElement;
  de.classList.toggle("theme-neon", eq.theme === "neon");
  de.classList.toggle("theme-hardwood", eq.theme === "hardwood");
  if (document.body) {
    document.body.classList.toggle("flame-blue", eq.flame === "blue");
    document.body.classList.toggle("flame-gold", eq.flame === "gold");
    document.body.classList.toggle("frost-court-on", eq.court === "frost");
  }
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
function revivedLine(n) { return n > 0 ? `\nRevived ×${n}` : ""; }

/* ---------- revive system (site-wide, owner spec 30 Dec 2026) ----------
   Losing a game shows a revive prompt INSTEAD of the reveal: while the
   prompt is pending, the answer/result/share are never rendered. The
   player either revives (simulated ad, ~3s, over an "(Ads will be here)"
   placeholder — or, for Premium, ONE free instant revive per game mode
   per day) or gives up, and only then is the finished/revealed state
   stored. Pending prompts live in the play state, so a reload re-shows
   the prompt, still with no reveal.
   Premium free-revive usage is tracked per game+date in its own
   localStorage key so reloading can't farm it. */
const RKEY = "checkball_premium_revives_v1";
function premiumReviveAvailable(gameId, date) {
  if (!isPremium()) return false;
  try { const m = JSON.parse(localStorage.getItem(RKEY)) || {}; return !m[gameId + ":" + date]; }
  catch (e) { return true; }
}
function usePremiumRevive(gameId, date) {
  let m = {};
  try { m = JSON.parse(localStorage.getItem(RKEY)) || {}; } catch (e) {}
  m[gameId + ":" + date] = 1;
  localStorage.setItem(RKEY, JSON.stringify(m));
}
/* p = element-id prefix (unique per game). effectText says what a revive
   grants in that game. adPhase: null | "playing" | "claim". */
function revivePromptHTML(p, gameId, date, adPhase, effectText) {
  const prem = premiumReviveAvailable(gameId, date);
  const credits = reviveCreditCount();
  return `<div class="revive-box" id="${p}RevivePrompt">
    <p style="font-size:1.15rem;margin:0 0 4px"><b>💔 That's a loss… unless you revive.</b></p>
    <p class="small">${effectText}</p>
    <div class="ad-slot ad-banner" aria-hidden="true">(Ads will be here)</div>
    <div class="row-flex mt">
      ${credits > 0 ? `<button type="button" class="btn" id="${p}ReviveCredit">🎟 Use revive credit (${credits} held) — instant, no ad</button>` : ""}
      ${prem ? `<button type="button" class="btn" id="${p}ReviveFree">⚡ Premium free revive — no ad</button>` : ""}
      ${adPhase === "playing" ? `<button type="button" class="btn" disabled>Ad playing…</button>`
        : adPhase === "claim" ? `<button type="button" class="btn" id="${p}ReviveClaim">Claim revive</button>`
        : `<button type="button" class="btn ${prem ? "ghost" : ""}" id="${p}ReviveWatch">▶ Watch an ad to revive</button>`}
      <button type="button" class="btn ghost" id="${p}ReviveGiveUp">Give up — show the answer</button>
    </div></div>`;
}
function wireRevivePrompt(p, gameId, date, getPhase, setPhase, rerender, onRevive, onGiveUp) {
  const credit = document.getElementById(p + "ReviveCredit");
  if (credit) credit.addEventListener("click", () => { if (useReviveCredit()) onRevive("credit"); });
  const free = document.getElementById(p + "ReviveFree");
  if (free) free.addEventListener("click", () => { usePremiumRevive(gameId, date); onRevive("premium"); });
  const watch = document.getElementById(p + "ReviveWatch");
  if (watch) watch.addEventListener("click", () => {
    setPhase("playing"); rerender();
    setTimeout(() => {
      if (getPhase() === "playing" && document.getElementById(p + "RevivePrompt")) { setPhase("claim"); rerender(); }
    }, 3000);
  });
  const claim = document.getElementById(p + "ReviveClaim");
  if (claim) claim.addEventListener("click", () => { setPhase(null); onRevive("ad"); });
  const give = document.getElementById(p + "ReviveGiveUp");
  if (give) give.addEventListener("click", onGiveUp);
}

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
    /* Cookie-mirror restore (Phase 1 storage redundancy). */
    const cm = cookieMirror();
    if (cm && cm.wallet) { try { w = JSON.parse(cm.wallet); } catch (e) { w = null; } }
  }
  if (!w || typeof w !== "object" || typeof w.std !== "number" || !w.anchor) {
    w = { std: 3, anchor: todayKey(), premDay: null, prem: 3, purchased: 0 };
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
  /* Purchased hints (Store perk) sit in their own counter, added on top
     of whichever balance is active. Refills only ever reset std/prem,
     so purchased hints are never removed by a refill and the total can
     exceed the refill cap. */
  if (typeof w.purchased !== "number") { w.purchased = 0; dirty = true; }
  const premium = isPremium();
  if (premium && w.premDay !== today) { w.prem = 3; w.premDay = today; dirty = true; }
  if (dirty) { localStorage.setItem(WKEY, JSON.stringify(w)); mirrorWrite(); }
  return { w, premium, purchased: w.purchased, balance: (premium ? w.prem : w.std) + w.purchased, nextRefill: addDaysKey(w.anchor, 14) };
}
function hintInfo() { const c = currentWallet(); return { balance: c.balance, premium: c.premium, nextRefill: c.nextRefill }; }
function spendHint() {
  const c = currentWallet();
  if (c.balance <= 0) return false;
  /* Spend the refillable balance first, purchased hints last — that
     way a refill can never strand or erase a bought hint. */
  if (c.premium) { if (c.w.prem > 0) c.w.prem -= 1; else c.w.purchased -= 1; }
  else { if (c.w.std > 0) c.w.std -= 1; else c.w.purchased -= 1; }
  localStorage.setItem(WKEY, JSON.stringify(c.w));
  mirrorWrite();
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

/* ---------- shared pop-up picker (HoopGrids-style) ----------
   ONE component for every search/pick-from-a-list guess in the app:
   Shot Chart Easy (player names), Shot Chart Hard (name box), Stat
   Twin hard mode (player-seasons), Name That Game (candidate games)
   and Trade Tree blanks. The list lives INSIDE the site modal — never
   as a page dropdown. Items: [{value, primary, secondary, disabled}];
   disabled items stay visible, dimmed, with Select disabled (used for
   Name That Game's ruled-out candidates). Opening a picker never
   spends a guess or touches saved state, and it refuses to open over
   a pending revive prompt. Closes via X, backdrop tap or Escape. */
function openPicker(opts) {
  if (document.querySelector('[id$="RevivePrompt"]')) return;
  showModal(`<div class="picker">
    <div class="picker-head"><h3 style="margin:0">${esc(opts.title)}</h3>
      <button type="button" class="picker-x" id="pickerClose" aria-label="Close">✕</button></div>
    ${opts.search === false ? "" : `<input class="guess-input picker-search" id="pickerSearch" placeholder="${esc(opts.placeholder || "Search…")}" autocomplete="off">`}
    <div class="picker-list" id="pickerList"></div></div>`);
  const listEl = $("#pickerList"), searchEl = $("#pickerSearch");
  function draw() {
    const q = searchEl ? searchEl.value.trim().toLowerCase() : "";
    const matched = opts.items.filter(it => !q || it.primary.toLowerCase().includes(q) || String(it.secondary || "").toLowerCase().includes(q));
    const items = matched.slice(0, 200);
    const truncNote = matched.length > items.length ? `<div class="combo-empty">Showing the first ${items.length} of ${matched.length} matches — keep typing to narrow it down.</div>` : "";
    listEl.innerHTML = items.length ? truncNote + items.map(it => `<div class="picker-row ${it.disabled ? "ruled-out" : ""}">
      <span class="picker-main"><span class="picker-name">${esc(it.primary)}</span>${it.secondary ? `<span class="picker-sub">${esc(it.secondary)}</span>` : ""}</span>
      <button type="button" class="btn picker-select" data-v="${esc(String(it.value))}" ${it.disabled ? "disabled" : ""}>Select</button></div>`).join("")
      : `<div class="combo-empty">${q ? `No matches for &ldquo;${esc(q)}&rdquo; — check the spelling, or try just a surname.` : "Type to search."}</div>`;
    $$(".picker-select", listEl).forEach(btn => btn.addEventListener("click", () => {
      const it = opts.items.find(x => String(x.value) === btn.dataset.v);
      hideModal();
      if (it) opts.onPick(it);
    }));
  }
  draw();
  if (searchEl) { searchEl.addEventListener("input", draw); searchEl.focus(); }
  $("#pickerClose").addEventListener("click", hideModal);
}
document.addEventListener("keydown", e => {
  if (e.key === "Escape") { const m = $("#modal"); if (m && !m.classList.contains("hidden")) hideModal(); }
});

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
/* Circular face for multiple-choice options and breakdown headers: the
   real portrait (via psrc) when the data has one for that player-season,
   a neat initials circle otherwise — never another player's photo. */
function faceHTML(name, portrait) {
  if (portrait) return `<span class="opt-face"><img src="${esc(psrc(portrait))}" alt=""></span>`;
  return `<span class="opt-face fallback">${esc(initials(name))}</span>`;
}
function shareBlock(gameTitle, key, lines) {
  const text = `🏀 CheckBall — ${gameTitle}\n${fmtDate(key)}\n${lines}\ncheckballgame.com`;
  const gold = loadBP().cosmetics.equipped.share === "gold";
  return `<div class="share-box${gold ? " gold" : ""}">${esc(text)}</div>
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
  renderBPPill();
  applyCosmetics();
  try {
    if (parts.length === 0) return renderHome();
    if (parts[0] === "game") return renderGame(parts[1], params);
    if (parts[0] === "archive") return renderArchive(parts[1]);
    if (parts[0] === "store") return renderStore();
    if (parts[0] === "premium") return renderPremium();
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
  { id: "tree", icon: "🌳", name: "Trade Tree", desc: "Trace what a trade eventually became, link by link. The Tuesday deep-cut.", tag: "Tuesdays", weekly: true },
];

/* Heat Check: one row per game — live streak, the points multiplier
   that streak currently earns, and whether today's (or Tuesday's)
   puzzle is done. Trade Tree's "today" is its Tuesday: before Tuesday
   it points at the upcoming unlock, after Tuesday it reports on the
   most recent one. */
function heatCheckHTML(key) {
  const rows = GAMES.map(g => {
    const streak = effectiveStreak(g.id);
    const mult = streakMultOf(streak).toFixed(1);
    let status;
    if (g.weekly) {
      const dow = new Date().getDay(); // Tuesday = 2
      const sinceTue = (dow + 5) % 7;
      const lastTue = addDaysKey(key, -sinceTue);
      if (dailyFinished("tree", lastTue)) status = sinceTue === 0 ? "Played ✓" : "Played ✓ (Tue)";
      else if (sinceTue === 0) status = "Not yet";
      else status = "Next: " + fmtDate(nextTuesdayKey(key));
    } else {
      const play = getPlay(g.id, key);
      const res = gameState(g.id).results[key];
      if ((play && play.finished) || res) status = "Played ✓";
      else if (play) status = "In progress";
      else status = "Not yet";
    }
    return `<a class="heat-row" href="#/game/${g.id}">
      <span class="heat-name">${g.icon} ${g.name}</span>
      <span class="heat-streak"><span class="flame-ico" aria-hidden="true">🔥</span> ${streak}</span>
      <span class="heat-mult">${mult}× points</span>
      <span class="heat-status">${status}</span></a>`;
  }).join("");
  return `<div class="panel heat-panel"><h3 class="heat-title"><span class="flame-ico" aria-hidden="true">🔥</span> Heat Check</h3>
    <p class="small" style="margin:0 0 8px">Your streak in each game multiplies the Ball Points it pays — +0.1× per day, up to 2.0×. Spend BP in the <a href="#/store" style="text-decoration:underline">Store</a>.</p>
    ${rows}</div>`;
}

async function renderHome() {
  const key = todayKey();
  checkAchievements();
  const cards = GAMES.map(g => {
    const st = gameState(g.id);
    const play = getPlay(g.id, key);
    const played = st.results[key] || (play && play.finished ? { won: !!play.won } : null);
    const tags = [`<span class="tag ${g.weekly ? "weekly" : "hot"}">${g.weekly ? "Tuesday feature" : "Daily"}</span>`];
    if (played) tags.push(`<span class="tag done">${played.won ? "Solved today ✓" : "Played today"}</span>`);
    else if (play) tags.push(`<span class="tag">In progress</span>`);
    if (st.streak > 0) tags.push(`<span class="tag"><span class="flame-ico" aria-hidden="true">🔥</span> ${st.streak}</span>`);
    return `<button class="game-card" onclick="location.hash='#/game/${g.id}'">
      <span class="gc-icon">${g.icon}</span><h3>${g.name}</h3><p>${g.desc}</p>
      <span class="gc-meta">${tags.join("")}</span></button>`;
  }).join("");
  view.innerHTML = `
    <p class="hero-date">${fmtDate(key)}</p>
    <h1 class="hero-title">Five games. Real numbers. No hiding.</h1>
    <p class="hero-sub">Every puzzle on CheckBall is built from genuine NBA data — real shot coordinates, real play-by-play, real award votes. The only thing missing is the answer. That's your job.</p>
    ${toastHTML()}
    ${heatCheckHTML(key)}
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
    ${toastHTML()}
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

/* Shot Chart mode: "easy" (player-only guessing, hint ladder, no points) or
   "hard" (separate daily puzzle, 6 boxes, 10 lives, /100 — see
   renderShotChartHard). UI preference only; each mode keeps its own
   play-store key, so switching modes never disturbs the other mode's state. */
let scMode = "easy";
function scModeTabsHTML() {
  return `<div class="mode-tabs">
    <button type="button" class="mode-tab ${scMode === "easy" ? "active" : ""}" id="scTabEasy">Easy</button>
    <button type="button" class="mode-tab ${scMode === "hard" ? "active" : ""}" id="scTabHard">Hard</button>
  </div>`;
}
function wireScModeTabs(date, archive) {
  const e = $("#scTabEasy"), h = $("#scTabHard");
  if (e) e.addEventListener("click", () => { if (scMode !== "easy") { scMode = "easy"; gameShotChart(date, archive); } });
  if (h) h.addEventListener("click", () => { if (scMode !== "hard") { scMode = "hard"; gameShotChart(date, archive); } });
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
  /* Easy mode is PLAYER ONLY: the menu lists each player once (deduped by
     name) with no season/team/position labels — naming the player is the
     whole question. */
  const uniqueNames = [...new Set(poolRows.map(r => r.name))];
  /* Position for the Easy ladder's Team & Position layer: baked into
     every shots.json puzzle as `pos` (pool-sourced + hand-audited fills,
     62/62 — see BUILD_LOG). Safety net only: fall back to an exact
     player+season match in the twin pool (diacritic-folded key — pool
     names carry accents where shots.json is ASCII), then team only. */
  const normName = s => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z ]/g, "").trim();
  const posByPlayerSeason = {};
  poolRows.forEach(r => { posByPlayerSeason[normName(r.name) + "|" + r.season] = r.pos; });
  const pzPos = pz.pos || posByPlayerSeason[normName(pz.player) + "|" + pz.season] || null;
  const nameItems = uniqueNames.slice().sort((a, b) => a.localeCompare(b)).map(n => ({ primary: n, secondary: null, value: n }));
  if (scMode === "hard") return renderShotChartHard(date, archive, data, pz, uniqueNames);
  let guesses = [], wrong = 0, bonus = 0, finished = false, won = false, hintsUsed = 0, legacySummary = null;
  let revivesUsed = 0, revivePending = false, adPhase = null;
  const play = getPlay("shotchart", date);
  if (play) {
    guesses = play.guesses || []; wrong = play.wrong || 0; bonus = play.bonus || 0;
    finished = !!play.finished; won = !!play.won; hintsUsed = play.hintsUsed || 0;
    revivesUsed = play.revivesUsed || 0; revivePending = !!play.revivePending;
  } else {
    const prior = legacyResult("shotchart", date);
    if (prior) { finished = true; won = prior.won; legacySummary = prior.summary; guesses = Array(won ? 3 : MAX).fill("·"); wrong = won ? 2 : MAX; }
  }
  if (!finished) markOpened("shotchart", date);
  function save() { setPlay("shotchart", date, { guesses, wrong, bonus, finished, won, hintsUsed, revivesUsed, revivePending }); }
  function unlocked() { return Math.min(4, wrong + bonus); }
  /* Revive (site-wide system): each revive grants 2 extra guesses, max 2. */
  function maxGuesses() { return MAX + revivesUsed * 2; }

  function hintsHTML() {
    const rows = [];
    const u = unlocked();
    /* Easy ladder (owner, 30 Dec 2026): the SEASON is free base info —
       revealed from the start and NOT a hint level (a first-guess solve
       is still hint level 0). The stored unlock count (wrong + bonus)
       keeps its number; what each level reveals shifted by the free
       layer: 1 = Team & Position, 2 = Stat Line, 3 = Accolades,
       4 = Silhouette. So a pre-change save at level 1 (which used to
       mean "season revealed") now shows season + team/position, and
       levels 2–4 reveal exactly what they revealed before. */
    const seasonRow = `<div class="hint-row"><span class="hint-k">Season</span><span>${esc(pz.season)}</span></div>`;
    const teamPosRow = `<div class="hint-row ${u >= 1 || finished ? "" : "locked"}"><span class="hint-k">Team &amp; Position</span><span>${u >= 1 || finished ? esc(pz.team) + (pzPos ? " · " + esc(pzPos) : "") : "Locked — miss a guess to reveal"}</span></div>`;
    const st = pz.stats || {};
    const statLine = st.PTS ? `${st.PTS} PTS · ${st.TRB} REB · ${st.AST} AST · ${st["FG%"]} FG% · ${st["3P%"]} 3P% · ${st.MP} MPG` : "—";
    const statsRow = `<div class="hint-row ${u >= 2 || finished ? "" : "locked"}"><span class="hint-k">Stat line</span><span>${u >= 2 || finished ? esc(statLine) : "Locked"}</span></div>`;
    const accRow = `<div class="hint-row ${u >= 3 || finished ? "" : "locked"}"><span class="hint-k">Accolades</span><span>${u >= 3 || finished ? esc(pz.accolades.join(" · ")) : "Locked"}</span></div>`;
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
    rows.push(seasonRow, teamPosRow, statsRow, accRow, silRow);
    return rows.join("");
  }
  function resultHTML() {
    /* Easy has NO points: the score is the attempt you got it on and the
       hint level you reached. */
    const line = won ? `Got it in ${guesses.length}/${maxGuesses()} — hint level ${unlocked()}` : `It was ${pz.player}`;
    return `<div class="result-hero"><p class="big">${won ? "🎯 " + line : "🚫 " + line}</p>
      ${won ? "" : `<p class="sub">Out of guesses — hint level ${unlocked()} reached.</p>`}
      <p class="sub">${esc(pz.player)} · ${esc(pz.season)} ${esc(pz.team)} — ${pz.shots.length.toLocaleString()} real shot attempts.
      ${pz.stats && pz.stats.PTS ? `Averaged ${pz.stats.PTS} points that season.` : ""}</p>
      ${hintsUsed ? `<p class="sub">💡 Hints used: ${hintsUsed}</p>` : ""}
      ${revivesUsed ? `<p class="sub">🔁 Revived ×${revivesUsed}</p>` : ""}
      ${bpLineHTML("shotchart", date)}</div>
      <div class="row-flex center" style="justify-content:center">
        <button class="btn" id="scShare">Share result</button>
        <a class="btn ghost" href="#/">All games</a></div>`;
  }
  function shareText() {
    if (legacySummary) return legacySummary;
    return `${won ? `🎯 Got it in ${guesses.length}/${maxGuesses()} — hint level ${unlocked()}` : `🚫 No good today — hint level ${unlocked()} reached`} — ${"🟧".repeat(Math.max(0, maxGuesses() - guesses.length))}${"⬛".repeat(guesses.length)}${hintsLine(hintsUsed)}${revivedLine(revivesUsed)}${bpShareLine("shotchart", date)}`;
  }
  /* Winning popup (Easy only): fires on the solve action only — never
     when reopening an already-finished puzzle. Big colour portrait for
     the puzzle (initials avatar if it has none — never a wrong image),
     name, season, team, the season stat line, and the result line. */
  function showWinPopup() {
    const st = pz.stats || {};
    const statLine = st.PTS ? `${st.PTS} PTS · ${st.TRB} REB · ${st.AST} AST · ${st.STL} STL · ${st.BLK} BLK · ${st["FG%"]} FG% · ${st["3P%"]} 3P% · ${st.MP} MPG` : "—";
    const big = pz.portrait
      ? `<img class="win-photo" src="${esc(psrc(pz.portrait))}" alt="${esc(pz.player)}">`
      : `<span class="avatar win-avatar">${esc(initials(pz.player))}</span>`;
    showModal(`<div class="win-pop">
      ${big}
      <h3 class="win-name">${esc(pz.player)}</h3>
      <p class="win-meta">${esc(pz.season)} · ${esc(pz.team)}</p>
      <p class="win-stats">${esc(statLine)}</p>
      <p class="win-line">🎯 Got it in ${guesses.length}/${maxGuesses()} — hint level ${unlocked()}</p>
      <div class="row-flex center" style="justify-content:center">
        <button class="btn" id="scWinShare">Share result</button>
        <button class="btn ghost" id="scWinClose">Close</button>
      </div></div>`);
    const sh = $("#scWinShare");
    if (sh) sh.addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Shot Chart", date, shareText())));
    const cl = $("#scWinClose");
    if (cl) cl.addEventListener("click", hideModal);
  }
  function render(msg, msgCls) {
    /* Easy layout (owner, 30 Dec 2026): chart, guess dots, guess form
       (+ feedback), THEN the hint-layer stack, then the hint wallet bar. */
    view.innerHTML = gameShell(g, date, archive, `
      ${scModeTabsHTML()}
      <div class="court-wrap sc-court">${courtSVG(pz.shots, finished)}</div>
      ${guessDots(guesses.length, maxGuesses(), won)}
      ${finished ? `
      <div class="hint-stack">${hintsHTML()}</div>
      ${resultHTML()}` : revivePending ? `
      ${revivePromptHTML("sc", "shotchart", date, adPhase, "Revive and get <b>2 extra guesses</b> at this chart. The answer stays hidden unless you give up.")}
      <p class="feedback ${msgCls || ""}">${esc(msg || "")}</p>
      <div class="hint-stack">${hintsHTML()}</div>` : `
      <form class="guess-form" id="scForm">
        <input class="guess-input picker-bar" id="scGuess" placeholder="Whose season is this? Tap to pick a player…" autocomplete="off" readonly>
        <button class="btn" type="submit">Guess (${guesses.length}/${maxGuesses()})</button>
      </form>
      <p class="feedback ${msgCls || ""}">${esc(msg || "")}</p>
      <div class="hint-stack">${hintsHTML()}</div>
      ${hintBarHTML("scHint", "💡 Use hint — unlock the next layer", unlocked() >= 4 ? "Every hint layer is already unlocked." : "")}`}
    `);
    wireScModeTabs(date, archive);
    if (revivePending && !finished) wireRevivePrompt("sc", "shotchart", date,
      () => adPhase, v => { adPhase = v; }, () => render(),
      () => { revivesUsed++; revivePending = false; save(); render("Revived — 2 extra guesses. Make them count.", "good"); },
      () => { revivePending = false; finish(false); });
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
    if (inp) inp.addEventListener("click", () => openPicker({
      title: "Pick a player", placeholder: "Search players…", items: nameItems,
      onPick: it => { inp.value = it.value; },
    }));
  }
  function finish(didWin) {
    finished = true; won = didWin;
    if (!archive) recordResult("shotchart", date, didWin, `Shot Chart: ${didWin ? "solved in " + guesses.length + "/6" : "missed"} (${pz.player}, ${pz.season})`);
    save();
    /* BP: by guesses used on a solve (1→30 … 6→5; a revived solve
       beyond 6 guesses pays the 5 floor before the revive halving). */
    awardBP("shotchart", date, { base: didWin ? [30, 25, 20, 15, 10, 5][Math.min(guesses.length, 6) - 1] : 0, gateMin: 5, floorSecs: 8, revived: revivesUsed > 0 });
    render();
    if (didWin) showWinPopup();
  }
  function submitGuess() {
    const v = ($("#scGuess").value || "").trim();
    if (!v) return;
    const norm = s => s.toLowerCase().replace(/[^a-z ]/g, "").trim();
    const lastName = pz.player.split(" ").slice(-1)[0];
    if (norm(v) === norm(pz.player) || norm(v) === norm(lastName)) { guesses.push(v); return finish(true); }
    guesses.push(v); wrong++;
    if (guesses.length >= maxGuesses()) {
      /* Out of guesses: a revive prompt comes before any reveal (max 2). */
      if (revivesUsed < 2) { revivePending = true; save(); return render("Out of guesses — revive, or give up and see the answer.", "bad"); }
      return finish(false);
    }
    save();
    render(`Not ${v}. Hint ${unlocked()} unlocked below.`, "bad");
  }
  render();
}

/* ================= SHOT CHART — HARD MODE =================
   A separate daily puzzle (never the Easy pick, never the same player).
   One guess = 6 boxes submitted together (owner, 30 Dec 2026):
   Player Name (30 pts), Conference (10), Team (15), Stat Line
   PTS/REB/AST (15), Era (10) and the BONUS Exact Year (20) — 100 total.
   Correct boxes lock in green; a guess that doesn't complete the five
   required boxes (Name + Conference + Team + Stat Line + Era; Year is
   never required) costs 1 of 10 lives (new games; pre-expansion saves
   keep their stored lives and their 8-heart row — see maxLives in
   renderShotChartHard). At 0 lives a revive (the site-wide revive
   prompt) refills to 4 lives, max 2 revives, then the round ends as a
   loss and locked boxes keep their points.
   Scoring: a box locking on guess n earns
     max(round(value × 0.85^(n−1)), round(value × 25%))
   so 100 is reachable ONLY by locking all six boxes on guess 1. Each
   revive also deducts points from the final score (floor 0): 10 per ad
   revive, 5 per Premium free revive. The only hint is the silhouette
   (1 wallet hint). Hard does NOT record a streak result: it's a bonus
   mode, Easy owns the streak.
   MIGRATION (6-box expansion): old play entries have no conf/team
   locks or selections — they load as unlocked/unselected, with guesses,
   lives and locked boxes preserved. A game FINISHED under the old
   4-box values keeps its stored score as the headline score (see
   storedScore in renderShotChartHard) instead of being rescored. */
const SC_BOX_VALUES = { name: 30, conf: 10, team: 15, stat: 15, era: 10, year: 20 };
const SC_BOX_LABELS = { name: "Player Name", conf: "Conference", team: "Team", stat: "Stat Line", era: "Era", year: "Exact Year (bonus)" };
const SC_BOX_ORDER = ["name", "conf", "team", "stat", "era", "year"];
/* Team → conference map. The 30 current franchises (15 East / 15 West)
   plus the historical codes that appear in the shots bank or its era
   (SEA, NOH, NJN, VAN) with their correct historical conference, so a
   puzzle's own team is always pickable and always has a conference.
   Picker lists are built from the 30 current franchises, filtered by
   the conference in play; a historical puzzle team is added to its
   conference's list for that puzzle. */
const SC_TEAM_CONF = {
  ATL: "East", BOS: "East", BKN: "East", CHA: "East", CHI: "East", CLE: "East", DET: "East", IND: "East", MIA: "East", MIL: "East", NYK: "East", ORL: "East", PHI: "East", TOR: "East", WAS: "East",
  DAL: "West", DEN: "West", GSW: "West", HOU: "West", LAC: "West", LAL: "West", MEM: "West", MIN: "West", NOP: "West", OKC: "West", PHX: "West", POR: "West", SAC: "West", SAS: "West", UTA: "West",
  SEA: "West", NOH: "West", VAN: "West", NJN: "East",
};
const SC_TEAM_NAMES = {
  ATL: "Atlanta Hawks", BOS: "Boston Celtics", BKN: "Brooklyn Nets", CHA: "Charlotte Hornets", CHI: "Chicago Bulls", CLE: "Cleveland Cavaliers", DET: "Detroit Pistons", IND: "Indiana Pacers", MIA: "Miami Heat", MIL: "Milwaukee Bucks", NYK: "New York Knicks", ORL: "Orlando Magic", PHI: "Philadelphia 76ers", TOR: "Toronto Raptors", WAS: "Washington Wizards",
  DAL: "Dallas Mavericks", DEN: "Denver Nuggets", GSW: "Golden State Warriors", HOU: "Houston Rockets", LAC: "LA Clippers", LAL: "Los Angeles Lakers", MEM: "Memphis Grizzlies", MIN: "Minnesota Timberwolves", NOP: "New Orleans Pelicans", OKC: "Oklahoma City Thunder", PHX: "Phoenix Suns", POR: "Portland Trail Blazers", SAC: "Sacramento Kings", SAS: "San Antonio Spurs", UTA: "Utah Jazz",
  SEA: "Seattle SuperSonics", NOH: "New Orleans Hornets", VAN: "Vancouver Grizzlies", NJN: "New Jersey Nets",
};
const SC_CURRENT_TEAMS = Object.keys(SC_TEAM_CONF).filter(c => !["SEA", "NOH", "VAN", "NJN"].includes(c));
function scEraOf(season) {
  const y = parseInt(String(season).slice(0, 4), 10);
  const d = Math.floor((y % 100) / 10) * 10;
  return d === 0 ? "00s" : d + "s";
}
function scBoxPoints(box, lockGuess) {
  if (!lockGuess) return 0;
  const v = SC_BOX_VALUES[box];
  return Math.max(Math.round(v * Math.pow(0.85, lockGuess - 1)), Math.round(v * 0.25));
}
function renderShotChartHard(date, archive, data, easyPz, uniqueNames) {
  const g = GAMES[0];
  const bank = data.puzzles;
  let pz = easyPz;
  for (let off = 1; off <= bank.length; off++) {
    const cand = bank[(((dayNumber(date) + off) % bank.length) + bank.length) % bank.length];
    if (cand.player !== easyPz.player) { pz = cand; break; }
  }
  const startYear = parseInt(pz.season.slice(0, 4), 10);
  const trueEra = scEraOf(pz.season);
  const lineKey = l => `${l.PTS}|${l.TRB}|${l.AST}`;
  const trueLine = { PTS: pz.stats.PTS, TRB: pz.stats.TRB, AST: pz.stats.AST };
  const decoys = [];
  for (const other of seededShuffle(bank.filter(p => p !== pz), date + "sc-hard-decoys")) {
    const l = { PTS: other.stats.PTS, TRB: other.stats.TRB, AST: other.stats.AST };
    if (lineKey(l) !== lineKey(trueLine) && !decoys.some(d => lineKey(d) === lineKey(l))) decoys.push(l);
    if (decoys.length === 3) break;
  }
  const statOptions = seededShuffle([trueLine, ...decoys], date + "sc-hard-opts");
  const yearOptions = [...new Set(bank.map(p => parseInt(p.season.slice(0, 4), 10)))].sort((a, b) => a - b);
  const ERAS = ["80s", "90s", "00s", "10s", "20s"];

  const trueConf = SC_TEAM_CONF[pz.team] || null;
  /* New games start with 10 lives. A stored game keeps its stored lives
     AND its original heart-row size (maxLives, defaulting to 8 for
     pre-expansion saves) — no retroactive hearts. */
  let guesses = 0, lives = 10, maxLives = 10, refills = 0, hintsUsed = 0, silUsed = false;
  let refillsAd = 0, refillsPrem = 0, refillsCredit = 0; // revive split: ad revive −10 pts, Premium free revive −5 pts, BP-bought credit revive −10 pts (it replaces the ad revive)
  let locked = { name: null, conf: null, team: null, stat: null, era: null, year: null };
  let selName = "", selConf = null, selTeam = "", selStat = null, selEra = null, selYear = "";
  let finished = false, won = false, storedScore = null;
  const play = getPlay("shotchart-hard", date);
  if (play) {
    guesses = play.guesses || 0; lives = play.lives != null ? play.lives : 10;
    maxLives = play.maxLives || 8;
    refills = play.refills || 0; hintsUsed = play.hintsUsed || 0; silUsed = !!play.silUsed;
    refillsAd = play.refillsAd || 0; refillsPrem = play.refillsPrem || 0; refillsCredit = play.refillsCredit || 0;
    /* Plays saved before the split existed only stored the total: count
       those as ad revives (the conservative reading). */
    if (refills && !refillsAd && !refillsPrem && !refillsCredit) refillsAd = refills;
    /* Old entries have no conf/team locks: they default to unlocked. */
    locked = Object.assign({ name: null, conf: null, team: null, stat: null, era: null, year: null }, play.locked || {});
    selName = play.selName || ""; selConf = play.selConf || null; selTeam = play.selTeam || "";
    selStat = play.selStat != null ? play.selStat : null;
    selEra = play.selEra || null; selYear = play.selYear || "";
    finished = !!play.finished; won = !!play.won;
    /* A game finished under the old box values keeps its stored score
       as the headline — never rescore a finished game. */
    if (finished && typeof play.score === "number") storedScore = play.score;
  }
  let adPhase = null; // null | "playing" | "claim" (in-memory; ads are simulated)
  if (!finished) markOpened("shotchart-hard", date);
  function save() {
    setPlay("shotchart-hard", date, { guesses, lives, maxLives, refills, refillsAd, refillsPrem, refillsCredit, hintsUsed, silUsed, locked, selName, selConf, selTeam, selStat, selEra, selYear, finished, won, score: totalScore() });
  }
  /* BP: Hard pays its final score (win or lose — locked boxes keep
     their points), halved if any revive was used. Its streak
     multiplier is the Shot Chart streak (Easy owns the streak; Hard
     is the same game's bonus mode). */
  function doAward() {
    const sc = totalScore();
    awardBP("shotchart-hard", date, { base: sc, gateMin: Math.floor(sc / 4), floorSecs: 20, revived: refills > 0, streakId: "shotchart" });
  }
  function breakdown() {
    return SC_BOX_ORDER.map(box => ({ box, label: SC_BOX_LABELS[box], lockGuess: locked[box], pts: scBoxPoints(box, locked[box]) }));
  }
  function rawScore() { return breakdown().reduce((a, b) => a + b.pts, 0); }
  /* Revive cost: 10 pts per ad revive, 5 pts per Premium free revive;
     total score floors at 0. */
  function reviveDeduction() { return 10 * refillsAd + 5 * refillsPrem + 10 * refillsCredit; }
  function reviveSplitText() {
    const parts = [];
    if (refillsAd) parts.push(`${refillsAd} ad revive${refillsAd > 1 ? "s" : ""} −${10 * refillsAd}`);
    if (refillsPrem) parts.push(`${refillsPrem} premium revive${refillsPrem > 1 ? "s" : ""} −${5 * refillsPrem}`);
    if (refillsCredit) parts.push(`${refillsCredit} credit revive${refillsCredit > 1 ? "s" : ""} −${10 * refillsCredit}`);
    return parts.join(", ");
  }
  function totalScore() {
    if (finished && storedScore != null) return storedScore;
    return Math.max(0, rawScore() - reviveDeduction());
  }
  /* Team picker codes: the 30 current franchises, plus the puzzle's own
     team when it's a historical code, filtered to the conference in
     play (locked conference first, else the form's selected one). */
  function teamCodes() {
    const codes = SC_CURRENT_TEAMS.slice();
    if (pz.team && !codes.includes(pz.team) && SC_TEAM_CONF[pz.team]) codes.push(pz.team);
    const confInPlay = locked.conf ? trueConf : selConf;
    return confInPlay ? codes.filter(c => SC_TEAM_CONF[c] === confInPlay) : codes;
  }
  function teamLabel(code) { return code ? `${code} — ${SC_TEAM_NAMES[code] || code}` : ""; }
  function heartsHTML(animIdx) {
    let s = "";
    for (let i = 0; i < maxLives; i++) {
      if (i < lives) s += `<span class="heart alive">❤️</span>`;
      else if (i === animIdx) s += `<span class="heart gone anim"><span class="heart-base">🤍</span><span class="heart-ball" aria-hidden="true">🏀</span><span class="heart-fall" aria-hidden="true">💔</span></span>`;
      else s += `<span class="heart gone">🤍</span>`;
    }
    return `<div class="hearts-row">${s}<span class="small lives-label">Lives: ${lives}</span></div>`;
  }
  function boxShell(box, title, inner) {
    const isLocked = !!locked[box];
    return `<div class="hard-box ${isLocked ? "locked" : ""}" data-box="${box}">
      <div class="hard-box-head"><span>${title}</span><span class="hard-box-pts">${SC_BOX_VALUES[box]} pts</span>
      ${isLocked ? `<span class="hard-box-lock">✓ Locked on guess ${locked[box]} · +${scBoxPoints(box, locked[box])}</span>` : ""}</div>
      ${inner}</div>`;
  }
  function boxesHTML() {
    const nameInner = locked.name
      ? `<p class="hard-locked-val">${esc(pz.player)}</p>`
      : `<input class="guess-input picker-bar" id="scHardName" placeholder="Player name — tap to pick…" autocomplete="off" readonly value="${esc(selName)}">`;
    const confInner = locked.conf
      ? `<p class="hard-locked-val">${trueConf}ern Conference</p>`
      : `<div class="row-flex">${["East", "West"].map(c => `<button type="button" class="mode-tab sc-conf-opt ${selConf === c ? "active" : ""}" data-conf="${c}">${c}ern</button>`).join("")}</div>`;
    const teamInner = locked.team
      ? `<p class="hard-locked-val">${esc(teamLabel(pz.team))}</p>`
      : `<input class="guess-input picker-bar" id="scHardTeam" placeholder="Team — tap to pick…" autocomplete="off" readonly value="${esc(teamLabel(selTeam))}">`;
    const statInner = locked.stat
      ? `<p class="hard-locked-val">${trueLine.PTS} PTS · ${trueLine.TRB} REB · ${trueLine.AST} AST</p>`
      : `<div class="options-grid">${statOptions.map(l => `<button type="button" class="option-btn sc-stat-opt ${selStat === lineKey(l) ? "selected" : ""}" data-line="${lineKey(l)}"><span class="opt-name">${l.PTS} PTS · ${l.TRB} REB · ${l.AST} AST</span></button>`).join("")}</div>`;
    const eraInner = locked.era
      ? `<p class="hard-locked-val">${trueEra}</p>`
      : `<div class="row-flex">${ERAS.map(e => `<button type="button" class="mode-tab sc-era-opt ${selEra === e ? "active" : ""}" data-era="${e}">${e}</button>`).join("")}</div>`;
    const yearInner = locked.year
      ? `<p class="hard-locked-val">${startYear} (${esc(pz.season)})</p>`
      : `<select class="blank-select" id="scHardYear"><option value="">Choose the season's starting year…</option>${yearOptions.map(y => `<option value="${y}" ${String(y) === String(selYear) ? "selected" : ""}>${y}</option>`).join("")}</select>`;
    return boxShell("name", "1 · Player Name", nameInner)
      + boxShell("conf", "2 · Conference", confInner)
      + boxShell("team", "3 · Team", teamInner)
      + boxShell("stat", "4 · Stat Line (PTS / REB / AST)", statInner)
      + boxShell("era", "5 · Era", eraInner)
      + boxShell("year", "6 · Exact Year — bonus, not required", yearInner);
  }
  function resultHTML() {
    const rows = breakdown().map(b => `<div class="hint-row"><span class="hint-k">${esc(b.label)}</span><span>${b.lockGuess ? `Locked on guess ${b.lockGuess}` : "Not locked"} — <b>${b.pts} pts</b></span></div>`).join("");
    return `<div class="result-hero"><p class="big">${won ? "🎯 Solved!" : "🚫 Out of lives"} — ${totalScore()} / 100</p>
      <p class="sub">${esc(pz.player)} · ${esc(pz.season)} ${esc(pz.team)} — ${trueLine.PTS} PTS · ${trueLine.TRB} REB · ${trueLine.AST} AST · ${trueEra}</p>
      <p class="sub">Lives left: ${lives} · Revives used: ${refills}${hintsUsed ? ` · 💡 Hints used: ${hintsUsed}` : ""}</p>
      ${bpLineHTML("shotchart-hard", date)}</div>
      <div class="hint-stack">${rows}${refills ? `<div class="hint-row"><span class="hint-k">Revives</span><span>−${reviveDeduction()} pts (${reviveSplitText()})</span></div>` : ""}</div>
      <div class="row-flex center" style="justify-content:center">
        <button class="btn" id="scHardShare">Share result</button>
        <a class="btn ghost" href="#/">All games</a></div>`;
  }
  function shareText() {
    return `${won ? "🎯" : "🚫"} Shot Chart Hard: ${totalScore()}/100 · Lives left: ${lives}${refills ? ` · Refills: ${refills}` : ""}${hintsLine(hintsUsed)}${bpShareLine("shotchart-hard", date)}`;
  }
  function refillHTML() {
    /* The Hard revive IS the site-wide revive prompt: refill to 4 ❤️,
       max 2, each costing 10 points. Nothing is revealed while it shows. */
    if (finished || lives > 0 || refills >= 2) return "";
    return revivePromptHTML("scHard", "shotchart-hard", date, adPhase,
      `Out of lives! Revive to refill to <b>4 ❤️</b> (${2 - refills} revive${refills === 1 ? "" : "s"} left). An ad revive costs <b>10 points</b> off your final score; a Premium free revive costs <b>5 points</b>. The answer stays hidden unless you give up.`);
  }
  function render(msg, msgCls, animIdx) {
    const info = hintInfo();
    view.innerHTML = gameShell(g, date, archive, `
      ${scModeTabsHTML()}
      <p class="small">Hard mode: a different player's chart. Lock the <b>Player Name</b>, <b>Conference</b>, <b>Team</b>, <b>Stat Line</b> and <b>Era</b> boxes to solve it — the <b>Exact Year</b> is a bonus. Every guess that doesn't finish the job costs a heart.</p>
      <div class="court-wrap sc-court">${courtSVG(pz.shots, finished)}</div>
      ${heartsHTML(animIdx != null ? animIdx : -1)}
      ${silUsed ? `<div class="hint-row" style="margin:10px 0"><span class="hint-k">Silhouette</span><span>${pz.silhouette ? `<img src="${esc(ssrc(pz.silhouette))}" alt="Player silhouette" style="height:170px">` : `No era portrait on file — he did this for the ${esc(pz.team)}.`}</span></div>` : ""}
      ${finished ? resultHTML() : `
      ${boxesHTML()}
      <div class="hint-bar"><span class="hint-bal">💡 ${info.balance} hint${info.balance === 1 ? "" : "s"} left</span>
        <button type="button" class="btn ghost" id="scHardHint" ${silUsed || info.balance <= 0 ? "disabled" : ""}>💡 Use hint — reveal the silhouette</button>
        ${silUsed ? `<span class="small">Silhouette revealed above.</span>` : info.balance <= 0 ? `<span class="small">Out of hints — free hints refill to 3 on ${fmtDate(info.nextRefill)}.</span>` : ""}</div>
      <button type="button" class="btn" id="scHardGuess" ${lives <= 0 ? "disabled" : ""}>Lock in guess (${guesses} guessed)</button>
      ${refillHTML()}
      <p class="feedback ${msgCls || ""}">${esc(msg || "")}</p>`}
      <p class="small mt"><b>How scoring works:</b> Player Name 30 pts · Conference 10 · Team 15 · Stat Line 15 · Era 10 · Exact Year (bonus) 20 — 100 total. A box only earns full points if it locks on your first guess; each later guess decays it (×0.85 per extra guess, never below 25% of its value). So 100 needs all six boxes right first try. Each revive costs points off your final score, floor 0 — <b>10 points</b> for an ad revive, <b>5 points</b> for a Premium free revive — on top of the decay from the extra guesses. Boxes you locked keep their points even if you run out of lives.</p>
    `);
    wireScModeTabs(date, archive);
    const sh = $("#scHardShare");
    if (sh) sh.addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Shot Chart — Hard", date, shareText())));
    if (finished) return;
    const nameInp = $("#scHardName");
    if (nameInp) nameInp.addEventListener("click", () => openPicker({
      title: "Pick a player", placeholder: "Search players…", items: uniqueNames.map(n => ({ primary: n, secondary: null, value: n })),
      onPick: it => { selName = it.value; save(); render(msg, msgCls); },
    }));
    $$(".sc-conf-opt").forEach(b => b.addEventListener("click", () => {
      selConf = b.dataset.conf;
      /* A team picked from the other conference can't stay selected. */
      if (selTeam && SC_TEAM_CONF[selTeam] !== selConf) selTeam = "";
      save(); render(msg, msgCls);
    }));
    const teamInp = $("#scHardTeam");
    if (teamInp) teamInp.addEventListener("click", () => openPicker({
      title: "Pick a team", placeholder: "Search teams…",
      items: teamCodes().map(c => ({ primary: SC_TEAM_NAMES[c] || c, secondary: c, value: c })),
      onPick: it => { selTeam = it.value; save(); render(msg, msgCls); },
    }));
    $$(".sc-stat-opt").forEach(b => b.addEventListener("click", () => { selStat = b.dataset.line; save(); render(msg, msgCls); }));
    $$(".sc-era-opt").forEach(b => b.addEventListener("click", () => { selEra = b.dataset.era; save(); render(msg, msgCls); }));
    const yr = $("#scHardYear");
    if (yr) yr.addEventListener("change", () => { selYear = yr.value; save(); });
    const hb = $("#scHardHint");
    if (hb) hb.addEventListener("click", () => {
      if (silUsed || !spendHint()) return;
      silUsed = true; hintsUsed++; save();
      render("Silhouette revealed — that's your only Hard hint.", "good");
    });
    if (!finished && lives <= 0 && refills < 2) wireRevivePrompt("scHard", "shotchart-hard", date,
      () => adPhase, v => { adPhase = v; }, () => render(),
      kind => { if (refills >= 2) return; if (kind === "premium") refillsPrem++; else if (kind === "credit") refillsCredit++; else refillsAd++; refills = refillsAd + refillsPrem + refillsCredit; lives = 4; save(); render(`Revived — refilled to 4 ❤️ (−${kind === "premium" ? 5 : 10} pts). Keep going.`, "good"); },
      () => { finished = true; won = false; save(); doAward(); render(); });
    const gb = $("#scHardGuess");
    if (gb) gb.addEventListener("click", submitGuess);
  }
  function submitGuess() {
    if (finished || lives <= 0) return;
    const inp = $("#scHardName");
    if (inp && !locked.name) selName = inp.value;
    const yr = $("#scHardYear");
    if (yr && !locked.year) selYear = yr.value;
    const norm = s => String(s || "").toLowerCase().replace(/[^a-z ]/g, "").trim();
    const lastName = pz.player.split(" ").slice(-1)[0];
    const thisGuess = guesses + 1;
    let newly = 0;
    if (!locked.name && selName && (norm(selName) === norm(pz.player) || norm(selName) === norm(lastName))) { locked.name = thisGuess; newly++; }
    if (!locked.conf && selConf && selConf === trueConf) { locked.conf = thisGuess; newly++; }
    if (!locked.team && selTeam && selTeam === pz.team) { locked.team = thisGuess; newly++; }
    if (!locked.stat && selStat && selStat === lineKey(trueLine)) { locked.stat = thisGuess; newly++; }
    if (!locked.era && selEra && selEra === trueEra) { locked.era = thisGuess; newly++; }
    if (!locked.year && selYear && Number(selYear) === startYear) { locked.year = thisGuess; newly++; }
    guesses = thisGuess;
    if (locked.name && locked.conf && locked.team && locked.stat && locked.era) {
      finished = true; won = true; save();
      doAward();
      render();
      return;
    }
    lives--;
    const lostIdx = lives; // the heart that just emptied (0-based)
    if (lives <= 0 && refills >= 2) {
      finished = true; won = false; save();
      doAward();
      render();
      return;
    }
    save();
    render(newly ? `${newly} box${newly > 1 ? "es" : ""} locked in — but the round isn't solved, so that cost a heart.` : "No boxes locked — that cost a heart.", "bad", lostIdx);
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
    stats: { PTS: p[5][0], TRB: p[5][1], AST: p[5][2], STL: p[5][3], BLK: p[5][4], "FG%": p[5][5], "3P%": p[5][6], "FT%": p[5][7], "eFG%": p[5][8], MP: p[5][9] },
    portrait: p[6] || undefined } : p);
  const rotation = dayNumber(date) % 2 === 0 ? "era" : "current";
  const bank = twins[rotation] && twins[rotation].length ? twins[rotation] : twins.era;
  const pz = puzzleForDate(bank, date);
  const anchor = players[pz.anchor];
  const twin = players[pz.twin];
  let mode = "mc", done = false, outcomeText = "", hintsUsed = 0, won = false;
  let pickedCand = null, pickedIdx = null, elim = [], hardHints = 0;
  /* Revive (MC mode only — see BUILD_LOG): one revive = one extra pick. */
  let revivesUsed = 0, revivePending = false, wrongPick = null, adPhase = null;
  const play = getPlay("twin", date);
  if (play) {
    mode = play.mode || "mc"; done = !!play.finished; won = !!play.won;
    outcomeText = play.outcomeText || ""; hintsUsed = play.hintsUsed || 0;
    pickedCand = play.pickedCand != null ? play.pickedCand : null;
    pickedIdx = play.pickedIdx != null ? play.pickedIdx : null;
    elim = play.elim || []; hardHints = play.hardHints || 0;
    revivesUsed = play.revivesUsed || 0; revivePending = !!play.revivePending;
    wrongPick = play.wrongPick != null ? play.wrongPick : null;
  } else {
    const prior = legacyResult("twin", date);
    if (prior) { done = true; won = prior.won; outcomeText = prior.summary; }
  }
  if (!done) markOpened("twin", date);
  function save() { setPlay("twin", date, { mode, finished: done, won, outcomeText, hintsUsed, pickedCand, pickedIdx, elim, hardHints, revivesUsed, revivePending, wrongPick }); }

  function playerCard(p, label) {
    const av = p.portrait
      ? `<div class="avatar"><img src="${esc(psrc(p.portrait))}" alt=""></div>`
      : `<div class="avatar">${esc(initials(p.name))}</div>`;
    return `<div class="panel" style="background:var(--bg2);flex:1;min-width:230px">
      <div class="anchor-flex">${av}<div>
        ${label ? `<div class="small" style="letter-spacing:.1em;text-transform:uppercase;color:var(--faint)">${label}</div>` : ""}
        <div style="font-weight:800;font-size:1.25rem">${esc(p.name)}</div>
        <div class="small">${esc(p.season)} · ${esc(p.team)} · ${esc(p.pos)}</div>
        <div class="small">${esc(statMini(p))}</div>
      </div></div></div>`;
  }
  function anchorCard() { return playerCard(anchor, ""); }
  function finalizeMcPick(c) {
    const picked = players[c.idx];
    const correct = c.idx === pz.twin;
    done = true; won = correct; pickedCand = c.idx;
    outcomeText = correct
      ? `Nailed it — ${esc(picked.name)} is the twin at ${c.sim.toFixed(1)}%.`
      : `You picked ${esc(picked.name)} (${c.sim.toFixed(1)}% match) — close, but not the twin.`;
    if (!archive) recordResult("twin", date, correct, `Stat Twin (${rotation}): ${correct ? "found" : "missed"} ${twin.name} ${twin.season} — ${pz.trueSim.toFixed(1)}%`);
    save();
    /* BP (MC): a correct pick pays 20, minus 5 for each wrong pick
       made before it (the revived first pick counts), minimum 5. */
    const wrongBefore = (wrongPick != null && wrongPick !== c.idx) ? 1 : 0;
    awardBP("twin", date, { base: correct ? Math.max(5, 20 - 5 * wrongBefore) : 0, gateMin: 5, floorSecs: 5, revived: revivesUsed > 0 });
    render();
  }
  /* "Why they're twins" — end-of-game breakdown (result view only, so it
     never shows while a revive prompt is pending). Category closeness is
     computed from the model's own percentile vectors (vec order = PTS,
     TRB, AST, STL, BLK, FG%, 3P%, FT%, eFG%, MP — the build's MEASURES).
     Raw per-game values ship for all 10 measures (twin_players stat
     arrays were extended from the same BR per-game tables the pool was
     built from — see BUILD_LOG), so every cell shows a real value. */
  const MEASURES10 = ["PTS", "TRB", "AST", "STL", "BLK", "FG%", "3P%", "FT%", "eFG%", "MP"];
  function breakdownHTML() {
    const gaps = anchor.vec.map((v, i) => Math.abs(v - twin.vec[i]));
    const order = gaps.map((g2, i) => i).sort((a, b) => gaps[a] - gaps[b]);
    const closest = new Set(order.slice(0, 3));
    const biggest = order[order.length - 1];
    const rawOf = (p, m) => (m in p.stats ? p.stats[m] : null);
    const rows = MEASURES10.map((m, i) => {
      const ra = rawOf(anchor, m), rb = rawOf(twin, m);
      const close = Math.round((1 - gaps[i]) * 100);
      return `<tr class="${closest.has(i) ? "bd-close" : i === biggest ? "bd-gap" : ""}">
        <td>${m}${closest.has(i) ? " ⭐" : ""}${i === biggest ? " · biggest gap" : ""}</td>
        <td>${ra == null ? "—" : esc(ra)}</td><td>${rb == null ? "—" : esc(rb)}</td>
        <td style="min-width:90px"><div class="sim-meter"><div style="width:${close}%"></div></div></td>
        <td>${close}%</td></tr>`;
    }).join("");
    let extra = "";
    if (mode === "mc") {
      const others = pz.candidates.filter(c => c.idx !== pz.twin);
      extra = `<p class="small" style="margin-bottom:4px"><b>How close the decoys were:</b></p>` +
        others.map(c => { const p = players[c.idx]; return `<div class="hint-row"><span class="hint-k">${c.sim.toFixed(1)}%</span><span>${esc(p.name)} (${esc(p.season)}, ${esc(p.team)})</span></div>`; }).join("");
    } else if (pickedIdx != null) {
      const pick = players[pickedIdx];
      const simPick = simFromVecs(anchor.vec, pick.vec);
      extra = `<div class="hint-row"><span class="hint-k">Your pick</span><span>${esc(pick.name)} (${esc(pick.season)}) — <b>${simPick.toFixed(1)}%</b> similar vs the true twin's <b>${pz.trueSim.toFixed(1)}%</b>.</span></div>`;
    }
    return `<div class="mt" id="twBreakdown">
      <h3 style="font-family:var(--font-display);margin:6px 0">Why they're twins</h3>
      <p class="small">The model's closest match for ${esc(anchor.name)} — <b>${pz.trueSim.toFixed(1)}%</b> similarity across 10 categories, each percentile-ranked against its own season's league.</p>
      <div class="row-flex" style="align-items:stretch">${playerCard(anchor, "Anchor")}${playerCard(twin, "The twin")}</div>
      <table class="stat-table"><thead><tr><th>Category</th><th>${esc(anchor.name.split(" ").slice(-1)[0])}</th><th>${esc(twin.name.split(" ").slice(-1)[0])}</th><th>Closeness</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      <p class="small">⭐ = 3 closest categories. The values are each player's real per-game season stats (Basketball-Reference); the closeness bars come from the model's percentile vectors, which rank each stat against that season's league.</p>
      ${extra}</div>`;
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
        ${hintsUsed ? `<p class="sub">💡 Hints used: ${hintsUsed}</p>` : ""}
        ${revivesUsed ? `<p class="sub">🔁 Revived ×${revivesUsed}</p>` : ""}
        ${bpLineHTML("twin", date)}</div>
        <div class="row-flex" style="justify-content:center"><button class="btn" id="twShare">Share result</button><a class="btn ghost" href="#/">All games</a></div>
        ${breakdownHTML()}
        <p class="small mt">Method: each season is converted to percentile ranks (scoring, rebounding, playmaking, defence, efficiency, minutes) against its own league, then compared — so pace and three-point inflation across eras don't decide the match. Scores are ours, computed from Basketball-Reference season stats.</p>`;
    } else if (mode === "mc") {
      const cands = pz.candidates.map(ci => ({ p: players[ci.idx], sim: ci.sim, idx: ci.idx }));
      const candBtn = (c, i) => {
        if (elim.includes(c.idx)) return `<button class="option-btn face-btn eliminated" data-cand="${i}" disabled>
            ${faceHTML(c.p.name, c.p.portrait)}<span class="opt-main"><span class="opt-name">${esc(c.p.name)}</span>
            <span class="opt-sub">Eliminated by hint</span></span></button>`;
        if (c.idx === wrongPick) return `<button class="option-btn face-btn wrong" data-cand="${i}" disabled>
            ${faceHTML(c.p.name, c.p.portrait)}<span class="opt-main"><span class="opt-name">${esc(c.p.name)}</span>
            <span class="opt-sub">Not the twin — that was your pick</span></span></button>`;
        return `<button class="option-btn face-btn" data-cand="${i}" ${revivePending ? "disabled" : ""}>
          ${faceHTML(c.p.name, c.p.portrait)}<span class="opt-main"><span class="opt-name">${esc(c.p.name)}</span>
          <span class="opt-sub">${esc(c.p.season)} · ${esc(c.p.team)} · ${esc(c.p.pos)}<br>${esc(statMini(c.p))}</span></span>
        </button>`;
      };
      body += `<div class="options-grid">${cands.map(candBtn).join("")}</div>`;
      if (revivePending) {
        body += revivePromptHTML("tw", "twin", date, adPhase, "Revive for <b>one extra pick</b>. If that pick is wrong too, the game is over. The twin stays hidden unless you give up.");
      } else {
        body += `${hintBarHTML("twHint", "💡 Use hint — eliminate one candidate",
          cands.filter(c => c.idx !== pz.twin && !elim.includes(c.idx)).length <= 1 ? "Only one wrong candidate left — no more eliminations." : "")}
        <p class="small">One pick. Who is ${esc(anchor.name)}'s statistical twin?</p>`;
      }
    } else {
      body += `${hardHints >= 1 ? `<div class="hint-row" style="margin-bottom:8px"><span class="hint-k">Hint</span><span>The twin played for <b>${esc(twin.team)}</b> (${esc(twin.season)}).</span></div>` : ""}
        ${hardHints >= 2 ? `<div class="hint-row" style="margin-bottom:8px"><span class="hint-k">Hint</span><span>The twin is a <b>${esc(twin.pos)}</b>.</span></div>` : ""}
        ${hintBarHTML("twHint", hardHints === 0 ? "💡 Use hint — reveal the twin's team" : "💡 Use hint — reveal the twin's position",
          hardHints >= 2 ? "Both hard-mode hints are revealed." : "")}
        <input class="guess-input picker-bar" id="twSearch" placeholder="Search any player-season in the dataset — tap to pick…" autocomplete="off" readonly>
        <p class="small mt">Pick any player-season. You're scored on how close your pick's similarity is to the true twin's.</p>`;
    }
    view.innerHTML = gameShell(g, date, archive, body);
    $("#tabMc").addEventListener("click", () => { mode = "mc"; save(); render(); });
    $("#tabHard").addEventListener("click", () => { mode = "hard"; save(); render(); });
    if (done) {
      $("#twShare").addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Stat Twin", date, outcomeText + hintsLine(hintsUsed) + revivedLine(revivesUsed) + bpShareLine("twin", date))));
      return;
    }
    if (revivePending) {
      wireRevivePrompt("tw", "twin", date,
        () => adPhase, v => { adPhase = v; }, () => render(),
        () => { revivesUsed++; revivePending = false; save(); render(); },
        () => { revivePending = false; const c = pz.candidates.find(x => x.idx === wrongPick); if (c) finalizeMcPick(c); else { done = true; save(); render(); } });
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
        if (elim.includes(c.idx) || c.idx === wrongPick) return;
        const correct = c.idx === pz.twin;
        if (!correct && revivesUsed < 1) {
          /* A loss in MC earns a revive prompt before any reveal: one
             revive, one extra pick; a second wrong pick ends it. */
          wrongPick = c.idx; pickedCand = c.idx; revivePending = true;
          save();
          render();
          return;
        }
        finalizeMcPick(c);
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
        /* BP (Twin Hard — our rule, see BUILD_LOG): picking the twin
           itself, or any pick at least as similar as the twin, pays
           30. Otherwise a near-miss pays floor(pickSim / 4), capped
           at 20 — so a 60%-similar pick earns 15, a coin-flip pick
           earns single digits. No revive exists in this mode. */
        awardBP("twin", date, { base: (i === pz.twin || simPick >= pz.trueSim) ? 30 : Math.min(20, Math.floor(simPick / 4)), gateMin: 0, floorSecs: 8, revived: false });
        render();
      }
      if (search) search.addEventListener("click", () => openPicker({
        title: "Pick a player-season", placeholder: "Search any player-season in the dataset…",
        items: players.map((pp, i) => ({ primary: pp.name, secondary: `${pp.season} · ${pp.team} · ${pp.pos}`, value: i })),
        onPick: it => pickHard(it.value),
      }));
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
  /* Lead scale markers: ±10/±20 gridlines with labels on the margin
     view (25/50/75 on the WP view); the zero/50 line is emphasised. */
  let grid = "";
  if (isWP) {
    grid = [25, 75].map(v => `<line x1="${PAD}" y1="${Y(v)}" x2="${W - PAD}" y2="${Y(v)}" stroke="#1c2534" stroke-width="1"/><text x="${W - PAD - 26}" y="${Y(v) - 4}" fill="#5d6879" font-size="11">${v}%</text>`).join("");
  } else {
    grid = [10, 20, 30].filter(v => v < maxV).map(v => [v, -v].map(sv =>
      `<line x1="${PAD}" y1="${Y(sv)}" x2="${W - PAD}" y2="${Y(sv)}" stroke="#1c2534" stroke-width="1"/><text x="${PAD + 3}" y="${Y(sv) - 4}" fill="#5d6879" font-size="11">${sv > 0 ? "+" + sv : sv}</text>`).join("")).join("");
  }
  /* Quarter markers at real clock boundaries (720s quarters, 300s OT
     periods) — not fractions of the game, so OT games label correctly. */
  const segs = [];
  for (let i = 0; i < 4; i++) segs.push([i * 720, (i + 1) * 720, "Q" + (i + 1)]);
  let otN = 1, otStart = 2880;
  while (otStart < maxT) { segs.push([otStart, otStart + 300, otN === 1 ? "OT" : otN + "OT"]); otStart += 300; otN++; }
  const qLines = segs.map(([a, b, label]) => {
    const line = b < maxT ? `<line x1="${X(b)}" y1="${PAD}" x2="${X(b)}" y2="${H - PAD}" stroke="#242d3f" stroke-width="1"/>` : "";
    const cx = X(Math.min((a + b) / 2, maxT));
    return `${line}<text x="${cx}" y="${H - 12}" fill="#5d6879" font-size="11" text-anchor="middle">${label}</text>`;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Game flow chart">
    ${grid}
    ${qLines}
    <line x1="${PAD}" y1="${zero}" x2="${W - PAD}" y2="${zero}" stroke="#9aa5b5" stroke-width="2"/>
    <path d="${path}" fill="none" stroke="#ff6b35" stroke-width="2.4"/>
    <text x="${PAD + 2}" y="${PAD + 12}" fill="#9aa5b5" font-size="12">${isWP ? "Home win probability %" : "Home team lead (points)"}</text>
  </svg>`;
}

async function gameThatGame(date, archive) {
  const g = GAMES[1];
  const data = await loadData("games");
  const pz = puzzleForDate(data.games, date);
  const MAX = 5;
  /* Win probability is the DEFAULT chart view (owner, 30 Dec 2026);
     the toggle still offers the margin curve. */
  let guesses = [], feedbacks = [], finished = false, won = false, showWP = true, facts = 0, hintsUsed = 0, legacySummary = null;
  let revivesUsed = 0, revivePending = false, adPhase = null;
  const play = getPlay("thatgame", date);
  if (play) {
    guesses = play.guesses || []; feedbacks = play.feedbacks || [];
    finished = !!play.finished; won = !!play.won;
    facts = play.facts || 0; hintsUsed = play.hintsUsed || 0;
    revivesUsed = play.revivesUsed || 0; revivePending = !!play.revivePending;
  } else {
    const prior = legacyResult("thatgame", date);
    if (prior) { finished = true; won = prior.won; legacySummary = prior.summary; guesses = won ? [pz.id] : Array(MAX).fill("·"); }
  }
  if (!finished) markOpened("thatgame", date);
  function save() { setPlay("thatgame", date, { guesses, feedbacks, finished, won, facts, hintsUsed, revivesUsed, revivePending }); }
  /* BP: a solve pays by guesses used (1→30, 2→24, 3→18, 4→12, 5→8,
     6+→5 — the extra rungs only exist via revives, which then halve). */
  function doAward() {
    awardBP("thatgame", date, { base: won ? [30, 24, 18, 12, 8, 5][Math.min(guesses.length, 6) - 1] : 0, gateMin: 5, floorSecs: 10, revived: revivesUsed > 0 });
  }
  /* Revive: +1 extra guess per revive, max 2 revives. */
  function maxGuesses() { return MAX + revivesUsed; }
  const winTeam = pz.finalHome > pz.finalAway ? pz.home : pz.away;
  const loseTeam = pz.finalHome > pz.finalAway ? pz.away : pz.home;
  const FACTS = [
    `The winner: <b>${esc(winTeam)}</b> took this game.`,
    `The other team on the floor: <b>${esc(loseTeam)}</b>.`,
  ];
  /* "Easier package" (owner, 30 Dec 2026): Stage and Era are FREE
     starting facts — originally rendered as rows in the clue ladder.
     Owner follow-up (30 Dec 2026): they are NOT hints — they now render
     as bubble chips above the chart (see bubblesHTML), and the Final
     Margin ladder row is GONE (the final score is public from the
     start in the shape-stat box). The ladder is now 3 layers: Top
     scorer / The year / Winner's conference (winner + this static
     team→conference map).
     SAVED-GAME MAPPING: play entries store only the guess count, and
     ladder unlocks were always derived from it. Old ladder revealed at
     guess counts 1/2/3/4 = margin/scorer/year/conference. New ladder
     level = max(0, guesses − 1): old level 1 (margin) maps to new
     level 0 because the margin fact is now public via the final-score
     box (nothing is taken away — the score box shows MORE than the old
     row did), old 2 (scorer) → new 1, old 3 (year) → new 2, old 4
     (conference) → new 3. Every fact a player had earned stays earned;
     guesses, feedbacks and revive state are untouched. */
  const TEAM_CONF = { BOS: "Eastern", CHI: "Eastern", CLE: "Eastern", DET: "Eastern", MIA: "Eastern", MIL: "Eastern", PHI: "Eastern", TOR: "Eastern",
    DAL: "Western", DEN: "Western", GSW: "Western", HOU: "Western", LAL: "Western", MIN: "Western", OKC: "Western", PHX: "Western", POR: "Western", SAC: "Western", SAS: "Western", UTA: "Western" };
  const confOf = t => TEAM_CONF[t] || null;
  const eraOfYear = y => Math.floor(y / 10) * 10 + "s";
  const winnerOf = x => x.finalHome > x.finalAway ? x.home : x.away;
  const loserOf = x => x.finalHome > x.finalAway ? x.away : x.home;
  /* Free starting facts as bubble chips — rendered above the chart,
     below the date (owner, 30 Dec 2026). NOT part of the hint ladder. */
  function bubblesHTML() {
    return `<div class="fact-bubbles" id="tgBubbles"><span class="fact-bubble">Era: ${esc(eraOfYear(pz.year))}</span><span class="fact-bubble">${esc(pz.round)}</span></div>`;
  }
  /* "Shape of the game" stats, computed from the stored margin curve
     (home-lead series, ~104 sampled points): biggest lead = max |lead|;
     lead changes = sign flips of the lead, ignoring tied stretches;
     overtime from the curve's final clock (>2880s regulation). Because
     the curve is downsampled, a blink-and-miss-it lead flip inside one
     sample gap can be missed — the count is honest to the stored curve. */
  const curveStats = (() => {
    const c = pz.margin;
    const biggest = Math.max(...c.map(p => Math.abs(p[1])));
    let changes = 0, lastSign = 0;
    for (const [, v] of c) { const s = Math.sign(v); if (s !== 0) { if (lastSign !== 0 && s !== lastSign) changes++; lastSign = s; } }
    const maxT = c[c.length - 1][0];
    const ot = maxT > 2880 ? Math.round((maxT - 2880) / 300) : 0;
    const fm = Math.abs(pz.finalHome - pz.finalAway);
    return { biggest, changes, ot, fm };
  })();
  function shapeHTML() {
    const otTxt = curveStats.ot === 0 ? "No OT" : curveStats.ot === 1 ? "OT" : curveStats.ot + "OT";
    return `<div class="shape-grid" id="tgShape">
      <div class="shape-stat"><span class="shape-v">${curveStats.biggest} pts</span><span class="shape-k">Biggest lead</span></div>
      <div class="shape-stat"><span class="shape-v">${curveStats.changes}</span><span class="shape-k">Lead changes</span></div>
      <div class="shape-stat"><span class="shape-v">${otTxt}</span><span class="shape-k">Overtime</span></div>
      <div class="shape-stat"><span class="shape-v">${pz.finalAway}–${pz.finalHome}</span><span class="shape-k">Final score</span></div>
    </div>`;
  }
  function cluesHTML() {
    /* 3-layer ladder. Level derives from the guess count with the
       saved-game mapping documented above: level = guesses − 1 (the
       old level-1 fact, final margin, is public from the start now). */
    const lvl = finished ? 99 : Math.max(0, guesses.length - 1);
    const rows = [
      ["Top scorer", lvl >= 1 ? (pz.topScorer ? `${pz.topScorer.name} — ${pz.topScorer.points} points.` : "Not available for this one.") : null],
      ["The year", lvl >= 2 ? `${pz.year}.` : null],
      ["Winner's conference", lvl >= 3 ? `The winner came from the ${confOf(winTeam)} Conference.` : null],
    ];
    return rows.map(([k, v]) => `<div class="hint-row ${v ? "" : "locked"}"><span class="hint-k">${k}</span><span>${v ? esc(v) : "Locked — miss a guess to reveal"}</span></div>`).join("");
  }
  /* Close-guess feedback (Poeltl-style), generated purely from the
     picked game's stored fields vs the answer's. */
  function pickFeedback(picked) {
    const sameTeams = (picked.home === pz.home && picked.away === pz.away) || (picked.home === pz.away && picked.away === pz.home);
    const sameStage = picked.round === pz.round, sameYear = picked.year === pz.year, sameEra = eraOfYear(picked.year) === eraOfYear(pz.year);
    if (sameTeams && sameStage && sameYear) return "Right teams, right series — wrong game.";
    if (sameTeams) return "Right teams, wrong game.";
    if (sameStage && sameYear) return "Same stage, same year — different teams.";
    if (sameStage) return "Same stage, wrong year.";
    if (winnerOf(picked) === winTeam && sameEra) return "Same era, right winner — different teams.";
    if (winnerOf(picked) === winTeam) return "Right winner, different game.";
    if (sameEra) return "Same era, different teams.";
    return "Different era, different teams.";
  }
  /* Smart candidate list: a candidate is ruled out only by facts the
     player has actually been shown — and never the correct game.
     Known from the start: stage + era (bubbles) and the final margin
     (derivable from the public final-score box). Ladder facts grey
     only once revealed (scorer at 2 guesses, year at 3, conference at
     4 — the same guess counts that earned them under the old ladder),
     as do spent wallet facts. */
  function ruledOut(x) {
    if (x.id === pz.id) return false;
    if (x.round !== pz.round) return true;
    if (eraOfYear(x.year) !== eraOfYear(pz.year)) return true;
    if (Math.abs(x.finalHome - x.finalAway) !== curveStats.fm) return true;
    const u = guesses.length;
    if (u >= 2 && pz.topScorer && x.topScorer && x.topScorer.name !== pz.topScorer.name) return true;
    if (u >= 3 && x.year !== pz.year) return true;
    if (u >= 4 && confOf(winnerOf(x)) !== confOf(winTeam)) return true;
    if (facts >= 1 && winnerOf(x) !== winTeam) return true;
    if (facts >= 2 && loserOf(x) !== loseTeam) return true;
    return false;
  }
  function historyHTML() {
    if (!feedbacks.length) return "";
    const items = guesses.map((gid, i) => {
      const pg = data.games.find(x => x.id === gid);
      if (!pg || !feedbacks[i]) return "";
      return `<div class="hint-row"><span class="hint-k">Guess ${i + 1}</span><span>${esc(pg.shortLabel)} — ${esc(feedbacks[i])}</span></div>`;
    }).join("");
    return items ? `<div class="hint-stack">${items}</div>` : "";
  }
  function shareText() {
    if (legacySummary) return legacySummary;
    return `${won ? "📈 Got it in " + guesses.length + "/" + maxGuesses() : "📉 Missed it"} — ${pz.label}${hintsLine(hintsUsed)}${revivedLine(revivesUsed)}${bpShareLine("thatgame", date)}`;
  }
  function render(msg, cls) {
    view.innerHTML = gameShell(g, date, archive, `
      ${bubblesHTML()}
      <div class="court-wrap">${chartSVG(showWP ? pz.wp : pz.margin, showWP)}</div>
      <div class="row-flex mt">
        <button class="btn ghost" id="tgToggle">${showWP ? "Show margin curve" : "Show win probability"}</button>
        <span class="small">Two anonymous teams. One unforgettable night.</span></div>
      ${guessDots(guesses.length, maxGuesses(), won)}
      ${!finished && !revivePending ? `
      <button type="button" class="guess-input picker-bar" id="tgPick" style="width:100%;text-align:left">🔍 Search the candidate games…</button>
      <p class="feedback ${cls || ""}">${esc(msg || "")}</p>
      ${historyHTML()}` : ""}
      ${shapeHTML()}
      <div class="hint-stack" id="tgClues">${cluesHTML()}</div>
      ${facts ? `<div class="hint-stack">${Array.from({ length: facts }, (_, i) => `<div class="hint-row"><span class="hint-k">Hint</span><span>${FACTS[i]}</span></div>`).join("")}</div>` : ""}
      ${finished ? `
      <div class="result-hero"><p class="big">${won ? "📈 Called it!" : "📉 It was…"}</p>
      <p class="sub"><b>${esc(pz.label)}</b><br>Final: ${esc(pz.away)} ${pz.finalAway} @ ${esc(pz.home)} ${pz.finalHome}. ${esc(pz.stakes)}</p>
      ${hintsUsed ? `<p class="sub">💡 Hints used: ${hintsUsed}</p>` : ""}
      ${revivesUsed ? `<p class="sub">🔁 Revived ×${revivesUsed}</p>` : ""}
      ${bpLineHTML("thatgame", date)}</div>
      <div class="row-flex" style="justify-content:center"><button class="btn" id="tgShare">Share result</button><a class="btn ghost" href="#/">All games</a></div>`
      : revivePending ? `
      ${revivePromptHTML("tg", "thatgame", date, adPhase, "Revive and get <b>1 extra guess</b> at naming this game. The answer stays hidden unless you give up.")}
      <p class="feedback ${cls || ""}">${esc(msg || "")}</p>`
      : `
      ${hintBarHTML("tgHint", "💡 Use hint — reveal a team", facts >= FACTS.length ? "Both team hints are already revealed." : "")}`}
    `);
    $("#tgToggle").addEventListener("click", () => { showWP = !showWP; render(); });
    if (revivePending && !finished) wireRevivePrompt("tg", "thatgame", date,
      () => adPhase, v => { adPhase = v; }, () => render(),
      () => { revivesUsed++; revivePending = false; save(); render("Revived — one extra guess.", "good"); },
      () => { revivePending = false; finished = true; won = false; if (!archive) recordResult("thatgame", date, false, `Name That Game: missed (${pz.label})`); save(); doAward(); render(); });
    if (finished) {
      $("#tgShare").addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Name That Game", date, shareText())));
      return;
    }
    if (revivePending) return; // prompt is wired above; no guessing controls
    const hb = $("#tgHint");
    if (hb) hb.addEventListener("click", () => {
      if (!spendHint()) return;
      facts++; hintsUsed++; save();
      render("Hint spent — a team is on the board above.", "good");
    });
    const pickBtn = $("#tgPick");
    if (pickBtn) pickBtn.addEventListener("click", () => openPicker({
      title: "Pick the game", placeholder: "Search the candidate games…",
      items: data.games.map(x => {
        const ro = ruledOut(x);
        return { value: x.id, primary: x.shortLabel, secondary: x.round + (ro ? " · ✗ Ruled out" : ""), disabled: ro };
      }),
      onPick: it => guess(it.value),
    }));
    function guess(id) {
      const picked = data.games.find(x => x.id === id);
      let fb = "";
      if (id === pz.id) { guesses.push(id); feedbacks.push(""); won = true; finished = true; }
      else {
        fb = picked ? pickFeedback(picked) : "";
        guesses.push(id); feedbacks.push(fb);
        if (guesses.length >= maxGuesses()) {
          /* Out of guesses: revive prompt before any reveal (max 2). */
          if (revivesUsed < 2) { revivePending = true; save(); return render("Out of guesses — revive, or give up and see the answer.", "bad"); }
          finished = true;
        }
      }
      if (finished && !archive) recordResult("thatgame", date, won, `Name That Game: ${won ? "got it in " + guesses.length + "/" + maxGuesses() : "missed"} (${pz.label})`);
      save();
      if (finished) doAward();
      render(finished ? "" : fb, "bad");
    }
  }
  render();
}

/* ================= RUNNER-UP ================= */
async function gameRunnerUp(date, archive) {
  const g = GAMES[3];
  const data = await loadData("runnerup");
  const pz = puzzleForDate(data.puzzles, date);
  /* Option faces, matched by exact player NAME (identity aid — the face
     may be from another season, but never another person): first the Shot
     Chart bank's era portraits, then the twin pool's headshots (current
     CDN faces for active players, older pool portraits). Anything
     unmatched gets the initials fallback. Coverage after the Dec 2026
     portrait pass: ~375 of 972 option slots (was 59 with season-exact
     matching). Same-name different-person traps (Gary Payton Sr/Jr,
     Ron Harper Sr/Jr) have no source portrait and stay initials. */
  const ruFaces = {};
  ((await loadData("shots")).puzzles || []).forEach(p => { if (p.portrait && !(p.player in ruFaces)) ruFaces[p.player] = p.portrait; });
  ((await loadData("twin_players")).players || []).forEach(p => {
    const nm = Array.isArray(p) ? p[0] : p.name, pt = Array.isArray(p) ? p[6] : p.portrait;
    if (nm && pt && !(nm in ruFaces)) ruFaces[nm] = pt;
  });
  let stage = 0, won2 = false, won3 = false; // stage 0: guess 2nd; 1: bonus 3rd; 2: done
  let pick2 = null, pick3 = null, elim2 = [], elim3 = [], hintsUsed = 0;
  /* Revive (interpretation, see BUILD_LOG): each stage is its own MC
     question, so each stage can be revived ONCE — one extra pick on the
     stage you failed. A second wrong pick on that stage fails it. */
  let revivesUsed = 0, revivePending = false, revStageUsed = [false, false], wrongPick = null, adPhase = null;
  const play = getPlay("runnerup", date);
  if (play) {
    stage = play.stage || 0; won2 = !!play.won2; won3 = !!play.won3;
    pick2 = play.pick2 != null ? play.pick2 : null; pick3 = play.pick3 != null ? play.pick3 : null;
    elim2 = play.elim2 || []; elim3 = play.elim3 || []; hintsUsed = play.hintsUsed || 0;
    revivesUsed = play.revivesUsed || 0; revivePending = !!play.revivePending;
    revStageUsed = Array.isArray(play.revStageUsed) ? play.revStageUsed : [false, false];
    wrongPick = play.wrongPick != null ? play.wrongPick : null;
  } else {
    const prior = legacyResult("runnerup", date);
    if (prior) {
      stage = 2;
      won2 = /2nd ✓/.test(prior.summary);
      won3 = /, 3rd ✓/.test(prior.summary);
    }
  }
  if (stage !== 2) markOpened("runnerup", date);
  function save() { setPlay("runnerup", date, { stage, won2, won3, pick2, pick3, elim2, elim3, hintsUsed, revivesUsed, revivePending, revStageUsed, wrongPick, finished: stage === 2, won: won2 }); }
  /* BP: per stage — 2nd place correct pays 15, the bonus 3rd place
     pays +10 (perfect run = 25). Failing stage 1 pays 0. A speed-gated
     run pays 0 outright (gateMin 0): the stage prizes only pay for a
     legitimately paced run. */
  function finishAward() {
    awardBP("runnerup", date, { base: (won2 ? 15 : 0) + (won3 ? 10 : 0), gateMin: 0, floorSecs: 6, revived: revivesUsed > 0 });
  }
  const opts2 = seededShuffle([pz.second, pz.third, pz.field[3], pz.field[4]].filter(Boolean), date + "ru2");
  const opts3 = seededShuffle(pz.field.slice(2, 5), date + "ru3");
  function optBtn(o, elim, sub) {
    const face = faceHTML(o.player, ruFaces[o.player]);
    if (elim.includes(o.player)) return `<button class="option-btn face-btn eliminated" disabled>${face}<span class="opt-main"><span class="opt-name">${esc(o.player)}</span><span class="opt-sub">Eliminated by hint</span></span></button>`;
    if (o.player === wrongPick) return `<button class="option-btn face-btn wrong" disabled>${face}<span class="opt-main"><span class="opt-name">${esc(o.player)}</span><span class="opt-sub">Not them — that was your pick</span></span></button>`;
    return `<button class="option-btn face-btn" data-p="${esc(o.player)}" ${revivePending ? "disabled" : ""}>${face}<span class="opt-main"><span class="opt-name">${esc(o.player)}</span>${sub ? `<span class="opt-sub">${sub}</span>` : ""}</span></button>`;
  }
  function failStage() {
    /* The stage's pick was wrong and no revive is left for it (or the
       player gave up): only NOW is the stage's answer revealed. */
    revivePending = false; wrongPick = null;
    if (stage === 0) { won2 = false; stage = 1; }
    else if (stage === 1) {
      won3 = false; stage = 2;
      if (!archive) recordResult("runnerup", date, won2, `Runner-Up ${pz.season} ${pz.award}: 2nd ${won2 ? "✓" : "✗"}${won3 ? ", 3rd ✓" : ""}`);
    }
    save();
    if (stage === 2) finishAward();
    render();
  }
  function pickStage(player) {
    const correct = stage === 0 ? player === pz.second.player : player === pz.third.player;
    if (stage === 0) pick2 = player; else pick3 = player;
    if (correct) {
      if (stage === 0) { won2 = true; stage = 1; }
      else {
        won3 = true; stage = 2;
        if (!archive) recordResult("runnerup", date, won2, `Runner-Up ${pz.season} ${pz.award}: 2nd ${won2 ? "✓" : "✗"}${won3 ? ", 3rd ✓" : ""}`);
      }
      wrongPick = null;
      save();
      if (stage === 2) finishAward();
      render();
      return;
    }
    if (!revStageUsed[stage]) {
      wrongPick = player; revivePending = true;
      save();
      render();
      return;
    }
    failStage();
  }
  function render() {
    let body = `
      <div class="panel" style="background:var(--bg2)"><div class="anchor-flex">
        ${ruFaces[pz.winner.player] ? `<div class="avatar"><img src="${esc(psrc(ruFaces[pz.winner.player]))}" alt=""></div>` : `<div class="avatar">🥇</div>`}<div>
          <div style="font-weight:800;font-size:1.25rem">${esc(pz.winner.player)} won the ${esc(pz.season)} ${esc(pz.award)}</div>
          <div class="small">Vote share ${pz.winner.share} · ${pz.winner.first != null ? pz.winner.first + " first-place votes" : ""}</div>
          <div class="small">…but who finished <b>second</b>?</div>
        </div></div></div>`;
    if (stage === 0) {
      body += `<div class="options-grid">${opts2.map(o => optBtn(o, elim2, "Vote share: hidden until you pick")).join("")}</div>`;
      if (revivePending) {
        body += revivePromptHTML("ru", "runnerup", date, adPhase, "Revive for <b>one extra pick</b> at who finished second. If that pick is wrong too, this stage is done. The answer stays hidden unless you give up.");
      } else {
        body += hintBarHTML("ruHint", "💡 Use hint — eliminate one option",
          opts2.filter(o => o.player !== pz.second.player && !elim2.includes(o.player)).length <= 1 ? "Only one wrong option left — no more eliminations." : "");
      }
    } else {
      body += `<p class="feedback ${won2 ? "good" : "bad"} mt">${won2 ? `✓ Second was ${esc(pz.second.player)} (${pz.second.share} share).` : `✗ Second was ${esc(pz.second.player)} (${pz.second.share} share) — you picked wrong.`}</p>`;
      if (stage === 1) {
        body += `<p class="mt"><b>Bonus:</b> who finished third?</p>
          <div class="options-grid">${opts3.map(o => optBtn(o, elim3, "")).join("")}</div>`;
        if (revivePending) {
          body += revivePromptHTML("ru", "runnerup", date, adPhase, "Revive for <b>one extra pick</b> at who finished third. If that pick is wrong too, the game is over. The answer stays hidden unless you give up.");
        } else {
          body += hintBarHTML("ruHint", "💡 Use hint — eliminate one option",
            opts3.filter(o => o.player !== pz.third.player && !elim3.includes(o.player)).length <= 1 ? "Only one wrong option left — no more eliminations." : "");
        }
      } else {
        body += `<p class="feedback ${won3 ? "good" : "bad"}">${won3 ? `✓ Third was ${esc(pz.third.player)}. Full podium.` : `✗ Third was ${esc(pz.third.player)}.`}</p>
        <div class="result-hero"><p class="big">${won2 ? "🥈 Runner-Up found" : "🥈 Not this time"}</p>
        <p class="sub">${esc(pz.season)} ${esc(pz.award)}: 1. ${esc(pz.winner.player)} · 2. ${esc(pz.second.player)} · 3. ${esc(pz.third.player)}</p>
        ${hintsUsed ? `<p class="sub">💡 Hints used: ${hintsUsed}</p>` : ""}
        ${revivesUsed ? `<p class="sub">🔁 Revived ×${revivesUsed}</p>` : ""}
        ${bpLineHTML("runnerup", date)}</div>
        <div class="row-flex" style="justify-content:center"><button class="btn" id="ruShare">Share result</button><a class="btn ghost" href="#/">All games</a></div>`;
      }
    }
    view.innerHTML = gameShell(g, date, archive, body);
    if (revivePending) {
      wireRevivePrompt("ru", "runnerup", date,
        () => adPhase, v => { adPhase = v; }, () => render(),
        () => { revStageUsed[stage] = true; revivesUsed++; revivePending = false; save(); render(); },
        () => failStage());
      return;
    }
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
    if (stage === 0 || stage === 1) $$(".option-btn").forEach(b => b.addEventListener("click", () => {
      if (b.disabled) return;
      pickStage(b.dataset.p);
    }));
    else { const sh = $("#ruShare"); if (sh) sh.addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Runner-Up", date, `🥈 ${pz.season} ${pz.award} — 2nd: ${won2 ? "✓" : "✗"} · 3rd: ${won3 ? "✓" : "✗"}${hintsLine(hintsUsed)}${revivedLine(revivesUsed)}${bpShareLine("runnerup", date)}`))); }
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
  /* Weekly feature: a new tree unlocks every TUESDAY. Any other day —
     daily route or archive — shows the locked/upcoming view naming the
     next Tuesday; past Tuesdays play exactly as past Sundays used to. */
  if (!isTuesdayKey(date)) {
    view.innerHTML = gameShell(g, date, archive, `
      <div class="result-hero"><p class="big">🔒 Trade Tree is locked</p>
      <p class="sub">Trade Tree is the <b>Tuesday feature</b> — a new tree unlocks every Tuesday.<br>
      Next unlock: <b>${fmtDate(nextTuesdayKey(date))}</b>.</p></div>
      <div class="row-flex" style="justify-content:center"><a class="btn ghost" href="#/">All games</a></div>`);
    return;
  }
  const tree = data.trees[((tuesdayWeekIndex(date) % data.trees.length) + data.trees.length) % data.trees.length];
  const isTuesday = true;
  const totalBlanks = tree.nodes.filter(n => n.type === "blank").length;
  let checked = false, score = 0, blanks = totalBlanks;
  let sel = {}, hinted = {}, hintsUsed = 0, legacySummary = null;
  /* Revive: an imperfect first check offers ONE extra check via revive.
     While the prompt is pending only the total score shows — the per-node
     ✓/✗ reveal (the actual answers) waits for give-up or the 2nd check. */
  let revivesUsed = 0, revivePending = false, treeRevived = false, adPhase = null;
  const play = getPlay("tree", date);
  if (play) {
    checked = !!play.checked; score = play.score || 0;
    sel = play.sel || {}; hinted = play.hinted || {}; hintsUsed = play.hintsUsed || 0;
    revivesUsed = play.revivesUsed || 0; revivePending = !!play.revivePending; treeRevived = !!play.treeRevived;
  } else {
    const prior = legacyResult("tree", date);
    if (prior) {
      checked = true; legacySummary = prior.summary;
      const m = prior.summary.match(/(\d+)\/(\d+) links/);
      score = m ? Number(m[1]) : 0;
    }
  }
  if (!checked) markOpened("tree", date);
  function save() { setPlay("tree", date, { sel, checked, score, hinted, hintsUsed, revivesUsed, revivePending, treeRevived, finished: checked, won: checked && score === totalBlanks }); }
  /* BP: the tree has NO 0–100 score — it counts correct links
     (score of totalBlanks). So: a fully-correct tree pays 25, at
     least half the blanks right pays 10, anything less pays 0. */
  function finishAward() {
    awardBP("tree", date, { base: score === totalBlanks ? 25 : (score * 2 >= totalBlanks ? 10 : 0), gateMin: 0, floorSecs: 15, revived: revivesUsed > 0 });
  }
  function render() {
    blanks = totalBlanks;
    const hide = checked ? [] : tree.nodes.filter(n => n.type === "blank").map(n => n.answer);
    const tx = t => redactNames(t, hide);
    const info = hintInfo();
    let body = `<p class="small mb">🌳 Trade Tree is the Tuesday feature — this week's tree is live.</p>`;
    body += `<h3 style="margin:4px 0">${esc(tx(tree.title))}</h3><p class="small">${esc(tx(tree.intro))}</p>`;
    if (!checked && !revivePending) {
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
          <button type="button" class="blank-select picker-bar" id="blank${i}" data-i="${i}" ${checked || revivePending ? "disabled" : ""}>${cur ? esc(cur) : "Choose the player…"}</button>${reveal}
          ${checked || revivePending ? "" : hinted[i]
            ? `<div class="tn-note">💡 ${esc(blankHintText(n.answer))}</div>`
            : `<button type="button" class="btn ghost small-btn tree-hint" data-i="${i}" ${info.balance <= 0 ? "disabled" : ""}>💡 Hint — first letters</button>`}</div>`;
      }
    });
    body += `</div>`;
    if (revivePending) {
      body += `<div class="result-hero"><p class="big">🌳 ${score}/${blanks} links right</p>
        <p class="sub">Not perfect — but which links are wrong stays hidden unless you give up.</p></div>
        ${revivePromptHTML("tree", "tree", date, adPhase, "Revive for <b>one extra check</b>: your selections stay in place, fix what you think is wrong and check once more. A second imperfect check ends the game.")}`;
    }
    else if (!checked) body += `<button class="btn" id="treeCheck">Check my tree</button>`;
    else body += `<div class="result-hero"><p class="big">🌳 ${score}/${blanks} links right</p>
      <p class="sub">${esc(data.note)}</p>
      ${hintsUsed ? `<p class="sub">💡 Hints used: ${hintsUsed}</p>` : ""}
      ${revivesUsed ? `<p class="sub">🔁 Revived ×${revivesUsed}</p>` : ""}
      ${bpLineHTML("tree", date)}</div>
      <div class="row-flex" style="justify-content:center"><button class="btn" id="trShare">Share result</button><a class="btn ghost" href="#/">All games</a></div>`;
    view.innerHTML = gameShell(g, date, archive, body);
    if (revivePending) {
      wireRevivePrompt("tree", "tree", date,
        () => adPhase, v => { adPhase = v; }, () => render(),
        () => { treeRevived = true; revivesUsed++; revivePending = false; save(); render(); },
        () => { revivePending = false; checked = true; if (!archive && isTuesday) recordResult("tree", date, score === totalBlanks, `Trade Tree "${tree.title}": ${score}/${totalBlanks} links`); save(); finishAward(); render(); });
      return;
    }
    $$(".blank-select").forEach(btn => btn.addEventListener("click", () => {
      const i = Number(btn.dataset.i);
      const node = tree.nodes[i];
      const opts = seededShuffle(node.options.map(o => o.trim()), tree.id + i);
      openPicker({
        title: "Who's missing?", search: opts.length > 8, placeholder: "Search players…",
        items: opts.map(o => ({ primary: o, secondary: null, value: o })),
        onPick: it => { sel[i] = it.value; save(); render(); },
      });
    }));
    $$(".tree-hint").forEach(b => b.addEventListener("click", () => {
      if (!spendHint()) return;
      hinted[b.dataset.i] = true; hintsUsed++;
      save();
      render();
    }));
    const chk = $("#treeCheck");
    if (chk) chk.addEventListener("click", () => {
      score = 0;
      tree.nodes.forEach((n, i) => { if (n.type === "blank" && sel[i] === n.answer) score++; });
      if (score < totalBlanks && !treeRevived) {
        /* Imperfect check: revive prompt first — total score only, no
           per-node reveal yet. */
        revivePending = true;
        save();
        render();
        return;
      }
      checked = true;
      if (!archive && isTuesday) recordResult("tree", date, score === blanks, `Trade Tree "${tree.title}": ${score}/${blanks} links`);
      save();
      finishAward();
      render();
    });
    const sh = $("#trShare");
    if (sh) sh.addEventListener("click", () => showModal(`<h3 style="margin-top:0">Share</h3>` + shareBlock("Trade Tree", date,
      legacySummary || `🌳 "${tree.title}" — ${score}/${blanks} links right${hintsLine(hintsUsed)}${revivedLine(revivesUsed)}${bpShareLine("tree", date)}`)));
  }
  render();
}

/* ================= STORE & PREMIUM (Phase 1) =================
   Perks apply through the EXISTING systems: bought hints land in the
   wallet's purchased counter, revive credits are consumed by the
   shared revive prompt, streak freezes are consumed inside
   recordResult, and the archive pass is read by the archive gate.
   No real money anywhere — points packs and Premium itself are
   displayed as "Coming at launch" (disabled). */
const PERK_DEFS = [
  { id: "hint", name: "Extra Hint", price: 40, icon: "💡", desc: "One extra hint in your wallet, on top of the refill cap. Refills never take it away.",
    owned: () => { const c = currentWallet(); return c.purchased; }, ownedLabel: n => `${n} in wallet`,
    canBuy: () => true, buy: () => { const c = currentWallet(); c.w.purchased += 1; localStorage.setItem(WKEY, JSON.stringify(c.w)); mirrorWrite(); renderHintPill(); } },
  { id: "revive", name: "Extra Revive", price: 60, icon: "🎟", desc: "A revive credit: on your next revive prompt it applies instantly — no simulated ad. Counts toward the usual per-game revive caps.",
    owned: () => reviveCreditCount(), ownedLabel: n => `${n} held`,
    canBuy: () => true, buy: () => { const bp = loadBP(); bp.perks.reviveCredits += 1; saveBP(bp); } },
  { id: "freeze", name: "Streak Freeze", price: 100, icon: "❄️", desc: "Auto-consumed when you'd miss a day: your streak (2+) in that game survives the missed day. One freeze per missed day, per game. Max 2 held.",
    owned: () => loadBP().perks.freezes, ownedLabel: n => `${n} held`,
    canBuy: () => loadBP().perks.freezes < 2, buy: () => { const bp = loadBP(); bp.perks.freezes += 1; saveBP(bp); } },
  { id: "archive", name: "Archive Day Pass", price: 80, icon: "🗂", desc: "Unlocks the full archive — every past puzzle — for the rest of today, no Premium needed.",
    owned: () => hasArchivePass() ? 1 : 0, ownedLabel: () => hasArchivePass() ? "Active today" : "Not active",
    canBuy: () => !hasArchivePass(), buy: () => { const bp = loadBP(); bp.perks.archivePassDate = todayKey(); saveBP(bp); } },
];
function storeBuyBtn(label, price, balance, extraDisabled) {
  const afford = balance >= price;
  const disabled = !afford || extraDisabled;
  const note = !afford ? `Need ${price - balance} more BP` : "";
  return `<button type="button" class="btn" ${disabled ? "disabled" : ""}>${label} — ${price} BP</button>${note ? `<span class="small">${note}</span>` : ""}`;
}
function renderStore() {
  checkAchievements();
  const bp = loadBP();
  const bal = bp.balance;
  const perkRows = PERK_DEFS.map(p => {
    const owned = p.owned();
    return `<div class="store-item">
      <div class="store-main"><span class="store-icon">${p.icon}</span>
        <div><div class="store-name">${p.name}</div><div class="small">${p.desc}</div>
        <div class="small">Owned: <b>${p.ownedLabel(owned)}</b></div></div></div>
      <div class="store-buy" data-perk="${p.id}">${storeBuyBtn("Buy", p.price, bal, !p.canBuy())}</div></div>`;
  }).join("");
  const cosRows = COSMETICS.map(c => {
    const owned = bp.cosmetics.owned.includes(c.id);
    const equipped = bp.cosmetics.equipped[c.cat] === c.key;
    const avail = seasonalAvailable(c);
    let action;
    if (!owned) action = `<span data-cos="${c.id}">${storeBuyBtn("Buy", c.price, bal, !avail)}</span>${!avail ? `<span class="small">Out of season</span>` : ""}`;
    else if (equipped) action = `<button type="button" class="btn ghost" data-unequip="${c.cat}">Equipped ✓ — unequip</button>`;
    else action = `<button type="button" class="btn" data-equip="${c.id}">Equip</button>`;
    return `<div class="store-item">
      <div class="store-main"><span class="store-icon">${c.cat === "theme" ? "🎨" : c.cat === "share" ? "🃏" : c.cat === "flame" ? "🔥" : "🧊"}</span>
        <div><div class="store-name">${esc(c.name)} <span class="tag">${esc(c.kind)}</span></div><div class="small">${esc(c.desc)}</div>
        <div class="small">${owned ? "Owned" : c.price + " BP"}</div></div></div>
      <div class="store-buy">${action}</div></div>`;
  }).join("");
  const achRows = ACHIEVEMENTS.map(a => {
    const un = bp.achievements[a.id];
    return `<div class="store-item"><div class="store-main"><span class="store-icon">${un ? "🏆" : "🔒"}</span>
      <div><div class="store-name">${esc(a.name)} — +${a.bp} BP</div><div class="small">${esc(a.desc)}</div>
      <div class="small">${un ? "Unlocked ✓" : "Progress: " + esc(a.prog())}</div></div></div></div>`;
  }).join("");
  view.innerHTML = `<a class="back-link" href="#/">← All games</a>
    ${toastHTML()}
    <div class="panel">
      <div class="game-head"><h2>🛒 Store</h2>
      <p>Your balance: <b>🪙 ${bal} BP</b> · Lifetime earned: ${bp.totalEarned} BP. Points are earned by finishing puzzles — streaks multiply them (see Heat Check on the home page). BP never buys anything with real-world value.</p></div>
      <h3 class="store-h">Perks</h3>
      ${perkRows}
      <h3 class="store-h">Cosmetics</h3>
      ${cosRows}
      <h3 class="store-h">Coming at launch</h3>
      <div class="store-item"><div class="store-main"><span class="store-icon">💳</span>
        <div><div class="store-name">Points packs</div><div class="small">500 BP $2.99 · 1,200 BP $5.99 · 3,000 BP $11.99 (USD) — real-money packs switch on at launch, with accounts.</div></div></div>
        <div class="store-buy"><button type="button" class="btn" disabled>Coming at launch</button></div></div>
      <div class="store-item"><div class="store-main"><span class="store-icon">⭐</span>
        <div><div class="store-name">CheckBall Premium</div><div class="small">US$4.99/mo or US$29.99/yr — or 3,000 BP for 30 days once accounts land. <a href="#/premium" style="text-decoration:underline">See what Premium includes</a>.</div></div></div>
        <div class="store-buy"><button type="button" class="btn" disabled>Coming at launch</button></div></div>
      <h3 class="store-h">Achievements</h3>
      ${achRows}
    </div>`;
  $$("[data-perk]").forEach(wrap => {
    const btn = wrap.querySelector("button");
    if (btn) btn.addEventListener("click", () => {
      const def = PERK_DEFS.find(p => p.id === wrap.dataset.perk);
      const cur = loadBP();
      if (!def || cur.balance < def.price || !def.canBuy()) return;
      cur.balance -= def.price;
      saveBP(cur);
      def.buy();
      renderBPPill();
      renderStore();
    });
  });
  $$("[data-cos]").forEach(wrap => {
    const btn = wrap.querySelector("button");
    if (btn) btn.addEventListener("click", () => {
      const item = COSMETICS.find(c => c.id === wrap.dataset.cos);
      const cur = loadBP();
      if (!item || cur.balance < item.price || cur.cosmetics.owned.includes(item.id) || !seasonalAvailable(item)) return;
      cur.balance -= item.price;
      cur.cosmetics.owned.push(item.id);
      saveBP(cur);
      renderBPPill();
      renderStore();
    });
  });
  $$("[data-equip]").forEach(btn => btn.addEventListener("click", () => {
    const item = COSMETICS.find(c => c.id === btn.dataset.equip);
    const cur = loadBP();
    if (!item || !cur.cosmetics.owned.includes(item.id)) return;
    cur.cosmetics.equipped[item.cat] = item.key;
    saveBP(cur);
    applyCosmetics();
    renderStore();
  }));
  $$("[data-unequip]").forEach(btn => btn.addEventListener("click", () => {
    const cur = loadBP();
    cur.cosmetics.equipped[btn.dataset.unequip] = null;
    saveBP(cur);
    applyCosmetics();
    renderStore();
  }));
}

function renderPremium() {
  view.innerHTML = `<a class="back-link" href="#/">← All games</a>
  <div class="panel"><h2 style="margin-top:0">⭐ CheckBall Premium</h2>
  <p class="small">Premium switches on at launch, with accounts and payments. Until then this page is the full menu — and during this local preview you can simulate Premium by adding <b>?premium=1</b> to the URL.</p>
  <div class="hint-stack">
    <div class="hint-row"><span class="hint-k">No ads</span><span>An ad-free site at launch.</span></div>
    <div class="hint-row"><span class="hint-k">Hints</span><span>3 fresh hints <b>every day</b> (free players: 3, refilled every two weeks).</span></div>
    <div class="hint-row"><span class="hint-k">Revives</span><span>One <b>free instant revive per game per day</b> — and in Shot Chart Hard it costs 5 points off your score instead of 10.</span></div>
    <div class="hint-row"><span class="hint-k">Points</span><span><b>+50% Ball Points</b> on everything you earn (cash Premium only — points-redeemed Premium doesn't include the boost).</span></div>
    <div class="hint-row"><span class="hint-k">Archive</span><span>The full back catalogue — every past puzzle, every game.</span></div>
    <div class="hint-row"><span class="hint-k">Freeze</span><span>One Streak Freeze included every month.</span></div>
    <div class="hint-row"><span class="hint-k">Badge</span><span>A Premium badge and exclusive cosmetics, including on your share cards.</span></div>
    <div class="hint-row"><span class="hint-k">Stats</span><span>A personal stats page — best scores, history, records.</span></div>
  </div>
  <p class="small"><b>US$4.99/month</b> or <b>US$29.99/year</b>. Or redeem <b>3,000 BP</b> for 30 days (once per 90 days, no points boost on redeemed months) once accounts land.</p>
  <div class="row-flex"><button type="button" class="btn" disabled>Coming at launch</button>
  <a class="btn ghost" href="#/store">Earn BP in the Store</a></div></div>`;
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
    const prem = isPremium() || hasArchivePass();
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
  <p class="small"><b>🌳 Trade Tree</b> — the weekly feature: a new tree unlocks every <b>Tuesday</b>. Hand-curated headline assets of each deal, checked against the documented transaction record. Minor pieces are omitted for playability, and the game says so.</p>
  <p class="small"><b>Portraits</b> — Shot Chart portraits are official NBA media-day headshots, used only when verified to match the puzzle's season and team; if we can't verify the era, that puzzle ships without a face rather than with the wrong one. Faces in multiple-choice options are identity headshots (for current players, their current NBA headshot) — there the face may be from another season, but never another player.</p>
  <p class="small"><b>💡 Hints &amp; one attempt</b> — every puzzle is one attempt: finish it and it stays finished, leave mid-game and you resume where you left off. Hints are shared across all games — free players get 3 hints, refilled back to 3 every two weeks; Premium members get 3 fresh hints every day. Using a hint is noted on your result.</p>
  <p class="small"><b>🔁 Revives</b> — lose a game and you're offered a revive before the answer is revealed: watch an ad (simulated in this preview) to keep playing. Premium members get one free revive per game per day, no ad. What a revive grants depends on the game — extra guesses in Shot Chart Easy and Name That Game, one extra pick in Stat Twin and Runner-Up, a heart refill in Shot Chart Hard (where each revive also costs points: 10 for an ad revive, 5 for a Premium free one), one extra check in Trade Tree. Revives are noted on your result.</p>
  <p class="small"><b>🪙 Ball Points (BP)</b> — finishing a puzzle earns BP: better play pays more, each game's streak multiplies its payout (Heat Check on the home page shows your current multipliers), and any run finished after a revive earns at half rate. Implausibly fast finishes earn the minimum — points reward playing, not replaying. BP is spent in the <a href="#/store" style="text-decoration:underline">Store</a> on hints, revives, streak freezes, archive passes and cosmetics. It never converts to money or anything with real-world value.</p>
  <div class="yt-box"><div><b>Watch NBAnalytics on YouTube</b><span>The NBA analytics channel behind CheckBall — new videos and Shorts every week.</span></div><a class="btn yt-btn" href="https://www.youtube.com/@NBAnalytics23" target="_blank" rel="noopener">▶ @NBAnalytics23</a></div>
  <p class="small">CheckBall is a fan project. Not affiliated with the NBA.</p></div>`;
}

idbMirrorRestore();
route();
