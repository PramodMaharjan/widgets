/**
 * Kick Culture widget API (Cloudflare Worker)
 *
 *   GET  /products?site=harbour-lights&page=…  →  the event's items at retail prices
 *        (the company's catalog decides which items show; its catalog prices stay here)
 *   POST /checkout?site=harbour-lights&page=…  →  Shopify draft order for the company,
 *        at its catalog prices; replies with the retail total (what the guest pays)
 *        page: the booking page's path, e.g. /experiences/skyline/sunset-dinner-48552.
 *        Collection: the event found in it (sunset-dinner), else the site's default.
 *        body: { items: [{ variantId, quantity }] }
 *
 * Cloudflare settings: SHOP (wrangler.toml), SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET (secrets)
 */
import { SITES } from "./sites.js";

const SHOPIFY_API = "2026-10";
const MAX_QTY = 99;

// ---- Shopify queries ------------------------------------------------------------------
const PRODUCTS = `query ($handle: String!, $pub: ContextualPublicationContext!, $price: ContextualPricingContext!, $country: CountryCode!) {
  collectionByIdentifier(identifier: { handle: $handle }) {
    products(first: 50) { nodes {
      title status description(truncateAt: 160)
      publishedInContext(context: $pub)
      featuredMedia { preview { image { url altText } } }
      variants(first: 100) { nodes { id title availableForSale
        contextualPricing(context: $price) { price { amount currencyCode } }
        retail: contextualPricing(context: { country: $country }) { price { amount currencyCode } }
      } }
    } }
  }
}`;
const CREATE = `mutation ($input: DraftOrderInput!) { draftOrderCreate(input: $input) { draftOrder { name } userErrors { message } } }`;

// A problem the visitor can fix: its message is shown to them
class VisitorError extends Error {}

// ---- Requests -------------------------------------------------------------------------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const siteKey = url.searchParams.get("site") || "";
    let site = Object.hasOwn(SITES, siteKey) ? SITES[siteKey] : null;
    const page = (url.searchParams.get("page") || "").toLowerCase(); // the booking page's path
    const route = `${request.method} ${url.pathname}`;

    if (
      !["GET /products", "POST /checkout", "OPTIONS /checkout"].includes(route)
    )
      return reply({ error: "Not found." }, 404);
    if (!site) return reply({ error: "Unknown site." }, 404);
    if (!site.origins.includes(origin))
      return reply(
        { error: "This website is not allowed to use this widget." },
        403,
      );
    if (request.method === "OPTIONS") return reply(null, 204, origin); // browser's permission check before a JSON POST

    // The event's own collection, found in the page address
    // (…/sunset-dinner-at-skyline-48552 → sunset-dinner), else the site's default
    const events = site.events || {};
    const key = Object.keys(events).find((k) => page.includes(k));
    if (key) site = { ...site, collection: events[key] };

    try {
      const result =
        route === "GET /products"
          ? await getProducts(site, env)
          : await checkout(
              siteKey,
              site,
              await request.json().catch(() => ({})),
              env,
            );
      return reply(result, 200, origin);
    } catch (err) {
      if (err instanceof VisitorError)
        return reply({ error: err.message }, 400, origin);
      console.error(`${route} ${siteKey}: ${err.message}`);
      return reply(
        { error: "Something went wrong. Please try again." },
        500,
        origin,
      );
    }
  },
};

// JSON reply that the site's own website may read (errors before the site is known: any page)
function reply(data, status, origin = "*") {
  return new Response(data === null ? null : JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST",
      "Access-Control-Allow-Headers": "Content-Type",
      Vary: "Origin",
    },
  });
}

// ---- GET /products ------------------------------------------------------------------
// Two prices per item: the company's catalog price (what it pays Kick Culture) and the retail
// price in the site's country (what the guest pays). Only the retail price leaves the Worker:
// the difference is the company's commission. The catalog still decides which items show.
async function getProducts(site, env) {
  const { collection, country } = site;
  const context = site.company
    ? { companyLocationId: site.company.locationId }
    : { country };
  const nodes = (
    await shopify(env, PRODUCTS, {
      handle: collection,
      pub: context,
      price: context,
      country,
    })
  ).collectionByIdentifier?.products.nodes;
  if (!nodes) throw new Error(`Collection "${collection}" not found`);

  const products = nodes
    .filter((p) => p.status === "ACTIVE" && p.publishedInContext)
    .map((p) => {
      const img = p.featuredMedia?.preview?.image;
      return {
        title: p.title,
        description: (p.description || "").replace(/\s+/g, " ").trim(),
        image: img ? { url: img.url, alt: img.altText || p.title } : null,
        variants: p.variants.nodes
          .filter((v) => v.contextualPricing && v.retail) // in the company's catalog
          .map((v) => ({
            id: v.id,
            title: v.title,
            price: v.retail.price.amount, // retail: the catalog price is never sent
            available: v.availableForSale,
          })),
      };
    })
    .filter((p) => p.variants.length);

  return {
    currency:
      nodes[0]?.variants.nodes[0]?.retail?.price.currencyCode ||
      "NPR",
    products,
  };
}

