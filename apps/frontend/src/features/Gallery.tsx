import { Alert, Box, Button, Card, CardActionArea, Chip, Divider, Paper, Stack, TextField, Typography } from '@mui/material';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { PAGE_SIZE, formatRupees, isAdministrator, type Product, type ProductPage, type ProductSource, type ProductSummary, type VariantStock } from '@garment/contracts';
import { useT, type TextKey } from '../i18n';
import { platform } from '../platform';
import { useSession } from '../session';
import { Empty, ErrorBanner, Icon, Loading, PageHeader, Section, StatusChip } from '../ui';
import { ProductView } from './ProductEditor';
import { CategoryBar, useTerms } from './Products';
import { Thumb } from './Thumb';
import { ReceiptEditor } from './Stock';
import { PinReveal } from './VariantTable';

const day = (at: string) => new Date(at).toLocaleDateString('en-IN');
const range = (prices: number[]) => {
  if (!prices.length) return '–';
  const low = Math.min(...prices), high = Math.max(...prices);
  return formatRupees(low) + (high > low ? ` – ${formatRupees(high)}` : '');
};

/** One product as the shop remembers it: photo first, then what it was, what is left and who supplied it. */
function GalleryItem({ item, online, onBack }: { item: ProductSummary; online: boolean; onBack(): void }) {
  const t = useT();
  const { user, permissions } = useSession();
  const [full, setFull] = useState(false);
  const [again, setAgain] = useState<ProductSource[]>();
  const [ordered, setOrdered] = useState(false);
  const query = useQuery({ queryKey: ['product', item.id], queryFn: () => platform.request('GET', `/products/${item.id}`) as Promise<Product> });
  const photo = useQuery({ queryKey: ['photo', item.id], queryFn: () => platform.request('GET', `/products/${item.id}/photo`) as Promise<{ photo: string }> });
  const canStock = permissions.includes('stock.view') || permissions.includes('stock.manage');
  const stock = useQuery({ queryKey: ['product-stock', item.id], enabled: canStock, queryFn: () => platform.request('GET', `/products/${item.id}/stock`) as Promise<VariantStock[]> });
  const p = query.data;
  if (full) return <ProductView id={item.id} online={online} onClose={() => setFull(false)} />;
  const by = new Map(stock.data?.map((s) => [s.variantId, s]));
  const latest = (key: 'lastReceived' | 'lastSold') => stock.data?.map((s) => s[key]).filter((at) => at !== null).sort().at(-1);
  const total = stock.data?.reduce((n, s) => n + s.stock, 0);
  const received = latest('lastReceived'), sold = latest('lastSold');
  const facts: [TextKey, string][] = p ? [
    ['category', [p.category, p.subcategory].filter(Boolean).join(' · ')], ['brand', p.brand], ['fabric', p.fabric], ['design', p.design], ['season', p.season],
    ['galleryPrice', range(p.variants.map((v) => v.pricePaise))],
    ...(stock.data ? [['galleryReceived', received ? day(received) : ''], ['gallerySold', `${stock.data.reduce((n, s) => n + s.sold, 0)} ${t('pieces')}`], ['galleryLastSold', sold ? day(sold) : '']] as [TextKey, string][] : []),
  ] : [];
  const orderable = new Map(p?.active ? p.variants.filter((v) => v.active).map((v) => [v.id, v]) : []);
  const canOrder = canStock && permissions.includes('cost.view');
  // Same dealer, sizes, pieces and rate as that bill; everything stays editable and only a draft order is saved.
  const lines = [...new Map(again?.map((r) => [r.variantId, r])).values()].flatMap((r) => {
    const v = orderable.get(r.variantId);
    return v && p ? [{ variant: { variantId: v.id, productName: p.name, sku: v.sku, size: v.size, color: v.color }, qty: String(r.quantity), cost: r.unitCostPaise ? (r.unitCostPaise / 100).toFixed(2) : '' }] : [];
  });
  return (
    <>
      <PageHeader title={p?.name ?? item.name} actions={
        <>
          {p && !p.active && <StatusChip tone="neutral" label={t('archived')} />}
          {total === 0 && <StatusChip tone="error" label={t('stockOut')} />}
          <Button startIcon={<Icon name="back" />} onClick={onBack}>{t('gallery')}</Button>
        </>
      } />
      <ErrorBanner error={query.error ?? photo.error ?? stock.error} onRetry={() => { void query.refetch(); void photo.refetch(); void stock.refetch(); }} />
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 5fr) minmax(0, 6fr)' }, alignItems: 'start' }}>
        <Box sx={{ borderRadius: '12px', overflow: 'hidden', bgcolor: 'action.hover', color: 'text.secondary', minHeight: 220, display: 'grid', placeItems: 'center' }}>
          {photo.data?.photo
            ? <img src={photo.data.photo} alt={item.name} data-testid="gallery-photo" style={{ width: '100%', maxHeight: '65dvh', objectFit: 'contain', display: 'block' }} />
            : <Icon name="image" sx={{ fontSize: 56, opacity: 0.5 }} />}
        </Box>
        <Stack spacing={2} sx={{ minWidth: 0 }}>
          {!p ? query.isPending && <Loading /> : (
            <>
              <Section actions={<Button variant="outlined" onClick={() => setFull(true)}>{t('galleryOpen')}</Button>} title={t('basicInfo')}>
                <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', overflowWrap: 'anywhere' }}>
                  {facts.filter(([, value]) => value).map(([label, value]) => (
                    <Box key={label}>
                      <Typography variant="caption" color="textSecondary" component="div">{t(label)}</Typography>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>{value}</Typography>
                    </Box>
                  ))}
                </Box>
              </Section>
              <Section title={t('variants')}>
                <Stack spacing={1} divider={<Divider />}>
                  {p.variants.map((v) => (
                    <Stack key={v.id} direction="row" spacing={1} data-testid="gallery-variant" sx={{ justifyContent: 'space-between' }}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography sx={{ fontWeight: 650 }}>{[v.size, v.color].filter(Boolean).join(' / ') || v.sku}{!v.active && ` (${t('archived')})`}</Typography>
                        <Typography variant="body2" color="textSecondary" sx={{ overflowWrap: 'anywhere' }}>{v.sku} · {formatRupees(v.pricePaise)} · MRP {formatRupees(v.mrpPaise)}</Typography>
                      </Box>
                      {by.has(v.id) && <Typography color={by.get(v.id)!.stock ? undefined : 'error'} sx={{ flexShrink: 0, fontWeight: 700 }}>{by.get(v.id)!.stock || t('stockOut')}{by.get(v.id)!.stock > 0 && ` ${t('pieces')}`}</Typography>}
                    </Stack>
                  ))}
                </Stack>
              </Section>
            </>
          )}
          {!!user && isAdministrator(user.role) && permissions.includes('purchases.manage') && (
            <Section title={t('gallerySource')} icon="shop">
              {ordered && <Alert severity="success" sx={{ mb: 1.5 }} onClose={() => setOrdered(false)}>{t('galleryOrdered')}</Alert>}
              {canOrder && p && !orderable.size && <Alert severity="info" sx={{ mb: 1.5 }}>{t('galleryArchived')}</Alert>}
              <PinReveal<ProductSource> url={`/products/${item.id}/dealers`}>{(rows) => (
                <Stack spacing={1.5} divider={<Divider />} sx={{ overflowWrap: 'anywhere' }}>
                  {[...new Map(rows.map((r) => [r.receipt, r])).values()].map((r) => (
                    <Box key={r.receipt} data-testid="gallery-source">
                      <Typography sx={{ fontWeight: 700 }}>{r.name}{r.company && ` · ${r.company}`}</Typography>
                      {(r.phone || r.address) && <Typography variant="body2">{[r.phone, r.address].filter(Boolean).join(' · ')}</Typography>}
                      <Typography variant="body2" color="textSecondary">{r.invoiceNumber} · {day(r.invoiceDate)}</Typography>
                      {rows.filter((x) => x.receipt === r.receipt).map((x, i) => (
                        <Typography key={i} variant="body2">{[x.size, x.color].filter(Boolean).join(' / ')} · {x.quantity} {t('pieces')}
                          {x.unitCostPaise !== undefined && ` · ${t('galleryRate')} ${formatRupees(x.unitCostPaise)}${x.awaitingInvoice ? ` (${t('galleryEstimate')})` : ''}`}</Typography>
                      ))}
                      {canOrder && <Button size="small" variant="outlined" sx={{ mt: 1 }} disabled={!online || !rows.some((x) => x.receipt === r.receipt && orderable.has(x.variantId))}
                        onClick={() => { setOrdered(false); setAgain(rows.filter((x) => x.receipt === r.receipt)); }}>{t('galleryReorder')}</Button>}
                    </Box>
                  ))}
                </Stack>
              )}</PinReveal>
            </Section>
          )}
        </Stack>
      </Box>
      {again?.[0] && <ReceiptEditor draft online={online} canPay={false} initialLines={lines} onClose={() => setAgain(undefined)} onSaved={() => setOrdered(true)}
        initialSupplier={again[0].supplierActive ? { id: again[0].supplierId, name: again[0].name } : undefined} />}
    </>
  );
}

