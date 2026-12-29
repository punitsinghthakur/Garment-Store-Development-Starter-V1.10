import { Alert, Button, Dialog, DialogActions, DialogContent, Paper, Stack, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { BackupInfo } from '@garment/contracts';
import { useT } from '../i18n';
import { platform } from '../platform';

export function Backups() {
  const t = useT();
  const client = useQueryClient();
  const [chosen, setChosen] = useState<BackupInfo | null>(null);
  const list = useQuery({ queryKey: ['backups'], queryFn: () => platform.request('GET', '/backups') as Promise<BackupInfo[]> });
  const act = useMutation({
    mutationFn: (path: string) => platform.request('POST', path),
    onSettled: () => client.invalidateQueries(),
  });
  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
        <Typography variant="h6">{t('backups')}</Typography>
        <Button variant="contained" disabled={act.isPending} onClick={() => act.mutate('/backups')}>{t('backupNow')}</Button>
        {act.error && <Alert severity="error">{act.error.message}</Alert>}
        {list.data?.length === 0 && <Typography color="text.secondary">{t('empty')}</Typography>}
        {list.data?.map((b) => (
          <Stack key={b.name} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography>{new Date(b.createdAt).toLocaleString()} · {b.reason} · {b.sampleCount}</Typography>
            <Button size="small" disabled={act.isPending} onClick={() => setChosen(b)}>{t('restore')}</Button>
          </Stack>
        ))}
      </Stack>
      <Dialog open={!!chosen} onClose={() => setChosen(null)}>
        <DialogContent>{t('restoreAsk')}</DialogContent>
        <DialogActions>
          <Button onClick={() => setChosen(null)}>{t('cancel')}</Button>
          <Button color="error" onClick={() => { act.mutate(`/backups/${chosen!.name}/restore`); setChosen(null); }}>{t('restore')}</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}
