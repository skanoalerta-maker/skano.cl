// Compra cerrada: catálogo real de Shopify, sin carrito ni redirección al pago.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SHOPIFY, activeShopifyConfig, shopifyCheckoutEnabled} from '../tienda/js/shopify-config.js';

test('producción: catálogo Shopify activo y compra deshabilitada', () => {
  assert.equal(SHOPIFY.enabled, true);
  assert.equal(SHOPIFY.checkoutEnabled, false);
  assert.ok(activeShopifyConfig(''));
  assert.equal(shopifyCheckoutEnabled(''), false);
  assert.equal(shopifyCheckoutEnabled('?shopify=preview'), false);
});

test('startShopifyCheckout rechaza crear carrito con la compra cerrada', async () => {
  globalThis.location = {search: ''};
  const {startShopifyCheckout} = await import('../tienda/js/catalog-service.js');
  await assert.rejects(startShopifyCheckout([{id: 'sp1', qty: 1}], [{id: 'sp1', variantId: 'v', availability: 'available'}]), /Compra no habilitada/);
});

test('app.js: el botón de pago solo existe con shopifyBuy y el clic está protegido', () => {
  const app = readFileSync(new URL('../tienda/js/app.js', import.meta.url), 'utf8');
  assert.match(app, /shopifyBuy=shopifyMode&&shopifyCheckoutEnabled\(\)/);
  assert.match(app, /if\(shopifyMode&&!shopifyBuy\)return '<div class="notice">Compras en línea próximamente/);
  assert.match(app, /data-shopify-checkout'\)&&state\.status==='ready'&&shopifyBuy\)/);
});

test('seguridad: ningún token administrativo ni ruta Admin en la tienda pública', () => {
  for (const f of ['shopify-config.js', 'shopify-storefront.js', 'catalog-service.js', 'app.js']) {
    const s = readFileSync(new URL(`../tienda/js/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(s, /shp(at|ss|ca|pa)_[0-9a-f]/i, f);
    assert.doesNotMatch(s, /X-Shopify-Access-Token|\/admin\/api\//, f);
  }
});
