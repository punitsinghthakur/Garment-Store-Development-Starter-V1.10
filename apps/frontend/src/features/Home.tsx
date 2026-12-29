import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { financialYear, type BackupInfo, type ProductPage, type Status, type StoreProfile, type Term } from '@garment/contracts';
import { useT } from '../i18n';
import { platform } from '../platform';
import { useSession } from '../session';
import { Icon, Kpi, Loading, Section, StatusChip } from '../ui';

export type ProductAction = 'add' | 'import' | null;
const get = <T,>(path: string) => () => platform.request('GET', path) as Promise<T>;

/** Shows only what the shop really has. Sales, stock and dues join when their modules exist. */
export function Home({ status, online, catalog, onProducts, onBackups }: {
  status: Status | undefined; online: boolean; catalog: boolean; onProducts(action: ProductAction): void; onBackups(): void;
}) {
  const t = useT();
  const { user, permissions } = useSession();
  const desktop = platform.kind === 'desktop';
  const mayBackup = desktop && permissions.includes('backup.manage');
  const mayEdit = permissions.includes('catalog.manage');
  const store = useQuery({ queryKey: ['store'], queryFn: get<StoreProfile>('/store') });
  const active = useQuery({ queryKey: ['count', 'active'], enabled: catalog, queryFn: get<ProductPage>('/products') });
  const archived = useQuery({ queryKey: ['count', 'archived'], enabled: catalog, queryFn: get<ProductPage>('/products?status=archived') });
  const terms = useQuery({ queryKey: ['terms'], enabled: catalog, queryFn: get<Term[]>('/terms') });
  const backups = useQuery({ queryKey: ['backups'], enabled: mayBackup, queryFn: get<BackupInfo[]>('/backups') });
  if (!store.data) return <Loading />;
  const [year, month] = new Date().toLocaleDateString('sv-SE', { timeZone: store.data.timezone }).split('-').map(Number);
  const countTerms = (kind: Term['kind']) => terms.data?.filter((x) => x.kind === kind && !x.parentId).length;
  const last = backups.data?.map((b) => b.createdAt).sort().at(-1);
  return (
    <>
      <Section>
        <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
          {store.data.logo && <img src={store.data.logo} alt="" style={{ maxHeight: 64, maxWidth: 140 }} />}
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="h2" data-testid="shop-name" sx={{ overflowWrap: 'anywhere' }}>{store.data.name}</Typography>
            <Typography color="textSecondary">{user?.displayName} · {user && t(user.role)} · {t('fy')} {financialYear({ year, month }, store.data.fyStartMonth)}</Typography>
          </Box>
        </Stack>
      </Section>
      {user?.role === 'owner' && !user.hasRecoveryCode && <Alert severity="warning">{t('recoveryMissing')}</Alert>}
      {catalog && (
        <>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
            <Kpi icon="products" label={t('products')} value={active.data?.total} />
            <Kpi icon="grid" label={t('categories')} value={countTerms('category')} />
            <Kpi icon="tag" label={t('brands')} value={countTerms('brand')} />
            <Kpi icon="history" label={t('archivedProducts')} value={archived.data?.total} />
          </Box>
          <Section title={t('quickActions')}>
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
              {mayEdit && <Button variant="contained" startIcon={<Icon name="add" />} disabled={!online} onClick={() => onProducts('add')}>{t('addProduct')}</Button>}
              <Button variant="outlined" startIcon={<Icon name="search" />} onClick={() => onProducts(null)}>{t('findProduct')}</Button>
              {mayEdit && desktop && <Button variant="outlined" startIcon={<Icon name="upload" />} disabled={!online} onClick={() => onProducts('import')}>{t('importCsv')}</Button>}
              {mayBackup && <Button variant="outlined" startIcon={<Icon name="backup" />} onClick={onBackups}>{t('backups')}</Button>}
            </Stack>
          </Section>
        </>
      )}
      <Section title={t('localStatus')} icon="system">
        <Stack spacing={1}>
          <Box><StatusChip tone={online ? 'success' : 'error'} label={t(online ? 'savingHere' : 'offline')} /></Box>
          {mayBackup && backups.data && <Typography>{t('lastBackup')}: {last ? new Date(last).toLocaleString() : t('never')}</Typography>}
          {status?.dataDir && <Typography variant="body2" color="textSecondary" sx={{ overflowWrap: 'anywhere' }}>{t('data')}: {status.dataDir}</Typography>}
        </Stack>
      </Section>
      <Alert severity="info">{t('comingNext')}</Alert>
    </>
  );
}
