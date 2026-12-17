# widgets

Embeddable widgets that partner websites add with one `<script>` tag and one `<div>`.
Each widget is plain, dependency-free JavaScript, served as a static file (GitHub Pages).
No build step, no framework, no npm packages in the widgets themselves.

## Layout

One folder per widget, named after what it does, not after a client, plus the shared API:

```
<widget-name>/
  <widget-name>.js         the widget (the file partners load)
  <widget-name>-demo.html  a demo page that shows it working in a realistic host page
worker/                    Cloudflare Worker: the API the widgets call (see Backend)
```

Current widgets:

- `quick-order/`: shows a company's products at its catalog prices on any host page; the visitor
  picks sizes and quantities. When the host page is ready (after a booking, a form, a sign-up…),
  it calls `QuickOrder.placeOrder()`, which creates a Shopify draft order for the picks.
  The catalog price is what the visitor pays; the order is for the company at those prices less
  its commission (each line at the net price via priceOverride, not a discount; the rate comes
  from the Widget site entry). The widget and
  `placeOrder()` never see the commission.
  Keep it use-case neutral: anything specific to one host (bookings, events) belongs in the
  host page or the site config, not in the widget. The demo shows it inside a booking pop-up.
  Moved from `kc-widgets` (`kc-company-list.js` became `quick-order.js`,
  `booking-demo.html` became `quick-order-demo.html`).
- Name new widgets after what they do in general (`quick-order`), never after one use
  case or client (not `booking-addons`, not `kc-…`).

## Backend

`worker/` is the Cloudflare Worker that serves the widgets' API (`GET /products`,
`POST /checkout`), deployed at `https://kc-widgets.pramodmaharjan-online.workers.dev`
(the `API_URL` at the top of each widget). Setup steps are in `worker/README.md`.

- Cloudflare builds it from this repo (root directory `worker`, `npx wrangler deploy`):
  every push to `main` deploys it, so a pushed Worker change goes live.
- Keep the Worker name `kc-widgets` in `wrangler.toml`: it must match the existing Cloudflare
  Worker and the widgets' `API_URL`. Renaming means a new Worker address.
- Partner sites live in Shopify, not in the repo: one "Widget site" metaobject entry per site
  (handle = site key: allowed origins, collection, events, company). The company gives the
  location, main contact and payment terms. Adding a site needs no code change or deploy.
  Keep business data in Shopify so the backend can move off Cloudflare.
- `worker/src/index.js`: Shopify token, site lookup (from Shopify on every request, no cache), product query, draft-order checkout.
- Secrets `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET` live in Cloudflare only; never
  put them in the repo.
- The old `kc-widgets` repo still has its own copy; do not change that repo from here.

## Conventions for widget code

- Wrap each widget in an IIFE with `'use strict'`. Expose at most one global, named after the
  widget in PascalCase (`QuickOrder`).
- Mount on `[data-<widget-name>]` elements. Mark mounted elements with
  `data-<widget-name>-ready` and watch the DOM with a `MutationObserver`, because host pages
  (pop-ups, multi-step forms) add the element after load and redraw it.
- Prefix every CSS class with a short widget prefix (`qo-` for quick-order) and inject
  the styles once into `<head>`. Never style bare elements outside the widget root.
- Escape all data from the API before putting it in HTML (`esc()`).
- Send IDs and quantities only to the API; prices always come from the server.
- Keep state that has to outlast a redraw (the visitor's picks) outside the mount function.
- Top-of-file comment: what the widget does, the embed snippet, and its public API.

## Testing

Open a demo over HTTP from an origin the Worker allows, not `file://`:

```
npx serve -l 8080 .        # or: python -m http.server 8080
# http://localhost:8080/quick-order/quick-order-demo.html
```

`http://localhost:8080` is allowed for the `harbour-lights` site key only. The demo's checkout
creates a real **test** draft order in Shopify.

## Adding a widget

1. Create `<widget-name>/<widget-name>.js` and `<widget-name>-demo.html`, following the conventions above.
2. Add it to "Current widgets" here and to `README.md`, with its embed snippet.
