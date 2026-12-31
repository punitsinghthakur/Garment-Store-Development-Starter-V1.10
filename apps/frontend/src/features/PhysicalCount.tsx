import {Alert,Box,Button,Dialog,DialogActions,DialogContent,DialogTitle,Divider,Stack,TextField,Typography} from '@mui/material';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {useState} from 'react';
import {parseRupees,physicalCountSchema,type CountSummary,type StockItem} from '@garment/contracts';
import {useT} from '../i18n';
import {platform} from '../platform';
import {ErrorBanner,Loading} from '../ui';

export function PhysicalCountDialog({item,online,canPrice,close}:{item:StockItem;online:boolean;canPrice:boolean;close():void}) {
  const t=useT(),client=useQueryClient();
  const path='/inventory/'+item.variantId+'/count';
  const [requestId]=useState(()=>crypto.randomUUID());
  const [qty,setQty]=useState(''),[reason,setReason]=useState(''),[cost,setCost]=useState('');
  const [review,setReview]=useState(false);
  const [start,setStart]=useState<CountSummary>();
  const query=useQuery({
    queryKey:['inventory','count',item.variantId],enabled:online,gcTime:0,
    queryFn:()=>platform.request('GET',path) as Promise<CountSummary>,
  });
  const data=start??query.data;
  const stale=start && query.data?.revision!==start.revision;
  const expected=data?.available;
  const counted=/^\d+$/.test(qty)?Number(qty):undefined;
  const difference=counted!==undefined&&expected!==undefined?counted-expected:undefined;
  const opening=data?.onsite===0&&!!counted;
  const mismatch=data&&(data.movements!==expected||data.batches!==expected);
  const parsed=physicalCountSchema.safeParse({requestId,expected,counted,reason,revision:data?.revision,
    unitCostPaise:opening?parseRupees(cost):undefined});
  const blocked=!online||!!query.error||!!stale||!!mismatch||!parsed.success||(!!difference&&data?.pending)||(opening&&!canPrice);
  const save=useMutation({
    networkMode:'always',retry:false,
    mutationFn:async()=>{
      if(blocked||!parsed.success||!review) throw new Error(t('countChanged'));
      return platform.request('POST',path,parsed.data);
    },
    onSuccess:()=>{
      close();
      void client.invalidateQueries();
    },
    onError:()=>void query.refetch(),
  });
  const delta=difference===undefined?'—':(difference>0?'+':'')+difference;
  return <Dialog open fullWidth maxWidth="sm" onClose={()=>{if(!qty&&!save.isPending)close();}}>
    <DialogTitle>{t(review?'countReview':'countTitle')}</DialogTitle>
    <DialogContent>
      <Stack spacing={2}>
        <Typography sx={{fontWeight:700,overflowWrap:'anywhere'}}>{[item.productName,item.sku,item.size,item.color].filter(Boolean).join(' · ')}</Typography>
        <ErrorBanner error={query.error??save.error}/>
        {!online&&<Alert severity="warning">{t('offline')}</Alert>}
        {query.isPending&&online&&<Loading/>}
        {data&&<>
          <Box sx={{p:1.5,bgcolor:'action.hover',borderRadius:2}}>
            {data.onsite!==expected&&<Typography>{t('onsite')} · {data.onsite}</Typography>}
            {([['availableStock',expected],['movementSum',data.movements],['batchSum',data.batches]] as const).map(([key,n])=>
              <Stack key={key} direction="row" sx={{justifyContent:'space-between',gap:1}}>
                <Typography variant="body2">{t(key)}</Typography><Typography sx={{fontWeight:700}}>{n}</Typography>
              </Stack>)}
          </Box>
          {stale||mismatch?<Alert severity="error">{t(stale?'countChanged':'countMismatch')}</Alert>:<>
            {data.pending&&<Alert severity="warning">{t('countInvoice')}</Alert>}
            {!review?<TextField label={t('countPieces')} required value={qty} slotProps={{htmlInput:{inputMode:'numeric',maxLength:10}}}
              onChange={e=>{setStart(data);setQty(e.target.value);}}/>:<Typography>{t('countPieces')} · {qty}</Typography>}
            <Typography variant="h2">{t('countDelta')} · {delta}</Typography>
            {opening&&(!canPrice?<Alert severity="warning">{t('countCostAccess')}</Alert>:
              <TextField label={t('countCost')} required value={cost} disabled={review} onChange={e=>setCost(e.target.value)} slotProps={{htmlInput:{inputMode:'decimal'}}}/>)}
            <TextField multiline minRows={2} label={t('reason')} value={reason} required={!!difference} disabled={review}
              onChange={e=>{setStart(data);setReason(e.target.value);}} slotProps={{htmlInput:{maxLength:240}}}/>
            {review&&<Alert severity={difference?'warning':'info'}>{t(difference?'countPostHelp':'countEqual')}</Alert>}
          </>}
          {!review&&!!data.history.length&&<>
            <Divider/><Typography variant="h3">{t('countHistory')}</Typography>
            {data.history.map((h,i)=><Box key={i}>
              <Typography>{h.expected} → {h.counted} · {new Date(h.at).toLocaleString('en-IN')}</Typography>
              <Typography variant="body2" color="textSecondary" sx={{overflowWrap:'anywhere'}}>{h.reason}</Typography>
            </Box>)}
          </>}
        </>}
      </Stack>
    </DialogContent>
    <DialogActions sx={{flexWrap:'wrap',gap:1}}>
      <Button disabled={save.isPending} onClick={close}>{t('cancel')}</Button>
      {review&&<Button disabled={save.isPending} onClick={()=>setReview(false)}>{t('countEdit')}</Button>}
      <Button variant="contained" disabled={!!blocked||save.isPending} onClick={()=>review?save.mutate():setReview(true)}>
        {t(review?(difference?'countPost':'countSave'):'countReview')}
      </Button>
    </DialogActions>
  </Dialog>;
}
