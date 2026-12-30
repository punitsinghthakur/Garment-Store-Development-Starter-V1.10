import { TextField, Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Tab, Tabs, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { STOCK_PAGE_SIZE, type StockAlerts } from '@garment/contracts';
import { useT } from '../i18n';
import { platform } from '../platform';
import { ErrorBanner, Loading, StatusChip } from '../ui';

const levels={out:'levelOut',critical:'levelCritical',low:'levelLow',closed:'alertClosed'} as const;

export function StockAlertsPanel({home,online,canManage}:{home:boolean;online:boolean;canManage:boolean}) {
  const client=useQueryClient();
  const [schedule,setSchedule]=useState<{time:string;version:number}>();
  const update=useMutation({
    networkMode:'always',retry:false,
    mutationFn:async(input:{time:string;version:number}|{id:number;paused:boolean;version:number})=>{
      if(!online || !canManage) throw new Error(t('offline'));
      if('time' in input) return platform.request('PUT','/stock-alerts/time',input);
      const {id,...body}=input;
      return platform.request('PUT','/stock-alerts/'+id+'/snooze',body);
    },
    onSuccess:()=>setSchedule(undefined),
    onSettled:()=>client.invalidateQueries({queryKey:['inventory','alerts']}),
  });
  const t=useT();
  const [open,setOpen]=useState(false);
  const [closed,setClosed]=useState(false);
  const [page,setPage]=useState(0);
  const alerts=useQuery({
    queryKey:['inventory','alerts',closed,page],
    queryFn:()=>platform.request('GET','/stock-alerts?page='+page+(closed?'&closed=1':'')) as Promise<StockAlerts>,
    enabled:online,refetchInterval:60_000,
  });
  const data=alerts.data;
  if(!online) return null;
  if(!open && !schedule && alerts.error) return <ErrorBanner error={alerts.error} onRetry={()=>void alerts.refetch()}/>;
  if(!open && !schedule && (!data || (!data.active && (home||(!canManage&&!data.closed))))) return null;
  const format=(iso:string)=>new Date(iso).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:data?.timezone});
  const count=closed?data?.closed:data?.active;
  return <>
    {data&&<Box sx={{mb:2}} data-testid="stock-alert-summary">
      {data.active>0?<Alert severity="warning" sx={{'& .MuiAlert-message':{width:'100%'}}}>
        <Stack direction={{xs:'column',sm:'row'}} sx={{alignItems:{xs:'flex-start',sm:'center'},justifyContent:'space-between',gap:1}}>
          <Box>
            <Typography sx={{fontWeight:700}}>{t('stockAlerts')} · {data.active}</Typography>
            {data.reminders>0&&<Typography variant="body2">{t('stockDaily')} · {data.day} · {data.reminders}</Typography>}
          </Box>
          <Button color="inherit" size="small" onClick={()=>setOpen(true)}>{t('alertReview')}</Button>
        </Stack>
      </Alert>:data.closed>0&&<Button onClick={()=>{setClosed(true);setOpen(true);}}>{t('alertHistory')}</Button>}
      {!home&&canManage&&<Button onClick={()=>{update.reset();setSchedule({time:data.time,version:data.scheduleVersion});}}>{t('alertTime')} · {data.time}</Button>}
    </Box>}
    {schedule&&canManage&&<Dialog open fullWidth maxWidth="xs" onClose={()=>{if(!update.isPending)setSchedule(undefined);}}>
      <DialogTitle>{t('alertTime')}</DialogTitle>
      <DialogContent><Stack spacing={2}>
        <Typography>{t('alertTimeHelp')}</Typography>
        <TextField type="time" label={t('alertTime')} helperText={data?.timezone} value={schedule.time} slotProps={{inputLabel:{shrink:true}}}
          onChange={e=>setSchedule({...schedule,time:e.target.value})}/>
        <ErrorBanner error={update.error}/>
      </Stack></DialogContent>
      <DialogActions>
        <Button disabled={update.isPending} onClick={()=>setSchedule(undefined)}>{t('cancel')}</Button>
        <Button variant="contained" disabled={update.isPending||!schedule.time||schedule.time===data?.time} onClick={()=>update.mutate(schedule)}>{t('save')}</Button>
      </DialogActions>
    </Dialog>}
    <Dialog fullWidth maxWidth="sm" open={open} onClose={()=>{setOpen(false);setClosed(false);setPage(0);}}>
      <DialogTitle>{t('stockAlerts')}</DialogTitle>
      <DialogContent>
        <Tabs variant="fullWidth" value={closed?1:0} onChange={(_,value:number)=>{setClosed(value===1);setPage(0);}}>
          <Tab label={t('active')}/><Tab label={t('alertClosed')}/>
        </Tabs>
        <Stack spacing={1.5} sx={{mt:2}}>
          <Typography variant="body2" color="textSecondary">{t('alertHelp')} · {data?.time} · {data?.timezone}</Typography>
          <ErrorBanner error={alerts.error??update.error} onRetry={()=>void alerts.refetch()}/>
          {alerts.isPending?<Loading/>:data?.items.map(item=><Box key={item.id} sx={{border:'1px solid',borderColor:'divider',borderRadius:2,p:1.5,overflowWrap:'anywhere'}}>
            <Typography sx={{fontWeight:700}}>{item.productName}</Typography>
            <Typography variant="body2" color="textSecondary">{[item.sku,item.size,item.color].filter(Boolean).join(' · ')}</Typography>
            <Stack direction="row" sx={{gap:1,my:1,alignItems:'center',flexWrap:'wrap'}}>
              <StatusChip tone={closed?'success':item.level==='low'?'warning':'error'} label={t(levels[item.level])}/>
              <Typography variant="body2">{t(closed?'alertOpening':'availableStock')} {item.quantity} · {t('ruleMin')} {item.minimum}</Typography>
            </Stack>
            <Typography variant="body2" color="textSecondary">{format(item.openedAt)}{item.closedAt&&' → '+format(item.closedAt)}</Typography>
            {item.snoozeUntil&&<Typography variant="body2">{t('pausedStock')} · {format(item.snoozeUntil)}</Typography>}
            {canManage&&!closed&&<Button size="small" disabled={update.isPending}
              onClick={()=>update.mutate({id:item.id,version:item.snoozeVersion,paused:!item.snoozeUntil})}>
              {t(item.snoozeUntil?'resumeStock':'pauseStock')}
            </Button>}
          </Box>)}
          {data&&!data.items.length&&<Typography>{t('alertEmpty')}</Typography>}
          {(page>0||(count??0)>STOCK_PAGE_SIZE)&&<Stack direction="row">
            <Button disabled={!page} onClick={()=>setPage(page-1)}>{t('previous')}</Button>
            <Button disabled={(page+1)*STOCK_PAGE_SIZE>=(count??0)} onClick={()=>setPage(page+1)}>{t('next')}</Button>
          </Stack>}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={()=>{setOpen(false);setClosed(false);setPage(0);}}>{t('close')}</Button></DialogActions>
    </Dialog>
  </>;
}
