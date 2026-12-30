import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { INVOICE_PHOTO_LIMIT, INVOICE_PHOTO_PREFIX, type InvoicePhoto } from '@garment/contracts';
import { useT } from '../i18n';
import { platform } from '../platform';
import { ErrorBanner, Loading } from '../ui';

// Store a readable copy without the original filename or camera metadata.
async function preparePhoto(file:File) {
  if (!['image/jpeg','image/png'].includes(file.type) || file.size>12*1024*1024) throw new Error();
  const image=await createImageBitmap(file);
  try {
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,2000/Math.max(image.width,image.height));
    canvas.width=Math.max(1,Math.round(image.width*scale));
    canvas.height=Math.max(1,Math.round(image.height*scale));
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    for (const quality of [0.91,0.82,0.72,0.6,0.48]) {
      const data=canvas.toDataURL('image/jpeg',quality);
      if (data.startsWith(INVOICE_PHOTO_PREFIX) && data.length<=INVOICE_PHOTO_LIMIT) return data;
    }
    throw new Error();
  } finally { image.close(); }
}

export type PhotoDraft = {state:'empty'|'loading'|'invalid'} | {state:'ready';photo:string};

export function PhotoPicker({value,change,disabled}:{value:PhotoDraft;change(v:PhotoDraft):void;disabled:boolean}) {
  const t=useT(), input=useRef<HTMLInputElement>(null);
  const choose=async(file:File)=>{
    change({state:'loading'});
    try { change({state:'ready',photo:await preparePhoto(file)}); }
    catch { change({state:'invalid'}); }
  };
  return <Stack spacing={1}>
    <Stack direction="row" sx={{flexWrap:'wrap',alignItems:'center',gap:1}}>
      <input hidden type="file" data-testid="invoice-picker" accept="image/jpeg,image/png" ref={input}
        disabled={disabled || value.state==='loading'} onChange={e=>{
          const file=e.target.files?.[0];
          e.target.value='';
          if (file) void choose(file);
        }}/>
      {value.state==='ready' ?
        <Box component="img" alt={t('billPhoto')} src={value.photo} sx={{width:'100%',maxHeight:240,objectFit:'contain'}}/> :
        <Button variant="outlined" disabled={disabled || value.state==='loading'} onClick={()=>input.current?.click()}>
          {value.state==='loading'?t('loading'):t('billAttach')}
        </Button>}
      {(value.state==='invalid'||value.state==='ready') &&
        <Button disabled={disabled} onClick={()=>change({state:'empty'})}>{t('billRemovePhoto')}</Button>}
      <Typography variant="body2" color="textSecondary">{t('billPhotoHint')}</Typography>
    </Stack>
    {value.state==='invalid' && <Alert severity="error">{t('billPhotoError')}</Alert>}
  </Stack>;
}

function PhotoDialog({id,close}:{id:string;close():void}) {
  const t=useT();
  const [zoom,setZoom]=useState(false);
  const q=useQuery({queryKey:['invoice-photo',id],gcTime:0,refetchOnWindowFocus:false,
    queryFn:()=>platform.request('GET','/purchases/'+id+'/photo') as Promise<InvoicePhoto>});
  return <Dialog open fullWidth maxWidth="lg" onClose={close}>
    <DialogTitle>{t('billPhoto')}</DialogTitle>
    <DialogContent dividers>
      {q.isPending && <Loading/>}
      <ErrorBanner error={q.error} onRetry={()=>{void q.refetch();}}/>
      {q.data && !q.error && <Box component="img" src={q.data.photo} alt={t('billPhoto')}
        sx={{display:'block',mx:'auto',maxWidth:zoom?'none':'100%',maxHeight:zoom?'none':'65vh'}}/>}
    </DialogContent>
    <DialogActions>
      {q.data && <Button onClick={()=>setZoom(!zoom)}>{t(zoom?'billFit':'billZoom')}</Button>}
      <Button onClick={close}>{t('close')}</Button>
    </DialogActions>
  </Dialog>;
}

export function ViewPhoto({id,online}:{id:string;online:boolean}) {
  const t=useT(),[open,setOpen]=useState(false);
  return <>
    <Button variant="outlined" disabled={!online} onClick={()=>setOpen(true)}>{t('billViewPhoto')}</Button>
    {open && online && <PhotoDialog id={id} close={()=>setOpen(false)}/>}
  </>;
}
