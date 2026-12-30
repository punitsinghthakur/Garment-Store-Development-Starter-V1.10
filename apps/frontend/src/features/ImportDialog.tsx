import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { IMPORT_COLUMNS, type ImportPreview } from '@garment/contracts';
import { useError, useT } from '../i18n';
import { platform } from '../platform';
import { useSave } from '../session';
import { usePhone } from '../ui';

const TEMPLATE = [
  IMPORT_COLUMNS.join(','),
  'Oxford Shirt,Shirts,Formal,Example Brand,men,Cotton,Plain,,pcs,6205,L,Blue,,,999,799,700,500,5,3',
  'Oxford Shirt,Shirts,Formal,Example Brand,men,Cotton,Plain,,pcs,6205,XL,Black,,,999,799,700,500,5,3',
].join('\r\n');

export function ImportDialog({ onClose }: { onClose(): void }) {
  const t = useT();
  const showError = useError();
  const [file, setFile] = useState<{ csv: string; requestId: string } | null>(null);
  const check = useMutation({
    mutationFn: async (f: File) => {
      const next = { csv: await f.text(), requestId: crypto.randomUUID() };
      const preview = (await platform.request('POST', '/imports/products/validate', { csv: next.csv })) as ImportPreview;
      return { next, preview };
    },
    onMutate: () => setFile(null),
    onSuccess: ({ next }) => setFile(next),
  });
  const commit = useSave<{ csv: string; requestId: string }>('POST', () => '/imports/products/commit');
  const preview = check.data?.preview;
  const ready = !!file && !!preview && preview.errors.length === 0 && preview.newVariants > 0;
  return (
    <Dialog open fullWidth fullScreen={usePhone()} onClose={onClose}>
      <DialogTitle>{t('importCsv')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography>{t('importHelp')}</Typography>
          <Stack direction="row" spacing={1}>
            <Button component="a" download="products-template.csv" href={`data:text/csv;charset=utf-8,%EF%BB%BF${encodeURIComponent(TEMPLATE)}`}>{t('template')}</Button>
            <Button component="label" variant="outlined" disabled={check.isPending || commit.isPending}>
              {t('chooseFile')}
              <input hidden type="file" accept=".csv,text/csv" data-testid="csv-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { commit.reset(); check.mutate(f); } }} />
            </Button>
          </Stack>
          {check.error && <Alert severity="error">{showError(check.error)}</Alert>}
          {commit.error && <Alert severity="error">{showError(commit.error)}</Alert>}
          {preview && !commit.isSuccess && (
            <Typography data-testid="import-preview">
              {t('rows')}: {preview.rows} · {t('newProducts')}: {preview.newProducts} · {t('willCreate')}: {preview.newVariants} · {t('skipped')}: {preview.skipped}
            </Typography>
          )}
          {preview && preview.errors.length > 0 && (
            <Alert severity="error">
              {t('fixErrors')}
              {preview.errors.slice(0, 50).map((e) => <div key={e.line}>{t('line')} {e.line}: {e.message}</div>)}
            </Alert>
          )}
          {commit.isSuccess && <Alert>{t('imported')}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('close')}</Button>
        <Button variant="contained" disabled={!ready || commit.isPending || commit.isSuccess} onClick={() => commit.mutate(file!)}>{t('importNow')}</Button>
      </DialogActions>
    </Dialog>
  );
}
