// Flujos de la tienda con un Shopify SIMULADO que replica los productos reales (CAM-103, GPS-103...).
// No hace llamadas de red, no crea carritos reales ni cobra.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createStorefront, safeCheckoutUrl} from '../tienda/js/shopify-storefront.js';
import {filterProducts, reconcileCart, subtotal} from '../tienda/js/public-catalog.js';

const CFG = {endpoint: 'https://a0d3ht-ba.myshopify.com/api/2026-10/graphql.json', storefrontToken: 'tok-publico-ficticio',
  country: 'CL', language: 'ES', checkoutHosts: ['a0d3ht-ba.myshopify.com']};
const img = n => ({url: `https://cdn.shopify.com/s/files/1/0/${n}.jpg`});
const prod = (n, title, type, sku, price, available = true, extra = {}) => ({
  id: `gid://shopify/Product/${n}`, handle: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), title,
  description: `${title} — ficha de prueba`, productType: type, vendor: 'SKANO Store', tags: [...(extra.tags || []), `skano-${sku.toLowerCase()}`],
  availableForSale: available, featuredImage: img(n), images: {nodes: [img(n), img(n + 'b')]},
  variants: {nodes: [{id: `gid://shopify/ProductVariant/${n}1`, title: 'Default Title', sku, availableForSale: available,
    price: {amount: `${price}.0`, currencyCode: 'CLP'}, compareAtPrice: extra.compare ? {amount: `${extra.compare}.0`, currencyCode: 'CLP'} : null}]}});
const CATALOGO = [
  prod(101, 'Cámara de retroceso 12 V', 'Cámaras para auto', 'CAM-103', 15990, true, {tags: ['destacado']}),
  prod(102, 'Localizador Bluetooth compatible con Encontrar de Apple', 'Localizadores', 'GPS-103', 19990, true, {compare: 27500}),
  prod(103, 'Kit 4 cámaras de seguridad con DVR', 'Cámaras de seguridad', 'CAM-108', 132990, false),
];

function fakeShopify({pageSize = 2, cartErrors = [], checkoutHost = 'a0d3ht-ba.myshopify.com'} = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const {query, variables} = JSON.parse(init.body);
    calls.push({url, query, variables, headers: init.headers});
    let data;
    if (query.includes('cartCreate')) {
      data = {cartCreate: {userErrors: cartErrors.map(message => ({field: null, message})), cart: cartErrors.length ? null : {
        id: 'gid://shopify/Cart/abc?key=secreto', checkoutUrl: `https://${checkoutHost}/cart/c/abc?key=secreto`, totalQuantity: variables.input.lines.reduce((n, l) => n + l.quantity, 0),
        cost: {totalAmount: {amount: '31980.0', currencyCode: 'CLP'}, subtotalAmount: {amount: '31980.0', currencyCode: 'CLP'}}, lines: {nodes: []}}}};
    } else {
      const start = variables.after ? Number(variables.after) : 0;
      const nodes = CATALOGO.slice(start, start + pageSize);
      const next = start + pageSize < CATALOGO.length;
      data = {products: {nodes, pageInfo: {hasNextPage: next, endCursor: next ? String(start + pageSize) : null}}};
    }
    return {ok: true, status: 200, json: async () => ({data})};
  };
  return {calls, client: createStorefront(CFG, {fetchImpl})};
}

test('catálogo: lee todas las páginas, precios CLP y disponibilidad desde Shopify', async () => {
  const {client, calls} = fakeShopify();
  const {products, categories} = await client.catalog();
  assert.equal(calls.length, 2, 'debe paginar');
  assert.equal(products.length, 3);
  const cam = products.find(p => p.productCode === 'CAM-103');
  assert.equal(cam.price, 15990);
  assert.equal(cam.featured, true);
  assert.equal(products.find(p => p.productCode === 'GPS-103').offer, true);
  assert.equal(products.find(p => p.productCode === 'CAM-108').availability, 'unavailable');
  assert.deepEqual(categories.map(c => c.name), ['Cámaras de seguridad', 'Cámaras para auto', 'Localizadores']);
  assert.match(calls[0].query, /@inContext\(country: CL, language: ES\)/);
  assert.equal(calls[0].headers['X-Shopify-Storefront-Access-Token'], 'tok-publico-ficticio');
});

