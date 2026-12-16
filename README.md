# widgets

Embeddable widgets for partner websites. One folder per widget, each with the script and a demo page.

## quick-order

Shows a company's products on any page at its catalog prices (what the visitor pays). The visitor
picks sizes and quantities, and the host page places a Shopify draft order for the picks when
it is ready (for example after a booking or form is saved). The draft order is for the company,
at its catalog prices less its commission (an order discount). The commission never reaches
the browser.

```html
<div data-quick-order data-site="harbour-lights"></div>
<script src="https://pramodmaharjan.github.io/widgets/quick-order/quick-order.js" defer></script>
```

When the host page is ready to order:

```js
const result = await QuickOrder.placeOrder({
  neededBy: '2026-12-24T19:30',  // optional: when the items are needed (local time)
});
// { orderNumber, total, currency }  or  { skipped: true }  or  { error }
// total: what the visitor pays (catalog prices), before the company's commission
```

`neededBy` (`YYYY-MM-DD`, optionally with `THH:MM`) is shown on the Shopify draft order as
"Needed by", and the items' stock is held until then.

Optional: when the page address names an event configured for the site
(e.g. `…/sunset-dinner-at-skyline-48552`), that event's products show instead.

Demo (inside a booking pop-up): [quick-order/quick-order-demo.html](quick-order/quick-order-demo.html)

The API is the Cloudflare Worker in [worker/](worker/) (setup: [worker/README.md](worker/README.md)).

## Run locally

```
npx serve -l 8080 .
```

Then open http://localhost:8080/quick-order/quick-order-demo.html
