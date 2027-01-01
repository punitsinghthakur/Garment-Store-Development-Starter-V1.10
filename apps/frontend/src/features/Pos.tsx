import {CustomerPicker} from './Customers';
import {HeldBills,HoldDialog} from './HeldBills';
import {InvoiceHistory,InvoiceView} from './InvoiceHistory';
import {Alert,Box,Button,Dialog,DialogActions,DialogContent,DialogTitle,Divider,Stack,TextField,Typography} from '@mui/material';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {useDeferredValue,useEffect,useRef,useState} from 'react';
import {formatRupees as money,barcodeSchema,type ScanResult,PAGE_SIZE,parseRupees,rupeesInput,saleSchema,discountShares,SALE_REFUSALS,
  type ConfirmSale,type Customer,type CustomerDetails,type HeldBill,type SaleReceipt,type VariantListItem,type VariantPage} from '@garment/contracts';
import {useT,type TextKey} from '../i18n';
import {ApiError,platform} from '../platform';
import {useSession} from '../session';
import {ErrorBanner,Loading,PageHeader,Section} from '../ui';

type Item=Pick<VariantListItem,'id'|'product'|'sku'|'size'|'color'|'pricePaise'|'mrpPaise'|'stock'>;
type Row={key:string;item:Item;qty:string;rate:string;discount:string};
const labels={cash:'posCash',upi:'posUpi',card:'posCard'} as const;
const modes=['cash','upi','card'] as const;
const blank={cash:'',upi:'',card:''};
type Held={id:string;version:number;label:string};
type Saved={requestId:string;rows:Row[];discount:string;paid:typeof blank;held:Held|null;sent:ConfirmSale|null;
  customer?:Customer|null;credit?:string;dueDate?:string};
/** The open bill is kept on this device for each user, so closing the app does not lose it. Nothing is sent by itself. */
const cartKey=(user:string)=>'pos-cart-1:'+user;
function readCart(user:string):Saved{
  try{
    const saved=JSON.parse(localStorage.getItem(cartKey(user))??'null') as Saved|null;
    if(saved&&Array.isArray(saved.rows)&&saved.rows.length&&saved.requestId&&saved.paid)return saved;
  }catch{/* unreadable: start empty */}
  return {requestId:crypto.randomUUID(),rows:[],discount:'',paid:blank,held:null,sent:null};
}
function writeCart(user:string,cart:Saved){
  try{
    if(cart.rows.length)localStorage.setItem(cartKey(user),JSON.stringify(cart));
    else localStorage.removeItem(cartKey(user));
  }catch{/* storage full or blocked: the bill still works on screen */}
}
const decimal={htmlInput:{inputMode:'decimal' as const,maxLength:14}};
const amount=(value:string)=>value.trim()?parseRupees(value)??-1:0;
const refused=(e:Error|null)=>e instanceof ApiError&&[400,403,404,409].includes(e.status);
const reasons={mrp:'posAboveMrp',price:'posBelowPrice',cost:'posBelowCost',stock:'posShort',pending:'posPending'} as const;
const others:Record<string,TextKey>={'Held bill changed':'heldChanged','Credit limit exceeded':'posCreditOver','This customer is archived':'posCustomerGone'};
/** Names the reason and the item when the server declined a sale. */
function whyDeclined(e:Error|null,t:(key:TextKey)=>string){
  const message=e?.message??'';
  for(const [key,text] of Object.entries(SALE_REFUSALS))if(message.startsWith(text+': '))return message.slice(text.length+2)+' · '+t(reasons[key as keyof typeof reasons]);
  return t(others[message]??'posBlocked');
}
const desc=(v:Item)=>[v.sku,v.size,v.color].filter(Boolean).join(' · ');
const search=(q:string,page:number)=>platform.request('GET','/variants?'+new URLSearchParams({q,page:String(page)})) as Promise<VariantPage>;

