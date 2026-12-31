import {
  Alert, Box, Button, Card, CardActionArea, Chip, InputAdornment, Paper, Stack, Tab, Tabs,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { PAGE_SIZE, formatRupees, type ProductPage, type ProductSummary, type ScanResult, type Term, type VariantPage } from '@garment/contracts';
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
import { VariantTable } from './VariantTable';

export const useTerms = () => useQuery({ queryKey: ['terms'], queryFn: () => platform.request('GET', '/terms') as Promise<Term[]> });

const priceRange = (p: ProductSummary) =>
  p.variantCount === 0 ? '–' : formatRupees(p.minPricePaise) + (p.maxPricePaise > p.minPricePaise ? ` – ${formatRupees(p.maxPricePaise)}` : '');
const skus = (p: ProductSummary) => (p.variantCount > 1 ? `${p.sku} +${p.variantCount - 1}` : p.sku);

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
              {p.sizes && <Typography variant="body2" sx={{ fontWeight: 600, mt: 0.5, overflowWrap: 'anywhere' }}>{t('size')}: {p.sizes}</Typography>}
              <Stack direction="row" useFlexGap spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', mt: 0.5 }}>
                <Typography sx={{ fontWeight: 700 }}>{priceRange(p)}</Typography>
                <Typography variant="body2" color="textSecondary">{t('stock')}: {p.stock.toLocaleString('en-IN')}</Typography>
                {!p.active && <StatusChip tone="neutral" label={t('archived')} />}
              </Stack>
            </Box>
          </CardActionArea>
        </Card>
      ))}
    </Box>
  );
}

/** Main categories, and under the chosen one its own types. On a phone the row slides sideways. */
export function CategoryBar({ categories, value, onChange }: { categories: Term[]; value: string; onChange(id: string): void }) {
  const t = useT();
  const main = categories.find((c) => c.id === value)?.parentId ?? value;
  const types = categories.filter((c) => main && c.parentId === main);
  const row = (label: string, chips: { id: string; name: string }[], chosen: string) => (
    <Box role="group" aria-label={label} sx={{ display: 'flex', gap: 1, mt: 1.5, flexWrap: { xs: 'nowrap', sm: 'wrap' }, overflowX: { xs: 'auto', sm: 'visible' }, p: 0.25 }}>
      {chips.map((c) => <Chip key={c.id} label={c.name} clickable aria-pressed={c.id === chosen} color={c.id === chosen ? 'primary' : 'default'} variant={c.id === chosen ? 'filled' : 'outlined'}
        sx={{ flexShrink: 0, height: 36 }} onClick={() => onChange(c.id)} />)}
    </Box>
  );
  return (
    <>
      {row(t('category'), [{ id: '', name: t('allCategories') }, ...categories.filter((c) => !c.parentId)], main)}
      {types.length > 0 && row(t('subcategory'), [{ id: main, name: t('allTypes') }, ...types], value)}
    </>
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
  const table = !phone && view === 'list';
  const rows = useQuery({
    queryKey: ['variant-rows', query],
    enabled: table,
    queryFn: () => platform.request('GET', `/variants?${query}`) as Promise<VariantPage>,
    placeholderData: keepPreviousData,
  });
  const cards = useQuery({
    queryKey: ['products', query],
    enabled: !table,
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
  const list = table ? rows : cards;
  const total = list.data?.total ?? 0;
  const products = table ? rows.data?.products ?? 0 : total;
  const filtered = !!q || !!category;
  return (
    <>
      <PageHeader title={list.data ? `${products.toLocaleString('en-IN')} ${t(filtered ? 'found' : 'products')}${table && total > products ? ` · ${total.toLocaleString('en-IN')} ${t('variantsShort')}` : ''}` : ' '} actions={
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
          <CameraScanner label={t('camera')} onResult={(c) => scan.mutate(c)} />
        </Stack>
        {categories.length > 0 && <CategoryBar categories={categories} value={category} onChange={filter(setCategory)} />}
        <Stack direction="row" sx={{ alignItems: 'center', mt: 1 }}>
          <Tabs value={status} onChange={(_, v) => filter(setStatus)(v)} sx={{ flex: 1 }}>
            <Tab value="active" label={t('active')} />
            <Tab value="archived" label={t('archived')} />
          </Tabs>
          {!phone && (
            <ToggleButtonGroup exclusive size="small" color="primary" value={view} onChange={(_, v: typeof view | null) => { if (v) { setView(v); setPage(0); } }}>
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
      {table && rows.data && rows.data.total > 0 && <VariantTable items={rows.data.items} online={online} onOpen={setOpen} />}
      {!table && cards.data && cards.data.total > 0 && <ProductGrid items={cards.data.items} onOpen={setOpen} phone={phone} />}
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
