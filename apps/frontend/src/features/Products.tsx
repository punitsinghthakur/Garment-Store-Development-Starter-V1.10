import {
  Alert, Button, MenuItem, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { PAGE_SIZE, formatRupees, type ProductPage, type ScanResult, type Term } from '@garment/contracts';
import { useError, useT } from '../i18n';
import { platform } from '../platform';
import { useSession } from '../session';
import { ListsDialog } from './ListsDialog';
import { ImportDialog } from './ImportDialog';
import { NewProduct, ProductView } from './ProductEditor';
import { CameraScanner } from './Scanner';

export const useTerms = () => useQuery({ queryKey: ['terms'], queryFn: () => platform.request('GET', '/terms') as Promise<Term[]> });

export function Products({ online }: { online: boolean }) {
  const t = useT();
  const showError = useError();
  const { permissions } = useSession();
  const canEdit = permissions.includes('catalog.manage');
  const terms = useTerms();
  const [open, setOpen] = useState<string | null>(null); // product id, or 'new'
  const [importing, setImporting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const [page, setPage] = useState(0);
  const query = new URLSearchParams({ q: useDeferredValue(q), category, status, page: String(page) }).toString();
  const list = useQuery({
    queryKey: ['products', query],
    queryFn: () => platform.request('GET', `/products?${query}`) as Promise<ProductPage>,
    placeholderData: keepPreviousData,
  });
  const scan = useMutation({
    mutationFn: (code: string) => platform.request('GET', `/barcodes/${encodeURIComponent(code.trim())}`) as Promise<ScanResult>,
    onSuccess: (r) => setOpen(r.productId),
  });
  const filter = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0); };

  if (open === 'new') return <NewProduct online={online} onClose={(id) => setOpen(id ?? null)} />;
  if (open) return <ProductView key={open} id={open} online={online} scanned={scan.data?.productId === open ? scan.data.variantId : undefined} onClose={() => { scan.reset(); setOpen(null); }} />;
  const categories = terms.data?.filter((c) => c.kind === 'category') ?? [];
  const total = list.data?.total ?? 0;
  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={2}>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Typography variant="h6" component="h2" sx={{ flex: 1 }}>{t('products')}</Typography>
          {canEdit && <Button disabled={!online} onClick={() => setRenaming(true)}>{t('lists')}</Button>}
          {canEdit && platform.kind === 'desktop' && <Button onClick={() => setImporting(true)}>{t('importCsv')}</Button>}
          {canEdit && <Button variant="contained" disabled={!online} onClick={() => setOpen('new')}>{t('addProduct')}</Button>}
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          {/* A USB scanner types the code and presses Enter: open that exact item. */}
          <TextField autoFocus fullWidth size="small" label={t('search')} value={q} onChange={(e) => filter(setQ)(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && /^\d{8,14}$/.test(q.trim())) { scan.mutate(q); setQ(''); } }} />
          <TextField select size="small" label={t('category')} value={category} onChange={(e) => filter(setCategory)(e.target.value)} sx={{ minWidth: 200 }}>
            <MenuItem value="">{t('allCategories')}</MenuItem>
            {categories.filter((c) => !c.parentId).flatMap((c) => [c, ...categories.filter((s) => s.parentId === c.id)]).map((c) => (
              <MenuItem key={c.id} value={c.id}>{c.parentId ? `– ${c.name}` : c.name}</MenuItem>
            ))}
          </TextField>
        </Stack>
        <CameraScanner label={t('camera')} onResult={(c) => scan.mutate(c)} />
        {scan.error && <Alert severity="error">{showError(scan.error)}</Alert>}
        {list.error && <Alert severity="error">{showError(list.error)}</Alert>}
        <Tabs value={status} onChange={(_, v) => filter(setStatus)(v)}>
          <Tab value="active" label={t('active')} />
          <Tab value="archived" label={t('archived')} />
        </Tabs>
        {list.data && total === 0 && <Typography color="text.secondary">{t('empty')}</Typography>}
        {total > 0 && (
          <TableContainer>
            <Table size="small">
              <TableHead><TableRow><TableCell>{t('productName')}</TableCell><TableCell>{t('brand')}</TableCell><TableCell>{t('category')}</TableCell><TableCell align="right">{t('variants')}</TableCell><TableCell align="right">{t('price')}</TableCell></TableRow></TableHead>
              <TableBody>
                {list.data!.items.map((p) => (
                  <TableRow key={p.id} hover data-testid="product">
                    <TableCell><Button size="small" sx={{ textTransform: 'none', textAlign: 'left' }} onClick={() => setOpen(p.id)}>{p.name}</Button></TableCell>
                    <TableCell>{p.brand}</TableCell><TableCell>{p.category}</TableCell><TableCell align="right">{p.variantCount}</TableCell>
                    <TableCell align="right">{p.variantCount > 0 && formatRupees(p.minPricePaise)}{p.maxPricePaise > p.minPricePaise && ` – ${formatRupees(p.maxPricePaise)}`}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {total > PAGE_SIZE && (
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Button disabled={page === 0} onClick={() => setPage(page - 1)}>{t('previous')}</Button>
            <Typography>{page * PAGE_SIZE + 1}–{Math.min(total, (page + 1) * PAGE_SIZE)} / {total}</Typography>
            <Button disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>{t('next')}</Button>
          </Stack>
        )}
      </Stack>
      {renaming && <ListsDialog onClose={() => setRenaming(false)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </Paper>
  );
}
