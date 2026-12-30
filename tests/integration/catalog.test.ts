import { expect, test } from 'vitest';
import {
  IMPORT_COLUMNS, eanCheckDigit, internalBarcode, parseCsv, parseRupees, rupeesInput, type Product,
} from '@garment/contracts';
import { TOKEN, addUser, start, type Backend } from '../server';
import { owner } from '../fixtures';

const product = {
  name: 'Oxford Shirt', category: 'Shirts', subcategory: 'Formal', brand: 'Raymond', gender: 'men',
  fabric: 'Cotton', design: '', season: '', unit: 'pcs', hsn: '6205',
};
const variant = (size: string, color: string, more = {}) => ({
  size, color, sku: '', barcode: '', mrpPaise: 99900, pricePaise: 80000, floorPaise: 70000, costPaise: 50000, ...more,
});
let n = 0;
async function make(b: Backend, more: object = {}, variants: object[] = [variant('L', 'Blue'), variant('XL', 'Black')]) {
  return b.desktop('POST', '/products', { requestId: `product-req-${n++}`, product: { ...product, ...more }, variants });
}

test('Blue L and Black XL are separate variants with their own SKU and barcode', async () => {
  const b = await start();
  const made = await make(b);
  expect(made.status).toBe(201);
  const p = made.body as Product;
  expect(p.variants.map((v) => `${v.color} ${v.size}`).sort()).toEqual(['Black XL', 'Blue L']);
  expect(new Set(p.variants.map((v) => v.sku)).size).toBe(2);
  for (const v of p.variants) {
    const [own] = v.barcodes;
    expect(own.kind).toBe('internal');
    expect(own.code[12]).toBe(eanCheckDigit(own.code));
    expect((await b.desktop('GET', `/barcodes/${own.code}`)).body).toMatchObject({ variantId: v.id, size: v.size, color: v.color });
  }
  expect((await b.desktop('GET', '/barcodes/9999999999999')).status).toBe(404);
});

test('same size and colour cannot exist twice, whatever the letter case', async () => {
  const b = await start();
  expect((await make(b, {}, [variant('L', 'Blue'), variant(' l ', 'BLUE')])).status).toBe(409);
  expect((await b.desktop('GET', '/products')).body.total).toBe(0);
  expect((await b.desktop('GET', '/terms')).body).toEqual([]);
  const { id } = (await make(b)).body;
  expect((await b.desktop('POST', `/products/${id}/variants`, { variants: [variant('S', 'Blue'), variant('xl', 'black')] })).status).toBe(409);
  expect((await b.desktop('GET', `/products/${id}`)).body.variants).toHaveLength(2);
  expect((await b.desktop('POST', `/products/${id}/variants`, { variants: [variant('S', 'Blue')] })).body.variants).toHaveLength(3);
  expect((await make(b, { name: 'Belt' }, [variant('', '')])).status).toBe(201);
});

test('a retried create makes one product', async () => {
  const b = await start();
  const body = { requestId: 'same-request-1', product, variants: [variant('L', 'Blue')] };
  const replies = await Promise.all([1, 2, 3].map(() => b.desktop('POST', '/products', body)));
  expect(new Set(replies.map((r) => r.body.id)).size).toBe(1);
  expect((await b.desktop('GET', '/products')).body.total).toBe(1);
});

test('default price changes, history stays, impossible prices are refused', async () => {
  const b = await start();
  const v = (await make(b)).body.variants[0];
  const set = (version: number, more: object) =>
    b.desktop('PUT', `/variants/${v.id}/price`, { version, price: { mrpPaise: 99900, pricePaise: 80000, floorPaise: null, reason: '', ...more } });
  expect((await set(v.version, { pricePaise: 99901 })).status).toBe(400);
  expect((await set(v.version, { floorPaise: 80001 })).status).toBe(400);
  expect((await set(v.version, { pricePaise: 800.5 })).status).toBe(400);
  const changed = (await set(v.version, { pricePaise: 90000, reason: 'Diwali' })).body.variants.find((x: { id: string }) => x.id === v.id);
  expect(changed).toMatchObject({ pricePaise: 90000, costPaise: 50000, barcodes: v.barcodes });
  expect((await set(v.version, { pricePaise: 70000 })).status).toBe(409);
  const history = (await b.desktop('GET', `/variants/${v.id}/price-history`)).body;
  expect(history.map((h: { pricePaise: number }) => h.pricePaise)).toEqual([90000, 80000]);
  expect(history[0]).toMatchObject({ reason: 'Diwali', actor: 'malik' });
  expect(() => b.store.db.exec('DELETE FROM price_history')).toThrow(/append-only/);
});

