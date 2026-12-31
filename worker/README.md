# CheckBall — Stripe webhook worker (Phase 2 payments backend)

`worker.js` is a single-file, dependency-free Cloudflare Worker. It receives
Stripe webhook events and applies them to the buyer's Firestore doc
(`users/{uid}` in the `checkball-255f7` project):

| Stripe event | Effect |
|---|---|
| `checkout.session.completed` (mode `subscription`) | `premium = {active: true, source: "stripe", since}` + stores `stripeCustomerId` / `stripeSubscriptionId` on the doc |
| `checkout.session.completed` (mode `payment`) | Credits the pack's BP to `bp.balance` / `bp.totalEarned`, ledger entry at `bp.awards["stripe:<session id>"]` (idempotent — Stripe retries never double-pay) |
| `customer.subscription.deleted` / `.updated` (canceled) | Finds the user by `stripeSubscriptionId`, sets `premium.active = false` |

The buyer is identified by `client_reference_id` = Firebase uid, which the
site appends to every Payment Link (see `PAYMENTS` in `site/app.js`).
Secrets come from the Worker environment: `SA_JSON`, `STRIPE_WEBHOOK_SECRET`,
and optionally `STRIPE_SECRET_KEY`.

**Fill-in checklist (do these and payments are live):**
1. Deploy the Worker + set its secrets (steps 1–3 below).
2. Create the Stripe prices, Payment Links and webhook endpoint (steps 4–6).
3. Paste the 5 Payment Link URLs into `PAYMENTS` in `site/app.js`.
4. Paste the 3 pack **price ids** into `PRICE_TO_BP` in `worker.js` and redeploy.
5. Set each Payment Link's confirmation redirect to `https://checkballgame.com/#/premium-success`.

---

## 1. Create the Worker (Cloudflare dashboard)

1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Worker**.
2. Name it `checkball-stripe` (any name works; the URL becomes
   `https://checkball-stripe.<your-subdomain>.workers.dev`).
3. **Deploy** the starter, then **Edit code**, delete the starter code, paste
   the whole of `worker.js`, **Deploy** again.

## 2. Get the Firebase service-account JSON

1. Firebase console → project **checkball-255f7** → ⚙️ **Project settings** →
   **Service accounts**.
2. **Generate new private key** → downloads a JSON file. This is `SA_JSON`.
   Treat it like a password: it never goes in git, chat, or the site — only
   into the Worker secret in step 3.
   (The generated `firebase-adminsdk` account already has the access
   Firestore needs on its own project; no IAM changes required.)

## 3. Set the Worker secrets

Worker → **Settings** → **Variables and Secrets** → add, type **Secret**:

| Name | Value |
|---|---|
| `SA_JSON` | The entire service-account JSON from step 2, pasted as one blob |
| `STRIPE_WEBHOOK_SECRET` | The `whsec_…` secret from step 6 (come back for this one) |
| `STRIPE_SECRET_KEY` | *(Optional, recommended)* the account's `sk_live_…` secret key (Dashboard → Developers → API keys). Used only to read which price a pack session bought; without it the worker falls back to matching the session amount (pack prices are unique, so this also works) |

Redeploy after adding secrets if the dashboard asks.

## 4. Create the products and prices in Stripe

Dashboard → **Products** → create:

1. **CheckBall Premium** — two recurring prices on one product:
   - `US$2.99 / month`
   - `US$19.99 / year`
2. **Ball Points packs** — one product per pack (or one product, three prices):
   - `500 BP` — one-time `US$2.99`
   - `1,200 BP` — one-time `US$5.99`
   - `3,000 BP` — one-time `US$11.99`

Note the three pack **price ids** (`price_…`) — they go into `PRICE_TO_BP`
in `worker.js` (step 7).

## 5. Create the five Payment Links

Dashboard → **Payment Links** → **New link**, one per price above
(monthly, yearly, 500 / 1,200 / 3,000 packs). For each link:

- **After payment** → **Don't show confirmation page** → redirect to
  `https://checkballgame.com/#/premium-success`
- Leave the rest at defaults. The site appends
  `?client_reference_id=<uid>&prefilled_email=<email>` itself — Payment
  Links accept both parameters, which is how the payment finds the
  buyer's CheckBall account.

Copy each link URL (`https://buy.stripe.com/…`) into `PAYMENTS` in
`site/app.js`:

```js
const PAYMENTS = {
  PREMIUM_MONTHLY: "…", PREMIUM_YEARLY: "…",
  PACK_500: "…", PACK_1200: "…", PACK_3000: "…"
};
```

then bump the site's cache token and push as usual. Until a slot is filled,
its buttons keep showing "Coming at launch", so links can go live one at a
time safely.

## 6. Create the webhook endpoint

Dashboard → **Developers** → **Webhooks** → **Add endpoint**:

- **Endpoint URL:** `https://checkball-stripe.<your-subdomain>.workers.dev/stripe-webhook`
  (the Worker's URL from step 1 + `/stripe-webhook`)
- **Events to subscribe:**
  - `checkout.session.completed`
  - `customer.subscription.deleted`
  - `customer.subscription.updated`
- Create, then **Reveal** the endpoint's **Signing secret** (`whsec_…`) and
  set it as the Worker's `STRIPE_WEBHOOK_SECRET` secret (step 3).

## 7. Fill in PRICE_TO_BP and redeploy the Worker

In `worker.js`, replace the three placeholder keys in the CONFIG block
with the real pack price ids from step 4:

```js
const PRICE_TO_BP = {
  "price_…": 500,
  "price_…": 1200,
  "price_…": 3000
};
```

Paste the updated `worker.js` into the Worker editor and **Deploy**.

## 8. Test before announcing

1. Stripe Dashboard → Webhooks → your endpoint → **Send test event** →
   `checkout.session.completed` (lands harmlessly: test events carry no
   `client_reference_id`, so the worker acknowledges and changes nothing —
   a 200 response in the endpoint's log is the pass mark).
2. Real end-to-end: with the links live on the site, sign in to CheckBall,
   buy the 500 BP pack with a real card, and check the buyer's Firestore doc:
   `bp.balance` up 500 and `bp.awards` holding a `stripe:…` entry. Premium:
   subscribe monthly, confirm `premium.active = true` on the doc, then cancel
   in Stripe and confirm it flips to `false`.
3. Worker logs (dashboard → Worker → **Logs**) show every event and any
   "no pack mapping" / handler errors.

Deployed via Cloudflare Workers Builds (Git-connected 1 Jan 2027).
