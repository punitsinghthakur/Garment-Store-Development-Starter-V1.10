import {MoveStock} from './MoveStock';
import { PhysicalCountDialog } from './PhysicalCount';
import { MenuItem, Checkbox, FormControlLabel, Alert, Autocomplete, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, Tab, Tabs, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useRef, useState } from 'react';
import { type ReorderSuggestion, stockRuleSchema, invoiceLineTotal, orderSchema, type OrderPage, type OrderAction, type PurchaseOrder, confirmPurchaseSchema, formatRupees, parseRupees, STOCK_PAGE_SIZE, type StockItem, type StockPage, type PurchasePage, type PurchaseReceipt, type PurchaseSummary, type Supplier, type SupplierPage } from '@garment/contracts';
import { PhotoPicker, ViewPhoto, type PhotoDraft } from './InvoicePhoto';
import { DealerPayments, PaymentFields, blankPayment, paymentInput } from './DealerPayments';
import { useT } from '../i18n';
import { platform } from '../platform';
import { Empty, ErrorBanner, Icon, Loading, PageHeader, Section, StatusChip } from '../ui';

const query = (q: string, page = 0) => new URLSearchParams({ q, page: String(page) }).toString();
const label = (v: Pick<StockItem,'productName'|'sku'|'size'|'color'>) => [v.productName, v.sku, v.size, v.color].filter(Boolean).join(' · ');
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const extraKeys=['bonus','discount','freight','cgst','sgst','igst'] as const;
const money=(value?:string)=>value?.trim() ? parseRupees(value) : 0;
type DraftLine = Partial<Record<typeof extraKeys[number],string>> & { variant: Pick<StockItem,'variantId'|'productName'|'sku'|'size'|'color'>; limit?: number; refused?:boolean; rejected?:string; reason?:string; qty: string; cost: string };

