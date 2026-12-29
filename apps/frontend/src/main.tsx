import {
  Alert, AppBar, BottomNavigation, BottomNavigationAction, Box, Button, Checkbox, Chip, CssBaseline, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, List, ListItemButton, ListItemText,
  Paper, Stack, Toolbar, Typography, useMediaQuery,
} from '@mui/material';
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { financialYear, type SessionInfo, type Status, type StoreProfile } from '@garment/contracts';
import { Products } from './features/Products';
import { Pairing } from './features/Pairing';
import { Samples } from './features/Samples';
import { Settings } from './features/Settings';
import { Login, Setup } from './features/SignIn';
import { LangContext, translate, useT, type Lang } from './i18n';
import { ApiError, android, platform, userSession } from './platform';
import { SessionContext, ShowRecoveryCode, useSession } from './session';

const isPhone = platform.kind === 'android';
type Page = 'home' | 'products' | 'test' | 'settings';

/** Cannot be dismissed by accident: the code is not shown a second time. */
function RecoveryCodeDialog({ code, onDone }: { code: string; onDone(): void }) {
  const t = useT();
  const [written, setWritten] = useState(false);
  return (
    <Dialog open>
      <DialogTitle>{t('recoveryTitle')}</DialogTitle>
      <DialogContent>
        <Typography data-testid="recovery-code" sx={{ fontFamily: 'Consolas, monospace', fontSize: 24, textAlign: 'center', my: 2 }}>{code}</Typography>
        <Typography>{t('recoveryHelp')}</Typography>
        <FormControlLabel sx={{ mt: 1 }} label={t('recoveryWritten')} control={<Checkbox checked={written} onChange={(_, on) => setWritten(on)} />} />
      </DialogContent>
      <DialogActions><Button variant="contained" disabled={!written} onClick={onDone}>{t('done')}</Button></DialogActions>
    </Dialog>
  );
}

function Home({ status }: { status: Status | undefined }) {
  const t = useT();
  const { user } = useSession();
  const store = useQuery({ queryKey: ['store'], queryFn: () => platform.request('GET', '/store') as Promise<StoreProfile> });
  if (!store.data) return null;
  const [year, month] = new Date().toLocaleDateString('sv-SE', { timeZone: store.data.timezone }).split('-').map(Number);
  return (
    <Paper sx={{ p: 3 }}>
      <Stack spacing={1}>
        {store.data.logo && <img src={store.data.logo} alt="" style={{ maxHeight: 80, maxWidth: 200, alignSelf: 'flex-start' }} />}
        <Typography variant="h5" component="h2" data-testid="shop-name">{store.data.name}</Typography>
        <Typography>{user?.displayName} · {user && t(user.role)}</Typography>
        <Typography>{t('fy')}: {financialYear({ year, month }, store.data.fyStartMonth)}</Typography>
        {user?.role === 'owner' && !user.hasRecoveryCode && <Alert severity="warning">{t('recoveryMissing')}</Alert>}
        <Alert severity="info">{t('comingNext')}</Alert>
        {status?.dataDir && <Typography color="text.secondary">{t('data')}: {status.dataDir}</Typography>}
      </Stack>
    </Paper>
  );
}