test('cost and lowest price never reach people without the permission', async () => {
  const b = await start();
  const p = (await make(b)).body as Product;
  const cashier = await addUser(b, 'cashier');
  const manager = await addUser(b, 'manager');
  const accountant = await addUser(b, 'accountant');
  const code = p.variants[0].barcodes[0].code;
  for (const route of [`/products/${p.id}`, '/products', `/barcodes/${code}`]) {
    const seen = await cashier.as('GET', route);
    expect(seen.status).toBe(200);
    expect(JSON.stringify(seen.body)).not.toMatch(/cost|floor|50000|70000/i);
    expect((await accountant.as('GET', route)).status).toBe(403);
  }
  const forManager = JSON.stringify((await manager.as('GET', `/products/${p.id}`)).body);
  expect(forManager).toMatch(/floorPaise/);
  expect(forManager).not.toMatch(/cost/i);
  const v = p.variants[0];
  expect(JSON.stringify((await manager.as('GET', `/variants/${v.id}/price-history`)).body)).not.toMatch(/cost/i);
  const price = { mrpPaise: 99900, pricePaise: 85000, floorPaise: null, reason: '' };
  expect((await manager.as('PUT', `/variants/${v.id}/price`, { version: v.version, price: { ...price, costPaise: 1 } })).status).toBe(403);
  expect((await manager.as('PUT', `/variants/${v.id}/price`, { version: v.version, price })).status).toBe(200);
  expect(((await b.desktop('GET', `/products/${p.id}`)).body as Product).variants.find((x) => x.id === v.id)!.costPaise).toBe(50000);
  expect((await manager.as('POST', `/products/${p.id}/variants`, { variants: [variant('S', 'Red')] })).status).toBe(403);
  const denied: [string, string, object?][] = [
    ['POST', '/products', { requestId: 'cashier-try', product, variants: [variant('L', 'Red')] }],
    ['PUT', `/products/${p.id}`, { version: 1, product, active: false }], ['PUT', `/products/${p.id}/photo`, { photo: '' }],
    ['PUT', `/variants/${v.id}`, { version: 2, sku: 'X1', active: false }], ['PUT', `/variants/${v.id}/price`, { version: 2, price }],
    ['GET', `/variants/${v.id}/price-history`], ['POST', `/variants/${v.id}/barcodes`, { code: '8901234567894' }],
    ['DELETE', `/barcodes/${code}`], ['PATCH', '/terms/x', { name: 'y' }],
    ['POST', '/imports/products/validate', { csv: 'product,mrp\na,1' }], ['POST', '/imports/products/commit', { csv: 'product,mrp\na,1', requestId: 'cashier-imp' }],
  ];
  for (const [m, r, body] of denied) expect([m, r, (await cashier.as(m, r, body)).status]).toEqual([m, r, 403]);
});

test('manufacturer barcodes: one owner each, UPC with or without zero, shop range protected', async () => {
  const b = await start();
  const [v1, v2] = ((await make(b)).body as Product).variants;
  const add = (id: string, code: string) => b.desktop('POST', `/variants/${id}/barcodes`, { code });
  expect((await add(v1.id, '012345678905')).status).toBe(201);
  expect((await b.desktop('GET', '/barcodes/012345678905')).body.variantId).toBe(v1.id);
  expect((await b.desktop('GET', '/barcodes/0012345678905')).body.variantId).toBe(v1.id);
  expect((await add(v2.id, '0012345678905')).status).toBe(409);
  expect((await add(v2.id, internalBarcode(77))).status).toBe(400);
  expect((await add(v2.id, 'नहीं')).status).toBe(400);
  expect((await b.desktop('DELETE', `/barcodes/${v1.barcodes[0].code}`)).status).toBe(400);
  expect((await b.desktop('DELETE', '/barcodes/0012345678905')).status).toBe(200);
  expect((await add(v2.id, '012345678905')).status).toBe(201);
});