export function Gallery({ online }: { online: boolean }) {
  const t = useT();
  const terms = useTerms();
  const [open, setOpen] = useState<ProductSummary | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [stock, setStock] = useState<'all' | 'out' | 'in'>('all');
  const [page, setPage] = useState(0);
  const query = new URLSearchParams({ q: useDeferredValue(q.trim()), category, stock, page: String(page) }).toString();
  const list = useQuery({ queryKey: ['gallery', query], queryFn: () => platform.request('GET', `/gallery?${query}`) as Promise<ProductPage>, placeholderData: keepPreviousData });
  if (open) return <GalleryItem item={open} online={online} onBack={() => setOpen(null)} />;
  const total = list.data?.total ?? 0;
  const filtered = !!q || !!category || stock !== 'all';
  const categories = terms.data?.filter((c) => c.kind === 'category') ?? [];
  return (
    <>
      <PageHeader title={list.data ? `${total.toLocaleString('en-IN')} ${t('galleryTitle')}` : ' '} />
      <Paper variant="outlined" sx={{ borderRadius: '12px', p: 2 }}>
        <TextField fullWidth size="small" label={t('gallerySearch')} value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
        {categories.length > 0 && <CategoryBar categories={categories} value={category} onChange={(id) => { setCategory(id); setPage(0); }} />}
        <Stack direction="row" spacing={1} useFlexGap role="group" aria-label={t('stock')} sx={{ flexWrap: 'wrap', mt: 1.5 }}>
          {(['all', 'out', 'in'] as const).map((s) => <Chip key={s} clickable label={t(s === 'all' ? 'galleryAll' : s === 'out' ? 'stockOut' : 'galleryIn')} aria-pressed={s === stock}
            color={s === stock ? 'primary' : 'default'} onClick={() => { setStock(s); setPage(0); }} />)}
        </Stack>
      </Paper>
      <ErrorBanner error={list.error} onRetry={() => void list.refetch()} />
      {list.isPending && <Loading rows={6} />}
      {list.data && total === 0 && <Paper variant="outlined" sx={{ borderRadius: '12px' }}><Empty icon="image" text={t(filtered ? 'nothingFound' : 'galleryEmpty')} action={
        filtered && <Button onClick={() => { setQ(''); setCategory(''); setStock('all'); setPage(0); }}>{t('clearFilters')}</Button>} /></Paper>}
      <Box sx={{ display: 'grid', gap: { xs: 1, sm: 2 }, gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(auto-fill, minmax(190px, 1fr))' } }}>
        {list.data?.items.map((p) => (
          <Card key={p.id} variant="outlined" data-testid="gallery-card" sx={{ borderRadius: '12px', minWidth: 0 }}>
            <CardActionArea onClick={() => { setOpen(p); window.scrollTo(0, 0); }} sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start' }}>
              <Thumb product={p} height={190} />
              <Box sx={{ p: 1.25, minWidth: 0, overflowWrap: 'anywhere' }}>
                <Typography sx={{ fontWeight: 650, lineHeight: 1.35 }}>{p.name}</Typography>
                <Typography variant="body2" color={p.stock ? 'textSecondary' : 'error'}>{p.stock ? `${t('stock')}: ${p.stock.toLocaleString('en-IN')}` : t('stockOut')}{!p.active && ` · ${t('archived')}`}</Typography>
              </Box>
            </CardActionArea>
          </Card>
        ))}
      </Box>
      {total > PAGE_SIZE && (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'center' }}>
          <Button disabled={page === 0} onClick={() => setPage(page - 1)}>{t('previous')}</Button>
          <Typography>{page * PAGE_SIZE + 1}–{Math.min(total, (page + 1) * PAGE_SIZE)} / {total}</Typography>
          <Button disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>{t('next')}</Button>
        </Stack>
      )}
    </>
  );
}
