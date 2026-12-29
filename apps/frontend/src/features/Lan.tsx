import { Alert, Button, FormControlLabel, Stack, Switch, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toDataURL } from 'qrcode';
import { useState } from 'react';
import { shortFingerprint, type DeviceInfo, type LanStatus, type PairingQr } from '@garment/contracts';
import { useT } from '../i18n';
import { platform } from '../platform';
import { Section } from '../ui';

export function Lan() {
  const t = useT();
  const client = useQueryClient();
  const [offer, setOffer] = useState<{ qr: PairingQr; image: string } | null>(null);
  const lan = useQuery({ queryKey: ['lan'], queryFn: () => platform.request('GET', '/lan') as Promise<LanStatus>, refetchInterval: 10_000 });
  const devices = useQuery({ queryKey: ['devices'], queryFn: () => platform.request('GET', '/devices') as Promise<DeviceInfo[]> });
  const pending = useQuery({
    queryKey: ['pending'],
    queryFn: () => platform.request('GET', '/pairing/pending') as Promise<{ id: string; deviceName: string; address: string }[]>,
  });
  const act = useMutation({
    mutationFn: ({ method, path, body }: { method: string; path: string; body?: unknown }) => platform.request(method, path, body),
    onSettled: () => client.invalidateQueries(),
  });
  const connect = useMutation({
    mutationFn: async () => {
      const qr = (await platform.request('POST', '/pairing/offer')) as PairingQr;
      return { qr, image: await toDataURL(JSON.stringify(qr), { width: 280 }) };
    },
    onSuccess: setOffer,
  });
  const error = act.error ?? connect.error;
  return (
    <Section title={t('lan')} icon="device">
      <Stack spacing={1.5} sx={{ alignItems: 'flex-start' }}>
        <FormControlLabel
          label={t('lanOn')}
          control={
            <Switch
              checked={lan.data?.enabled ?? false}
              disabled={act.isPending}
              onChange={(_, enabled) => {
                setOffer(null);
                act.mutate({ method: 'PUT', path: '/lan', body: { enabled } });
              }}
            />
          }
        />
        {lan.data?.error && <Alert severity="warning">{lan.data.error}</Alert>}
        {error && <Alert severity="error">{error.message}</Alert>}
        {lan.data?.enabled && (
          <>
            <Typography>{t('address')}: {lan.data.hosts.map((h) => `${h}:${lan.data.port}`).join(', ')}</Typography>
            <Typography>{t('security')}: <strong data-testid="fingerprint">{shortFingerprint(lan.data.fingerprint)}</strong></Typography>
            <Button variant="contained" onClick={() => connect.mutate()}>{t('connect')}</Button>
          </>
        )}
        {offer && (
          <>
            <img src={offer.image} alt="QR" width={280} height={280} data-testid="pairing-qr" style={{ borderRadius: 12, maxWidth: '100%', height: 'auto' }} />
            <Typography>{t('code')}: <strong>{offer.qr.nonce}</strong></Typography>
          </>
        )}
        {pending.data?.map((p) => (
          <Alert key={p.id} severity="info" action={
            <>
              <Button onClick={() => { setOffer(null); act.mutate({ method: 'POST', path: `/pairing/${p.id}/approve` }); }}>{t('approve')}</Button>
              <Button color="error" onClick={() => act.mutate({ method: 'POST', path: `/pairing/${p.id}/reject` })}>{t('reject')}</Button>
            </>
          }>
            {p.deviceName} ({p.address}) {t('wants')}
          </Alert>
        ))}
        {devices.data?.map((d) => (
          <Stack key={d.id} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography>{d.name}</Typography>
            {d.revokedAt ? (
              <Typography color="textSecondary">{t('revoked')}</Typography>
            ) : (
              <Button size="small" color="error" onClick={() => act.mutate({ method: 'DELETE', path: `/devices/${d.id}` })}>{t('revoke')}</Button>
            )}
          </Stack>
        ))}
      </Stack>
    </Section>
  );
}
