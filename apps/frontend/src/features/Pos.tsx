import {Alert,Box,Button,Dialog,DialogActions,DialogContent,DialogTitle,Divider,Stack,TextField,Typography} from '@mui/material';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {useDeferredValue,useEffect,useRef,useState} from 'react';
import {formatRupees as money,barcodeSchema,type ScanResult,PAGE_SIZE,parseRupees,rupeesInput,saleSchema,
  type ConfirmSale,type SaleReceipt,type VariantListItem,type VariantPage} from '@garment/contracts';
import {useT,type TextKey} from '../i18n';
import {ApiError,platform} from '../platform';
import {ErrorBanner,Loading,PageHeader,Section} from '../ui';

type Item=Pick<VariantListItem,'id'|'product'|'sku'|'size'|'color'|'pricePaise'|'mrpPaise'|'stock'>;
type Row={key:string;item:Item;qty:string;rate:string;discount:string};
const labels={cash:'posCash',upi:'posUpi',card:'posCard'} as const;
const modes=['cash','upi','card'] as const;
const blank={cash:'',upi:'',card:''};
const decimal={htmlInput:{inputMode:'decimal' as const,maxLength:14}};
const amount=(value:string)=>value.trim()?parseRupees(value)??-1:0;
const desc=(v:Item)=>[v.sku,v.size,v.color].filter(Boolean).join(' · ');
const search=(q:string,page:number)=>platform.request('GET','/variants?'+new URLSearchParams({q,page:String(page)})) as Promise<VariantPage>;

function Receipt({receipt,reset}:{receipt:SaleReceipt;reset():void}){
  const t=useT();
  return <Section title={t('posSaved')} actions={<Button variant="contained" onClick={reset}>{t('posNew')}</Button>}>
    <Stack spacing={1.5} sx={{overflowWrap:'anywhere'}}>
      <Alert severity="success">{receipt.invoiceNumber} · {new Date(receipt.at).toLocaleString()}</Alert>
      <Typography>{receipt.storeName} · {t('posPolicy')}</Typography>
      {receipt.lines.map((l,i)=><Box key={i}>
        <Typography sx={{fontWeight:700}}>{l.name} · {l.sku} · {l.size} {l.color}</Typography>
        <Typography>{l.quantity} × {money(l.ratePaise)} {l.discountPaise+l.billDiscountPaise>0&&' − '+money(l.discountPaise+l.billDiscountPaise)} = {money(l.totalPaise)}</Typography>
      </Box>)}
      <Divider/>
      <Typography variant="h2">{t('posTotal')} · {money(receipt.totalPaise)}</Typography>
      {receipt.payments.map(p=><Typography key={p.mode}>{t(labels[p.mode])} {rupeesInput(p.amountPaise)}</Typography>)}
    </Stack>
  </Section>;
}

