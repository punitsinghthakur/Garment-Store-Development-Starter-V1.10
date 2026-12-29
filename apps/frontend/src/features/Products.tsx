import {
  Alert, Box, Button, Card, CardActionArea, InputAdornment, MenuItem, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { PAGE_SIZE, formatRupees, type ProductPage, type ProductSummary, type ScanResult, type Term } from '@garment/contracts';
import { useT } from '../i18n';
import { platform } from '../platform';
import { useSession } from '../session';
import { Empty, ErrorBanner, Icon, Loading, PageHeader, StatusChip, usePhone, useStored } from '../ui';
import type { ProductAction } from './Home';
import { ListsDialog } from './ListsDialog';
import { ImportDialog } from './ImportDialog';
import { NewProduct, ProductView } from './ProductEditor';
import { CameraScanner } from './Scanner';
import { Thumb } from './Thumb';

export const useTerms = () => useQuery({ queryKey: ['terms'], queryFn: () => platform.request('GET', '/terms') as Promise<Term[]> });

const priceRange = (p: ProductSummary) =>
  p.variantCount === 0 ? '–' : formatRupees(p.minPricePaise) + (p.maxPricePaise > p.minPricePaise ? ` – ${formatRupees(p.maxPricePaise)}` : '');
const skus = (p: ProductSummary) => (p.variantCount > 1 ? `${p.sku} +${p.variantCount - 1}` : p.sku);

function ProductTable({ items, onOpen }: { items: ProductSummary[]; onOpen(id: string): void }) {
  const t = useT();
  return (
    <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: '12px' }}>
      <Table size="small">
        <TableHead><TableRow><TableCell>{t('productName')}</TableCell><TableCell>{t('brand')}</TableCell><TableCell>{t('category')}</TableCell><TableCell align="right">{t('variants')}</TableCell><TableCell align="right">{t('price')}</TableCell><TableCell>{t('status')}</TableCell></TableRow></TableHead>
        <TableBody>
          {items.map((p) => (
            <TableRow key={p.id} hover data-testid="product" sx={{ cursor: 'pointer' }} onClick={() => onOpen(p.id)}>
              <TableCell>
                <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
                  <Thumb product={p} width={40} height={40} />
                  <Box sx={{ minWidth: 0 }}>
                    <Button size="small" sx={{ p: 0, minWidth: 0, minHeight: 0, textAlign: 'left', lineHeight: 1.4, fontSize: '0.9rem', overflowWrap: 'anywhere' }} onClick={(e) => { e.stopPropagation(); onOpen(p.id); }}>{p.name}</Button>
                    <Typography variant="caption" color="textSecondary" component="div">{skus(p)}</Typography>
                  </Box>
                </Stack>
              </TableCell>
              <TableCell>{p.brand || '–'}</TableCell><TableCell>{p.category || '–'}</TableCell><TableCell align="right">{p.variantCount}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{priceRange(p)}</TableCell>
              <TableCell><StatusChip tone={p.active ? 'success' : 'neutral'} label={t(p.active ? 'forSale' : 'archived')} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function ProductGrid({ items, onOpen, phone }: { items: ProductSummary[]; onOpen(id: string): void; phone: boolean }) {
  const t = useT();
  return (
    <Box sx={{ display: 'grid', gap: phone ? 1 : 2, gridTemplateColumns: phone ? '1fr' : 'repeat(auto-fill, minmax(210px, 1fr))' }}>
      {items.map((p) => (
        <Card key={p.id} variant="outlined" data-testid="product" sx={{ borderRadius: '12px', minWidth: 0 }}>
          <CardActionArea onClick={() => onOpen(p.id)} sx={{ height: '100%', display: 'flex', flexDirection: phone ? 'row' : 'column', alignItems: phone ? 'center' : 'stretch', justifyContent: 'flex-start', gap: 1.5, p: 1.5 }}>
            <Thumb product={p} width={phone ? 64 : '100%'} height={phone ? 64 : 150} />
            <Box sx={{ minWidth: 0, flex: phone ? 1 : undefined, width: phone ? undefined : '100%' }}>
              <Typography sx={{ fontWeight: 650, lineHeight: 1.35, overflowWrap: 'anywhere' }}>{p.name}</Typography>
              <Typography variant="body2" color="textSecondary">{[p.brand, p.category].filter(Boolean).join(' · ') || skus(p)}</Typography>
              <Stack direction="row" useFlexGap spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', mt: 0.5 }}>
                <Typography sx={{ fontWeight: 700 }}>{priceRange(p)}</Typography>
                <Typography variant="body2" color="textSecondary">{p.variantCount} {t('variantsShort')}</Typography>
                {!p.active && <StatusChip tone="neutral" label={t('archived')} />}
              </Stack>
            </Box>
          </CardActionArea>
        </Card>
      ))}
    </Box>
  );
}

export function Products({ online, start }: { online: boolean; start: ProductAction }) {
  const t = useT();
  const phone = usePhone();
  const { permissions } = useSession();
  const canEdit = permissions.includes('catalog.manage');
  const desktop = platform.kind === 'desktop';
  const terms = useTerms();
  const [view, setView] = useStored('catalogView', ['list', 'grid'] as const, 'list');
  const [open, setOpen] = useState<string | null>(start === 'add' && canEdit ? 'new' : null); // product id, or 'new'
  const [importing, setImporting] = useState(start === 'import' && canEdit && desktop);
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
  const filtered = !!q || !!category;
  return (
    <>
      <PageHeader title={list.data ? `${total.toLocaleString('en-IN')} ${t(filtered ? 'found' : 'products')}` : ' '} actions={
        <>
          {canEdit && <Button startIcon={<Icon name="edit" />} disabled={!online} onClick={() => setRenaming(true)}>{t('lists')}</Button>}
          {canEdit && desktop && <Button startIcon={<Icon name="upload" />} onClick={() => setImporting(true)}>{t('importCsv')}</Button>}
          {canEdit && <Button variant="contained" startIcon={<Icon name="add" />} disabled={!online} onClick={() => setOpen('new')}>{t('addProduct')}</Button>}
        </>
      } />
      <Paper variant="outlined" sx={{ borderRadius: '12px', px: 2, pt: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ alignItems: { md: 'flex-start' } }}>
          {/* A USB scanner types the code and presses Enter: open that exact item. */}
          <TextField autoFocus fullWidth size="small" label={t('search')} value={q} onChange={(e) => filter(setQ)(e.target.value)}
            slotProps={{ input: { startAdornment: <InputAdornment position="start"><Icon name="search" /></InputAdornment> } }}
            onKeyDown={(e) => { if (e.key === 'Enter' && /^\d{8,14}$/.test(q.trim())) { scan.mutate(q); setQ(''); } }} />
          <TextField select size="small" label={t('category')} value={category} onChange={(e) => filter(setCategory)(e.target.value)} sx={{ minWidth: 200 }}>
            <MenuItem value="">{t('allCategories')}</MenuItem>
            {categories.filter((c) => !c.parentId).flatMap((c) => [c, ...categories.filter((s) => s.parentId === c.id)]).map((c) => (
              <MenuItem key={c.id} value={c.id}>{c.parentId ? `– ${c.name}` : c.name}</MenuItem>
            ))}
          </TextField>
          <CameraScanner label={t('camera')} onResult={(c) => scan.mutate(c)} />
        </Stack>
        <Stack direction="row" sx={{ alignItems: 'center', mt: 1 }}>
          <Tabs value={status} onChange={(_, v) => filter(setStatus)(v)} sx={{ flex: 1 }}>
            <Tab value="active" label={t('active')} />
            <Tab value="archived" label={t('archived')} />
          </Tabs>
          {!phone && (
            <ToggleButtonGroup exclusive size="small" color="primary" value={view} onChange={(_, v: typeof view | null) => v && setView(v)}>
              <ToggleButton value="list" aria-label={t('viewList')}><Icon name="list" fontSize="small" /></ToggleButton>
              <ToggleButton value="grid" aria-label={t('viewGrid')}><Icon name="grid" fontSize="small" /></ToggleButton>
            </ToggleButtonGroup>
          )}
        </Stack>
      </Paper>
      <ErrorBanner error={scan.error} />
      <ErrorBanner error={list.error} onRetry={() => void list.refetch()} />
      {list.isPending && <Loading rows={6} />}
      {list.data && total === 0 && (
        <Paper variant="outlined" sx={{ borderRadius: '12px' }}>
          <Empty icon="products" text={filtered ? t('nothingFound') : undefined} action={
            filtered && <Button onClick={() => { setQ(''); setCategory(''); setPage(0); }}>{t('clearFilters')}</Button>
          } />
        </Paper>
      )}
      {total > 0 && (phone || view === 'grid'
        ? <ProductGrid items={list.data!.items} onOpen={setOpen} phone={phone} />
        : <ProductTable items={list.data!.items} onOpen={setOpen} />)}
      {total > PAGE_SIZE && (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'center' }}>
          <Button disabled={page === 0} onClick={() => setPage(page - 1)}>{t('previous')}</Button>
          <Typography>{page * PAGE_SIZE + 1}–{Math.min(total, (page + 1) * PAGE_SIZE)} / {total}</Typography>
          <Button disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>{t('next')}</Button>
        </Stack>
      )}
      {renaming && <ListsDialog onClose={() => setRenaming(false)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
      {!online && <Alert severity="warning">{t('offline')}</Alert>}
    </>
  );
}