export function Pos({active,online,gst,userId}:{active:boolean;online:boolean;gst?:boolean;userId:string}){
  const t=useT(),client=useQueryClient();
  const input=useRef<HTMLInputElement>(null);
  const [query,setQuery]=useState(''),[page,setPage]=useState(0);
  const q=useDeferredValue(query.trim());
  const [first]=useState(()=>readCart(userId));
  const [rows,setRows]=useState(first.rows),[discount,setDiscount]=useState(first.discount);
  const [paid,setPaid]=useState(first.paid);
  const [held,setHeld]=useState(first.held);
  // Set from the moment a confirmation leaves until its answer is known, also across a restart.
  const [sent,setSent]=useState(first.sent);
  const [review,setReview]=useState<ConfirmSale|null>(first.sent);
  const [requestId,setRequestId]=useState(first.requestId);
  const [customer,setCustomer]=useState(first.customer??null),[credit,setCredit]=useState(first.credit??''),[dueDate,setDueDate]=useState(first.dueDate??'');
  const [picking,setPicking]=useState(false);
  const fresh=useQuery({queryKey:['customer',customer?.id],enabled:active&&online&&!!customer,
    queryFn:()=>platform.request('GET','/customers/'+customer!.id) as Promise<CustomerDetails>});
  const buyer=customer&&fresh.data?.customer.id===customer.id?fresh.data.customer:customer;
  function noCustomer(){setCustomer(null);setCredit('');setDueDate('');}
  const [holding,setHolding]=useState(false),[clearing,setClearing]=useState(false),[heldDone,setHeldDone]=useState(false);
  const stale=useRef(first.rows.length>0);
  const [notice,setNotice]=useState<TextKey|null>(null);
  const [scanning,setScanning]=useState(0);
  const list=useQuery({queryKey:['pos',q,page],enabled:active&&online&&gst===false,queryFn:()=>search(q,page),retry:false});
  // Only people who manage prices may see the lowest price; for them the bill warns before it is sent.
  const {permissions}=useSession(),canLower=permissions.includes('price.manage'),seesFloor=canLower||permissions.includes('catalog.manage');
  const skus=[...new Set(rows.map(r=>r.item.sku))].sort();
  const floors=useQuery({queryKey:['pos','floors',skus],enabled:active&&online&&seesFloor&&skus.length>0,placeholderData:old=>old,
    queryFn:async()=>new Map((await Promise.all(skus.map(sku=>search(sku,0)))).flatMap(p=>p.items.map(v=>[v.id,v.floorPaise??0] as const)))});
  const save=useMutation({
    networkMode:'always',retry:false,
    mutationFn:(body:ConfirmSale)=>platform.request('POST','/sales',body) as Promise<SaleReceipt>,
    onSuccess:()=>{empty();void client.invalidateQueries();},
    onError:e=>{if(refused(e))setSent(null);void client.invalidateQueries({queryKey:['pos']});}
  });
  function empty(){
    setReview(null);setSent(null);setHeld(null);setRequestId(crypto.randomUUID());setRows([]);setDiscount('');setPaid(blank);noCustomer();
    setQuery('');setPage(0);setNotice(null);
  }
  useEffect(()=>writeCart(userId,{requestId,rows,discount,paid,held,sent,customer,credit,dueDate}),[userId,requestId,rows,discount,paid,held,sent,customer,credit,dueDate]);
  // A bill kept from an earlier session shows old prices and stock until each item is read again.
  useEffect(()=>{
    if(!active||!online||gst!==false||!stale.current)return;
    stale.current=false;
    void (async()=>{
      for(const {id,sku} of new Map(first.rows.map(r=>[r.item.id,r.item])).values()){
        const item=(await search(sku,0)).items.find(v=>v.id===id);
        if(item)setRows(old=>old.map(r=>r.item.id===id?{...r,item}:r));
      }
    })().catch(()=>{/* the server checks price and stock again on confirmation */});
  },[active,online,gst,first]);
  useEffect(()=>{if(active&&!gst&&!save.data&&!review&&!holding&&!picking)input.current?.focus();},[active,gst,save.data,review,holding,picking]);
  if(!active)return null;
  if(save.data)return <Section title={t('posSaved')} actions={<Button variant="contained" onClick={save.reset}>{t('posNew')}</Button>}>
    <InvoiceView receipt={save.data} online={online}/>
  </Section>;
  if(gst===undefined)return <Loading/>;
  if(gst)return <Stack spacing={2}><Alert severity="info">{t('posGst')}</Alert><InvoiceHistory online={online}/></Stack>;

  function add(v:Item,separate=false){
    if(!v.stock){setNotice('posShort');return;}
    const key=crypto.randomUUID();
    setNotice(null);setHeldDone(false);
    setRows(old=>{
      const match=!separate&&old.find(r=>r.item.id===v.id&&r.rate===rupeesInput(v.pricePaise)&&!r.discount&&/^\d+$/.test(r.qty));
      if(match)return old.map(r=>r===match?{...r,item:v,qty:String(Number(r.qty)+1)}:r);
      return [...old,{key,item:v,qty:'1',rate:rupeesInput(v.pricePaise),discount:''}];
    });
  }
  async function scan(){
    const code=query.trim();
    if(!code||!online)return;
    setQuery('');setPage(0);setScanning(n=>n+1);
    try{
      const barcode=barcodeSchema.safeParse(code);
      if(barcode.success){
        try{
          const found=await platform.request('GET','/barcodes/'+encodeURIComponent(barcode.data)) as ScanResult;
          if(found.active)add({...found,id:found.variantId});
          else setNotice('posMiss');
          return;
        }catch(e){if(!(e instanceof ApiError&&e.status===404))throw e;}
      }
      const {items}=await search(code,0);
      const hit=items.find(v=>v.sku.toUpperCase()===code.toUpperCase());
      if(hit)add(hit);
      else {setNotice('posMiss');setQuery(current=>current||code);}
    }catch{setNotice('posScanFailed');setQuery(current=>current||code);}
    finally{setScanning(n=>n-1);}
  }
  function edit(key:string,patch:Partial<Pick<Row,'qty'|'rate'|'discount'>>){
    setRows(old=>old.map(r=>r.key===key?{...r,...patch}:r));
  }
  const lines=rows.map(r=>({variantId:r.item.id,quantity:/^\d+$/.test(r.qty)?Number(r.qty):0,
    ratePaise:amount(r.rate),discountPaise:amount(r.discount)}));
  const subtotal=lines.reduce((n,l)=>n+l.quantity*l.ratePaise-l.discountPaise,0);
  const billDiscountPaise=amount(discount),total=subtotal-billDiscountPaise;
  const payments=modes.filter(m=>paid[m].trim()).map(mode=>({mode,amountPaise:amount(paid[mode])}));
  const creditPaise=customer?amount(credit):0;
  const rest=total-payments.reduce((n,p)=>n+p.amountPaise,0),due=rest-creditPaise;
  const overLimit=!!buyer&&creditPaise>0&&buyer.balancePaise+creditPaise>buyer.creditLimitPaise;
  const stock=(v:Item)=>list.data?.items.find(x=>x.id===v.id)?.stock??v.stock;
  const short=(v:Item)=>lines.reduce((n,l)=>n+(l.variantId===v.id?l.quantity:0),0)>stock(v);
  const invalid=lines.some((l,i)=>!l.quantity||l.quantity>1000||l.ratePaise<=0||l.ratePaise>rows[i].item.mrpPaise||
    l.discountPaise<0||l.quantity*l.ratePaise<=l.discountPaise)||billDiscountPaise<0||total<=0;
  const shares=invalid?[]:discountShares(lines.map(l=>l.quantity*l.ratePaise-l.discountPaise),billDiscountPaise);
  const low=invalid||!seesFloor?[]:lines.flatMap((l,i)=>{
    const net=l.quantity*l.ratePaise-l.discountPaise-shares[i],least=(floors.data?.get(l.variantId)??0)*l.quantity;
    return net<least?[{key:rows[i].key,sku:rows[i].item.sku,net,least}]:[];
  });
  const draft:ConfirmSale={requestId,lines,billDiscountPaise,payments,
    ...(customer&&{customerId:customer.id}),...(creditPaise>0&&{creditPaise,...(dueDate&&{dueDate})}),...(held&&{held:{id:held.id,version:held.version}}),...(low.length>0&&canLower&&{lowPrice:'floor' as const})};
  const ready=online&&!scanning&&!invalid&&!rows.some(r=>short(r.item))&&(!low.length||canLower)&&due===0&&creditPaise>=0&&!overLimit&&(!buyer||buyer.active)&&
    saleSchema.safeParse(draft).success;
  const declined=refused(save.error);
  // A declined price can be accepted here by someone who may; the server checks the right again.
  const why=declined?save.error!.message:'';
  const accept=why.startsWith(SALE_REFUSALS.cost)?'cost' as const:why.startsWith(SALE_REFUSALS.price)&&canLower&&!review?.lowPrice?'floor' as const:null;
  const locked=save.isPending||!!sent;
  function confirm(bill=review){
    if(!bill)return;
    setReview(bill);
    // Written before the request leaves: a crash now must end in a retry of this bill, never in a new one.
    writeCart(userId,{requestId,rows,discount,paid,held,sent:bill,customer,credit,dueDate});
    setSent(bill);
    save.mutate(bill);
  }
  function resume(bill:HeldBill){
    setRequestId(crypto.randomUUID());
    setHeld({id:bill.id,version:bill.version,label:bill.label});
    setRows(bill.lines.map(l=>({key:crypto.randomUUID(),item:l.item,qty:String(l.quantity),rate:rupeesInput(l.ratePaise),
      discount:l.discountPaise?rupeesInput(l.discountPaise):''})));
    setDiscount(bill.billDiscountPaise?rupeesInput(bill.billDiscountPaise):'');
    setPaid(blank);noCustomer();setCustomer(bill.customer);setNotice(null);setHeldDone(false);
  }
  function cancel(){if(!locked){setReview(null);save.reset();}}
  return <>
    <PageHeader title={t('posTitle')} actions={<><HeldBills online={online} busy={rows.length>0} onResume={resume}/><InvoiceHistory online={online}/></>}/>
    {heldDone&&<Alert severity="success" onClose={()=>setHeldDone(false)}>{t('heldDone')}</Alert>}
    <Box sx={{display:'grid',gap:2,gridTemplateColumns:{xs:'minmax(0,1fr)',md:'minmax(0,0.9fr) minmax(0,1.1fr)'},alignItems:'start',overflowWrap:'anywhere'}}>
      <Box sx={{position:{md:'sticky'},top:{md:80},minWidth:0}}><Section>
        <Stack spacing={1.5}>
          <TextField label={t('posScan')} inputRef={input} value={query} autoComplete="off"
            slotProps={{htmlInput:{maxLength:80}}} onChange={e=>{setQuery(e.target.value);setPage(0);setNotice(null);}}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void scan();}}}/>
          {notice&&<Alert severity="warning">{t(notice)}</Alert>}
          <ErrorBanner error={list.error} onRetry={()=>void list.refetch()}/>
          {list.isLoading&&<Loading/>}
          <Stack divider={<Divider/>} sx={{maxHeight:{xs:'28dvh',md:'58dvh'},overflowY:'auto'}}>
            {list.data?.items.map(v=><Button key={v.id} disabled={!online||!v.stock||q!==query.trim()} onClick={()=>{add(v);input.current?.focus();}}
              sx={{textAlign:'left',justifyContent:'space-between',gap:1,py:1.5}}>
              <Box component="span">{v.product}<Typography component="span" sx={{display:'block'}} variant="body2">{desc(v)}</Typography></Box>
              <Box component="span" sx={{textAlign:'right',flexShrink:0}}>{money(v.pricePaise)}
                <Typography component="span" sx={{display:'block'}} variant="caption">{t('availableStock')} · {v.stock}</Typography></Box>
            </Button>)}
          </Stack>
          {list.data?.total===0&&<Typography>{t('posNoResults')}</Typography>}
          {(page>0||(list.data?.total??0)>PAGE_SIZE)&&<Stack direction="row">
            <Button disabled={!page} onClick={()=>setPage(page-1)}>{t('previous')}</Button>
            <Button disabled={(page+1)*PAGE_SIZE>=(list.data?.total??0)} onClick={()=>setPage(page+1)}>{t('next')}</Button>
          </Stack>}
        </Stack>
      </Section></Box>
      <Stack spacing={2} sx={{minWidth:0}}>
        <Section title={t('posCart')+' · '+rows.length+(held?.label?' · '+held.label:'')} actions={!!rows.length&&<>
          <Button size="small" color="error" onClick={()=>setClearing(true)}>{t('posClear')}</Button>
          <Button size="small" variant="outlined" disabled={!online||invalid} onClick={()=>setHolding(true)}>{t('heldHold')}</Button>
        </>}>
          {!rows.length&&<Typography color="text.secondary">{t('posEmpty')}</Typography>}
          <Stack spacing={2} divider={<Divider/>}>
            {rows.map(({item:v,key,qty,rate,discount:d},i)=><Stack key={key} spacing={1.25}>
              <Typography sx={{fontWeight:700}}>{v.product} · {desc(v)}</Typography>
              <Typography variant="body2" color="text.secondary">{t('posSuggested')} {money(v.pricePaise)} · {t('mrp')} {rupeesInput(v.mrpPaise)} · {t('availableStock')} {stock(v)}</Typography>
              <Box sx={{display:'grid',gap:1,gridTemplateColumns:'0.8fr 1.2fr 1fr'}}>
                <TextField required label={t('quantity')} value={qty} error={short(v)} slotProps={{htmlInput:{inputMode:'numeric',maxLength:4}}} onChange={e=>edit(key,{qty:e.target.value})}/>
                <TextField required label={t('posRate')} value={rate} slotProps={decimal} onChange={e=>edit(key,{rate:e.target.value})}/>
                <TextField label={t('discount')} value={d} slotProps={decimal} onChange={e=>edit(key,{discount:e.target.value})}/>
              </Box>
              {short(v)&&<Alert severity="warning">{t('posShort')}</Alert>}
              <Stack direction="row" sx={{alignItems:'center',flexWrap:'wrap'}}>
                <Button size="small" onClick={()=>add(v,true)}>{t('posSeparate')}</Button>
                <Button color="error" size="small" onClick={()=>{if(rows.length===1)empty();else setRows(rows.filter(r=>r.key!==key));}}>{t('purchaseRemove')}</Button>
                <Typography sx={{ml:'auto',fontWeight:700}}>{!invalid&&money(lines[i].quantity*lines[i].ratePaise-lines[i].discountPaise)}</Typography>
              </Stack>
            </Stack>)}
          </Stack>
        </Section>
        {!!rows.length&&<Section title={t('posPay')}>
          <Stack spacing={2}>
            <Typography>{t('posSubtotal')} · {invalid?'—':money(subtotal)}</Typography>
            <TextField label={t('posDiscount')} value={discount} slotProps={decimal} onChange={e=>setDiscount(e.target.value)}/>
            {invalid?<Alert severity="warning">{t('posInvalid')}</Alert>:<Typography variant="h2">{t('posTotal')} · {money(total)}</Typography>}
            <Stack direction="row" useFlexGap spacing={1} sx={{flexWrap:'wrap',alignItems:'center'}}>
              <Button variant="outlined" disabled={!online} onClick={()=>setPicking(true)}>{buyer?buyer.name:t('customerChoose')}</Button>
              {buyer&&<Button color="error" size="small" onClick={noCustomer}>{t('customerRemove')}</Button>}
              {buyer&&<Typography variant="body2" color="text.secondary">{t('customerBalance')} {money(buyer.balancePaise)} · {t('creditLimitShort')} {money(buyer.creditLimitPaise)}</Typography>}
            </Stack>
            {buyer&&!buyer.active&&<Alert severity="warning">{t('posCustomerGone')}</Alert>}
            <Box sx={{display:'grid',gap:1,gridTemplateColumns:'repeat(3,minmax(0,1fr))'}}>
              {modes.map(m=><TextField key={m} label={t(labels[m])} value={paid[m]} error={!!paid[m]&&amount(paid[m])<=0} slotProps={decimal}
                onChange={e=>setPaid({...paid,[m]:e.target.value})}/>)}
            </Box>
            {buyer&&(buyer.creditLimitPaise>0||!!credit)&&<Box sx={{display:'grid',gap:1,gridTemplateColumns:{xs:'repeat(2,minmax(0,1fr))',sm:'repeat(3,minmax(0,1fr))'},alignItems:'center'}}>
              <TextField label={t('posCredit')} value={credit} error={overLimit||creditPaise<0} slotProps={decimal} onChange={e=>setCredit(e.target.value)}/>
              <TextField type="date" label={t('dueDate')} value={dueDate} slotProps={{inputLabel:{shrink:true}}} onChange={e=>setDueDate(e.target.value)}/>
              <Button disabled={invalid||rest<=0} onClick={()=>setCredit(rupeesInput(rest))}>{t('posCreditRest')}</Button>
            </Box>}
            {overLimit&&<Alert severity="warning">{t('posCreditOver')}</Alert>}
            {low.map(l=><Alert key={l.key} severity="warning" data-testid="below-floor">{l.sku} · {t('posFloor')} {money(l.least)} · {t('posAfterDiscount')} {money(l.net)}. {t(canLower?'posFloorOk':'posFloorAsk')}</Alert>)}
            {!invalid&&<Typography aria-live="polite" color={due<0?'error':'text.secondary'}>{t(due<0?'posOver':'posDue')} · {money(Math.abs(due))}</Typography>}
            <Button variant="contained" disabled={!ready} onClick={()=>setReview(draft)}>{t('posReview')}</Button>
          </Stack>
        </Section>}
      </Stack>
    </Box>
    {holding&&<HoldDialog id={held?.id??requestId} label={held?.label??''} online={online} paid={payments.length>0||creditPaise>0}
      body={{requestId,version:held?.version??0,lines,billDiscountPaise,...(customer&&{customerId:customer.id})}}
      onClose={()=>setHolding(false)} onHeld={()=>{setHolding(false);empty();setHeldDone(true);}}/>}
    {picking&&<CustomerPicker online={online} onClose={()=>setPicking(false)} onPick={c=>{setCustomer(c);setPicking(false);}}/>}
    <Dialog open={clearing} onClose={()=>setClearing(false)}>
      <DialogTitle>{t('posClear')}</DialogTitle>
      <DialogContent>{t('posClearAsk')} {held&&t('posClearHeld')}</DialogContent>
      <DialogActions>
        <Button onClick={()=>setClearing(false)}>{t('cancel')}</Button>
        <Button color="error" variant="contained" onClick={()=>{setClearing(false);empty();}}>{t('posClear')}</Button>
      </DialogActions>
    </Dialog>
    <Dialog open={!!review} onClose={cancel} fullWidth maxWidth="xs">
      <DialogTitle>{t('posReview')}</DialogTitle>
      <DialogContent><Stack spacing={1.5} sx={{overflowWrap:'anywhere'}}>
        <Typography>{t(creditPaise>0?'posCreditPolicy':'posPolicy')}</Typography>
        {buyer&&<Typography sx={{fontWeight:700}}>{buyer.name}{buyer.phone&&' · '+buyer.phone}</Typography>}
        {rows.map((r,i)=><Typography key={r.key}>{r.item.product} · {desc(r.item)} · {r.qty} × {money(lines[i].ratePaise)} {lines[i].discountPaise>0&&'− '+money(lines[i].discountPaise)}</Typography>)}
        <Typography>{t('posDiscount')} {rupeesInput(billDiscountPaise)}</Typography>
        <Typography variant="h2">{t('posTotal')} · {money(total)}</Typography>
        {payments.map(p=><Typography key={p.mode}>{t(labels[p.mode])} {rupeesInput(p.amountPaise)}</Typography>)}
        {creditPaise>0&&<Typography sx={{fontWeight:700}}>{t('credit')} {money(creditPaise)}{dueDate&&' · '+t('dueDate')+' '+new Date(dueDate).toLocaleDateString('en-IN')}</Typography>}
        {!declined&&low.map(l=><Alert key={l.key} severity="warning">{l.sku} · {t('posFloor')} {money(l.least)} · {t('posAfterDiscount')} {money(l.net)}</Alert>)}
        {(declined||(sent&&!save.isPending))&&<Alert severity={accept?'warning':'error'}>{declined?whyDeclined(save.error,t):t('posUnknown')}</Alert>}
        {!online&&<Alert severity="warning">{t('offline')}</Alert>}
      </Stack></DialogContent>
      <DialogActions>
        <Button disabled={locked} onClick={cancel}>{t('cancel')}</Button>
        {accept&&review?<Button variant="contained" color="warning" disabled={!online} onClick={()=>confirm({...review,lowPrice:accept})}>{t('posSellAnyway')}</Button>
          :<Button variant="contained" disabled={!online||save.isPending||declined} onClick={()=>confirm()}>{t(sent&&!save.isPending?'retry':review?.lowPrice?'posSellAnyway':'posConfirm')}</Button>}
      </DialogActions>
    </Dialog>
  </>;
}
