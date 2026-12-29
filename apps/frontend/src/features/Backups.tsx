import { Alert, Button, Dialog, DialogActions, DialogContent, Paper, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { BackupInfo } from '@garment/contracts';
import { useError, useT } from '../i18n';
import { useSession } from '../session';
import { platform } from '../platform';

export function Backups() {
  const t = useT();
  const client = useQueryClient();
  const [chosen, setChosen] = useState<BackupInfo | null>(null);
  const [password, setPassword] = useState('');
  const { user } = useSession();
  const showError = useError();
  const close = () => {
    setChosen(null);
    setPassword('');
  };
  const list = useQuery({ queryKey: ['backups'], queryFn: () => platform.request('GET', '/backups') as Promise<BackupInfo[]> });
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => platform.request('POST', path, body),
    onSettled: () => client.invalidateQueries(),
  });
  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
        <Typography variant="h6">{t('backups')}</Typography>
        <Button variant="contained" disabled={act.isPending} onClick={() => act.mutate({ path: '/backups' })}>{t('backupNow')}</Button>
        {act.error && <Alert severity="error">{showError(act.error)}</Alert>}
        {list.data?.length === 0 && <Typography color="text.secondary">{t('empty')}</Typography>}
        {list.data?.map((b) => (
          <Stack key={b.name} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography>{new Date(b.createdAt).toLocaleString()} · {b.reason} · {b.sampleCount}</Typography>
            {user?.role === 'owner' && <Button size="small" disabled={act.isPending} onClick={() => setChosen(b)}>{t('restore')}</Button>}
          </Stack>
        ))}
      </Stack>
      <Dialog open={!!chosen} onClose={close}>
        <DialogContent>
          <Typography sx={{ mb: 2 }}>{t('restoreAsk')}</Typography>
          <TextField fullWidth type="password" label={t('currentPassword')} value={password} onChange={(e) => setPassword(e.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={close}>{t('cancel')}</Button>
          <Button color="error" disabled={!password} onClick={() => { act.mutate({ path: `/backups/${chosen!.name}/restore`, body: { currentPassword: password } }); close(); }}>{t('restore')}</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}
