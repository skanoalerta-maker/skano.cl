import test from 'node:test';
import assert from 'node:assert/strict';
import {mapProduct, specsOf} from '../tienda/js/shopify-storefront.js';
const base = {id:'gid://shopify/Product/1',title:'X',handle:'x',productType:'Audio',availableForSale:true,images:{nodes:[]},variants:{nodes:[{id:'gid://shopify/ProductVariant/1',sku:'AUD-100',price:{amount:'9990.0'},availableForSale:true}]}};
test('metacampos: especificaciones JSON, garantía y despacho', () => {
  const p = mapProduct({...base, especificaciones:{value:'{"Potencia":"10 W","Batería":"12 h"}'}, garantia:{value:'6'}, despacho:{value:'3'}});
  assert.equal(p.technicalSpecs, 'Potencia: 10 W\nBatería: 12 h');
  assert.equal(p.warrantyMonths, 6); assert.equal(p.shippingDays, 3);
});
test('metacampos ausentes o inválidos no rompen la ficha', () => {
  const p = mapProduct({...base, garantia:{value:'abc'}, despacho:{value:'999'}});
  assert.equal(p.technicalSpecs, ''); assert.equal(p.warrantyMonths, null); assert.equal(p.shippingDays, null);
  assert.equal(specsOf({especificaciones:{value:'Color: negro'}}), 'Color: negro');
});
