// Configuración pública de Shopify para skano.cl/tienda. Sin secretos:
// el token de Storefront API es público (solo catálogo y carrito).
// Mientras `enabled` sea false, la tienda sigue usando el catálogo de skano-store.
export const SHOPIFY = Object.freeze({
  enabled: false,
  domain: 'a0d3ht-ba.myshopify.com',
  apiVersion: '2026-10',
  storefrontToken: '5016a8f7aa688c4c2a29e1c0757e60a1',
  country: 'CL',
  language: 'ES',
  checkoutHosts: [
    'a0d3ht-ba.myshopify.com',
    'tienda.skano.cl'
  ]
});

// Modo de prueba local: ?shopify=mock usa mock.shop (tienda pública de prueba
// de Shopify). Nunca se activa en producción sin ese parámetro explícito.
export const MOCK_SHOP = Object.freeze({
  enabled: true,
  endpoint: 'https://mock.shop/api',
  storefrontToken: '',
  country: 'CL',
  language: 'ES',
  checkoutHosts: ['demostore.mock.shop', 'demostore.hydrogen.mock.shop', 'mock.shop']
});

function realConfig() {
  if (!SHOPIFY.storefrontToken) return null;
  return {
    ...SHOPIFY,
    endpoint: `https://${SHOPIFY.domain}/api/${SHOPIFY.apiVersion}/graphql.json`
  };
}

// ?shopify=preview prueba la tienda real con el token público aunque
// `enabled` siga en false (solo lectura de catálogo y carrito).
export function activeShopifyConfig(search = globalThis.location?.search || '') {
  const mode = new URLSearchParams(search).get('shopify');
  if (mode === 'mock') return MOCK_SHOP;
  if (mode === 'preview') return realConfig();
  if (!SHOPIFY.enabled) return null;
  return realConfig();
}
