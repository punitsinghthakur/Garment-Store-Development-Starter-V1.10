import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, fits, arg, nav, onFailure, open, quit, setup, shots, signIn, target } from './lib.mjs';

const dataRoot=fs.mkdtempSync(path.join(os.tmpdir(),'garment-pos-'));
const dir=path.join(shots,'pos');
fs.mkdirSync(dir,{recursive:true});
let app,page;
try {
  ({app,page}=await open(target(arg('exe'),dataRoot)));
  const cdp=await page.context().newCDPSession(page);
  const size=async(width,height)=>{
    await cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await page.waitForFunction(w=>window.innerWidth===w,width);
  };
  const shot=async(name)=>{await page.waitForTimeout(350);await page.screenshot({path:path.join(dir,name+'.png')});};
  await size(1366,768);
  await setup(page);
  const dealer=await api(page,'POST','/suppliers',{requestId:'ui-supplier-001',profile:{name:'Trial Dealer',company:'Trial Trading',contactPerson:'',phone:'',whatsapp:'',email:'',address:'',gstRegistered:false,gstin:'',pan:'',paymentTermsDays:30,creditLimitPaise:null}});
  assert.equal(dealer.status,201);
  const product=await api(page,'POST','/products',{requestId:'ui-product-001',product:{name:'Cotton Shirt',category:'Shirts',subcategory:'',brand:'',gender:'men',fabric:'Cotton',design:'',season:'',unit:'pcs',hsn:'6205'},variants:[{size:'L',color:'Blue',sku:'UI-L',barcode:'',mrpPaise:100000,pricePaise:80000,floorPaise:null},{size:'XL',color:'Black',sku:'UI-XL',barcode:'',mrpPaise:100000,pricePaise:80000,floorPaise:null}]});
  assert.equal(product.status,201);

  const [a,b]=product.body.variants;
  const saleStock=await api(page,'POST','/purchases',{requestId:'pos-stock-001',supplierId:dealer.body.id,
    invoiceNumber:'POS-STOCK',invoiceDate:'2026-01-01',lines:[a,b].map(v=>({variantId:v.id,quantity:4,unitCostPaise:50000}))});
  assert.equal(saleStock.status,201);
  const button=name=>page.getByRole('button',{name,exact:true});
  const field=label=>page.getByLabel(label);
  await nav(page,'Billing');
  const scan=field(/Scan barcode/);
  const enter=async code=>{await scan.fill(code);await scan.press('Enter');};
  await enter(a.barcodes[0].code);
  await field(/Actual rate/).waitFor();
  await enter(a.barcodes[0].code);
  await page.waitForFunction(()=>document.querySelector('input[inputmode="numeric"]')?.value==='2');
  await field(/Quantity/).fill('5');
  await page.getByText('Not enough available stock').waitFor();
  await field(/Quantity/).fill('2');
  await field(/Actual rate/).fill('750');
  await button('Separate rate').click();
  await field(/Actual rate/).nth(1).fill('850');
  await scan.fill(b.sku);
  await page.getByRole('button').filter({hasText:b.sku+' ·'}).first().click();
  await field(/Actual rate/).nth(2).waitFor();
  await field(/^Discount/).first().fill('50');
  await field(/Bill discount/).fill('100');
  await field(/Cash ₹/).fill('1000');
  await field(/UPI ₹/).fill('1500');
  assert(await button('Review bill').isDisabled());
  await field(/Card ₹/).fill('500');
  await scan.fill('');
  await page.evaluate(()=>window.scrollTo(0,0));
  await shot('billing-desktop');
  const verifyWidths=async()=>{
    for(const width of [360,390,430,1093,1366,1920]){
      await size(width,844);
      await fits(page,'Billing at '+width);
    }
  };
  await verifyWidths();
  await size(1366,768);
  await button('Review bill').scrollIntoViewIfNeeded();
  await shot('cart-desktop');
  await nav(page,'Home');
  await nav(page,'Billing');
  await button('Review bill').click();
  await shot('review-desktop');
  await button('Cancel').click();
  await size(390,844);
  await button('हिंदी').click();
  await verifyWidths();
  await size(390,844);
  await field(/बारकोड स्कैन/).scrollIntoViewIfNeeded();
  await shot('cart-phone-hi');
  await button('बिल जाँचें').click();
  await shot('review-phone-hi');
  await fits(page,'Billing');
  // Lose the first response after commit. A deliberate retry must use the same request.
  await page.evaluate(()=>{
    const original=window.fetch.bind(window);
    window.fetch=async(url,options)=>{
      const response=await original(url,options);
      if(options?.method==='POST'&&String(url).endsWith('/sales')&&response.ok){
        window.fetch=original;
        throw new Error('Lost confirmation');
      }
      return response;
    };
  });
  await button('बिक्री पक्की करें').click();
  await page.getByText(/पुष्टि बाकी है/).waitFor();
  assert(await button('रद्द करें').isDisabled());
  await button('फिर से करें').click();
  await page.getByText('बिक्री दर्ज हुई',{exact:true}).waitFor();
  await button('English').click();
  await page.getByText(/Bill total.*3,000/).waitFor();
  await shot('receipt-phone');
  const sales=async()=>(await api(page,'GET','/sales')).body;
  const invoice=(await sales()).items[0];
  const detail=async()=>(await api(page,'GET','/sales/'+invoice.id)).body;
  const folder=path.join(dataRoot,'receipts');
  if(fs.existsSync(folder))fs.renameSync(folder,folder+'-empty');
  fs.writeFileSync(folder,'block PDF directory');
  await button('Save PDF').click();
  await page.getByText(/A4.*failed/).waitFor();
  fs.unlinkSync(folder);
  await button('New bill').click();
  await button('Bill history').click();
  await field(/^Find invoice number/).fill('missing');
  await page.getByText('No matching items',{exact:true}).waitFor();
  await field(/^Find invoice number/).fill(invoice.invoiceNumber);
  await page.getByRole('button').filter({hasText:invoice.invoiceNumber}).click();
  await page.getByText(/A4.*failed/).waitFor();
  for(const paper of ['A4','80mm','58mm']){
    if(paper!=='A4'){
      await page.getByRole('combobox',{name:/Paper size/}).click();
      await page.getByRole('option',{name:paper,exact:true}).click();
    }
    await button('Save PDF').click();
    await button('Confirm copy').click();
    await page.getByText(new RegExp(paper+'.*Saved on the shop PC')).waitFor();
    const {job}=await detail();
    assert.equal(job.paper,paper);
    const data=fs.readFileSync(path.join(folder,job.id+'-1.pdf'));
    assert.equal(data.subarray(0,5).toString(),'%PDF-');
    fs.writeFileSync(path.join(dir,'invoice-'+paper+'.pdf'),data);
  }
  await shot('printed-history-phone');
  await button('Close').click();
  assert.equal((await sales()).total,1);
  const inventory=(await api(page,'GET','/inventory')).body.items;
  assert.equal(inventory.find(v=>v.variantId===a.id).available,1);
  assert.equal(inventory.find(v=>v.variantId===b.id).available,3);
  await page.getByText(/Scan a barcode or select/).waitFor();

  // Hold a bill, resume it, then close the app with it open.
  const quantity=field(/Quantity/),heldButton=page.getByRole('button',{name:/^Held bills/});
  const held=async()=>(await api(page,'GET','/sales/held')).body;
  await enter(b.sku);
  await quantity.fill('2');
  await field(/Actual rate/).fill('700');
  await field(/Cash ₹/).fill('1400');
  await button('Hold bill').click();
  await field(/Name or note/).fill('Red bag');
  await page.getByText(/Payment amounts are not kept/).waitFor();
  await shot('hold-phone');
  await page.getByRole('dialog').getByRole('button',{name:'Hold bill'}).click();
  await page.getByText('Bill held',{exact:true}).waitFor();
  await enter(b.sku);
  await quantity.waitFor();
  await button('Hold bill').click();
  await page.getByRole('dialog').getByRole('button',{name:'Hold bill'}).click();
  await page.getByText('Bill held',{exact:true}).waitFor();
  assert.equal((await held()).length,2);
  await heldButton.click();
  const bills=page.getByTestId('held-bill');
  await shot('held-bills-phone');
  await bills.filter({hasText:'No name'}).getByRole('button',{name:'Discard'}).click();
  await button('Yes, discard').click();
  await bills.filter({hasText:'No name'}).waitFor({state:'detached'});
  await bills.filter({hasText:'Red bag'}).getByRole('button',{name:'Resume'}).click();
  await page.getByText(/Cart · 1 · Red bag/).waitFor();
  assert.equal(await quantity.inputValue(),'2');
  assert.equal(await field(/Actual rate/).inputValue(),'700');
  assert.equal(await field(/Cash ₹/).inputValue(),'');
  await field(/Cash ₹/).fill('1400');
  await page.getByRole('button',{name:'हिंदी'}).click();
  for(const width of [360,390,430,1093,1366,1920]){
    await size(width,844);
    await fits(page,'Resumed bill at '+width);
  }
  await size(390,844);
  await shot('resumed-phone-hi');
  await button('English').click();
  await page.waitForTimeout(500);
  const reopen=async()=>{
    await quit(app);
    ({app,page}=await open(target(arg('exe'),dataRoot)));
    await signIn(page);
    await page.getByTestId('shop-name').waitFor();
    await nav(page,'Billing');
  };
  await reopen();
  await page.getByText(/Cart · 1 · Red bag/).waitFor();
  assert.equal(await page.getByLabel(/Cash ₹/).inputValue(),'1400');
  const press=name=>page.getByRole('button',{name,exact:true});
  await press('Review bill').click();
  // Every answer to the confirmation is lost, and the app closes before a retry.
  await page.evaluate(()=>{
    const original=window.fetch.bind(window);
    window.fetch=async(url,options)=>{
      const response=await original(url,options);
      if(options?.method==='POST'&&String(url).endsWith('/sales'))throw new Error('Lost confirmation');
      return response;
    };
  });
  await press('Confirm sale').click();
  await page.getByText(/Confirmation pending/).waitFor();
  assert.equal((await sales()).total,2);
  await reopen();
  await page.getByText(/Confirmation pending/).waitFor();
  assert(await press('Cancel').isDisabled());
  assert.equal((await sales()).total,2);
  await press('Try again').click();
  await page.getByText('Sale recorded',{exact:true}).waitFor();
  assert.equal((await sales()).total,2);
  assert.deepEqual(await held(),[]);
  assert.equal((await api(page,'GET','/inventory')).body.items.find(v=>v.variantId===b.id).available,1);
  await press('New bill').click();
  await page.getByText(/Scan a barcode or select/).waitFor();
  // Owner report 2027-01-01: 799 less 1 less 100 is 698, below the lowest price of 700.
  const low=(await api(page,'POST','/products',{requestId:'ui-product-low',product:{name:'Formal Shirt',category:'Shirts',subcategory:'',brand:'',gender:'men',fabric:'Cotton',design:'',season:'',unit:'pcs',hsn:'6205'},variants:[
    {size:'XL',color:'Blue',sku:'LOW-XL',barcode:'',mrpPaise:99900,pricePaise:79900,floorPaise:70000},{size:'L',color:'Blue',sku:'COST-L',barcode:'',mrpPaise:99900,pricePaise:79900,floorPaise:null}]})).body.variants;
  assert.equal((await api(page,'POST','/purchases',{requestId:'pos-stock-low',supplierId:dealer.body.id,invoiceNumber:'POS-LOW',invoiceDate:'2026-01-01',lines:low.map(v=>({variantId:v.id,quantity:2,unitCostPaise:47500}))})).status,201);
  const at=label=>page.getByLabel(label);
  const add=async sku=>{await at(/Scan barcode/).fill(sku);await at(/Scan barcode/).press('Enter');await at(/Actual rate/).waitFor();};
  await add('LOW-XL');
  await at(/^Discount/).fill('1');
  await at(/Bill discount/).fill('100');
  await at(/UPI ₹/).fill('698');
  const warning=page.getByTestId('below-floor');
  await warning.filter({hasText:'LOW-XL · Lowest price ₹700 · after discounts ₹698. Short by ₹2'}).waitFor();
  assert(await press('Review bill').isDisabled());
  await warning.scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);
  await page.screenshot({path:path.join(dir,'below-floor.png')});
  await at(/Bill discount/).fill('98');
  await at(/UPI ₹/).fill('700');
  await warning.waitFor({state:'detached'});
  await press('Review bill').click();
  await press('Confirm sale').click();
  await page.getByText('Sale recorded',{exact:true}).waitFor();
  await press('New bill').click();
  // Below cost: the server declines, names the item and the way out, and the corrected bill is sold.
  await add('COST-L');
  await at(/Actual rate/).fill('400');
  await at(/Cash ₹/).fill('400');
  await press('Review bill').click();
  await press('Confirm sale').click();
  await page.getByText(/COST-L · After discounts the price is below the allowed limit/).waitFor();
  await page.screenshot({path:path.join(dir,'declined.png')});
  await press('Cancel').click();
  await at(/Actual rate/).fill('600');
  await at(/Cash ₹/).fill('600');
  await press('Review bill').click();
  await press('Confirm sale').click();
  await page.getByText('Sale recorded',{exact:true}).waitFor();
  console.log('PASS below lowest price warns before review, below cost is explained, corrected bills are sold');
  console.log('PASS hold, resume, discard, open bill after restart, lost confirmation across restart gives one sale');
  console.log('PASS invoice search, failed print, A4 retry, 80mm and 58mm copies, one sale and unchanged balances');
  console.log('PASS barcode, stock limit, separate rates, discounts, navigation, six widths in both languages, split payment, lost response retry, receipt and stock');
} catch(e) { await onFailure(page,dataRoot,e); }
finally { if(app) await quit(app).catch(()=>{}); fs.rmSync(dataRoot,{recursive:true,force:true,maxRetries:10,retryDelay:200}); }
