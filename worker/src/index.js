/**
 * Kick Culture widget API (Cloudflare Worker)
 *
 *   GET  /products?site=harbour-lights&page=…  →  the event's items at the company's catalog
 *        prices (what the guest pays; the catalog decides which items show and their price)
 *   POST /checkout?site=harbour-lights&page=…  →  Shopify draft order for the company, at its
 *        catalog prices less the site's commission; replies with the catalog total (what the
 *        guest pays)
 *        page: the booking page's path, e.g. /experiences/skyline/sunset-dinner-48552.
 *        Collection: the event found in it (sunset-dinner), else the site's default.
 *        body: { items: [{ variantId, quantity }], neededBy?, reference? }
 *          neededBy: when the items are needed, local time at the partner, e.g. "2026-12-24T19:30"
 *            or "2026-12-24". Shown on the draft; its stock is held until then.
 *          reference: the host's own reference, e.g. its booking number "BK-1042". Shown on the
 *            draft and tagged ref-BK-1042; a second checkout with the same reference returns the
 *            existing draft instead of creating another.
 *
 * Sites: one "Widget site" metaobject entry per partner website in Shopify Admin
 * (Content > Metaobjects), its handle being the site key. See loadSite() below.
 *
 * Cloudflare settings: SHOP (wrangler.toml), SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET (secrets)
 * Shopify app scopes: see worker/README.md
 */

const SHOPIFY_API = "2026-10";
const MAX_QTY = 99;
const SITE_CACHE_MS = 5 * 60_000; // Admin changes to a site show within 5 minutes
const DAY_MS = 24 * 60 * 60_000;