function Pager({ page, total, setPage }: { page: number; total: number; setPage(n: number): void }) {
  const t = useT();
  return page > 0 || total > STOCK_PAGE_SIZE ? <Stack direction="row" spacing={1}>
    <Button disabled={!page} onClick={() => setPage(page - 1)}>{t('previous')}</Button>
    <Button disabled={(page + 1) * STOCK_PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>{t('next')}</Button>
  </Stack> : null;
}
const levels = {out:'levelOut',critical:'levelCritical',low:'levelLow',normal:'levelNormal',unset:'levelUnset'} as const;
const tones = {out:'error',critical:'error',low:'warning',normal:'success',unset:'neutral'} as const;

function RuleEditor({items,online,close,saved,category}:{category?:boolean;items:StockItem[];online:boolean;close():void;saved():void}) {
  const original=items[0], bulk=items.length>1;
  const item=category?{...original,minimum:original.categoryMinimum,critical:original.categoryCritical,
    target:original.categoryTarget,ruleVersion:original.categoryVersion}:original;
  const t=useT(), client=useQueryClient();
  const [values,setValues]=useState({
    minimum:bulk?'':String(item.minimum??''),critical:bulk?'0':String(item.critical??0),target:bulk?'':String(item.target??''),
  });
  const fields={minimum:'ruleMin',critical:'ruleCritical',target:'ruleTarget'} as const;
  const limits=Object.fromEntries(Object.entries(values).map(([key,value])=>[key,/^\d+$/.test(value)?Number(value):null]));
  const parsed=stockRuleSchema.safeParse({version:item.ruleVersion,limits});
  const save=useMutation({
    networkMode:'always',retry:false,
    mutationFn:async(reset:boolean)=>{
      if(!online) throw new Error(t('offline'));
      const body=stockRuleSchema.parse({version:item.ruleVersion,limits:reset?null:limits});
      if(category) return platform.request('PUT','/inventory/category/'+item.categoryId,body);
      if(bulk) return platform.request('PUT','/inventory/rules',{
        variants:items.map(v=>({id:v.variantId,version:v.ruleVersion})),limits:body.limits,
      });
      return platform.request('PUT','/inventory/'+item.variantId+'/rule',body);
    },
    onSettled:()=>client.invalidateQueries({queryKey:['inventory']}),
    onSuccess:saved,
  });
  const locked=!online||save.isPending;
  return <Dialog open fullWidth maxWidth="xs" onClose={()=>{if(!save.isPending)close();}}>
    <DialogTitle>{t(category?'categoryLimits':bulk?'bulkLimits':'ruleTitle')}{bulk&&' · '+items.length}</DialogTitle>
    <DialogContent><Stack spacing={2}>
      {bulk&&<Alert severity="warning">{t('bulkHint')}</Alert>}
      {category?<><Typography variant="h3" sx={{overflowWrap:'anywhere'}}>{item.categoryName}</Typography><Alert severity="info">{t('categoryLimitsHint')}</Alert></>:
        <Box sx={{maxHeight:125,overflow:'auto'}}>{items.map(v=><Typography key={v.variantId} sx={{overflowWrap:'anywhere'}}>{label(v)}</Typography>)}</Box>}
      <Typography variant="body2" color="textSecondary">{t('ruleHint')}</Typography>
      {(['minimum','critical','target'] as const).map(key=><TextField key={key} required disabled={save.isPending}
        label={t(fields[key])} value={values[key]} slotProps={{htmlInput:{inputMode:'numeric',maxLength:6}}}
        onChange={e=>setValues({...values,[key]:e.target.value})}/>)}
      <ErrorBanner error={save.error}/>
      {!bulk&&(category?item.target!==null:item.ruleSource==='variant')&&<Button disabled={locked} onClick={()=>save.mutate(true)}>{t(category?'categoryClear':'ruleReset')}</Button>}
    </Stack></DialogContent>
    <DialogActions>
      <Button disabled={save.isPending} onClick={close}>{t('cancel')}</Button>
      <Button variant="contained" disabled={locked||!parsed.success} onClick={()=>save.mutate(false)}>{t('save')}</Button>
    </DialogActions>
  </Dialog>;
}

function Reorder({item,online,close,saved}:{item:StockItem;online:boolean;close():void;saved():void}) {
  const t=useT();
  const [qty,setQty]=useState(0);
  const info=useQuery({
    queryKey:['reorder',item.variantId],enabled:online&&!qty,
    queryFn:()=>platform.request('GET','/inventory/'+item.variantId+'/reorder') as Promise<ReorderSuggestion>,
  });
  const data=info.data;
  if(qty) return <ReceiptEditor draft online={online} canPay={false} onClose={close} onSaved={saved}
    initialLines={[{variant:item,qty:String(qty),cost:''}]}/>;
  return <Dialog open fullWidth maxWidth="xs" onClose={close}>
    <DialogTitle>{t('reorderStock')}</DialogTitle>
    <DialogContent><Stack spacing={1.5}>
      <Typography sx={{overflowWrap:'anywhere',fontWeight:700}}>{label(item)}</Typography>
      {!online?<Alert severity="warning">{t('offline')}</Alert>:info.error?<ErrorBanner error={info.error} onRetry={()=>void info.refetch()}/>:!data?<Loading/>:<>
        <Typography>{t('ruleTarget')} {data.target} · {t('availableStock')} {data.available} · {t('incomingStock')} {data.incoming}</Typography>
        <Typography variant="h2">{t('suggestedStock')} · {data.suggested}</Typography>
        <Typography variant="body2" color="textSecondary">{t('reorderHint')}</Typography>
      </>}
    </Stack></DialogContent>
    <DialogActions>
      <Button onClick={close}>{t('cancel')}</Button>
      <Button variant="contained" disabled={!online||info.isFetching||!!info.error||!data?.suggested} onClick={()=>setQty(data!.suggested)}>{t('startReorder')}</Button>
    </DialogActions>
  </Dialog>;
}

function StockList({online,canManage,canPurchase,canPrice,orders}:{canPrice:boolean;online:boolean;canManage:boolean;canPurchase:boolean;orders():void}) {
  const t = useT();
  const [q, setQ] = useState(''), [page, setPage] = useState(0);
  const [move,setMove]=useState<StockItem>();
  const [idle,setIdle]=useState(0);
  const [attention,setAttention]=useState(false);
  const [editing,setEditing]=useState<StockItem[]>();
  const [selected,setSelected]=useState<StockItem[]>();
  const [category,setCategory]=useState<StockItem>();
  const [count,setCount]=useState<StockItem>();
  const [reorder,setReorder]=useState<StockItem>();
  const params = query(useDeferredValue(q), page)+(attention?'&attention=1':'')+(idle?'&idleDays='+idle:'');
  const stock = useQuery({ queryKey: ['inventory', params], queryFn: () => platform.request('GET', '/inventory?' + params) as Promise<StockPage>, placeholderData: keepPreviousData });
  const items = stock.data?.items ?? [];
  return <Section>
    <Stack spacing={2} sx={{ minWidth: 0 }}>
      <TextField fullWidth size="small" label={t('stockSearch')} value={q} onChange={e => { setQ(e.target.value); setPage(0); }} />
      <TextField select size="small" sx={{width:{xs:'100%',sm:260}}} label={t('idleStock')} value={idle} onChange={e=>{setIdle(Number(e.target.value));setPage(0);}}>
        <MenuItem value={0}>{t('idleAll')}</MenuItem>
        {[30,60,90,180,365].map(n=><MenuItem key={n} value={n}>{n} {t('idleDays')}</MenuItem>)}
      </TextField>
      <FormControlLabel label={t('ruleFilter')} control={<Checkbox checked={attention} onChange={e=>{setAttention(e.target.checked);setPage(0);}}/>}/>
      {canManage&&<Stack direction="row" sx={{gap:1,flexWrap:'wrap'}}>
        {selected?<>
          <Button variant="contained" disabled={!selected.length||!online} onClick={()=>setEditing(selected)}>{t('applyLimits')} · {selected.length}</Button>
          <Button onClick={()=>setSelected(undefined)}>{t('cancel')}</Button>
        </>:<Button variant="outlined" disabled={!online||!items.length} onClick={()=>setSelected([])}>{t('bulkLimits')}</Button>}
      </Stack>}
      <ErrorBanner error={stock.error} onRetry={() => { void stock.refetch(); }} />
      {stock.isPending ? <Loading /> : stock.error && !items.length ? null : !items.length ? <Empty icon="products" text={t(idle?'idleEmpty':attention?'ruleEmpty':'stockEmpty')} /> :
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'repeat(2,minmax(0,1fr))' }, gap: 1.5 }}>
          {items.map(v => <Box key={v.variantId} data-testid="stock-card" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2, minWidth: 0 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
              {selected&&canManage&&v.receivable&&<Checkbox
                slotProps={{input:{'aria-label':t('chooseStock')+' '+v.sku}}}
                checked={selected.some(i=>i.variantId===v.variantId)}
                disabled={stock.isPlaceholderData||(selected.length>=STOCK_PAGE_SIZE&&!selected.some(i=>i.variantId===v.variantId))}
                onChange={e=>setSelected(e.target.checked?[...selected,v]:selected.filter(i=>i.variantId!==v.variantId))}/>}
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{v.productName}</Typography>
                <Typography variant="body2" color="textSecondary" sx={{ overflowWrap: 'anywhere' }}>{[v.sku, v.size, v.color].filter(Boolean).join(' · ')}</Typography>
                {!v.receivable && <Typography variant="body2" color="textSecondary">{t('archived')}</Typography>}
              </Box>
              <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                <Typography variant="h2" sx={{ color: 'text.primary', fontVariantNumeric: 'tabular-nums' }}>{v.available.toLocaleString('en-IN')}</Typography>
                <Typography variant="body2" color="textSecondary">{t('availableStock')}</Typography>
              </Box>
            </Stack>
            <Stack direction="row" sx={{alignItems:'center',flexWrap:'wrap',gap:1,mt:1}}>
              {v.onsite!==v.available&&<Box sx={{width:'100%'}}>
                <Typography variant="body2">{t('onsite')} · {v.onsite}</Typography>
                <Typography variant="body2" color="textSecondary">{t('reserved')} {v.reserved} · {t('quarantine')} {v.quarantine} · {t('damaged')} {v.damaged}</Typography>
              </Box>}
              {idle>0&&v.lastMovement&&<Typography variant="body2">{t('lastMovement')} · {new Date(v.lastMovement).toLocaleDateString('en-IN')}</Typography>}
              <StatusChip tone={tones[v.level]} label={t(levels[v.level])}/>
              {v.minimum!==null&&<Typography variant="body2" color="textSecondary">
                {t(v.ruleSource==='category'?'categoryMinimum':v.target===null?'ruleProduct':'ruleMin')} {v.minimum}
                {v.target!==null&&<> · {t('ruleCritical')} {v.critical} · {t('ruleTarget')} {v.target}</>}
              </Typography>}
              {!selected&&canPurchase&&v.receivable&&v.target!==null&&v.available<v.target&&<Button size="small"
                disabled={!online||stock.isPlaceholderData} onClick={()=>setReorder(v)}>{t('reorderStock')}</Button>}
              {!selected&&canManage&&v.receivable&&<Stack direction="row" sx={{width:'100%',flexWrap:'wrap',gap:0.5}}>
                {v.onsite>0&&<Button size="small" variant="contained" disabled={!online||stock.isPlaceholderData} onClick={()=>setMove(v)}>{t('moveStock')}</Button>}
                <Button size="small" variant="outlined" disabled={!online||stock.isPlaceholderData} onClick={()=>setCount(v)}>{t('countTitle')}</Button>
                <Button size="small" disabled={!online||stock.isPlaceholderData} onClick={()=>setEditing([v])}>{t('ruleTitle')}</Button>
                {v.categoryId&&<Button size="small" disabled={!online||stock.isPlaceholderData} onClick={()=>setCategory(v)}>{t('categoryLimits')}</Button>}
              </Stack>}
            </Stack>
          </Box>)}
        </Box>}
      {move&&canManage&&<MoveStock item={move} online={online} close={()=>setMove(undefined)}/>}
      {count&&canManage&&<PhysicalCountDialog item={count} online={online} canPrice={canPrice} close={()=>setCount(undefined)}/>}
      {category&&canManage&&<RuleEditor category items={[category]} online={online} close={()=>setCategory(undefined)} saved={()=>setCategory(undefined)}/>}
      {editing&&canManage&&<RuleEditor items={editing} online={online} close={()=>setEditing(undefined)}
        saved={()=>{setEditing(undefined);setSelected(undefined);}}/>}
      {reorder&&canPurchase&&<Reorder item={reorder} online={online} close={()=>setReorder(undefined)} saved={orders}/>}
      <Pager page={page} total={stock.data?.total ?? 0} setPage={setPage} />
    </Stack>
  </Section>;
}

