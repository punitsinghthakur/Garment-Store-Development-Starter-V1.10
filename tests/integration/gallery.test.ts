import {expect,test} from 'vitest';
import {addUser,owner,start} from '../server';
import {seed} from '../stock-fixture';

const photo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('sold-out and archived products stay in the gallery; dealer and rate need an administrator and the PIN',async()=>{
  const b=await start(),{first,second,receipt,supplier}=await seed(b);
  const list=async(q='')=>(await b.desktop('GET','/gallery'+q)).body;
  expect((await list()).total).toBe(0);
  const product=(await b.desktop('GET','/products')).body.items[0];
  expect((await b.desktop('PUT','/products/'+product.id+'/photo',{photo})).status).toBe(200);
  expect(await list()).toMatchObject({total:1,items:[{id:product.id,stock:0,active:true}]});
  expect((await b.desktop('POST','/purchases',receipt)).status).toBe(201);
  expect((await list('?stock=out')).total).toBe(0);
  const sell=(variantId:string,quantity:number)=>b.desktop('POST','/sales',{requestId:crypto.randomUUID(),
    lines:[{variantId,quantity,ratePaise:80000}],payments:[{mode:'cash',amountPaise:quantity*80000}]});
  expect((await sell(first.id,10)).status).toBe(201);
  expect((await list('?stock=in')).total).toBe(1);
  expect((await sell(second.id,5)).status).toBe(201);
  expect((await list('?stock=in')).total).toBe(0);
  const {id:_i,active:_a,version,hasPhoto:_h,variants:_v,...fields}=(await b.desktop('GET','/products/'+product.id)).body;
  expect((await b.desktop('PUT','/products/'+product.id,{version,product:fields,active:false})).status).toBe(200);
  expect((await b.desktop('GET','/products')).body.total).toBe(0);
  expect(await list('?stock=out&q=trial')).toMatchObject({total:1,items:[{stock:0,active:false}]});
  expect((await list('?q=nothing')).total).toBe(0);
  const stock=(await b.desktop('GET','/products/'+product.id+'/stock')).body;
  expect(stock.find((s:{variantId:string})=>s.variantId===first.id)).toMatchObject({stock:0,sold:10,lastReceived:expect.any(String),lastSold:expect.any(String)});

  const cashier=await addUser(b,'cashier'),manager=await addUser(b,'manager');
  const url='/products/'+product.id+'/dealers';
  for(const who of [cashier,manager]) {
    expect((await who.as('POST',url,{pin:owner.pin})).status).toBe(403);
    const seen=JSON.stringify([(await who.as('GET','/gallery')).body,(await who.as('GET','/products/'+product.id+'/stock')).body]);
    expect(seen).toContain(product.id);
    expect(seen).not.toMatch(/cost|50000|60000|Trial Dealer|TRIAL-001|supplier/i);
  }
  expect((await b.desktop('POST',url,{pin:'0000'})).status).toBe(403);
  const shown=(await b.desktop('POST',url,{pin:owner.pin})).body;
  expect(shown).toHaveLength(2);
  expect(shown.find((r:{size:string})=>r.size==='L')).toMatchObject({name:supplier.name,invoiceNumber:'TRIAL-001',invoiceDate:'2025-01-01',color:'Blue',quantity:10,unitCostPaise:50000,awaitingInvoice:false,
    variantId:first.id,supplierId:supplier.id,supplierActive:true});
  expect((await b.desktop('GET','/audit')).body.map((a:{action:string})=>a.action)).toContain('dealer.reveal');
});
