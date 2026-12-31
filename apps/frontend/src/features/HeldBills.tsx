import {Alert,Box,Button,Dialog,DialogActions,DialogContent,DialogTitle,Divider,Stack,TextField,Typography} from '@mui/material';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {useState} from 'react';
import {formatRupees as money,type HeldBill,type HeldSummary,type HoldSale} from '@garment/contracts';
import {useT} from '../i18n';
import {ApiError,platform} from '../platform';
import {ErrorBanner,Loading} from '../ui';

const stale=(e:Error|null)=>e instanceof ApiError&&[404,409].includes(e.status);

/** Lists held bills. Resuming only reads the bill; it stays held until it is sold, held again or discarded. */
export function HeldBills({online,busy,onResume}:{online:boolean;busy:boolean;onResume(bill:HeldBill):void}){
  const t=useT(),client=useQueryClient();
  const [open,setOpen]=useState(false),[discard,setDiscard]=useState('');
  const list=useQuery({queryKey:['held'],enabled:online,queryFn:()=>platform.request('GET','/sales/held') as Promise<HeldSummary[]>});
  const refresh=()=>void client.invalidateQueries({queryKey:['held']});
  const resume=useMutation({retry:false,networkMode:'always',
    mutationFn:(id:string)=>platform.request('GET','/sales/held/'+id) as Promise<HeldBill>,
    onSuccess:bill=>{close();onResume(bill);},onError:refresh});
  const remove=useMutation({retry:false,networkMode:'always',
    mutationFn:(b:HeldSummary)=>platform.request('POST','/sales/held/'+b.id+'/discard',{version:b.version}),
    onSuccess:()=>setDiscard(''),onSettled:refresh});
  const working=resume.isPending||remove.isPending;
  const error=resume.error??remove.error;
  function close(){setOpen(false);setDiscard('');resume.reset();remove.reset();}
  return <>
    <Button variant="outlined" disabled={!online} onClick={()=>setOpen(true)}>{t('heldBills')}{list.data?.length?' · '+list.data.length:''}</Button>
    <Dialog open={open} fullWidth maxWidth="sm" onClose={close}>
      <DialogTitle>{t('heldBills')}</DialogTitle>
      <DialogContent><Stack spacing={2} sx={{overflowWrap:'anywhere'}}>
        {busy&&!!list.data?.length&&<Alert severity="info">{t('heldBusy')}</Alert>}
        {!online&&<Alert severity="warning">{t('offline')}</Alert>}
        {stale(error)?<Alert severity="warning">{t('heldChanged')}</Alert>:<ErrorBanner error={error}/>}
        <ErrorBanner error={list.error} onRetry={()=>void list.refetch()}/>
        {list.isLoading&&<Loading/>}
        {list.data?.length===0&&<Typography>{t('heldNone')}</Typography>}
        <Stack spacing={1.5} divider={<Divider/>}>
          {list.data?.map(b=><Box key={b.id} data-testid="held-bill">
            <Typography sx={{fontWeight:700}}>{b.label||t('heldNoName')} · {money(b.totalPaise)}</Typography>
            <Typography variant="body2" color="text.secondary">{b.customerName&&b.customerName+' · '}{b.pieces} {t('heldPieces')} · {new Date(b.at).toLocaleString()}{b.cashier&&' · '+b.cashier}</Typography>
            {discard===b.id?<>
              <Typography variant="body2" sx={{mt:1}}>{t('heldDiscardAsk')}</Typography>
              <Button onClick={()=>setDiscard('')}>{t('cancel')}</Button>
              <Button color="error" disabled={!online||working} onClick={()=>remove.mutate(b)}>{t('heldDiscardYes')}</Button>
            </>:<>
              <Button disabled={!online||busy||working} onClick={()=>resume.mutate(b.id)}>{t('heldResume')}</Button>
              <Button color="error" disabled={!online||working} onClick={()=>setDiscard(b.id)}>{t('heldDiscard')}</Button>
            </>}
          </Box>)}
        </Stack>
      </Stack></DialogContent>
      <DialogActions><Button onClick={close}>{t('close')}</Button></DialogActions>
    </Dialog>
  </>;
}

export function HoldDialog({id,body,label,online,paid,onClose,onHeld}:{
  id:string;body:Omit<HoldSale,'label'>;label:string;online:boolean;paid:boolean;onClose():void;onHeld():void;
}){
  const t=useT(),client=useQueryClient();
  const [text,setText]=useState(label);
  const hold=useMutation({retry:false,networkMode:'always',
    mutationFn:(b:HoldSale)=>platform.request('PUT','/sales/held/'+id,b),
    onSuccess:()=>{void client.invalidateQueries({queryKey:['held']});onHeld();}});
  const close=()=>{if(!hold.isPending)onClose();};
  const submit=()=>{if(online&&!hold.isPending)hold.mutate({...body,label:text.trim()});};
  return <Dialog open fullWidth maxWidth="xs" onClose={close}>
    <DialogTitle>{t('heldHold')}</DialogTitle>
    <DialogContent><Stack spacing={2} sx={{pt:1}}>
      <TextField autoFocus label={t('heldName')} value={text} slotProps={{htmlInput:{maxLength:60}}} onChange={e=>setText(e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();submit();}}}/>
      <Typography variant="body2">{t('heldHint')}</Typography>
      {paid&&<Alert severity="warning">{t('heldPaid')}</Alert>}
      {stale(hold.error)?<Alert severity="warning">{t('heldChanged')}</Alert>:<ErrorBanner error={hold.error}/>}
      {!online&&<Alert severity="warning">{t('offline')}</Alert>}
    </Stack></DialogContent>
    <DialogActions>
      <Button disabled={hold.isPending} onClick={close}>{t('cancel')}</Button>
      <Button variant="contained" disabled={!online||hold.isPending} onClick={submit}>{t('heldHold')}</Button>
    </DialogActions>
  </Dialog>;
}
