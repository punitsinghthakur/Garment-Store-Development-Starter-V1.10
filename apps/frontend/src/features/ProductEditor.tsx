import {
  Alert, Autocomplete, Button, Chip, Box, Card, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Switch, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useContext, useRef, useState } from 'react';
import {
  AGE_SIZES, FREE_SIZE, GARMENT_CATEGORIES, GENDERS, GST_RATES, LETTER_SIZES, MAX_VARIANTS, WAIST_SIZES, barcodeSchema, formatRupees, garmentCategory, isGarmentSize, newNames,
  parseRupees, priceSchema, productSchema, rupeesInput, sizeOrder, tidySize,
  type PriceChange, type Product, type ProductInput, type TermKind, type Variant, type VariantInput,
} from '@garment/contracts';
import { LangContext, useError, useT, type TextKey } from '../i18n';
import { platform } from '../platform';
import { useSave, useSession } from '../session';
import { Empty, ErrorBanner, Icon, Loading, PageHeader, Section, StatusChip, usePhone } from '../ui';
import { useTerms } from './Products';

const blank: ProductInput = {
  name: '', category: '', subcategory: '', brand: '', gender: '', fabric: '', design: '', season: '', unit: 'pcs', hsn: '', gstRate: null, lowStock: 3,
};
const problems = (p: ProductInput) => {
  const r = productSchema.safeParse(p);
  return new Set(r.success ? [] : r.error.issues.map((i) => String(i.path[0])));
};

function ProductFields({ value, onChange, disabled }: { value: ProductInput; onChange(v: ProductInput): void; disabled: boolean }) {
  const t = useT();
  const lang = useContext(LangContext);
  const terms = useTerms().data ?? [];
  const bad = problems(value);
  const set = (change: Partial<ProductInput>) => onChange({ ...value, ...change });
  const field = (key: 'name' | 'fabric' | 'design' | 'season' | 'unit' | 'hsn', label: TextKey, required = false) => (
    <TextField fullWidth required={required} disabled={disabled} label={t(label)} value={value[key]} error={value[key] !== '' && bad.has(key)} onChange={(e) => set({ [key]: e.target.value })} />
  );
  const parent = terms.find((c) => c.kind === 'category' && !c.parentId && c.name.toLowerCase() === value.category.trim().toLowerCase());
  const pick = (key: 'category' | 'subcategory' | 'brand', options: string[]) => (
    <Autocomplete freeSolo openOnFocus fullWidth disabled={disabled} options={options} inputValue={value[key]} onInputChange={(_, v) => set({ [key]: v })}
      renderInput={(params) => <TextField {...params} label={t(key)} error={bad.has(key)} helperText={key === 'category' && !disabled ? t('categoryHint') : undefined} />} />
  );
  const names = (kind: TermKind, parentId: string | null = null) => terms.filter((x) => x.kind === kind && x.parentId === parentId).map((x) => x.name);
  // The shop's own names first, then the usual garment names it does not have yet.
  const own = names('category');
  const ownTypes = parent ? names('category', parent.id) : [];
  const categories = [...own, ...newNames(GARMENT_CATEGORIES.map((c) => c.name), own, lang)];
  const types = [...ownTypes, ...newNames(garmentCategory(value.category)?.types ?? [], ownTypes, lang)];
  const row = { direction: { xs: 'column', sm: 'row' }, spacing: 2 } as const;
  return (
    <Stack spacing={2}>
      {field('name', 'productName', true)}
      <Stack {...row}>{pick('category', categories)}{pick('subcategory', types)}{pick('brand', names('brand'))}</Stack>
      <Typography variant="body2" color="textSecondary" sx={{ pt: 0.5 }}>{t('moreInfo')}</Typography>
      <Stack {...row}>
        <TextField select fullWidth disabled={disabled} label={t('gender')} value={value.gender} onChange={(e) => set({ gender: e.target.value as ProductInput['gender'] })}>
          {GENDERS.map((g) => <MenuItem key={g} value={g}>{g ? t(g) : '–'}</MenuItem>)}
        </TextField>
        {field('fabric', 'fabric')}{field('design', 'design')}
      </Stack>
      <Stack {...row}>{field('season', 'season')}{field('unit', 'unit', true)}{field('hsn', 'hsn')}</Stack>
      <Stack {...row}>
        <TextField select fullWidth disabled={disabled} label={t('gstRate')} helperText={disabled ? undefined : t('gstHint')} value={value.gstRate ?? ''} onChange={(e) => set({ gstRate: e.target.value === '' ? null : Number(e.target.value) })}>
          <MenuItem value="">–</MenuItem>
          {GST_RATES.map((r) => <MenuItem key={r} value={r}>{r}%</MenuItem>)}
        </TextField>
        <TextField fullWidth disabled={disabled} label={t('lowStock')} helperText={disabled ? undefined : t('lowStockHint')} value={value.lowStock ?? ''} slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, '').slice(0, 6)); set({ lowStock: n || null }); }} />
      </Stack>
    </Stack>
  );
}

