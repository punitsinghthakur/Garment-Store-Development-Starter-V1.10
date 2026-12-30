import { Alert, Box, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatRupees, parseRupees, paymentSchema, STOCK_PAGE_SIZE, type DealerLedger, type PayInvoice, type PurchaseReceipt } from '@garment/contracts';
import { useT } from '../i18n';
import { platform } from '../platform';
import { ErrorBanner, Loading } from '../ui';

export type PaymentDraft = { amount:string; mode:PayInvoice['payment']['mode']; reference:string };
export const blankPayment:PaymentDraft={amount:'',mode:'cash',reference:''};
export const paymentInput=({amount,mode,reference}:PaymentDraft)=>({amountPaise:parseRupees(amount),mode,reference});
const modes={cash:'billCash',bank:'billBank',upi:'UPI'} as const;

export function PaymentFields({value,change}:{value:PaymentDraft;change(v:PaymentDraft):void}) {
  const t=useT();
  return <Stack spacing={1.5}>
    <Typography variant="body2">{t('billTip')}</Typography>
    <Stack direction={{xs:'column',sm:'row'}} spacing={1.5}>
      <TextField fullWidth size="small" label={t('billAmount')} value={value.amount}
        onChange={e=>change({...value,amount:e.target.value})}/>
      <TextField fullWidth select size="small" label={t('billMethod')} value={value.mode}
        onChange={e=>change({...value,mode:e.target.value as PaymentDraft['mode']})}>
        <MenuItem value="cash">{t('billCash')}</MenuItem><MenuItem value="bank">{t('billBank')}</MenuItem><MenuItem value="upi">UPI</MenuItem>
      </TextField>
    </Stack>
    <TextField size="small" required={value.mode!=='cash'} label={t('billRef')} value={value.reference}
      onChange={e=>change({...value,reference:e.target.value})}/>
  </Stack>;
}

export function DealerPayments({receipt:r,online}:{receipt:PurchaseReceipt;online:boolean}) {
  const t=useT(),client=useQueryClient();
  const [page,setPage]=useState(0);
  const [draft,setDraft]=useState(blankPayment);
  const [requestId,setId]=useState(()=>crypto.randomUUID());
  const due=r.totalPaise-r.paidPaise;
  const parsed=paymentSchema.safeParse(paymentInput(draft));
  const ledger=useQuery({queryKey:['ledger',r.supplierId,page],
    queryFn:()=>platform.request('GET','/suppliers/'+r.supplierId+'/ledger?page='+page) as Promise<DealerLedger>});
  const save=useMutation({
    networkMode:'always',
    mutationFn:()=>{
      if(!online || !parsed.success || parsed.data.amountPaise>due) throw new Error(t('billError'));
      return platform.request('POST','/purchases/'+r.id+'/payments',{payment:parsed.data,requestId});
    },
    onSuccess:async()=>{
      setDraft(blankPayment);
      setId(crypto.randomUUID());
      setPage(0);
      await Promise.all([client.invalidateQueries({queryKey:['purchases']}),client.invalidateQueries({queryKey:['ledger']})]);
    },
  });
  return <Stack spacing={2}>
    <Typography sx={{fontWeight:700}}>{t('billPaid')} {formatRupees(r.paidPaise)} · {t('billDue')} {formatRupees(due)}</Typography>
    {due>0 && <>
      <PaymentFields value={draft} change={setDraft}/>
      <ErrorBanner error={save.error}/>
      {parsed.success && parsed.data.amountPaise>due && <Alert severity="warning">{t('billDue')} {formatRupees(due)}</Alert>}
      <Button variant="contained" disabled={!online || save.isPending || !parsed.success || parsed.data.amountPaise>due}
        onClick={()=>save.mutate()}>{t('billPay')}</Button>
    </>}
    <Typography variant="h3">{t('billLedger')}</Typography>
    <ErrorBanner error={ledger.error} onRetry={()=>{void ledger.refetch();}}/>
    {ledger.isPending && <Loading/>}
    {ledger.data && <>
      <Typography data-testid="dealer-balance">{t('billBalance')} {formatRupees(ledger.data.balancePaise)}</Typography>
      {ledger.data.items.map(row=><Box key={row.id} sx={{borderTop:1,borderColor:'divider',pt:1,overflowWrap:'anywhere'}}>
        <Typography>{row.invoiceNumber} · {row.mode ? (row.mode==='upi'?'UPI':t(modes[row.mode])) : t('purchaseTotal')} {row.reference}</Typography>
        <Typography>{row.debit?'−':'+'}{formatRupees(row.debit || row.credit)} · {t('billBalance')} {formatRupees(row.balance)}</Typography>
        <Typography variant="body2" color="textSecondary">{new Date(row.at).toLocaleString('en-IN')}</Typography>
      </Box>)}
      {ledger.data.total>STOCK_PAGE_SIZE && <Stack direction="row">
        <Button disabled={!page} onClick={()=>setPage(page-1)}>{t('previous')}</Button>
        <Button disabled={(page+1)*STOCK_PAGE_SIZE>=ledger.data.total} onClick={()=>setPage(page+1)}>{t('next')}</Button>
      </Stack>}
    </>}
  </Stack>;
}
