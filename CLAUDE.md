# widgets

Embeddable widgets that partner websites add with one `<script>` tag and one `<div>`.
Each widget is plain, dependency-free JavaScript, served as a static file (GitHub Pages).
No build step, no framework, no npm packages in the widgets themselves.

## Layout

One folder per widget, named after what it does, not after a client:

```
<widget-name>/
  <widget-name>.js         the widget (the file partners load)
  <widget-name>-demo.html  a demo page that shows it working in a realistic host page
```

Current widgets:

- `quick-order/`: shows a company's products at its B2B prices on any host page; the visitor
  picks sizes and quantities. When the host page is ready (after a booking, a form, a sign-up…),
  it calls `QuickOrder.placeOrder()`, which creates a Shopify draft order for the picks.
  Keep it use-case neutral: anything specific to one host (bookings, events) belongs in the
  host page or the site config, not in the widget. The demo shows it inside a booking pop-up.
  Moved from `kc-widgets` (`kc-company-list.js` became `quick-order.js`,
  `booking-demo.html` became `quick-order-demo.html`).
- Name new widgets after what they do in general (`quick-order`), never after one use
  case or client (not `booking-addons`, not `kc-…`).

## Backend

The API (`GET /products`, `POST /checkout`) is the Cloudflare Worker in the separate
`kc-widgets` repo (`kc-widgets/worker/`), deployed at
`https://kc-widgets.pramodmaharjan-online.workers.dev` (the `API_URL` at the top of the widget).
Site keys, allowed origins, collections and events live in `kc-widgets/worker/src/sites.js`.
Do not change that repo from here unless asked.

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
