import {Alert,Box,Button,Dialog,DialogActions,DialogContent,DialogTitle,Divider,MenuItem,Stack,TextField,Typography} from '@mui/material';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {useDeferredValue,useState} from 'react';
import {formatRupees as money,PDF_PRINTER,SALE_PAGE_SIZE,type PrintJob,type SaleDetails,type SalePage,type SalePrint,type SaleReceipt} from '@garment/contracts';
import {useT} from '../i18n';
import {platform} from '../platform';
import {ErrorBanner,Loading} from '../ui';

function useInvoice(id:string,online:boolean){
  return useQuery({queryKey:['invoice',id],enabled:online&&!!id,retry:false,
    queryFn:()=>platform.request('GET','/sales/'+id) as Promise<SaleDetails>,
    refetchInterval:q=>['queued','printing'].includes(q.state.data?.job?.status??'')?1200:false});
}

function PrintInvoice({id,online}:{id:string;online:boolean}){
  const t=useT(),client=useQueryClient();
  const detail=useInvoice(id,online);
  const printers=useQuery({queryKey:['printers'],enabled:online,queryFn:()=>platform.request('GET','/printers') as Promise<string[]>});
  const [paper,setPaper]=useState<SalePrint['paper']>('A4');
  const [printer,setPrinter]=useState(PDF_PRINTER);
  const [confirm,setConfirm]=useState<SalePrint|null>(null);
  const job=detail.data?.job;
  const send=useMutation({
    retry:false,networkMode:'always',
    mutationFn:(body:SalePrint)=>platform.request('POST','/sales/'+id+'/print',body) as Promise<PrintJob>,
    onSuccess:job=>client.setQueryData<SaleDetails>(['invoice',id],old=>old&&{...old,job}),
    onSettled:()=>{void detail.refetch();}
  });
  const ready=online&&detail.isSuccess&&printers.data?.includes(printer)&&!send.isPending&&
    job?.status!=='printing'&&job?.status!=='queued';
  function submit(){
    if(!ready)return;
    const request={requestId:crypto.randomUUID(),printer,paper,previousId:job?.id??null,confirmDuplicate:!!job};
    if(job)setConfirm(request);else send.mutate(request);
  }
  const pdf=job?.printer===PDF_PRINTER;
  return <Stack spacing={1.5}>
    <Divider/>
    <ErrorBanner error={detail.error??printers.error??send.error} onRetry={()=>{send.reset();void detail.refetch();void printers.refetch();}}/>
    {job&&<Alert severity={job.status==='failed'?'error':job.status==='unknown'?'warning':job.status==='accepted'?'success':'info'}>
      {job.printer} · {job.paper} · {pdf&&job.status==='accepted'?t('pdfSaved'):t(job.status)}
      {pdf&&job.status==='accepted'&&<Typography variant="body2" sx={{overflowWrap:'anywhere'}}>receipts/{job.id}-{job.attempts}.pdf</Typography>}
      {!pdf&&job.status==='accepted'&&<Typography variant="body2">{t('spoolOnly')}</Typography>}
    </Alert>}
    {!online&&<Alert severity="warning">{t('offline')}</Alert>}
    <Stack direction={{xs:'column',sm:'row'}} spacing={1.5}>
      <TextField select fullWidth label={t('printer')} value={printers.data?.includes(printer)?printer:''}
        onChange={e=>setPrinter(e.target.value)}>
        {(printers.data??[]).map(p=><MenuItem key={p} value={p}>{p===PDF_PRINTER?t('savePdf'):p}</MenuItem>)}
      </TextField>
      <TextField select label={t('paperSize')} value={paper} sx={{minWidth:110}} onChange={e=>setPaper(e.target.value as SalePrint['paper'])}>
        {['A4','80mm','58mm'].map(v=><MenuItem value={v} key={v}>{v}</MenuItem>)}
      </TextField>
      <Button variant="contained" sx={{minWidth:125}} disabled={!ready} onClick={submit}>
        {printer===PDF_PRINTER?t('savePdf'):job?t('printAgain'):t('print')}
      </Button>
    </Stack>
    <Dialog open={!!confirm} onClose={()=>setConfirm(null)}>
      <DialogTitle>{t('printAgain')}</DialogTitle>
      <DialogContent>{t('mayBePrinted')}</DialogContent>
      <DialogActions>
        <Button onClick={()=>setConfirm(null)}>{t('cancel')}</Button>
        <Button variant="contained" disabled={!ready||confirm?.previousId!==job?.id}
          onClick={()=>{if(confirm)send.mutate(confirm);setConfirm(null);}}>{t('confirmCopy')}</Button>
      </DialogActions>
    </Dialog>
  </Stack>;
}

