import { StockAlertsPanel } from './features/StockAlerts';
import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Typography } from '@mui/material';
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { isAdministrator, type SessionInfo, type Status, type StoreProfile } from '@garment/contracts';
import { Home, type ProductAction } from './features/Home';
import { Products } from './features/Products';
import { Gallery } from './features/Gallery';
import { Dealers } from './features/Dealers';
import { Stock } from './features/Stock';
import { Customers } from './features/Customers';
import { Pos } from './features/Pos';
import { Pairing } from './features/Pairing';
import { Samples } from './features/Samples';
import { Settings } from './features/Settings';
import { Login, Setup } from './features/SignIn';
import { LangContext, translate, useT, type Lang, type TextKey } from './i18n';
import { ApiError, android, platform, userSession } from './platform';
import { SessionContext, ShowRecoveryCode, useSession } from './session';
import { AppShell, LanguageButton, PublicLayout, type NavItem } from './ui/Shell';
import { AppTheme } from './ui/theme';

const isPhone = platform.kind === 'android';
type Page = 'home' | 'pos' | 'customers' | 'products' | 'gallery' | 'stock' | 'dealers' | 'test' | 'settings';

/** Cannot be dismissed by accident: the code is not shown a second time. */
function RecoveryCodeDialog({ code, onDone }: { code: string; onDone(): void }) {
  const t = useT();
  const [written, setWritten] = useState(false);
  return (
    <Dialog open>
      <DialogTitle>{t('recoveryTitle')}</DialogTitle>
      <DialogContent>
        <Typography data-testid="recovery-code" sx={{ fontFamily: 'Consolas, monospace', fontSize: { xs: 18, sm: 24 }, fontWeight: 700, textAlign: 'center', my: 2, p: 2, borderRadius: 1, border: '1px dashed', borderColor: 'divider', overflowWrap: 'anywhere' }}>{code}</Typography>
        <Typography>{t('recoveryHelp')}</Typography>
        <FormControlLabel sx={{ mt: 1 }} label={t('recoveryWritten')} control={<Checkbox checked={written} onChange={(_, on) => setWritten(on)} />} />
      </DialogContent>
      <DialogActions><Button variant="contained" disabled={!written} onClick={onDone}>{t('done')}</Button></DialogActions>
    </Dialog>
  );
}

const icons = { home: 'home', pos: 'cart', customers: 'users', products: 'products', gallery: 'image', stock: 'list', dealers: 'shop', test: 'test', settings: 'settings' } as const;

function Main({ store, language, onSignOut, onDisconnect }: { store?: StoreProfile; language: React.ReactNode; onSignOut(): void; onDisconnect(): void }) {
  const t = useT();
  const client = useQueryClient();
  const { user, permissions } = useSession();
  const [page, setPage] = useState<Page>('home');
  // A new visit number opens the page from its start, also when it is already showing.
  const [visit, setVisit] = useState<{ n: number; action: ProductAction; tab: TextKey | null }>({ n: 0, action: null, tab: null });
  const go = (p: Page, action: ProductAction = null, tab: TextKey | null = null) => { setVisit({ n: visit.n + 1, action, tab }); setPage(p); window.scrollTo(0, 0); };
  const status = useQuery({ queryKey: ['status'], queryFn: () => platform.request('GET', '/status') as Promise<Status>, refetchInterval: 2000 });
  const online = status.isSuccess;
  const stamp = status.data && `${status.data.bootId}:${status.data.revision}`;
  // Something changed on the server, or it restarted: reload everything that is on screen.
  // Thumbnails carry their own version, so they need no reload.
  useEffect(() => {
    if (stamp) void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'status' && q.queryKey[0] !== 'thumb' });
  }, [stamp, client]);
  const signedOut = status.error instanceof ApiError && status.error.status === 401;
  useEffect(() => {
    if (signedOut) void client.resetQueries({ queryKey: ['session'] });
  }, [signedOut, client]);
  const catalog = (['sales.bill', 'stock.view', 'catalog.manage', 'price.manage'] as const).some((p) => permissions.includes(p));
  const canDealers = !!user && isAdministrator(user.role) && permissions.includes('purchases.manage');
  const canStock = permissions.includes('stock.view') || permissions.includes('stock.manage');
  const canPurchase = canDealers && permissions.includes('cost.view');
  const canBill=permissions.includes('sales.bill');
  const pages: Page[] = ['home', ...(canBill ? (['pos'] as const) : []), ...(canBill || permissions.includes('accounts.manage') ? (['customers'] as const) : []), ...(catalog ? (['products', 'gallery'] as const) : []), ...(canStock ? (['stock'] as const) : []), ...(canDealers ? (['dealers'] as const) : []), ...(canBill ? (['test'] as const) : []), 'settings'];
  const current = pages.includes(page) ? page : 'home';
  const connection = online ? { tone: 'success' as const, label: t('live') }
    : status.data || isPhone ? { tone: 'error' as const, label: t('offline') } : { tone: 'neutral' as const, label: t('starting') };
  return (
    <AppShell items={pages.map((p): NavItem<Page> => ({ page: p, icon: icons[p], label: p }))} current={current} onNavigate={(p) => go(p)}
      store={store} user={user!} connection={connection} language={language} onAccount={() => go('settings', null, 'accountTab')} onSignOut={onSignOut}>
      {canStock && (current==='home'||current==='stock') && <StockAlertsPanel canManage={permissions.includes('stock.manage')} key={current} home={current==='home'} online={online}/>}
      {current === 'home' && <Home status={status.data} online={online} catalog={catalog} onProducts={(action) => go('products', action)} onBackups={() => go('settings', null, 'backups')} />}
      {current === 'products' && <Products key={visit.n} online={online} start={visit.action} />}
      {current === 'gallery' && <Gallery key={visit.n} online={online} />}
      {canBill && <Pos active={current==='pos'} online={online} gst={store?.gstRegistered} userId={user!.id}/>}
      {current === 'customers' && <Customers key={visit.n} online={online} />}
      {current === 'stock' && <Stock canPrice={permissions.includes('cost.view')} canManage={permissions.includes('stock.manage')} key={visit.n} online={online} canPurchase={canPurchase} canPay={permissions.includes('accounts.manage')} />}
      {current === 'dealers' && <Dealers key={visit.n} online={online} />}
      {current === 'test' && <Samples online={online} />}
      {current === 'settings' && <Settings key={visit.n} start={visit.tab} />}
      {isPhone && <Button color="error" onClick={onDisconnect}>{t('forget')}</Button>}
    </AppShell>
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

  const language = <LanguageButton lang={lang} onChange={(next) => { localStorage.setItem('lang', next); setChosenLang(next); }} />;
  return (
    <LangContext.Provider value={lang}>
      <ShowRecoveryCode.Provider value={setRecoveryCode}>
        {recoveryCode && <RecoveryCodeDialog code={recoveryCode} onDone={() => setRecoveryCode('')} />}
        {body ? <PublicLayout language={language} wide={!!info?.setupNeeded && !isPhone}>{body}</PublicLayout> : (
          <SessionContext.Provider value={info!}>
            <Main key={info!.user!.id} store={store.data} language={language} onSignOut={() => signOut.mutate()} onDisconnect={disconnect} />
          </SessionContext.Provider>
        )}
      </ShowRecoveryCode.Provider>
    </LangContext.Provider>
  );
}

const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <AppTheme><App /></AppTheme>
    </QueryClientProvider>
  </StrictMode>,
);
