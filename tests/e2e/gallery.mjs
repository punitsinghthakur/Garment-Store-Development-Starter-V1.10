// Gallery: a sold-out, archived shirt is found again by its photo, with its dealer behind the PIN.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, arg, fits, nav, onFailure, open, owner, quit, setup, shots, target } from './lib.mjs';

const dataRoot=fs.mkdtempSync(path.join(os.tmpdir(),'garment-gallery-'));
const dir=path.join(shots,'gallery');
fs.mkdirSync(dir,{recursive:true});
let app,page;
try {
  ({app,page}=await open(target(arg('exe'),dataRoot)));
  const cdp=await page.context().newCDPSession(page);
  const size=async(width,height=844)=>{
    await cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await page.waitForFunction(w=>window.innerWidth===w,width);
  };
  const shot=async name=>{await page.waitForTimeout(350);await page.screenshot({path:path.join(dir,name+'.png')});};
  const button=name=>page.getByRole('button',{name,exact:true});
  const widths=async what=>{
    for(const width of [360,390,430,1093,1366,1920]){
      await size(width);
      await fits(page,what+' at '+width);
    }
  };
  await size(1366,768);
  await setup(page);
  await nav(page,'Gallery');
  await page.getByText(/Photos added to products appear here/).waitFor();
  const dealer=await api(page,'POST','/suppliers',{requestId:'ui-supplier-001',profile:{name:'Ramesh Textiles',company:'',contactPerson:'',phone:'9876500000',whatsapp:'',email:'',address:'Surat',gstRegistered:false,gstin:'',pan:'',paymentTermsDays:30,creditLimitPaise:null}});
  const colours={'Checked Shirt':'#8a3b2f','Blue Kurta':'#2f5f8a','Black Jeans':'#333333'};
  const made={};
  for(const [i,[name,colour]] of Object.entries(colours).entries()){
    const p=await api(page,'POST','/products',{requestId:'gallery-product-'+i,product:{name,category:'Shirts',subcategory:'',brand:'',gender:'men',fabric:'Cotton',design:'Checks',season:'',unit:'pcs',hsn:'6205'},variants:[{size:'L',color:'Red',sku:'GAL-'+i,barcode:'',mrpPaise:100000,pricePaise:80000,floorPaise:null}]});
    assert.equal(p.status,201);
    made[name]=p.body;
    if(name==='Black Jeans')continue; // no photo: must not appear
    const photo=await page.evaluate(c=>{
      const canvas=document.createElement('canvas');canvas.width=300;canvas.height=360;
      const g=canvas.getContext('2d');g.fillStyle=c;g.fillRect(0,0,300,360);g.fillStyle='#fff';
      for(let x=0;x<300;x+=40)g.fillRect(x,0,6,360);
      return canvas.toDataURL('image/jpeg',0.8);
    },colour);
    assert.equal((await api(page,'PUT','/products/'+p.body.id+'/photo',{photo})).status,200);
  }
  const shirt=made['Checked Shirt'],lines=[shirt,made['Blue Kurta']].map(p=>({variantId:p.variants[0].id,quantity:2,unitCostPaise:45000}));
  assert.equal((await api(page,'POST','/purchases',{requestId:'gallery-stock-001',supplierId:dealer.body.id,invoiceNumber:'RT-77',invoiceDate:'2026-01-01',lines})).status,201);
  assert.equal((await api(page,'POST','/sales',{requestId:crypto.randomUUID(),lines:[{variantId:shirt.variants[0].id,quantity:2,ratePaise:80000}],payments:[{mode:'cash',amountPaise:160000}]})).status,201);
  const {id,version,hasPhoto:_h,variants:_v,active:_a,...product}=(await api(page,'GET','/products/'+shirt.id)).body;
  assert.equal((await api(page,'PUT','/products/'+id,{version,product,active:false})).status,200);

  const cards=page.getByTestId('gallery-card');
  await cards.nth(1).getByTestId('thumb').waitFor();
  assert.equal(await cards.count(),2);
  await widths('gallery');
  await size(1366,768);
  await shot('gallery-desktop');
  await button('Out of stock').click();
  await cards.filter({hasText:'Blue Kurta'}).waitFor({state:'detached'});
  await cards.filter({hasText:'Checked Shirt'}).click();
  await page.getByTestId('gallery-photo').waitFor();
  await page.getByTestId('gallery-variant').filter({hasText:'Out of stock'}).waitFor();
  assert.equal(await page.getByText('Ramesh Textiles').count(),0);
  await button('Show dealer (PIN)').click();
  await page.getByLabel(/PIN/).first().fill('0000');
  await button('Open').click();
  await page.getByText('Wrong PIN').waitFor();
  assert.equal(await page.getByText('Ramesh Textiles').count(),0);
  await page.getByLabel(/PIN/).first().fill(owner.pin);
  await button('Open').click();
  const source=page.getByTestId('gallery-source');
  await source.filter({hasText:'Ramesh Textiles'}).waitFor();
  for(const text of ['9876500000','Surat','RT-77','2 pcs','₹450'])assert((await source.textContent()).includes(text),text);
  await shot('item-desktop');
  // Archived: restore it, then order again from the same dealer at the same rate.
  assert(await button('Order again').isDisabled());
  await page.getByText(/This product is archived/).waitFor();
  const now=(await api(page,'GET','/products/'+id)).body.version;
  assert.equal((await api(page,'PUT','/products/'+id,{version:now,product,active:true})).status,200);
  await page.getByText(/This product is archived/).waitFor({state:'detached'});
  await button('Order again').click();
  const order=page.getByRole('dialog');
  assert.equal(await page.getByLabel('Choose dealer').or(order.getByRole('combobox').first()).first().inputValue(),'Ramesh Textiles');
  assert.equal(await page.getByLabel('Ordered quantity').inputValue(),'2');
  assert.equal(await page.getByLabel(/Agreed rate/).inputValue(),'450.00');
  await page.getByLabel('Ordered quantity').fill('6');
  await size(390);
  await shot('reorder-phone');
  await button('Save draft').click();
  await page.getByText(/Draft order saved/).waitFor();
  await size(1366,768);
  const orders=(await api(page,'GET','/purchase-orders?q=&page=0')).body.items;
  assert.equal(orders.length,1);
  assert.equal(orders[0].supplierName,'Ramesh Textiles');
  assert.deepEqual(orders[0].lines.map(l=>[l.sku,l.quantity,l.unitCostPaise]),[['GAL-0',6,45000]]);
  assert.equal((await api(page,'GET','/products/'+id+'/stock')).body[0].stock,0);
  await widths('item');
  await size(390);
  await button('हिंदी').click();
  await page.getByRole('navigation').getByText('गैलरी').waitFor();
  await page.evaluate(()=>window.scrollTo(0,0));
  await shot('item-phone-hi');
  await button('गैलरी').first().click();
  await cards.first().waitFor();
  await widths('gallery-hi');
  await size(390);
  await button('सभी').click();
  await cards.nth(1).getByTestId('thumb').waitFor();
  await shot('gallery-phone-hi');
  await cards.filter({hasText:'Checked Shirt'}).click();
  await button('डीलर देखें (PIN)').waitFor();
  assert.equal(await source.count(),0,'reopening asks for the PIN again');
  await button('प्रोडक्ट खोलें').click();
  await page.getByTestId('variant').first().waitFor();
  console.log('PASS sold-out archived product found by photo, stock, sales, dealer after PIN only, relock on reopening, six widths in both languages');
} catch(e) { await onFailure(page,dataRoot,e); }
finally { if(app) await quit(app).catch(()=>{}); fs.rmSync(dataRoot,{recursive:true,force:true,maxRetries:10,retryDelay:200}); }
