import {bucketLabels} from './MoveStock';
import {
  Box, Button, Collapse, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, Tooltip, Typography,
} from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Fragment, useEffect, useState } from 'react';
import { formatRupees, isAdministrator, type PriceChange, type StockMovement, type VariantDealer, type VariantListItem } from '@garment/contracts';
import { useError, useT, type TextKey } from '../i18n';
import { platform } from '../platform';
import { useSession } from '../session';
import { ErrorBanner, Icon, Loading, PasswordField, StatusChip, usePhone } from '../ui';
import { VariantDialog } from './ProductEditor';
import { Thumb } from './Thumb';

const isLow = (v: VariantListItem) => v.stock > 0 && v.lowStock !== null && v.stock < v.lowStock;
function StockCell({ v }: { v: VariantListItem }) {
  const t = useT();
  return (
    <>
      <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{v.stock.toLocaleString('en-IN')}</Typography>
      {v.stock === 0 ? <Typography variant="caption" color="error">{t('stockOut')}</Typography> : isLow(v) && <StatusChip tone="warning" label={t('stockLow')} />}
    </>
  );
}

const SHOWN_MS = 60_000;
/** Dealer facts behind the PIN. Asks for it every time and forgets the answer when closed, hidden or after a minute. */
export function PinReveal<T>({ url, children }: { url: string; children(found: T[]): React.ReactNode }) {
  const t = useT();
  const showError = useError();
  const [asking, setAsking] = useState(false);
  const [pin, setPin] = useState('');
  const [dealers, setDealers] = useState<T[] | null>(null);
  const reveal = useMutation({
    gcTime: 0,
    mutationFn: (typed: string) => platform.request('POST', url, { pin: typed }) as Promise<T[]>,
    onSuccess: (d) => { setDealers(d); setAsking(false); },
    onSettled: () => setPin(''),
  });
  useEffect(() => {
    if (!dealers) return;
    const lock = () => { if (document.hidden) setDealers(null); };
    const timer = setTimeout(() => setDealers(null), SHOWN_MS);
    document.addEventListener('visibilitychange', lock);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', lock); };
  }, [dealers]);
  if (dealers) {
    return (
      <Stack spacing={0.5} data-testid="dealers">
        {dealers.length === 0 && <Typography variant="body2">{t('dealerNone')}</Typography>}
        {children(dealers)}
        <Button size="small" sx={{ alignSelf: 'flex-start' }} startIcon={<Icon name="lock" />} onClick={() => setDealers(null)}>{t('hide')}</Button>
      </Stack>
    );
  }
  if (!asking) return <Button size="small" startIcon={<Icon name="lock" />} onClick={() => { reveal.reset(); setAsking(true); }}>{t('dealerShow')}</Button>;
  return (
    <Stack component="form" direction="row" useFlexGap spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }} onSubmit={(e: React.FormEvent) => { e.preventDefault(); reveal.mutate(pin); }}>
      <PasswordField size="small" autoFocus label={t('pin')} value={pin} autoComplete="off" onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} />
      <Button type="submit" variant="contained" size="small" disabled={pin.length !== 4 || reveal.isPending}>{t('open')}</Button>
      <Button size="small" onClick={() => setAsking(false)}>{t('cancel')}</Button>
      {reveal.error && <Typography variant="body2" color="error">{showError(reveal.error)}</Typography>}
    </Stack>
  );
}

function DealerReveal({ variantId }: { variantId: string }) {
  const t = useT();
  return <PinReveal<VariantDealer> url={`/variants/${variantId}/dealers`}>{(dealers) => dealers.map((d) =>
    <Typography key={d.receipt} variant="body2"><strong>{d.name}</strong>{d.phone && ` · ${d.phone}`} · {d.invoiceNumber} · {d.invoiceDate} · {d.quantity} {t('pieces')}</Typography>)}</PinReveal>;
}