test('search, filter, archive and restore; an archived item still scans but is marked', async () => {
  const b = await start();
  const p = (await make(b)).body as Product;
  await make(b, { name: 'कुर्ता 100%', category: 'Ethnic', subcategory: '', brand: '' }, [variant('M', 'लाल', { sku: 'KURTA-1' })]);
  const find = async (q: string) => (await b.desktop('GET', `/products?${q}`)).body.items.map((i: { name: string }) => i.name);
  const code = p.variants[0].barcodes[0].code;
  for (const q of ['oxford', 'raymond', p.variants[0].sku, code]) expect(await find(`q=${encodeURIComponent(q)}`)).toEqual(['Oxford Shirt']);
  expect(await find(`q=${encodeURIComponent('कुर्ता')}`)).toEqual(['कुर्ता 100%']);
  expect(await find('q=kurta-1')).toEqual(['कुर्ता 100%']);
  expect(await find('q=%25')).toEqual(['कुर्ता 100%']);
  const terms = (await b.desktop('GET', '/terms')).body as { id: string; name: string }[];
  const formal = terms.find((t) => t.name === 'Formal')!;
  expect(await find(`category=${formal.id}`)).toEqual(['Oxford Shirt']);
  expect((await b.desktop('PUT', `/products/${p.id}`, { version: p.version, product: { ...product, brand: 'raymond' }, active: false })).body.brand).toBe('Raymond');
  expect(await find('')).toEqual(['कुर्ता 100%']);
  expect(await find('status=archived')).toEqual(['Oxford Shirt']);
  expect((await b.desktop('GET', `/barcodes/${code}`)).body.active).toBe(false);
  expect((await b.desktop('PUT', `/products/${p.id}`, { version: p.version, product, active: true })).status).toBe(409);
  expect((await b.desktop('PUT', `/products/${p.id}`, { version: p.version + 1, product, active: true })).body.active).toBe(true);
  expect((await b.desktop('PATCH', `/terms/${formal.id}`, { name: 'Office' })).status).toBe(200);
  expect((await b.desktop('GET', `/products/${p.id}`)).body.subcategory).toBe('Office');
});

test('SKU can be edited but not duplicated; photo is checked', async () => {
  const b = await start();
  const p = (await make(b)).body as Product;
  const [v1, v2] = p.variants;
  expect((await b.desktop('PUT', `/variants/${v1.id}`, { version: 1, sku: v2.sku, active: true })).status).toBe(409);
  expect((await b.desktop('PUT', `/variants/${v1.id}`, { version: 1, sku: 'ox-blk', active: false })).status).toBe(200);
  const photo = (hex: string) => `data:image/jpeg;base64,${Buffer.from(hex, 'hex').toString('base64')}`;
  expect((await b.desktop('PUT', `/products/${p.id}/photo`, { photo: photo('00112233445566778899') })).status).toBe(400);
  expect((await b.desktop('PUT', `/products/${p.id}/photo`, { photo: photo('ffd8ffe000104a464946') })).status).toBe(200);
  expect((await b.desktop('GET', `/products/${p.id}/photo`)).body.photo).toBe(photo('ffd8ffe000104a464946'));
  expect((await b.desktop('GET', `/products/${p.id}`)).body.hasPhoto).toBe(true);
});

const csv = (...rows: string[]) => `\uFEFF${['product,brand,category,size,color,sku,barcode,mrp,price,cost', ...rows].join('\r\n')}`;
test('import: preview changes nothing, commit is once and all, existing rows are skipped', async () => {
  const b = await start();
  const good = csv('"Jeans, slim",Levis,Jeans,32,Blue,,8901234567894,"1,999.00",1499.50,900', '"Jeans, slim",LEVIS,Jeans,34,Blue,,,1999,,', 'Oxford Shirt,Raymond,Shirts,L,Blue,,,999,,');
  await make(b);
  const preview = (await b.desktop('POST', '/imports/products/validate', { csv: good })).body;
  expect(preview).toEqual({ rows: 3, newProducts: 1, newVariants: 2, skipped: 1, errors: [] });
  expect((await b.desktop('GET', '/products')).body.total).toBe(1);
  const commit = () => b.desktop('POST', '/imports/products/commit', { csv: good, requestId: 'import-0001' });
  const twice = await Promise.all([commit(), commit()]);
  expect(twice.map((r) => r.body)).toEqual([preview, preview]);
  const [jeans] = (await b.desktop('GET', '/products?q=jeans')).body.items;
  expect(jeans).toMatchObject({ name: 'Jeans, slim', brand: 'Levis', variantCount: 2, minPricePaise: 149950, maxPricePaise: 199900 });
  expect((await b.desktop('GET', '/barcodes/8901234567894')).body.size).toBe('32');
});

