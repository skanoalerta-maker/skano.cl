// Cliente Storefront API para skano.cl/tienda. Sin dependencias externas.
// Shopify es la única fuente de verdad de productos, precios, stock, carrito y pedidos:
// aquí no se guarda ni se recalcula nada que Shopify no confirme.

const MAX_IMAGES = 4;
const text = (v, max = 1500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const slug = v => text(v, 70).toLocaleLowerCase('es').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

export class ShopifyError extends Error {
  constructor(message, {status = null, userErrors = []} = {}) {
    super(message);
    this.name = 'ShopifyError';
    this.status = status;
    this.userErrors = userErrors;
  }
}

/** Convierte el GID de Shopify en un id seguro para rutas (#/producto/sp123). */
export function routeId(gid) {
  const m = /\/(\d{1,20})(?:\?|$)/.exec(String(gid || ''));
  return m ? `sp${m[1]}` : null;
}

/** Solo imágenes HTTPS del CDN de Shopify o de mock.shop. */
export function safeShopifyImage(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    const ok = u.hostname === 'cdn.shopify.com' || u.hostname.endsWith('.shopify.com') ||
      u.hostname === 'mock.shop' || u.hostname.endsWith('.mock.shop');
    return ok ? u.href : null;
  } catch { return null; }
}

