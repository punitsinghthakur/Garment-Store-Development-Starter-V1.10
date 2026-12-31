import {
  AppBar, Avatar, BottomNavigation, BottomNavigationAction, Box, Button, Divider, IconButton, List, ListItemButton, ListItemIcon, ListItemText, Menu, MenuItem,
  Paper, Stack, Toolbar, Tooltip, Typography,
} from '@mui/material';
import { useState } from 'react';
import type { StoreProfile, UserInfo } from '@garment/contracts';
import { useT, type TextKey } from '../i18n';
import { Icon, StatusChip, ThemeSwitch, usePhone, useStored, type IconName } from '.';

export interface NavItem<P extends string> { page: P; icon: IconName; label: TextKey }

export function LanguageButton({ lang, onChange }: { lang: 'en' | 'hi'; onChange(l: 'en' | 'hi'): void }) {
  return <Button color="inherit" onClick={() => onChange(lang === 'en' ? 'hi' : 'en')}>{lang === 'en' ? 'हिंदी' : 'English'}</Button>;
}

export function Brand({ store, compact = false }: { store?: Pick<StoreProfile, 'name' | 'logo'>; compact?: boolean }) {
  const t = useT();
  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', minWidth: 0 }}>
      {store?.logo
        ? <Box component="img" src={store.logo} alt="" sx={{ width: 40, height: 40, objectFit: 'contain', borderRadius: '10px', bgcolor: '#fff', p: 0.25, flexShrink: 0 }} />
        : <Box sx={{ width: 40, height: 40, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: '#137D61', color: '#fff', flexShrink: 0 }}><Icon name="products" /></Box>}
      {!compact && <Typography sx={{ fontWeight: 700, lineHeight: 1.25, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{store?.name ?? t('title')}</Typography>}
    </Stack>
  );
}

function AccountMenu({ user, onAccount, onSignOut }: { user: UserInfo; onAccount(): void; onSignOut(): void }) {
  const t = useT();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => setAnchor(null);
  return (
    <>
      <IconButton aria-label={t('accountMenu')} aria-haspopup="menu" onClick={(e) => setAnchor(e.currentTarget)}>
        <Avatar sx={{ width: 34, height: 34, bgcolor: 'primary.main', color: 'primary.contrastText', fontSize: 16, fontWeight: 700 }}>{[...user.displayName][0]?.toUpperCase()}</Avatar>
      </IconButton>
      <Menu open={!!anchor} anchorEl={anchor} onClose={close} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <Box sx={{ px: 2, py: 1 }} role="presentation">
          <Typography sx={{ fontWeight: 650 }}>{user.displayName}</Typography>
          <Typography variant="body2" color="textSecondary">{t(user.role)}</Typography>
        </Box>
        <Divider />
        <MenuItem onClick={() => { close(); onAccount(); }}><ListItemIcon><Icon name="user" /></ListItemIcon>{t('accountTab')}</MenuItem>
        <MenuItem onClick={() => { close(); onSignOut(); }}><ListItemIcon><Icon name="signOut" /></ListItemIcon>{t('signOut')}</MenuItem>
      </Menu>
    </>
  );
}

export function AppShell<P extends string>({ items, current, onNavigate, store, user, connection, language, onAccount, onSignOut, children }: {
  items: NavItem<P>[]; current: P; onNavigate(p: P): void; store?: StoreProfile; user: UserInfo;
  connection: { tone: 'success' | 'error' | 'neutral'; label: string }; language: React.ReactNode; onAccount(): void; onSignOut(): void; children: React.ReactNode;
}) {
  const t = useT();
  const phone = usePhone();
  const [side, setSide] = useStored('sidebar', ['open', 'small'] as const, 'open');
  const small = side === 'small';
  const title = items.find((i) => i.page === current)!.label;
  return (
    <Box sx={{ display: 'flex', minHeight: '100dvh' }}>
      {!phone && (
        <Box component="aside" sx={(theme) => ({
          width: small ? 72 : 232, flexShrink: 0, height: '100dvh', position: 'sticky', top: 0, display: 'flex', flexDirection: 'column',
          bgcolor: theme.tokens.sidebar, color: theme.tokens.onSidebar, borderRight: `1px solid ${theme.palette.mode === 'dark' ? theme.tokens.border : 'transparent'}`,
        })}>
          <Box sx={{ p: 2, minHeight: 72, display: 'flex', alignItems: 'center' }}><Brand store={store} compact={small} /></Box>
          <List component="nav" sx={{ px: 1, flex: 1, overflowY: 'auto' }}>
            {items.map(({ page, icon, label }) => (
              <Tooltip key={page} title={small ? t(label) : ''} placement="right">
                <ListItemButton selected={page === current} aria-current={page === current ? 'page' : undefined} aria-label={small ? t(label) : undefined} onClick={() => onNavigate(page)}
                  sx={(theme) => ({
                    borderRadius: '10px', mb: 0.5, minHeight: 44, color: theme.tokens.onSidebarMuted, justifyContent: small ? 'center' : 'flex-start',
                    '&:hover': { bgcolor: 'rgba(255,255,255,0.07)' },
                    '&.Mui-focusVisible': { outlineColor: '#fff' },
                    '&.Mui-selected, &.Mui-selected:hover': { bgcolor: theme.tokens.sidebarSelected, color: theme.tokens.onSidebar },
                  })}>
                  <ListItemIcon sx={{ color: 'inherit', minWidth: small ? 0 : 38 }}><Icon name={icon} /></ListItemIcon>
                  {!small && <ListItemText primary={t(label)} slotProps={{ primary: { sx: { fontWeight: 600 } } }} />}
                </ListItemButton>
              </Tooltip>
            ))}
          </List>
          <Tooltip title={t(small ? 'expandMenu' : 'collapseMenu')} placement="right">
            <IconButton sx={{ color: 'inherit', alignSelf: small ? 'center' : 'flex-end', m: 1 }} aria-label={t(small ? 'expandMenu' : 'collapseMenu')} onClick={() => setSide(small ? 'open' : 'small')}>
              <Icon name={small ? 'expand' : 'collapse'} />
            </IconButton>
          </Tooltip>
        </Box>
      )}
      <Box sx={{ flex: 1, minWidth: 0, pb: phone ? 'calc(72px + env(safe-area-inset-bottom))' : 0 }}>
        <AppBar position="sticky" color="inherit" elevation={0} sx={{ bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider', pt: 'env(safe-area-inset-top)' }}>
          <Toolbar sx={{ gap: 1, px: { xs: 1.5, sm: 3 } }}>
            <Typography variant="h1" noWrap sx={{ flex: 1 }}>{t(title)}</Typography>
            <StatusChip data-testid="link" tone={connection.tone} label={connection.label} />
            {language}
            <AccountMenu user={user} onAccount={onAccount} onSignOut={onSignOut} />
          </Toolbar>
        </AppBar>
        <Stack component="main" spacing={2} sx={{ p: { xs: 1.5, sm: 3 }, maxWidth: 1440, mx: 'auto' }}>{children}</Stack>
      </Box>
      {phone && (
        <Paper elevation={0} component="nav" sx={{ position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 'appBar', borderTop: 1, borderColor: 'divider', borderRadius: 0, pb: 'env(safe-area-inset-bottom)' }}>
          <BottomNavigation showLabels value={current} onChange={(_, p: P) => onNavigate(p)} sx={{ height: 64, bgcolor: 'transparent', overflowX: 'auto', overflowY: 'hidden', scrollbarWidth: 'none', justifyContent: 'flex-start' }}>
            {items.map(({ page, icon, label }) => (
              <BottomNavigationAction key={page} value={page} label={t(label)} icon={<Icon name={icon} />} sx={{ /* Half a button at the edge shows that the bar slides. */ minWidth: items.length > 6 ? 'calc(100vw / 5.5)' : 0, px: 0.5, color: 'text.secondary' }} />
            ))}
          </BottomNavigation>
        </Paper>
      )}
    </Box>
  );
}

/** Pages before sign-in: brand on top, one centred card. */
export function PublicLayout({ language, wide, children }: { language: React.ReactNode; wide: boolean; children: React.ReactNode }) {
  const t = useT();
  return (
    <Box sx={{ minHeight: '100dvh' }}>
      <Box component="header" sx={(theme) => ({ bgcolor: theme.tokens.sidebar, color: theme.tokens.onSidebar, px: 2, pt: 1.5, pb: 9 })}>
        <Stack direction="row" sx={{ alignItems: 'center', maxWidth: 960, mx: 'auto' }}><Box sx={{ flex: 1 }}><Brand /></Box>{language}</Stack>
        <Typography sx={(theme) => ({ textAlign: 'center', mt: 2, color: theme.tokens.onSidebarMuted })}>{t('tagline')}</Typography>
      </Box>
      <Stack component="main" spacing={2} sx={{ maxWidth: wide ? 760 : 460, mx: 'auto', px: 1.5, mt: -7, pb: 4 }}>
        {children}
        <Box sx={{ alignSelf: 'center' }}><ThemeSwitch /></Box>
      </Stack>
    </Box>
  );
}
