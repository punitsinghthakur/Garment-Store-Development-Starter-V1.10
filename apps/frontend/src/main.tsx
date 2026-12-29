import { AppBar, Box, Button, Chip, Container, CssBaseline, Stack, Toolbar, Typography } from '@mui/material';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Status } from '@garment/contracts';
import { Backups } from './features/Backups';
import { Lan } from './features/Lan';
import { Pairing } from './features/Pairing';
import { Samples } from './features/Samples';
import { LangContext, translate, type Lang } from './i18n';
import { ApiError, android, platform } from './platform';

function App() {
  const client = useQueryClient();
  const isPhone = platform.kind === 'android';
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('lang') === 'en' ? 'en' : 'hi'));
  const [paired, setPaired] = useState<boolean | null>(isPhone ? null : true);
  const t = translate(lang);

  useEffect(() => {
    if (isPhone) void android.load().then((c) => setPaired(!!c), () => setPaired(false));
  }, [isPhone]);
  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem('lang', lang);
  }, [lang]);

  const status = useQuery({
    queryKey: ['status'],
    queryFn: () => platform.request('GET', '/status') as Promise<Status>,
    refetchInterval: 2000,
    enabled: paired === true,
  });
  const online = status.isSuccess && !status.isError;
  const stamp = status.data && `${status.data.bootId}:${status.data.revision}`;
  // Something changed on the server, or it restarted: reload everything that is on screen.
  useEffect(() => {
    if (stamp) void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'status' });
  }, [stamp, client]);
  const revoked = isPhone && status.error instanceof ApiError && status.error.status === 401;
  const disconnect = () =>
    void android.forget().then(() => {
      client.clear();
      setPaired(false);
    });

  return (
    <LangContext.Provider value={lang}>
      <CssBaseline />
      <AppBar position="sticky">
        <Toolbar sx={{ gap: 1 }}>
          <Typography component="h1" sx={{ flex: 1 }}>{t('title')}</Typography>
          {paired && <Chip data-testid="link" color={online ? 'success' : status.data ? 'error' : 'default'} label={online ? t('live') : status.data || isPhone ? t('offline') : t('starting')} />}
          <Button color="inherit" onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}>{lang === 'en' ? 'हिंदी' : 'English'}</Button>
        </Toolbar>
      </AppBar>
      <Container maxWidth="md" sx={{ py: 2 }}>
        <Stack spacing={2}>
          {(paired === false || revoked) && <Pairing onPaired={() => { client.clear(); setPaired(true); }} />}
          {paired && !revoked && <Samples online={online} />}
          {!isPhone && <><Lan /><Backups /></>}
          {status.data?.dataDir && <Box sx={{ color: 'text.secondary' }}>{t('data')}: {status.data.dataDir}</Box>}
          {isPhone && paired && <Button color="error" onClick={disconnect}>{t('forget')}</Button>}
        </Stack>
      </Container>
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
