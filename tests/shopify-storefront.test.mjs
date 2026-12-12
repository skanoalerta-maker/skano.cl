import test from 'node:test';
import assert from 'node:assert/strict';
import {mapProduct, routeId, safeShopifyImage, safeCheckoutUrl, createStorefront, categoriesOf, clp} from '../tienda/js/shopify-storefront.js';
import {activeShopifyConfig, SHOPIFY, MOCK_SHOP} from '../tienda/js/shopify-config.js';
import {readFileSync} from 'node:fs';

const money = a => ({amount: a, currencyCode: 'CLP'});
const node = (over = {}) => ({
  id: 'gid://shopify/Product/101', handle: 'gps-4g', title: 'GPS 4G homologado', description: 'Rastreador 4G',
  productType: 'GPS vehicular', vendor: 'ChileTrack', tags: ['destacado', 'skano-gps-200', 'dropi-4981'], availableForSale: true,
  featuredImage: {url: 'https://cdn.shopify.com/a.jpg'},
  images: {nodes: [{url: 'https://cdn.shopify.com/a.jpg'}, {url: 'https://evil.example/x.jpg'}, {url: 'https://cdn.shopify.com/b.jpg'}]},
  variants: {nodes: [{id: 'gid://shopify/ProductVariant/9', title: 'Default Title', sku: 'GPS-200', availableForSale: true, price: money('44990.0'), compareAtPrice: money('49990.0')}]},
  ...over
});

test('mapea un producto Shopify al modelo de la tienda', () => {
  const p = mapProduct(node());
  assert.equal(p.id, 'sp101');
  assert.equal(p.price, 44990);
  assert.equal(p.productCode, 'GPS-200'); // código SKANO desde etiqueta, nunca el SKU del proveedor
  assert.equal(p.category, 'gps-vehicular');
  assert.equal(p.brand, 'ChileTrack');
  assert.equal(p.model, '');
  assert.equal(p.offer, true);
  assert.equal(p.featured, true);
  assert.equal(p.availability, 'available');
  assert.deepEqual(p.images, ['https://cdn.shopify.com/a.jpg', 'https://cdn.shopify.com/b.jpg']);
  assert.equal(p.variantId, 'gid://shopify/ProductVariant/9');
});

test('producto agotado queda no disponible', () => {
  const p = mapProduct(node({availableForSale: false}));
  assert.equal(p.availability, 'unavailable');
});

test('descarta productos sin precio válido o sin variantes', () => {
  assert.equal(mapProduct(node({variants: {nodes: []}})), null);
  assert.equal(mapProduct(node({variants: {nodes: [{id: 'v', price: money('-5')}]}})), null);
  assert.equal(mapProduct({id: 'raro'}), null);
});

test('solo imágenes HTTPS del CDN de Shopify', () => {
  assert.equal(safeShopifyImage('http://cdn.shopify.com/a.jpg'), null);
  assert.equal(safeShopifyImage('https://cdn.shopify.com.evil.com/a.jpg'), null);
  assert.ok(safeShopifyImage('https://cdn.shopify.com/s/files/a.jpg'));
});

test('solo redirige al checkout en dominios autorizados', () => {
  const hosts = ['a0d3ht-ba.myshopify.com', 'tienda.skano.cl'];
  assert.ok(safeCheckoutUrl('https://a0d3ht-ba.myshopify.com/cart/c/x?key=1', hosts));
  assert.ok(safeCheckoutUrl('https://tienda.skano.cl/checkouts/cn/x', hosts));
  assert.equal(safeCheckoutUrl('https://phishing.example/checkout', hosts), null);
  assert.equal(safeCheckoutUrl('http://tienda.skano.cl/x', hosts), null);
  assert.equal(safeCheckoutUrl('javascript:alert(1)', hosts), null);
});

test('routeId y clp', () => {
  assert.equal(routeId('gid://shopify/Product/123'), 'sp123');
  assert.equal(routeId('x'), null);
  assert.equal(clp(money('1234.6')), 1235);
  assert.equal(clp(null), null);
});

test('categorías derivadas del tipo de producto, sin duplicados', () => {
  const a = mapProduct(node());
  const b = mapProduct(node({id: 'gid://shopify/Product/102'}));
  assert.deepEqual(categoriesOf([a, b]), [{id: 'gps-vehicular', name: 'GPS vehicular'}]);
});

function fakeFetch(reply, calls = []) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({url, headers: init.headers, body});
    const r = reply(body);
    return {ok: (r.status || 200) < 400, status: r.status || 200, json: async () => r.body};
  };
}

const cfg = {endpoint: 'https://a0d3ht-ba.myshopify.com/api/2026-10/graphql.json', storefrontToken: 'publico', country: 'CL', language: 'ES', checkoutHosts: ['a0d3ht-ba.myshopify.com']};

