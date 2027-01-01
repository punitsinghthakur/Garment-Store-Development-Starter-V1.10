// Upgrade without touching an installed app: the old release's unpacked program makes a shop in a temporary
// folder, then the new one opens the same data. Omit <new.exe> to use the current development build.
// Usage: node tests/e2e/upgrade.mjs <old.exe> [new.exe]
import Database from 'better-sqlite3';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, open, quit, root, setup, target } from './lib.mjs';

const [oldExe, newExe] = process.argv.slice(2).map((p) => path.resolve(p));
const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'garment-upgrade-'));
let app;
try {
  const opened = await open(target(oldExe, dataRoot));
  app = opened.app;
  const { page } = opened;
  await setup(page);
  const sample=await api(page, 'POST', '/samples', { requestId: crypto.randomUUID(), name: 'Upgrade survivor', quantity: 7 });
  const from = (await api(page, 'GET', '/status')).body.schemaVersion;
  let variantId,oldReceipt,oldJob,oldHold,oldCustomer;
  if ([17,18,19,20,21,22,23,24].includes(from)) {
    const dealer=await api(page,'POST','/suppliers',{requestId:crypto.randomUUID(),profile:{name:'Upgrade Dealer',company:'',contactPerson:'',phone:'',whatsapp:'',email:'',address:'',gstRegistered:false,gstin:'',pan:'',paymentTermsDays:30,creditLimitPaise:null}});
    assert.equal(dealer.status,201);
    const product=await api(page,'POST','/products',{requestId:crypto.randomUUID(),product:{name:'Upgrade Jacket',category:'Jackets',subcategory:'',brand:'',gender:'men',fabric:'Cotton',design:'',season:'',unit:'pcs',hsn:'6205'},variants:[{size:'M',color:'Red',sku:'UPGRADE-M',barcode:'',mrpPaise:100000,pricePaise:80000,floorPaise:null}]});
    assert.equal(product.status,201);
    variantId=product.body.variants[0].id;
    const receipt=await api(page,'POST','/purchases',{requestId:crypto.randomUUID(),supplierId:dealer.body.id,invoiceNumber:'UPGRADE-1',invoiceDate:'2025-01-01',lines:[{variantId,quantity:7,unitCostPaise:50000}]});
    assert.equal(receipt.status,201);
    if(from>=20){
      const sale=await api(page,'POST','/sales',{requestId:crypto.randomUUID(),lines:[{variantId,quantity:2,ratePaise:75000}],
        payments:[{mode:'cash',amountPaise:150000}]});
      assert.equal(sale.status,201);
      oldReceipt=sale.body;
      if(from>=23){
        const customer=await api(page,'POST','/customers',{requestId:crypto.randomUUID(),profile:{name:'Upgrade Customer',phone:'',address:'',note:'',creditLimitPaise:100000}});
        assert.equal(customer.status,201);
        oldCustomer=customer.body.id;
        assert.equal((await api(page,'POST','/sales',{requestId:crypto.randomUUID(),lines:[{variantId,quantity:1,ratePaise:75000}],payments:[],customerId:oldCustomer,creditPaise:75000})).status,201);
        assert.equal((await api(page,'POST','/customers/'+oldCustomer+'/payments',{requestId:crypto.randomUUID(),amountPaise:25000,mode:'cash',reference:''})).status,201);
        if(from>=24)assert.equal((await api(page,'POST','/customers/'+oldCustomer+'/opening',{requestId:crypto.randomUUID(),amountPaise:30000,asOf:'2025-10-01',note:'Old book'})).status,201);
      }
      if(from>=22){
        oldHold=crypto.randomUUID();
        assert.equal((await api(page,'PUT','/sales/held/'+oldHold,{requestId:oldHold,version:0,label:'Before upgrade',lines:[{variantId,quantity:1,ratePaise:75000}]})).status,200);
      }
      const job=await api(page,'POST','/print-jobs',{requestId:crypto.randomUUID(),sampleId:sample.body.id,printer:'Save as PDF file'});
      assert.equal(job.status,201);
      oldJob=job.body.id;
      let state=job.body;
      const until=Date.now()+60000;
      while(['printing','queued'].includes(state.status)&&Date.now()<until){
        await page.waitForTimeout(250);
        state=(await api(page,'GET','/print-jobs/'+oldJob)).body;
      }
      assert.equal(state.status,'accepted');
      assert(fs.existsSync(path.join(dataRoot,'receipts',oldJob+'-1.pdf')));
    }
    if (from===18 || from===19) {
      const route='/inventory/'+variantId+'/count';
      const {revision,available}= (await api(page,'GET',route)).body;
      assert.equal(available,7);
      const count=await api(page,'POST',route,{requestId:crypto.randomUUID(),expected:available,
        revision,counted:9,reason:'Upgrade shelf count'});
      assert.equal(count.status,201);
      if(from===19) {
        const transfer=await api(page,'POST','/inventory/'+variantId+'/transfer',{
          requestId:crypto.randomUUID(),revision:2,from:'available',to:'reserved',quantity:3,reason:'Hold for upgrade'
        });
        assert.equal(transfer.status,201);
      }
    }
  }
  await quit(app);
  app = null;
  if(oldJob){
    const old=new Database(path.join(dataRoot,'data','store.sqlite'),{readonly:true,fileMustExist:true});
    try {
      assert.equal(old.prepare('SELECT status FROM print_jobs WHERE id=?').pluck().get(oldJob),'accepted');
    } finally {old.close();}
    console.log('PASS original technical PDF and committed status before upgrade');
  }
  console.log(`PASS old program made a shop with database version ${from}`);
  const r = spawnSync(process.execPath, ['tests/e2e/desktop.mjs', ...(newExe?['--exe',newExe]:[]), '--data', dataRoot, '--expect', 'Upgrade survivor'], { cwd: root, stdio: 'inherit' });
  assert.equal(r.status, 0);
  const upgraded = new Database(path.join(dataRoot, 'data', 'store.sqlite'), { readonly: true, fileMustExist: true });
  const to = upgraded.prepare('SELECT max(version) FROM schema_migrations').pluck().get();
  upgraded.close();
  assert(to >= from);
  // A release without a database change has nothing to back up first.
  assert.equal(fs.readdirSync(path.join(dataRoot, 'data/backups')).some((b) => b.includes('pre-migration') && b.endsWith('.sqlite')), to > from);
  console.log(to > from ? 'PASS the new program backed the old database up before changing it' : 'PASS database version ' + to + ' is unchanged, no migration was needed');
  if (variantId) {
    const db=new Database(path.join(dataRoot,'data','store.sqlite'),{readonly:true,fileMustExist:true});
    try {
      assert.deepEqual(db.pragma('foreign_key_check'),[]);
      assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
      const batch=from>=23?4:from>=20?5:from===19?4:7;
      assert.deepEqual(db.prepare(`SELECT m.id,m.quantity,m.source_type,b.available_quantity AS batch,i.available_quantity AS balance
        FROM stock_movements m JOIN purchase_batches b ON b.id=m.batch_id JOIN inventory_balances i
        ON i.variant_id=m.variant_id AND i.store_id=m.store_id WHERE m.variant_id=?`).all(variantId),
        [{id:1,quantity:7,source_type:'purchase',batch,balance:from===19?6:from===18?9:batch}]);
      if(from>=20){
        assert.deepEqual(JSON.parse(db.prepare('SELECT receipt FROM sales WHERE id=?').pluck().get(oldReceipt.id)),oldReceipt);
        assert.deepEqual(db.prepare('SELECT sample_id,sale_id,status FROM print_jobs WHERE id=?').get(oldJob),
          {sample_id:sample.body.id,sale_id:null,status:'accepted'});
        console.log('PASS original paid receipt and technical print job survived upgrade and restore');
      }
      if(oldCustomer) {
        assert.equal(db.prepare("SELECT sum(debit_paise-credit_paise) FROM journal_lines WHERE account='customer_receivable' AND customer_id=?").pluck().get(oldCustomer),from>=24?80000:50000);
        console.log('PASS customer credit and collection survived upgrade and restore');
      }
      if(oldHold) {
        assert.deepEqual(db.prepare('SELECT label,status,pieces,customer_id FROM held_sales WHERE id=?').get(oldHold),{label:'Before upgrade',status:'open',pieces:1,customer_id:null});
        console.log('PASS held bill survived upgrade and restore');
      }
      if (from===19) {
        assert.deepEqual(db.prepare('SELECT origin_id,quantity FROM transfer_allocations').all(),[{origin_id:1,quantity:3}]);
        assert.deepEqual(db.prepare('SELECT reserved,onsite FROM stock_states WHERE variant_id=?').get(variantId),{reserved:3,onsite:9});
        console.log('PASS reservation and FIFO origin survived migration and restore');
      }
      if (from===18 || from===19) {
        assert.deepEqual(db.prepare(`SELECT m.id,m.quantity,l.available FROM stock_movements m
          JOIN count_lots l ON l.count_id=m.source_id WHERE m.source_type='count' AND m.variant_id=?`).all(variantId),
          [{id:2,quantity:2,available:2}]);
        console.log('PASS count movement and surplus lot survived migration and restore');
      }
      console.log('PASS existing receipt, movement ID, batch and quantity survived migration and restore');
    } finally { db.close(); }
  }
  console.log('UPGRADE ALL PASS');
} finally {
  await app?.close().catch(() => {});
  fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