test('import: errors name the line and nothing is written', async () => {
  const b = await start();
  const bad = csv('A,,,S,,,,100,,', 'A,,,s,,,,100,,', 'B,,,,,,,12.345,,', 'C,,,,,,8.90123E+12,100,,', 'D,,,,,,,100,200,', ',,,,,,,100,,');
  const { errors } = (await b.desktop('POST', '/imports/products/validate', { csv: bad })).body;
  expect(errors.map((e: { line: number }) => e.line)).toEqual([3, 4, 5, 6, 7]);
  expect((await b.desktop('POST', '/imports/products/commit', { csv: bad, requestId: 'import-0002' })).status).toBe(400);
  expect((await b.desktop('GET', '/products')).body.total).toBe(0);
  for (const file of ['product,mrp,password\na,1,x', 'brand,mrp\na,1', 'product,mrp\n', 'product,mrp\n"a,1']) {
    expect((await b.desktop('POST', '/imports/products/validate', { csv: file })).status).toBe(400);
  }
  const manager = await addUser(b, 'manager');
  const r = await b.desktop('POST', '/imports/products/validate', { csv: 'product,mrp,cost\na,10,5' }, TOKEN, await b.login('manager', 'password-123'));
  expect(r.body.errors[0].message).toMatch(/purchase cost/);
  expect(manager.id).toBeTruthy();
});

test('money and CSV reading', () => {
  expect(['799', '1,299.5', '₹ 12,34,567.89', '0.05'].map(parseRupees)).toEqual([79900, 129950, 123456789, 5]);
  expect(['', '-5', '1.234', '1e3', '12,', 'abc', '99999999999'].map(parseRupees)).toEqual(Array(7).fill(null));
  expect([79900, 129950, 5].map(rupeesInput)).toEqual(['799', '1299.50', '0.05']);
  expect(parseCsv('a;b\n"x;""1""\ny";2\n\n3;4')).toEqual([
    { line: 1, cells: ['a', 'b'] }, { line: 2, cells: ['x;"1"\ny', '2'] }, { line: 5, cells: ['3', '4'] },
  ]);
  expect(IMPORT_COLUMNS).toContain('mrp');
});

test('after a restore the catalog reads and writes the restored database', async () => {
  const b = await start();
  await make(b);
  const name = (await b.desktop('POST', '/backups')).body.name;
  await make(b, { name: 'Made after the backup' });
  expect((await b.desktop('GET', '/products')).body.total).toBe(2);
  expect((await b.desktop('POST', `/backups/${name}/restore`, { currentPassword: owner.password })).status).toBe(201);
  const session = await b.login(owner.username, owner.password);
  expect((await b.desktop('GET', '/products', undefined, TOKEN, session)).body.total).toBe(1);
  const again = { requestId: 'after-restore', product: { ...product, name: 'New' }, variants: [variant('M', '')] };
  expect((await b.desktop('POST', '/products', again, TOKEN, session)).status).toBe(201);
});

test('a corrected name is found under its new spelling, not duplicated', async () => {
  const b = await start();
  await make(b, { category: 'Shrits', subcategory: '' });
  const [term] = (await b.desktop('GET', '/terms')).body.filter((t: { name: string }) => t.name === 'Shrits');
  expect((await b.desktop('PATCH', `/terms/${term.id}`, { name: 'Shirts' })).status).toBe(200);
  await make(b, { name: 'Second', category: 'SHIRTS', subcategory: '' });
  const names = (await b.desktop('GET', '/terms')).body.filter((t: { kind: string }) => t.kind === 'category').map((t: { name: string }) => t.name);
  expect(names).toEqual(['Shirts']);
});