export function Pos({active,online,gst}:{active:boolean;online:boolean;gst?:boolean}){
  const t=useT(),client=useQueryClient();
  const input=useRef<HTMLInputElement>(null);
  const [query,setQuery]=useState(''),[page,setPage]=useState(0);
  const q=useDeferredValue(query.trim());
  const [rows,setRows]=useState<Row[]>([]),[discount,setDiscount]=useState('');
  const [paid,setPaid]=useState(blank);
  const [review,setReview]=useState<ConfirmSale|null>(null);
  const [requestId,setRequestId]=useState(()=>crypto.randomUUID());
  const [notice,setNotice]=useState<TextKey|null>(null);
  const [scanning,setScanning]=useState(0);
  const list=useQuery({queryKey:['pos',q,page],enabled:active&&online&&gst===false,queryFn:()=>search(q,page),retry:false});
  const save=useMutation({
    networkMode:'always',retry:false,
    mutationFn:(body:ConfirmSale)=>platform.request('POST','/sales',body) as Promise<SaleReceipt>,
    onSuccess:()=>{setReview(null);setRequestId(crypto.randomUUID());setRows([]);setDiscount('');setPaid(blank);setQuery('');setPage(0);setNotice(null);void client.invalidateQueries();},
    onError:()=>void client.invalidateQueries({queryKey:['pos']})
  });
  useEffect(()=>{if(active&&!gst&&!save.data&&!review)input.current?.focus();},[active,gst,save.data,review]);
  if(!active)return null;
  if(save.data)return <Receipt receipt={save.data} reset={save.reset}/>;
  if(gst===undefined)return <Loading/>;
  if(gst)return <Alert severity="info">{t('posGst')}</Alert>;

  function add(v:Item,separate=false){
    if(!v.stock){setNotice('posShort');return;}
    const key=crypto.randomUUID();
    setNotice(null);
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
  const due=total-payments.reduce((n,p)=>n+p.amountPaise,0);
  const stock=(v:Item)=>list.data?.items.find(x=>x.id===v.id)?.stock??v.stock;
  const short=(v:Item)=>lines.reduce((n,l)=>n+(l.variantId===v.id?l.quantity:0),0)>stock(v);
  const invalid=lines.some((l,i)=>!l.quantity||l.quantity>1000||l.ratePaise<=0||l.ratePaise>rows[i].item.mrpPaise||
    l.discountPaise<0||l.quantity*l.ratePaise<=l.discountPaise)||billDiscountPaise<0||total<=0;
  const draft={requestId,lines,billDiscountPaise,payments};
  const ready=online&&!scanning&&!invalid&&!rows.some(r=>short(r.item))&&due===0&&
    saleSchema.safeParse(draft).success;
  const declined=save.error instanceof ApiError&&[400,403,404,409].includes(save.error.status);
  const locked=save.isPending||(save.isError&&!declined);
  function cancel(){if(!locked){setReview(null);save.reset();}}
  return <>
    <PageHeader title={t('posTitle')}/>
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
        <Section title={t('posCart')+' · '+rows.length}>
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
                <Button color="error" size="small" onClick={()=>setRows(rows.filter(r=>r.key!==key))}>{t('purchaseRemove')}</Button>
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
            <Box sx={{display:'grid',gap:1,gridTemplateColumns:'repeat(3,minmax(0,1fr))'}}>
              {modes.map(m=><TextField key={m} label={t(labels[m])} value={paid[m]} error={!!paid[m]&&amount(paid[m])<=0} slotProps={decimal}
                onChange={e=>setPaid({...paid,[m]:e.target.value})}/>)}
            </Box>
            {!invalid&&<Typography aria-live="polite" color={due<0?'error':'text.secondary'}>{t(due<0?'posOver':'posDue')} · {money(Math.abs(due))}</Typography>}
            <Button variant="contained" disabled={!ready} onClick={()=>setReview(draft)}>{t('posReview')}</Button>
          </Stack>
        </Section>}
      </Stack>
    </Box>
    <Dialog open={!!review} onClose={cancel} fullWidth maxWidth="xs">
      <DialogTitle>{t('posReview')}</DialogTitle>
      <DialogContent><Stack spacing={1.5} sx={{overflowWrap:'anywhere'}}>
        <Typography>{t('posPolicy')}</Typography>
        {rows.map((r,i)=><Typography key={r.key}>{r.item.product} · {desc(r.item)} · {r.qty} × {money(lines[i].ratePaise)} {lines[i].discountPaise>0&&'− '+money(lines[i].discountPaise)}</Typography>)}
        <Typography>{t('posDiscount')} {rupeesInput(billDiscountPaise)}</Typography>
        <Typography variant="h2">{t('posTotal')} · {money(total)}</Typography>
        {payments.map(p=><Typography key={p.mode}>{t(labels[p.mode])} {rupeesInput(p.amountPaise)}</Typography>)}
        {save.error&&<Alert severity="error">{t(declined?'posBlocked':'posUnknown')}</Alert>}
        {!online&&<Alert severity="warning">{t('offline')}</Alert>}
      </Stack></DialogContent>
      <DialogActions>
        <Button disabled={locked} onClick={cancel}>{t('cancel')}</Button>
        <Button variant="contained" disabled={!online||save.isPending||declined} onClick={()=>{if(review)save.mutate(review);}}>{t(save.isError?'retry':'posConfirm')}</Button>
      </DialogActions>
    </Dialog>
  </>;
}