type DealerChoice = Pick<Supplier,'id'|'name'>;
export function ReceiptEditor({ online, onClose, draft, order, onSaved, canPay, receipt, initialLines, initialSupplier }: { initialLines?:DraftLine[]; initialSupplier?:DealerChoice; receipt?:PurchaseReceipt; canPay:boolean; onSaved?(): void; draft?: boolean; order?: PurchaseOrder; online: boolean; onClose(): void }) {
  const t = useT(), theme = useTheme(), narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const client = useQueryClient();
  const [defer,setDefer]=useState(false);
  const [attachment,setAttachment]=useState<PhotoDraft>({state:'empty'});
  const [payment,setPayment]=useState(blankPayment);
  const [supplier, setSupplier] = useState<DealerChoice | null>(initialSupplier ?? null);
  const [supplierQ, setSupplierQ] = useState(''), [variantQ, setVariantQ] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState(''), [invoiceDate, setInvoiceDate] = useState(today);
  const [lines, setLines] = useState<DraftLine[]>(() => initialLines ? initialLines : receipt ? receipt.lines.filter(l=>l.quantity>0).map(l=>({
    variant:l,qty:String(l.quantity),cost:(l.unitCostPaise/100).toFixed(2),bonus:String(l.bonus??0),
  })) : order?.lines.filter(l => l.quantity > l.received).map(l => ({
    variant:l, limit:l.quantity-l.received, qty:'', cost:(l.unitCostPaise/100).toFixed(2),
  })) ?? []);
  const requestId = useRef(crypto.randomUUID());
  const sq = query(useDeferredValue(supplierQ)), vq = query(useDeferredValue(variantQ));
  const suppliers = useQuery({ enabled: !order && !receipt, queryKey: ['suppliers', sq], queryFn: () => platform.request('GET', '/suppliers?' + sq) as Promise<SupplierPage> });
  const variants = useQuery({ enabled: !order && !receipt, queryKey: ['inventory', vq], queryFn: () => platform.request('GET', '/inventory?' + vq) as Promise<StockPage> });
  const fullyRefused = !draft && lines.length>0 && lines.every(l=>l.refused);
  const hasPayment=canPay && !!(payment.amount || payment.reference || payment.mode!=='cash');
  const invoiceLater=defer && !fullyRefused;
  const deferBlocked=hasPayment || attachment.state!=='empty' ||
    lines.some(l=>[l.discount,l.freight,l.cgst,l.sgst,l.igst].some(v=>v?.trim() && money(v)!==0));
  const fields = { requestId: requestId.current, supplierId: receipt?.supplierId ?? order?.supplierId ?? supplier?.id ?? '',
    lines: lines.map(l => l.refused ? {
      variantId:l.variant.variantId,quantity:0,unitCostPaise:0,
      rejection:{quantity:Number(l.rejected),reason:l.reason??''},
    } : ({ variantId: l.variant.variantId, quantity: l.qty.trim() ? Number(l.qty) : NaN, unitCostPaise: parseRupees(l.cost),
      rejection:l.rejected || l.reason ? {quantity:Number(l.rejected),reason:l.reason??''}:undefined,
      bonus:Number(l.bonus || 0), discount:money(l.discount), freight:money(l.freight), cgst:money(l.cgst), sgst:money(l.sgst), igst:money(l.igst) })) };
  const parsed = draft ? orderSchema.safeParse({...fields,dueDate:invoiceDate})
    : confirmPurchaseSchema.safeParse({...fields,invoiceLater:invoiceLater || undefined,invoicePhoto:attachment.state==='ready'?attachment.photo:undefined,invoiceNumber,invoiceDate,orderId:order?.id, payment:hasPayment ? paymentInput(payment) : undefined});
  const valid = parsed.success && attachment.state!=='loading' && attachment.state!=='invalid'
    && lines.every(l => l.limit === undefined || (l.refused ? 0 : Number(l.qty))+Number(l.rejected || 0) <= l.limit);
  const total = parsed.success ? parsed.data.lines.reduce((sum,l)=>sum+invoiceLineTotal(l),0) : null;
  const confirm = useMutation({
    networkMode: 'always',
    mutationFn: () => {
      if (!online || !valid || !parsed.success) throw new Error(t('purchaseInvalid'));
      return platform.request('POST',draft ? '/purchase-orders' : receipt ? '/purchases/'+receipt.id+'/invoice' : '/purchases',parsed.data);
    },
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({queryKey:['ledger']}),client.invalidateQueries({queryKey:['purchase-orders']}),client.invalidateQueries({queryKey:['inventory']}), client.invalidateQueries({queryKey:['purchases']})]);
      if (draft) onSaved?.();
      onClose();
    },
  });
  // A stray click or Escape must not throw away a typed bill; Cancel still does.
  const started = attachment.state!=='empty' || !!payment.amount || !!supplier || !!invoiceNumber || lines.length > 0;
  const editLine = (idx: number, patch: Partial<DraftLine>) => setLines(ls => ls.map((l,i) => i===idx ? {...l,...patch} : l));
  return <Dialog open fullScreen={narrow} fullWidth maxWidth="md" onClose={() => !confirm.isPending && !started && onClose()}>
    <DialogTitle>{draft ? t('poNew') : receipt ? t('linkInvoice') : t('newPurchase')}{order && ' · PO '+order.number}</DialogTitle>
    <DialogContent>
      <Box component="form" id="receipt-form" onSubmit={e => { e.preventDefault(); if (online && valid && !confirm.isPending) confirm.mutate(); }}>
        <Stack spacing={2} sx={{ pt: 1, minWidth: 0 }}>
          {!draft && !receipt && !fullyRefused && <>
            <FormControlLabel label={t('invoiceLater')} control={<Checkbox checked={invoiceLater} disabled={!invoiceLater && deferBlocked}
              onChange={e=>setDefer(e.target.checked)}/>}/>
            {!invoiceLater && deferBlocked && <Typography variant="body2" color="textSecondary">{t('deferBlocked')}</Typography>}
          </>}
          {receipt && <Typography sx={{fontWeight:700,overflowWrap:'anywhere'}}>{receipt.supplierName} · {receipt.deliveryRef} · {formatRupees(receipt.totalPaise)}</Typography>}
          <Alert severity="info">{t(draft ? 'poScope' : receipt ? 'linkHelp' : invoiceLater ? 'pendingHelp' : fullyRefused ? 'refuseNotice' : 'purchaseScope')}</Alert>
          {order && <><Typography sx={{overflowWrap:'anywhere'}}>{order.supplierName}</Typography><Alert severity="info">{t('poLimit')}</Alert></>}
          <ErrorBanner error={confirm.error} />
          <ErrorBanner error={suppliers.error} onRetry={() => { void suppliers.refetch(); }} />
          {!order && !receipt && <Autocomplete options={(suppliers.data?.items ?? []) as DealerChoice[]} loading={suppliers.isFetching} value={supplier}
            filterOptions={opts => opts} getOptionLabel={s => s.name} isOptionEqualToValue={(a,b) => a.id===b.id}
            onInputChange={(_, v, reason) => { if(reason==='input' || reason==='clear') setSupplierQ(v); }} onChange={(_,s) => setSupplier(s)}
            renderInput={params => <TextField {...params} label={t('purchaseDealer')} size="small" />} />}
          <Stack direction={{xs:'column',sm:'row'}} spacing={1.5}>
            {!draft && <TextField fullWidth size="small" required label={t(fullyRefused || invoiceLater?'refuseReference':'purchaseInvoice')} value={invoiceNumber} onChange={e=>setInvoiceNumber(e.target.value)} />}
            <TextField fullWidth size="small" required type="date" label={t(draft ? 'poDue' : fullyRefused || invoiceLater?'refuseDate':'purchaseDate')} value={invoiceDate} onChange={e=>setInvoiceDate(e.target.value)} slotProps={{inputLabel:{shrink:true}}} />
          </Stack>
          {!draft && !invoiceLater && <PhotoPicker value={attachment} change={setAttachment} disabled={confirm.isPending}/>}
          <Divider />
          <Typography variant="h3">{t(draft ? 'poQty' : 'purchaseLines')}</Typography>
          <ErrorBanner error={variants.error} onRetry={() => { void variants.refetch(); }} />
          {!order && !receipt && <Autocomplete options={(variants.data?.items ?? []).filter(v=>v.receivable)} loading={variants.isFetching}
            value={null} inputValue={variantQ} filterOptions={opts=>opts} getOptionLabel={label}
            getOptionDisabled={v => lines.some(l=>l.variant.variantId===v.variantId)}
            onInputChange={(_,v,reason)=>{ if(reason==='input'||reason==='clear') setVariantQ(v); }}
            onChange={(_,v)=>{ if(v && !lines.some(l=>l.variant.variantId===v.variantId) && lines.length<100) {setLines(ls=>[...ls,{variant:v,qty:'1',cost:''}]);setVariantQ('');} }}
            renderInput={params=><TextField {...params} label={t('purchaseFindItem')} size="small" />} />}
          {lines.map((l,i)=><Box key={l.variant.variantId} data-testid="purchase-line" sx={{ border:'1px solid', borderColor:'divider', borderRadius:2, p:1.5, minWidth:0 }}>
            <Stack spacing={1.5}>
              <Stack direction="row" spacing={1} sx={{ alignItems:'start' }}>
                <Typography sx={{ flex:1, minWidth:0, fontWeight:650, overflowWrap:'anywhere' }}>{label(l.variant)}{order && ' · '+t('poRemaining')+' '+l.limit}</Typography>
                {!receipt && <Button size="small" color="error" onClick={()=>setLines(ls=>ls.filter((_,n)=>n!==i))}>{t('purchaseRemove')}</Button>}
              </Stack>
              {!draft && !receipt && <FormControlLabel label={t('refuseLine')} control={<Checkbox checked={!!l.refused}
                onChange={e=>editLine(i,{refused:e.target.checked})}/>}/>}
              {!l.refused && <Stack direction={{xs:'column',sm:'row'}} spacing={1.5}>
                <TextField fullWidth type="number" size="small" disabled={!!receipt} label={t(draft ? 'poQty' : 'purchaseAcceptedQty')} value={l.qty} onChange={e=>editLine(i,{qty:e.target.value})} />
                <TextField fullWidth size="small" label={t(draft ? 'poRate' : invoiceLater?'estimatedRate':'purchaseUnitCost')} value={l.cost} onChange={e=>editLine(i,{cost:e.target.value})} />
              </Stack>}
              {!draft && <Box component={l.refused?'div':'details'}>
                {!l.refused && <><Box component="summary" sx={{cursor:'pointer',color:'primary.main',py:0.5}}>{t(receipt?'linkExtras':invoiceLater?'receiveExtras':'billMore')}</Box>
                <Box sx={{display:'grid',gridTemplateColumns:{xs:'repeat(2,minmax(0,1fr))',sm:'repeat(3,minmax(0,1fr))'},gap:1.5,pt:1}}>
                  {extraKeys.filter(k=>invoiceLater?k==='bonus':!receipt || k!=='bonus').map(k=><TextField key={k} size="small" label={t(k)} value={l[k]??''}
                    onChange={e=>editLine(i,{[k]:e.target.value})}/>)}
                </Box></>}
                {!receipt && <Stack spacing={1.5} sx={{mt:1.5}}>
                  <Typography variant="body2" color="textSecondary">{t(l.refused?'refuseHelp':'rejectionHint')}</Typography>
                  <Stack direction={{xs:'column',sm:'row'}} spacing={1.5}>
                    <TextField type="number" size="small" required={l.refused} label={t('rejectedPieces')} value={l.rejected??''}
                      onChange={e=>editLine(i,{rejected:e.target.value})}/>
                    <TextField fullWidth size="small" required={l.refused || !!l.rejected} label={t('rejectionReason')} value={l.reason??''}
                      slotProps={{htmlInput:{maxLength:240}}} onChange={e=>editLine(i,{reason:e.target.value})}/>
                  </Stack>
                </Stack>}
              </Box>}
            </Stack>
          </Box>)}
          {fullyRefused && hasPayment && <Alert severity="warning" action={<Button onClick={()=>setPayment(blankPayment)}>{t('purchaseRemove')}</Button>}>{t('refusePayment')}</Alert>}
          {!draft && !invoiceLater && canPay && (!fullyRefused || hasPayment) && <PaymentFields value={payment} change={setPayment}/>}
          {!valid && <Typography variant="body2" color="textSecondary">{t(draft ? 'poInvalid' : lines.some(l=>l.refused || l.rejected) ? 'refuseHelp' : 'billError')}</Typography>}
        </Stack>
      </Box>
    </DialogContent>
    <DialogActions sx={{ px:2, py:1.5, borderTop:1, borderColor:'divider' }}>
      <Stack direction={{xs:'column',sm:'row'}} spacing={1.5} sx={{ width:'100%', alignItems:{xs:'stretch',sm:'center'} }}>
        <Stack direction="row" spacing={1} sx={{ flex:1, justifyContent:'space-between', alignItems:'center', minWidth:0 }}>
          <Typography color="textSecondary">{t(draft ? 'poTotal' : invoiceLater?'estimatedTotal':'purchaseTotal')}</Typography>
          <Typography variant="h2" data-testid="purchase-total" sx={{fontVariantNumeric:'tabular-nums',overflowWrap:'anywhere'}}>{total===null ? "—" : formatRupees(total)}</Typography>
        </Stack>
        <Stack direction="row" spacing={1} sx={{justifyContent:'flex-end'}}>
          <Button onClick={onClose} disabled={confirm.isPending}>{t('cancel')}</Button>
          <Button type="submit" form="receipt-form" variant="contained" disabled={!online || !valid || confirm.isPending}>{t(draft ? 'poSave' : fullyRefused?'refuseSubmit':receipt?'postInvoice':invoiceLater?'receiveOnly':'confirmPurchase')}</Button>
        </Stack>
      </Stack>
    </DialogActions>
  </Dialog>;
}
function ReceiptDetail({ id, onClose, online, canPay }: { online:boolean; canPay:boolean; id: string; onClose(): void }) {
  const t=useT(), theme=useTheme(), narrow=useMediaQuery(theme.breakpoints.down('sm'));
  const q=useQuery({queryKey:['purchases',id],queryFn:()=>platform.request('GET','/purchases/'+id) as Promise<PurchaseReceipt>});
  const r=q.data;
  const [billing,setBilling]=useState(false);
  if (billing && r?.awaitingInvoice) return <ReceiptEditor receipt={r} online={online} canPay={canPay} onClose={()=>setBilling(false)}/>;
  return <Dialog open fullScreen={narrow} maxWidth="sm" fullWidth onClose={onClose}>
    <DialogTitle>{t('purchaseDetail')}</DialogTitle>
    <DialogContent><Stack spacing={2} sx={{ minWidth:0 }}>
      <ErrorBanner error={q.error} onRetry={()=>{void q.refetch();}} />
      {q.isPending?<Loading />:r&&<>
        <Typography sx={{ fontWeight:700, overflowWrap:'anywhere' }}>{r.supplierName} · {r.invoiceNumber}</Typography>
        <Typography color="textSecondary">{r.invoiceDate}{r.orderNumber && ' · PO '+r.orderNumber}</Typography>
        {r.deliveryRef && !r.awaitingInvoice && <Typography sx={{overflowWrap:'anywhere'}}>{t('refuseReference')} · {r.deliveryRef} · {r.deliveryDate} · {t('estimatedTotal')} {formatRupees(r.estimatePaise!)}</Typography>}
        {!!r.awaitingInvoice && <Button variant="contained" disabled={!online} onClick={()=>setBilling(true)}>{t('linkInvoice')}</Button>}
        {r.hasInvoicePhoto && <ViewPhoto id={r.id} online={online}/>}
        {r.lines.map(l=><Box key={l.id} sx={{ p:1.5, border:'1px solid',borderColor:'divider',borderRadius:2 }}>
          <Typography sx={{ fontWeight:650,overflowWrap:'anywhere' }}>{[l.productName,l.sku,l.size,l.color].filter(Boolean).join(' · ')}</Typography>
          {l.quantity>0 && <Typography variant="body2">{l.quantity} × {formatRupees(l.unitCostPaise)}{l.hsn && ' · HSN '+l.hsn}</Typography>}
          {l.rejection && <Typography variant="body2" sx={{overflowWrap:'anywhere'}}>{t('rejectedPieces')} {l.rejection.quantity} · {l.rejection.reason}</Typography>}
          {extraKeys.map(k=>l[k] ? <Typography variant="body2" key={k}>{t(k).replace(/\s*₹$/, '')} {k==='bonus'?l[k]:formatRupees(l[k])}</Typography> : null)}
          <Typography sx={{fontWeight:700}}>{formatRupees(l.totalPaise)}</Typography>
        </Box>)}
        <Typography variant="h2">{t(r.awaitingInvoice?'estimatedTotal':'purchaseTotal')}: {formatRupees(r.totalPaise)}</Typography>
        <Alert severity="info">{t(r.awaitingInvoice?'pendingSaved':r.quantity?'purchasePayableInfo':'refusedSaved')}</Alert>
        {canPay && !r.awaitingInvoice && r.quantity>0 && <DealerPayments receipt={r} online={online}/>}
      </>}
    </Stack></DialogContent><DialogActions><Button onClick={onClose}>{t('close')}</Button></DialogActions>
  </Dialog>;
}
function PurchaseList({online,canPay}:{online:boolean;canPay:boolean}) {
  const t=useT();
  const [q,setQ]=useState(''),[page,setPage]=useState(0),[editing,setEditing]=useState(false),[detail,setDetail]=useState<string|null>(null);
  const params=query(useDeferredValue(q),page);
  const list=useQuery({queryKey:['purchases',params],queryFn:()=>platform.request('GET','/purchases?'+params) as Promise<PurchasePage>,placeholderData:keepPreviousData});
  return <Stack spacing={2} sx={{minWidth:0}}>
    <PageHeader title={t('purchaseHistory')} actions={<Button variant="contained" startIcon={<Icon name="add"/>} disabled={!online} onClick={()=>setEditing(true)}>{t('newPurchase')}</Button>}/>
    <Section>
      <Stack spacing={2}>
        <TextField fullWidth size="small" label={t('purchaseSearch')} value={q} onChange={e=>{setQ(e.target.value);setPage(0);}} />
        <ErrorBanner error={list.error} onRetry={()=>{void list.refetch();}} />
        {list.isPending?<Loading/>:list.error&&!list.data?null:!(list.data?.items.length)?<Empty icon="list" text={t('purchaseEmpty')}/>:<Box sx={{display:'grid',gridTemplateColumns:{xs:'minmax(0,1fr)',lg:'repeat(2,minmax(0,1fr))'},gap:1.5}}>
          {list.data.items.map((r:PurchaseSummary)=><Box key={r.id} data-testid="purchase-card" sx={{p:2,border:'1px solid',borderColor:'divider',borderRadius:2,minWidth:0}}>
            <Stack spacing={1}>
              <Stack direction="row" spacing={1} sx={{alignItems:'start'}}>
                <Box sx={{flex:1,minWidth:0}}>
                  <Typography sx={{fontWeight:700,overflowWrap:'anywhere'}}>{r.supplierName}</Typography>
                  <Typography variant="body2" sx={{overflowWrap:'anywhere'}}>{r.invoiceNumber} · {r.invoiceDate}</Typography>
                </Box><StatusChip tone={r.awaitingInvoice?'warning':r.quantity===0?'error':r.rejectedQuantity?'warning':'success'} label={t(r.awaitingInvoice?'pendingInvoice':r.quantity===0?'refused':r.rejectedQuantity?'mixedReceipt':'purchaseReceived')}/>
              </Stack>
              <Typography>{t('purchaseAcceptedQty')}: {r.quantity.toLocaleString('en-IN')}</Typography>
              <Typography sx={{fontWeight:650}}>{t(r.awaitingInvoice?'estimatedTotal':'purchaseTotal')}: {formatRupees(r.totalPaise)}</Typography>
              {r.rejectedQuantity>0 && <Typography>{t('rejectedPieces')}: {r.rejectedQuantity.toLocaleString('en-IN')}</Typography>}
              {canPay && !r.awaitingInvoice && r.quantity>0 && <Typography>{t('billDue')} {formatRupees(r.totalPaise-r.paidPaise)}</Typography>}
              <Button variant="outlined" size="small" sx={{alignSelf:'flex-start'}} onClick={()=>setDetail(r.id)}>{t('purchaseDetail')}</Button>
            </Stack>
          </Box>)}
        </Box>}
        <Pager page={page} total={list.data?.total??0} setPage={setPage}/>
      </Stack>
    </Section>
    {editing&&<ReceiptEditor canPay={canPay} online={online} onClose={()=>setEditing(false)}/>}
    {detail&&<ReceiptDetail online={online} canPay={canPay} id={detail} onClose={()=>setDetail(null)}/>}
  </Stack>;
}
const orderLabels = {
  draft:'poDraft', sent:'poSent', confirmed:'poConfirmed', cancelled:'poCancelled', partial:'poPartial', full:'poFull',
} as const;

