import { Alert, Autocomplete, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, Tab, Tabs, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useRef, useState } from 'react';
import { confirmPurchaseSchema, formatRupees, parseRupees, STOCK_PAGE_SIZE, type StockItem, type StockPage, type PurchasePage, type PurchaseReceipt, type PurchaseSummary, type Supplier, type SupplierPage } from '@garment/contracts';
import { useT } from '../i18n';
import { platform } from '../platform';
import { Empty, ErrorBanner, Icon, Loading, PageHeader, Section, StatusChip } from '../ui';

const query = (q: string, page = 0) => new URLSearchParams({ q, page: String(page) }).toString();
const label = (v: StockItem) => [v.productName, v.sku, v.size, v.color].filter(Boolean).join(' · ');
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
type DraftLine = { variant: StockItem; qty: string; cost: string };

function Pager({ page, total, setPage }: { page: number; total: number; setPage(n: number): void }) {
  const t = useT();
  return page > 0 || total > STOCK_PAGE_SIZE ? <Stack direction="row" spacing={1}>
    <Button disabled={!page} onClick={() => setPage(page - 1)}>{t('previous')}</Button>
    <Button disabled={(page + 1) * STOCK_PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>{t('next')}</Button>
  </Stack> : null;
}
function StockList() {
  const t = useT();
  const [q, setQ] = useState(''), [page, setPage] = useState(0);
  const params = query(useDeferredValue(q), page);
  const stock = useQuery({ queryKey: ['inventory', params], queryFn: () => platform.request('GET', '/inventory?' + params) as Promise<StockPage>, placeholderData: keepPreviousData });
  const items = stock.data?.items ?? [];
  return <Section>
    <Stack spacing={2} sx={{ minWidth: 0 }}>
      <TextField fullWidth size="small" label={t('stockSearch')} value={q} onChange={e => { setQ(e.target.value); setPage(0); }} />
      <ErrorBanner error={stock.error} onRetry={() => { void stock.refetch(); }} />
      {stock.isPending ? <Loading /> : stock.error && !items.length ? null : !items.length ? <Empty icon="products" text={t('stockEmpty')} /> :
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'repeat(2,minmax(0,1fr))' }, gap: 1.5 }}>
          {items.map(v => <Box key={v.variantId} data-testid="stock-card" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2, minWidth: 0 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{v.productName}</Typography>
                <Typography variant="body2" color="textSecondary" sx={{ overflowWrap: 'anywhere' }}>{[v.sku, v.size, v.color].filter(Boolean).join(' · ')}</Typography>
                {!v.receivable && <Typography variant="body2" color="textSecondary">{t('archived')}</Typography>}
              </Box>
              <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                <Typography variant="h2" sx={{ color: v.available ? 'success.main' : 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{v.available.toLocaleString('en-IN')}</Typography>
                <Typography variant="body2" color="textSecondary">{t('availableStock')}</Typography>
              </Box>
            </Stack>
          </Box>)}
        </Box>}
      <Pager page={page} total={stock.data?.total ?? 0} setPage={setPage} />
    </Stack>
  </Section>;
}

