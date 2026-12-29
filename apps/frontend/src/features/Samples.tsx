import { Alert, Button, Dialog, DialogActions, DialogContent, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { PrintJob, SampleRecord } from '@garment/contracts';
import { useT } from '../i18n';
import { platform } from '../platform';
import { CameraScanner } from './Scanner';

export function Samples({ online }: { online: boolean }) {
  const t = useT();
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [printer, setPrinter] = useState('');
  const [code, setCode] = useState('');
  const [uncertain, setUncertain] = useState<PrintJob | null>(null);
  // Kept until success, so pressing Save again after a lost answer cannot create a second record.
  const requestId = useRef<string>(crypto.randomUUID());
  const refresh = () => client.invalidateQueries();

  const samples = useQuery({ queryKey: ['samples'], queryFn: () => platform.request('GET', '/samples') as Promise<SampleRecord[]> });
  const printers = useQuery({ queryKey: ['printers'], queryFn: () => platform.request('GET', '/printers') as Promise<string[]> });
  const jobs = useQuery({ queryKey: ['jobs'], queryFn: () => platform.request('GET', '/print-jobs') as Promise<PrintJob[]> });
  const selected = printer || printers.data?.[0] || '';

  const save = useMutation({
    mutationFn: () => platform.request('POST', '/samples', { requestId: requestId.current, name, quantity: Number(quantity) }),
    onSuccess: () => {
      requestId.current = crypto.randomUUID();
      setName('');
      return refresh();
    },
  });
  const print = useMutation({
    mutationFn: (sampleId: string) => platform.request('POST', '/print-jobs', { requestId: crypto.randomUUID(), sampleId, printer: selected }),
    onSettled: refresh,
  });
  const retry = useMutation({
    mutationFn: (v: { id: string; confirmDuplicate: boolean }) =>
      platform.request('POST', `/print-jobs/${v.id}/retry`, { confirmDuplicate: v.confirmDuplicate }),
    onSettled: refresh,
  });
  const find = useMutation({
    mutationFn: (value: string) => platform.request('GET', `/samples/by-code/${encodeURIComponent(value.trim())}`) as Promise<SampleRecord>,
  });
  const edited = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    requestId.current = crypto.randomUUID();
    set(e.target.value);
  };
  const error = save.error ?? print.error ?? retry.error;

  return (
    <>
      <Paper sx={{ p: 2 }} component="form" onSubmit={(e: React.FormEvent) => { e.preventDefault(); save.mutate(); }}>
        <Typography variant="h6">{t('samples')}</Typography>
        {error && <Alert severity="error">{error.message}</Alert>}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ my: 1 }}>
          <TextField size="small" required label={t('name')} value={name} onChange={edited(setName)} />
          <TextField size="small" required type="number" label={t('quantity')} value={quantity} onChange={edited(setQuantity)} />
          <Button type="submit" variant="contained" disabled={!online || save.isPending || !name.trim()}>{t('save')}</Button>
          <TextField size="small" select label={t('printer')} value={selected} onChange={(e) => setPrinter(e.target.value)} sx={{ minWidth: 200 }}>
            {(printers.data ?? []).map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
          </TextField>
        </Stack>
        {samples.data?.length === 0 && <Typography color="text.secondary">{t('empty')}</Typography>}
        {samples.data?.map((s) => (
          <Stack key={s.id} direction="row" spacing={1} data-testid="sample" sx={{ alignItems: 'center' }}>
            <Typography sx={{ flex: 1 }}>{s.name} × {s.quantity} <small>{s.code}</small></Typography>
            <Button size="small" disabled={!online || !selected || print.isPending} onClick={() => print.mutate(s.id)}>{t('print')}</Button>
          </Stack>
        ))}
      </Paper>
      <Paper sx={{ p: 2 }}>
        <Typography variant="h6">{t('jobs')}</Typography>
        {jobs.data?.length === 0 && <Typography color="text.secondary">{t('empty')}</Typography>}
        {jobs.data?.map((j) => (
          <Stack key={j.id} direction="row" spacing={1} data-testid="job" data-status={j.status} sx={{ alignItems: 'center' }}>
            <Typography sx={{ flex: 1 }}>{j.printer}: {t(j.status)} ({j.attempts}) {j.error}</Typography>
            {j.status !== 'queued' && j.status !== 'printing' && (
              <Button size="small" disabled={!online} onClick={() => j.status === 'failed' ? retry.mutate({ id: j.id, confirmDuplicate: false }) : setUncertain(j)}>{t('retry')}</Button>
            )}
          </Stack>
        ))}
      </Paper>
      <Paper sx={{ p: 2 }}>
        <Typography variant="h6">{t('scan')}</Typography>
        <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
          <Stack direction="row" spacing={1} component="form" onSubmit={(e: React.FormEvent) => { e.preventDefault(); find.mutate(code); setCode(''); }}>
            <TextField size="small" label={t('scanHint')} value={code} onChange={(e) => setCode(e.target.value)} />
            <Button type="submit" disabled={!code.trim()}>{t('find')}</Button>
          </Stack>
          <CameraScanner label={t('camera')} onResult={(v) => find.mutate(v)} />
          {find.data && <Alert data-testid="scan-result">{find.data.code}: {find.data.name} × {find.data.quantity}</Alert>}
          {find.error && <Alert severity="error">{find.error.message}</Alert>}
        </Stack>
      </Paper>
      <Dialog open={!!uncertain} onClose={() => setUncertain(null)}>
        <DialogContent>{t('mayBePrinted')}</DialogContent>
        <DialogActions>
          <Button onClick={() => setUncertain(null)}>{t('cancel')}</Button>
          <Button onClick={() => { retry.mutate({ id: uncertain!.id, confirmDuplicate: true }); setUncertain(null); }}>{t('yes')}</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
