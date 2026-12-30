import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, Switch, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useRef, useState } from 'react';
import { formatRupees, parseRupees, rupeesInput, supplierProfileSchema, SUPPLIER_PAGE_SIZE, type Supplier, type SupplierPage, type SupplierProfile } from '@garment/contracts';
import { useT, type TextKey } from '../i18n';
import { platform } from '../platform';
import { Empty, ErrorBanner, Icon, Loading, PageHeader, Section, StatusChip } from '../ui';

const blank: SupplierProfile = { name: '', company: '', contactPerson: '', phone: '', whatsapp: '', email: '', address: '', gstRegistered: false, gstin: '', pan: '', paymentTermsDays: 0, creditLimitPaise: null };
type TextFieldKey = 'name' | 'company' | 'contactPerson' | 'phone' | 'whatsapp' | 'email' | 'address' | 'gstin' | 'pan';
function DealerEditor({ initial, online, onClose }: { initial: Supplier | null; online: boolean; onClose(): void }) {
  const t = useT();
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const [profile, setProfile] = useState<SupplierProfile>(() => initial ?? blank);
  const [terms, setTerms] = useState(String(initial?.paymentTermsDays ?? 0));
  const [limit, setLimit] = useState(rupeesInput(initial?.creditLimitPaise));
  const [active, setActive] = useState(initial?.active ?? true);
  const requestId = useRef(crypto.randomUUID());
  const client = useQueryClient();
  const parsed = supplierProfileSchema.safeParse({ ...profile, paymentTermsDays: terms === '' ? NaN : Number(terms), creditLimitPaise: limit.trim() ? parseRupees(limit) : null });
  const valid = parsed.success && (!limit.trim() || parseRupees(limit) !== null);
  const save = useMutation({
    mutationFn: () => {
      if (!parsed.success || !valid) throw new Error(t('dealerInvalid'));
      return initial
        ? platform.request('PUT', '/suppliers/' + initial.id, { version: initial.version, profile: parsed.data, active })
        : platform.request('POST', '/suppliers', { requestId: requestId.current, profile: parsed.data });
    },
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ['suppliers'] }); onClose(); },
  });
  const field = (k: TextFieldKey, label: TextKey | 'PAN', more = {}) => <TextField fullWidth size="small" label={label === 'PAN' ? 'PAN' : t(label)}
    value={profile[k]} onChange={(e) => setProfile({ ...profile, [k]: e.target.value })} {...more} />;
  return <Dialog open fullScreen={narrow} maxWidth="sm" fullWidth onClose={(_, reason) => reason !== 'backdropClick' && !save.isPending && onClose()}>
    <DialogTitle>{t(initial ? 'editDealer' : 'addDealer')}</DialogTitle>
    <DialogContent>
      <Box component="form" id="dealer-form" onSubmit={(e) => { e.preventDefault(); if (online && valid && !save.isPending) save.mutate(); }}>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <ErrorBanner error={save.error} />
          {field('name', 'dealerName', { required: true, autoFocus: true })}
          {field('company', 'dealerCompany')}
          {field('contactPerson', 'dealerContact')}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>{field('phone', 'phone')}{field('whatsapp', 'dealerWhatsapp')}</Stack>
          {field('email', 'email', { type: 'email' })}
          {field('address', 'address', { multiline: true, minRows: 2 })}
          <FormControlLabel label={t('dealerGstRegistered')} control={<Switch checked={profile.gstRegistered} onChange={(_, checked) => setProfile({ ...profile, gstRegistered: checked, gstin: checked ? profile.gstin : '' })} />} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>{profile.gstRegistered && field('gstin', 'gstin', { required: true })}{field('pan', 'PAN')}</Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField fullWidth size="small" type="number" label={t('dealerTerms')} value={terms} onChange={(e) => setTerms(e.target.value)} />
            <TextField fullWidth size="small" label={t('dealerCredit')} value={limit} onChange={(e) => setLimit(e.target.value)} />
          </Stack>
          {initial && <FormControlLabel label={t('active')} control={<Switch checked={active} onChange={(_, checked) => setActive(checked)} />} />}
          {!valid && <Typography variant="body2" color="textSecondary">{t('dealerInvalid')}</Typography>}
        </Stack>
      </Box>
    </DialogContent>
    <DialogActions>
      <Button onClick={onClose} disabled={save.isPending}>{t('cancel')}</Button>
      <Button type="submit" form="dealer-form" variant="contained" disabled={!valid || !online || save.isPending}>{t('save')}</Button>
    </DialogActions>
  </Dialog>;
}

