import type { ConfirmPurchase, Product, Supplier } from '@garment/contracts';
import type { Backend } from './server';

const profile = { name: 'Trial Dealer', company: '', contactPerson: '', phone: '', whatsapp: '', email: '', address: '', gstRegistered: false, gstin: '', pan: '', paymentTermsDays: 30, creditLimitPaise: null };
export async function seed(b: Backend) {
  const supplier = (await b.desktop('POST','/suppliers',{requestId:'dealer-purchase-test',profile})).body as Supplier;
  const product = (await b.desktop('POST','/products',{ requestId:'product-purchase-test',
    product:{name:'Trial Shirt',category:'Shirts',subcategory:'',brand:'',gender:'men',fabric:'Cotton',design:'',season:'',unit:'pcs',hsn:'6205'},
    variants:[{size:'L',color:'Blue',sku:'TRIAL-L',barcode:'',mrpPaise:100000,pricePaise:80000,floorPaise:null},{size:'XL',color:'Black',sku:'TRIAL-XL',barcode:'',mrpPaise:100000,pricePaise:80000,floorPaise:null}]
  })).body as Product;
  const first = product.variants.find(v=>v.sku==='TRIAL-L')!, second = product.variants.find(v=>v.sku==='TRIAL-XL')!;
  const receipt: ConfirmPurchase = { requestId:'purchase-request-001', supplierId:supplier.id, invoiceNumber:'TRIAL-001', invoiceDate:'2025-01-01', lines:[{variantId:first.id,quantity:10,unitCostPaise:50000},{variantId:second.id,quantity:5,unitCostPaise:60000}] };
  return {supplier,first,second,receipt};
}