function Orders({online,canPay}:{online:boolean;canPay:boolean}) {
  const t=useT(), client=useQueryClient();
  const [q,setQ]=useState(''), [page,setPage]=useState(0);
  const [editor,setEditor]=useState<PurchaseOrder|'draft'|null>(null);
  const [cancel,setCancel]=useState<string|null>(null);
  const params=query(useDeferredValue(q),page);
  const list=useQuery({queryKey:['purchase-orders',params],
    queryFn:()=>platform.request('GET','/purchase-orders?'+params) as Promise<OrderPage>});
  const update=useMutation({
    networkMode:'always',
    mutationFn:({id,state}:{id:string;state:OrderAction})=>{
      if (!online) throw new Error('Local server is not reachable');
      return platform.request('PUT','/purchase-orders/'+id,{state});
    },
    onSettled:()=>client.invalidateQueries({queryKey:['purchase-orders']}),
  });
  const disabled=!online || update.isPending;
  return <Stack spacing={2} sx={{minWidth:0}}>
    <style>{`#printed-order {display:none}
      @media print {
        body:has(> #printed-order) > :not(#printed-order) {display:none !important}
        #printed-order {display:block; border:none}
        #printed-order * {color:black !important; background:white !important; break-inside:avoid}
      }`}</style>
    <PageHeader title={t('poTitle')} actions={<Button variant="contained" disabled={disabled}
      startIcon={<Icon name="add"/>} onClick={()=>setEditor('draft')}>{t('poNew')}</Button>}/>
    <Section><Stack spacing={2}>
      <TextField size="small" label={t('poSearch')} value={q} onChange={e=>{setQ(e.target.value);setPage(0);}}/>
      <ErrorBanner error={list.error} onRetry={()=>{void list.refetch();}}/>
      <ErrorBanner error={update.error}/>
      {list.isPending && <Loading/>}
      {list.data?.total===0 && <Empty icon="list" text={t('poEmpty')}/>}
      {list.data?.items.map(o=>{
        const remaining=o.lines.reduce((n,l)=>n+l.quantity-l.received,0);
        const total=o.lines.reduce((n,l)=>n+l.quantity*l.unitCostPaise,0);
        return <Stack key={o.id} spacing={1.5} data-testid="order-card"
          sx={{p:2,border:1,borderColor:'divider',borderRadius:2,overflowWrap:'anywhere'}}>
          <Stack direction={{xs:'column',sm:'row'}} spacing={1} sx={{alignItems:'start'}}>
            <Box sx={{flex:1}}>
              <Typography variant="h3">PO {o.number} · {o.supplierName}</Typography>
              <Typography variant="body2" color="textSecondary">{t('poDue')} · {o.dueDate}</Typography>
            </Box>
            <Typography sx={{fontWeight:700,color:o.state==='full'?'success.main':'text.primary'}}>{t(orderLabels[o.state])}</Typography>
          </Stack>
          <Divider/>
          {o.lines.map(l=><Box key={l.variantId}>
            <Typography sx={{fontWeight:600}}>{label(l)}</Typography>
            <Typography variant="body2">{l.quantity} × {formatRupees(l.unitCostPaise)} · {t('purchaseAcceptedQty')} {l.received}</Typography>
            {o.state!=='cancelled' && <Typography variant="body2" color="textSecondary">{t('poRemaining')} {l.quantity-l.received}</Typography>}
          </Box>)}
          <Typography sx={{fontWeight:700}}>{t('poTotal')} {formatRupees(total)}</Typography>
          <Stack direction="row" sx={{flexWrap:'wrap',gap:1,displayPrint:'none'}}>
            {o.state==='draft' && <Button disabled={disabled} variant="contained" onClick={()=>update.mutate({id:o.id,state:'sent'})}>{t('poMark')}</Button>}
            {o.state==='sent' && <Button disabled={disabled} variant="contained" onClick={()=>update.mutate({id:o.id,state:'confirmed'})}>{t('poConfirm')}</Button>}
            {(o.state==='confirmed'||o.state==='partial') && <Button disabled={disabled} variant="contained" onClick={()=>setEditor(o)}>{t('poReceive')} ({remaining})</Button>}
            {platform.kind==='desktop' && <Button onClick={e=>printOrder(e.currentTarget)}>{t('poPrint')}</Button>}
            {['draft','sent','confirmed'].includes(o.state) && <Button disabled={disabled} color="error" onClick={()=>setCancel(o.id)}>{t('poCancel')}</Button>}
          </Stack>
        </Stack>;
      })}
      <Pager page={page} total={list.data?.total??0} setPage={setPage}/>
    </Stack></Section>
    {editor && <ReceiptEditor canPay={canPay} online={online} draft={editor==='draft'} order={editor==='draft'?undefined:editor}
      onClose={()=>setEditor(null)} onSaved={()=>{setQ('');setPage(0);}}/>}
    {cancel && <Dialog open onClose={()=>setCancel(null)}>
      <DialogTitle>{t('poCancelAsk')}</DialogTitle>
      <DialogActions><Button onClick={()=>setCancel(null)}>{t('close')}</Button>
        <Button disabled={disabled} color="error" onClick={()=>{update.mutate({id:cancel,state:'cancelled'});setCancel(null);}}>{t('poCancel')}</Button>
      </DialogActions>
    </Dialog>}
  </Stack>;
}

