/* =====================================================================
   CheckBall — Stripe webhook worker (Cloudflare Worker, single file)
   =====================================================================
   Receives Stripe webhook events at POST /stripe-webhook and applies
   them to the buyer's Firestore user doc (users/{uid}):

   · checkout.session.completed, mode=subscription
       → premium = { active: true, source: "stripe", since: <ms> },
         plus stripeCustomerId / stripeSubscriptionId on the doc
         (the ids make the cancellation lookup below possible).
   · checkout.session.completed, mode=payment  (a Ball Points pack)
       → credits the pack's BP to the doc's bp store: balance and
         totalEarned increase, and a ledger entry is appended at
         bp.awards["stripe:<session id>"] — the same awards map the
         site itself writes, so the credit shows in the player's own
         records. The session id in the key makes the credit
         IDEMPOTENT: Stripe retries never double-pay.
   · customer.subscription.deleted (and .updated with status
     "canceled")
       → finds the user by stripeSubscriptionId and sets
         premium.active = false.

   The site identifies the buyer by appending
   ?client_reference_id=<Firebase uid> to every Payment Link
   (see PAYMENTS in site/app.js). No uid → nothing to credit; the
   event is acknowledged so Stripe stops retrying.

   Dependency-free: WebCrypto + fetch only. Secrets (Worker env):
     SA_JSON               — full Firebase service-account JSON
     STRIPE_WEBHOOK_SECRET — the webhook endpoint's whsec_… secret
     STRIPE_SECRET_KEY     — (optional) sk_live_… — used only to
                             expand the session's line items and read
                             the real Stripe price id. Without it,
                             packs fall back to the amount map below.
   ===================================================================== */

/* ================= CONFIG — LIVE VALUES (filled 31 Dec 2026) =================
   The keys are the real Stripe PRICE ids from the live account
   (PAYMENTS_LIVE.md), the values are the Ball Points that price
   grants (POINTS_DESIGN.md, locked: 500 BP $2.99 · 1,200 BP $5.99 ·
   3,000 BP $11.99 USD). Premium price ids, for reference:
   monthly price_1UshAUC0KETQ2yMZUV9dsTPb ·
   yearly price_1UshB5C0KETQ2yMZPRSAG2f6 (subscriptions are handled
   by mode, not by this map). */
const PRICE_TO_BP = {
  "price_1UshBdC0KETQ2yMZg2hzDIJ2": 500,
  "price_1UshCDC0KETQ2yMZPuTrt2Yq": 1200,
  "price_1UshClC0KETQ2yMZSjHBnf5q": 3000
};
/* Fallback used only when STRIPE_SECRET_KEY is not set (so the price
   id can't be read): pack prices are unique amounts, so the
   session's amount_total in USD cents identifies the pack. */
const AMOUNT_TO_BP = { 299: 500, 599: 1200, 1199: 3000 };
/* ============================ END CONFIG ============================ */

const SIGNATURE_TOLERANCE_SECS = 300;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/stripe-webhook") return new Response("not found", { status: 404 });
    if (request.method !== "POST") return new Response("method not allowed", { status: 405 });

    const rawBody = await request.text();
    const sigHeader = request.headers.get("stripe-signature") || "";
    const ok = await verifyStripeSignature(rawBody, sigHeader, env.STRIPE_WEBHOOK_SECRET);
    if (!ok) return new Response("bad signature", { status: 400 });

    let event;
    try { event = JSON.parse(rawBody); }
    catch (e) { return new Response("bad json", { status: 400 }); }

    try {
      await handleEvent(event, env);
    } catch (e) {
      console.error("handler error for", event.type, e && e.message);
      return new Response("handler error", { status: 500 }); // 500 → Stripe retries
    }
    return Response.json({ received: true });
  }
};

/* ------------------------- event handling ------------------------- */

async function handleEvent(event, env) {
  const obj = (event.data && event.data.object) || {};
  switch (event.type) {
    case "checkout.session.completed":
      return handleCheckoutCompleted(obj, env);
    case "customer.subscription.deleted":
      return handleSubscriptionEnded(obj, env);
    case "customer.subscription.updated":
      if (obj.status === "canceled") return handleSubscriptionEnded(obj, env);
      return; // other subscription updates need no action
    default:
      return; // acknowledged, ignored
  }
}