function ReceiptEditor({ online, onClose }: { online: boolean; onClose(): void }) {
  const t = useT(), theme = useTheme(), narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const client = useQueryClient();
  const [supplier, setSupplier] = useState<Supplier | null>(null);
  const [supplierQ, setSupplierQ] = useState(''), [variantQ, setVariantQ] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState(''), [invoiceDate, setInvoiceDate] = useState(today);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const requestId = useRef(crypto.randomUUID());
  const sq = query(useDeferredValue(supplierQ)), vq = query(useDeferredValue(variantQ));
  const suppliers = useQuery({ queryKey: ['suppliers', sq], queryFn: () => platform.request('GET', '/suppliers?' + sq) as Promise<SupplierPage> });
  const variants = useQuery({ queryKey: ['inventory', vq], queryFn: () => platform.request('GET', '/inventory?' + vq) as Promise<StockPage> });
  const parsed = confirmPurchaseSchema.safeParse({ requestId: requestId.current, supplierId: supplier?.id ?? '', invoiceNumber, invoiceDate,
    lines: lines.map(l => ({ variantId: l.variant.variantId, quantity: l.qty.trim() ? Number(l.qty) : NaN, unitCostPaise: parseRupees(l.cost) })) });
  const total = lines.reduce((sum,l) => sum + (Number.isSafeInteger(Number(l.qty)) && Number(l.qty)>0 ? Number(l.qty)*(parseRupees(l.cost) ?? 0) : 0),0);
  const confirm = useMutation({
    mutationFn: () => {
      if (!parsed.success) throw new Error(t('purchaseInvalid'));
      return platform.request('POST','/purchases',parsed.data) as Promise<PurchaseReceipt>;
    },
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({queryKey:['inventory']}), client.invalidateQueries({queryKey:['purchases']})]);
      onClose();
    },
  });
  // A stray click or Escape must not throw away a typed bill; Cancel still does.
  const started = !!supplier || !!invoiceNumber || lines.length > 0;
  const editLine = (idx: number, patch: Partial<DraftLine>) => setLines(ls => ls.map((l,i) => i===idx ? {...l,...patch} : l));
  return <Dialog open fullScreen={narrow} fullWidth maxWidth="md" onClose={() => !confirm.isPending && !started && onClose()}>
    <DialogTitle>{t('newPurchase')}</DialogTitle>
    <DialogContent>
      <Box component="form" id="receipt-form" onSubmit={e => { e.preventDefault(); if (online && parsed.success && !confirm.isPending) confirm.mutate(); }}>
        <Stack spacing={2} sx={{ pt: 1, minWidth: 0 }}>
          <Alert severity="warning">{t('purchaseScope')}</Alert>
          <ErrorBanner error={confirm.error} />
          <ErrorBanner error={suppliers.error} onRetry={() => { void suppliers.refetch(); }} />
          <Autocomplete options={suppliers.data?.items ?? []} loading={suppliers.isFetching} value={supplier}
            filterOptions={opts => opts} getOptionLabel={s => s.name} isOptionEqualToValue={(a,b) => a.id===b.id}
            onInputChange={(_, v, reason) => { if(reason==='input' || reason==='clear') setSupplierQ(v); }} onChange={(_,s) => setSupplier(s)}
            renderInput={params => <TextField {...params} label={t('purchaseDealer')} size="small" />} />
          <Stack direction={{xs:'column',sm:'row'}} spacing={1.5}>
            <TextField fullWidth size="small" required label={t('purchaseInvoice')} value={invoiceNumber} onChange={e=>setInvoiceNumber(e.target.value)} />
            <TextField fullWidth size="small" required type="date" label={t('purchaseDate')} value={invoiceDate} onChange={e=>setInvoiceDate(e.target.value)} slotProps={{inputLabel:{shrink:true}}} />
          </Stack>
          <Divider />
          <Typography variant="h3">{t('purchaseLines')}</Typography>
          <ErrorBanner error={variants.error} onRetry={() => { void variants.refetch(); }} />
          <Autocomplete options={(variants.data?.items ?? []).filter(v=>v.receivable)} loading={variants.isFetching}
            value={null} inputValue={variantQ} filterOptions={opts=>opts} getOptionLabel={label}
            getOptionDisabled={v => lines.some(l=>l.variant.variantId===v.variantId)}
            onInputChange={(_,v,reason)=>{ if(reason==='input'||reason==='clear') setVariantQ(v); }}
            onChange={(_,v)=>{ if(v && !lines.some(l=>l.variant.variantId===v.variantId) && lines.length<100) {setLines(ls=>[...ls,{variant:v,qty:'1',cost:''}]);setVariantQ('');} }}
            renderInput={params=><TextField {...params} label={t('purchaseFindItem')} size="small" />} />
          {lines.map((l,i)=><Box key={l.variant.variantId} data-testid="purchase-line" sx={{ border:'1px solid', borderColor:'divider', borderRadius:2, p:1.5, minWidth:0 }}>
            <Stack spacing={1.5}>
              <Stack direction="row" spacing={1} sx={{ alignItems:'start' }}>
                <Typography sx={{ flex:1, minWidth:0, fontWeight:650, overflowWrap:'anywhere' }}>{label(l.variant)}</Typography>
                <Button size="small" color="error" onClick={()=>setLines(ls=>ls.filter((_,n)=>n!==i))}>{t('purchaseRemove')}</Button>
              </Stack>
              <Stack direction={{xs:'column',sm:'row'}} spacing={1.5}>
                <TextField fullWidth type="number" size="small" label={t('purchaseAcceptedQty')} value={l.qty} onChange={e=>editLine(i,{qty:e.target.value})} />
                <TextField fullWidth size="small" label={t('purchaseUnitCost')} value={l.cost} onChange={e=>editLine(i,{cost:e.target.value})} />
              </Stack>
            </Stack>
          </Box>)}
          {!parsed.success && <Typography variant="body2" color="textSecondary">{t('purchaseInvalid')}</Typography>}
        </Stack>
      </Box>
    </DialogContent>
    <DialogActions sx={{ px:2, py:1.5, borderTop:1, borderColor:'divider' }}>
      <Stack direction={{xs:'column',sm:'row'}} spacing={1.5} sx={{ width:'100%', alignItems:{xs:'stretch',sm:'center'} }}>
        <Stack direction="row" spacing={1} sx={{ flex:1, justifyContent:'space-between', alignItems:'center', minWidth:0 }}>
          <Typography color="textSecondary">{t('purchaseTotal')}</Typography>
          <Typography variant="h2" data-testid="purchase-total" sx={{fontVariantNumeric:'tabular-nums',overflowWrap:'anywhere'}}>{formatRupees(total)}</Typography>
        </Stack>
        <Stack direction="row" spacing={1} sx={{justifyContent:'flex-end'}}>
          <Button onClick={onClose} disabled={confirm.isPending}>{t('cancel')}</Button>
          <Button type="submit" form="receipt-form" variant="contained" disabled={!online || !parsed.success || confirm.isPending}>{t('confirmPurchase')}</Button>
        </Stack>
      </Stack>
    </DialogActions>
  </Dialog>;
}
function ReceiptDetail({ id, onClose }: { id: string; onClose(): void }) {
  const t=useT(), theme=useTheme(), narrow=useMediaQuery(theme.breakpoints.down('sm'));
  const q=useQuery({queryKey:['purchases',id],queryFn:()=>platform.request('GET','/purchases/'+id) as Promise<PurchaseReceipt>});
  const r=q.data;
  return <Dialog open fullScreen={narrow} maxWidth="sm" fullWidth onClose={onClose}>
    <DialogTitle>{t('purchaseDetail')}</DialogTitle>
    <DialogContent><Stack spacing={2} sx={{ minWidth:0 }}>
      <ErrorBanner error={q.error} onRetry={()=>{void q.refetch();}} />
      {q.isPending?<Loading />:r&&<>
        <Typography sx={{ fontWeight:700, overflowWrap:'anywhere' }}>{r.supplierName} · {r.invoiceNumber}</Typography>
        <Typography color="textSecondary">{r.invoiceDate}</Typography>
        {r.lines.map(l=><Box key={l.id} sx={{ p:1.5, border:'1px solid',borderColor:'divider',borderRadius:2 }}>
          <Typography sx={{ fontWeight:650,overflowWrap:'anywhere' }}>{[l.productName,l.sku,l.size,l.color].filter(Boolean).join(' · ')}</Typography>
          <Typography variant="body2">{l.quantity} × {formatRupees(l.unitCostPaise)} = {formatRupees(l.totalPaise)}</Typography>
        </Box>)}
        <Typography variant="h2">{t('purchaseTotal')}: {formatRupees(r.totalPaise)}</Typography>
        <Alert severity="info">{t('purchasePayableInfo')}</Alert>
      </>}
    </Stack></DialogContent><DialogActions><Button onClick={onClose}>{t('close')}</Button></DialogActions>
  </Dialog>;
}
function PurchaseList({online}:{online:boolean}) {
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
                </Box><StatusChip tone="success" label={t('purchaseReceived')}/>
              </Stack>
              <Typography>{t('purchaseAcceptedQty')}: {r.quantity.toLocaleString('en-IN')}</Typography>
              <Typography sx={{fontWeight:650}}>{t('purchaseTotal')}: {formatRupees(r.totalPaise)}</Typography>
              <Button variant="outlined" size="small" sx={{alignSelf:'flex-start'}} onClick={()=>setDetail(r.id)}>{t('purchaseDetail')}</Button>
            </Stack>
          </Box>)}
        </Box>}
        <Pager page={page} total={list.data?.total??0} setPage={setPage}/>
      </Stack>
    </Section>
    {editing&&<ReceiptEditor online={online} onClose={()=>setEditing(false)}/>}
    {detail&&<ReceiptDetail id={detail} onClose={()=>setDetail(null)}/>}
  </Stack>;
}
export function Stock({ online, canPurchase }: { online:boolean; canPurchase:boolean }) {
  const t=useT();
  const [tab,setTab]=useState<'inventory'|'purchase'>('inventory');
  return <Stack spacing={2} sx={{minWidth:0,maxWidth:'100%'}}>
    {canPurchase&&<Tabs value={tab} onChange={(_,v:'inventory'|'purchase')=>setTab(v)} aria-label={t('stock')} variant="fullWidth">
      <Tab value="inventory" label={t('stockBalance')}/><Tab value="purchase" label={t('purchases')}/>
    </Tabs>}
    {tab==='purchase'&&canPurchase?<PurchaseList online={online}/>:<StockList/>}
  </Stack>;
}
