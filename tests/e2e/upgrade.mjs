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
  await api(page, 'POST', '/samples', { requestId: crypto.randomUUID(), name: 'Upgrade survivor', quantity: 7 });
  const from = (await api(page, 'GET', '/status')).body.schemaVersion;
  let variantId;
  if ([17,18,19].includes(from)) {
    const dealer=await api(page,'POST','/suppliers',{requestId:crypto.randomUUID(),profile:{name:'Upgrade Dealer',company:'',contactPerson:'',phone:'',whatsapp:'',email:'',address:'',gstRegistered:false,gstin:'',pan:'',paymentTermsDays:30,creditLimitPaise:null}});
    assert.equal(dealer.status,201);
    const product=await api(page,'POST','/products',{requestId:crypto.randomUUID(),product:{name:'Upgrade Jacket',category:'Jackets',subcategory:'',brand:'',gender:'men',fabric:'Cotton',design:'',season:'',unit:'pcs',hsn:'6205'},variants:[{size:'M',color:'Red',sku:'UPGRADE-M',barcode:'',mrpPaise:100000,pricePaise:80000,floorPaise:null}]});
    assert.equal(product.status,201);
    variantId=product.body.variants[0].id;
    const receipt=await api(page,'POST','/purchases',{requestId:crypto.randomUUID(),supplierId:dealer.body.id,invoiceNumber:'UPGRADE-1',invoiceDate:'2025-01-01',lines:[{variantId,quantity:7,unitCostPaise:50000}]});
    assert.equal(receipt.status,201);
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
  console.log(`PASS old program made a shop with database version ${from}`);
  const r = spawnSync(process.execPath, ['tests/e2e/desktop.mjs', ...(newExe?['--exe',newExe]:[]), '--data', dataRoot, '--expect', 'Upgrade survivor'], { cwd: root, stdio: 'inherit' });
  assert.equal(r.status, 0);
  assert(fs.readdirSync(path.join(dataRoot, 'data/backups')).some((b) => b.includes('pre-migration') && b.endsWith('.sqlite')));
  console.log('PASS the new program backed the old database up before changing it');
  if (variantId) {
    const db=new Database(path.join(dataRoot,'data','store.sqlite'),{readonly:true,fileMustExist:true});
    try {
      assert.deepEqual(db.pragma('foreign_key_check'),[]);
      assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
      assert.deepEqual(db.prepare(`SELECT m.id,m.quantity,m.source_type,b.available_quantity AS batch,i.available_quantity AS balance
        FROM stock_movements m JOIN purchase_batches b ON b.id=m.batch_id JOIN inventory_balances i
        ON i.variant_id=m.variant_id AND i.store_id=m.store_id WHERE m.variant_id=?`).all(variantId),
        [{id:1,quantity:7,source_type:'purchase',batch:from===19?4:7,balance:from===19?6:from===18?9:7}]);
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