// ---- Shopify queries ------------------------------------------------------------------
const PRODUCTS = `query ($handle: String!, $pub: ContextualPublicationContext!, $price: ContextualPricingContext!) {
  collectionByIdentifier(identifier: { handle: $handle }) {
    products(first: 50) { nodes {
      title status description(truncateAt: 160)
      publishedInContext(context: $pub)
      featuredMedia { preview { image { url altText } } }
      variants(first: 100) { nodes { id title availableForSale
        contextualPricing(context: $price) { price { amount currencyCode } }
      } }
    } }
  }
}`;
const SITE = `query ($handle: String!) {
  metaobjectByHandle(handle: { type: "widget_site", handle: $handle }) {
    capabilities { publishable { status } }
    origins: field(key: "allowed_origins") { jsonValue }
    collection: field(key: "collection") { reference { ... on Collection { handle } } }
    commission: field(key: "commission_percent") { value }
    events: field(key: "events") { references(first: 50) { nodes { ... on Metaobject {
      keyword: field(key: "keyword") { value }
      collection: field(key: "collection") { reference { ... on Collection { handle } } }
    } } } }
    company: field(key: "company") { reference { ... on Company {
      id name mainContact { id }
      locations(first: 50) { nodes {
        id externalId
        buyerExperienceConfiguration { paymentTermsTemplate { id } }
      } }
    } } }
  }
}`;
const DRAFT_BY_TAGS = `query ($q: String!) {
  draftOrders(first: 1, query: $q) { nodes {
    name
    lineItems(first: 100) { nodes { quantity originalUnitPriceSet { shopMoney { amount currencyCode } } } }
  } }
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
    const page = (url.searchParams.get("page") || "").toLowerCase(); // the booking page's path
    const route = `${request.method} ${url.pathname}`;

    if (
      !["GET /products", "POST /checkout", "OPTIONS /checkout"].includes(route)
    )
      return reply({ error: "Not found." }, 404);

    let site;
    try {
      site = await getSite(siteKey, env);
    } catch (err) {
      console.error(`site ${siteKey}: ${err.message}`);
      return reply({ error: "Something went wrong. Please try again." }, 500);
    }
    if (!site) return reply({ error: "Unknown site." }, 404);
    if (!site.origins.includes(origin))
      return reply(
        { error: "This website is not allowed to use this widget." },
        403,
      );
    if (request.method === "OPTIONS") return reply(null, 204, origin); // browser's permission check before a JSON POST

    // The event's own collection, found in the page address
    // (…/sunset-dinner-at-skyline-48552 → sunset-dinner), else the site's default
    const event = site.events.find((e) => page.includes(e.keyword)); // longest keyword first
    if (event) site = { ...site, collection: event.collection };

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

// ---- Sites: "Widget site" metaobject entries in Shopify -------------------------------
// Entry handle = site key. Fields: name, allowed_origins, collection, events (Widget event:
// keyword + collection), company, commission_percent. Draft entries are switched off.
// From the company: its location (the only one, or the one whose External ID is the site key),
// its main contact (orders are placed under it) and the location's payment terms.
const sites = new Map(); // site key → { site, expiresAt }; null site = unknown key

async function getSite(key, env) {
  if (!/^[a-z0-9-]{1,64}$/.test(key)) return null; // not a handle: no need to ask Shopify
  const hit = sites.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.site;
  const site = await loadSite(key, env);
  if (sites.size > 500) sites.clear(); // made-up keys must not fill the memory
  sites.set(key, { site, expiresAt: Date.now() + (site ? SITE_CACHE_MS : 60_000) });
  return site;
}

async function loadSite(key, env) {
  const m = (await shopify(env, SITE, { handle: key })).metaobjectByHandle;
  if (!m || m.capabilities.publishable?.status !== "ACTIVE") return null;

  const fail = (why) => { throw new Error(`Widget site "${key}": ${why}`); };
  const collection = m.collection?.reference?.handle || fail("no collection");
  const events = (m.events?.references?.nodes || [])
    .filter((e) => e.keyword?.value && e.collection?.reference)
    .map((e) => ({ keyword: e.keyword.value, collection: e.collection.reference.handle }))
    .sort((a, b) => b.keyword.length - a.keyword.length); // sunset-dinner before dinner

  const c = m.company?.reference || fail("no company");
  const locations = c.locations.nodes;
  const location = locations.length === 1 ? locations[0] : locations.find((l) => l.externalId === key);
  if (!location) fail(`company "${c.name}" has ${locations.length} locations and none has External ID "${key}"`);
  if (!c.mainContact) fail(`company "${c.name}" has no main contact`);
  const commission = Number(m.commission?.value || 0);
  if (!(commission >= 0 && commission < 100)) fail(`commission ${m.commission.value}% is not 0–99`);

  return {
    origins: m.origins?.jsonValue || [],
    collection,
    events,
    company: { companyId: c.id, locationId: location.id, contactId: c.mainContact.id },
    commission,
    paymentTerms: location.buyerExperienceConfiguration?.paymentTermsTemplate?.id || null,
  };
}

// ---- GET /products ------------------------------------------------------------------
// The company's catalog decides which items show and at what price: the price the guest pays.
// The company's commission comes off its order at checkout, never off these prices.
async function getProducts(site, env) {
  const { collection } = site;
  const context = { companyLocationId: site.company.locationId };
  const nodes = (
    await shopify(env, PRODUCTS, {
      handle: collection,
      pub: context,
      price: context,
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
          .filter((v) => v.contextualPricing) // in the company's catalog
          .map((v) => ({
            id: v.id,
            title: v.title,
            price: v.contextualPricing.price.amount,
            available: v.availableForSale,
          })),
      };
    })
    .filter((p) => p.variants.length);

  return {
    currency:
      nodes[0]?.variants.nodes[0]?.contextualPricing?.price.currencyCode ||
      "NPR",
    products,
  };
}

// ---- POST /checkout -----------------------------------------------------------------
// Only IDs and quantities come from the browser; Shopify prices the order from the company's catalog.
// The reply's total is the catalog total (before commission), so a host page can show it to the guest.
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

  const { neededBy, reference, reserveUntil } = orderDetails(body);

  // Already ordered for this reference (e.g. the host page called twice): that draft, not a new one
  if (reference) {
    const q = `tag:'site-${siteKey}' AND tag:'ref-${reference}'`;
    const found = (await shopify(env, DRAFT_BY_TAGS, { q })).draftOrders.nodes[0];
    if (found) {
      const lines = found.lineItems.nodes;
      const total = lines.reduce((t, l) => t + Number(l.originalUnitPriceSet.shopMoney.amount) * l.quantity, 0);
      return {
        orderNumber: found.name,
        total: total.toFixed(2),
        currency: lines[0]?.originalUnitPriceSet.shopMoney.currencyCode,
        existing: true,
      };
    }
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

  // 2. Draft order for the company, on its payment terms (so it stays unpaid), less its
  //    commission as an order discount, so the invoice shows both the price and the commission
  const input = {
    lineItems: [...items].map(([variantId, quantity]) => ({
      variantId,
      quantity,
    })),
    tags: ["kc-widget", `site-${siteKey}`],
  };
  const details = [];
  if (neededBy) {
    details.push({ key: "Needed by", value: neededBy.replace("T", " ") }); // as written: partner's local time
    input.reserveInventoryUntil = reserveUntil;
  }
  if (reference) {
    details.push({ key: "Reference", value: reference });
    input.tags.push(`ref-${reference}`);
  }
  if (details.length) {
    input.customAttributes = details;
    input.note = details.map((d) => `${d.key}: ${d.value}`).join("\n");
  }
  if (site.paymentTerms)
    input.paymentTerms = {
      paymentTermsTemplateId: site.paymentTerms,
      paymentSchedules: [{ issuedAt: new Date().toISOString() }],
    };
  if (site.commission)
    input.appliedDiscount = {
      valueType: "PERCENTAGE",
      value: site.commission,
      title: `Partner commission (${site.commission}%)`,
      description: `Partner commission (${site.commission}%)`, // also as description, for Shopify Admin
    };
  const { companyId, locationId, contactId } = site.company;
  input.purchasingEntity = {
    purchasingCompany: { companyId, companyLocationId: locationId, companyContactId: contactId },
  };
  const created = (await shopify(env, CREATE, { input })).draftOrderCreate;
  if (created.userErrors?.length)
    throw new Error(`draft order create: ${JSON.stringify(created.userErrors)}`);

  // Left as a draft: Kick Culture completes it in Shopify Admin.
  // Total: catalog prices × quantities, what the guest pays (the draft order's own total is
  // after the company's commission).
  let total = 0;
  for (const [id, qty] of items) total += Number(variants.find((v) => v.id === id).price) * qty;
  return {
    orderNumber: created.draftOrder.name, // e.g. #D45
    total: total.toFixed(2),
    currency,
  };
}

// The host page's optional neededBy and reference (see the top of this file)
function orderDetails({ neededBy, reference }) {
  let reserveUntil;
  if (neededBy !== undefined) {
    const m = typeof neededBy === "string" && /^(\d{4}-\d{2}-\d{2})(T([01]\d|2[0-3]):[0-5]\d)?$/.exec(neededBy);
    const day = m ? new Date(`${m[1]}T00:00:00Z`) : null;
    if (!day || isNaN(day) || day.toISOString().slice(0, 10) !== m[1])
      throw new VisitorError("The order's date is not valid.");
    if (day < Date.now() - 2 * DAY_MS || day > Date.now() + 366 * DAY_MS)
      throw new VisitorError("The order's date must be from today to a year ahead.");
    // The time zone isn't known: hold the stock until the end of the day after, which covers
    // that date in every time zone
    reserveUntil = new Date(day.getTime() + 2 * DAY_MS).toISOString();
  }
  if (reference !== undefined && !(typeof reference === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(reference)))
    throw new VisitorError("The order's reference is not valid (letters, digits, - and _, at most 40).");
  return { neededBy, reference, reserveUntil };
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