test('catálogo: envía token público y contexto Chile', async () => {
  const calls = [];
  const sf = createStorefront(cfg, {fetchImpl: fakeFetch(() => ({body: {data: {products: {nodes: [node()]}}}}), calls)});
  const r = await sf.catalog();
  assert.equal(r.products.length, 1);
  assert.equal(calls[0].headers['X-Shopify-Storefront-Access-Token'], 'publico');
  assert.match(calls[0].body.query, /@inContext\(country: CL, language: ES\)/);
});

test('tienda bloqueada por contraseña se informa como error', async () => {
  const sf = createStorefront(cfg, {fetchImpl: fakeFetch(() => ({status: 400, body: {errors: [{message: 'Online Store channel is locked.'}]}}))});
  await assert.rejects(sf.catalog(), /channel is locked/);
});

test('checkout: crea carrito solo con productos disponibles y valida el enlace', async () => {
  const calls = [];
  const products = [mapProduct(node()), mapProduct(node({id: 'gid://shopify/Product/7', availableForSale: false}))];
  const sf = createStorefront(cfg, {fetchImpl: fakeFetch(() => ({body: {data: {cartCreate: {cart: {id: 'c1', checkoutUrl: 'https://a0d3ht-ba.myshopify.com/cart/c/c1?key=k', totalQuantity: 2, cost: {totalAmount: money('89980.0')}}, userErrors: []}}}}), calls)});
  const r = await sf.createCheckout([{id: 'sp101', qty: 2}, {id: 'sp7', qty: 1}, {id: 'inexistente', qty: 1}], products);
  assert.equal(r.checkoutUrl, 'https://a0d3ht-ba.myshopify.com/cart/c/c1?key=k');
  const lines = calls[0].body.variables.input.lines;
  assert.deepEqual(lines, [{merchandiseId: 'gid://shopify/ProductVariant/9', quantity: 2}]);
  assert.deepEqual(calls[0].body.variables.input.buyerIdentity, {countryCode: 'CL'});
});

test('checkout: rechaza un enlace de pago fuera de los dominios autorizados', async () => {
  const products = [mapProduct(node())];
  const sf = createStorefront(cfg, {fetchImpl: fakeFetch(() => ({body: {data: {cartCreate: {cart: {id: 'c', checkoutUrl: 'https://otro.example/pay'}, userErrors: []}}}}))});
  await assert.rejects(sf.createCheckout([{id: 'sp101', qty: 1}], products), /no permitido/);
});

test('checkout: errores de usuario de Shopify (p. ej. agotado)', async () => {
  const products = [mapProduct(node())];
  const sf = createStorefront(cfg, {fetchImpl: fakeFetch(() => ({body: {data: {cartCreate: {cart: null, userErrors: [{message: 'Producto agotado'}]}}}}))});
  await assert.rejects(sf.createCheckout([{id: 'sp101', qty: 1}], products), /agotado/);
});

test('checkout: bolsa vacía no llama a Shopify', async () => {
  const calls = [];
  const sf = createStorefront(cfg, {fetchImpl: fakeFetch(() => ({body: {}}), calls)});
  await assert.rejects(sf.createCheckout([], []), /no tiene productos/);
  assert.equal(calls.length, 0);
});

test('configuración: Shopify activo en lanzamiento y modo de prueba solo con ?shopify=mock', () => {
  assert.equal(SHOPIFY.enabled, true);
  assert.equal(activeShopifyConfig('').domain, 'a0d3ht-ba.myshopify.com');
  assert.equal(activeShopifyConfig('?shopify=mock').endpoint, 'https://mock.shop/api');
  // Nunca un token privado (Admin shpat_ / Storefront privado shpss_ / shpca_) en código público.
  assert.doesNotMatch(SHOPIFY.storefrontToken, /^shp(at|ss|ca|pa)_/);
  // Token público de Headless: vacío o 32 caracteres hexadecimales, sin espacios ni letras de más.
  assert.match(SHOPIFY.storefrontToken, /^(|[0-9a-f]{32})$/);
});

test('configuración: ?shopify=preview usa la tienda real solo si hay token público', () => {
  const cfgPreview = activeShopifyConfig('?shopify=preview');
  if (!SHOPIFY.storefrontToken) {
    assert.equal(cfgPreview, null);
  } else {
    assert.equal(cfgPreview.endpoint, 'https://a0d3ht-ba.myshopify.com/api/2026-10/graphql.json');
    assert.ok(cfgPreview.checkoutHosts.includes('a0d3ht-ba.myshopify.com'));
  }
  // Sin parámetro y con enabled:false la producción sigue en skano-store.
  if (!SHOPIFY.enabled) assert.equal(activeShopifyConfig(''), null);
});

test('seguridad: ningún token privado en el archivo de configuración público', () => {
  const src = readFileSync(new URL('../tienda/js/shopify-config.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /shp(at|ss|ca|pa)_/);
  assert.equal(MOCK_SHOP.storefrontToken, '');
});