test('the list shows the first SKU and a photo version that changes with the photo', async () => {
  const b = await start();
  const { id } = (await make(b)).body;
  const item = async () => (await b.desktop('GET', '/products')).body.items[0];
  expect(await item()).toMatchObject({ sku: 'G000001', photoVersion: '' });
  const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await b.desktop('PUT', `/products/${id}/photo`, { photo });
  const first = (await item()).photoVersion;
  expect(first).not.toBe('');
  await new Promise((r) => setTimeout(r, 5));
  await b.desktop('PUT', `/products/${id}/photo`, { photo });
  expect((await item()).photoVersion).not.toBe(first);
});

test('import keeps the limit of variants per product', async () => {
  const b = await start();
  const rows = Array.from({ length: 301 }, (_, i) => `Big,${100 + i},100`);
  const r = await b.desktop('POST', '/imports/products/validate', { csv: ['product,size,mrp', ...rows].join('\n') });
  expect(r.body.errors).toEqual([{ line: 302, message: 'Too many variants for one product' }]);
});

test('sizes are garment sizes, in shelf order, in the form, the list and the file', async () => {
  const b = await start();
  const make = (requestId: string, sizes: string[]) =>
    b.desktop('POST', '/products', { requestId, product: { ...product, name: requestId }, variants: sizes.map((s) => variant(s, 'Blue')) });
  expect((await make('serial-number-size', ['1'])).status).toBe(400);
  const made = (await make('mixed-order-sizes', ['2xl', 's', 'XL', 'Medium', 'L'])).body;
  expect(made.variants.map((v: { size: string }) => v.size)).toEqual(['S', 'M', 'L', 'XL', 'XXL']);
  expect((await b.desktop('GET', '/products')).body.items[0].sizes).toBe('S, M, L, XL, XXL');
  expect((await b.desktop('GET', '/inventory')).body.items.map((v: { size: string }) => v.size)).toEqual(['S', 'M', 'L', 'XL', 'XXL']);
  // "2XL" is XXL, so it exists already.
  expect((await b.desktop('POST', `/products/${made.id}/variants`, { variants: [variant('XXL', 'Blue')] })).status).toBe(409);
  const file = (await b.desktop('POST', '/imports/products/validate', { csv: 'product,size,mrp\nShirt,3,100\nShirt,xl,100' })).body;
  expect(file.errors).toEqual([{ line: 2, message: expect.stringContaining('S, M, L, XL, XXL') }]);
  const small = (await b.desktop('GET', '/terms')).body.find((t: { kind: string; name: string }) => t.kind === 'size' && t.name === 'S');
  expect((await b.desktop('PATCH', `/terms/${small.id}`, { name: '2' })).status).toBe(400);
  expect((await b.desktop('PATCH', `/terms/${small.id}`, { name: 'xs' })).status).toBe(200);
  expect((await b.desktop('GET', '/products')).body.items[0].sizes).toBe('XS, M, L, XL, XXL');
});

test('GST rate and low stock limit are kept, imported and checked', async () => {
  const b = await start();
  const made = (await make(b, { gstRate: 5, lowStock: 3 })).body;
  expect(made).toMatchObject({ gstRate: 5, lowStock: 3 });
  expect((await make(b, { name: 'Odd', gstRate: 7 })).status).toBe(400);
  expect((await make(b, { name: 'Odd', lowStock: 0 })).status).toBe(400);
  const { id: _i, active: _a, version, hasPhoto: _h, variants: _v, ...saved } = made;
  expect((await b.desktop('PUT', `/products/${made.id}`, { version, active: true, product: { ...saved, gstRate: null, lowStock: 10 } })).body).toMatchObject({ gstRate: null, lowStock: 10 });
  const file = 'product,size,mrp,gst,low_stock\nKurta,M,500,5%,2\nKurti,M,500,,';
  expect((await b.desktop('POST', '/imports/products/commit', { csv: file, requestId: 'import-gst-1' })).status).toBe(201);
  const rows = (await b.desktop('GET', '/variants?q=Kurt')).body.items;
  expect(rows).toMatchObject([{ product: 'Kurta', gstRate: 5, lowStock: 2 }, { product: 'Kurti', gstRate: null, lowStock: null }]);
  expect((await b.desktop('POST', '/imports/products/validate', { csv: 'product,mrp,gst\nA,100,abc' })).body.errors).toHaveLength(1);
});