// Isolate the chosen order from other dealers and the application shell.
function printOrder(button: HTMLButtonElement) {
  const card=button.closest('[data-testid="order-card"]');
  if (!card) return;
  const copy=card.cloneNode(true) as HTMLElement;
  copy.id='printed-order';
  document.body.appendChild(copy);
  try { window.print(); } finally { copy.remove(); }
}

export function Stock({ online, canPurchase, canPay, canManage, canPrice }: { canPrice:boolean; canManage:boolean; canPay:boolean; online:boolean; canPurchase:boolean }) {
  const t=useT();
  const [tab,setTab]=useState<'inventory'|'purchase'|'orders'>('inventory');
  return <Stack spacing={2} sx={{minWidth:0,maxWidth:'100%'}}>
    {canPurchase&&<Tabs value={tab} onChange={(_,v:'inventory'|'purchase'|'orders')=>setTab(v)} aria-label={t('stock')} variant="fullWidth">
      <Tab value="inventory" label={t('stockBalance')}/><Tab value="purchase" label={t('purchases')}/><Tab value="orders" label={t('poTab')}/>
    </Tabs>}
    {tab==='orders'&&canPurchase?<Orders canPay={canPay} online={online}/>:tab==='purchase'&&canPurchase?<PurchaseList canPay={canPay} online={online}/>:<StockList canPrice={canPrice} online={online} canManage={canManage} canPurchase={canPurchase} orders={()=>setTab('orders')}/>}
  </Stack>;
}
