/*!
 * Quick order widget: a company's products, at its prices, embedded in any host page
 *
 * Shows the products for a site key at the company's catalog prices (the catalog decides which
 * show). The visitor picks sizes and quantities; when the host page is ready (e.g. after a booking
 * or form is saved), it places the Shopify order for the picks, for the company, less its commission.
 *
 *   <script src="https://pramodmaharjan.github.io/widgets/quick-order/quick-order.js"></script>
 *   <div data-quick-order data-site="harbour-lights"></div>
 *
 *   Optional: when the page address names an event (…/sunset-dinner-at-skyline-48552),
 *   that event's products show instead.
 *
 *   QuickOrder.placeOrder({ neededBy: '2026-12-24T19:30', reference: 'BK-1042' });
 *   // → { orderNumber, total, currency, existing? }  or  { skipped: true }  or  { error }
 *   //   total: what the visitor pays (catalog prices)
 *   //   neededBy (optional): when the items are needed, local time, "YYYY-MM-DD" or with "THH:MM";
 *   //     the stock is held until then
 *   //   reference (optional): the host's own reference, e.g. its booking number (letters, digits,
 *   //     - and _). Calling again with the same reference returns that order (existing: true).
 */
(() => {
  'use strict';

  const API_URL = 'https://kc-widgets.pramodmaharjan-online.workers.dev';
  const MAX_QTY = 99;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

  // The visitor's picks: variantId → quantity. Kept outside the list so they survive
  // the host page redrawing the element (e.g. a pop-up's Back / Continue).
  const picks = new Map();
  let site = '';
  let page = '';
  let redraw = () => {};
  const query = () => new URLSearchParams({ site, page }).toString();

  async function mount(el) {
    site = el.dataset.site || '';
    page = location.pathname + location.hash;
    el.innerHTML = '<div class="qo"><p class="qo-note">Loading…</p></div>';
    const root = el.firstElementChild;

    // 1. Items and the company's prices from the Worker
    let data;
    try {
      const r = await fetch(`${API_URL}/products?${query()}`);
      data = await r.json();
      if (!r.ok) throw new Error(data.error);
    } catch (err) {
      root.innerHTML = `<p class="qo-note">Could not load items: ${esc(err.message)}</p>`;
      return;
    }

    const { products } = data;
    const fmt = new Intl.NumberFormat('en', { style: 'currency', currency: data.currency });
    const money = (n) => fmt.format(Number(n));
    const sizes = new Map(products.flatMap((p) => p.variants.map((v) => [v.id, v]))); // variantId → size

    // 2. Drop earlier picks that are no longer offered or are sold out
    for (const id of [...picks.keys()]) if (!sizes.get(id)?.available) picks.delete(id);

    // 3. The size each row shows: one already picked, otherwise the first in stock
    const shown = products.map((p) =>
      (p.variants.find((v) => picks.has(v.id)) || p.variants.find((v) => v.available) || p.variants[0]).id);

    const row = (p, i) => {
      const v = sizes.get(shown[i]);
      const qty = picks.get(v.id) || 0;
      const inStock = p.variants.some((x) => x.available);
      const select = p.variants.length > 1
        ? `<select aria-label="Size for ${esc(p.title)}">${p.variants.map((x) =>
            `<option value="${esc(x.id)}"${x.id === v.id ? ' selected' : ''}${x.available ? '' : ' disabled'}>${esc(x.title)}${x.available ? '' : ' (sold out)'}</option>`).join('')}</select>`
        : '';
      return `<div class="qo-item" data-i="${i}">
        <div>
          <strong class="qo-title">${esc(p.title)}</strong>
          <span class="qo-price">${inStock ? esc(money(v.price)) : 'Sold out'}</span>
          ${inStock ? `<div class="qo-controls">${select}
            <span class="qo-step">
              <button type="button" data-step="-1" aria-label="Remove one"${qty ? '' : ' disabled'}>−</button>
              <b aria-live="polite">${qty}</b>
              <button type="button" data-step="1" aria-label="Add one"${qty < MAX_QTY ? '' : ' disabled'}>+</button>
            </span></div>` : ''}
          ${p.description ? `<p class="qo-desc">${esc(p.description)}</p>` : ''}
        </div>
        ${p.image ? `<img src="${esc(p.image.url)}" alt="${esc(p.image.alt)}" loading="lazy">` : '<span></span>'}
      </div>`;
    };

    const footer = () => {
      let count = 0;
      let total = 0;
      for (const [id, qty] of picks) { count += qty; total += Number(sizes.get(id).price) * qty; }
      return count ? `${count} item${count === 1 ? '' : 's'} selected · ${esc(money(total))}` : 'No items selected';
    };

    // 4. Draw all rows and the total line
    const draw = () => {
      if (!root.isConnected) return;
      root.innerHTML = products.length
        ? `${products.map(row).join('')}<p class="qo-footer" role="status">${footer()}</p>`
        : '<p class="qo-note">No items available.</p>';
    };

    const update = (i, focus) => {
      root.querySelector(`[data-i="${i}"]`).outerHTML = row(products[i], i);
      root.querySelector('.qo-footer').innerHTML = footer();
      root.querySelector(`[data-i="${i}"] ${focus}`)?.focus();
    };

    // 5. Size change and − / +
    root.addEventListener('change', (e) => {
      const i = e.target.closest('[data-i]').dataset.i;
      shown[i] = e.target.value;
      update(i, 'select');
    });
    root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-step]');
      if (!btn) return;
      const i = btn.closest('[data-i]').dataset.i;
      const qty = Math.min(MAX_QTY, (picks.get(shown[i]) || 0) + Number(btn.dataset.step));
      if (qty > 0) picks.set(shown[i], qty); else picks.delete(shown[i]);
      update(i, `[data-step="${btn.dataset.step}"]`);
    });

    redraw = draw;
    draw();
  }

  // ---- For the host page: place the order when it is ready ---------------------------------
  window.QuickOrder = {
    async placeOrder({ neededBy, reference } = {}) {
      if (!picks.size) return { skipped: true };
      try {
        const r = await fetch(`${API_URL}/checkout?${query()}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // IDs and quantities only: Shopify applies the company's prices
          body: JSON.stringify({
            items: [...picks].map(([variantId, quantity]) => ({ variantId, quantity })),
            neededBy,
            reference
          })
        });
        const res = await r.json();
        if (!r.ok) return { error: res.error };
        picks.clear();
        redraw();
        return res;
      } catch (err) {
        return { error: err.message };
      }
    }
  };

  // ---- Styles ----------------------------------------------------------------------------
  const css = `
    .qo{color:#111;font:inherit;font-size:15px;line-height:1.45}
    .qo *{box-sizing:border-box}
    .qo-item{display:grid;grid-template-columns:1fr 150px;gap:16px;align-items:start;padding:16px;border-bottom:1px solid #eee;background:#fff}
    .qo-item img,.qo-item>span{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:6px;background:#f4f4f4}
    .qo-title{display:block;font-size:17px}
    .qo-price{display:block;color:#666;margin:2px 0 10px}
    .qo-controls{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
    .qo-controls select{padding:7px 8px;font:inherit;font-size:14px;border:1px solid #ccc;border-radius:8px;background:#fff;color:#111;max-width:100%}
    .qo-step{display:flex;align-items:center;gap:14px}
    .qo-step b{min-width:16px;text-align:center}
    .qo-step button{width:36px;height:36px;border:1px solid #111;border-radius:50%;background:#fff;color:#111;font-size:18px;line-height:1;cursor:pointer}
    .qo-step button[disabled]{border-color:#bbb;color:#bbb;cursor:not-allowed}
    .qo-desc{margin:10px 0 0;color:#555;font-size:14px}
    .qo-footer{margin:0;padding:12px 16px;font-weight:600;background:#fafafa}
    .qo-note{color:#666;padding:16px;margin:0}
    @media (max-width:520px){.qo-item{grid-template-columns:1fr 96px}}`;

  // ---- Start: every <div data-quick-order>, including one the host page adds later ---------
  function scan() {
    document.querySelectorAll('[data-quick-order]:not([data-quick-order-ready])').forEach((el) => {
      el.dataset.quickOrderReady = '1';
      mount(el);
    });
  }

  function start() {
    document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);
    scan();
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