export function InvoiceView({receipt:r,online}:{receipt:SaleReceipt;online:boolean}){
  const t=useT();
  return <Stack spacing={1.5} sx={{overflowWrap:'anywhere'}}>
    <Typography variant="h3">{r.storeName} · {r.invoiceNumber}</Typography>
    <Typography>{new Date(r.at).toLocaleString()} · {t(r.creditPaise?'posCreditPolicy':'posPolicy')}</Typography>
    {r.customer&&<Typography>{t('customers')} · {r.customer.name}</Typography>}
    {r.lines.map((line,i)=><Box key={i}>
      <Typography sx={{fontWeight:700}}>{line.name} · {line.sku} · {line.size} {line.color}</Typography>
      <Typography>{line.quantity} × {money(line.ratePaise)} − {money(line.discountPaise+line.billDiscountPaise)} = {money(line.totalPaise)}</Typography>
    </Box>)}
    <Typography variant="h3">{t('posTotal')} · {money(r.totalPaise)}</Typography>
    {r.payments.map(p=><Typography key={p.mode}>{p.mode.toUpperCase()} · {money(p.amountPaise)}</Typography>)}
    {!!r.creditPaise&&<Typography sx={{fontWeight:700}}>{t('credit')} · {money(r.creditPaise)}{r.dueDate&&' · '+t('dueDate')+' '+new Date(r.dueDate).toLocaleDateString('en-IN')}</Typography>}
    <PrintInvoice id={r.id} online={online}/>
  </Stack>;
}

export function InvoiceHistory({online}:{online:boolean}){
  const t=useT();
  const [open,setOpen]=useState(false),[id,setId]=useState(''),[page,setPage]=useState(0);
  const [text,setText]=useState(''),q=useDeferredValue(text.trim());
  const list=useQuery({queryKey:['invoices',q,page],enabled:online&&open&&!id,
    queryFn:()=>platform.request('GET','/sales?'+new URLSearchParams({q,page:String(page)})) as Promise<SalePage>});
  const detail=useInvoice(id,online&&open);
  const current=id?detail:list;
  function close(){setId('');setOpen(false);}
  return <>
    <Button variant="outlined" disabled={!online} onClick={()=>setOpen(true)}>{t('billHistory')}</Button>
    <Dialog open={open} fullWidth maxWidth="sm" onClose={close}>
      <DialogTitle>{t('billHistory')}</DialogTitle>
      <DialogContent><Stack spacing={2} sx={{pt:1}}>
        {!id&&<TextField label={t('billNumberSearch')} value={text} slotProps={{htmlInput:{maxLength:80}}}
          onChange={e=>{setText(e.target.value);setPage(0);}}/>}
        {current.isLoading&&<Loading/>}
        <ErrorBanner error={current.error} onRetry={()=>void current.refetch()}/>
        {id?detail.data&&<InvoiceView receipt={detail.data.receipt} online={online}/>:<>
          {list.data?.items.map(r=><Button key={r.id} onClick={()=>setId(r.id)} sx={{textAlign:'left',justifyContent:'space-between',gap:1}}>
            <Box component="span" sx={{overflowWrap:'anywhere'}}>{r.invoiceNumber}{r.customerName&&' · '+r.customerName}<br/>{new Date(r.at).toLocaleString()}{r.creditPaise>0&&' · '+t('credit')+' '+money(r.creditPaise)}</Box>
            {money(r.totalPaise)}
          </Button>)}
          {list.data?.total===0&&<Typography>{t('posNoResults')}</Typography>}
          {(page>0||(list.data?.total??0)>SALE_PAGE_SIZE)&&<Stack direction="row">
            <Button disabled={!page} onClick={()=>setPage(page-1)}>{t('previous')}</Button>
            <Button disabled={(page+1)*SALE_PAGE_SIZE>=(list.data?.total??0)} onClick={()=>setPage(page+1)}>{t('next')}</Button>
          </Stack>}
        </>}
      </Stack></DialogContent>
      <DialogActions>{id&&<Button onClick={()=>setId('')}>{t('billHistory')}</Button>}<Button onClick={close}>{t('close')}</Button></DialogActions>
    </Dialog>
  </>;
}
