# Worker: Cloudflare API for the quick-order widget (product list and checkout)

Returns the Kick Culture items in each partner company's catalog at its catalog prices (what the
partner's guests pay), so `quick-order/quick-order.js` can show them on the partner's website
without a login, and creates a draft order for the company at checkout: its catalog prices less
its commission (Kick Culture completes it in Shopify Admin). The checkout reply's total is the
catalog total, before commission.

    GET  /products?site=harbour-lights
    POST /checkout?site=harbour-lights

## 1. Shopify app (Dev Dashboard)

1. Open https://dev.shopify.com and check that **Kick Culture** is listed under **Dev stores**.
   If it isn't, the token request below fails with `shop_not_permitted`.
2. **Apps → Create app**, e.g. "KC Widget API".
3. In the app's version, select these access scopes, leave "Allowed redirection URL(s)" empty,
   and release the version. When you add a scope later, approve it again on the store.
   - `read_products`        products, prices and collections
   - `read_publications`    which products are in each company's catalog
   - `write_draft_orders`   checkout: create the draft order
   - `write_payment_terms`  checkout: add the company's payment terms to the draft
   - `read_metaobjects`     the Widget site entries (which websites, collections, companies)
   - `read_customers`       the company, its locations and main contact
4. Install the app on Kick Culture.
5. **Settings → Credentials**: copy the **Client ID** and **Client secret**.

## 2. Cloudflare Worker

1. Create a free Cloudflare account.
2. **Workers & Pages → Create → Import a repository** → `PramodMaharjan/widgets`.
   - Root directory: `worker`
   - Deploy command: `npx wrangler deploy`
   - Worker name must be `kc-widgets` (matches `wrangler.toml` and `API_URL` in the widget; keep it, or both change)
   Every push to the repo then deploys automatically.
3. Worker → **Settings → Variables and secrets**, add two **secrets**:
   - `SHOPIFY_CLIENT_ID`
   - `SHOPIFY_CLIENT_SECRET`
4. Note the Worker address, e.g. `https://kc-widgets.pramodmaharjan-online.workers.dev`, and set it as
   `API_URL` at the top of `quick-order/quick-order.js`.

Test: open `https://kc-widgets.pramodmaharjan-online.workers.dev/products?site=harbour-lights` in a browser.
It answers "This website is not allowed…" (no allowed Origin from the address bar), which
shows the Worker is running. The demo page `quick-order/quick-order-demo.html` shows the real list.

## 3. Adding a partner site

No code change or deploy: everything is set in Shopify Admin.

1. **Customers → Companies**: the partner's company, with a location, a **main contact** (orders
   are placed under it), **payment terms** (e.g. Net 30) and a **catalog** (which items show, and
   what the company pays for them).
2. **Content → Metaobjects → Widget site → Add entry**. Its **handle** is the site key in the
   snippet (e.g. `harbour-lights`). Fields:
   - **Name**: the partner's name.
   - **Allowed websites**: exact website addresses, scheme and domain only
     (`https://www.harbourlights.example`). Add `http://localhost:8080` only while testing.
   - **Collection**: the products shown by default.
   - **Events** (optional): Widget event entries, each a page keyword and a collection. When the
     booking page's address contains the keyword (`…/sunset-dinner-at-skyline-48552`), that
     event's collection shows instead.
   - **Company**: the partner's company. If it has several locations, set the **External ID**
     of the one to use to the site key.
   - **Commission %** (optional): the partner's share of the catalog price. Its orders are priced
     at the catalog price less the commission on each line, with the guest price shown on the
     line and "Partner commission: 20%" on the order. No discount is used, so staff can still
     add a real discount. Empty or 0: lines at the catalog price.
   - Status **Active**. Set it to **Draft** to switch the widget off on that site.

Changes show within 5 minutes (the Worker keeps each site for 5 minutes).

Then give the partner this snippet:

```html
<div data-quick-order data-site="harbour-lights"></div>
<script src="https://pramodmaharjan.github.io/widgets/quick-order/quick-order.js" defer></script>
```

Which items each company's guests see, and at what price, is set in Shopify admin, in the catalog
assigned to its company location (or the B2B market it belongs to). The catalog price is what
the guest pays: 0% adjustment for your normal prices, or e.g. +10% or fixed prices. The commission
is set on the Widget site entry and comes off the company's order; don't also lower the catalog
for it, or guests see the reduced price. Changes show within 5 minutes.