function Details({ v }: { v: VariantListItem }) {
  const t = useT();
  const { user, permissions } = useSession();
  const facts: [TextKey, string][] = [
    ['fabric', v.fabric], ['hsnShort', v.hsn], ['gstRate', v.gstRate === null ? '' : `${v.gstRate}%`], ['lowStock', v.lowStock === null ? '' : String(v.lowStock)],
    ['gender', v.gender ? t(v.gender) : ''], ['design', v.design], ['season', v.season],
  ];
  return (
    <Stack spacing={1.5} sx={{ py: 1.5 }} data-testid="row-details">
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
        {facts.map(([label, value]) => (
          <Box key={label}>
            <Typography variant="caption" color="textSecondary" component="div">{t(label)}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{value || '–'}</Typography>
          </Box>
        ))}
      </Box>
      {user && isAdministrator(user.role) && permissions.includes('purchases.manage') && <DealerReveal variantId={v.id} />}
    </Stack>
  );
}

export function HistoryDialog({ v, onClose }: { v: VariantListItem; onClose(): void }) {
  const t = useT();
  const { permissions } = useSession();
  const canPrice = permissions.includes('price.manage');
  const prices = useQuery({ queryKey: ['price-history', v.id], enabled: canPrice, queryFn: () => platform.request('GET', `/variants/${v.id}/price-history`) as Promise<PriceChange[]> });
  const stock = useQuery({ queryKey: ['movements', v.id], queryFn: () => platform.request('GET', `/variants/${v.id}/movements`) as Promise<StockMovement[]> });
  return (
    <Dialog open fullWidth maxWidth="sm" fullScreen={usePhone()} onClose={onClose}>
      <DialogTitle>{[v.product, v.color, v.size].filter(Boolean).join(' · ')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="h3">{t('stockHistory')}</Typography>
          <ErrorBanner error={stock.error} />
          {stock.isPending ? <Loading rows={2} /> : stock.data?.length === 0 ? <Typography color="textSecondary">{t('stockHistoryEmpty')}</Typography> : (
            <Table size="small"><TableBody>
              {stock.data?.map((m) => <TableRow key={m.id} data-testid="movement"><TableCell>{new Date(m.at).toLocaleString()}</TableCell><TableCell>{m.kind === 'purchase' ? t('purchases') : m.kind === 'count' ? t('countTitle') : m.kind==='sale'?t('posSale'):m.kind==='transfer'?t(bucketLabels[m.bucket]):m.kind}</TableCell><TableCell align="right" sx={{ fontWeight: 700 }}>{m.quantity > 0 ? '+' : ''}{m.quantity}</TableCell></TableRow>)}
            </TableBody></Table>
          )}
          {canPrice && <Typography variant="h3">{t('history')}</Typography>}
          {canPrice && (
            <Table size="small"><TableBody>
              {prices.data?.map((h, i) => <TableRow key={prices.data.length - i} data-testid="price-change"><TableCell>{new Date(h.at).toLocaleString()}</TableCell><TableCell>MRP {formatRupees(h.mrpPaise)}</TableCell><TableCell sx={{ fontWeight: 700 }}>{formatRupees(h.pricePaise)}</TableCell><TableCell>{h.reason}</TableCell></TableRow>)}
            </TableBody></Table>
          )}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>{t('close')}</Button></DialogActions>
    </Dialog>
  );
}

/** Edit and history stay in view when the table is wider than the window. */
const actions = { position: 'sticky', right: 0, whiteSpace: 'nowrap', bgcolor: 'background.paper' } as const;

/** One line per size and colour; the less used facts open under the line. */
export function VariantTable({ items, online, onOpen }: { items: VariantListItem[]; online: boolean; onOpen(productId: string): void }) {
  const t = useT();
  const { permissions } = useSession();
  const showCost = permissions.includes('cost.view');
  const canEdit = permissions.includes('catalog.manage') || permissions.includes('price.manage');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [history, setHistory] = useState<VariantListItem | null>(null);
  const edited = items.find((v) => v.id === editing);
  const columns = 11 + Number(showCost);
  return (
    <>
      <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: '12px' }}>
        <Table size="small" sx={{ '& th, & td': { px: 1 }, '& th': { whiteSpace: 'nowrap' } }}>
          <TableHead><TableRow>
            <TableCell padding="checkbox" /><TableCell>{t('skuBarcode')}</TableCell><TableCell>{t('productName')}</TableCell><TableCell>{t('category')}</TableCell><TableCell>{t('brand')}</TableCell>
            <TableCell>{t('size')}</TableCell><TableCell>{t('color')}</TableCell>{showCost && <TableCell align="right">{t('purchasePrice')}</TableCell>}<TableCell align="right">{t('saleMrp')}</TableCell>
            <TableCell align="right">{t('stock')}</TableCell><TableCell>{t('status')}</TableCell><TableCell sx={actions} />
          </TableRow></TableHead>
          <TableBody>
            {items.map((v) => {
              const open = expanded === v.id;
              const forSale = v.active && v.productActive;
              return (
                <Fragment key={v.id}>
                  <TableRow hover data-testid="product" sx={open ? { '& > td': { borderBottom: 0 } } : undefined}>
                    <TableCell padding="checkbox">
                      <IconButton size="small" aria-expanded={open} aria-label={`${t('moreInfo')}: ${v.sku}`} onClick={() => setExpanded(open ? null : v.id)}>
                        <Icon name="down" sx={{ transform: open ? 'rotate(180deg)' : undefined }} />
                      </IconButton>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>{v.sku}</Typography>
                      <Typography variant="caption" color="textSecondary" component="div">{v.barcodes[0]?.code}</Typography>
                    </TableCell>
                    <TableCell sx={{ minWidth: 170 }}>
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                        <Thumb product={{ id: v.productId, photoVersion: v.photoVersion }} width={40} height={40} />
                        <Button size="small" sx={{ p: 0, minWidth: 0, minHeight: 0, textAlign: 'left', lineHeight: 1.35, overflowWrap: 'anywhere' }} onClick={() => onOpen(v.productId)}>{v.product}</Button>
                      </Stack>
                    </TableCell>
                    <TableCell>{[v.category, v.subcategory].filter(Boolean).join(' › ') || '–'}</TableCell>
                    <TableCell>{v.brand || '–'}</TableCell>
                    <TableCell data-testid="size" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{v.size || '–'}</TableCell>
                    <TableCell>{v.color || '–'}</TableCell>
                    {showCost && <TableCell align="right" data-testid="purchase-price">{v.costPaise == null ? '–' : formatRupees(v.costPaise)}</TableCell>}
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>{formatRupees(v.pricePaise)}</Typography>
                      <Typography variant="caption" color="textSecondary">({formatRupees(v.mrpPaise)})</Typography>
                    </TableCell>
                    <TableCell align="right" data-testid="stock"><StockCell v={v} /></TableCell>
                    <TableCell><StatusChip tone={forSale ? 'success' : 'neutral'} label={t(forSale ? 'active' : 'archived')} /></TableCell>
                    <TableCell data-testid="row-actions" sx={actions}>
                      {canEdit && <Tooltip title={t('edit')}><span><IconButton size="small" aria-label={`${t('edit')} ${v.sku}`} disabled={!online} onClick={() => setEditing(v.id)}><Icon name="edit" fontSize="small" /></IconButton></span></Tooltip>}
                      <Tooltip title={t('viewHistory')}><IconButton size="small" aria-label={`${t('viewHistory')} ${v.sku}`} onClick={() => setHistory(v)}><Icon name="history" fontSize="small" /></IconButton></Tooltip>
                    </TableCell>
                  </TableRow>
                  {open && <TableRow><TableCell colSpan={columns} sx={{ bgcolor: 'action.hover' }}><Collapse in appear><Details v={v} /></Collapse></TableCell></TableRow>}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
      {edited && <VariantDialog key={`${edited.id}:${edited.version}`} variant={edited.expectedCostPaise === undefined ? edited : { ...edited, costPaise: edited.expectedCostPaise }} onClose={() => setEditing(null)} />}
      {history && <HistoryDialog v={history} onClose={() => setHistory(null)} />}
    </>
  );
}
