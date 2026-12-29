import { Alert, Button, FormControlLabel, MenuItem, Stack, Switch, TextField } from '@mui/material';
import { useContext, useState } from 'react';
import { BUSINESS_TYPES, storeProfileSchema, type StoreProfileInput } from '@garment/contracts';
import { LangContext, useT, type TextKey } from '../i18n';

export const emptyStore: StoreProfileInput = {
  name: '', address: '', phone: '', email: '', gstRegistered: false, gstin: '', businessType: 'retail',
  fyStartMonth: 4, language: 'hi', invoicePrefix: '', receiptPrinter: '', logo: '',
};
export const invalidFields = (store: StoreProfileInput) => {
  const r = storeProfileSchema.safeParse(store);
  return new Set(r.success ? [] : r.error.issues.map((i) => String(i.path[0])));
};

export function StoreForm({ value, onChange, invalid, printers }: {
  value: StoreProfileInput;
  onChange(v: StoreProfileInput): void;
  invalid: Set<string>;
  printers?: string[];
}) {
  const t = useT();
  const lang = useContext(LangContext);
  const [logoError, setLogoError] = useState(false);
  const set = (change: Partial<StoreProfileInput>) => onChange({ ...value, ...change });
  const field = (key: 'name' | 'address' | 'phone' | 'email' | 'gstin' | 'invoicePrefix', label: TextKey, more = {}) => (
    <TextField label={t(label)} value={value[key]} error={invalid.has(key)} onChange={(e) => set({ [key]: e.target.value })} {...more} />
  );
  const months = Array.from({ length: 12 }, (_, i) =>
    new Date(2026, i, 1).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { month: 'long' }),
  );
  function readLogo(file: File | undefined) {
    if (!file) return;
    const ok = /^image\/(png|jpeg)$/.test(file.type) && file.size <= 280 * 1024;
    setLogoError(!ok);
    if (!ok) return;
    const reader = new FileReader();
    reader.onload = () => set({ logo: String(reader.result) });
    reader.readAsDataURL(file);
  }
  return (
    <Stack spacing={2}>
      {field('name', 'shopName', { required: true })}
      {field('address', 'shopAddress', { multiline: true, minRows: 2 })}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        {field('phone', 'phone', { fullWidth: true })}
        {field('email', 'email', { fullWidth: true })}
      </Stack>
      <FormControlLabel label={t('gstOn')} control={<Switch checked={value.gstRegistered} onChange={(_, on) => set({ gstRegistered: on, gstin: on ? value.gstin : '' })} />} />
      {value.gstRegistered && field('gstin', 'gstin', { required: true })}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField select fullWidth label={t('businessType')} value={value.businessType} onChange={(e) => set({ businessType: e.target.value as StoreProfileInput['businessType'] })}>
          {BUSINESS_TYPES.map((b) => <MenuItem key={b} value={b}>{t(b)}</MenuItem>)}
        </TextField>
        <TextField select fullWidth label={t('fyStart')} value={value.fyStartMonth} onChange={(e) => set({ fyStartMonth: Number(e.target.value) })}>
          {months.map((m, i) => <MenuItem key={m} value={i + 1}>{m}</MenuItem>)}
        </TextField>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField select fullWidth label={t('language')} value={value.language} onChange={(e) => set({ language: e.target.value as 'hi' | 'en' })}>
          <MenuItem value="hi">हिंदी</MenuItem>
          <MenuItem value="en">English</MenuItem>
        </TextField>
        {field('invoicePrefix', 'invoicePrefix', { fullWidth: true })}
      </Stack>
      {printers && (
        <TextField select label={t('receiptPrinter')} value={printers.includes(value.receiptPrinter) ? value.receiptPrinter : ''} onChange={(e) => set({ receiptPrinter: e.target.value })}>
          <MenuItem value="">{t('none')}</MenuItem>
          {printers.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
        </TextField>
      )}
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
        {value.logo && <img src={value.logo} alt="" style={{ maxHeight: 64, maxWidth: 160 }} />}
        <Button component="label" variant="outlined">
          {t('logo')}
          <input hidden type="file" accept="image/png,image/jpeg" onChange={(e) => { readLogo(e.target.files?.[0]); e.target.value = ''; }} />
        </Button>
        {value.logo && <Button color="error" onClick={() => set({ logo: '' })}>{t('removeLogo')}</Button>}
      </Stack>
      {logoError && <Alert severity="error">{t('logoRule')}</Alert>}
    </Stack>
  );
}