interface PriceText { mrp: string; price: string; floor: string; cost: string }
const optional = (s: string) => (s.trim() ? parseRupees(s) : null);
/** Null while the typed amounts do not form a valid price. */
function readPrice(p: PriceText, reason = '') {
  const mrpPaise = parseRupees(p.mrp);
  if ((p.floor.trim() && optional(p.floor) === null) || (p.cost.trim() && optional(p.cost) === null)) return null;
  const r = priceSchema.safeParse({ mrpPaise, pricePaise: p.price.trim() ? parseRupees(p.price) : mrpPaise, floorPaise: optional(p.floor), costPaise: optional(p.cost), reason });
  return r.success ? r.data : null;
}
function PriceFields({ value, onChange }: { value: PriceText; onChange(v: PriceText): void }) {
  const t = useT();
  const { permissions } = useSession();
  const invalid = value.mrp.trim() !== '' && !readPrice(value);
  const field = (key: keyof PriceText) => (
    <TextField fullWidth label={t(key)} required={key === 'mrp'} value={value[key]} error={invalid} slotProps={{ htmlInput: { inputMode: 'decimal' } }} onChange={(e) => onChange({ ...value, [key]: e.target.value })} />
  );
  return (
    <Stack spacing={1}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>{field('mrp')}{field('price')}{field('floor')}{permissions.includes('cost.view') && field('cost')}</Stack>
      <Typography variant="body2" color={invalid ? 'error' : 'textSecondary'}>{t('priceHint')}</Typography>
    </Stack>
  );
}

/** Choose sizes and colours; every combination becomes a variant with the same starting price. */
function VariantBuilder({ existing, category, onChange }: { existing: Variant[]; category: string; onChange(v: VariantInput[] | null): void }) {
  const t = useT();
  const terms = useTerms().data ?? [];
  const { permissions } = useSession();
  const [sizes, setSizes] = useState<string[]>([]);
  const [colors, setColors] = useState<string[]>([]);
  const [badSize, setBadSize] = useState(false);
  const [price, setPrice] = useState<PriceText>({ mrp: '', price: '', floor: '', cost: '' });
  const id = (size: string, color: string) => `${size}\u0000${color}`.toLowerCase();
  const have = new Set(existing.map((v) => id(v.size, v.color)));
  const combine = (ss: string[], cs: string[]) =>
    (ss.length ? ss : ['']).flatMap((size) => (cs.length ? cs : ['']).map((color) => ({ size, color }))).filter((v) => !have.has(id(v.size, v.color)));
  const report = (ss: string[], cs: string[], p: PriceText) => {
    const read = readPrice(p);
    const rows = combine(ss, cs);
    if (!read || rows.length === 0 || rows.length + existing.length > MAX_VARIANTS) return onChange(null);
    const { reason: _r, costPaise, ...prices } = read;
    onChange(rows.map((v) => ({ ...v, sku: '', barcode: '', ...prices, ...(permissions.includes('cost.view') ? { costPaise } : {}) })));
  };
  const clean = (list: string[]) => [...new Map(list.map((s) => s.trim().replace(/\s+/g, ' ').slice(0, 30)).filter(Boolean).map((s) => [s.toLowerCase(), s])).values()];
  const chooseSizes = (list: string[]) => {
    const typed = clean(list.map(tidySize));
    const next = typed.filter(isGarmentSize).sort((a, b) => sizeOrder(a) - sizeOrder(b));
    setBadSize(next.length < typed.length);
    setSizes(next);
    report(next, colors, price);
  };
  const also = garmentCategory(category)?.also;
  const groups: { label: TextKey; sizes: readonly string[] }[] = [
    { label: 'letterSizes', sizes: also === 'free' ? [...LETTER_SIZES, FREE_SIZE] : LETTER_SIZES },
    ...(also === 'waist' ? [{ label: 'waistSizes' as const, sizes: WAIST_SIZES }] : []),
    ...(also === 'age' ? [{ label: 'ageSizes' as const, sizes: AGE_SIZES }] : []),
  ];
  const known = (kind: TermKind) => terms.filter((x) => x.kind === kind).map((x) => x.name);
  const rows = combine(sizes, colors);
  return (
    <Stack spacing={2}>
      {groups.map((g) => (
        <Stack key={g.label} direction="row" useFlexGap spacing={1} role="group" aria-label={t(g.label)} sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <Typography variant="body2" color="textSecondary" sx={{ minWidth: 120 }}>{t(g.label)}</Typography>
          {g.sizes.map((s) => {
            const on = sizes.includes(s);
            return <Chip key={s} label={s} clickable color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'} aria-pressed={on} sx={{ minWidth: 48, height: 40, fontWeight: 650 }}
              onClick={() => chooseSizes(on ? sizes.filter((x) => x !== s) : [...sizes, s])} />;
          })}
        </Stack>
      ))}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <Autocomplete multiple freeSolo autoSelect fullWidth options={known('size').filter(isGarmentSize)} value={sizes} onChange={(_, v) => chooseSizes(v)}
          renderInput={(params) => <TextField {...params} label={t('sizes')} error={badSize} helperText={t(badSize ? 'sizeRule' : 'sizeHint')} />} />
        <Autocomplete multiple freeSolo autoSelect fullWidth options={known('color')} value={colors}
          onChange={(_, v) => { const next = clean(v); setColors(next); report(sizes, next, price); }}
          renderInput={(params) => <TextField {...params} label={t('colors')} helperText={t('enterHint')} />} />
      </Stack>
      <Typography variant="body2" color="textSecondary" sx={{ pt: 0.5 }}>{t('priceSection')}</Typography>
      <PriceFields value={price} onChange={(p) => { setPrice(p); report(sizes, colors, p); }} />
      <Typography data-testid="new-variants">{t('willCreate')}: {rows.length}{rows.length > 0 && rows.length <= 30 && (sizes.length > 0 || colors.length > 0) && ` (${rows.map((v) => [v.color, v.size].filter(Boolean).join(' ')).join(', ')})`}</Typography>
    </Stack>
  );
}