function Shell({ onDisconnect }: { onDisconnect(): void }) {
  const t = useT();
  const client = useQueryClient();
  const { permissions } = useSession();
  const narrow = useMediaQuery('(max-width: 800px)');
  const [page, setPage] = useState<Page>('home');
  const status = useQuery({ queryKey: ['status'], queryFn: () => platform.request('GET', '/status') as Promise<Status>, refetchInterval: 2000 });
  const online = status.isSuccess;
  const stamp = status.data && `${status.data.bootId}:${status.data.revision}`;
  // Something changed on the server, or it restarted: reload everything that is on screen.
  useEffect(() => {
    if (stamp) void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'status' });
  }, [stamp, client]);
  const signedOut = status.error instanceof ApiError && status.error.status === 401;
  useEffect(() => {
    if (signedOut) void client.resetQueries({ queryKey: ['session'] });
  }, [signedOut, client]);
  const catalog = (['sales.bill', 'stock.view', 'catalog.manage', 'price.manage'] as const).some((p) => permissions.includes(p));
  const pages: Page[] = ['home', ...(catalog ? (['products'] as const) : []), ...(permissions.includes('sales.bill') ? (['test'] as const) : []), 'settings'];
  const current = pages.includes(page) ? page : 'home';
  return (
    <Box sx={{ display: 'flex', pb: narrow ? 8 : 0 }}>
      {!narrow && (
        <List component="nav" sx={{ width: 200, flexShrink: 0 }}>
          {pages.map((p) => <ListItemButton key={p} selected={p === current} onClick={() => setPage(p)}><ListItemText primary={t(p)} /></ListItemButton>)}
        </List>
      )}
      <Stack spacing={2} sx={{ flex: 1, minWidth: 0, p: 2, maxWidth: 1000 }}>
        <Chip data-testid="link" sx={{ alignSelf: 'flex-end' }} color={online ? 'success' : status.data ? 'error' : 'default'}
          label={t(online ? 'live' : status.data || isPhone ? 'offline' : 'starting')} />
        {current === 'home' && <Home status={status.data} />}
        {current === 'products' && <Products online={online} />}
        {current === 'test' && <Samples online={online} />}
        {current === 'settings' && <Settings />}
        {isPhone && <Button color="error" onClick={onDisconnect}>{t('forget')}</Button>}
      </Stack>
      {narrow && (
        <Paper elevation={3} sx={{ position: 'fixed', bottom: 0, left: 0, right: 0 }}>
          <BottomNavigation showLabels value={current} onChange={(_, p: Page) => setPage(p)}>
            {pages.map((p) => <BottomNavigationAction key={p} value={p} label={t(p)} />)}
          </BottomNavigation>
        </Paper>
      )}
    </Box>
  );
}

function App() {
  const client = useQueryClient();
  const [chosenLang, setChosenLang] = useState(() => localStorage.getItem('lang') as Lang | null);
  const [paired, setPaired] = useState<boolean | null>(isPhone ? null : true);
  useEffect(() => {
    if (isPhone) void android.load().then((c) => setPaired(!!c), () => setPaired(false));
  }, []);
  const [recoveryCode, setRecoveryCode] = useState('');
  const session = useQuery({
    queryKey: ['session'],
    queryFn: () => platform.request('GET', '/session') as Promise<SessionInfo>,
    enabled: paired === true,
    refetchInterval: (q) => (q.state.data ? false : 1000), // the server may still be starting
  });
  const info = session.data;
  const store = useQuery({ queryKey: ['store'], queryFn: () => platform.request('GET', '/store') as Promise<StoreProfile>, enabled: !!info?.user });
  const lang: Lang = chosenLang ?? store.data?.language ?? 'hi';
  const t = translate(lang);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const signOut = useMutation({
    mutationFn: () => platform.request('POST', '/auth/logout'),
    onSettled: () => {
      userSession.clear();
      return client.resetQueries();
    },
  });
  const unpaired = isPhone && session.error instanceof ApiError && session.error.status === 401;
  const disconnect = () =>
    void android.forget().then(() => {
      client.clear();
      setPaired(false);
    });

  let body: React.ReactNode;
  if (paired === false || unpaired) body = <Pairing onPaired={() => { client.clear(); setPaired(true); }} />;
  else if (!info) body = <Alert severity="info">{t('starting')}</Alert>;
  else if (info.setupNeeded) body = isPhone ? <Alert severity="info">{t('setupOnPc')}</Alert> : <Setup />;
  else if (!info.user) body = <Login />;

  return (
    <LangContext.Provider value={lang}>
      <ShowRecoveryCode.Provider value={setRecoveryCode}>
      <CssBaseline />
      {recoveryCode && <RecoveryCodeDialog code={recoveryCode} onDone={() => setRecoveryCode('')} />}
      <AppBar position="sticky">
        <Toolbar sx={{ gap: 1 }}>
          <Typography component="h1" sx={{ flex: 1 }}>{t('title')}</Typography>
          <Button color="inherit" onClick={() => {
            const next = lang === 'en' ? 'hi' : 'en';
            localStorage.setItem('lang', next);
            setChosenLang(next);
          }}>{lang === 'en' ? 'हिंदी' : 'English'}</Button>
          {info?.user && <Button color="inherit" onClick={() => signOut.mutate()}>{t('signOut')}</Button>}
        </Toolbar>
      </AppBar>
      {body ? <Box sx={{ maxWidth: 800, mx: 'auto', p: 2 }}>{body}</Box> : (
        <SessionContext.Provider value={info!}><Shell key={info!.user!.id} onDisconnect={disconnect} /></SessionContext.Provider>
      )}
      </ShowRecoveryCode.Provider>
    </LangContext.Provider>
  );
}

const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
