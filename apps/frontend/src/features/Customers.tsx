import {Alert,Box,Button,Chip,Dialog,DialogActions,DialogContent,DialogTitle,Divider,FormControlLabel,MenuItem,Stack,Switch,TextField,Typography} from '@mui/material';
import {keepPreviousData,useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {useDeferredValue,useRef,useState} from 'react';
import {COLLECT_MODES,CUSTOMER_PAGE_SIZE,openingSchema,voidOpeningSchema,customerProfileSchema,formatRupees as money,parseRupees,rupeesInput,SALE_PAGE_SIZE,
  type CollectPayment,type Customer,type CustomerDetails,type CustomerPage,type SalePage} from '@garment/contracts';
import {useT} from '../i18n';
import {ApiError,platform} from '../platform';
import {useSession} from '../session';
import {Empty,ErrorBanner,Icon,Loading,PageHeader,Section} from '../ui';

type Status='active'|'due'|'archived';
const find=(q:string,status:Status,page:number)=>platform.request('GET','/customers?'+new URLSearchParams({q,status,page:String(page)})) as Promise<CustomerPage>;
const day=(date:string)=>new Date(date).toLocaleDateString('en-IN');

function CustomerEditor({initial,online,onClose,onSaved}:{initial:Customer|null;online:boolean;onClose():void;onSaved?(c:Customer):void}){
  const t=useT(),client=useQueryClient(),canLimit=useSession().permissions.includes('accounts.manage');
  const requestId=useRef(crypto.randomUUID());
  const [p,setP]=useState({name:initial?.name??'',phone:initial?.phone??'',address:initial?.address??'',note:initial?.note??''});
  const [limit,setLimit]=useState(initial?.creditLimitPaise?rupeesInput(initial.creditLimitPaise):'');
  const [active,setActive]=useState(initial?.active??true);
  const parsed=customerProfileSchema.safeParse({...p,creditLimitPaise:limit.trim()?parseRupees(limit)??-1:0});
  const save=useMutation({retry:false,networkMode:'always',
    mutationFn:()=>(initial
      ?platform.request('PUT','/customers/'+initial.id,{version:initial.version,profile:parsed.data,active})
      :platform.request('POST','/customers',{requestId:requestId.current,profile:parsed.data})) as Promise<Customer>,
    onSuccess:c=>{void client.invalidateQueries({queryKey:['customers']});void client.invalidateQueries({queryKey:['customer']});onSaved?.(c);onClose();}});
  const ready=online&&parsed.success&&!save.isPending;
  const field=(k:keyof typeof p,label:string,more={})=><TextField label={label} value={p[k]} onChange={e=>setP({...p,[k]:e.target.value})} {...more}/>;
  return <Dialog open fullWidth maxWidth="xs" onClose={()=>{if(!save.isPending)onClose();}}>
    <DialogTitle>{t(initial?'customerEdit':'customerAdd')}</DialogTitle>
    <DialogContent><Stack component="form" id="customer-form" spacing={2} sx={{pt:1}} onSubmit={e=>{e.preventDefault();e.stopPropagation();if(ready)save.mutate();}}>
      <ErrorBanner error={save.error}/>
      {field('name',t('customerName'),{required:true,autoFocus:true})}
      {field('phone',t('phone'),{slotProps:{htmlInput:{inputMode:'tel',maxLength:20}}})}
      {field('address',t('address'))}
      {field('note',t('customerNote'))}
      <TextField label={t('creditLimit')} value={limit} disabled={!canLimit} helperText={t(canLimit?'creditLimitHelp':'creditLimitLocked')}
        slotProps={{htmlInput:{inputMode:'decimal',maxLength:14}}} onChange={e=>setLimit(e.target.value)}/>
      {initial&&<FormControlLabel label={t('active')} control={<Switch checked={active} onChange={(_,on)=>setActive(on)}/>}/>}
      {!online&&<Alert severity="warning">{t('offline')}</Alert>}
    </Stack></DialogContent>
    <DialogActions>
      <Button disabled={save.isPending} onClick={onClose}>{t('cancel')}</Button>
      <Button type="submit" form="customer-form" variant="contained" disabled={!ready}>{t('save')}</Button>
    </DialogActions>
  </Dialog>;
}

const Balance=({c}:{c:Customer})=>{
  const t=useT();
  return <Typography variant="body2" color={c.overdue?'error':'text.secondary'}>
    {t('customerBalance')} {money(c.balancePaise)} · {t('creditLimitShort')} {money(c.creditLimitPaise)}{c.overdue&&' · '+t('overdue')}
  </Typography>;
};

/** Chooses the customer of a bill, or adds one without leaving the bill. */
export function CustomerPicker({online,onPick,onClose}:{online:boolean;onPick(c:Customer):void;onClose():void}){
  const t=useT(),[text,setText]=useState(''),[adding,setAdding]=useState(false);
  const q=useDeferredValue(text.trim());
  const list=useQuery({queryKey:['customers',q,'active',0],enabled:online,queryFn:()=>find(q,'active',0),placeholderData:keepPreviousData});
  if(adding)return <CustomerEditor initial={null} online={online} onClose={()=>setAdding(false)} onSaved={onPick}/>;
  return <Dialog open fullWidth maxWidth="xs" onClose={onClose}>
    <DialogTitle>{t('customerChoose')}</DialogTitle>
    <DialogContent><Stack spacing={1.5} sx={{pt:1}}>
      <TextField autoFocus label={t('customerSearch')} value={text} onChange={e=>setText(e.target.value)}/>
      <ErrorBanner error={list.error} onRetry={()=>void list.refetch()}/>
      {list.isLoading&&<Loading/>}
      {list.data?.items.map(c=><Button key={c.id} sx={{justifyContent:'flex-start',textAlign:'left',overflowWrap:'anywhere'}} onClick={()=>onPick(c)}>
        <Box>{c.name}{c.phone&&' · '+c.phone}<Balance c={c}/></Box></Button>)}
      {list.data?.total===0&&<Typography>{t('customerNone')}</Typography>}
      {(list.data?.total??0)>CUSTOMER_PAGE_SIZE&&<Typography variant="body2" color="text.secondary">{t('customerMore')}</Typography>}
    </Stack></DialogContent>
    <DialogActions>
      <Button onClick={onClose}>{t('cancel')}</Button>
      <Button variant="contained" disabled={!online} onClick={()=>setAdding(true)}>{t('customerAdd')}</Button>
    </DialogActions>
  </Dialog>;
}

function CollectDialog({customer:c,online,onClose,onDone}:{customer:Customer;online:boolean;onClose():void;onDone(paise:number):void}){
  const t=useT(),client=useQueryClient(),requestId=useRef(crypto.randomUUID());
  const [text,setText]=useState(''),[mode,setMode]=useState<CollectPayment['mode']>('cash'),[reference,setReference]=useState('');
  const paise=parseRupees(text)??0;
  const save=useMutation({retry:false,networkMode:'always',
    mutationFn:()=>platform.request('POST','/customers/'+c.id+'/payments',{requestId:requestId.current,amountPaise:paise,mode,reference:reference.trim()}),
    onSuccess:()=>{onDone(paise);onClose();},onSettled:()=>void client.invalidateQueries()});
  // The answer was lost: the payment may be saved and the balance already lower. Only the same payment may go again.
  const unknown=save.isError&&!(save.error instanceof ApiError&&[400,403,404,409].includes(save.error.status));
  const locked=save.isPending||unknown,tooMuch=!locked&&paise>c.balancePaise;
  const ready=online&&paise>0&&!tooMuch&&!save.isPending;
  return <Dialog open fullWidth maxWidth="xs" onClose={()=>{if(!locked)onClose();}}>
    <DialogTitle>{t('collect')} · {c.name}</DialogTitle>
    <DialogContent><Stack component="form" id="collect-form" spacing={2} sx={{pt:1}} onSubmit={e=>{e.preventDefault();if(ready)save.mutate();}}>
      <Typography>{t('customerBalance')} {money(c.balancePaise)}</Typography>
      <TextField autoFocus required disabled={locked} label={t('collectAmount')} value={text} error={tooMuch} helperText={tooMuch?t('collectTooMuch'):t('collectHelp')}
        slotProps={{htmlInput:{inputMode:'decimal',maxLength:14}}} onChange={e=>setText(e.target.value)}/>
      <TextField select disabled={locked} label={t('collectMode')} value={mode} onChange={e=>setMode(e.target.value as CollectPayment['mode'])}>
        {COLLECT_MODES.map(m=><MenuItem key={m} value={m}>{m.toUpperCase()}</MenuItem>)}
      </TextField>
      <TextField disabled={locked} label={t('collectReference')} value={reference} slotProps={{htmlInput:{maxLength:80}}} onChange={e=>setReference(e.target.value)}/>
      {unknown&&!save.isPending?<Alert severity="warning">{t('collectUnknown')}</Alert>:<ErrorBanner error={save.error}/>}
      {!online&&<Alert severity="warning">{t('offline')}</Alert>}
    </Stack></DialogContent>
    <DialogActions>
      <Button disabled={locked} onClick={onClose}>{t('cancel')}</Button>
      <Button type="submit" form="collect-form" variant="contained" disabled={!ready}>{t(unknown?'retry':'collectSave')}</Button>
    </DialogActions>
  </Dialog>;
}

const indiaToday=()=>new Date(Date.now()+330*60_000).toISOString().slice(0,10);

/** Enters what the customer owed in the old book, or takes a wrong entry back. */
function OpeningDialog({customer:c,openingId,online,onClose}:{customer:Customer;openingId?:string;online:boolean;onClose():void}){
  const t=useT(),client=useQueryClient(),requestId=useRef(crypto.randomUUID());
  const [text,setText]=useState(''),[asOf,setAsOf]=useState(indiaToday),[note,setNote]=useState('');
  const body=openingId?voidOpeningSchema.safeParse({openingId,reason:note})
    :openingSchema.safeParse({requestId:requestId.current,amountPaise:parseRupees(text)??0,asOf,note});
  const save=useMutation({retry:false,networkMode:'always',
    mutationFn:()=>platform.request('POST','/customers/'+c.id+'/opening'+(openingId?'/void':''),body.data),
    onSuccess:onClose,onSettled:()=>void client.invalidateQueries()});
  const ready=online&&body.success&&(!!openingId||asOf<=indiaToday())&&!save.isPending;
  return <Dialog open fullWidth maxWidth="xs" onClose={()=>{if(!save.isPending)onClose();}}>
    <DialogTitle>{t(openingId?'openingRemove':'openingAdd')} · {c.name}</DialogTitle>
    <DialogContent><Stack component="form" id="opening-form" spacing={2} sx={{pt:1}} onSubmit={e=>{e.preventDefault();if(ready)save.mutate();}}>
      <Typography>{t(openingId?'openingRemoveHelp':'openingHelp')}</Typography>
      {!openingId&&<>
        <TextField autoFocus required label={t('openingAmount')} value={text} slotProps={{htmlInput:{inputMode:'decimal',maxLength:14}}} onChange={e=>setText(e.target.value)}/>
        <TextField required type="date" label={t('openingDate')} value={asOf} slotProps={{inputLabel:{shrink:true},htmlInput:{max:indiaToday()}}} onChange={e=>setAsOf(e.target.value)}/>
      </>}
      <TextField autoFocus={!!openingId} required={!!openingId} label={t(openingId?'openingReason':'openingNote')} value={note}
        slotProps={{htmlInput:{maxLength:openingId?240:120}}} onChange={e=>setNote(e.target.value)}/>
      <ErrorBanner error={save.error}/>
      {!online&&<Alert severity="warning">{t('offline')}</Alert>}
    </Stack></DialogContent>
    <DialogActions>
      <Button disabled={save.isPending} onClick={onClose}>{t('cancel')}</Button>
      <Button type="submit" form="opening-form" variant="contained" color={openingId?'error':'primary'} disabled={!ready}>{t(openingId?'openingRemove':'save')}</Button>
    </DialogActions>
  </Dialog>;
}

const ENTRY={sale:'statementSale',payment:'statementPaid',opening:'openingBalance',void:'openingVoided'} as const;

function Pages({page,size,total,setPage}:{page:number;size:number;total:number;setPage(n:number):void}){
  const t=useT();
  return page>0||total>size?<Stack direction="row">
    <Button disabled={!page} onClick={()=>setPage(page-1)}>{t('previous')}</Button>
    <Button disabled={(page+1)*size>=total} onClick={()=>setPage(page+1)}>{t('next')}</Button>
  </Stack>:null;
}

function CustomerView({id,online,onBack}:{id:string;online:boolean;onBack():void}){
  const t=useT(),{permissions}=useSession(),canBill=permissions.includes('sales.bill'),canOpen=permissions.includes('accounts.manage');
  // '' adds an old balance, an ID takes that one back.
  const [opening,setOpening]=useState<string>();
  const [page,setPage]=useState(0),[billPage,setBillPage]=useState(0);
  const [editing,setEditing]=useState(false),[collecting,setCollecting]=useState(false),[done,setDone]=useState(0);
  const detail=useQuery({queryKey:['customer',id,page],enabled:online,placeholderData:keepPreviousData,
    queryFn:()=>platform.request('GET','/customers/'+id+'?page='+page) as Promise<CustomerDetails>});
  const bills=useQuery({queryKey:['invoices','customer',id,billPage],enabled:online&&canBill,placeholderData:keepPreviousData,
    queryFn:()=>platform.request('GET','/sales?'+new URLSearchParams({customer:id,page:String(billPage)})) as Promise<SalePage>});
  const d=detail.data,c=d?.customer;
  return <Stack spacing={2} sx={{overflowWrap:'anywhere',minWidth:0}}>
    <Box><Button startIcon={<Icon name="back"/>} onClick={onBack}>{t('customers')}</Button></Box>
    <ErrorBanner error={detail.error} onRetry={()=>void detail.refetch()}/>
    {!d||!c?detail.isLoading&&<Loading/>:<>
      <Section title={c.name} actions={<>
        <Button disabled={!online} onClick={()=>setEditing(true)}>{t('customerEdit')}</Button>
        {canOpen&&c.active&&!d.hasOpening&&<Button disabled={!online} onClick={()=>setOpening('')}>{t('openingAdd')}</Button>}
        <Button variant="contained" disabled={!online||!c.balancePaise} onClick={()=>setCollecting(true)}>{t('collect')}</Button>
      </>}>
        <Typography variant="h2" data-testid="customer-balance">{t('customerBalance')} · {money(c.balancePaise)}</Typography>
        <Typography color="text.secondary">{t('creditLimitShort')} {money(c.creditLimitPaise)}{!c.active&&' · '+t('archived')}</Typography>
        {[c.phone,c.address,c.note].filter(Boolean).map((line,i)=><Typography key={i}>{line}</Typography>)}
        {done>0&&<Alert sx={{mt:1}} severity="success" onClose={()=>setDone(0)}>{t('collectDone')} · {money(done)}</Alert>}
      </Section>
      {!!d.openBills.length&&<Section title={t('openBills')}><Stack spacing={1.5} divider={<Divider/>}>
        {d.openBills.map(b=><Box key={b.id} data-testid="open-bill">
          <Typography sx={{fontWeight:700}}>{b.kind==='opening'?[t('openingBalance'),b.invoiceNumber].filter(Boolean).join(' · '):b.invoiceNumber} · {money(b.balancePaise)}</Typography>
          <Typography variant="body2" color={b.overdue?'error':'text.secondary'}>{day(b.at)} · {t('creditGiven')} {money(b.creditPaise)}
            {b.dueDate&&' · '+t('dueDate')+' '+day(b.dueDate)}{b.overdue&&' · '+t('overdue')}</Typography>
          {b.kind==='opening'&&canOpen&&b.balancePaise===b.creditPaise&&<Button size="small" color="error" disabled={!online} onClick={()=>setOpening(b.id)}>{t('openingRemove')}</Button>}
        </Box>)}
      </Stack></Section>}
      <Section title={t('statement')}>
        {!d.statement.length&&<Typography color="text.secondary">{t('statementNone')}</Typography>}
        <Stack spacing={1.5} divider={<Divider/>}>{d.statement.map(s=><Stack key={s.id} direction="row" sx={{justifyContent:'space-between',gap:1}}>
          <Box sx={{minWidth:0}}><Typography>{t(ENTRY[s.kind])}{s.reference&&' · '+s.reference}</Typography>
            <Typography variant="body2" color="text.secondary">{new Date(s.at).toLocaleString()}</Typography></Box>
          <Box sx={{textAlign:'right',flexShrink:0}}><Typography sx={{fontWeight:700}}>{s.debitPaise?'+ ':'− '}{money(s.debitPaise||s.creditPaise)}</Typography>
            <Typography variant="body2" color="text.secondary">{t('customerBalance')} {money(s.balancePaise)}</Typography></Box>
        </Stack>)}</Stack>
        <Pages page={page} size={30} total={d.statementTotal} setPage={setPage}/>
      </Section>
      {canBill&&<Section title={t('customerBills')+' · '+(bills.data?.total??0)}>
        <ErrorBanner error={bills.error} onRetry={()=>void bills.refetch()}/>
        <Stack spacing={1} divider={<Divider/>}>{bills.data?.items.map(b=><Typography key={b.id}>{b.invoiceNumber} · {day(b.at)} · {money(b.totalPaise)}
          {b.creditPaise>0&&' · '+t('credit')+' '+money(b.creditPaise)}</Typography>)}</Stack>
        <Pages page={billPage} size={SALE_PAGE_SIZE} total={bills.data?.total??0} setPage={setBillPage}/>
      </Section>}
      {editing&&<CustomerEditor initial={c} online={online} onClose={()=>setEditing(false)}/>}
      {opening!==undefined&&<OpeningDialog customer={c} openingId={opening||undefined} online={online} onClose={()=>setOpening(undefined)}/>}
      {collecting&&<CollectDialog customer={c} online={online} onClose={()=>setCollecting(false)} onDone={setDone}/>}
    </>}
  </Stack>;
}

export function Customers({online}:{online:boolean}){
  const t=useT();
  const [text,setText]=useState(''),[status,setStatus]=useState<Status>('active'),[page,setPage]=useState(0);
  const [id,setId]=useState(''),[adding,setAdding]=useState(false);
  const q=useDeferredValue(text.trim());
  const list=useQuery({queryKey:['customers',q,status,page],enabled:online&&!id,queryFn:()=>find(q,status,page),placeholderData:keepPreviousData});
  if(id)return <CustomerView id={id} online={online} onBack={()=>setId('')}/>;
  return <Stack spacing={2} sx={{minWidth:0}}>
    <PageHeader title={t('customersTitle')} actions={<Button variant="contained" startIcon={<Icon name="add"/>} disabled={!online} onClick={()=>setAdding(true)}>{t('customerAdd')}</Button>}/>
    <Section><Stack spacing={2}>
      <TextField label={t('customerSearch')} value={text} onChange={e=>{setText(e.target.value);setPage(0);}}/>
      <Stack direction="row" useFlexGap spacing={1} sx={{flexWrap:'wrap'}}>
        {(['active','due','archived'] as const).map(s=><Chip key={s} label={t(s==='due'?'customerDue':s)} color={s===status?'primary':'default'}
          aria-pressed={s===status} onClick={()=>{setStatus(s);setPage(0);}}/>)}
      </Stack>
      <ErrorBanner error={list.error} onRetry={()=>void list.refetch()}/>
      {list.isLoading&&<Loading/>}
      {list.data?.total===0&&<Empty icon="users" text={t('customerNone')}/>}
      <Stack divider={<Divider/>}>{list.data?.items.map(c=><Button key={c.id} data-testid="customer-row" sx={{justifyContent:'flex-start',textAlign:'left',py:1.25,overflowWrap:'anywhere'}} onClick={()=>setId(c.id)}>
        <Box>{c.name}{c.phone&&' · '+c.phone}<Balance c={c}/></Box></Button>)}</Stack>
      <Pages page={page} size={CUSTOMER_PAGE_SIZE} total={list.data?.total??0} setPage={setPage}/>
    </Stack></Section>
    {adding&&<CustomerEditor initial={null} online={online} onClose={()=>setAdding(false)} onSaved={c=>setId(c.id)}/>}
  </Stack>;
}
