const psrc = p => (window.PORTRAITS && window.PORTRAITS[p]) || p;
const ssrc = p => (window.SILHOUETTES && window.SILHOUETTES[p]) || p;
"use strict";
/* CheckBall — daily NBA games. All puzzle data is pre-harvested real data. */
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

/* ---------- regional price display (display-only, Dec 2026) ----------
   Cash prices are denominated in USD. For a visitor whose browser
   reports a different currency we append an approximate local
   equivalent, e.g. "US$2.99 · ≈ A$4.55". The rates below are a small
   static table — display approximations as of Dec 2026, NOT live FX;
   exact local pricing is set at checkout at launch. Any failure (Intl
   missing, unknown currency) silently falls back to the USD price
   alone. Test seam: window.__cbCurrency overrides detection. */
const USD_DISPLAY_RATES = { AUD: 1.52, EUR: 0.92, GBP: 0.79, CAD: 1.36, NZD: 1.64, JPY: 149, INR: 83 }; // display approximations as of Dec 2026
const LOCALE_TO_CURRENCY = { "en-au": "AUD", "en-nz": "NZD", "en-gb": "GBP", "en-ca": "CAD", "en-in": "INR", "ja-jp": "JPY", "ja": "JPY", "de": "EUR", "fr": "EUR", "es": "EUR", "it": "EUR", "nl": "EUR", "pt": "EUR" };
function visitorCurrency() {
  try {
    if (typeof window !== "undefined" && window.__cbCurrency) return String(window.__cbCurrency).toUpperCase();
    const c = Intl.NumberFormat().resolvedOptions().currency;
    if (c) return String(c).toUpperCase();
  } catch (e) { /* fall through to the locale map */ }
  try {
    const loc = String((typeof navigator !== "undefined" && navigator.language) || "").toLowerCase();
    return LOCALE_TO_CURRENCY[loc] || LOCALE_TO_CURRENCY[loc.split("-")[0]] || "USD";
  } catch (e) { return "USD"; }
}
function priceApprox(usd) {
  try {
    const cur = visitorCurrency();
    if (!cur || cur === "USD" || !(cur in USD_DISPLAY_RATES)) return "";
    const dec = (cur === "JPY" || cur === "INR") ? 0 : 2;
    const fmt = new Intl.NumberFormat(undefined, { style: "currency", currency: cur, minimumFractionDigits: dec, maximumFractionDigits: dec }).format(usd * USD_DISPLAY_RATES[cur]);
    return ` · ≈ ${fmt}`;
  } catch (e) { return ""; }
}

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
  /* Normalise partial entries (older saves, hand-seeded state): a game
     entry missing its results map must never crash the home screen. */
  const g = s.games[id];
  if (!g.results || typeof g.results !== "object") g.results = {};
  if (typeof g.streak !== "number") g.streak = 0;
  return g;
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
/* Heat Check dropdown (header): the old "🔥 Streak: N" pill became a
   button labelled "🔥 Heat Check - Check Your Streaks" that toggles a
   bubble with the full per-game streak table. renderStreakPill keeps
   its name (recordResult and route call it) but now just refreshes the
   dropdown's contents if it happens to be open, so a just-finished
   game is reflected the moment the dropdown is reopened — the content
   is also rebuilt from scratch on every open. */
let heatOpen = false, acctOpen = false;
function renderHeatDropdown() {
  const dd = $("#heatDropdown");
  if (dd) dd.innerHTML = heatDropdownHTML(todayKey());
}
function renderAcctDropdown() {
  const dd = $("#acctDropdown");
  if (dd) dd.innerHTML = accountDropdownHTML();
}
/* The backdrop only ever displays at <=600px (see the .pop-backdrop
   section of style.css), where the popouts are centred modals; the
   class toggling here is viewport-independent and harmless on
   desktop, where the CSS keeps it display:none. */
function syncPopBackdrop() {
  const bd = $("#popBackdrop");
  if (bd) bd.classList.toggle("hidden", !(heatOpen || acctOpen));
}
function setHeatOpen(open) {
  const dd = $("#heatDropdown"), btn = $("#heatBtn");
  if (!dd || !btn) return;
  if (open) setAcctOpen(false); // one popout at a time
  heatOpen = !!open;
  if (heatOpen) renderHeatDropdown();
  dd.classList.toggle("hidden", !heatOpen);
  btn.setAttribute("aria-expanded", String(heatOpen));
  syncPopBackdrop();
}
function setAcctOpen(open) {
  const dd = $("#acctDropdown"), btn = $("#acctBtn");
  if (!dd || !btn) return;
  if (open) setHeatOpen(false); // one popout at a time
  acctOpen = !!open;
  if (acctOpen) renderAcctDropdown();
  dd.classList.toggle("hidden", !acctOpen);
  btn.setAttribute("aria-expanded", String(acctOpen));
  syncPopBackdrop();
}
function closePopouts() { setHeatOpen(false); setAcctOpen(false); }
function renderStreakPill() { if (heatOpen) renderHeatDropdown(); if (acctOpen) renderAcctDropdown(); }

/* ---------- account (Phase 1.5: real Firebase accounts) ----------
   isSignedIn() remains the single seam the rest of the app reads.
   The Firebase block below keeps window.__cbSignedIn /
   window.__cbProfile in sync with the real auth state
   (onAuthStateChanged), so every render branch built in Phase 1
   lights up unchanged. Manual test seam (used by the e2e suite):
   window.__cbSignedIn = true forces the signed-in branch, with
   optional window.__cbProfile = { name, email, photo }. If Firebase
   never loads (offline, CDN blocked), the seam simply stays in
   guest mode and the whole app runs locally, exactly as in Phase 1. */
function isSignedIn() { return window.__cbSignedIn === true; }
function accountProfile() {
  const p = window.__cbProfile || {};
  return { name: p.name || "Ball Knower", email: p.email || "player@example.com", photo: p.photo || "" };
}
/* Stripe Customer Portal login link (live 1 Jan 2027): signed-in
   premium members manage or cancel their subscription here. Public
   shareable link, not a secret — source of truth PAYMENTS_LIVE.md. */
const CUSTOMER_PORTAL_URL = "https://billing.stripe.com/p/login/00w7sK9mCapl6W9fXZc3m00";
function accountDropdownHTML() {
  const bp = loadBP();
  /* The popout's achievements stat counts ALL tiers: unlocked
     achievements across Guest + Account + Premium over the full
     catalogue (12 + 8 + 15 = 35). One number, consistent with the
     stored ledger no matter which tier an unlock came from.
     Documented in BUILD_LOG (combined build). */
  const achCount = ALL_ACHIEVEMENTS.filter(a => bp.achievements[a.id]).length;
  const best = Math.max(0, ...GAMES.map(g => effectiveStreak(g.id)));
  const stats = `<div class="acct-stats">
      <div class="acct-stat"><b>${countSolves()}</b><span>solves</span></div>
      <div class="acct-stat"><b>${achCount}/${ALL_ACHIEVEMENTS.length}</b><span>achievements</span></div>
      <div class="acct-stat"><b>${best}</b><span>best streak</span></div>
      <div class="acct-stat"><b>${bp.totalEarned}</b><span>BP earned</span></div>
    </div>`;
  const links = `<nav class="acct-links">
      ${isSignedIn() ? `<a class="acct-row" href="#/inventory"><span aria-hidden="true">🎒</span> Inventory</a>` : ""}
      <a class="acct-row" href="#/achievements"><span aria-hidden="true">🏆</span> My Achievements</a>
      <a class="acct-row" href="#/store"><span aria-hidden="true">🛒</span> Store</a>
      <a class="acct-row" href="#/premium"><span aria-hidden="true">⭐</span> Premium</a>
      <a class="acct-row" href="#/archive"><span aria-hidden="true">🗂️</span> Archive</a>
      <a class="acct-row" href="#/about"><span aria-hidden="true">ℹ️</span> About</a>
      <a class="acct-row" href="#/privacy"><span aria-hidden="true">🔒</span> Privacy</a>
    </nav>`;
  if (isSignedIn()) {
    const p = accountProfile();
    return `<button type="button" class="pop-x" data-close-popouts aria-label="Close">✕</button><div class="acct-head">
        ${avatarHTML("acct-avatar-lg")}
        <div class="acct-id"><div class="acct-name">${esc(p.name)}</div><div class="acct-email">${esc(p.email)}</div>
        <div class="acct-bp">🪙 ${bp.balance} BP</div>${isPremium() ? `<div class="acct-bp acct-premium">⭐ Premium — via ${esc(premiumSourceLabel())}</div>` : ""}</div>
      </div>
      ${stats}
      ${links}
      <a class="acct-row" href="${CUSTOMER_PORTAL_URL}" target="_blank" rel="noopener"><span aria-hidden="true">💳</span> Manage subscription</a>
      <button type="button" class="acct-row acct-logout"><span aria-hidden="true">🚪</span> Log out</button>`;
  }
  return `<button type="button" class="pop-x" data-close-popouts aria-label="Close">✕</button><div class="acct-head">
      ${avatarHTML("acct-avatar-lg")}
      <div class="acct-id"><div class="acct-name">Guest Player</div>
      <div class="acct-bp">🪙 ${bp.balance} BP</div>${isPremium() ? `<div class="acct-bp acct-premium">⭐ Premium — via ${esc(premiumSourceLabel())}</div>` : ""}</div>
    </div>
    <div class="acct-actions">
      <button type="button" class="btn acct-signin">Sign in</button>
      <button type="button" class="btn ghost acct-create">Create account</button>
    </div>
    <p class="small acct-note">Sign in with Google to save your points, streaks and premium across devices. Guests play free, but their BP balance is capped at ${GUEST_BP_CAP}.</p>
    ${stats}
    ${links}`;
}
/* ================= PAYMENTS (Phase 2 — Stripe Payment Links) =================
   LIVE since 31 Dec 2026: the five Payment Link URLs below are the
   real ones from the live Stripe account (PAYMENTS_LIVE.md). If a
   slot ever reads "PAYMENT_LINK_NOT_SET", its buttons keep the
   old disabled "Coming at launch" behaviour — nothing links
   nowhere. Signed-in buyers are sent to the link with
   ?client_reference_id=<Firebase uid>&prefilled_email=<email>
   appended; the webhook worker (../worker/) reads
   client_reference_id to credit the right account. Guests never
   reach a link: they are routed to sign-in first, so a payment can
   never land on nobody's account. Prices (POINTS_DESIGN.md,
   locked): Premium US$2.99/mo / US$19.99/yr; packs 500 BP $2.99 ·
   1,200 BP $5.99 · 3,000 BP $11.99, all USD. */
const PAYMENTS = {
  PREMIUM_MONTHLY: "https://buy.stripe.com/00w7sK9mCapl6W9fXZc3m00",
  PREMIUM_YEARLY: "https://buy.stripe.com/eVq8wO6aq551dkx135c3m01",
  PACK_500: "https://buy.stripe.com/aFa4gydCSfJF4O18vxc3m02",
  PACK_1200: "https://buy.stripe.com/00wbJ0fL0apl1BP7rtc3m03",
  PACK_3000: "https://buy.stripe.com/6oU00igP40OL80d7rtc3m04"
};
window.PAYMENTS = PAYMENTS; // e2e seam: tests swap in dummy links to exercise the wiring
function paymentLink(key) {
  const u = PAYMENTS[key];
  return (typeof u === "string" && u && u !== "PAYMENT_LINK_NOT_SET") ? u : null;
}
function paymentUrl(key) {
  const base = paymentLink(key);
  if (!base) return null;
  const uid = (typeof cbUser !== "undefined" && cbUser && cbUser.uid) || "";
  const email = (window.__cbProfile && window.__cbProfile.email) || "";
  const sep = base.indexOf("?") >= 0 ? "&" : "?";
  return base + sep + "client_reference_id=" + encodeURIComponent(uid) + "&prefilled_email=" + encodeURIComponent(email);
}
/* The buy control for one PAYMENTS slot, in three states:
   link unset → disabled "Coming at launch"; signed in → a real
   anchor carrying uid+email; guest → a button that routes to
   sign-in, with the reason printed under it. */
function payControlHTML(key, label) {
  if (!paymentLink(key)) return `<button type="button" class="btn" disabled>Coming at launch</button>`;
  if (isSignedIn()) return `<a class="btn" href="${esc(paymentUrl(key))}">${label}</a>`;
  return `<button type="button" class="btn" data-pay-signin="${key}">${label}</button>`;
}
function payGuestNoteHTML(key, what) {
  if (!paymentLink(key) || isSignedIn()) return "";
  return `<p class="small">Sign in first so your ${what || "premium lands"} on your account.</p>`;
}
function wirePaySigninButtons() {
  $$("[data-pay-signin]").forEach(btn => btn.addEventListener("click", () => {
    if (typeof cbAuth !== "undefined" && cbAuth) cbSignIn();
    else setAcctOpen(true); // no Firebase (offline): the popout carries the sign-in buttons
  }));
}

/* ---------- premium state (Phase 2 merge) ----------
   Three sources, in priority order:
   · "stripe" — the cloud doc's premium field, written ONLY by the
     Stripe webhook worker (../worker/). CASH premium: includes
     the +50% BP boost.
   · "bp" — BP-redeemed premium, stored locally in the BP store
     (bp.premium.until, set by the 3,000 BP redemption path).
     Premium benefits apply, but NOT the +50% boost (design doc).
   · "preview" — the ?premium=1 simulation from Phase 1; counts as
     cash premium, exactly as it always has.
   isPremium() = any source active. premiumBoostActive() = the
   narrower cash-only test the earn engine must use. */
let cbCloudPremium = null; // { active, source, since } adopted from the cloud doc; worker-owned, never written by the client
function premiumState() {
  if (cbCloudPremium && cbCloudPremium.active) return { active: true, source: "stripe" };
  const bp = loadBP();
  if (bp.premium && bp.premium.until > Date.now()) return { active: true, source: bp.premium.source || "bp" };
  const q = (location.hash.split("?")[1] || "") + "&" + (location.search || "");
  if (new URLSearchParams(q).get("premium") === "1") return { active: true, source: "preview" };
  return { active: false, source: null };
}
function isPremium() { return premiumState().active; }
function premiumBoostActive() { const s = premiumState(); return s.active && s.source !== "bp"; }
function premiumSourceLabel() {
  const s = premiumState();
  return s.source === "stripe" ? "Stripe" : s.source === "bp" ? "Ball Points" : s.source === "preview" ? "Preview" : null;
}

/* ================= FIREBASE ACCOUNTS (Phase 1.5) =================
   Real accounts via Firebase Auth (Google sign-in) + Firestore
   cloud saves, per POINTS_DESIGN.md Phase 1.5 item 11 and loophole
   1d. The web config below is a public client identifier (it ships
   in every visitor's page source); security lives in the Firestore
   rules (users/{uid} self-only) and Firebase Auth, not in hiding it.
   FAILURE MODE IS GUEST MODE: if the compat SDKs fail to load
   (offline, CDN blocked, jsdom tests) cbAuth stays null, every
   function below no-ops, and the app runs fully on local storage.
   TEST SEAM: if window.__cbFirebase = { auth, db } exists (the e2e
   suite's in-memory fake), it is used instead of the real SDK and
   must expose the small compat subset used here:
   auth.onAuthStateChanged / signInWithPopup / signInWithRedirect /
   signOut / currentUser, db.collection("users").doc(uid) with
   get / set / delete, db.collection("stats").doc(dateKey).set for
   the anonymous play counters, and FieldValue.increment (on the
   fake object itself). window.__cbInitFirebase re-runs the wiring
   so tests can inject the fake after boot. */
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBb79LLcCh3meMT_aAd72sEqnQ9LqHS1ZU",
  authDomain: "checkball-255f7.firebaseapp.com",
  projectId: "checkball-255f7",
  storageBucket: "checkball-255f7.firebasestorage.app",
  messagingSenderId: "454282432742",
  appId: "1:454282432742:web:6ef0487c990ba9c3d46b27"
};
/* Guests (signed out) can hold at most this much BP — design doc
   Phase 1.5: "Guests: BP capped at 200, no premium redemption." */
const GUEST_BP_CAP = 200;
let cbAuth = null, cbDb = null, cbUser = null;
let cbAdoptedUid = null;   // uid whose cloud doc has been merged in; write-through only runs after adoption
let cbSaveTimer = null;
let cbDeleting = false;    // suppresses write-through while an account deletion is in flight