test('búsqueda y filtros sobre productos de Shopify', async () => {
  const {products} = await fakeShopify().client.catalog();
  assert.equal(filterProducts(products, new URLSearchParams('q=retroceso')).length, 1);
  assert.equal(filterProducts(products, new URLSearchParams('q=cam-103')).length, 1);
  assert.equal(filterProducts(products, new URLSearchParams('max=20000')).length, 2);
  assert.equal(filterProducts(products, new URLSearchParams('oferta=1'))[0].productCode, 'GPS-103');
  const asc = filterProducts(products, new URLSearchParams('sort=asc'));
  assert.equal(asc[0].price, 15990);
});

test('ficha: datos completos, imágenes solo del CDN de Shopify, ruta segura', async () => {
  const {products} = await fakeShopify().client.catalog();
  const p = products.find(x => x.productCode === 'CAM-103');
  assert.match(p.id, /^sp\d+$/);
  assert.ok(p.images.length >= 1 && p.images.every(u => u.startsWith('https://cdn.shopify.com/')));
  assert.ok(p.description.length > 0 && p.variantId.startsWith('gid://shopify/ProductVariant/'));
});

test('carrito: descarta agotados y cantidades inválidas; subtotal con precios de Shopify', async () => {
  const {products} = await fakeShopify().client.catalog();
  const id = c => products.find(p => p.productCode === c).id;
  const bolsa = reconcileCart([{id: id('CAM-103'), qty: 2}, {id: id('CAM-108'), qty: 1}, {id: 'sp999', qty: 1}, {id: id('GPS-103'), qty: -3}], products);
  assert.deepEqual(bolsa, [{id: id('CAM-103'), qty: 2}]);
  assert.equal(subtotal(bolsa, products), 31980);
});

test('checkout: crea carrito Shopify con la variante correcta y devuelve el checkout oficial', async () => {
  const {client, calls} = fakeShopify();
  const {products} = await client.catalog();
  const cam = products.find(p => p.productCode === 'CAM-103');
  const r = await client.createCheckout([{id: cam.id, qty: 2}], products);
  const call = calls.at(-1);
  assert.match(call.query, /cartCreate/);
  assert.deepEqual(call.variables.input.lines, [{merchandiseId: cam.variantId, quantity: 2}]);
  assert.equal(call.variables.input.buyerIdentity.countryCode, 'CL');
  assert.equal(r.total, 31980);
  assert.ok(r.checkoutUrl.startsWith('https://a0d3ht-ba.myshopify.com/'));
});

test('checkout: rechaza errores de Shopify, bolsa vacía y dominios de pago no autorizados', async () => {
  const {products} = await fakeShopify().client.catalog();
  const cam = products.find(p => p.productCode === 'CAM-103');
  await assert.rejects(fakeShopify({cartErrors: ['Sin stock']}).client.createCheckout([{id: cam.id, qty: 1}], products), /Sin stock/);
  await assert.rejects(fakeShopify().client.createCheckout([], products), /no tiene productos/);
  await assert.rejects(fakeShopify({checkoutHost: 'phishing.example'}).client.createCheckout([{id: cam.id, qty: 1}], products), /no permitido/);
  assert.equal(safeCheckoutUrl('http://a0d3ht-ba.myshopify.com/x', ['a0d3ht-ba.myshopify.com']), null);
});

test('seguridad: ningún archivo público de la tienda contiene credenciales administrativas', () => {
  const dir = new URL('../tienda/js/', import.meta.url);
  for (const f of readdirSync(dir).filter(f => /\.(m?js)$/.test(f))) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    assert.doesNotMatch(src, /shp(at|ss|ca|pa)_[A-Za-z0-9]{8,}/, `token privado en ${f}`);
    assert.doesNotMatch(src, /X-Shopify-Access-Token/, `cabecera Admin API en ${f}`);
    assert.doesNotMatch(src, /\/admin\/api\//, `endpoint Admin API en ${f}`);
  }
});

test('modo producción: Shopify activo en la rama de lanzamiento', async () => {
  const {SHOPIFY, activeShopifyConfig} = await import('../tienda/js/shopify-config.js');
  assert.equal(SHOPIFY.enabled, true);
  assert.equal(activeShopifyConfig('').domain, 'a0d3ht-ba.myshopify.com');
  assert.ok(activeShopifyConfig('?shopify=preview'));
});
