import {activeShopifyConfig,shopifyCheckoutEnabled} from './shopify-config.js';

// Fuente única del catálogo público.
// - Shopify activo (o ?shopify=mock): Storefront API de Shopify.
// - Si no: proyección de store_public_products en skano-store (comportamiento anterior).
export function observeCatalog(onState){
 const shopify=activeShopifyConfig();
 return shopify?observeShopify(onState,shopify):observeFirebase(onState);
}

export function commerceSource(){return activeShopifyConfig()?'shopify':'firebase';}

function poll(onState,load){
 let closed=false,busy=false,last='',interval;
 async function refresh(){
  if(closed||busy)return;busy=true;
  try{const r=await load();if(closed)return;const signature=JSON.stringify(r);if(signature!==last){last=signature;onState({status:'ready',...r});}}
  catch{last='';if(!closed)onState({status:'error',products:[],categories:[]});}finally{busy=false;}
 }
 const focused=()=>{if(document.visibilityState==='visible')refresh();};
 onState({status:'loading',products:[],categories:[]});refresh();
 interval=setInterval(focused,30000);document.addEventListener('visibilitychange',focused);window.addEventListener('store-categories-updated',refresh);
 return ()=>{closed=true;clearInterval(interval);document.removeEventListener('visibilitychange',focused);window.removeEventListener('store-categories-updated',refresh);};
}

function observeShopify(onState,config){
 let client;
 return poll(onState,async()=>{
  if(!client){const {createStorefront}=await import('./shopify-storefront.js');client=createStorefront(config);}
  return client.catalog();
 });
}

// One server projection from store_public_products. No private collection reads in public routes.
function observeFirebase(onState){
 let requestCatalog,normalizeCategories,publicCatalog;
 return poll(onState,async()=>{
  if(!requestCatalog){
   const [{app},{getFunctions,httpsCallable},pc]=await Promise.all([import('./store-firebase.js'),import('https://www.gstatic.com/firebasejs/12.7.0/firebase-functions.js'),import('./public-catalog.js')]);
   requestCatalog=httpsCallable(getFunctions(app,'us-central1'),'listPublicStoreProducts',{timeout:12000});
   ({normalizeCategories,publicCatalog}=pc);
  }
  const r=await requestCatalog();
  const categories=normalizeCategories(r.data?.categories||[]);
  return {products:publicCatalog(r.data?.products||[],categories),categories};
 });
}

/** Crea el carrito de Shopify con la bolsa y devuelve el enlace oficial de pago. */
export async function startShopifyCheckout(cart,products){
 const config=activeShopifyConfig();
 if(!config||!shopifyCheckoutEnabled())throw new Error('Compra no habilitada.');
 const {createStorefront}=await import('./shopify-storefront.js');
 return createStorefront(config).createCheckout(cart,products);
}
