import { Alert, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { DEFAULT_LAN_PORT, pairingQrSchema, shortFingerprint } from '@garment/contracts';
import { useT } from '../i18n';
import { android, fromQr, type Connection } from '../platform';
import { CameraScanner } from './Scanner';

export function Pairing({ onPaired }: { onPaired(): void }) {
  const t = useT();
  const [state, setState] = useState<'idle' | 'busy' | 'waiting'>('idle');
  const [error, setError] = useState('');
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [found, setFound] = useState<Connection | null>(null);

  async function pair(conn: Connection, nonce: string) {
    setError('');
    setState('waiting');
    try {
      const ticket = await android.startPairing(conn, nonce, 'Android');
      for (;;) {
        const result = await android.redeem(conn, ticket);
        if (result === 'approved') return onPaired();
        if (result === 'rejected') throw new Error(t('rejected'));
        await new Promise((r) => setTimeout(r, 1500));
      }
    } catch (e) {
      setError((e as Error).message);
      setState('idle');
    }
  }
  function scanned(text: string) {
    let qr;
    try {
      qr = pairingQrSchema.parse(JSON.parse(text));
    } catch {
      return setError(t('badQr'));
    }
    void pair(fromQr(qr), qr.nonce);
  }
  async function check() {
    setError('');
    setState('busy');
    try {
      const [host, port] = address.trim().split(':');
      const lanPort = Number(port ?? DEFAULT_LAN_PORT);
      const { fingerprint } = await android.probe(host, lanPort);
      setFound({ serverId: '', hosts: [host], port: lanPort, fingerprint });
    } catch (e) {
      setError((e as Error).message);
    }
    setState('idle');
  }
  /** The person has matched the security number, so the certificate can now be trusted. */
  async function confirmManual(conn: Connection) {
    try {
      conn.serverId = await android.identify(conn);
      await pair(conn, code.trim().toUpperCase());
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (state === 'waiting') return <Alert severity="info">{t('waiting')}</Alert>;
  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={2}>
        <Typography variant="h6">{t('pairTitle')}</Typography>
        {error && <Alert severity="error">{error}</Alert>}
        <CameraScanner label={t('scanQr')} onResult={scanned} />
        <Typography>{t('manual')}</Typography>
        <TextField label={t('address')} placeholder="192.168.1.10" value={address} onChange={(e) => { setAddress(e.target.value); setFound(null); }} />
        <TextField label={t('code')} value={code} onChange={(e) => setCode(e.target.value)} />
        {found ? (
          <Alert severity="warning" action={<Button onClick={() => void confirmManual(found)}>{t('yes')}</Button>}>
            {t('compare')} <strong>{shortFingerprint(found.fingerprint)}</strong>
          </Alert>
        ) : (
          <Button variant="contained" disabled={state === 'busy' || !address || !code} onClick={() => void check()}>{t('check')}</Button>
        )}
      </Stack>
    </Paper>
  );
}
