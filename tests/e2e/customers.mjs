// Customers and credit: sell on credit, collect with a lost answer, hold and restart with a customer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, arg, fits, nav, onFailure, open, quit, setup, shots, signIn, target } from './lib.mjs';

const dataRoot=fs.mkdtempSync(path.join(os.tmpdir(),'garment-customers-'));
const dir=path.join(shots,'customers');
fs.mkdirSync(dir,{recursive:true});
let app,page,cdp;
const start=async()=>{({app,page}=await open(target(arg('exe'),dataRoot)));cdp=await page.context().newCDPSession(page);};
const size=async(width,height=844)=>{
  await cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await page.waitForFunction(w=>window.innerWidth===w,width);
};
const shot=async name=>{await page.waitForTimeout(350);await page.screenshot({path:path.join(dir,name+'.png')});};
const button=name=>page.getByRole('button',{name,exact:true});
const field=label=>page.getByLabel(label);
const widths=async what=>{
  for(const language of ['हिंदी','English']){
    for(const width of [360,390,430,1093,1366,1920]){
      await size(width);
      await fits(page,what+' at '+width);
    }
    await size(390);
    await shot(what+(language==='English'?'-hi':'-en'));
    await button(language).click();
    await button(language==='English'?'हिंदी':'English').waitFor();
  }
};
try {
  await start();
  await size(1366,768);
  await setup(page);
  const dealer=await api(page,'POST','/suppliers',{requestId:'ui-supplier-001',profile:{name:'Trial Dealer',company:'',contactPerson:'',phone:'',whatsapp:'',email:'',address:'',gstRegistered:false,gstin:'',pan:'',paymentTermsDays:30,creditLimitPaise:null}});
  const product=await api(page,'POST','/products',{requestId:'ui-product-001',product:{name:'Cotton Shirt',category:'Shirts',subcategory:'',brand:'',gender:'men',fabric:'Cotton',design:'',season:'',unit:'pcs',hsn:'6205'},variants:[{size:'L',color:'Blue',sku:'UI-L',barcode:'',mrpPaise:100000,pricePaise:80000,floorPaise:null}]});
  const v=product.body.variants[0];
  assert.equal((await api(page,'POST','/purchases',{requestId:'credit-stock-001',supplierId:dealer.body.id,invoiceNumber:'CREDIT-STOCK',invoiceDate:'2026-01-01',lines:[{variantId:v.id,quantity:5,unitCostPaise:50000}]})).status,201);

  await nav(page,'Customers');
  await button('Add customer').click();
  await field(/Customer name/).fill('Asha Devi');
  await field(/^Phone/).fill('98765 43210');
  await field(/Credit limit/).fill('1000');
  await button('Save').click();
  await page.getByTestId('customer-balance').filter({hasText:'₹0'}).waitFor();
  assert(await button('Receive payment').isDisabled());

  const scan=async()=>{const s=field(/Scan barcode/);await s.fill(v.sku);await s.press('Enter');await field(/Quantity/).first().waitFor();};
  const pick=async()=>{await button('Choose customer').click();await field(/Search name or phone/).fill('98765');
    await page.getByRole('dialog').getByRole('button').filter({hasText:'Asha Devi'}).click();};
  await nav(page,'Billing');
  await scan();
  await field(/Cash ₹/).fill('300');
  assert(await button('Review bill').isDisabled());
  await pick();
  await button('Rest on credit').click();
  assert.equal(await field(/^Credit ₹/).inputValue(),'500');
  await field(/Due date/).fill('2099-01-31');
  await page.getByText(/Remaining · ₹0/).waitFor();
  await widths('billing-credit');
  await size(390);
  await button('Review bill').click();
  await page.getByRole('dialog').getByText(/Credit ₹500 · Due date/).waitFor();
  await shot('review-credit');
  await button('Confirm sale').click();
  await page.getByText('Sale recorded',{exact:true}).waitFor();
  await button('Save PDF').click();
  await page.getByText(/A4.*Saved on the shop PC/).waitFor();
  const pdf=fs.readdirSync(path.join(dataRoot,'receipts')).find(f=>f.endsWith('.pdf'));
  fs.copyFileSync(path.join(dataRoot,'receipts',pdf),path.join(dir,'credit-A4.pdf'));
  await button('New bill').click();

  // 500 is owed, the limit is 1,000: a further 800 on credit is stopped before it is sent.
  await scan();
  await pick();
  await button('Rest on credit').click();
  await page.getByText(/above the customer’s credit limit/).waitFor();
  assert(await button('Review bill').isDisabled());
  await field(/^Credit ₹/).fill('');
  await button('Hold bill').click();
  await page.getByRole('dialog').getByRole('button',{name:'Hold bill'}).click();
  await page.getByText('Bill held',{exact:true}).waitFor();
  await page.getByRole('button',{name:/^Held bills/}).click();
  await page.getByTestId('held-bill').filter({hasText:'Asha Devi'}).getByRole('button',{name:'Resume'}).click();
  await button('Asha Devi').waitFor();
  await field(/^Credit ₹/).fill('400');
  await field(/Cash ₹/).fill('400');
  await page.waitForTimeout(500);
  await quit(app);
  await start();
  await signIn(page);
  await page.getByTestId('shop-name').waitFor();
  await nav(page,'Billing');
  await button('Asha Devi').waitFor();
  assert.equal(await field(/^Credit ₹/).inputValue(),'400');
  await button('Review bill').click();
  await button('Confirm sale').click();
  await page.getByText('Sale recorded',{exact:true}).waitFor();
  await button('New bill').click();
  console.log('PASS part credit with due date, credit limit, held bill and restart keep the customer, receipt PDF');

  await size(390);
  await nav(page,'Customers');
  await button('With balance').click();
  await page.getByTestId('customer-row').filter({hasText:'₹900'}).click();
  await page.getByTestId('customer-balance').filter({hasText:'₹900'}).waitFor();
  assert.equal(await page.getByTestId('open-bill').count(),2);
  await button('Receive payment').click();
  await field(/Amount received/).fill('901');
  assert(await button('Save payment').isDisabled());
  await field(/Amount received/).fill('600');
  await shot('collect');
  await page.evaluate(()=>{
    const original=window.fetch.bind(window);
    window.fetch=async(url,options)=>{
      const response=await original(url,options);
      if(options?.method==='POST'&&String(url).endsWith('/payments')){window.fetch=original;throw new Error('Lost answer');}
      return response;
    };
  });
  await button('Save payment').click();
  await page.getByText(/not certain that this payment was saved/).waitFor();
  // The refreshed balance is now lower than the payment; the same payment must still be repeatable, and only that one.
  await page.getByRole('dialog').getByText('Balance ₹300').waitFor();
  assert(await field(/Amount received/).isDisabled());
  assert(await button('Cancel').isDisabled());
  await shot('collect-unknown');
  await button('Try again').click();
  await page.getByText(/Payment recorded · ₹600/).waitFor();
  await page.getByTestId('customer-balance').filter({hasText:'₹300'}).waitFor();
  assert.equal(await page.getByTestId('open-bill').count(),1);
  const id=(await api(page,'GET','/customers?q=asha')).body.items[0].id;
  const detail=(await api(page,'GET','/customers/'+id)).body;
  assert.deepEqual(detail.statement.map(s=>s.balancePaise),[30000,90000,50000]);
  await page.evaluate(()=>window.scrollTo(0,0));
  await widths('customer');
  assert.equal((await api(page,'GET','/inventory')).body.items[0].available,3);
  // The old book: a wrong amount is taken back, the right one is settled before the bill.
  const old=async amount=>{await button('Add old balance').click();await field(/Old balance ₹/).fill(amount);await field(/Balance as of/).fill('2025-10-01');
    await field(/Book page/).fill('Red book p.12');await shot('opening');await button('Save').click();};
  await size(390);
  await old('9000');
  await page.getByTestId('customer-balance').filter({hasText:'₹9,300'}).waitFor();
  assert.equal(await button('Add old balance').count(),0);
  await button('Remove old balance').click();
  assert(await page.getByRole('dialog').getByRole('button',{name:'Remove old balance'}).isDisabled());
  await field(/^Reason/).fill('Typed wrong');
  await page.getByRole('dialog').getByRole('button',{name:'Remove old balance'}).click();
  await page.getByTestId('customer-balance').filter({hasText:'₹300'}).waitFor();
  await old('900');
  await page.getByTestId('customer-balance').filter({hasText:'₹1,200'}).waitFor();
  await page.evaluate(()=>window.scrollTo(0,0));
  await widths('old-balance');
  await size(390);
  await button('Receive payment').click();
  await field(/Amount received/).fill('1000');
  await button('Save payment').click();
  await page.getByTestId('customer-balance').filter({hasText:'₹200'}).waitFor();
  assert.equal(await page.getByTestId('open-bill').count(),1);
  assert.equal(await button('Add old balance').count(),0);
  console.log('PASS old balance added, corrected, settled first');
  console.log('PASS collection with a lost answer is saved once, oldest bill settled, statement, six widths in both languages');
} catch(e) { await onFailure(page,dataRoot,e); }
finally { if(app) await quit(app).catch(()=>{}); fs.rmSync(dataRoot,{recursive:true,force:true,maxRetries:10,retryDelay:200}); }