export function NewProduct({ online, onClose }: { online: boolean; onClose(id?: string): void }) {
  const t = useT();
  const [product, setProduct] = useState(blank);
  const [variants, setVariants] = useState<VariantInput[] | null>(null);
  // Kept while the form is open, so pressing Save again after a lost answer cannot make a second product.
  const requestId = useRef<string>(crypto.randomUUID());
  const save = useSave<object>('POST', () => '/products');
  return (
    <>
      <PageHeader title={t('addProduct')} actions={<Button startIcon={<Icon name="back" />} onClick={() => onClose()}>{t('back')}</Button>} />
      <Section title={t('basicInfo')} icon="products"><ProductFields value={product} onChange={setProduct} disabled={false} /></Section>
      <Section title={t('variants')} icon="grid"><VariantBuilder existing={[]} category={product.category} onChange={setVariants} /></Section>
      <ErrorBanner error={save.error} />
      <Stack direction="row" spacing={1}>
        <Button variant="contained" size="large" disabled={!online || !variants || problems(product).size > 0 || save.isPending}
          onClick={() => save.mutate({ requestId: requestId.current, product, variants }, { onSuccess: (p) => onClose((p as Product).id) })}>{t('save')}</Button>
        <Button size="large" onClick={() => onClose()}>{t('cancel')}</Button>
      </Stack>
    </>
  );
}

/** Shrinks a picked photo to at most 800 px and about 100 KB, on this device. */
async function shrink(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 800 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (let quality = 0.8; ; quality -= 0.1) {
    const data = canvas.toDataURL('image/jpeg', quality);
    if (data.length <= 135_000 || quality < 0.2) return data;
  }
}