export function Dealers({ online }: { online: boolean }) {
  const t = useT();
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const [page, setPage] = useState(0);
  const search = new URLSearchParams({ q: useDeferredValue(q), status, page: String(page) }).toString();
  const list = useQuery({ queryKey: ['suppliers', search], queryFn: () => platform.request('GET', '/suppliers?' + search) as Promise<SupplierPage>, placeholderData: keepPreviousData });
  const total = list.data?.total ?? 0;
  const rows = list.data?.items ?? [];
  return <Stack spacing={2} sx={{ minWidth: 0, maxWidth: "100%" }}>
    <PageHeader title={t('dealerDetails')} actions={<Button startIcon={<Icon name="add" />} variant="contained" disabled={!online} onClick={() => setEditing('new')}>{t('addDealer')}</Button>} />
    <Section>
      <Stack spacing={2} sx={{ minWidth: 0 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <TextField fullWidth size="small" label={t('dealerSearch')} sx={{ minWidth: 0 }} value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
          <Stack direction="row" spacing={1} sx={{ flexShrink: 0, '& button': { whiteSpace: 'nowrap' } }}>
            {(['active', 'archived'] as const).map(s => <Button key={s} variant={s === status ? 'contained' : 'outlined'} onClick={() => { setStatus(s); setPage(0); }}>{t(s)}</Button>)}
          </Stack>
        </Stack>
        <Typography variant="body2" color="textSecondary">{t('dealerCount')}: {total.toLocaleString('en-IN')}</Typography>
        <ErrorBanner error={list.error} onRetry={() => { void list.refetch(); }} />
        {list.isPending ? <Loading /> : !list.error && !rows.length ? <Empty icon="shop" text={t('dealerNoResults')} /> : (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'repeat(2,minmax(0,1fr))' }, gap: 1.5 }}>
            {rows.map(d => <Box key={d.id} data-testid="dealer-card" sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2, minWidth: 0 }}>
              <Stack spacing={1}>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{d.name}</Typography>
                    {d.company && <Typography variant="body2" color="textSecondary" sx={{ overflowWrap: 'anywhere' }}>{d.company}</Typography>}
                  </Box>
                  <StatusChip tone={d.active ? 'success' : 'neutral'} label={t(d.active ? 'active' : 'archived')} />
                </Stack>
                {d.contactPerson && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{t('dealerContact')}: {d.contactPerson}</Typography>}
                {d.phone && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{t('phone')}: {d.phone}</Typography>}
                {d.gstin && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>GSTIN: {d.gstin}</Typography>}
                <Typography variant="body2" color="textSecondary">{t('dealerTermsShort')}: {d.paymentTermsDays} {t('dealerDays')}</Typography>
                {d.creditLimitPaise !== null && <Typography variant="body2">{t('dealerCreditShort')}: {formatRupees(d.creditLimitPaise)}</Typography>}
                <Button size="small" startIcon={<Icon name="edit" />} variant="outlined" sx={{ alignSelf: 'flex-start' }} disabled={!online} onClick={() => setEditing(d)}>{t('editDealer')}</Button>
              </Stack>
            </Box>)}
          </Box>
        )}
        {(page > 0 || total > SUPPLIER_PAGE_SIZE) && <Stack direction="row" spacing={1}>
          <Button disabled={page === 0} onClick={() => setPage(page - 1)}>{t('previous')}</Button>
          <Button disabled={(page + 1) * SUPPLIER_PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>{t('next')}</Button>
        </Stack>}
      </Stack>
    </Section>
    <Alert severity="info" sx={{ minWidth: 0, overflowWrap: "anywhere", "& .MuiAlert-message": { minWidth: 0 } }}>{t('dealerPendingInfo')}</Alert>
    {editing !== null && <DealerEditor key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing} online={online} onClose={() => setEditing(null)} />}
  </Stack>;
}
