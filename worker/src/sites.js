// Which websites can use the widget, whose prices they show, and who their orders are for.
//
// - Key (e.g. "harbour-lights") is the site key used in the snippet: data-site="harbour-lights".
// - origins: the exact website addresses allowed to use this site key
//   (scheme + domain, no path). Add e.g. http://localhost:8080 while testing locally.
// - country: where the site's guests are (two-letter code). The widget shows the retail prices
//   of that country's Shopify market; the company still pays its catalog prices.
// - collection: the Shopify collection to list (its handle).
// - events: optional, event → its own collection. The event is found when the booking page's
//   address contains its key (…/sunset-dinner-at-skyline-48552 → sunset-dinner).
//   No match: the site's default collection.
//   If one key is part of another (dinner / sunset-dinner), list the longer one first.
// - company: the B2B company the site belongs to. Its location's catalog decides which items
//   show and at what price, and checkout orders are placed for it. Use null for a retail site.
//     locationId  Shopify admin > Customers > Companies > company > location (number in the URL)
//     companyId   the number after /companies/ in that same URL
//     contactId   the company contact the orders are placed under (ask Claude to look it up)
// - paymentTerms: how checkout orders are paid. The draft order carries these terms.
//     gid://shopify/PaymentTermsTemplate/1  Due on receipt
//     gid://shopify/PaymentTermsTemplate/2  Net 7    /3 Net 15   /4 Net 30   /8 Net 45
//     gid://shopify/PaymentTermsTemplate/5  Net 60   /6 Net 90

// The events every restaurant below offers (see the booking demo)
const EVENTS = {
  "sunset-dinner": "sunset-dinner",
  "private-dining-room": "private-dining-room",
  "express-lunch": "express-lunch",
};

export const SITES = {
  "harbour-lights": {
    name: "Harbour Lights Rooftop",
    origins: ["https://pramodmaharjan.github.io", "http://localhost:8080"], // localhost: local testing only
    country: "US",
    collection: "best-sellers",
    events: EVENTS,
    company: {
      locationId: "gid://shopify/CompanyLocation/25749880997", // Harbour Lights Rooftop (TEST), Sydney
      companyId: "gid://shopify/Company/23450812581",
      contactId: "gid://shopify/CompanyContact/3132915877", // Olivia Bennett
    },
    paymentTerms: "gid://shopify/PaymentTermsTemplate/4", // Net 30
  },

  "yarra-ember": {
    name: "Yarra Ember Kitchen",
    origins: ["https://pramodmaharjan.github.io"],
    country: "US",
    collection: "best-sellers",
    events: EVENTS,
    company: {
      locationId: "gid://shopify/CompanyLocation/25749913765", // Yarra Ember Kitchen (TEST), Melbourne
      companyId: "gid://shopify/Company/23450845349",
      contactId: "gid://shopify/CompanyContact/3132948645", // Liam Nguyen
    },
    paymentTerms: "gid://shopify/PaymentTermsTemplate/4", // Net 30
  },

  "riverside-sunset": {
    name: "Riverside Sunset Terrace",
    origins: ["https://pramodmaharjan.github.io"],
    country: "US",
    collection: "best-sellers",
    events: EVENTS,
    company: {
      locationId: "gid://shopify/CompanyLocation/25749946533", // Riverside Sunset Terrace (TEST), Brisbane
      companyId: "gid://shopify/Company/23450878117",
      contactId: "gid://shopify/CompanyContact/3132981413", // Chloe Walker
    },
    paymentTerms: "gid://shopify/PaymentTermsTemplate/4", // Net 30
  },

  retail: {
    name: "Kick Culture",
    origins: ["https://pramodmaharjan.github.io"],
    country: "NP",
    collection: "best-sellers",
    company: null,
    paymentTerms: "gid://shopify/PaymentTermsTemplate/1", // Due on receipt
  },
};