function cbFirebaseInit() {
  try {
    if (window.__cbFirebase && window.__cbFirebase.auth) {
      /* Test seam wins over the real SDK, even if the SDK loaded
         first — the suite injects its fake after boot. */
      if (cbAuth === window.__cbFirebase.auth) return;
      cbAuth = window.__cbFirebase.auth;
      cbDb = window.__cbFirebase.db || null;
    } else if (window.firebase && firebase.initializeApp && firebase.auth) {
      if (cbAuth) return;
      if (!firebase.apps || !firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
      cbAuth = firebase.auth();
      cbDb = firebase.firestore ? firebase.firestore() : null;
    }
    if (cbAuth && cbAuth.onAuthStateChanged) cbAuth.onAuthStateChanged(cbOnAuthState);
  } catch (e) { cbAuth = null; cbDb = null; }
}
window.__cbInitFirebase = cbFirebaseInit;

function cbUserDoc() {
  if (!cbDb || !cbUser) return null;
  try { return cbDb.collection("users").doc(cbUser.uid); } catch (e) { return null; }
}

/* ---------- anonymous play counters ----------
   One Firestore doc per day in the "stats" collection (doc id =
   the visitor's LOCAL date, todayKey()), holding ten increment
   fields: <game>_starts / <game>_finishes for sc, ntg, twin, ru,
   tree. A start fires once per puzzle attempt, from setPlay — the
   first interaction write of a play entry; a finish fires once when
   an entry first lands finished. No account, uid or device info is
   attached: the write is a bare FieldValue.increment on the day
   doc, for guests and signed-in players alike. FIRE-AND-FORGET:
   every failure (SDK absent, offline, rules not yet live) is
   swallowed — counting must never block or break a game. */
const STAT_PREFIX = { shotchart: "sc", "shotchart-hard": "sc", thatgame: "ntg", "twin-mc": "twin", "twin-hard": "twin", runnerup: "ru", tree: "tree" };
function cbStatIncrement() {
  try {
    /* Test seam first (it wins over the real SDK in cbFirebaseInit
       too); in production __cbFirebase never exists. */
    if (window.__cbFirebase && window.__cbFirebase.FieldValue) return window.__cbFirebase.FieldValue.increment(1);
    if (window.firebase && firebase.firestore && firebase.firestore.FieldValue) return firebase.firestore.FieldValue.increment(1);
  } catch (e) {}
  return null;
}
function cbCountPlay(prefix, kind) {
  try {
    if (!cbDb) return;
    const inc = cbStatIncrement();
    if (!inc) return;
    const data = {};
    data[prefix + "_" + kind] = inc;
    const p = cbDb.collection("stats").doc(todayKey()).set(data, { merge: true });
    if (p && p.catch) p.catch(() => {});
  } catch (e) {}
}
/* Stat Twin writes BOTH mode entries on every save (and merely
   switching mode tabs saves two blank entries), so a twin "start"
   needs evidence of actual play in the entry, not just existence. */
function twinPlayStarted(p) {
  return !!(p && (p.finished || p.pickedCand != null || p.pickedIdx != null || p.wrongPick != null ||
    (p.elim && p.elim.length) || (p.hardHints | 0) > 0 || (p.hintsUsed | 0) > 0 ||
    (p.revivesUsed | 0) > 0 || p.revivePending));
}

function cbOnAuthState(user) {
  cbUser = user || null;
  if (user) {
    window.__cbSignedIn = true;
    window.__cbProfile = { name: user.displayName || "", email: user.email || "", photo: user.photoURL || "" };
    renderAccountAvatar();
    renderBPPill();
    /* First signed-in load stamps bp.account.since inside
       checkAchievements (the account tier's member-age clock) —
       called explicitly here so it happens at sign-in, not at the
       next puzzle finish. */
    checkAchievements();
    cbCloudAdopt();
  } else {
    window.__cbSignedIn = false;
    delete window.__cbProfile;
    cbAdoptedUid = null;
    cbCloudPremium = null; // Stripe premium belongs to the signed-in account; never leaks into guest play
    renderAccountAvatar();
    if (acctOpen) renderAcctDropdown();
  }
}

function cbSignIn() {
  if (!cbAuth) return;
  let provider = { providerId: "google.com" };
  try {
    if (window.firebase && firebase.auth && firebase.auth.GoogleAuthProvider) provider = new firebase.auth.GoogleAuthProvider();
  } catch (e) {}
  try {
    const p = cbAuth.signInWithPopup(provider);
    if (p && p.catch) p.catch(() => { try { cbAuth.signInWithRedirect(provider); } catch (e) {} });
  } catch (e) {
    try { cbAuth.signInWithRedirect(provider); } catch (e2) {}
  }
}

function cbSignOut() {
  if (cbAuth) {
    try { const p = cbAuth.signOut(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
  }
  /* The seam is cleared immediately (not only when the auth listener
     fires) so the popout flips to the guest branch on the same tap —
     and so the Phase 1 stub-seam logout path keeps working when no
     Firebase is wired at all. */
  window.__cbSignedIn = false;
  delete window.__cbProfile;
  cbUser = null;
  renderAcctDropdown();
}

/* ---------- cloud sync ----------
   The cloud doc users/{uid} holds the full BP store and the game-
   state stores as JSON-shaped fields: { bp, state, hints, revives,
   updatedAt }. Local storage remains the working copy and the
   offline cache; the cloud is the cross-device master for signed-in
   players. Phase 2 adds ONE more field the client never writes:
   premium (+ stripeCustomerId / stripeSubscriptionId), owned by
   the Stripe webhook worker — client saves use merge so they can
   never clobber it, and adoption reads it into cbCloudPremium.
   MERGE RULE (sign-in adoption): if a cloud doc exists —
   · BP store: the side with the HIGHER balance is the base (ties go
     to the cloud). Ledger maps (awards, bonus, opens, achievements,
     achSeen) are then UNIONED from both sides with cloud entries
     winning key conflicts; cosmetics.owned is unioned; any other
     top-level field missing from the base is filled from the other
     side.
   · Play state: games and plays are unioned per key. A play entry
     present on both sides resolves to the cloud's, EXCEPT a local
     FINISHED play beats a cloud unfinished one (a just-finished
     game is never un-finished by a stale cloud copy); a game entry
     present on both sides resolves to whichever holds the more
     recent result, ties to the cloud.
   · Hints wallet and premium-revive map: the cloud's copy when the
     doc carries one, otherwise the local copy.
   If no cloud doc exists, local state is uploaded as-is. Either way
   the merged state is written back locally, re-uploaded once, and
   write-through takes over from there. */
function cbParseLS(key) {
  try { const v = JSON.parse(localStorage.getItem(key)); return (v && typeof v === "object") ? v : null; } catch (e) { return null; }
}
function cbCloudSnapshot() {
  return {
    bp: loadBP(),
    state: loadState(),
    hints: cbParseLS(WKEY),
    revives: cbParseLS(RKEY),
    updatedAt: Date.now()
  };
}
function cbMergeBP(localBP, cloudBP) {
  if (!cloudBP || typeof cloudBP !== "object") return localBP;
  const base = (cloudBP.balance || 0) >= (localBP.balance || 0) ? cloudBP : localBP;
  const other = base === cloudBP ? localBP : cloudBP;
  const merged = JSON.parse(JSON.stringify(base));
  for (const k of Object.keys(other)) if (merged[k] == null) merged[k] = other[k];
  for (const k of ["awards", "bonus", "opens", "achievements", "achSeen"]) {
    merged[k] = Object.assign({}, (localBP && localBP[k]) || {}, (cloudBP && cloudBP[k]) || {});
  }
  const owned = new Set([...(((base.cosmetics || {}).owned) || []), ...(((other.cosmetics || {}).owned) || [])]);
  merged.cosmetics = Object.assign({}, other.cosmetics || {}, base.cosmetics || {});
  merged.cosmetics.owned = [...owned];
  merged.cosmetics.equipped = Object.assign({}, ((other.cosmetics || {}).equipped) || {}, ((base.cosmetics || {}).equipped) || {});
  return merged;
}
function cbLatestResultAt(g) {
  let at = 0;
  for (const r of Object.values((g && g.results) || {})) if (r && r.at > at) at = r.at;
  return at;
}
function cbMergeState(localS, cloudS) {
  if (!cloudS || typeof cloudS !== "object") return localS;
  const merged = JSON.parse(JSON.stringify(localS || { games: {} }));
  merged.games = merged.games || {};
  for (const [id, cg] of Object.entries(cloudS.games || {})) {
    const lg = merged.games[id];
    if (!lg || cbLatestResultAt(cg) >= cbLatestResultAt(lg)) merged.games[id] = cg;
  }
  merged.plays = merged.plays || {};
  for (const [k, cp] of Object.entries(cloudS.plays || {})) {
    const lp = merged.plays[k];
    if (!lp) merged.plays[k] = cp;
    else if (!(lp.finished && !(cp && cp.finished))) merged.plays[k] = cp;
  }
  return merged;
}
async function cbCloudAdopt() {
  const uid = cbUser && cbUser.uid;
  if (!uid) return;
  if (!cbDb) { cbAdoptedUid = uid; return; }
  try {
    const doc = cbUserDoc();
    const snap = doc ? await doc.get() : null;
    if (snap && snap.exists) {
      const cloud = snap.data() || {};
      /* The premium field is worker-owned (the Stripe webhook is
         the only writer); the client adopts it verbatim into
         cbCloudPremium, where premiumState() reads it. It is
         deliberately NOT part of cbCloudSnapshot: write-through
         saves with merge, so the worker's field is never
         overwritten by a client save. */
      cbCloudPremium = (cloud.premium && typeof cloud.premium === "object") ? cloud.premium : null;
      const mergedBP = cbMergeBP(loadBP(), cloud.bp);
      localStorage.setItem(BPKEY, JSON.stringify(mergedBP));
      saveBP(loadBP()); // normalise through the usual defaults-merge + mirrors
      const mergedState = cbMergeState(loadState(), cloud.state);
      localStorage.setItem(SKEY, JSON.stringify(mergedState));
      if (cloud.hints) localStorage.setItem(WKEY, JSON.stringify(cloud.hints));
      else if (cbParseLS(WKEY)) { /* keep local wallet */ }
      if (cloud.revives) localStorage.setItem(RKEY, JSON.stringify(cloud.revives));
      saveState(loadState()); // refresh mirrors with the merged state
    }
  } catch (e) { /* cloud unreachable: keep playing on local state */ }
  cbAdoptedUid = uid;
  cbCloudSaveNow();
  renderBPPill();
  renderHintPill();
  renderStreakPill();
  route();
}
/* Write-through: debounced save of the full snapshot after any
   state change. Hooked into mirrorWrite() (which saveState, saveBP,
   the hint wallet and the freeze/revive consumers all funnel
   through) plus usePremiumRevive, which writes its own key. Only
   runs for a signed-in user whose adoption has completed, so a
   pre-merge local state can never overwrite the cloud copy. */
function cbCloudScheduleSave() {
  if (cbDeleting || !cbUser || !cbDb || cbAdoptedUid !== cbUser.uid) return;
  if (cbSaveTimer) clearTimeout(cbSaveTimer);
  cbSaveTimer = setTimeout(cbCloudSaveNow, 800);
}
function cbCloudSaveNow() {
  if (!cbUser || !cbDb) return Promise.resolve();
  const doc = cbUserDoc();
  if (!doc) return Promise.resolve();
  try {
    /* merge: true — the snapshot carries only client-owned fields
       (bp, state, hints, revives, updatedAt). A top-level merge
       replaces exactly those fields and leaves the worker-owned
       premium field (and the Stripe ids the worker stores) intact. */
    const p = doc.set(cbCloudSnapshot(), { merge: true });
    return (p && p.catch) ? p.catch(() => {}) : Promise.resolve();
  } catch (e) {
    try { const p2 = doc.set(cbCloudSnapshot()); return (p2 && p2.catch) ? p2.catch(() => {}) : Promise.resolve(); }
    catch (e2) { return Promise.resolve(); }
  }
}

/* ---------- delete my account ----------
   Order matters: the Firestore data doc is deleted FIRST, then the
   local CheckBall state is cleared, then the Firebase Auth user is
   deleted, then sign-out (a no-op once the user is gone). The Auth
   user is never deleted before the data doc, so a failed auth
   deletion can't orphan cloud data. If Firebase demands a recent
   login for the auth deletion, the player is told to sign in again
   and tap Delete again — the doc/local steps are already done and
   safely repeat. */
function cbClearLocalState() {
  try {
    localStorage.removeItem(SKEY);
    localStorage.removeItem(BPKEY);
    localStorage.removeItem(WKEY);
    localStorage.removeItem(RKEY);
  } catch (e) {}
  try { document.cookie = "checkball_mirror=; max-age=0; path=/; SameSite=Lax"; } catch (e) {}
  try {
    if ("indexedDB" in window) {
      const req = indexedDB.open("checkball_mirror", 1);
      req.onsuccess = () => { try { req.result.transaction("kv", "readwrite").objectStore("kv").delete("mirror"); } catch (e) {} };
    }
  } catch (e) {}
}
async function cbDeleteAccount() {
  if (!cbUser) return;
  const user = cbUser;
  cbDeleting = true;
  try { const doc = cbUserDoc(); if (doc) await doc.delete(); } catch (e) {}
  cbClearLocalState();
  let recentLogin = false;
  try { await user.delete(); }
  catch (e) { if (e && e.code === "auth/requires-recent-login") recentLogin = true; }
  try { if (cbAuth) await cbAuth.signOut(); } catch (e) {}
  cbUser = null;
  cbAdoptedUid = null;
  cbCloudPremium = null;
  window.__cbSignedIn = false;
  delete window.__cbProfile;
  cbDeleting = false;
  closePopouts();
  renderAccountAvatar();
  renderBPPill();
  renderHintPill();
  if (recentLogin) {
    showModal(`<h3 style="margin-top:0">One more step</h3>
      <p class="small">Your CheckBall data has been deleted, but Firebase needs a fresh sign-in before it will delete the login itself. Sign in again to confirm deletion, then tap Delete again.</p>
      <button class="btn" onclick="hideModal()">OK</button>`);
  } else {
    location.hash = "#/";
    route();
  }
}
function cbConfirmDelete() {
  showModal(`<h3 style="margin-top:0">Delete your account?</h3>
    <p class="small">This permanently deletes your CheckBall cloud save (Ball Points, streaks, results, cosmetics) and your sign-in. Local data on this device is cleared too. This can't be undone.</p>
    <div class="row-flex"><button type="button" class="btn" id="cbDeleteConfirm">Yes, delete my account</button>
    <button type="button" class="btn ghost" onclick="hideModal()">Cancel</button></div>`);
  const btn = document.getElementById("cbDeleteConfirm");
  if (btn) btn.addEventListener("click", () => { hideModal(); cbDeleteAccount(); });
}

/* Premium-by-BP redemption gate (design doc Phase 1.5/2): redeeming
   3,000 BP for 30 days of Premium REQUIRES being signed in —
   guests can't redeem at any balance. The redemption itself stays
   behind the Premium page's "Coming at launch" UI until Stripe
   lands (Phase 2); this gate is the rule the redemption path must
   check, and it is enforced here from the moment accounts exist. */
function canRedeemPremiumBP() {
  if (!isSignedIn()) return false;
  return loadBP().balance >= 3000;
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
  return { v: 1, balance: 0, totalEarned: 0, totalSpent: 0, awards: {}, bonus: {}, opens: {},
    achievements: {}, achSeen: {},
    perks: { freezes: 0, reviveCredits: 0, archivePassDate: null },
    /* Combined build (Premium Store + 3-tier achievements):
       buffs — premium-store buff state (doubleUntil = epoch ms the
       Double Points pass runs to; lastBuy = per-buff purchase stamps
       driving the 7d/14d cooldowns). stats.premStoreBuys counts
       premium-store transactions (buys + free claims). account.since
       = when the signed-in seam was first seen on (member-age
       achievements measure from it). totalSpent feeds the premium
       "Big Spender" achievement; it only counts BP spent from this
       build forward (older saves start at 0 — documented in the log). */
    buffs: { doubleUntil: 0, lastBuy: {} },
    stats: { premStoreBuys: 0 },
    account: { since: 0 },
    /* BP-redeemed Premium (Phase 2): until = epoch ms the redeemed
       month runs to, source = "bp". Set by the 3,000 BP redemption
       path; premiumState() reads it. Cash (Stripe) premium does NOT
       live here — it lives in the cloud doc's worker-owned premium
       field and reaches the client as cbCloudPremium. */
    premium: { until: 0, source: null },
    cosmetics: { owned: [], equipped: { theme: null, share: null, flame: null, court: null, pic: null, frame: null } } };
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
  bp.buffs = Object.assign({}, d.buffs, bp.buffs || {});
  bp.buffs.lastBuy = Object.assign({}, (bp.buffs || {}).lastBuy || {});
  bp.stats = Object.assign({}, d.stats, bp.stats || {});
  bp.account = Object.assign({}, d.account, bp.account || {});
  bp.premium = Object.assign({}, d.premium, bp.premium || {});
  bp.cosmetics = Object.assign({}, d.cosmetics, bp.cosmetics || {});
  bp.cosmetics.equipped = Object.assign({}, d.cosmetics.equipped, (bp.cosmetics || {}).equipped || {});
  return bp;
}
function saveBP(bp) { localStorage.setItem(BPKEY, JSON.stringify(bp)); mirrorWrite(); }
function renderBPPill() { const el = $("#bpTotal"); if (el) el.textContent = loadBP().balance; if (acctOpen) renderAcctDropdown(); }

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
  /* Phase 1.5 write-through: every save path in the app funnels
     through this mirror write, so it doubles as the cloud-sync
     trigger (debounced inside; no-ops for guests / pre-adoption). */
  cbCloudScheduleSave();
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
   → × 1.5 premium boost (CASH premium only: Stripe or the
   ?premium=1 preview simulation. BP-redeemed premium is active
   premium WITHOUT the boost — premiumBoostActive() makes the
   split, and the record's cashPremium flag carries which kind
   paid). Rounded to whole BP, minimum 1 whenever the base is
   positive.
   ARCHIVE RATE (economy rebalance, 31 Dec 2026): a play whose puzzle
   date is in the past pays a flat 25% of the adjusted base instead —
   floor(base × 0.25) after the gate/revive adjustments, with NO hard
   bonus, NO streak multiplier, NO premium boost and NO double-points
   buff. Archive play was the economy's biggest faucet (the whole
   back catalogue at full daily rates); a quarter-rate keeps it worth
   doing without letting it out-earn today's games. The record
   carries archive: true and neutral multiplier fields. */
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
  const archive = date < todayKey();
  const prem = premiumBoostActive();
  let hardMult = null, sm = 1, pm = 1, dbl = 1, amt;
  if (archive) {
    amt = base > 0 ? Math.floor(base * 0.25) : 0;
  } else {
    /* HARD bonus (owner tweak, 30 Dec 2026): Runner-Up is marked HARD,
       so its base is multiplied by opts.hardMult (1.1) BEFORE the streak
       and premium multipliers; the final award rounds as usual. The
       speed gate overrides the bonus entirely (a gated run pays the
       gate minimum — 0 for Runner-Up — with no hard component). */
    hardMult = (!gated && opts.hardMult && base > 0) ? opts.hardMult : null;
    const effBase = hardMult ? base * hardMult : base;
    sm = streakMultOf(effectiveStreak(opts.streakId || gameId));
    pm = prem ? 1.5 : 1;
    /* Double Points Day Pass (Premium Store buff): while its 24h
       window is live, every puzzle award is doubled — applied AFTER
       the streak and premium multipliers, on the gated/revived base
       alike (the pass doubles whatever the run earned). The flat
       all-daily bonus and achievement grants are NOT puzzle awards
       and are never doubled. */
    dbl = (bp.buffs && bp.buffs.doubleUntil > Date.now()) ? 2 : 1;
    amt = base > 0 ? Math.max(1, Math.round(effBase * sm * pm * dbl)) : 0;
  }
  /* GUEST CAP (Phase 1.5, design doc loophole 1d): while signed out,
     an award can only credit what fits under GUEST_BP_CAP — the run
     still records, at the reduced amount, with guestCap flagged so
     the result line can say why. Signed-in players have no cap. */
  let guestCapped = false;
  if (!isSignedIn() && amt > 0) {
    const room = Math.max(0, GUEST_BP_CAP - (bp.balance || 0));
    if (amt > room) { amt = room; guestCapped = true; }
  }
  const rec = { bp: amt, base, hardMult, streakMult: Math.round(sm * 100) / 100, premMult: pm, dblMult: dbl, revived, speedGated: gated, cashPremium: prem, archive, guestCap: guestCapped, at: Date.now() };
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
  if (!rec || (rec.bp <= 0 && !rec.speedGated && !rec.guestCap && !(rec.archive && rec.base > 0))) return "";
  /* Archive plays show the flat archive rate, not a multiplier
     breakdown (none applied — economy rebalance, 31 Dec 2026). */
  let line = rec.archive
    ? `+${rec.bp} BP <span class="bp-detail">(archive rate)</span>`
    : `+${rec.bp} BP <span class="bp-detail">(base ${rec.base}${rec.hardMult ? ` × hard ${rec.hardMult}` : ""} × streak ${rec.streakMult.toFixed(1)}${rec.premMult > 1 ? " × premium 1.5" : ""}${rec.dblMult > 1 ? " × double 2.0" : ""})</span>`;
  if (rec.revived) line += `<br><span class="bp-detail">Revive used — points halved.</span>`;
  if (rec.speedGated) line += `<br><span class="bp-detail">Solved very fast — minimum points awarded.</span>`;
  if (rec.guestCap) line += `<br><span class="bp-detail">Guest cap ${GUEST_BP_CAP} BP — sign in for the full economy.</span>`;
  return `<p class="sub bp-line">🪙 ${line}</p>`;
}
function bpShareLine(gameId, date) {
  const rec = bpAwardFor(gameId, date);
  return rec && rec.bp > 0 ? `\nBP earned: ${rec.bp}` : "";
}
/* All-daily-games bonus: +30 BP (was 50 — economy rebalance,
   31 Dec 2026), once per date, the first time every daily game is
   finished for that date (Trade Tree joins the set on Tuesdays only;
   Shot Chart counts its Easy mode). Flat 30 — no multipliers, no
   revive halving. TODAY ONLY: the bonus is a daily-completion prize,
   so a past date assembled later through archive play never earns
   it (archive results never count toward the bonus). */
function dailyFinished(id, date) {
  if (id === "twin") {
    /* Twin play state is per mode since the MC/Hard split — a finish
       in either mode (or a pre-split shared entry) counts. */
    for (const k of ["twin-mc", "twin-hard", "twin"]) {
      const p = getPlay(k, date);
      if (p && p.finished) return true;
    }
    return !!gameState("twin").results[date];
  }
  const p = getPlay(id, date);
  if (p && p.finished) return true;
  return !!gameState(id).results[date];
}
function checkDailyBonus(date) {
  if (date !== todayKey()) return;
  const bp = loadBP();
  if (bp.bonus[date]) return;
  const ids = ["shotchart", "thatgame", "twin", "runnerup"];
  if (isTuesdayKey(date)) ids.push("tree");
  if (!ids.every(id => dailyFinished(id, date))) return;
  /* Guest cap applies to the bonus too: credit what fits; if
     nothing fits, leave the day unclaimed so a player who signs in
     later the same day can still earn it in full. */
  let amt = 30;
  if (!isSignedIn()) {
    amt = Math.min(amt, Math.max(0, GUEST_BP_CAP - (bp.balance || 0)));
    if (amt <= 0) return;
  }
  bp.bonus[date] = 1;
  bp.balance += amt; bp.totalEarned += amt;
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
/* ---------- achievement stat helpers (3-tier expansion) ----------
   All read the existing play/streak/BP state — no new tracking,
   except where noted in the log (archive solves use the setPlay
   `arc` flag; BP spent / premium-store buys are counters that only
   exist from this build forward). */
function wonGame(id) {
  const s = loadState();
  if (s.plays) for (const [k, p] of Object.entries(s.plays)) if (k.startsWith(id + ":") && p && p.finished && p.won) return true;
  const g = (s.games || {})[id];
  if (g && g.results) for (const r of Object.values(g.results)) if (r && r.won) return true;
  return false;
}
function maxStoredStreak() {
  const s = loadState();
  return Math.max(0, ...Object.values(s.games || {}).map(g => g.streak || 0));
}
function countPlaysWhere(prefix, pred) {
  const s = loadState();
  let n = 0;
  if (s.plays) for (const [k, p] of Object.entries(s.plays)) if (k.startsWith(prefix) && p && pred(p)) n++;
  return n;
}
const countPerfectHard = () => countPlaysWhere("shotchart-hard:", p => p.finished && (p.score || 0) >= 100);
const countTwinHardWins = () => countPlaysWhere("twin-hard:", p => p.finished && p.won);
const countRUPerfect = () => countPlaysWhere("runnerup:", p => p.finished && p.won2 && p.won3);
const countArchiveSolves = () => countPlaysWhere("", p => p.arc && p.finished && p.won);
function countRevivesUsed() {
  const s = loadState();
  let n = 0;
  if (s.plays) for (const p of Object.values(s.plays)) if (p) n += (p.revivesUsed || 0) + (p.refills || 0);
  return n;
}
function wonOn(id, date) {
  if (id === "twin") {
    for (const k of ["twin-mc", "twin-hard", "twin"]) { const p = getPlay(k, date); if (p && p.finished && p.won) return true; }
    const r = gameState("twin").results[date];
    return !!(r && r.won);
  }
  const p = getPlay(id, date);
  if (p && p.finished && p.won) return true;
  const r = gameState(id).results[date];
  return !!(r && r.won);
}
/* Perfect Week: the best count of "full house" days (all four daily
   games WON — Trade Tree not required) inside any single Mon–Sun
   week. Simplified from "every puzzle solved 5+ days" to wins-only,
   matching how the daily bonus counts a full day. */
function perfectWeekInfo() {
  const s = loadState();
  const dates = new Set();
  if (s.plays) for (const [k, p] of Object.entries(s.plays)) if (p && p.finished && p.won) dates.add(k.slice(k.lastIndexOf(":") + 1));
  for (const g of Object.values(s.games || {})) for (const [d, r] of Object.entries(g.results || {})) if (r && r.won) dates.add(d);
  const ids = ["shotchart", "thatgame", "twin", "runnerup"];
  const byWeek = {};
  let best = 0;
  for (const d of dates) {
    if (!ids.every(id => wonOn(id, d))) continue;
    const dow = (new Date(d + "T12:00:00").getDay() + 6) % 7; // Mon = 0
    const mon = addDaysKey(d, -dow);
    byWeek[mon] = (byWeek[mon] || 0) + 1;
    if (byWeek[mon] > best) best = byWeek[mon];
  }
  return { best, done: best >= 5 };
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
  { id: "all-daily", name: "First Full House", bp: 25, desc: "Finish every daily game on one day (earns the +30 BP daily bonus too).",
    prog: () => Object.keys(loadBP().bonus).length ? "Done" : "0 / 1 full days", done: () => Object.keys(loadBP().bonus).length >= 1 },
  { id: "solves-25", name: "25 Total Solves", bp: 40, desc: "Win 25 puzzles across all games.",
    prog: () => `${Math.min(countSolves(), 25)} / 25 solves`, done: () => countSolves() >= 25 },
  { id: "first-tree", name: "First Trade Tree", bp: 20, desc: "Complete a Trade Tree on a Tuesday.",
    prog: () => { const s = loadState(); const hit = s.plays && Object.entries(s.plays).some(([k, p]) => k.startsWith("tree:") && p && p.finished); return hit ? "Completed" : "Not yet"; },
    done: () => { const s = loadState(); return !!(s.plays && Object.entries(s.plays).some(([k, p]) => k.startsWith("tree:") && p && p.finished)); } },
  /* Guest tier additions (combined build): the original 6 above are
     unchanged (ids/rewards), these 6 bring the guest tier to 12. */
  { id: "win-thatgame", name: "Called It", bp: 15, desc: "Win a Name That Game puzzle.",
    prog: () => wonGame("thatgame") ? "Done" : "Not yet", done: () => wonGame("thatgame") },
  { id: "win-runnerup", name: "Podium Picker", bp: 15, desc: "Win a Runner-Up puzzle (name who finished second).",
    prog: () => wonGame("runnerup") ? "Done" : "Not yet", done: () => wonGame("runnerup") },
  { id: "win-twin-hard", name: "Hard Twin", bp: 20, desc: "Win Stat Twin in Hard mode (open list).",
    prog: () => wonGame("twin-hard") ? "Done" : "Not yet", done: () => wonGame("twin-hard") },
  { id: "streak-3", name: "Warming Up", bp: 15, desc: "Reach a 3 streak in any one game (3 weeks for Trade Tree).",
    prog: () => `${Math.min(maxStoredStreak(), 3)} / 3`, done: () => maxStoredStreak() >= 3 },
  { id: "solves-50", name: "50 Total Solves", bp: 60, desc: "Win 50 puzzles across all games.",
    prog: () => `${Math.min(countSolves(), 50)} / 50 solves`, done: () => countSolves() >= 50 },
  { id: "earned-500", name: "BP Earner", bp: 30, desc: "Earn 500 BP all-time (puzzle awards, bonuses and achievements all count).",
    prog: () => `${Math.min(loadBP().totalEarned, 500)} / 500 BP`, done: () => loadBP().totalEarned >= 500 },
];
/* ---------- ACCOUNT tier ----------
   Locked until sign-in exists: the whole tier only TRACKS while
   isSignedIn() is true (the Firebase phase flips that seam). Member-
   age achievements measure from bp.account.since, stamped the first
   time checkAchievements sees the signed-in state. Retroactive vs
   forward-only per achievement is documented in BUILD_LOG. */
const ACCOUNT_ACHIEVEMENTS = [
  { id: "acct-signin", name: "Welcome to the Club", bp: 10, desc: "Sign in for the first time.",
    prog: () => loadBP().account.since ? "Done" : "Not yet", done: () => loadBP().account.since > 0 },
  { id: "acct-week", name: "One Week a Member", bp: 25, desc: "Be signed in for 7 days.",
    prog: () => { const s = loadBP().account.since; return s ? `${Math.min(7, Math.floor((Date.now() - s) / 86400000))} / 7 days` : "0 / 7 days"; },
    done: () => { const s = loadBP().account.since; return !!s && Date.now() - s >= 7 * 86400000; } },
  { id: "acct-month", name: "One Month a Member", bp: 50, desc: "Be signed in for 30 days.",
    prog: () => { const s = loadBP().account.since; return s ? `${Math.min(30, Math.floor((Date.now() - s) / 86400000))} / 30 days` : "0 / 30 days"; },
    done: () => { const s = loadBP().account.since; return !!s && Date.now() - s >= 30 * 86400000; } },
  { id: "acct-dressed", name: "Dressed Up", bp: 20, desc: "Equip a profile picture AND a profile frame at the same time.",
    prog: () => { const e = loadBP().cosmetics.equipped; return `${(e.pic ? 1 : 0) + (e.frame ? 1 : 0)} / 2 equipped`; },
    done: () => { const e = loadBP().cosmetics.equipped; return !!e.pic && !!e.frame; } },
  { id: "acct-wardrobe", name: "Full Wardrobe", bp: 40, desc: "Own 5 cosmetics.",
    prog: () => `${Math.min(loadBP().cosmetics.owned.length, 5)} / 5 owned`, done: () => loadBP().cosmetics.owned.length >= 5 },
  { id: "acct-century", name: "Century as a Member", bp: 60, desc: "Reach 100 total solves.",
    prog: () => `${Math.min(countSolves(), 100)} / 100 solves`, done: () => countSolves() >= 100 },
  { id: "acct-banker", name: "BP Banker", bp: 40, desc: "Hold a balance of 1,000 BP at once.",
    prog: () => `${Math.min(loadBP().balance, 1000)} / 1,000 BP`, done: () => loadBP().balance >= 1000 },
  { id: "acct-prepared", name: "Prepared", bp: 20, desc: "Hold 2 Streak Freezes (a full bench).",
    prog: () => `${Math.min(loadBP().perks.freezes, 2)} / 2 held`, done: () => loadBP().perks.freezes >= 2 },
];
/* ---------- PREMIUM tier ----------
   Only TRACKS while Premium is active (isPremium()); conditions read
   the same lifetime stats, so a player who qualifies the moment they
   go Premium unlocks on the next check. Rewards are BP, plus one
   cosmetic grant (frame-champion) that is sold nowhere. */
const PREMIUM_ACHIEVEMENTS = [
  { id: "prem-streak-14", name: "Fortnight Fire", bp: 75, desc: "Reach a 14 streak in any one game.",
    prog: () => `${Math.min(maxStoredStreak(), 14)} / 14`, done: () => maxStoredStreak() >= 14 },
  { id: "prem-streak-30", name: "30-Day Streak", bp: 150, desc: "Reach a 30 streak in any one game (30 weeks for Trade Tree).",
    prog: () => `${Math.min(maxStoredStreak(), 30)} / 30`, done: () => maxStoredStreak() >= 30 },
  { id: "prem-perfect-hard-5", name: "Perfect Hard ×5", bp: 150, desc: "Score 100/100 in Shot Chart Hard five times.",
    prog: () => `${Math.min(countPerfectHard(), 5)} / 5`, done: () => countPerfectHard() >= 5 },
  { id: "prem-full-house-7", name: "Full House ×7", bp: 100, desc: "Finish every daily game on 7 different days.",
    prog: () => `${Math.min(Object.keys(loadBP().bonus).length, 7)} / 7 days`, done: () => Object.keys(loadBP().bonus).length >= 7 },
  { id: "prem-solves-100", name: "100 Total Solves", bp: 100, desc: "Win 100 puzzles across all games.",
    prog: () => `${Math.min(countSolves(), 100)} / 100 solves`, done: () => countSolves() >= 100 },
  { id: "prem-perfect-week", name: "Perfect Week", bp: 200, grant: "frame-champion", desc: "Win every daily game on 5+ days in a single Mon–Sun week. Grants the Champion Ring frame — sold nowhere.",
    prog: () => `${Math.min(perfectWeekInfo().best, 5)} / 5 days`, done: () => perfectWeekInfo().done },
  { id: "prem-earned-5000", name: "High Roller", bp: 150, desc: "Earn 5,000 BP all-time.",
    prog: () => `${Math.min(loadBP().totalEarned, 5000)} / 5,000 BP`, done: () => loadBP().totalEarned >= 5000 },
  { id: "prem-store-buy", name: "Premium Shopper", bp: 50, desc: "Buy or claim anything in the Premium Store.",
    prog: () => loadBP().stats.premStoreBuys ? "Done" : "Not yet", done: () => loadBP().stats.premStoreBuys >= 1 },
  { id: "prem-seasonal", name: "Seasonal Style", bp: 40, desc: "Own the seasonal Frost Court tint.",
    prog: () => loadBP().cosmetics.owned.includes("court-frost") ? "Owned" : "Not yet", done: () => loadBP().cosmetics.owned.includes("court-frost") },
  { id: "prem-revives-10", name: "Second Chances", bp: 60, desc: "Use 10 revives across all games.",
    prog: () => `${Math.min(countRevivesUsed(), 10)} / 10`, done: () => countRevivesUsed() >= 10 },
  { id: "prem-archive-25", name: "Archive Diver", bp: 80, desc: "Win 25 archive puzzles (past dates played from the Archive).",
    prog: () => `${Math.min(countArchiveSolves(), 25)} / 25`, done: () => countArchiveSolves() >= 25 },
  { id: "prem-cosmetics-3", name: "Collector", bp: 50, desc: "Own 3 cosmetics.",
    prog: () => `${Math.min(loadBP().cosmetics.owned.length, 3)} / 3 owned`, done: () => loadBP().cosmetics.owned.length >= 3 },
  { id: "prem-spent-1000", name: "Big Spender", bp: 75, desc: "Spend 1,000 BP in the stores (counted from the Premium Store build onward).",
    prog: () => `${Math.min(loadBP().totalSpent, 1000)} / 1,000 BP`, done: () => loadBP().totalSpent >= 1000 },
  { id: "prem-twin-hard-10", name: "Open Book", bp: 80, desc: "Win Stat Twin Hard mode 10 times.",
    prog: () => `${Math.min(countTwinHardWins(), 10)} / 10 wins`, done: () => countTwinHardWins() >= 10 },
  { id: "prem-ru-perfect-5", name: "Podium Expert", bp: 80, desc: "Nail BOTH the 2nd and 3rd place in Runner-Up, five times.",
    prog: () => `${Math.min(countRUPerfect(), 5)} / 5`, done: () => countRUPerfect() >= 5 },
];
const ALL_ACHIEVEMENTS = [...ACHIEVEMENTS, ...ACCOUNT_ACHIEVEMENTS, ...PREMIUM_ACHIEVEMENTS];
/* Tiered checking: the GUEST tier always tracks. The ACCOUNT tier
   tracks only while signed in (the seam) — the first signed-in check
   stamps bp.account.since, which the member-age achievements measure
   from. The PREMIUM tier tracks only while Premium is active.
   Unlocks are permanent and award once, whichever tier they came
   from; a cosmetic grant (a.grant) is added to owned cosmetics. */
function checkAchievements() {
  let bp = loadBP();
  if (isSignedIn() && !(bp.account && bp.account.since)) {
    bp.account = Object.assign({}, bp.account, { since: Date.now() });
    saveBP(bp);
    bp = loadBP();
  }
  let changed = false;
  const tiers = [
    [ACHIEVEMENTS, true],
    [ACCOUNT_ACHIEVEMENTS, isSignedIn()],
    [PREMIUM_ACHIEVEMENTS, isPremium()],
  ];
  for (const [list, active] of tiers) {
    if (!active) continue;
    for (const a of list) {
      if (!bp.achievements[a.id] && a.done()) {
        /* Guest cap: the unlock is permanent and recorded either
           way, but a signed-out player's BP credit is limited to
           what fits under the cap (the record stores what was
           actually credited). */
        let credit = a.bp || 0;
        if (credit > 0 && !isSignedIn()) credit = Math.min(credit, Math.max(0, GUEST_BP_CAP - (bp.balance || 0)));
        bp.achievements[a.id] = { at: Date.now(), bp: credit };
        if (credit > 0) { bp.balance += credit; bp.totalEarned += credit; }
        if (a.grant && !bp.cosmetics.owned.includes(a.grant)) bp.cosmetics.owned.push(a.grant);
        changed = true;
      }
    }
  }
  if (changed) { saveBP(bp); renderBPPill(); }
  return changed;
}
/* Toast lines for achievements unlocked but not yet shown; rendering
   them marks them seen, so each unlock is announced exactly once. */
function toastHTML() {
  const bp = loadBP();
  const fresh = ALL_ACHIEVEMENTS.filter(a => bp.achievements[a.id] && !bp.achSeen[a.id]);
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
  { id: "theme-neon", cat: "theme", key: "neon", name: "Neon Nights", kind: "App theme", price: 400, desc: "A neon-soaked night palette for the whole site." },
  { id: "theme-hardwood", cat: "theme", key: "hardwood", name: "Hardwood", kind: "App theme", price: 400, desc: "Warm parquet tones — the light theme." },
  { id: "share-gold", cat: "share", key: "gold", name: "Gold Card", kind: "Share-card theme", price: 600, desc: "Your share cards go gold." },
  { id: "share-neon", cat: "share", key: "neon", name: "Neon Card", kind: "Share-card theme", price: 600, desc: "Your share cards go neon — deep-space dark with a cyan glow." },
  { id: "flame-blue", cat: "flame", key: "blue", name: "Blue Flame", kind: "Flame style", price: 250, desc: "Streak flames burn blue." },
  { id: "flame-gold", cat: "flame", key: "gold", name: "Gold Flame", kind: "Flame style", price: 450, desc: "Streak flames burn gold." },
  { id: "court-frost", cat: "court", key: "frost", name: "Frost Court", kind: "Shot-chart court tint · Seasonal", price: 400, seasonal: true, desc: "An icy tint over the Shot Chart court. Summer Drop — on sale until 31 January." },
  /* Profile pictures (cat "pic"): emoji-based avatar art, variant is a
     CSS tint/composition on the 🏀 — no image files. The default
     picture (Classic Ball) and the default frame (Bronze Ring) are
     always owned and aren't listed here; equipped.pic/frame === null
     means the default. premiumFree items show a 0-BP Claim button
     while Premium is active and their normal BP price otherwise. */
  { id: "pic-retro", cat: "pic", key: "retro", name: "Retro Ball", kind: "Profile picture", price: 250, desc: "A vintage tan-leather ball from the peach-basket era." },
  { id: "pic-neon", cat: "pic", key: "neon", name: "Neon Ball", kind: "Profile picture", price: 400, desc: "A glowing neon ball for night games." },
  { id: "pic-crown", cat: "pic", key: "crown", name: "Crown Ball", kind: "Profile picture", price: 550, premiumFree: true, desc: "The ball, crowned. FREE for Premium members." },
  /* Profile frames (cat "frame"): CSS rings around the avatar. */
  { id: "frame-silver", cat: "frame", key: "silver", name: "Silver Ring", kind: "Profile frame", price: 300, desc: "A clean silver ring around your avatar." },
  { id: "frame-gold", cat: "frame", key: "gold", name: "Gold Ring", kind: "Profile frame", price: 450, premiumFree: true, desc: "A championship gold ring around your avatar. FREE for Premium members." },
  { id: "frame-neon", cat: "frame", key: "neon", name: "Neon Glow", kind: "Profile frame", price: 600, desc: "A pulsing neon glow around your avatar." },
  /* Premium Store exclusives (premiumStore: true): listed ONLY in
     the Premium Store section of the Store page — never in the
     normal lists. Same buy/claim/equip machinery once Premium is
     active; non-premium players see them locked. */
  { id: "pic-diamond", cat: "pic", key: "diamond", name: "Diamond Ball", kind: "Profile picture · Premium", price: 750, premiumStore: true, desc: "An ice-cold diamond ball. Premium Store exclusive." },
  { id: "frame-aurora", cat: "frame", key: "aurora", name: "Aurora Ring", kind: "Profile frame · Premium", price: 300, premiumFree: true, premiumStore: true, desc: "A shimmering aurora ring around your avatar. FREE for Premium members." },
  { id: "share-royal", cat: "share", key: "royal", name: "Royal Card", kind: "Share-card theme · Premium", price: 650, premiumStore: true, desc: "Your share cards go royal purple. Premium Store exclusive." },
  /* Achievement reward (unlisted: true): never sold or listed in any
     store — granted by the Premium "Perfect Week" achievement and
     rendered as an equip row only once owned. */
  { id: "frame-champion", cat: "frame", key: "champion", name: "Champion Ring", kind: "Profile frame · Achievement reward", price: 0, unlisted: true, desc: "A gold-and-fire ring earned by a Perfect Week. Not sold anywhere." },
  /* Limited rotation: exactly one of these is featured (and buyable)
     each ISO week; the rest are unbuyable and unlisted until their
     week comes around. They live in COSMETICS so the standard
     buy/equip handlers work on them. */
  { id: "pic-frost", cat: "pic", key: "frost", name: "Frost Ball", kind: "Profile picture · Limited", price: 400, limited: true, desc: "An ice-cold ball. Limited — this week only." },
  { id: "frame-flame", cat: "frame", key: "flame", name: "Flame Ring", kind: "Profile frame · Limited", price: 400, limited: true, desc: "A burning orange ring around your avatar. Limited — this week only." },
  { id: "pic-eclipse", cat: "pic", key: "eclipse", name: "Eclipse Ball", kind: "Profile picture · Limited", price: 400, limited: true, desc: "A blackout ball. Limited — this week only." },
];
const LIMITED_POOL = COSMETICS.filter(c => c.limited);
/* ISO week number (Mon-start, first-Thursday rule) for the rotation. */
function isoWeekNumber(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = (t.getUTCDay() + 6) % 7; // Mon = 0
  t.setUTCDate(t.getUTCDate() - day + 3); // Thursday of this week
  const firstThu = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  const fday = (firstThu.getUTCDay() + 6) % 7;
  firstThu.setUTCDate(firstThu.getUTCDate() - fday + 3);
  return 1 + Math.round((t - firstThu) / (7 * 86400000));
}
/* Test seam: window.__cbLimitedDate = "YYYY-MM-DD" pins the rotation
   date, mirroring the window.__cbSignedIn account seam. */
function limitedNow() { return window.__cbLimitedDate ? new Date(window.__cbLimitedDate + "T12:00:00") : new Date(); }
function limitedItem() { return LIMITED_POOL[isoWeekNumber(limitedNow()) % LIMITED_POOL.length]; }
function cosmeticAvailable(item) {
  if (!seasonalAvailable(item)) return false;
  if (item.limited && limitedItem().id !== item.id) return false;
  return true;
}
function seasonalAvailable(item) {
  if (!item.seasonal) return true;
  const m = new Date().getMonth(); // Dec (11) / Jan (0) window for the Summer Drop
  return m === 11 || m === 0;
}
/* Listing icon for a flame style: the item's own 🔥 carries that
   style's tint (the .flame-prev-<key> rules in style.css use the
   same filter values as the equipped body.flame-* rules), so Blue
   Flame's icon burns blue in the Store and Inventory even before
   the style is bought or equipped. */
function flameItemIcon(c) { return `<span class="flame-prev flame-prev-${c.key}" aria-hidden="true">🔥</span>`; }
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
  renderAccountAvatar();
}

/* ---------- avatars (profile picture + frame) ----------
   Everything is emoji + CSS — no image files, so avatars ship through
   the text-only pipeline. avatarHTML(cls, picKey, frameKey): pass a
   key to preview that variant, or omit for the player's equipped
   choice. No picture equipped = the default Classic Ball, which turns
   into the Gold Ball variant automatically while Premium is active.
   No frame equipped = the free default Bronze Ring. Guest and
   signed-in identities share the same equipped picture + frame. */
function avatarHTML(cls, picKey, frameKey) {
  const eq = loadBP().cosmetics.equipped;
  const pic = picKey === undefined ? eq.pic : picKey;
  const frame = frameKey === undefined ? eq.frame : frameKey;
  let variant, inner = "🏀";
  if (pic) { variant = "av-pic-" + pic; if (pic === "crown") inner = `🏀<span class="av-crown" aria-hidden="true">👑</span>`; }
  else if (isPremium()) variant = "av-default-gold";
  else variant = "av-default";
  const frameCls = frame ? "av-frame-" + frame : "av-frame-bronze";
  return `<span class="avatar ${variant} ${frameCls} ${cls || ""}"><span class="av-ball">${inner}</span></span>`;
}
function renderAccountAvatar() {
  const mini = $("#acctAvatarMini");
  if (mini) mini.innerHTML = avatarHTML("acct-avatar-sm");
  if (acctOpen) renderAcctDropdown();
}

/* ---------- per-puzzle play state (one attempt per puzzle, resumable) ----------
   state.plays["<gameId>:<dateKey>"] = { finished, won, hintsUsed, ...game-specific }.
   Written on every guess/pick/hint so a reload resumes exactly where the
   player left off; a finished entry renders the finished view forever. */
function getPlay(id, date) {
  const s = loadState();
  return (s.plays && s.plays[id + ":" + date]) || null;
}
function setPlay(id, date, play, opts) {
  const s = loadState();
  if (!s.plays) s.plays = {};
  /* Archive marker: a play FIRST saved under a date other than the
     day it was started is an archive play (the archive is the only
     in-app route to a non-today puzzle). The flag is set once, at
     creation, and preserved across the game's later saves, which
     rebuild the play object from scratch. It feeds the premium
     "Archive Diver" achievement. Plays saved before this build have
     no flag and don't count (forward-only — documented in the log). */
  const prev = s.plays[id + ":" + date];
  if (prev && prev.arc) play.arc = 1;
  else if (!prev && date !== todayKey()) play.arc = 1;
  /* Anonymous play counters: __cs / __cf mark this entry as already
     counted (start / finish) and are preserved across rebuild-saves
     exactly like arc above, so a revive-and-refinish or an end-
     screen re-save can never double-count. Every game's save() runs
     only from interaction handlers, so a first counted write IS the
     attempt's first interaction — except Stat Twin, whose dual-mode
     save also writes the untouched mode's blank entry, hence the
     evidence check. The twin legacy migration passes { silent: true }:
     it relocates an old entry rather than starting an attempt, and
     pre-marking the flags keeps the relocated entry from ever
     counting later. */
  const statPrefix = STAT_PREFIX[id];
  if (statPrefix) {
    const silent = !!(opts && opts.silent);
    if (prev && prev.__cs) play.__cs = 1;
    if (prev && prev.__cf) play.__cf = 1;
    if (silent) { play.__cs = 1; if (play.finished) play.__cf = 1; }
    if (!play.__cs && (id === "twin-mc" || id === "twin-hard" ? twinPlayStarted(play) : true)) {
      play.__cs = 1;
      if (!silent) cbCountPlay(statPrefix, "starts");
    }
    if (!play.__cf && play.finished) {
      play.__cf = 1;
      if (!silent) cbCountPlay(statPrefix, "finishes");
    }
  }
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
   player either revives (simulated ad, ~3s, over the reserved
   "revive-banner" ad slot — or, for Premium, ONE free instant revive per game mode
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
  cbCloudScheduleSave(); // this store writes its own key, outside mirrorWrite
}
/* p = element-id prefix (unique per game). effectText says what a revive
   grants in that game. adPhase: null | "playing" | "claim". */
function revivePromptHTML(p, gameId, date, adPhase, effectText) {
  const prem = premiumReviveAvailable(gameId, date);
  const credits = reviveCreditCount();
  return `<div class="revive-box" id="${p}RevivePrompt">
    <p style="font-size:1.15rem;margin:0 0 4px"><b>💔 That's a loss… unless you revive.</b></p>
    <p class="small">${effectText}</p>
    <!-- AD SLOT "revive-banner": reserved banner inside the revive prompt (post-loss, pre-reveal) — where the rewarded revive ad will sit. Hidden until AdSense approves; see DESIGN.md. -->
    <div class="ad-slot ad-banner" data-ad-slot="revive-banner" aria-hidden="true" hidden></div>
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

/* ---------- universal end-screen popup ----------
   Every game EXCEPT Trade Tree gets an end popup at the MOMENT it
   finishes — on a win AND on a loss — generalising the old Easy win
   popup. It is fired ONLY from a game's finish action: never when a
   finished game is reopened (load paths never call it), and never
   while a revive prompt is pending (revive give-up paths call it
   only after the revive resolves into a finish, so nothing
   answer-like renders early). Picture on top, answers/stats below,
   Share wired to the same share flow as the in-page result screen.
   Closing it reveals the normal in-page finished state, unchanged. */
function showEndPopup(o) {
  showModal(`<div class="win-pop end-pop">
    ${o.picHTML}
    <h3 class="win-name">${o.titleHTML}</h3>
    ${o.bodyHTML}
    <div class="row-flex center" style="justify-content:center">
      <button class="btn" id="${o.shareId}">Share result</button>
      <button class="btn ghost" id="${o.closeId}">Close</button>
    </div></div>`);
  const sh = $("#" + o.shareId);
  if (sh) sh.addEventListener("click", () => showShareCard(o.shareData));
  const cl = $("#" + o.closeId);
  if (cl) cl.addEventListener("click", hideModal);
}
/* Portrait lookup by player name across the shared banks (the Name
   That Game end popup's picture chain): twin-pool CDN headshot first,
   then the Shot Chart bank's era portrait; null when neither bank has
   the player (the caller falls back to the chart snapshot). Matching
   is on diacritic-folded names so "Jokić" finds "Jokic"-style rows. */
function normName(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
}
async function portraitForName(name) {
  if (!name) return null;
  const want = normName(name);
  const pool = (await loadData("twin_players")).players || [];
  for (const p of pool) {
    const nm = Array.isArray(p) ? p[0] : p.name, pt = Array.isArray(p) ? p[6] : p.portrait;
    if (pt && normName(nm) === want) return pt;
  }
  const shots = (await loadData("shots")).puzzles || [];
  for (const p of shots) if (p.portrait && normName(p.player) === want) return p.portrait;
  return brPhotoForName(name);
}
/* Basketball-Reference headshot map (Stage 1 image harvest, 30 Dec
   2026): data/player_photos.json maps normName(player) -> BR headshot
   URL for every player identity-matched to BR (name + career-span
   verified; placeholder silhouettes rejected at harvest). It is the
   LAST resort in every face chain — Shot Chart bank portraits and NBA
   CDN headshots keep precedence — consulted before initials. */
async function brPhotoForName(name) {
  if (!name) return null;
  let map = null;
  try { map = await loadData("player_photos"); } catch (e) { return null; }
  return (map && map[normName(name)]) || null;
}
async function playerPhotoMap() {
  try { return (await loadData("player_photos")) || {}; } catch (e) { return {}; }
}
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
/* ---------- share card (redesign, 30 Dec 2026) ----------
   The plain monospace text block is replaced by a designed share
   card: CheckBall branding + checkballgame.com, the game's picture
   (existing portrait resolvers, initials avatar last), a punchy
   headline, and 3–4 stat chips from the stored result. "Share image"
   renders the card to a 1200×630 PNG on a canvas and shares it via
   navigator.share({files}) when available, else downloads it;
   "Copy text result" keeps the original plain-text format.
   TIERED DESIGNS — precedence (highest first):
     1. an equipped share-card cosmetic (Gold Card / Neon Card)
     2. premium active (?premium=1) → the gold PREMIUM design
     3. the standard dark-arena design
   The equipped APP theme never affects the card — brand consistency;
   only share-card cosmetics and premium status do. */
function shareFullText(gameTitle, key, lines) {
  return `🏀 CheckBall — ${gameTitle}\n${fmtDate(key)}\n${lines}\ncheckballgame.com`;
}
function shareVariant() {
  const eq = loadBP().cosmetics.equipped.share;
  if (eq === "gold") return "theme-gold";
  if (eq === "neon") return "theme-neon";
  if (eq === "royal") return "theme-royal";
  if (isPremium()) return "premium";
  return "standard";
}
function sharePicHTML(o) {
  if (o.picSrc) return `<img class="sc-photo" src="${esc(psrc(o.picSrc))}" alt="">`;
  if (o.picChartHTML) return `<div class="sc-chart">${o.picChartHTML}</div>`;
  if (o.picEmoji) return `<div class="sc-emoji" aria-hidden="true">${o.picEmoji}</div>`;
  return `<span class="avatar sc-avatar">${esc(initials(o.picName || "?"))}</span>`;
}
function showShareCard(o) {
  if (!o) return;
  const variant = shareVariant();
  const chips = (o.chips || []).map(c => {
    const v = String(c.v).includes("🔥") ? String(c.v).replace("🔥", `<span class="flame-ico" aria-hidden="true">🔥</span>`) : esc(c.v);
    return `<span class="sc-chip"><span class="sc-chip-k">${esc(c.k)}</span> <b>${v}</b></span>`;
  }).join("");
  showModal(`<div class="share-card sc-${variant}">
      <div class="sc-brand"><span class="sc-logo" aria-hidden="true">🏀</span><span class="sc-word">CHECKBALL</span>${variant === "premium" ? `<span class="sc-premium-badge">PREMIUM</span>` : ""}<span class="sc-url">checkballgame.com</span></div>
      <div class="sc-pic">${sharePicHTML(o)}</div>
      <div class="sc-headline">${esc(o.headline)}</div>
      <div class="sc-sub">${esc(o.gameTitle)} · ${fmtDate(o.dateKey)}</div>
      <div class="sc-chips">${chips}</div>
    </div>
    <div class="share-text-preview">${esc(o.text)}</div>
    <p class="small" id="shareMsg" role="status"></p>
    <div class="row-flex">
      <button class="btn" id="shareImgBtn">🖼 Share image</button>
      <button class="btn ghost" id="shareCopyBtn">📋 Copy text result</button>
      <button class="btn ghost" id="shareCloseBtn">Close</button>
    </div>`);
  const msg = t => { const m = $("#shareMsg"); if (m) m.textContent = t; };
  $("#shareCopyBtn").addEventListener("click", async () => { await copyText(o.text); msg("Copied! — It is now ready to paste."); });
  $("#shareCloseBtn").addEventListener("click", hideModal);
  $("#shareImgBtn").addEventListener("click", () => exportShareImage(o));
}
function loadShareImage(src) {
  return new Promise(res => {
    if (!src) return res(null);
    const url = psrc(src);
    const img = new Image();
    if (!/^data:/.test(url)) img.crossOrigin = "anonymous";
    const to = setTimeout(() => res(null), 4000);
    img.onload = () => { clearTimeout(to); res(img); };
    img.onerror = () => { clearTimeout(to); res(null); };
    img.src = url;
  });
}
function shareImageAction(blob, o) {
  const msg = t => { const m = $("#shareMsg"); if (m) m.textContent = t; };
  let file = null;
  try { file = new File([blob], "checkball-result.png", { type: "image/png" }); } catch (e) { file = null; }
  if (file && navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: "CheckBall", text: o.text })
      .catch(err => { if (err && err.name === "AbortError") return; msg("Share didn't open — the text result is ready to copy instead."); });
    return;
  }
  if (typeof URL !== "undefined" && URL.createObjectURL) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "checkball-result.png";
    document.body.appendChild(a); a.click(); a.remove();
    msg("Image downloaded — post it anywhere. 🏀");
  } else {
    msg("Image export isn't supported here — copy the text result instead.");
  }
}
async function exportShareImage(o) {
  const msg = t => { const m = $("#shareMsg"); if (m) m.textContent = t; };
  const variant = shareVariant();
  const PALS = {
    standard: { bg: "#0b0e13", panel: "#131a26", border: "#ff6b35", accent: "#ff6b35", text: "#f2f5f9", dim: "#93a1b5", chip: "#1b2434" },
    premium: { bg: "#12100a", panel: "#1d1807", border: "#f5c044", accent: "#f5c044", text: "#fdf6dd", dim: "#cbbd8a", chip: "#2a2210" },
    "theme-gold": { bg: "#12100a", panel: "#1d1807", border: "#f5c044", accent: "#f5c044", text: "#fdf6dd", dim: "#cbbd8a", chip: "#2a2210" },
    "theme-neon": { bg: "#070714", panel: "#101024", border: "#37f4e4", accent: "#37f4e4", text: "#eafffb", dim: "#8fd8d2", chip: "#122b33" },
    "theme-royal": { bg: "#0e0718", panel: "#1a0f2e", border: "#b18cff", accent: "#b18cff", text: "#f4efff", dim: "#c4aef0", chip: "#241640" },
  };
  const pal = PALS[variant] || PALS.standard;
  let cv, ctx;
  try {
    cv = document.createElement("canvas");
    cv.width = 1200; cv.height = 630;
    ctx = cv.getContext && cv.getContext("2d");
  } catch (e) { ctx = null; }
  if (!ctx || !cv.toBlob) { msg("Image export isn't supported here — copy the text result instead."); return; }
  try { await drawShareCanvas(cv, ctx, pal, variant, o); }
  catch (e) { msg("Image export isn't supported here — copy the text result instead."); }
}
async function drawShareCanvas(cv, ctx, pal, variant, o) {
  const msg = t => { const m = $("#shareMsg"); if (m) m.textContent = t; };
  const img = await loadShareImage(o.picSrc);
  ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, 1200, 630);
  ctx.fillStyle = pal.panel; ctx.fillRect(24, 24, 1152, 582);
  ctx.strokeStyle = pal.border; ctx.lineWidth = variant === "standard" ? 4 : 8; ctx.strokeRect(24, 24, 1152, 582);
  ctx.fillStyle = pal.text; ctx.textBaseline = "alphabetic";
  ctx.font = "64px serif"; ctx.fillText("🏀", 64, 118);
  ctx.font = "800 44px system-ui, sans-serif"; ctx.fillStyle = pal.accent;
  ctx.fillText("CHECKBALL", 150, 112);
  ctx.font = "600 26px system-ui, sans-serif"; ctx.fillStyle = pal.dim;
  ctx.fillText("checkballgame.com", 150, 150);
  if (variant === "premium") {
    ctx.font = "800 24px system-ui, sans-serif"; ctx.fillStyle = pal.accent;
    ctx.fillText("PREMIUM", 980, 112);
  }
  /* Picture: portrait right side (rounded clip), emoji, or initials. */
  if (img) {
    ctx.save();
    ctx.beginPath();
    if (ctx.arc) { ctx.arc(1010, 330, 150, 0, Math.PI * 2); ctx.clip(); }
    ctx.drawImage(img, 860, 180, 300, 300);
    ctx.restore();
    ctx.strokeStyle = pal.border; ctx.lineWidth = 5;
    ctx.beginPath(); if (ctx.arc) { ctx.arc(1010, 330, 150, 0, Math.PI * 2); ctx.stroke(); }
  } else if (o.picEmoji) {
    ctx.font = "190px serif"; ctx.fillStyle = pal.text;
    ctx.fillText(o.picEmoji, 905, 420);
  } else if (o.picName) {
    ctx.fillStyle = pal.chip;
    ctx.beginPath(); if (ctx.arc) { ctx.arc(1010, 330, 130, 0, Math.PI * 2); ctx.fill(); }
    ctx.font = "800 92px system-ui, sans-serif"; ctx.fillStyle = pal.accent;
    const ini = initials(o.picName);
    const w = ctx.measureText(ini).width;
    ctx.fillText(ini, 1010 - w / 2, 362);
  }
  /* Headline, shrunk to fit the text column. */
  const maxW = img || o.picEmoji || o.picName ? 740 : 1060;
  let size = 64;
  ctx.fillStyle = pal.text;
  while (size > 34) {
    ctx.font = `800 ${size}px system-ui, sans-serif`;
    if (ctx.measureText(o.headline).width <= maxW) break;
    size -= 6;
  }
  ctx.fillText(o.headline, 64, 300);
  ctx.font = "600 30px system-ui, sans-serif"; ctx.fillStyle = pal.dim;
  ctx.fillText(`${o.gameTitle} · ${fmtDate(o.dateKey)}`, 64, 352);
  /* Chips as pills along the bottom. */
  let cx = 64;
  ctx.font = "600 26px system-ui, sans-serif";
  for (const c of (o.chips || []).slice(0, 4)) {
    const label = `${c.k} ${c.v}`.replace("🔥", "🔥");
    const w = ctx.measureText(label).width + 36;
    if (cx + w > 1136) break;
    ctx.fillStyle = pal.chip; ctx.fillRect(cx, 500, w, 52);
    ctx.strokeStyle = pal.border; ctx.lineWidth = 2; ctx.strokeRect(cx, 500, w, 52);
    ctx.fillStyle = pal.text; ctx.fillText(label, cx + 18, 536);
    cx += w + 16;
  }
  cv.toBlob(blob => {
    if (blob) shareImageAction(blob, o);
    else msg("Image export isn't supported here — copy the text result instead.");
  }, "image/png");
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
  closePopouts();
  const { parts, params } = parseRoute();
  renderStreakPill();
  renderHintPill();
  renderBPPill();
  applyCosmetics();
  try {
    if (parts.length === 0) return renderHome();
    if (parts[0] === "game") return renderGame(parts[1], params);
    if (parts[0] === "archive") return renderArchive(parts[1]);
    if (parts[0] === "store") {
      /* Legacy deep link: Achievements moved to their own page
         (31 Dec 2026) — #/store?section=achievements redirects
         there instead of dead-ending on the tabbed Store. */
      if (params.get("section") === "achievements") { location.hash = "#/achievements"; return; }
      storeTab = "perks"; // a fresh Store visit opens on Perks; in-page tab switches re-render directly and keep the choice
      return renderStore(params);
    }
    if (parts[0] === "inventory") { inventoryTab = "cosmetics"; return renderInventory(); }
    if (parts[0] === "achievements") return renderAchievements();
    if (parts[0] === "premium") return renderPremium();
    if (parts[0] === "premium-success") return renderPremiumSuccess();
    if (parts[0] === "about") return renderAbout();
    if (parts[0] === "privacy") return renderPrivacy();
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

/* Heat Check rows: one row per game — live streak, the points
   multiplier that streak currently earns, and whether today's (or
   Tuesday's) puzzle is done. Trade Tree's "today" is its Tuesday:
   before Tuesday it points at the upcoming unlock, after Tuesday it
   reports on the most recent one. These rows render inside the header
   dropdown (heatDropdownHTML), not on the home page. */
function heatRowsHTML(key) {
  return GAMES.map(g => {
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
      let play = getPlay(g.id, key);
      if (g.id === "twin") {
        /* Per-mode play keys since the MC/Hard split. */
        const plays = [play, getPlay("twin-mc", key), getPlay("twin-hard", key)];
        play = plays.find(p => p && p.finished) || plays.find(p => p) || null;
      }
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
}
function heatDropdownHTML(key) {
  return `<button type="button" class="pop-x" data-close-popouts aria-label="Close">✕</button><h3 class="heat-title"><span class="flame-ico" aria-hidden="true">🔥</span> Heat Check</h3>
    <p class="small" style="margin:0 0 8px">Your streak in each game multiplies the Ball Points it pays — +0.1× per day, up to 2.0×. Spend BP in the <a href="#/store" style="text-decoration:underline">Store</a>.</p>
    ${heatRowsHTML(key)}`;
}

async function renderHome() {
  const key = todayKey();
  checkAchievements();
  const cards = GAMES.map(g => {
    const st = gameState(g.id);
    let play = getPlay(g.id, key);
    if (g.id === "twin" && !play) play = getPlay("twin-mc", key) || getPlay("twin-hard", key);
    const played = st.results[key] || (play && play.finished ? { won: !!play.won } : null);
    const tags = [`<span class="tag ${g.weekly ? "weekly" : "hot"}">${g.weekly ? "Tuesday feature" : "Daily"}</span>`];
    if (played) tags.push(`<span class="tag done">${played.won ? "Solved today ✓" : "Played today"}</span>`);
    else if (play) tags.push(`<span class="tag">In progress</span>`);
    if (st.streak > 0) tags.push(`<span class="tag"><span class="flame-ico" aria-hidden="true">🔥</span> ${st.streak}</span>`);
    /* Owner tweak (30 Dec 2026): Runner-Up — the hardest daily — gets a
       HARD badge in the card's top-right corner, styled as a red
       difficulty pill, distinct from the DAILY tag in the meta row. */
    const hardBadge = g.id === "runnerup" ? `<span class="badge-hard">HARD</span>` : "";
    return `<button class="game-card" onclick="location.hash='#/game/${g.id}'">${hardBadge}
      <span class="gc-icon">${g.icon}</span><h3>${g.name}</h3><p>${g.desc}</p>
      <span class="gc-meta">${tags.join("")}</span></button>`;
  }).join("");
  view.innerHTML = `
    <p class="hero-date">${fmtDate(key)}</p>
    <h1 class="hero-title">Five games. Real numbers. No hiding.</h1>
    <p class="hero-sub">Every puzzle on CheckBall is built from genuine NBA data — real shot coordinates, real play-by-play, real award votes. The only thing missing is the answer. That's your job.</p>
    ${toastHTML()}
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
    <!-- AD SLOT "footer-game": reserved banner at the bottom of every game page, below the game panel / results. See DESIGN.md "Ad placements (reserved)". -->
    <div class="ad-slot ad-footer" data-ad-slot="footer-game" aria-hidden="true" hidden></div>`;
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
  function shareData() {
    const bp = bpAwardFor("shotchart", date);
    return { gameTitle: "Shot Chart", dateKey: date,
      headline: won ? `Got it in ${guesses.length} guess${guesses.length === 1 ? "" : "es"}` : "No good today",
      picSrc: pz.portrait || null, picName: pz.player,
      chips: [
        { k: "Guesses", v: `${guesses.length}/${maxGuesses()}` },
        { k: "Hint level", v: String(unlocked()) },
        { k: "Streak", v: `🔥 ${effectiveStreak("shotchart")} · ${streakMultOf(effectiveStreak("shotchart")).toFixed(1)}×` },
        ...(bp && bp.bp > 0 ? [{ k: "BP earned", v: `+${bp.bp}` }] : []),
      ],
      text: shareFullText("Shot Chart", date, shareText()) };
  }
  /* End popup (Easy): fires from finish() only — the solve action or
     the final miss (including a revive give-up) — never when
     reopening an already-finished puzzle. Win AND loss versions: big
     colour portrait (initials avatar if it has none — never a wrong
     image), name, season, team, the season stat line, the result line
     (on a loss the answer is the reveal), and the BP line. Button IDs
     keep the original win-popup names (scWinShare/scWinClose). */
  function showEndPopupEasy() {
    const st = pz.stats || {};
    const statLine = st.PTS ? `${st.PTS} PTS · ${st.TRB} REB · ${st.AST} AST · ${st.STL} STL · ${st.BLK} BLK · ${st["FG%"]} FG% · ${st["3P%"]} 3P% · ${st.MP} MPG` : "—";
    const big = pz.portrait
      ? `<img class="win-photo" src="${esc(psrc(pz.portrait))}" alt="${esc(pz.player)}">`
      : `<span class="avatar win-avatar">${esc(initials(pz.player))}</span>`;
    showEndPopup({
      shareId: "scWinShare", closeId: "scWinClose", shareData: shareData(),
      picHTML: big,
      titleHTML: esc(pz.player),
      bodyHTML: `<p class="win-meta">${esc(pz.season)} · ${esc(pz.team)}</p>
      <p class="win-stats">${esc(statLine)}</p>
      <p class="win-line">${won ? `🎯 Got it in ${guesses.length}/${maxGuesses()} — hint level ${unlocked()}` : `🚫 No good today — hint level ${unlocked()} reached`}</p>
      ${bpLineHTML("shotchart", date)}`,
    });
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
    if (sh) sh.addEventListener("click", () => showShareCard(shareData()));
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
    showEndPopupEasy();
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
  function shareData() {
    const bp = bpAwardFor("shotchart-hard", date);
    return { gameTitle: "Shot Chart — Hard", dateKey: date,
      headline: `${totalScore()}/100`,
      picSrc: pz.portrait || null, picName: pz.player,
      chips: [
        { k: "Score", v: `${totalScore()}/100` },
        { k: "Lives left", v: String(lives) },
        { k: "Boxes locked", v: `${SC_BOX_ORDER.filter(b => locked[b]).length}/6` },
        ...(bp && bp.bp > 0 ? [{ k: "BP earned", v: `+${bp.bp}` }] : []),
      ],
      text: shareFullText("Shot Chart — Hard", date, shareText()) };
  }
  /* End popup (Hard): fired from the three finish actions only —
     the solving guess, running out of lives with no revives left,
     and the revive give-up. Per-box breakdown shows locked points
     AND the correct answer for every box (on a loss, boxes never
     locked are revealed here — the game is over). */
  function showEndPopupHard() {
    const answers = { name: pz.player, conf: `${trueConf}ern Conference`, team: teamLabel(pz.team), stat: `${trueLine.PTS} PTS · ${trueLine.TRB} REB · ${trueLine.AST} AST`, era: trueEra, year: `${startYear} (${pz.season})` };
    const rows = breakdown().map(b => `<div class="hint-row"><span class="hint-k">${esc(b.label)}</span><span>${b.lockGuess ? `Locked on guess ${b.lockGuess} — <b>${b.pts} pts</b>` : `Not locked — <b>0 pts</b>`} · Answer: <b>${esc(answers[b.box])}</b></span></div>`).join("");
    const big = pz.portrait
      ? `<img class="win-photo" src="${esc(psrc(pz.portrait))}" alt="${esc(pz.player)}">`
      : `<span class="avatar win-avatar">${esc(initials(pz.player))}</span>`;
    showEndPopup({
      shareId: "scHardEndShare", closeId: "scHardEndClose", shareData: shareData(),
      picHTML: big,
      titleHTML: esc(pz.player),
      bodyHTML: `<p class="win-meta">${esc(pz.season)} · ${esc(pz.team)}</p>
      <p class="win-line">${won ? "🎯 Solved!" : "🚫 Out of lives"} — ${totalScore()} / 100</p>
      <div class="hint-stack end-rows">${rows}${refills ? `<div class="hint-row"><span class="hint-k">Revives</span><span>−${reviveDeduction()} pts (${reviveSplitText()})</span></div>` : ""}</div>
      <p class="win-stats">Lives left: ${lives}${hintsUsed ? ` · 💡 Hints used: ${hintsUsed}` : ""}</p>
      ${bpLineHTML("shotchart-hard", date)}`,
    });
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
    if (sh) sh.addEventListener("click", () => showShareCard(shareData()));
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
      () => { finished = true; won = false; save(); doAward(); render(); showEndPopupHard(); });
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
      showEndPopupHard();
      return;
    }
    lives--;
    const lostIdx = lives; // the heart that just emptied (0-based)
    if (lives <= 0 && refills >= 2) {
      finished = true; won = false; save();
      doAward();
      render();
      showEndPopupHard();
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
  /* BR headshot map fills any row the CDN pass left faceless (identity
     aid only — never another player; see brPhotoForName). */
  const photoMap = await playerPhotoMap();
  for (const p of players) if (!p.portrait) { const u = photoMap[normName(p.name)]; if (u) p.portrait = u; }
  const rotation = dayNumber(date) % 2 === 0 ? "era" : "current";
  const bank = twins[rotation] && twins[rotation].length ? twins[rotation] : twins.era;
  /* Owner addition (30 Dec 2026): Hard mode serves a DIFFERENT puzzle
     from Multiple Choice — the next puzzle in the rotation whose ANCHOR
     differs from the MC puzzle's anchor — so both modes are playable
     every day. Play state, one-attempt rule and BP awards are PER MODE
     (play keys "twin-mc" / "twin-hard", award ids "twin" / "twin-hard");
     the Stat Twin STREAK stays one shared streak: recordTwinResult only
     records the FIRST finish of the day (either mode) — the second
     mode's finish earns its own BP but does not touch the streak or the
     stored daily result. Achievements count each mode's finished play
     separately (countSolves reads play entries). */
  const mcIdx = ((dayNumber(date) % bank.length) + bank.length) % bank.length;
  const pzMC = bank[mcIdx];
  let pzHard = pzMC;
  for (let off = 1; off <= bank.length; off++) {
    const cand = bank[(mcIdx + off) % bank.length];
    if (cand.anchor !== pzMC.anchor) { pzHard = cand; break; }
  }
  /* Migration: pre-split saves live under the shared "twin" play key —
     move them to the mode key matching the mode they were played in
     (default MC) so a finished game never reopens. */
  const legacyPlay = getPlay("twin", date);
  if (legacyPlay) {
    const target = legacyPlay.mode === "hard" ? "twin-hard" : "twin-mc";
    if (!getPlay(target, date)) setPlay(target, date, legacyPlay, { silent: true });
  }
  function blankModeState() {
    return { done: false, won: false, outcomeText: "", hintsUsed: 0, pickedCand: null, pickedIdx: null,
      elim: [], hardHints: 0, revivesUsed: 0, revivePending: false, wrongPick: null, adPhase: null };
  }
  function loadModeState(key) {
    const s = blankModeState();
    const play = getPlay(key, date);
    if (play) {
      s.done = !!play.finished; s.won = !!play.won;
      s.outcomeText = play.outcomeText || ""; s.hintsUsed = play.hintsUsed || 0;
      s.pickedCand = play.pickedCand != null ? play.pickedCand : null;
      s.pickedIdx = play.pickedIdx != null ? play.pickedIdx : null;
      s.elim = play.elim || []; s.hardHints = play.hardHints || 0;
      s.revivesUsed = play.revivesUsed || 0; s.revivePending = !!play.revivePending;
      s.wrongPick = play.wrongPick != null ? play.wrongPick : null;
    }
    return s;
  }
  const mc = loadModeState("twin-mc");
  const hd = loadModeState("twin-hard");
  let mode = (getPlay("twin-mc", date) || {}).uiMode === "hard" ? "hard" : "mc";
  if (!getPlay("twin-mc", date) && !getPlay("twin-hard", date)) {
    /* Pre-split daily result with no play entry at all: it belongs to
       the shared game, which is now MC — MC shows it finished, Hard
       stays playable. */
    const prior = legacyResult("twin", date);
    if (prior) { mc.done = true; mc.won = prior.won; mc.outcomeText = prior.summary; }
  }
  function S() { return mode === "mc" ? mc : hd; }
  function PZ() { return mode === "mc" ? pzMC : pzHard; }
  function ANC() { return players[PZ().anchor]; }
  function TWN() { return players[PZ().twin]; }
  function awardId() { return mode === "hard" ? "twin-hard" : "twin"; }
  if (!mc.done) markOpened("twin", date);
  if (!hd.done) markOpened("twin-hard", date);
  function saveMode(key, s, m) {
    setPlay(key, date, { mode: m, uiMode: mode, finished: s.done, won: s.won, outcomeText: s.outcomeText, hintsUsed: s.hintsUsed, pickedCand: s.pickedCand, pickedIdx: s.pickedIdx, elim: s.elim, hardHints: s.hardHints, revivesUsed: s.revivesUsed, revivePending: s.revivePending, wrongPick: s.wrongPick });
  }
  function save() { saveMode("twin-mc", mc, "mc"); saveMode("twin-hard", hd, "hard"); }
  function recordTwinResult(wonR, summary) {
    if (archive) return;
    if (gameState("twin").results[date]) return; /* first finish of the day already counted */
    recordResult("twin", date, wonR, summary);
  }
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
  function anchorCard() { return playerCard(ANC(), ""); }
  /* End popup (Twin): mirrors the in-page result view (owner addition,
     30 Dec 2026) — big twin reveal, similarity line, outcome, hints /
     revives lines, BP line, plus the compact why-they're-twins summary
     (overall sim, 3 closest categories, decoy sims in MC / your pick's
     sim in Hard). The full breakdown table stays in-page. Fired from
     finalizeMcPick and pickHard only — never on reopen, never while a
     revive prompt is pending. */
  function shareDataTwin() {
    const s = S(), pz = PZ(), twin = TWN();
    const bp = bpAwardFor(awardId(), date);
    const chips = [
      { k: "Similarity", v: `${pz.trueSim.toFixed(1)}%` },
      { k: "Mode", v: mode === "mc" ? "Multiple choice" : "Hard" },
    ];
    if (mode === "hard" && s.pickedIdx != null) chips.push({ k: "Your pick", v: `${simFromVecs(ANC().vec, players[s.pickedIdx].vec).toFixed(1)}%` });
    else chips.push({ k: "Result", v: s.won ? "Found it" : "Missed" });
    if (bp && bp.bp > 0) chips.push({ k: "BP earned", v: `+${bp.bp}` });
    return { gameTitle: "Stat Twin", dateKey: date,
      headline: `${pz.trueSim.toFixed(1)}% match`,
      picSrc: twin.portrait || null, picName: twin.name,
      chips,
      text: shareFullText("Stat Twin", date, s.outcomeText + hintsLine(s.hintsUsed) + revivedLine(s.revivesUsed) + bpShareLine(awardId(), date)) };
  }
  function showEndPopupTwin() {
    const s = S(), pz = PZ(), anchor = ANC(), twin = TWN();
    const gaps = anchor.vec.map((v, i) => Math.abs(v - twin.vec[i]));
    const order = gaps.map((gv, i) => i).sort((a, b) => gaps[a] - gaps[b]);
    const closestTxt = order.slice(0, 3).map(i => `${MEASURES10[i]} ${Math.round((1 - gaps[i]) * 100)}%`).join(" · ");
    let extra = "";
    if (mode === "mc") {
      extra = `<div class="hint-stack end-rows">${pz.candidates.filter(c => c.idx !== pz.twin).map(c => { const p = players[c.idx]; return `<div class="hint-row"><span class="hint-k">${c.sim.toFixed(1)}%</span><span>${esc(p.name)} (${esc(p.season)}, ${esc(p.team)})</span></div>`; }).join("")}</div>`;
    } else if (s.pickedIdx != null) {
      const pick = players[s.pickedIdx];
      extra = `<p class="win-stats">Your pick: ${esc(pick.name)} (${esc(pick.season)}) — <b>${simFromVecs(anchor.vec, pick.vec).toFixed(1)}%</b> vs the twin's <b>${pz.trueSim.toFixed(1)}%</b></p>`;
    }
    const pic = twin.portrait
      ? `<img class="win-photo" src="${esc(psrc(twin.portrait))}" alt="${esc(twin.name)}">`
      : `<span class="avatar win-avatar">${esc(initials(twin.name))}</span>`;
    showEndPopup({
      shareId: "twEndShare", closeId: "twEndClose", shareData: shareDataTwin(),
      picHTML: pic,
      titleHTML: esc(twin.name),
      bodyHTML: `<p class="win-meta">${esc(twin.season)} · ${esc(twin.team)}</p>
      <p class="win-stats">${esc(anchor.name)} (${esc(anchor.season)}) ↔ ${esc(twin.name)} — <b>${pz.trueSim.toFixed(1)}%</b> similarity</p>
      <p class="win-stats">Closest categories: ${esc(closestTxt)}</p>
      ${extra}
      <p class="win-line">${s.outcomeText}</p>
      ${s.hintsUsed ? `<p class="win-stats">💡 Hints used: ${s.hintsUsed}</p>` : ""}
      ${s.revivesUsed ? `<p class="win-stats">🔁 Revived ×${s.revivesUsed}</p>` : ""}
      ${bpLineHTML(awardId(), date)}`,
    });
  }
  function finalizeMcPick(c) {
    const s = S(), pz = PZ(), twin = TWN();
    const picked = players[c.idx];
    const correct = c.idx === pz.twin;
    s.done = true; s.won = correct; s.pickedCand = c.idx;
    s.outcomeText = correct
      ? `Nailed it — ${esc(picked.name)} is the twin at ${c.sim.toFixed(1)}%.`
      : `You picked ${esc(picked.name)} (${c.sim.toFixed(1)}% match) — close, but not the twin.`;
    recordTwinResult(correct, `Stat Twin (${rotation}): ${correct ? "found" : "missed"} ${twin.name} ${twin.season} — ${pz.trueSim.toFixed(1)}%`);
    save();
    /* BP (MC): a correct pick pays 20, minus 5 for each wrong pick
       made before it (the revived first pick counts), minimum 5.
       Speed floor 2s (retuned 30 Dec 2026): a one-click MC answer can
       be legitimately near-instant — 5s flagged real solves. */
    const wrongBefore = (s.wrongPick != null && s.wrongPick !== c.idx) ? 1 : 0;
    awardBP("twin", date, { base: correct ? Math.max(5, 20 - 5 * wrongBefore) : 0, gateMin: 5, floorSecs: 2, revived: s.revivesUsed > 0 });
    render();
    showEndPopupTwin();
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
    const anchor = ANC(), twin = TWN();
    const gaps = anchor.vec.map((v, i) => Math.abs(v - twin.vec[i]));
    const order = gaps.map((g2, i) => i).sort((a, b) => gaps[a] - gaps[b]);
    const closest = new Set(order.slice(0, 3));
    const biggest = order[order.length - 1];
    const rawOf = (p, m) => (m in p.stats ? p.stats[m] : null);
    const rows = MEASURES10.map((m, i) => {
      const ra = rawOf(anchor, m), rb = rawOf(twin, m);
      const close = Math.round((1 - gaps[i]) * 100);
      return `<tr class="${closest.has(i) ? "bd-close" : i === biggest ? "bd-gap" : ""}">
        <td>${m}</td><td>${ra == null ? "—" : ra}</td><td>${rb == null ? "—" : rb}</td>
        <td>${close}% close${closest.has(i) ? " ⭐" : i === biggest ? " — biggest gap" : ""}</td></tr>`;
    }).join("");
    const pz = PZ(), s = S();
    let summaryExtra = "";
    if (mode === "mc") {
      summaryExtra = `<div class="hint-stack">${pz.candidates.filter(c => c.idx !== pz.twin).map(c => { const p = players[c.idx]; return `<div class="hint-row"><span class="hint-k">${c.sim.toFixed(1)}%</span><span>${esc(p.name)} (${esc(p.season)}, ${esc(p.team)})</span></div>`; }).join("")}</div>`;
    } else if (s.pickedIdx != null) {
      const pick = players[s.pickedIdx];
      summaryExtra = `<p class="sub">Your pick: ${esc(pick.name)} (${esc(pick.season)}) — <b>${simFromVecs(anchor.vec, pick.vec).toFixed(1)}%</b> vs the twin's <b>${pz.trueSim.toFixed(1)}%</b></p>`;
    }
    return `<div class="bd-wrap" id="twBreakdown"><h3>Why they're twins</h3>
      <p class="sub">${esc(anchor.name)} (${esc(anchor.season)}) ↔ ${esc(twin.name)} (${esc(twin.season)}) — <b>${pz.trueSim.toFixed(1)}%</b> similarity. How close the two seasons are, category by category (100% = identical percentile profile). ⭐ = the three closest categories.</p>
      ${summaryExtra}
      <div class="table-scroll"><table class="stat-table"><thead><tr><th>Category</th><th>${esc(anchor.name)}</th><th>${esc(twin.name)}</th><th>Closeness</th></tr></thead>
      <tbody>${rows}</tbody></table></div></div>`;
  }
  function render() {
    const s = S(), pz = PZ(), anchor = ANC(), twin = TWN();
    let body = "";
    if (mode === "mc") {
      if (s.revivePending) {
        body = revivePromptHTML("tw", "twin", date, s.adPhase,
          "Watch a short ad (or use a revive) for <b>one more pick</b>. The twin stays hidden until you decide.");
      } else if (s.done) {
        body = "";
      } else {
        const cands = pz.candidates.map((c, ci) => {
          const p = players[c.idx];
          const isElim = s.elim.includes(c.idx);
          const isWrong = s.wrongPick === c.idx;
          return `<button class="option-btn face-btn ${isElim ? "eliminated" : ""} ${isWrong ? "wrong" : ""}" data-cand="${ci}" ${isElim || isWrong ? "disabled" : ""}>
            ${faceHTML(p.name, p.portrait)}
            <span><span class="opt-name">${esc(p.name)}</span>
            <span class="opt-sub">${esc(p.season)} · ${esc(p.team)} · ${esc(p.pos)}</span></span>
          </button>`;
        }).join("");
        body = `<div class="options-grid">${cands}</div>
          <div class="row" style="margin-top:12px"><button class="btn small ghost" id="twHint" ${hintInfo().balance <= 0 ? "disabled" : ""}>💡 Hint — eliminate one wrong option (${hintInfo().balance} left)</button></div>`;
      }
    } else {
      const shownHints = HINT_TEXTS.slice(0, s.hardHints);
      body = `<div class="panel" style="background:var(--bg2)">
        ${s.done ? "" : `<div class="field"><label>Your pick — any player-season in the dataset</label>
          <button type="button" class="picker-open" id="twSearch">🔍 Search any player-season in the dataset…</button></div>`}
        ${s.hardHints < HINT_TEXTS.length && !s.done ? `<button class="btn small ghost" id="twHardHintBtn" ${hintInfo().balance <= 0 ? "disabled" : ""}>💡 Hint (${hintInfo().balance} left)</button>` : ""}
        ${shownHints.length ? `<div class="hint-stack">${shownHints.map((h, i) => `<div class="hint-row"><span class="hint-k">Hint ${i + 1}</span><span>${h(anchor, twin)}</span></div>`).join("")}</div>` : ""}
      </div>`;
    }
    const twinResult = s.done ? `<div class="panel result">
      <div class="row" style="align-items:flex-start"><div class="grow">
        <div class="result-title">👥 The twin: ${esc(twin.name)}</div>
        <p>${esc(anchor.name)} (${esc(anchor.season)}, ${esc(anchor.team)}) ↔ ${esc(twin.name)} (${esc(twin.season)}, ${esc(twin.team)}) — <b>${pz.trueSim.toFixed(1)}%</b> similarity.</p>
        ${mode === "hard" && s.pickedIdx != null ? `<p class="sub">Your pick's match score: ${simFromVecs(anchor.vec, players[s.pickedIdx].vec).toFixed(1)}/100</p>` : ""}
        <p>${s.outcomeText}</p>
        ${s.hintsUsed ? `<p class="sub">💡 Hints used: ${s.hintsUsed}</p>` : ""}
        ${s.revivesUsed ? `<p class="sub">🔁 Revived ×${s.revivesUsed}</p>` : ""}
        ${bpLineHTML(awardId(), date)}
      </div></div>
      <div class="row" style="margin-top:10px"><button class="btn small" id="twShareBtn">📤 Share result</button></div>
    </div>
    ${breakdownHTML()}` : "";
    view.innerHTML = `
      <a class="back-link" href="#/">← All games</a>
      <h2>${g.icon} ${g.name} ${archive ? `<span class="tag">ARCHIVE · ${fmtDate(date)}</span>` : ""}</h2>
      <p class="twin-intro">Two player-seasons with near-identical stat profiles. Find the twin. <b>Today's rotation: ${rotation === "era" ? "Era (all-time greats)" : "Current (today's stars)"}.</b> Multiple Choice and Hard serve <b>different puzzles</b> today — play both.</p>
      <div class="mode-tabs">
        <button id="tabMc" data-mode="mc" class="mode-tab ${mode === "mc" ? "active" : ""}">Multiple Choice${mc.done ? " ✓" : ""}</button>
        <button id="tabHard" data-mode="hard" class="mode-tab ${mode === "hard" ? "active" : ""}">Hard — name any season${hd.done ? " ✓" : ""}</button>
      </div>
      <div class="flex">${anchorCard()}${twinResult ? "" : playerCard({ name: "?", season: "???", team: "?", pos: "?", stats: twin.stats, portrait: undefined }, "The twin")}</div>
      ${body}
      ${twinResult}`;
    view.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", () => { mode = b.dataset.mode; save(); render(); }));
    const shareBtn = document.getElementById("twShareBtn");
    if (shareBtn) shareBtn.addEventListener("click", () => showShareCard(shareDataTwin()));
    if (mode === "mc") {
      if (s.revivePending) {
        wireRevivePrompt("tw", "twin", date,
          () => mc.adPhase, v => { mc.adPhase = v; },
          render,
          () => { mc.revivePending = false; mc.revivesUsed++; save(); render(); },
          () => {
            mc.revivePending = false; mc.done = true; mc.won = false;
            const wp = mc.wrongPick != null ? players[mc.wrongPick] : null;
            const wpSim = wp ? simFromVecs(players[pzMC.anchor].vec, wp.vec) : 0;
            mc.outcomeText = wp ? `You picked ${esc(wp.name)} (${wpSim.toFixed(1)}% match) \u2014 close, but not the twin.` : "Not this time.";
            recordTwinResult(false, `Stat Twin (${rotation}): missed ${players[pzMC.twin].name} ${players[pzMC.twin].season} \u2014 ${pzMC.trueSim.toFixed(1)}%`);
            save();
            awardBP("twin", date, { base: 0, gateMin: 5, floorSecs: 2, revived: mc.revivesUsed > 0 });
            render();
            showEndPopupTwin();
          });
      } else if (!s.done) {
        view.querySelectorAll("[data-cand]").forEach(b => b.addEventListener("click", () => {
          const c = pzMC.candidates[Number(b.dataset.cand)];
          if (!c || mc.done) return;
          if (c.idx === pzMC.twin) { finalizeMcPick(c); return; }
          /* Wrong first pick (MC): don't end the game \u2014 offer the revive
             decision with the answer still hidden. The one revive is
             spent (revivesUsed > 0) \u2192 the next miss stands as the result. */
          if (mc.revivesUsed === 0) {
            mc.wrongPick = c.idx; mc.revivePending = true; save(); render();
          } else {
            finalizeMcPick(c);
          }
        }));
        const hintBtn = document.getElementById("twHint");
        if (hintBtn) hintBtn.addEventListener("click", () => {
          if (!spendHint()) return;
          const wrong = pzMC.candidates.filter(c => c.idx !== pzMC.twin && !mc.elim.includes(c.idx) && c.idx !== mc.wrongPick);
          /* Deterministic: eliminate the least-similar remaining wrong
             candidate (the most clearly wrong one). */
          if (wrong.length) mc.elim.push(wrong.reduce((a, b) => (b.sim < a.sim ? b : a)).idx);
          mc.hintsUsed++; save(); render();
        });
      }
    } else {
      const hardHintBtn = document.getElementById("twHardHintBtn");
      if (hardHintBtn) hardHintBtn.addEventListener("click", () => {
        const cur = S();
        if (!spendHint()) return;
        cur.hardHints++; cur.hintsUsed++; save(); render();
      });
      const search = document.getElementById("twSearch");
      if (search) search.addEventListener("click", () => openPicker({
        title: "Pick a player-season", placeholder: "Search any player-season in the dataset…",
        items: players.map((pp, i) => ({ primary: pp.name, secondary: `${pp.season} · ${pp.team} · ${pp.pos}`, value: i })),
        onPick: it => pickHard(it.value),
      }));
    }
  }
  const HINT_TEXTS = [
    (a, t) => `The twin played in the <b>${t.season.slice(0, 4) < a.season.slice(0, 4) ? "earlier" : t.season.slice(0, 4) > a.season.slice(0, 4) ? "later" : "same"} era</b> as the anchor.`,
    (a, t) => `The twin's team: <b>${esc(t.team)}</b> (${esc(t.season)}).`,
    (a, t) => `The twin is <b>${esc(t.name)}</b>.`,
  ];
  function pickHard(i) {
    const s = S(), pz = PZ(), anchor = ANC(), twin = TWN();
    if (s.done) return;
    const pick = players[i];
    const simPick = simFromVecs(anchor.vec, pick.vec);
    const isTwin = i === pz.twin;
    const great = simPick >= pz.trueSim;
    s.done = true; s.won = isTwin || great; s.pickedIdx = i;
    s.outcomeText = isTwin
      ? `Named the exact twin — ${esc(pick.name)} (${esc(pick.season)}), ${pz.trueSim.toFixed(1)}%.`
      : great
        ? `Your pick ${esc(pick.name)} (${esc(pick.season)}) scores ${simPick.toFixed(1)}% — as close as the twin itself (${pz.trueSim.toFixed(1)}%). Counts!`
        : `${esc(pick.name)} (${esc(pick.season)}) scores ${simPick.toFixed(1)}% — the twin was closer at ${pz.trueSim.toFixed(1)}%.`;
    recordTwinResult(s.won, `Stat Twin (${rotation}) hard: ${s.won ? "found" : "missed"} ${twin.name} ${twin.season} — ${pz.trueSim.toFixed(1)}%`);
    save();
    /* BP (Hard): naming the twin — or any season at least as similar —
       pays 30; otherwise the pick's similarity scaled down (cap 20).
       Award id "twin-hard" (per-mode award), streak stays the shared
       "twin" streak via streakId. */
    awardBP("twin-hard", date, { base: (isTwin || great) ? 30 : Math.min(20, Math.floor(simPick / 4)), gateMin: 0, floorSecs: 8, revived: false, streakId: "twin" });
    render();
    showEndPopupTwin();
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
     view; the WP view carries the full 0–100% scale (0/25/75/100
     labels). The mid line is labelled in plain words in both views —
     "Tied" on the margin zero line, a dashed "50/50" line on the WP
     view — so the current view is unmistakable inside the chart too,
     not just from the heading above it (owner, 31 Dec 2026). */
  let grid = "";
  if (isWP) {
    grid = [25, 75].map(v => `<line x1="${PAD}" y1="${Y(v)}" x2="${W - PAD}" y2="${Y(v)}" stroke="#1c2534" stroke-width="1"/><text x="${W - PAD - 26}" y="${Y(v) - 4}" fill="#5d6879" font-size="11">${v}%</text>`).join("")
      + `<text x="${W - PAD - 34}" y="${Y(100) + 13}" fill="#5d6879" font-size="11">100%</text><text x="${W - PAD - 20}" y="${Y(0) - 4}" fill="#5d6879" font-size="11">0%</text>`;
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
  const midLine = isWP
    ? `<line x1="${PAD}" y1="${zero}" x2="${W - PAD}" y2="${zero}" stroke="#9aa5b5" stroke-width="2" stroke-dasharray="7 6"/><text x="${PAD + 3}" y="${zero - 5}" fill="#9aa5b5" font-size="11">50/50</text>`
    : `<line x1="${PAD}" y1="${zero}" x2="${W - PAD}" y2="${zero}" stroke="#9aa5b5" stroke-width="2"/><text x="${PAD + 3}" y="${zero - 5}" fill="#9aa5b5" font-size="11">Tied</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Game flow chart">
    ${grid}
    ${qLines}
    ${midLine}
    <path d="${path}" fill="none" stroke="#ff6b35" stroke-width="2.4"/>
    <text x="${PAD + 2}" y="${PAD + 12}" fill="#9aa5b5" font-size="12">${isWP ? "Home win probability %" : "Home team lead (points)"}</text>
  </svg>`;
}

async function gameThatGame(date, archive) {
  const g = GAMES[1];
  const data = await loadData("games");
  const pz = puzzleForDate(data.games, date);
  /* End-popup picture, resolved once up front via the shared chain:
     twin-pool CDN headshot → Shot Chart bank era portrait → null
     (the popup then falls back to a snapshot of this game's own
     win-probability chart). Bank coverage: 20 pool / 10 shots / 1
     chart — see BUILD_LOG. */
  const scorerPortrait = pz.topScorer ? await portraitForName(pz.topScorer.name) : null;
  const MAX = 5;
  /* Win probability is the DEFAULT chart view (owner, 30 Dec 2026).
     The view switch is a segmented control (Lead margin | Win
     probability) with a plain-words heading above the chart (owner,
     31 Dec 2026); showWP lives in this closure, so the chosen view
     persists across re-renders for the whole game session. */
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
  /* Candidate greying (owner fix, 30 Dec 2026): a candidate may ONLY
     be ruled out by facts the player has unlocked through the clue
     ladder — Top Scorer, The Year, Winner's Conference (revealed at
     ladder levels 1/2/3 = guess counts 2/3/4) — and never the correct
     game. Public facts must NEVER grey, tag or disable a candidate:
     stage, era and the final margin/score are on screen from the
     start, and with a bank heavy on Finals games they collapsed some
     puzzles to a single enabled candidate (the game solved itself).
     Wallet team reveals no longer grey either — the revealed teams
     are shown in the hint stack for the player to use manually. */
  function ruledOut(x) {
    if (x.id === pz.id) return false;
    const u = guesses.length;
    if (u >= 2 && pz.topScorer && x.topScorer && x.topScorer.name !== pz.topScorer.name) return true;
    if (u >= 3 && x.year !== pz.year) return true;
    if (u >= 4 && confOf(winnerOf(x)) !== confOf(winTeam)) return true;
    return false;
  }
  function historyHTML() {
    if (!feedbacks.length) return "";
    const items = guesses.map((gid, i) => {
      const pg = data.games.find(x => x.id === gid);
      if (!pg || !feedbacks[i]) return "";
      /* Guess history carries the picked game's year too — same
         identity label as the picker, so a past guess at the 2015
         Finals G6 never reads as the 2016 one. */
      return `<div class="hint-row"><span class="hint-k">Guess ${i + 1}</span><span>${esc(pg.shortLabel)} · ${pg.year} — ${esc(feedbacks[i])}</span></div>`;
    }).join("");
    return items ? `<div class="hint-stack">${items}</div>` : "";
  }
  function shareText() {
    if (legacySummary) return legacySummary;
    return `${won ? "📈 Got it in " + guesses.length + "/" + maxGuesses() : "📉 Missed it"} — ${pz.label}${hintsLine(hintsUsed)}${revivedLine(revivesUsed)}${bpShareLine("thatgame", date)}`;
  }
  /* End popup (NTG): fired from the guess that finishes the game and
     from the revive give-up — never while a revive prompt is pending.
     The blurb is a template over stored fields only (top scorer,
     biggest lead, lead changes, OT flag) — no invented facts. */
  function shareData() {
    const bp = bpAwardFor("thatgame", date);
    return { gameTitle: "Name That Game", dateKey: date,
      headline: won ? `Called it in ${guesses.length} guess${guesses.length === 1 ? "" : "es"}` : "Missed it",
      picSrc: scorerPortrait || null, picName: pz.topScorer ? pz.topScorer.name : "",
      picChartHTML: scorerPortrait ? null : chartSVG(pz.wp, true),
      chips: [
        { k: "Guesses", v: `${guesses.length}/${maxGuesses()}` },
        { k: "Final", v: `${pz.finalAway}–${pz.finalHome}` },
        ...(pz.topScorer ? [{ k: "Top scorer", v: `${pz.topScorer.name} · ${pz.topScorer.points} pts` }] : []),
        ...(bp && bp.bp > 0 ? [{ k: "BP earned", v: `+${bp.bp}` }] : []),
      ],
      text: shareFullText("Name That Game", date, shareText()) };
  }
  function showEndPopupNTG() {
    const pic = scorerPortrait
      ? `<img class="win-photo" src="${esc(psrc(scorerPortrait))}" alt="${esc(pz.topScorer.name)}">`
      : `<div class="end-chart">${chartSVG(pz.wp, true)}</div>`;
    const otTxt = curveStats.ot === 0 ? "no overtime" : curveStats.ot === 1 ? "an overtime" : `${curveStats.ot} overtimes`;
    const blurb = pz.topScorer
      ? `${esc(pz.topScorer.name)} led all scorers with ${pz.topScorer.points} points, in a game with a biggest lead of ${curveStats.biggest} and ${curveStats.changes} lead changes and ${otTxt}.`
      : `A game with a biggest lead of ${curveStats.biggest} and ${curveStats.changes} lead changes and ${otTxt}.`;
    showEndPopup({
      shareId: "tgEndShare", closeId: "tgEndClose", shareData: shareData(),
      picHTML: pic,
      titleHTML: esc(pz.label),
      bodyHTML: `<p class="win-meta">${fmtDate(pz.id)}</p>
      <p class="win-stats">Final: ${esc(pz.away)} ${pz.finalAway} @ ${esc(pz.home)} ${pz.finalHome}${pz.topScorer ? `<br>Top scorer: ${esc(pz.topScorer.name)} — ${pz.topScorer.points} points` : ""}<br>Biggest lead: ${curveStats.biggest} · Lead changes: ${curveStats.changes} · ${curveStats.ot === 0 ? "No OT" : curveStats.ot === 1 ? "OT" : curveStats.ot + "OT"}</p>
      <p class="win-stats">${blurb}</p>
      <p class="win-line">${won ? `📈 Called it in ${guesses.length}/${maxGuesses()}!` : "📉 Missed it"}</p>
      ${hintsUsed ? `<p class="win-stats">💡 Hints used: ${hintsUsed}</p>` : ""}
      ${revivesUsed ? `<p class="win-stats">🔁 Revived ×${revivesUsed}</p>` : ""}
      ${bpLineHTML("thatgame", date)}`,
    });
  }
  function render(msg, cls) {
    view.innerHTML = gameShell(g, date, archive, `
      ${bubblesHTML()}
      <p class="chart-heading" id="tgChartHeading">${showWP ? "Win probability — home team %" : "Lead margin — points, home team"}</p>
      <div class="court-wrap">${chartSVG(showWP ? pz.wp : pz.margin, showWP)}</div>
      <div class="mode-tabs" id="tgViewTabs">
        <button type="button" class="mode-tab ${showWP ? "" : "active"}" id="tgTabMargin">Lead margin</button>
        <button type="button" class="mode-tab ${showWP ? "active" : ""}" id="tgTabWP">Win probability</button>
      </div>
      <div class="row-flex mt"><span class="small">Two anonymous teams. One unforgettable night.</span></div>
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
    $("#tgTabMargin").addEventListener("click", () => { if (showWP) { showWP = false; render(); } });
    $("#tgTabWP").addEventListener("click", () => { if (!showWP) { showWP = true; render(); } });
    if (revivePending && !finished) wireRevivePrompt("tg", "thatgame", date,
      () => adPhase, v => { adPhase = v; }, () => render(),
      () => { revivesUsed++; revivePending = false; save(); render("Revived — one extra guess.", "good"); },
      () => { revivePending = false; finished = true; won = false; if (!archive) recordResult("thatgame", date, false, `Name That Game: missed (${pz.label})`); save(); doAward(); render(); showEndPopupNTG(); });
    if (finished) {
      $("#tgShare").addEventListener("click", () => showShareCard(shareData()));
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
        /* Candidate rows carry the game's calendar year as an
           identity label: the bank holds the same matchup + stage +
           game number from different years (Warriors @ Cavaliers,
           Finals Game 6 — 2015 AND 2016), indistinguishable without
           it. This is NOT a hint — the ladder's Year layer still
           reveals only the TARGET game's year. */
        return { value: x.id, primary: x.shortLabel, secondary: `${x.round} · ${x.year}` + (ro ? " · ✗ Ruled out" : ""), disabled: ro };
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
      if (finished) showEndPopupNTG();
    }
  }
  render();
}

/* ================= RUNNER-UP ================= */
async function gameRunnerUp(date, archive) {
  const g = GAMES[3];
  const data = await loadData("runnerup");
  const pz = puzzleForDate(data.puzzles, date);
  /* Option faces, matched by player NAME (identity aid — the face
     may be from another season, but never another person): first the Shot
     Chart bank's era portraits, then the twin pool's headshots (current
     CDN faces for active players, older pool portraits), then the BR
     headshot map (Stage 1 harvest: name + career-span verified matches,
     placeholder silhouettes rejected). Anything still unmatched gets the
     initials fallback. Same-name different-person traps (Gary Payton
     Sr/Jr, Ron Harper Sr/Jr) are resolved by career span in the BR map
     or stay initials. */
  const ruFaces = {};
  ((await loadData("shots")).puzzles || []).forEach(p => { if (p.portrait && !(p.player in ruFaces)) ruFaces[p.player] = p.portrait; });
  ((await loadData("twin_players")).players || []).forEach(p => {
    const nm = Array.isArray(p) ? p[0] : p.name, pt = Array.isArray(p) ? p[6] : p.portrait;
    if (nm && pt && !(nm in ruFaces)) ruFaces[nm] = pt;
  });
  /* Third source: the BR headshot map (Stage 1 harvest), keyed by
     normName — ruFace() consults it after the two raw-name banks, so
     existing precedence is untouched. */
  const photoMap = await playerPhotoMap();
  const ruFace = n => ruFaces[n] || photoMap[normName(n)] || null;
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
    /* HARD bonus: Runner-Up's base is multiplied by 1.1 (hardMult) —
       see awardBP. Speed floor 4s (retuned 30 Dec 2026), gate min 0. */
    awardBP("runnerup", date, { base: (won2 ? 15 : 0) + (won3 ? 10 : 0), gateMin: 0, floorSecs: 4, revived: revivesUsed > 0, hardMult: 1.1 });
  }
  const opts2 = seededShuffle([pz.second, pz.third, pz.field[3], pz.field[4]].filter(Boolean), date + "ru2");
  const opts3 = seededShuffle(pz.field.slice(2, 5), date + "ru3");
  function optBtn(o, elim, sub) {
    const face = faceHTML(o.player, ruFace(o.player));
    if (elim.includes(o.player)) return `<button class="option-btn face-btn eliminated" disabled>${face}<span class="opt-main"><span class="opt-name">${esc(o.player)}</span><span class="opt-sub">Eliminated by hint</span></span></button>`;
    if (o.player === wrongPick) return `<button class="option-btn face-btn wrong" disabled>${face}<span class="opt-main"><span class="opt-name">${esc(o.player)}</span><span class="opt-sub">Not them — that was your pick</span></span></button>`;
    return `<button class="option-btn face-btn" data-p="${esc(o.player)}" ${revivePending ? "disabled" : ""}>${face}<span class="opt-main"><span class="opt-name">${esc(o.player)}</span>${sub ? `<span class="opt-sub">${sub}</span>` : ""}</span></button>`;
  }
  /* End popup (Runner-Up): fired only when the game reaches stage 2
     (finished) — from the correct-3rd pick and from failStage, which
     is also the revive give-up path, so it can only appear after any
     pending revive has resolved. Winner's portrait via the same
     ruFaces chain as the options (shots bank → twin pool), initials
     fallback. Vote lines use the stored share (and first-place votes
     where the data carries them). */
  function shareData() {
    const bp = bpAwardFor("runnerup", date);
    return { gameTitle: "Runner-Up", dateKey: date,
      headline: won2 ? "Found the runner-up" : "Not this time",
      picSrc: ruFace(pz.winner.player), picName: pz.winner.player,
      chips: [
        { k: "Award", v: `${pz.season} ${pz.award}` },
        { k: "2nd place", v: won2 ? "✓" : "✗" },
        { k: "3rd place", v: won3 ? "✓" : "✗" },
        ...(bp && bp.bp > 0 ? [{ k: "BP earned", v: `+${bp.bp}` }] : []),
      ],
      text: shareFullText("Runner-Up", date, `🥈 ${pz.season} ${pz.award} — 2nd: ${won2 ? "✓" : "✗"} · 3rd: ${won3 ? "✓" : "✗"}${hintsLine(hintsUsed)}${revivedLine(revivesUsed)}${bpShareLine("runnerup", date)}`) };
  }
  function showEndPopupRU() {
    const pic = ruFace(pz.winner.player)
      ? `<img class="win-photo" src="${esc(psrc(ruFace(pz.winner.player)))}" alt="${esc(pz.winner.player)}">`
      : `<span class="avatar win-avatar">${esc(initials(pz.winner.player))}</span>`;
    const votes = o => `${o.share} share${o.first != null ? ` · ${o.first} first-place votes` : ""}`;
    showEndPopup({
      shareId: "ruEndShare", closeId: "ruEndClose", shareData: shareData(),
      picHTML: pic,
      titleHTML: esc(pz.winner.player),
      bodyHTML: `<p class="win-meta">${esc(pz.season)} ${esc(pz.award)} winner</p>
      <div class="hint-stack end-rows">
        <div class="hint-row"><span class="hint-k">2nd</span><span><b>${esc(pz.second.player)}</b> — ${esc(votes(pz.second))} · You: ${won2 ? "✓" : "✗"}</span></div>
        <div class="hint-row"><span class="hint-k">3rd</span><span><b>${esc(pz.third.player)}</b> — ${esc(votes(pz.third))} · You: ${won3 ? "✓" : "✗"}</span></div>
      </div>
      <p class="win-line">${won2 ? "🥈 Runner-Up found" : "🥈 Not this time"}</p>
      ${bpLineHTML("runnerup", date)}`,
    });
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
    if (stage === 2) { finishAward(); render(); showEndPopupRU(); return; }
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
      if (stage === 2) { finishAward(); render(); showEndPopupRU(); return; }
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
        ${ruFace(pz.winner.player) ? `<div class="avatar"><img src="${esc(psrc(ruFace(pz.winner.player)))}" alt=""></div>` : `<div class="avatar">🥇</div>`}<div>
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
    else { const sh = $("#ruShare"); if (sh) sh.addEventListener("click", () => showShareCard(shareData())); }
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
    if (sh) sh.addEventListener("click", () => {
      const bp = bpAwardFor("tree", date);
      showShareCard({ gameTitle: "Trade Tree", dateKey: date,
        headline: `${score}/${blanks} links right`,
        picEmoji: "🌳", picName: "",
        chips: [
          { k: "Links", v: `${score}/${blanks}` },
          { k: "Hints used", v: String(hintsUsed) },
          ...(bp && bp.bp > 0 ? [{ k: "BP earned", v: `+${bp.bp}` }] : []),
        ],
        text: shareFullText("Trade Tree", date,
          legacySummary || `🌳 "${tree.title}" — ${score}/${blanks} links right${hintsLine(hintsUsed)}${revivedLine(revivesUsed)}${bpShareLine("tree", date)}`) });
    });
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
  { id: "hint", name: "Extra Hint", price: 75, icon: "💡", desc: "One extra hint in your wallet, on top of the refill cap. Refills never take it away.",
    owned: () => { const c = currentWallet(); return c.purchased; }, ownedLabel: n => `${n} in wallet`,
    canBuy: () => true, buy: () => { const c = currentWallet(); c.w.purchased += 1; localStorage.setItem(WKEY, JSON.stringify(c.w)); mirrorWrite(); renderHintPill(); } },
  { id: "revive", name: "Extra Revive", price: 120, icon: "🎟", desc: "A revive credit: on your next revive prompt it applies instantly — no simulated ad. Counts toward the usual per-game revive caps.",
    owned: () => reviveCreditCount(), ownedLabel: n => `${n} held`,
    canBuy: () => true, buy: () => { const bp = loadBP(); bp.perks.reviveCredits += 1; saveBP(bp); } },
  { id: "freeze", name: "Streak Freeze", price: 200, icon: "❄️", desc: "Auto-consumed when you'd miss a day: your streak (2+) in that game survives the missed day. One freeze per missed day, per game. Max 2 held.",
    owned: () => loadBP().perks.freezes, ownedLabel: n => `${n} held`,
    canBuy: () => loadBP().perks.freezes < 2, buy: () => { const bp = loadBP(); bp.perks.freezes += 1; saveBP(bp); } },
  { id: "archive", name: "Archive Day Pass", price: 150, icon: "🗂", desc: "Unlocks the full archive — every past puzzle — for the rest of today, no Premium needed.",
    owned: () => hasArchivePass() ? 1 : 0, ownedLabel: () => hasArchivePass() ? "Active today" : "Not active",
    canBuy: () => !hasArchivePass(), buy: () => { const bp = loadBP(); bp.perks.archivePassDate = todayKey(); saveBP(bp); } },
];
function storeBuyBtn(label, price, balance, extraDisabled) {
  const afford = balance >= price;
  const disabled = !afford || extraDisabled;
  const note = !afford ? `Need ${price - balance} more BP` : "";
  return `<button type="button" class="btn" ${disabled ? "disabled" : ""}>${label} — ${price} BP</button>${note ? `<span class="small">${note}</span>` : ""}`;
}
/* ================= PREMIUM STORE (combined build) =================
   A section ON the Store page, below the normal store. Visible to
   everyone — non-premium players see the goods locked ("Premium
   members only" + upsell), which is the point. Premium players buy
   BUFFS with BP (they still spend BP — premium isn't a free pass)
   and premium-exclusive cosmetics. Buffs apply through the EXISTING
   systems: purchased-hint counter, revive credits, freeze inventory,
   and a timed doubleUntil the award pipeline reads.
   Prices (premium-tier sinks; repriced in the 31 Dec 2026 economy
   rebalance): Double Points Pass 500 BP (a full day of doubled
   earnings is the strongest item in the economy — priced like it),
   Hint Bundle 300 (5 hints; single is 75, so the bundle saves 75),
   Revive Bundle 260 (3 credits; single is 120, saves 100), Freeze
   Bundle 280 (2 freezes; single is 200, saves 120 — bundle pricing
   rewards the weekly rhythm).
   COOLDOWNS (owner-approved split): bundles refresh 7 days after
   purchase; the Double Points Pass refreshes after 14 days. Per
   buff, from the purchase timestamp in bp.buffs.lastBuy. */
const BUFF_DEFS = [
  { id: "double", name: "Double Points Day Pass", icon: "✨", price: 500, cdDays: 14,
    desc: "×2 Ball Points on every puzzle award for 24 hours from purchase. The flat daily bonus and achievement grants are not doubled.",
    status: bp => (bp.buffs.doubleUntil > Date.now()) ? `<span class="buff-active">Active — doubles until ${new Date(bp.buffs.doubleUntil).toLocaleString()}</span>` : "Not active",
    apply: bp => { bp.buffs.doubleUntil = Date.now() + 86400000; } },
  { id: "hints", name: "Hint Bundle", icon: "💡", price: 300, cdDays: 7,
    desc: "Five purchased hints in your wallet (single hints are 75 BP each). Refills never take purchased hints away.",
    status: () => `${currentWallet().purchased} purchased hints in wallet`,
    apply: () => { const c = currentWallet(); c.w.purchased += 5; localStorage.setItem(WKEY, JSON.stringify(c.w)); mirrorWrite(); renderHintPill(); } },
  { id: "revives", name: "Revive Bundle", icon: "🎟", price: 260, cdDays: 7,
    desc: "Three revive credits (single credits are 120 BP each) — each applies instantly on a revive prompt, no simulated ad.",
    status: () => `${reviveCreditCount()} credits held`,
    apply: bp => { bp.perks.reviveCredits += 3; } },
  { id: "freezes", name: "Freeze Bundle", icon: "❄️", price: 280, cdDays: 7,
    desc: "Two Streak Freezes (single freezes are 200 BP each). Premium stockpile: bundle buys may take you past the normal 2-held cap — the 7-day cooldown is the limit instead.",
    status: () => `${loadBP().perks.freezes} freezes held`,
    apply: bp => { bp.perks.freezes += 2; } },
];
function buffCooldownUntil(bp, def) {
  const last = (bp.buffs.lastBuy || {})[def.id] || 0;
  return last ? last + def.cdDays * 86400000 : 0;
}
function fmtCountdown(ms) {
  const d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000), m = Math.ceil((ms % 3600000) / 60000);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(m, 1)}m`;
}
let storeTickTimer = null;
/* Store tab state (31 Dec 2026 reorganisation): the Store is three
   tabs — Perks / Cosmetics / Premium Store — with exactly one panel
   visible. route() resets this to "perks" on a fresh Store visit;
   buy/equip re-renders call renderStore() directly, so the player's
   tab choice persists while they stay on the page. */
let storeTab = "perks";
const STORE_TABS = [
  { id: "perks", label: "🎁 Perks" },
  { id: "cosmetics", label: "🎨 Cosmetics" },
  { id: "premium", label: "⭐ Premium Store" },
];
function renderStore(params) {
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
  const cosRow = c => {
    const owned = bp.cosmetics.owned.includes(c.id);
    const equipped = bp.cosmetics.equipped[c.cat] === c.key;
    const avail = cosmeticAvailable(c);
    const claimable = !owned && !!c.premiumFree && isPremium();
    let action;
    if (claimable) action = `<span data-claim="${c.id}"><button type="button" class="btn">Claim — FREE for Premium</button></span>`;
    else if (!owned) action = `<span data-cos="${c.id}">${storeBuyBtn("Buy", c.price, bal, !avail)}</span>${!avail ? `<span class="small">${c.limited ? "Not this week" : "Out of season"}</span>` : ""}${c.premiumFree ? `<span class="small">FREE for Premium</span>` : ""}`;
    else if (equipped) action = `<button type="button" class="btn ghost" data-unequip="${c.cat}">Equipped ✓ — unequip</button>`;
    else action = `<button type="button" class="btn" data-equip="${c.id}">Equip</button>`;
    const icon = c.cat === "pic" ? avatarHTML("store-av", c.key, null)
      : c.cat === "frame" ? avatarHTML("store-av", null, c.key)
      : c.cat === "theme" ? "🎨" : c.cat === "share" ? "🃏" : c.cat === "flame" ? flameItemIcon(c) : "🧊";
    const priceLine = owned ? "Owned" : claimable ? "FREE for Premium · or " + c.price + " BP" : c.price + " BP";
    return `<div class="store-item">
      <div class="store-main"><span class="store-icon">${icon}</span>
        <div><div class="store-name">${esc(c.name)} <span class="tag">${esc(c.kind)}</span></div><div class="small">${esc(c.desc)}</div>
        <div class="small">${priceLine}</div></div></div>
      <div class="store-buy">${action}</div></div>`;
  };
  const cosRows = COSMETICS.filter(c => !c.limited && !c.premiumStore && !c.unlisted && c.cat !== "pic" && c.cat !== "frame").map(cosRow).join("");
  const profileRows = COSMETICS.filter(c => !c.limited && !c.premiumStore && !c.unlisted && (c.cat === "pic" || c.cat === "frame")).map(cosRow).join("");
  /* Achievement-reward cosmetics (unlisted) appear as equip rows in
     the profile section once owned — they are never listed for sale. */
  const rewardRows = COSMETICS.filter(c => c.unlisted && bp.cosmetics.owned.includes(c.id)).map(cosRow).join("");
  const lim = limitedItem();
  const defaultPicRow = `<div class="store-item">
      <div class="store-main"><span class="store-icon">${avatarHTML("store-av", null, null)}</span>
        <div><div class="store-name">Classic Ball <span class="tag">Profile picture · Default</span></div><div class="small">Your starter ball — it turns gold while Premium is active.</div>
        <div class="small">Owned</div></div></div>
      <div class="store-buy">${bp.cosmetics.equipped.pic === null ? `<span class="small">Equipped ✓</span>` : `<button type="button" class="btn ghost" data-unequip="pic">Equip default</button>`}</div></div>`;
  const defaultFrameRow = `<div class="store-item">
      <div class="store-main"><span class="store-icon">${avatarHTML("store-av", null, null)}</span>
        <div><div class="store-name">Bronze Ring <span class="tag">Profile frame · Default</span></div><div class="small">The standard thin bronze ring every player starts with.</div>
        <div class="small">Owned</div></div></div>
      <div class="store-buy">${bp.cosmetics.equipped.frame === null ? `<span class="small">Equipped ✓</span>` : `<button type="button" class="btn ghost" data-unequip="frame">Equip default</button>`}</div></div>`;
  /* Premium Store rows (buffs + premium cosmetics). */
  const prem = isPremium();
  const buffRows = BUFF_DEFS.map(def => {
    const until = buffCooldownUntil(bp, def);
    const cdLeft = until - Date.now();
    let action, wrapAttr;
    if (!prem) { action = `<button type="button" class="btn" disabled>Premium only</button>`; wrapAttr = `data-buffwrap="${def.id}"`; }
    else if (cdLeft > 0) { action = `<span class="buff-cd" data-cd-until="${until}">Refreshes in ${fmtCountdown(cdLeft)}</span>`; wrapAttr = `data-buffwrap="${def.id}"`; }
    else { action = storeBuyBtn("Buy", def.price, bal, false); wrapAttr = `data-buff="${def.id}"`; }
    return `<div class="store-item">
      <div class="store-main"><span class="store-icon">${def.icon}</span>
        <div><div class="store-name">${def.name} <span class="tag">Premium buff</span></div><div class="small">${def.desc}</div>
        <div class="small">${def.status(bp)}</div></div></div>
      <div class="store-buy" ${wrapAttr}>${action}</div></div>`;
  }).join("");
  const premCosRow = c => {
    const owned = bp.cosmetics.owned.includes(c.id);
    const equipped = bp.cosmetics.equipped[c.cat] === c.key;
    let action;
    if (!owned && !prem) action = `<button type="button" class="btn" disabled>Premium only</button>`;
    else if (!owned && c.premiumFree) action = `<span data-pclaim="${c.id}"><button type="button" class="btn">Claim — FREE for Premium</button></span>`;
    else if (!owned) action = `<span data-pcos="${c.id}">${storeBuyBtn("Buy", c.price, bal, false)}</span>`;
    else if (equipped) action = `<button type="button" class="btn ghost" data-unequip="${c.cat}">Equipped ✓ — unequip</button>`;
    else action = `<button type="button" class="btn" data-equip="${c.id}">Equip</button>`;
    const icon = c.cat === "pic" ? avatarHTML("store-av", c.key, null)
      : c.cat === "frame" ? avatarHTML("store-av", null, c.key)
      : c.cat === "share" ? "🃏" : "🎨";
    const priceLine = owned ? "Owned" : !prem ? `${c.price} BP · Premium members only` : c.premiumFree ? "FREE for Premium · or " + c.price + " BP" : c.price + " BP";
    return `<div class="store-item">
      <div class="store-main"><span class="store-icon">${icon}</span>
        <div><div class="store-name">${esc(c.name)} <span class="tag">${esc(c.kind)}</span></div><div class="small">${esc(c.desc)}</div>
        <div class="small">${priceLine}</div></div></div>
      <div class="store-buy">${action}</div></div>`;
  };
  const premCosRows = COSMETICS.filter(c => c.premiumStore).map(premCosRow).join("");
  /* Tabbed layout (31 Dec 2026): three panels, exactly one visible.
     Every item lives in exactly one panel; all panels stay in the
     DOM (inactive ones carry the hidden attribute) so buy/claim
     bindings below are bound once, uniformly, after the render. */
  const tabBar = `<div class="mode-tabs store-tabs" role="tablist" aria-label="Store sections">${STORE_TABS.map(t =>
    `<button type="button" class="mode-tab ${storeTab === t.id ? "active" : ""}" role="tab" aria-selected="${storeTab === t.id}" data-store-tab="${t.id}">${t.label}</button>`).join("")}</div>`;
  const panelAttrs = id => `class="store-panel" data-store-panel="${id}"${storeTab === id ? "" : " hidden"}`;
  view.innerHTML = `<a class="back-link" href="#/">← All games</a>
    ${toastHTML()}
    <div class="panel">
      <div class="game-head"><h2>🛒 Store</h2>
      <p>Your balance: <b>🪙 ${bal} BP</b> · Lifetime earned: ${bp.totalEarned} BP. Points are earned by finishing puzzles — streaks multiply them (see the Heat Check dropdown in the header). BP never buys anything with real-world value.</p></div>
      ${tabBar}
      <section ${panelAttrs("perks")}>
      <h3 class="store-h">Perks</h3>
      ${perkRows}
      <h3 class="store-h">Points packs &amp; Premium</h3>
      ${[["PACK_500", "500", 2.99], ["PACK_1200", "1,200", 5.99], ["PACK_3000", "3,000", 11.99]].map(([key, amt, price]) => `
      <div class="store-item"><div class="store-main"><span class="store-icon">💳</span>
        <div><div class="store-name">${amt} BP pack</div><div class="small">${amt} Ball Points — $${price.toFixed(2)}${priceApprox(price)} (USD). Credited to your account automatically once Stripe confirms the payment.</div></div></div>
        <div class="store-buy">${payControlHTML(key, "Buy")}</div></div>`).join("")}
      ${payGuestNoteHTML("PACK_500", "points land")}
      <div class="store-item"><div class="store-main"><span class="store-icon">⭐</span>
        <div><div class="store-name">CheckBall Premium</div><div class="small">US$2.99/mo${priceApprox(2.99)} or US$19.99/yr${priceApprox(19.99)} — or 3,000 BP for 30 days once accounts land. <a href="#/premium" style="text-decoration:underline">See what Premium includes</a>.</div></div></div>
        <div class="store-buy">${paymentLink("PREMIUM_MONTHLY") ? `<a class="btn" href="#/premium">Get Premium</a>` : `<button type="button" class="btn" disabled>Coming at launch</button>`}</div></div>
      </section>
      <section ${panelAttrs("cosmetics")}>
      <h3 class="store-h">Limited — this week only</h3>
      <div data-limited="${lim.id}">${cosRow(lim)}</div>
      <h3 class="store-h">Profile pictures &amp; frames</h3>
      ${defaultPicRow}
      ${defaultFrameRow}
      ${profileRows}
      ${rewardRows}
      <h3 class="store-h">Cosmetics</h3>
      ${cosRows}
      </section>
      <section ${panelAttrs("premium")}>
      <h3 class="store-h">⭐ Premium Store</h3>
      ${prem ? "" : `<div class="prem-lock">🔒 <b>Premium members only.</b> Buffs and exclusive cosmetics live here — window-shopping is free. <a href="#/premium">See what Premium includes</a>.</div>`}
      ${buffRows}
      ${premCosRows}
      </section>
    </div>`;
  $$("[data-store-tab]").forEach(btn => btn.addEventListener("click", () => {
    if (storeTab === btn.dataset.storeTab) return;
    storeTab = btn.dataset.storeTab;
    renderStore();
  }));
  $$("[data-perk]").forEach(wrap => {
    const btn = wrap.querySelector("button");
    if (btn) btn.addEventListener("click", () => {
      const def = PERK_DEFS.find(p => p.id === wrap.dataset.perk);
      const cur = loadBP();
      if (!def || cur.balance < def.price || !def.canBuy()) return;
      cur.balance -= def.price;
      cur.totalSpent += def.price;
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
      if (!item || cur.balance < item.price || cur.cosmetics.owned.includes(item.id) || !cosmeticAvailable(item)) return;
      cur.balance -= item.price;
      cur.totalSpent += item.price;
      cur.cosmetics.owned.push(item.id);
      saveBP(cur);
      renderBPPill();
      renderStore();
    });
  });
  $$("[data-claim]").forEach(wrap => {
    const btn = wrap.querySelector("button");
    if (btn) btn.addEventListener("click", () => {
      const item = COSMETICS.find(c => c.id === wrap.dataset.claim);
      const cur = loadBP();
      if (!item || !item.premiumFree || !isPremium() || cur.cosmetics.owned.includes(item.id)) return;
      cur.cosmetics.owned.push(item.id); // Premium claim: 0 BP, owned permanently
      saveBP(cur);
      renderBPPill();
      renderStore();
    });
  });
  $$("[data-buff]").forEach(wrap => {
    const btn = wrap.querySelector("button");
    if (btn) btn.addEventListener("click", () => {
      const def = BUFF_DEFS.find(b => b.id === wrap.dataset.buff);
      const cur = loadBP();
      if (!def || !isPremium() || cur.balance < def.price) return;
      if (buffCooldownUntil(cur, def) > Date.now()) return; // on cooldown — no button is rendered, but never trust the DOM
      cur.balance -= def.price;
      cur.totalSpent += def.price;
      cur.stats.premStoreBuys += 1;
      cur.buffs.lastBuy[def.id] = Date.now();
      def.apply(cur); // hints apply touches the hint wallet; the rest mutate cur
      saveBP(cur);
      renderBPPill();
      renderStore();
    });
  });
  $$("[data-pcos]").forEach(wrap => {
    const btn = wrap.querySelector("button");
    if (btn) btn.addEventListener("click", () => {
      const item = COSMETICS.find(c => c.id === wrap.dataset.pcos);
      const cur = loadBP();
      if (!item || !item.premiumStore || !isPremium() || cur.balance < item.price || cur.cosmetics.owned.includes(item.id)) return;
      cur.balance -= item.price;
      cur.totalSpent += item.price;
      cur.stats.premStoreBuys += 1;
      cur.cosmetics.owned.push(item.id);
      saveBP(cur);
      renderBPPill();
      renderStore();
    });
  });
  $$("[data-pclaim]").forEach(wrap => {
    const btn = wrap.querySelector("button");
    if (btn) btn.addEventListener("click", () => {
      const item = COSMETICS.find(c => c.id === wrap.dataset.pclaim);
      const cur = loadBP();
      if (!item || !item.premiumFree || !isPremium() || cur.cosmetics.owned.includes(item.id)) return;
      cur.cosmetics.owned.push(item.id); // Premium claim: 0 BP, owned permanently
      cur.stats.premStoreBuys += 1;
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
  wirePaySigninButtons(); // guest pack buttons route to sign-in (no-op when links unset / signed in)
  /* Buff cooldown countdowns tick while the Store is open (every
     20s — the display granularity is minutes). The timer kills
     itself as soon as no countdown element is in the document, so
     navigating away cleans it up without a route hook. */
  if (storeTickTimer) { clearInterval(storeTickTimer); storeTickTimer = null; }
  if (document.querySelector("[data-cd-until]")) {
    storeTickTimer = setInterval(() => {
      const els = document.querySelectorAll("[data-cd-until]");
      if (!els.length) { clearInterval(storeTickTimer); storeTickTimer = null; return; }
      els.forEach(el => {
        const left = Number(el.getAttribute("data-cd-until")) - Date.now();
        el.textContent = left > 0 ? "Refreshes in " + fmtCountdown(left) : "Available now — reopen the Store";
      });
    }, 20000);
  }
}

/* ================= INVENTORY (1 Jan 2027) =================
   Everything the player owns, in one place — reached from the top
   of the account menu (#/inventory). Two tabs, modelled on the
   Store's tab pattern:
   · Cosmetics — owned items only, grouped by category: Rings
     (cat "frame") and Icons (cat "pic") first — the names Gianni
     asked for — then App themes, Share cards, Flame styles and
     Court tints, so nothing owned is hidden. The default Classic
     Ball icon and Bronze Ring are owned-by-default rows, exactly
     as the avatar system treats them (equipped.pic/frame === null
     means the default). Equip/unequip uses the SAME state writes
     as the Store (cosmetics.equipped[cat] = key / null, saveBP,
     applyCosmetics) — no parallel equip logic.
   · Perks — what the player currently holds, read from the
     existing state only: purchased hints (hint wallet), revive
     credits, streak freezes, an active Archive Day Pass, and the
     Premium Store buffs (bp.buffs). The Double Points Pass shows
     active/inactive + time remaining; buffs never bought render
     as greyed "Not owned" rows. No economy or pricing changes. */
let inventoryTab = "cosmetics";
const INV_TABS = [
  { id: "cosmetics", label: "🎨 Cosmetics" },
  { id: "perks", label: "🎁 Perks" },
];
const INV_COS_GROUPS = [
  { cat: "frame", label: "Rings" },
  { cat: "pic", label: "Icons" },
  { cat: "theme", label: "App themes" },
  { cat: "share", label: "Share cards" },
  { cat: "flame", label: "Flame styles" },
  { cat: "court", label: "Court tints" },
];
function renderInventory() {
  checkAchievements();
  const bp = loadBP();
  const invCosRow = c => {
    const equipped = bp.cosmetics.equipped[c.cat] === c.key;
    const icon = c.cat === "pic" ? avatarHTML("store-av", c.key, null)
      : c.cat === "frame" ? avatarHTML("store-av", null, c.key)
      : c.cat === "theme" ? "🎨" : c.cat === "share" ? "🃏" : c.cat === "flame" ? flameItemIcon(c) : "🧊";
    const action = equipped
      ? `<button type="button" class="btn ghost" data-unequip="${c.cat}">Equipped ✓ — unequip</button>`
      : `<button type="button" class="btn" data-equip="${c.id}">Equip</button>`;
    return `<div class="store-item">
      <div class="store-main"><span class="store-icon">${icon}</span>
        <div><div class="store-name">${esc(c.name)} <span class="tag">${esc(c.kind)}</span></div><div class="small">${esc(c.desc)}</div>
        <div class="small">Owned</div></div></div>
      <div class="store-buy">${action}</div></div>`;
  };
  const invDefaultRow = cat => {
    const isPic = cat === "pic";
    const name = isPic ? "Classic Ball" : "Bronze Ring";
    const kind = isPic ? "Profile picture · Default" : "Profile frame · Default";
    const desc = isPic ? "Your starter ball — it turns gold while Premium is active." : "The standard thin bronze ring every player starts with.";
    const equipped = bp.cosmetics.equipped[cat] === null;
    return `<div class="store-item">
      <div class="store-main"><span class="store-icon">${avatarHTML("store-av", null, null)}</span>
        <div><div class="store-name">${name} <span class="tag">${kind}</span></div><div class="small">${desc}</div>
        <div class="small">Owned</div></div></div>
      <div class="store-buy">${equipped ? `<span class="small">Equipped ✓</span>` : `<button type="button" class="btn ghost" data-unequip="${cat}">Equip default</button>`}</div></div>`;
  };
  const cosGroups = INV_COS_GROUPS.map(g => {
    let rows = "";
    if (g.cat === "pic" || g.cat === "frame") rows += invDefaultRow(g.cat);
    rows += COSMETICS.filter(c => c.cat === g.cat && bp.cosmetics.owned.includes(c.id)).map(invCosRow).join("");
    if (!rows) rows = `<p class="small">Nothing here yet — find more in the <a href="#/store">Store</a>.</p>`;
    return `<h3 class="store-h">${g.label}</h3>${rows}`;
  }).join("");
  /* Perks tab: held items first (only rows the player actually
     holds), then the buff list — active/bought buffs as normal
     rows, never-bought ones greyed as "Not owned". */
  const held = [];
  const purchHints = currentWallet().purchased;
  if (purchHints > 0) held.push({ icon: "💡", name: "Purchased hints", line: `${purchHints} in your hint wallet — they never expire and refills never take them away.` });
  if (bp.perks.reviveCredits > 0) held.push({ icon: "🎟", name: "Revive credits", line: `${bp.perks.reviveCredits} held — each applies instantly on a revive prompt, no simulated ad.` });
  if (bp.perks.freezes > 0) held.push({ icon: "❄️", name: "Streak Freezes", line: `${bp.perks.freezes} held — auto-consumed when a missed day would break a streak of 2+.` });
  if (hasArchivePass()) held.push({ icon: "🗂", name: "Archive Day Pass", line: "Active today — the full archive is unlocked until midnight." });
  const heldRows = held.length ? held.map(h => `<div class="store-item">
      <div class="store-main"><span class="store-icon">${h.icon}</span>
        <div><div class="store-name">${h.name}</div><div class="small">${h.line}</div></div></div></div>`).join("")
    : `<p class="small">You don't own any perks yet — see the <a href="#/store">Store</a>.</p>`;
  const buffRows = BUFF_DEFS.map(def => {
    const bought = !!((bp.buffs.lastBuy || {})[def.id]);
    if (def.id === "double") {
      const left = bp.buffs.doubleUntil - Date.now();
      if (left > 0) return `<div class="store-item">
      <div class="store-main"><span class="store-icon">${def.icon}</span>
        <div><div class="store-name">${def.name} <span class="tag">Premium buff</span></div><div class="small">${def.desc}</div>
        <div class="small"><span class="buff-active">Active — doubles until ${new Date(bp.buffs.doubleUntil).toLocaleString()} (${fmtCountdown(left)} left)</span></div></div></div></div>`;
    }
    const status = bought ? def.status(bp) + ` · last bought ${new Date(bp.buffs.lastBuy[def.id]).toLocaleDateString()}`
      : "Not owned";
    return `<div class="store-item${bought ? "" : " inv-dim"}">
      <div class="store-main"><span class="store-icon">${def.icon}</span>
        <div><div class="store-name">${def.name} <span class="tag">Premium buff</span></div><div class="small">${def.desc}</div>
        <div class="small">${status}</div></div></div></div>`;
  }).join("");
  const tabBar = `<div class="mode-tabs store-tabs" role="tablist" aria-label="Inventory sections">${INV_TABS.map(t =>
    `<button type="button" class="mode-tab ${inventoryTab === t.id ? "active" : ""}" role="tab" aria-selected="${inventoryTab === t.id}" data-inv-tab="${t.id}">${t.label}</button>`).join("")}</div>`;
  const panelAttrs = id => `class="store-panel" data-inv-panel="${id}"${inventoryTab === id ? "" : " hidden"}`;
  view.innerHTML = `<a class="back-link" href="#/">← All games</a>
    ${toastHTML()}
    <div class="panel">
      <div class="game-head"><h2>🎒 Inventory</h2>
      <p>Everything you own. Equip cosmetics here — perks apply automatically in your games. Buy more in the <a href="#/store">Store</a>.</p></div>
      ${tabBar}
      <section ${panelAttrs("cosmetics")}>
      ${cosGroups}
      </section>
      <section ${panelAttrs("perks")}>
      <h3 class="store-h">Held perks</h3>
      ${heldRows}
      <h3 class="store-h">Buffs</h3>
      ${buffRows}
      </section>
    </div>`;
  $$("[data-inv-tab]").forEach(btn => btn.addEventListener("click", () => {
    if (inventoryTab === btn.dataset.invTab) return;
    inventoryTab = btn.dataset.invTab;
    renderInventory();
  }));
  $$("[data-equip]").forEach(btn => btn.addEventListener("click", () => {
    const item = COSMETICS.find(c => c.id === btn.dataset.equip);
    const cur = loadBP();
    if (!item || !cur.cosmetics.owned.includes(item.id)) return;
    cur.cosmetics.equipped[item.cat] = item.key;
    saveBP(cur);
    applyCosmetics();
    renderInventory();
  }));
  $$("[data-unequip]").forEach(btn => btn.addEventListener("click", () => {
    const cur = loadBP();
    cur.cosmetics.equipped[btn.dataset.unequip] = null;
    saveBP(cur);
    applyCosmetics();
    renderInventory();
  }));
}

/* Achievements live on their own page since 31 Dec 2026 (the owner
   didn't want them buried in the Store). Same three-tier display,
   locked states and progress as the old Store section rendered —
   only the address changed: #/achievements. */
function renderAchievements() {
  checkAchievements();
  const bp = loadBP();
  const prem = isPremium();
  /* Locked tiers still list every achievement (conditions
     visible) — the lock is on tracking. */
  const achRow = (a, tierLocked, lockMsg) => {
    const un = bp.achievements[a.id];
    const grantName = a.grant ? ((COSMETICS.find(c => c.id === a.grant) || {}).name || "Cosmetic") : null;
    const reward = (grantName ? grantName + " + " : "") + `+${a.bp} BP`;
    return `<div class="store-item"><div class="store-main"><span class="store-icon">${un ? "🏆" : "🔒"}</span>
      <div><div class="store-name">${esc(a.name)} — ${reward}</div><div class="small">${esc(a.desc)}</div>
      <div class="small">${un ? "Unlocked ✓" : tierLocked ? lockMsg : "Progress: " + esc(a.prog())}</div></div></div></div>`;
  };
  const guestAchRows = ACHIEVEMENTS.map(a => achRow(a, false, "")).join("");
  const acctTierLocked = !isSignedIn();
  const acctAchRows = ACCOUNT_ACHIEVEMENTS.map(a => achRow(a, acctTierLocked, "Locked — sign in to unlock tracking")).join("");
  const premTierLocked = !prem;
  const premAchRows = PREMIUM_ACHIEVEMENTS.map(a => achRow(a, premTierLocked, "Locked — Premium members only")).join("");
  const unlockedCount = ALL_ACHIEVEMENTS.filter(a => bp.achievements[a.id]).length;
  view.innerHTML = `<a class="back-link" href="#/">← All games</a>
    ${toastHTML()}
    <div class="panel">
      <div class="game-head"><h2 id="achievementsSection">🏆 Achievements</h2>
      <p><b>${unlockedCount}/${ALL_ACHIEVEMENTS.length}</b> unlocked. Achievements pay out Ball Points the moment you earn them — Guest achievements track for everyone, Account achievements switch on when you sign in, and Premium achievements track while Premium is active.</p></div>
      <h4 class="ach-tier">Guest achievements</h4>
      ${guestAchRows}
      <h4 class="ach-tier">Account achievements</h4>
      ${acctTierLocked ? `<p class="small">🔒 Sign in to unlock this tier — accounts arrive at launch; tracking switches on when you sign in.</p>` : ""}
      ${acctAchRows}
      <h4 class="ach-tier">Premium achievements</h4>
      ${premTierLocked ? `<p class="small">🔒 Premium members only — this tier tracks while Premium is active.</p>` : ""}
      ${premAchRows}
    </div>`;
}

function renderPremium() {
  const linksLive = !!paymentLink("PREMIUM_MONTHLY") || !!paymentLink("PREMIUM_YEARLY");
  const state = premiumState();
  view.innerHTML = `<a class="back-link" href="#/">← All games</a>
  <div class="panel"><h2 style="margin-top:0">⭐ CheckBall Premium</h2>
  ${state.active ? `<p class="small">⭐ <b>Premium is active</b> on this account — via ${esc(premiumSourceLabel())}.${state.source === "bp" ? " Redeemed Premium includes every perk except the +50% points boost." : ""}</p>`
    : linksLive ? `<p class="small">Premium is live — pick a plan below and check out with Stripe. Your premium switches on automatically the moment the payment lands.</p>`
    : `<p class="small">Premium switches on at launch, with accounts and payments. Until then this page is the full menu — and during this local preview you can simulate Premium by adding <b>?premium=1</b> to the URL.</p>`}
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
  <p class="small"><b>US$2.99/month${priceApprox(2.99)}</b> or <b>US$19.99/year${priceApprox(19.99)}</b>. Or redeem <b>3,000 BP</b> for 30 days (once per 90 days, no points boost on redeemed months) once accounts land.</p>
  <p class="small">Prices in US dollars; local equivalents are approximate — exact local pricing arrives at checkout at launch.</p>
  <div class="row-flex">${payControlHTML("PREMIUM_MONTHLY", "Subscribe — Monthly")}
  ${payControlHTML("PREMIUM_YEARLY", "Subscribe — Yearly")}
  <a class="btn ghost" href="#/store">Earn BP in the Store</a></div>
  ${payGuestNoteHTML("PREMIUM_MONTHLY")}
  </div>`;
  wirePaySigninButtons();
}

/* Post-checkout landing (Stripe Payment Links redirect here).
   The webhook worker applies premium / BP server-side, usually
   within seconds; this page sets expectations honestly instead of
   pretending the client can see the payment. */
function renderPremiumSuccess() {
  view.innerHTML = `<a class="back-link" href="#/">← All games</a>
  <div class="panel"><h2 style="margin-top:0">🎉 Payment received — thank you!</h2>
  <p>Your payment is in. Premium (or your Ball Points) lands on your account <b>within a minute or two</b> — it's applied server-side the moment Stripe confirms the payment.</p>
  <p class="small">Don't see it yet? Pull to refresh, or sign out and back in — signing in re-syncs your account from the cloud, which is where the update lands. If it's still missing after a few minutes, check the email Stripe sent you is the one on your CheckBall account.</p>
  <div class="row-flex"><a class="btn" href="#/">Back to today's games</a>
  <a class="btn ghost" href="#/premium">See your Premium</a></div></div>`;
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
  <p class="small"><b>🪙 Ball Points (BP)</b> — finishing a puzzle earns BP: better play pays more, each game's streak multiplies its payout (the Heat Check dropdown in the header shows your current multipliers), and any run finished after a revive earns at half rate. Implausibly fast finishes earn the minimum — points reward playing, not replaying. BP is spent in the <a href="#/store" style="text-decoration:underline">Store</a> on hints, revives, streak freezes, archive passes and cosmetics. It never converts to money or anything with real-world value.</p>
  <div class="yt-box"><div><b>Watch NBAnalytics on YouTube</b><span>The NBA analytics channel behind CheckBall — new videos and Shorts every week.</span></div><a class="btn yt-btn" href="https://www.youtube.com/@NBAnalytics23" target="_blank" rel="noopener">▶ @NBAnalytics23</a></div>
  <p class="small"><b>🔒 Privacy</b> — what data the site holds (almost none), and how to delete your account: see the <a href="#/privacy" style="text-decoration:underline">Privacy Policy</a>.</p>
  <p class="small">CheckBall is a fan project. Not affiliated with the NBA.</p></div>`;
}

/* ================= PRIVACY ================= */
function renderPrivacy() {
  view.innerHTML = `<a class="back-link" href="#/">← All games</a>
  <div class="panel"><h2 style="margin-top:0">Privacy Policy</h2>
  <p class="small">CheckBall is a small fan-made games site. This page explains, in plain English, what data the site holds and what you can do about it.</p>
  <p class="small"><b>Playing as a guest.</b> If you don't sign in, everything stays on your device: your Ball Points, streaks, results and settings are stored in your browser (local storage, plus a cookie and an IndexedDB backup so a casual clear doesn't wipe them). Your own play data never leaves your device — the one exception is the anonymous daily tally below, which carries no identity at all.</p>
  <p class="small"><b>Anonymous play counts.</b> Signed in or not, the site counts how many times each game is started and finished each day, so we can see which games actually get played. It's just numbers on a day: no account, name, device or anything else about you is attached to the count.</p>
  <p class="small"><b>Signing in.</b> Sign-in is optional and uses Google (via Firebase Authentication). When you sign in we receive your Google account email address, display name and profile photo, and we store your game data — Ball Points, streaks, puzzle results, hints, cosmetics and achievements — in a cloud database (Google Firestore) tied to your account, so it follows you across devices. That's the whole list: we don't collect anything else about you, and we never see your Google password.</p>
  <p class="small"><b>Payments.</b> Premium subscriptions and points packs are handled by Stripe. Your card details go to Stripe, never to us — we hold no payment-card data at all, only the fact that a purchase happened.</p>
  <p class="small"><b>Advertising.</b> Once approved, the site will show ads through Google AdSense. Google and its partners may use cookies to serve and measure those ads, including personalised ads where you've consented to that in your Google settings. Premium members will see no ads.</p>
  <p class="small"><b>Cookies.</b> The site itself sets one functional cookie (a backup copy of your game state) and, once ads are live, AdSense cookies as described above. Apart from the anonymous play counts above, there is no other tracking or analytics.</p>
  <p class="small"><b>Deleting your account.</b> Signed-in players can delete their account at any time with the "Delete my account" button at the bottom of this page. That permanently deletes your cloud save and your sign-in, and clears CheckBall data stored on the device you're using. It can't be undone.</p>
  <p class="small"><b>Contact.</b> Questions about your data: giannicapomolla@gmail.com.</p>
  <p class="small">CheckBall is a fan project. Not affiliated with the NBA.</p>${isSignedIn() ? `
  <p style="margin:16px 0 2px"><button type="button" class="btn danger privacy-delete"><span aria-hidden="true">🗑️</span> Delete my account</button></p>` : ""}</div>`;
  const delBtn = view.querySelector(".privacy-delete");
  if (delBtn) delBtn.addEventListener("click", cbConfirmDelete);
}

/* Header popout wiring (Heat Check + Account): each button toggles
   its own floating bubble (stopPropagation so the document handler
   doesn't instantly re-close it); opening one closes the other;
   clicks outside both wraps close both; Escape closes whichever is
   open and returns focus to its button; clicking a link inside a
   popout closes it (route() also closes both on navigation). Focus
   stays on the button while open — a disclosure pattern, with the
   popout's links reachable by Tab. The Account popout's Log out row
   signs out of Firebase (when wired) and clears the seam, then
   re-renders the guest branch; Sign in / Create account start the
   Google flow. Account deletion lives on the Privacy page, whose
   Delete button opens the same confirm step (cbConfirmDelete). */
(function wireHeaderPopouts() {
  const heatBtn = $("#heatBtn"), heatDD = $("#heatDropdown");
  const acctBtn = $("#acctBtn"), acctDD = $("#acctDropdown");
  if (heatBtn && heatDD) {
    heatBtn.addEventListener("click", e => { e.stopPropagation(); setHeatOpen(!heatOpen); });
    heatDD.addEventListener("click", e => {
      if (e.target.closest("[data-close-popouts]")) { setHeatOpen(false); return; }
      if (e.target.closest("a")) setHeatOpen(false);
    });
  }
  if (acctBtn && acctDD) {
    acctBtn.addEventListener("click", e => { e.stopPropagation(); setAcctOpen(!acctOpen); });
    acctDD.addEventListener("click", e => {
      if (e.target.closest("[data-close-popouts]")) { setAcctOpen(false); return; }
      if (e.target.closest(".acct-signin") || e.target.closest(".acct-create")) {
        /* Both buttons start the same Google sign-in (Phase 1.5):
           a first-time player creates their account in the Google
           flow itself. The auth listener flips the popout to the
           signed-in branch when it completes. */
        e.stopPropagation();
        cbSignIn();
        return;
      }
      if (e.target.closest(".acct-logout")) {
        /* stopPropagation: the re-render replaces the clicked button,
           so by the time the event reached the document handler its
           target would be detached and look like an outside click —
           the popout must stay open on the guest branch. */
        e.stopPropagation();
        cbSignOut();
        return;
      }
      if (e.target.closest("a")) setAcctOpen(false);
    });
  }
  const popBd = $("#popBackdrop");
  if (popBd) popBd.addEventListener("click", () => closePopouts());
  document.addEventListener("click", e => {
    if (heatOpen && !e.target.closest(".heat-wrap")) setHeatOpen(false);
    if (acctOpen && !e.target.closest(".acct-wrap")) setAcctOpen(false);
  });
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (heatOpen) { setHeatOpen(false); if (heatBtn) heatBtn.focus(); }
    else if (acctOpen) { setAcctOpen(false); if (acctBtn) acctBtn.focus(); }
  });
})();

cbFirebaseInit();
idbMirrorRestore();
route();
