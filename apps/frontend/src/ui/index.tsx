import {
  Alert, Box, Button, Chip, IconButton, InputAdornment, Paper, Skeleton, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
  type TextFieldProps,
} from '@mui/material';
import { useState } from 'react';
import { useError, useT } from '../i18n';
import { Icon, type IconName } from './icons';
import { THEME_MODES, useThemeMode, type ThemeMode } from './theme';

export { Icon, type IconName } from './icons';
export { usePhone, useStored, useThemeMode } from './theme';

/** White card with an optional title row. */
export function Section({ title, icon, hint, actions, children, ...rest }: {
  title?: React.ReactNode; icon?: IconName; hint?: string; actions?: React.ReactNode; children?: React.ReactNode; 'data-testid'?: string;
}) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 }, borderRadius: '12px', minWidth: 0 }} {...rest}>
      {(title || actions) && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', mb: hint ? 0.5 : 2 }}>
          {icon && <Icon name={icon} color="primary" />}
          <Typography variant="h3" component="h2" sx={{ flex: 1, minWidth: 120 }}>{title}</Typography>
          {actions}
        </Stack>
      )}
      {hint && <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>{hint}</Typography>}
      {children}
    </Paper>
  );
}

/** Actions of a page; its name is already in the top bar. */
export function PageHeader({ title, actions }: { title: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
      <Typography variant="h2" sx={{ flex: 1, minWidth: 140, overflowWrap: 'anywhere' }}>{title}</Typography>
      {actions}
    </Stack>
  );
}

type Tone = 'success' | 'warning' | 'error' | 'info' | 'neutral';
/** Always carries its meaning in words; the dot and colour only repeat it. */
export function StatusChip({ tone, label, ...rest }: { tone: Tone; label: string; 'data-testid'?: string }) {
  return (
    <Chip size="small" label={label} {...rest} icon={<Box component="span" aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'currentColor' }} />}
      sx={(theme) => {
        const [bg, fg] = tone === 'neutral' ? [theme.palette.action.selected, theme.tokens.text] : [theme.tokens[`${tone}Soft`], theme.tokens[tone]];
        return { bgcolor: bg, color: fg, fontWeight: 600, '& .MuiChip-icon': { color: fg, ml: 1 } };
      }} />
  );
}

export function Kpi({ icon, label, value }: { icon: IconName; label: string; value: number | undefined }) {
  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: '12px', display: 'flex', gap: 1.5, alignItems: 'center' }} data-testid="kpi">
      <Box sx={(theme) => ({ width: 44, height: 44, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: theme.tokens.successSoft, color: theme.tokens.success })}><Icon name={icon} /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: '1.5rem', fontWeight: 700, lineHeight: 1.2 }}>{value === undefined ? <Skeleton width={48} /> : value.toLocaleString('en-IN')}</Typography>
        <Typography variant="body2" color="textSecondary">{label}</Typography>
      </Box>
    </Paper>
  );
}

export function Empty({ icon, action, text }: { icon: IconName; action?: React.ReactNode; text?: string }) {
  const t = useT();
  return (
    <Stack spacing={1} sx={{ alignItems: 'center', py: 5, color: 'text.secondary', textAlign: 'center' }}>
      <Icon name={icon} sx={{ fontSize: 44, opacity: 0.6 }} />
      <Typography>{text ?? t('empty')}</Typography>
      {action}
    </Stack>
  );
}
export function Loading({ rows = 4 }: { rows?: number }) {
  const t = useT();
  return (
    <Stack spacing={1} role="status" aria-label={t('loading')}>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} variant="rounded" height={44} />)}
    </Stack>
  );
}
export function ErrorBanner({ error, onRetry }: { error: Error | null | undefined; onRetry?: () => void }) {
  const t = useT();
  const showError = useError();
  if (!error) return null;
  return <Alert severity="error" action={onRetry && <Button color="inherit" onClick={onRetry}>{t('retry')}</Button>}>{showError(error)}</Alert>;
}

export function PasswordField(props: TextFieldProps) {
  const t = useT();
  const [shown, setShown] = useState(false);
  return (
    <TextField {...props} type={shown ? 'text' : 'password'} slotProps={{
      input: {
        endAdornment: (
          <InputAdornment position="end">
            <IconButton edge="end" aria-label={t(shown ? 'hideTyped' : 'showTyped')} onClick={() => setShown(!shown)}><Icon name={shown ? 'eyeOff' : 'eye'} /></IconButton>
          </InputAdornment>
        ),
      },
    }} />
  );
}

const modeIcon: Record<ThemeMode, IconName> = { light: 'sun', dark: 'moon', system: 'system' };
export function ThemeSwitch() {
  const t = useT();
  const { mode, setMode } = useThemeMode();
  return (
    <ToggleButtonGroup exclusive size="small" color="primary" value={mode} aria-label={t('appearance')} onChange={(_, m: ThemeMode | null) => m && setMode(m)}>
      {THEME_MODES.map((m) => <ToggleButton key={m} value={m} sx={{ gap: 0.75, px: 1.25, textTransform: 'none' }}><Icon name={modeIcon[m]} fontSize="small" />{t(m)}</ToggleButton>)}
    </ToggleButtonGroup>
  );
}