/** Precio CLP entero a partir del Money de Shopify ("49990.0"). */
export function clp(money) {
  const n = Number(money?.amount);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/**
 * Proyecta un producto de Shopify al mismo modelo que ya usa app.js,
 * para conservar el diseño de SKANO Store sin reescribir las vistas.
 */
export function mapProduct(node) {
  const id = routeId(node?.id);
  if (!id || !text(node.title, 120)) return null;
  const variants = (node.variants?.nodes || []).filter(v => v && v.id);
  const variant = variants.find(v => v.availableForSale) || variants[0];
  if (!variant) return null;
  const price = clp(variant.price);
  if (price === null || price <= 0 || price > 1_000_000_000) return null;
  const compare = clp(variant.compareAtPrice);
  const images = [...new Set((node.images?.nodes || []).map(i => safeShopifyImage(i?.url)).filter(Boolean))]
    .slice(0, MAX_IMAGES);
  const featured = safeShopifyImage(node.featuredImage?.url);
  if (!images.length && featured) images.push(featured);
  const type = text(node.productType, 70) || 'Productos';
  const tags = Array.isArray(node.tags) ? node.tags.map(t => String(t).toLocaleLowerCase('es')) : [];
  return {
    id,
    shopifyId: node.id,
    variantId: variant.id,
    handle: text(node.handle, 120),
    name: text(node.title, 120),
    productCode: (tags.find(t => t.startsWith('skano-')) || '').slice(6).toUpperCase() || text(node.handle, 40),
    category: slug(type) || 'productos',
    categoryName: type,
    brand: text(node.vendor, 100) || 'SKANO',
    model: variant.title && variant.title !== 'Default Title' ? text(variant.title, 100) : '',
    price,
    description: text(node.description, 4000),
    technicalSpecs: specsOf(node),
    warrantyMonths: intOf(node.garantia?.value, 1, 120),
    shippingDays: intOf(node.despacho?.value, 1, 60),
    images,
    coverIndex: 0,
    imageUrl: images[0] || '',
    featured: tags.includes('destacado') || tags.includes('featured'),
    offer: compare !== null && compare > price,
    compatibility: 'No verificado',
    availability: node.availableForSale === true ? 'available' : 'unavailable'
  };
}

function intOf(v, min, max) { const n = Number.parseInt(v, 10); return Number.isInteger(n) && n >= min && n <= max ? n : null; }
/** Especificaciones desde metacampo: texto multilínea "Clave: valor" o JSON {clave: valor}. */
export function specsOf(node) {
  const raw = text(node?.especificaciones?.value, 6000);
  if (!raw) return '';
  try { const o = JSON.parse(raw); if (o && typeof o === 'object' && !Array.isArray(o)) return Object.entries(o).slice(0, 40).map(([k, v]) => `${text(String(k), 60)}: ${text(String(v), 200)}`).join('\n'); } catch { /* texto plano */ }
  return raw;
}

export function categoriesOf(products) {
  const map = new Map();
  for (const p of products) if (!map.has(p.category)) map.set(p.category, p.categoryName);
  return [...map].map(([id, name]) => ({id, name})).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

// Metacampos de ficha (namespace custom). Los llena el proceso de importación (Dropi u otro proveedor) en Shopify.
// Si no existen, Shopify devuelve null y la ficha simplemente no muestra esa sección.
const PRODUCT_FIELDS = `id handle title description productType vendor tags availableForSale
  especificaciones: metafield(namespace: "custom", key: "especificaciones") { value }
  garantia: metafield(namespace: "custom", key: "garantia_meses") { value }
  despacho: metafield(namespace: "custom", key: "dias_despacho") { value }
  featuredImage { url }
  images(first: ${MAX_IMAGES}) { nodes { url } }
  variants(first: 10) { nodes { id title availableForSale price { amount currencyCode } compareAtPrice { amount currencyCode } } }`;

const CART_FIELDS = `id checkoutUrl totalQuantity
  cost { subtotalAmount { amount currencyCode } totalAmount { amount currencyCode } }
  lines(first: 50) { nodes { id quantity merchandise { ... on ProductVariant { id availableForSale } } } }`;

export function createStorefront(config, {fetchImpl = globalThis.fetch, timeoutMs = 12000} = {}) {
  if (!config?.endpoint) throw new ShopifyError('Shopify no está configurado');
  const ctx = config.endpoint.includes('mock.shop') ? '' :
    `@inContext(country: ${config.country || 'CL'}, language: ${config.language || 'ES'})`;

  async function gql(query, variables = {}) {
    const headers = {'Content-Type': 'application/json', Accept: 'application/json'};
    if (config.storefrontToken) headers['X-Shopify-Storefront-Access-Token'] = config.storefrontToken;
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    let res;
    try {
      res = await fetchImpl(config.endpoint, {method: 'POST', headers, body: JSON.stringify({query, variables}), signal: ctrl?.signal});
    } catch (e) {
      throw new ShopifyError('Sin conexión con la tienda');
    } finally { if (timer) clearTimeout(timer); }
    let body = null;
    try { body = await res.json(); } catch { /* respuesta no JSON */ }
    if (!res.ok) {
      const msg = body?.errors?.[0]?.message || `HTTP ${res.status}`;
      throw new ShopifyError(msg, {status: res.status});
    }
    if (Array.isArray(body?.errors) && body.errors.length) {
      throw new ShopifyError(body.errors.map(e => e.message).join('; '), {status: res.status});
    }
    return body?.data || {};
  }

  // Pagina el catálogo completo (hasta `max` productos) para soportar 100+ artículos.
  async function catalog({first = 100, max = 500} = {}) {
    const nodes = [];
    let after = null;
    do {
      const data = await gql(`query Catalog($first: Int!, $after: String) ${ctx} { products(first: $first, after: $after, sortKey: TITLE) { pageInfo { hasNextPage endCursor } nodes { ${PRODUCT_FIELDS} } } }`, {first, after});
      const page = data.products || {};
      nodes.push(...(page.nodes || []));
      after = page.pageInfo?.hasNextPage ? page.pageInfo.endCursor : null;
    } while (after && nodes.length < max);
    const products = nodes.slice(0, max).map(mapProduct).filter(Boolean);
    return {products, categories: categoriesOf(products)};
  }

  /** Crea un carrito de Shopify con la bolsa local y devuelve el checkoutUrl. */
  async function createCheckout(lines, products) {
    const items = [];
    for (const l of Array.isArray(lines) ? lines : []) {
      const p = products.find(x => x.id === l?.id);
      if (!p || p.availability === 'unavailable' || !Number.isSafeInteger(l.qty) || l.qty < 1) continue;
      items.push({merchandiseId: p.variantId, quantity: Math.min(l.qty, 99)});
    }
    if (!items.length) throw new ShopifyError('La bolsa no tiene productos disponibles');
    const data = await gql(`mutation Create($input: CartInput!) ${ctx} { cartCreate(input: $input) { cart { ${CART_FIELDS} } userErrors { field message } } }`,
      {input: {lines: items, buyerIdentity: {countryCode: config.country || 'CL'}}});
    const payload = data.cartCreate || {};
    const errors = (payload.userErrors || []).map(e => e.message).filter(Boolean);
    if (errors.length) throw new ShopifyError(errors.join(' · '), {userErrors: errors});
    const cart = payload.cart;
    if (!cart?.checkoutUrl) throw new ShopifyError('Shopify no devolvió el enlace de pago');
    const url = safeCheckoutUrl(cart.checkoutUrl, config.checkoutHosts || []);
    if (!url) throw new ShopifyError('Enlace de pago no permitido');
    return {cartId: cart.id, checkoutUrl: url, totalQuantity: cart.totalQuantity, total: clp(cart.cost?.totalAmount)};
  }

  return Object.freeze({gql, catalog, createCheckout});
}

/** Solo se redirige a HTTPS en un dominio de checkout autorizado. */
export function safeCheckoutUrl(raw, allowedHosts) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return allowedHosts.includes(u.hostname) ? u.href : null;
  } catch { return null; }
}
