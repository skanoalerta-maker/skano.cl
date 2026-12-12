// Prueba REAL de solo lectura contra a0d3ht-ba.myshopify.com con el token público
// de Storefront guardado en tienda/js/shopify-config.js. No imprime el token.
// Crea como máximo un carrito (no cobra, no crea pedidos) para obtener el enlace de pago.
import {SHOPIFY} from '../tienda/js/shopify-config.js';
import {createStorefront} from '../tienda/js/shopify-storefront.js';

const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { console.log('  FALLA ' + m); process.exitCode = 1; };
const t = SHOPIFY.storefrontToken || '';
console.log('Tienda: ' + SHOPIFY.domain + ' · API ' + SHOPIFY.apiVersion);
console.log('Token público: ' + (t ? 'presente (' + t.length + ' caracteres, termina en …' + t.slice(-4) + ')' : 'FALTA'));
console.log('Interruptor de producción enabled = ' + SHOPIFY.enabled + (SHOPIFY.enabled ? '  <-- debe seguir en false' : ''));
if (!t) { bad('Pega el token público en storefrontToken y vuelve a ejecutar.'); process.exit(1); }
if (/^shp(at|ss|ca|pa)_/.test(t)) { bad('Ese es un token PRIVADO. No lo uses en la web.'); process.exit(1); }

if (!/^[0-9a-f]{32}$/.test(t)) console.log('  AVISO el token público de Headless suele tener 32 caracteres hexadecimales; revisa espacios o letras de más.');

const cfg = {...SHOPIFY, endpoint: `https://${SHOPIFY.domain}/api/${SHOPIFY.apiVersion}/graphql.json`};
console.log('Endpoint: ' + cfg.endpoint);

// Diagnóstico de la conexión sin imprimir el token.
async function raw(withToken) {
  const headers = {'Content-Type': 'application/json', Accept: 'application/json'};
  if (withToken) headers['X-Shopify-Storefront-Access-Token'] = t;
  const r = await fetch(cfg.endpoint, {method: 'POST', headers, body: JSON.stringify({query: '{ shop { name } }'})});
  let body = ''; try { body = await r.text(); } catch {}
  return {status: r.status, version: r.headers.get('x-shopify-api-version'), body: body.replace(/[0-9a-f]{32}/gi, '<oculto>').slice(0, 200)};
}
function explain(r) {
  if (r.status === 200 && !/"errors"/.test(r.body)) return 'respuesta correcta';
  if (r.status === 401) return 'token NO válido para esta tienda (mal copiado, revocado o de otra tienda/storefront)';
  if (r.status === 403) return 'token válido pero sin permisos de Storefront API suficientes';
  if (r.status === 400 && /locked/i.test(r.body)) return 'tienda protegida: la llamada sin token está bloqueada (esperable)';
  if (r.status === 404) return 'dominio o versión de API incorrectos';
  if (r.status === 430 || r.status === 429) return 'Shopify limitó la conexión; reintenta en unos minutos';
  return 'respuesta inesperada';
}
try {
  const a = await raw(false);
  console.log('  Sin token : HTTP ' + a.status + ' · ' + explain(a) + (a.version ? ' · versión servida ' + a.version : ''));
  const b = await raw(true);
  console.log('  Con token : HTTP ' + b.status + ' · ' + explain(b) + (b.version ? ' · versión servida ' + b.version : ''));
  if (b.version && b.version !== SHOPIFY.apiVersion) console.log('  AVISO Shopify respondió con la versión ' + b.version + ' en vez de ' + SHOPIFY.apiVersion);
  if (b.status !== 200) { console.log('  Detalle: ' + b.body); bad('La conexión con token no funciona: ' + explain(b)); process.exit(1); }
  ok('Token aceptado por Shopify');
} catch (e) { bad('Sin conexión de red con Shopify: ' + e.message); process.exit(1); }

const sf = createStorefront(cfg);
try {
  const d = await sf.gql(`query @inContext(country: CL, language: ES) { shop { name paymentSettings { currencyCode } } }`);
  ok('Conexión Storefront: tienda «' + d.shop.name + '»');
  d.shop.paymentSettings.currencyCode === 'CLP' ? ok('Moneda CLP') : bad('Moneda ' + d.shop.paymentSettings.currencyCode);
} catch (e) { bad('Consulta de tienda: ' + e.message + (e.status ? ' (HTTP ' + e.status + ')' : '')); process.exit(1); }

let products = [];
try {
  ({products} = await sf.catalog());
  ok('Catálogo leído: ' + products.length + ' productos visibles en el canal');
  for (const p of products) console.log('       - ' + p.name + ' · $' + p.price.toLocaleString('es-CL') + ' · ' + p.availability + ' · ' + (p.images.length) + ' fotos');
  if (!products.length) console.log('       Conexión correcta pero 0 productos: los borradores no aparecen; falta un producto Activo publicado en el canal Headless (esperable antes de la prueba con CAM-103).');
} catch (e) { bad('Catálogo: ' + e.message); }

const first = products.find(p => p.availability === 'available');
if (first) {
  try {
    const r = await sf.createCheckout([{id: first.id, qty: 1}], products);
    const u = r.checkoutUrl;
    ok('Carrito real creado: ' + r.totalQuantity + ' unidad, total $' + Number(r.total).toLocaleString('es-CL'));
    ok('Enlace de pago en dominio permitido: ' + new URL(u).host);
  } catch (e) { bad('Carrito: ' + e.message); }
} else console.log('  --   Carrito: omitido (no hay productos disponibles en el canal)');
