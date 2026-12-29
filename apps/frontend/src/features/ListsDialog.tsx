import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { TERM_KINDS, type TermKind } from '@garment/contracts';
import { useError, useT } from '../i18n';
import { useSave } from '../session';
import { useTerms } from './Products';

/** Corrects a misspelt category, brand, size or colour everywhere at once. */
export function ListsDialog({ onClose }: { onClose(): void }) {
  const t = useT();
  const showError = useError();
  const terms = useTerms().data ?? [];
  const [kind, setKind] = useState<TermKind>('category');
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const save = useSave<{ id: string; name: string }>('PATCH', (v) => `/terms/${v.id}`, ({ name }) => ({ name }));
  const parent = (parentId: string | null) => terms.find((x) => x.id === parentId)?.name;
  return (
    <Dialog open fullWidth maxWidth="sm" onClose={onClose}>
      <DialogTitle>{t('lists')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography>{t('listsHint')}</Typography>
          <Stack direction="row" spacing={1}>
            {TERM_KINDS.map((k) => <Button key={k} variant={k === kind ? 'contained' : 'text'} onClick={() => { setKind(k); setId(''); setName(''); }}>{t(k)}</Button>)}
          </Stack>
          <TextField select label={t(kind)} value={id} onChange={(e) => { setId(e.target.value); setName(terms.find((x) => x.id === e.target.value)?.name ?? ''); }}>
            {terms.filter((x) => x.kind === kind).map((x) => <MenuItem key={x.id} value={x.id}>{[parent(x.parentId), x.name].filter(Boolean).join(' / ')}</MenuItem>)}
          </TextField>
          <TextField label={t('name')} disabled={!id} value={name} onChange={(e) => setName(e.target.value)} />
          {save.error && <Alert severity="error">{showError(save.error)}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('close')}</Button>
        <Button variant="contained" disabled={!id || !name.trim() || name === terms.find((x) => x.id === id)?.name || save.isPending} onClick={() => save.mutate({ id, name })}>{t('save')}</Button>
      </DialogActions>
    </Dialog>
  );
}