async function handleCheckoutCompleted(session, env) {
  const uid = session.client_reference_id;
  if (!uid) { console.log("checkout.session.completed without client_reference_id — nothing to credit", session.id); return; }

  if (session.mode === "subscription") {
    const now = Date.now();
    await firestorePatch(env, uid, {
      premium: { active: true, source: "stripe", since: now },
      stripeCustomerId: session.customer || null,
      stripeSubscriptionId: session.subscription || null,
      updatedAt: now
    }, ["premium", "stripeCustomerId", "stripeSubscriptionId", "updatedAt"]);
    return;
  }

  if (session.mode === "payment") {
    const bpAmount = await packBpForSession(session, env);
    if (!bpAmount) { console.log("no pack mapping for session", session.id); return; }
    await creditPack(env, uid, session.id, bpAmount);
    return;
  }
  console.log("checkout.session.completed with unhandled mode", session.mode);
}

/* Which pack was bought? Preferred: the session's line-item price
   id → PRICE_TO_BP. Needs the secret key to expand line_items
   (checkout.session.completed doesn't carry them). Fallback: the
   amount map (pack prices are unique). */
async function packBpForSession(session, env) {
  if (env.STRIPE_SECRET_KEY) {
    try {
      const r = await fetch("https://api.stripe.com/v1/checkout/sessions/" + encodeURIComponent(session.id) + "?expand[]=line_items", {
        headers: { Authorization: "Bearer " + env.STRIPE_SECRET_KEY }
      });
      if (r.ok) {
        const full = await r.json();
        const items = (full.line_items && full.line_items.data) || [];
        for (const li of items) {
          const pid = li && li.price && li.price.id;
          if (pid && PRICE_TO_BP[pid]) return PRICE_TO_BP[pid];
        }
      }
    } catch (e) { /* fall through to the amount map */ }
  }
  if (session.currency && session.currency !== "usd") return null;
  return AMOUNT_TO_BP[session.amount_total] || null;
}

/* Read-modify-write of the doc's bp field, mirroring the shape the
   site writes (site/app.js loadBP/defaultBP): a map with balance,
   totalEarned and an awards ledger. The whole bp map is written
   back under an updateMask of just "bp", so premium and the other
   top-level fields are untouched. */
async function creditPack(env, uid, sessionId, amount) {
  const doc = await firestoreGet(env, uid);
  const fields = (doc && doc.fields) || {};
  const bp = fields.bp ? fromFsValue(fields.bp) : {};
  if (!bp || typeof bp !== "object") throw new Error("bp field is not a map");
  bp.awards = (bp.awards && typeof bp.awards === "object") ? bp.awards : {};
  const ledgerKey = "stripe:" + sessionId;
  if (bp.awards[ledgerKey]) { console.log("pack already credited for session", sessionId); return; }
  const now = Date.now();
  bp.balance = (Number(bp.balance) || 0) + amount;
  bp.totalEarned = (Number(bp.totalEarned) || 0) + amount;
  bp.awards[ledgerKey] = { bp: amount, base: amount, pack: true, stripeSession: sessionId, at: now };
  await firestorePatch(env, uid, { bp, updatedAt: now }, ["bp", "updatedAt"]);
}

async function handleSubscriptionEnded(subscription, env) {
  const subId = subscription.id;
  if (!subId) return;
  const hit = await firestoreQueryByField(env, "stripeSubscriptionId", subId);
  if (!hit) { console.log("subscription ended but no user holds it", subId); return; }
  const prev = (hit.fields && hit.fields.premium) ? fromFsValue(hit.fields.premium) : {};
  const now = Date.now();
  await firestorePatch(env, hit.uid, {
    premium: { active: false, source: "stripe", since: (prev && prev.since) || now, endedAt: now },
    updatedAt: now
  }, ["premium", "updatedAt"]);
}

/* ------------------- Stripe signature verification -------------------
   Manual verification per Stripe's docs: the header carries
   t=<unix seconds> and one or more v1=<hex HMAC-SHA256>. The signed
   payload is "<t>.<raw body>", keyed with the endpoint secret. */

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