// ---- POST /checkout -----------------------------------------------------------------
// Only IDs and quantities come from the browser; Shopify prices the order from the company's catalog.
// The reply's total is the retail total, so a host page can show it to the guest.
async function checkout(siteKey, site, body, env) {
  // Items: combine repeats, check quantities
  if (
    !Array.isArray(body.items) ||
    !body.items.length ||
    body.items.length > 50
  )
    throw new VisitorError("No valid items selected.");
  const items = new Map();
  for (const { variantId, quantity } of body.items) {
    if (
      typeof variantId !== "string" ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_QTY
    ) {
      throw new VisitorError("An item has an invalid quantity.");
    }
    items.set(
      variantId,
      Math.min(MAX_QTY, (items.get(variantId) || 0) + quantity),
    );
  }

  // 1. Every item must be in the site's list, in the company's catalog, and in stock
  const { products, currency } = await getProducts(site, env);
  const variants = products.flatMap((p) =>
    p.variants.map((v) => ({ ...v, product: p.title })),
  );
  for (const id of items.keys()) {
    const v = variants.find((v) => v.id === id);
    if (!v)
      throw new VisitorError(
        "An item is no longer available. Please refresh the page.",
      );
    if (!v.available)
      throw new VisitorError(`${v.product} (${v.title}) is sold out.`);
  }

  // 2. Draft order for the company, on its payment terms (so it stays unpaid)
  const input = {
    lineItems: [...items].map(([variantId, quantity]) => ({
      variantId,
      quantity,
    })),
    paymentTerms: {
      paymentTermsTemplateId: site.paymentTerms,
      paymentSchedules: [{ issuedAt: new Date().toISOString() }],
    },
    tags: ["kc-widget", `site-${siteKey}`],
  };
  if (site.company) {
    const { companyId, locationId, contactId } = site.company;
    input.purchasingEntity = {
      purchasingCompany: {
        companyId,
        companyLocationId: locationId,
        companyContactId: contactId,
      },
    };
  }
  const created = (await shopify(env, CREATE, { input })).draftOrderCreate;
  if (created.userErrors?.length)
    throw new Error(`draft order create: ${JSON.stringify(created.userErrors)}`);

  // Left as a draft: Kick Culture completes it in Shopify Admin.
  // Total: retail prices × quantities (the draft order's own total is the catalog price).
  let total = 0;
  for (const [id, qty] of items) total += Number(variants.find((v) => v.id === id).price) * qty;
  return {
    orderNumber: created.draftOrder.name, // e.g. #D45
    total: total.toFixed(2),
    currency,
  };
}

// ---- Shopify Admin API --------------------------------------------------------------
async function shopify(env, query, variables) {
  const res = await fetch(
    `https://${env.SHOP}.myshopify.com/admin/api/${SHOPIFY_API}/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": await getToken(env),
      },
      body: JSON.stringify({ query, variables }),
    },
  );
  if (res.status === 401) token = null; // token no longer valid: get a new one next time
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.errors)
    throw new Error(
      `Shopify (${res.status}): ${JSON.stringify(json.errors || json)}`,
    );
  return json.data;
}

// The app's client ID + secret → access token (valid 24 hours), reused until it nearly expires
let token = null;

async function getToken(env) {
  if (token && token.expiresAt > Date.now() + 60_000) return token.value;
  const res = await fetch(
    `https://${env.SHOP}.myshopify.com/admin/oauth/access_token`,
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: env.SHOPIFY_CLIENT_ID,
        client_secret: env.SHOPIFY_CLIENT_SECRET,
      }),
    },
  );
  const json = await res.json().catch(() => ({}));
  if (!json.access_token)
    throw new Error(
      `Shopify token (${res.status}): ${json.error_description || json.error || "no token"}`,
    );
  token = {
    value: json.access_token,
    expiresAt: Date.now() + (json.expires_in || 3600) * 1000,
  };
  return token.value;
}
