import {Alert,Button,Checkbox,Dialog,DialogActions,DialogContent,DialogTitle,FormControlLabel,MenuItem,Stack,TextField,Typography} from '@mui/material';
import {useState} from 'react';
import {useMutation,useQueryClient} from '@tanstack/react-query';
import {stockBuckets,transferSchema,type StockBucket,type StockItem} from '@garment/contracts';
import {useT} from '../i18n';
import {platform} from '../platform';
import {ErrorBanner} from '../ui';

export const bucketLabels={available:'availableStock',reserved:'reserved',quarantine:'quarantine',damaged:'damaged'} as const;

export function MoveStock({item,online,close}:{item:StockItem;online:boolean;close():void}) {
  const t=useT(),client=useQueryClient();
  const [requestId]=useState(()=>crypto.randomUUID());
  const [from,setFrom]=useState<StockBucket>(()=>stockBuckets.find(k=>item[k]>0)??'available');
  const [to,setTo]=useState<StockBucket>(from==='available'?'reserved':'available');
  const [qty,setQty]=useState(''),[reason,setReason]=useState('');
  const [inspected,setInspected]=useState(false);
  const quantity=/^\d+$/.test(qty)?Number(qty):0;
  const needsCheck=(from==='damaged'||from==='quarantine')&&(to==='available'||to==='reserved');
  const parsed=transferSchema.safeParse({requestId,revision:item.movementRevision,from,to,quantity,reason,inspected:needsCheck&&inspected});
  const valid=online&&parsed.success&&quantity<=item[from];
  const save=useMutation({
    retry:false,networkMode:'always',
    mutationFn:async()=>{
      if(!valid||!parsed.success) throw new Error(t('countChanged'));
      return platform.request('POST','/inventory/'+item.variantId+'/transfer',parsed.data);
    },
    onSuccess:()=>{close();void client.invalidateQueries();},
    onError:()=>void client.invalidateQueries({queryKey:['inventory']}),
  });
  return <Dialog fullWidth maxWidth="xs" open onClose={()=>{if(!save.isPending)close();}}>
    <DialogTitle>{t('moveStock')}</DialogTitle>
    <DialogContent><Stack spacing={2}>
      <Typography sx={{fontWeight:700,overflowWrap:'anywhere'}}>{[item.productName,item.sku,item.size,item.color].filter(Boolean).join(' · ')}</Typography>
      <TextField select label={t('moveFrom')} value={from} disabled={save.isPending} onChange={e=>{
        const value=e.target.value as StockBucket;
        if(value===to)setTo(from);
        setFrom(value);setInspected(false);
      }}>
        {stockBuckets.map(k=><MenuItem value={k} key={k} disabled={!item[k]}>{t(bucketLabels[k])} · {item[k]}</MenuItem>)}
      </TextField>
      <TextField select label={t('moveTo')} value={to} disabled={save.isPending} onChange={e=>{setTo(e.target.value as StockBucket);setInspected(false);}}>
        {stockBuckets.map(k=><MenuItem value={k} key={k} disabled={k===from}>{t(bucketLabels[k])} · {item[k]}</MenuItem>)}
      </TextField>
      <TextField label={t('moveQty')} value={qty} required disabled={save.isPending} error={!!qty&&(!quantity||quantity>item[from])}
        slotProps={{htmlInput:{inputMode:'numeric',maxLength:10}}} onChange={e=>setQty(e.target.value)}/>
      <TextField required label={t('reason')} value={reason} disabled={save.isPending} slotProps={{htmlInput:{maxLength:240}}} onChange={e=>setReason(e.target.value)}/>
      {needsCheck&&<FormControlLabel label={t('inspectedStock')} control={<Checkbox checked={inspected} disabled={save.isPending} onChange={e=>setInspected(e.target.checked)}/>}/>}
      {quantity>0&&quantity<=item[from]&&<Alert severity="info">
        {t(bucketLabels[from])} {item[from]} → {item[from]-quantity}<br/>
        {t(bucketLabels[to])} {item[to]} → {item[to]+quantity}<br/>
        {t('onsite')} · {item.onsite}
      </Alert>}
      <ErrorBanner error={save.error}/>
    </Stack></DialogContent>
    <DialogActions>
      <Button disabled={save.isPending} onClick={close}>{t('cancel')}</Button>
      <Button variant="contained" disabled={!valid||save.isPending} onClick={()=>save.mutate()}>{t('confirmMove')}</Button>
    </DialogActions>
  </Dialog>;
}