async function verifyStripeSignature(rawBody, header, secret) {
  if (!secret || !header) return false;
  let t = null;
  const v1s = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim(), v = part.slice(eq + 1).trim();
    if (k === "t") t = v;
    else if (k === "v1") v1s.push(v);
  }
  if (!t || !v1s.length) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(t)) > SIGNATURE_TOLERANCE_SECS) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const payload = enc.encode(t + "." + rawBody);
  for (const v1 of v1s) {
    try {
      if (await crypto.subtle.verify("HMAC", key, hexToBytes(v1), payload)) return true;
    } catch (e) { /* malformed hex — try the next candidate */ }
  }
  return false;
}

/* ------------------- Firestore via service account -------------------
   SA JSON → signed JWT (RS256) → OAuth access token → REST calls.
   Token cached in module scope until shortly before expiry. */

let tokenCache = { token: null, exp: 0 };

function b64url(bytes) {
  let bin = "";
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function accessToken(env) {
  if (tokenCache.token && tokenCache.exp > Date.now() + 60000) return tokenCache.token;
  const sa = JSON.parse(env.SA_JSON);
  const enc = new TextEncoder();
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = b64url(enc.encode(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now, exp: now + 3600
  })));
  const unsigned = header + "." + claims;
  const pemBody = sa.private_key.replace(/-----BEGIN PRIVATE KEY-----/, "").replace(/-----END PRIVATE KEY-----/, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pemBody), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(unsigned));
  const jwt = unsigned + "." + b64url(sig);
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=" + encodeURIComponent(jwt)
  });
  if (!r.ok) throw new Error("oauth token exchange failed: " + r.status);
  const data = await r.json();
  tokenCache = { token: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return tokenCache.token;
}

function firestoreBase(env) {
  const sa = JSON.parse(env.SA_JSON);
  return "https://firestore.googleapis.com/v1/projects/" + sa.project_id + "/databases/(default)/documents";
}

async function firestoreGet(env, uid) {
  const token = await accessToken(env);
  const r = await fetch(firestoreBase(env) + "/users/" + encodeURIComponent(uid), {
    headers: { Authorization: "Bearer " + token }
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("firestore get failed: " + r.status);
  return r.json();
}

/* PATCH only the named top-level fields (updateMask), creating the
   doc if it doesn't exist yet. Values are plain JS; they're encoded
   to Firestore's typed JSON here. */
async function firestorePatch(env, uid, fieldsObj, maskPaths) {
  const token = await accessToken(env);
  const fields = {};
  for (const [k, v] of Object.entries(fieldsObj)) fields[k] = toFsValue(v);
  const mask = maskPaths.map(p => "updateMask.fieldPaths=" + encodeURIComponent(p)).join("&");
  const r = await fetch(firestoreBase(env) + "/users/" + encodeURIComponent(uid) + "?" + mask, {
    method: "PATCH",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ fields })
  });
  if (!r.ok) throw new Error("firestore patch failed: " + r.status + " " + (await r.text()).slice(0, 200));
  return r.json();
}

async function firestoreQueryByField(env, field, value) {
  const token = await accessToken(env);
  const body = {
    structuredQuery: {
      from: [{ collectionId: "users" }],
      where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL_TO", value: { stringValue: value } } },
      limit: 1
    }
  };
  const r = await fetch(firestoreBase(env) + ":runQuery", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error("firestore query failed: " + r.status);
  const rows = await r.json();
  for (const row of rows || []) {
    if (row.document && row.document.fields) {
      const name = row.document.name || "";
      return { uid: name.split("/").pop(), fields: row.document.fields };
    }
  }
  return null;
}

/* ------------- Firestore typed-JSON <-> plain JS ------------- */

function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsValue) } };
  if (typeof v === "object") {
    const fields = {};
    for (const [k, val] of Object.entries(v)) fields[k] = toFsValue(val);
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

function fromFsValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("stringValue" in v) return v.stringValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return ((v.arrayValue && v.arrayValue.values) || []).map(fromFsValue);
  if ("mapValue" in v) {
    const out = {};
    const fields = (v.mapValue && v.mapValue.fields) || {};
    for (const [k, val] of Object.entries(fields)) out[k] = fromFsValue(val);
    return out;
  }
  return null;
}