export function ProductView({ id, online, scanned, onClose }: { id: string; online: boolean; scanned?: string; onClose(): void }) {
  const t = useT();
  const showError = useError();
  const { permissions } = useSession();
  const canEdit = permissions.includes('catalog.manage');
  const query = useQuery({ queryKey: ['product', id], queryFn: () => platform.request('GET', `/products/${id}`) as Promise<Product> });
  const photo = useQuery({ queryKey: ['photo', id], enabled: !!query.data?.hasPhoto, queryFn: () => platform.request('GET', `/products/${id}/photo`) as Promise<{ photo: string }> });
  // The version is taken when editing starts, so someone else's change in between is not overwritten.
  const [draft, setDraft] = useState<{ version: number; product: ProductInput } | null>(null);
  const [adding, setAdding] = useState(false);
  const [matrix, setMatrix] = useState(false);
  const [added, setAdded] = useState<VariantInput[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const save = useSave<object>('PUT', () => `/products/${id}`);
  const add = useSave<object>('POST', () => `/products/${id}/variants`);
  const setPhoto = useSave<string>('PUT', () => `/products/${id}/photo`, (p) => ({ photo: p }));
  const choose = useMutation({ mutationFn: async (file: File) => setPhoto.mutateAsync(await shrink(file)) });
  const phone = usePhone();
  if (query.error) return <Alert severity="error" action={<Button color="inherit" onClick={onClose}>{t('back')}</Button>}>{showError(query.error)}</Alert>;
  const p = query.data;
  if (!p) return <Loading />;
  const { id: _i, active, version, hasPhoto, variants, ...saved } = p;
  const product = draft?.product ?? saved;
  const store = (change: object) => save.mutate({ version: draft?.version ?? version, product, active, ...change }, { onSettled: () => setDraft(null) });
  const error = save.error ?? add.error ?? setPhoto.error ?? choose.error;
  const selected = variants.find((v) => v.id === editing);
  const mayEditVariant = canEdit || permissions.includes('price.manage');
  return (
    <>
      <PageHeader title={p.name} actions={
        <>
          <StatusChip tone={active ? 'success' : 'warning'} label={t(active ? 'forSale' : 'notForSale')} />
          <Button startIcon={<Icon name="back" />} onClick={onClose}>{t('back')}</Button>
        </>
      } />
      <ErrorBanner error={error} />
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: '260px minmax(0, 1fr)' }, alignItems: 'start' }}>
        <Section>
          <Stack spacing={1.5} sx={{ alignItems: 'stretch' }}>
            <Box sx={{ height: 220, borderRadius: '10px', overflow: 'hidden', bgcolor: 'action.hover', color: 'text.secondary', display: 'grid', placeItems: 'center' }}>
              {hasPhoto && photo.data?.photo
                ? <img src={photo.data.photo} alt={p.name} style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
                : <Icon name="image" sx={{ fontSize: 56, opacity: 0.5 }} />}
            </Box>
            {canEdit && (
              <Button component="label" variant="outlined" startIcon={<Icon name="camera" />} disabled={!online || setPhoto.isPending || choose.isPending}>
                {t('photo')}
                <input hidden type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) choose.mutate(f); }} />
              </Button>
            )}
            {canEdit && hasPhoto && <Button color="error" disabled={!online} onClick={() => setPhoto.mutate('')}>{t('removePhoto')}</Button>}
          </Stack>
        </Section>
        <Section title={t('basicInfo')} icon="products">
          <Stack spacing={2}>
            <ProductFields value={product} disabled={!canEdit} onChange={(v) => { save.reset(); setDraft({ version: draft?.version ?? version, product: v }); }} />
            {canEdit && (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Button variant="contained" disabled={!online || !draft || problems(product).size > 0 || save.isPending} onClick={() => store({})}>{t('save')}</Button>
                <Button color={active ? 'error' : 'primary'} disabled={!online || !!draft || save.isPending} onClick={() => store({ active: !active })}>{t(active ? 'archive' : 'unarchive')}</Button>
                {save.isSuccess && !draft && <StatusChip tone="success" label={t('saved')} />}
              </Stack>
            )}
          </Stack>
        </Section>
      </Box>
      <Section title={`${t('variants')} (${variants.length})`} icon="grid" actions={
        <>
          {canMatrix(variants) && <Button aria-pressed={matrix} variant={matrix ? 'outlined' : 'text'} onClick={() => setMatrix(!matrix)}>{t('matrix')}</Button>}
          {canEdit && !adding && <Button startIcon={<Icon name="add" />} onClick={() => setAdding(true)}>{t('addVariants')}</Button>}
        </>
      }>
        {adding && (
          <Stack spacing={2} sx={{ mb: 3 }}>
            <VariantBuilder existing={variants} category={saved.category} onChange={setAdded} />
            <Stack direction="row" spacing={1}>
              <Button variant="contained" disabled={!online || !added || add.isPending} onClick={() => add.mutate({ variants: added }, { onSuccess: () => { setAdding(false); setAdded(null); } })}>{t('add')}</Button>
              <Button onClick={() => setAdding(false)}>{t('cancel')}</Button>
            </Stack>
          </Stack>
        )}
        {variants.length === 0 && <Empty icon="grid" />}
        {matrix && canMatrix(variants) ? <Matrix variants={variants} disabled={!mayEditVariant || !online} onPick={setEditing} />
          : phone ? (
            <Stack spacing={1}>
              {variants.map((v) => (
                <Card key={v.id} variant="outlined" data-testid="variant" className={v.id === scanned ? 'Mui-selected' : undefined}
                  sx={{ p: 1.5, borderRadius: '10px', opacity: v.active ? 1 : 0.65, '&.Mui-selected': { borderColor: 'primary.main', borderWidth: 2 } }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 650 }}>{variantName(v)} {!v.active && `(${t('archived')})`}</Typography>
                      <Typography variant="body2" color="textSecondary" sx={{ overflowWrap: 'anywhere' }}>{v.sku} · {v.barcodes.map((b) => b.code).join(', ')}</Typography>
                      <Typography><strong>{formatRupees(v.pricePaise)}</strong> <Typography component="span" variant="body2" color="textSecondary">MRP {formatRupees(v.mrpPaise)}</Typography></Typography>
                    </Box>
                    {mayEditVariant && <Button disabled={!online} onClick={() => setEditing(v.id)}>{t('edit')}</Button>}
                  </Stack>
                </Card>
              ))}
            </Stack>
          ) : (
            <TableContainer>
              <Table size="small">
                <TableHead><TableRow><TableCell>{t('color')}</TableCell><TableCell>{t('size')}</TableCell><TableCell>SKU</TableCell><TableCell>{t('barcodes')}</TableCell><TableCell align="right">{t('mrp')}</TableCell><TableCell align="right">{t('price')}</TableCell><TableCell>{t('status')}</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {variants.map((v) => (
                    <TableRow key={v.id} data-testid="variant" hover selected={v.id === scanned}>
                      <TableCell>{v.color || '–'}</TableCell><TableCell>{v.size || '–'}</TableCell><TableCell>{v.sku}</TableCell>
                      <TableCell>{v.barcodes.map((b) => <div key={b.code}>{b.code}</div>)}</TableCell>
                      <TableCell align="right">{formatRupees(v.mrpPaise)}</TableCell><TableCell align="right" sx={{ fontWeight: 650 }}>{formatRupees(v.pricePaise)}</TableCell>
                      <TableCell><StatusChip tone={v.active ? 'success' : 'neutral'} label={t(v.active ? 'active' : 'archived')} /></TableCell>
                      <TableCell align="right">{mayEditVariant && <Button size="small" disabled={!online} onClick={() => setEditing(v.id)}>{t('edit')}</Button>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
      </Section>
      {/* A new version means new prices: start again from them instead of saving over someone else's change. */}
      {selected && <VariantDialog key={`${selected.id}:${selected.version}`} variant={selected} onClose={() => setEditing(null)} />}
    </>
  );
}

const variantName = (v: Variant) => [v.color, v.size].filter(Boolean).join(' / ') || v.sku;
const different = (list: string[]) => [...new Set(list)];
const canMatrix = (variants: Variant[]) => different(variants.map((v) => v.size)).length > 1 && different(variants.map((v) => v.color)).length > 1;

/** Prices by colour (rows) and size (columns); a cell opens that variant. */
function Matrix({ variants, disabled, onPick }: { variants: Variant[]; disabled: boolean; onPick(id: string): void }) {
  const t = useT();
  const sizes = different(variants.map((v) => v.size)).sort((a, b) => sizeOrder(a) - sizeOrder(b));
  return (
    <TableContainer>
      <Table size="small" data-testid="matrix" sx={{ width: 'auto' }}>
        <TableHead><TableRow><TableCell>{t('color')}</TableCell>{sizes.map((s) => <TableCell key={s} align="center">{s || '–'}</TableCell>)}</TableRow></TableHead>
        <TableBody>
          {different(variants.map((v) => v.color)).map((color) => (
            <TableRow key={color}>
              <TableCell component="th" scope="row">{color || '–'}</TableCell>
              {sizes.map((size) => {
                const v = variants.find((x) => x.size === size && x.color === color);
                return (
                  <TableCell key={size} align="center">
                    {v ? <Button size="small" variant="outlined" color={v.active ? 'primary' : 'inherit'} disabled={disabled} aria-label={`${variantName(v)} ${formatRupees(v.pricePaise)}`} onClick={() => onPick(v.id)}>{formatRupees(v.pricePaise)}</Button> : '–'}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

export function VariantDialog({ variant: v, onClose }: { variant: Variant; onClose(): void }) {
  const t = useT();
  const showError = useError();
  const { permissions } = useSession();
  const canPrice = permissions.includes('price.manage');
  const canEdit = permissions.includes('catalog.manage');
  const [sku, setSku] = useState(v.sku);
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [price, setPrice] = useState<PriceText>({ mrp: rupeesInput(v.mrpPaise), price: rupeesInput(v.pricePaise), floor: rupeesInput(v.floorPaise), cost: rupeesInput(v.costPaise) });
  const history = useQuery({ queryKey: ['price-history', v.id], enabled: canPrice, queryFn: () => platform.request('GET', `/variants/${v.id}/price-history`) as Promise<PriceChange[]> });
  const update = useSave<object>('PUT', () => `/variants/${v.id}`);
  const setPrices = useSave<object>('PUT', () => `/variants/${v.id}/price`);
  const addCode = useSave<string>('POST', () => `/variants/${v.id}/barcodes`, (c) => ({ code: c }));
  const removeCode = useSave<string>('DELETE', (c) => `/barcodes/${encodeURIComponent(c)}`, () => undefined);
  const read = readPrice(price, reason);
  const error = update.error ?? setPrices.error ?? addCode.error ?? removeCode.error;
  function savePrice() {
    const { costPaise, ...rest } = read!;
    setPrices.mutate({ version: v.version, price: permissions.includes('cost.view') ? { ...rest, costPaise } : rest }, { onSuccess: () => setReason('') });
  }
  return (
    <Dialog open fullWidth fullScreen={usePhone()} maxWidth="md" onClose={onClose}>
      <DialogTitle>{variantName(v)}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{showError(error)}</Alert>}
          {canEdit && (
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <TextField size="small" label="SKU" value={sku} onChange={(e) => setSku(e.target.value)} />
              <Button disabled={!sku.trim() || sku === v.sku || update.isPending} onClick={() => update.mutate({ version: v.version, sku, active: v.active })}>{t('save')}</Button>
              <Typography>{t('active')}</Typography>
              <Switch checked={v.active} disabled={update.isPending} slotProps={{ input: { 'aria-label': t('active') } }} onChange={(_, active) => update.mutate({ version: v.version, sku: v.sku, active })} />
            </Stack>
          )}
          <Typography variant="h3">{t('barcodes')}</Typography>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            {v.barcodes.map((b) => <Chip key={b.code} label={b.code} color={b.kind === 'internal' ? 'primary' : 'default'} onDelete={canEdit && b.kind === 'manufacturer' ? () => removeCode.mutate(b.code) : undefined} />)}
          </Stack>
          {canEdit && (
            <Stack direction="row" spacing={1} component="form" onSubmit={(e: React.FormEvent) => { e.preventDefault(); addCode.mutate(code, { onSuccess: () => setCode('') }); }}>
              <TextField size="small" label={t('addBarcode')} value={code} onChange={(e) => setCode(e.target.value)} />
              <Button type="submit" disabled={!barcodeSchema.safeParse(code).success || addCode.isPending}>{t('add')}</Button>
            </Stack>
          )}
          {canPrice && (
            <>
              <Typography variant="h3">{t('changePrice')}</Typography>
              <Typography variant="body2" color="textSecondary">{t('priceNote')}</Typography>
              <PriceFields value={price} onChange={setPrice} />
              <TextField size="small" label={t('reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button sx={{ alignSelf: 'flex-start' }} variant="contained" disabled={!read || setPrices.isPending} onClick={savePrice}>{t('changePrice')}</Button>
              <Typography variant="h3">{t('history')}</Typography>
              <TableContainer><Table size="small">
                <TableBody>
                  {history.data?.map((h, i) => (
                    <TableRow key={history.data.length - i} data-testid="price-change"><TableCell>{new Date(h.at).toLocaleString()}</TableCell><TableCell>{h.actor}</TableCell><TableCell>MRP {formatRupees(h.mrpPaise)}</TableCell><TableCell>{formatRupees(h.pricePaise)}</TableCell><TableCell>{h.reason}</TableCell></TableRow>
                  ))}
                </TableBody>
              </Table></TableContainer>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>{t('close')}</Button></DialogActions>
    </Dialog>
  );
}
