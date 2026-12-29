import { Alert, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { passwordSchema, pinSchema, recoveryCodeSchema, usernameSchema, type StoreProfileInput } from '@garment/contracts';
import { useError, useT } from '../i18n';
import { platform } from '../platform';
import { useSignIn } from '../session';
import { StoreForm, emptyStore, invalidFields } from './StoreForm';

function Recover({ onBack }: { onBack(): void }) {
  const t = useT();
  const showError = useError();
  const recover = useSignIn('/auth/recover');
  const [v, setV] = useState({ username: '', code: '', newPassword: '', again: '' });
  const set = (key: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [key]: e.target.value });
  const mismatch = !!v.again && v.again !== v.newPassword;
  const valid = usernameSchema.safeParse(v.username).success && recoveryCodeSchema.safeParse(v.code).success &&
    passwordSchema.safeParse(v.newPassword).success && v.again === v.newPassword;
  return (
    <Paper sx={{ p: 3, maxWidth: 480, mx: 'auto', width: '100%' }} component="form" onSubmit={(e: React.FormEvent) => {
      e.preventDefault();
      recover.mutate({ username: v.username, code: v.code, newPassword: v.newPassword });
    }}>
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">{t('forgot')}</Typography>
        {recover.error && <Alert severity="error">{showError(recover.error)}</Alert>}
        <TextField autoFocus label={t('username')} value={v.username} onChange={set('username')} />
        <TextField label={t('recoveryCode')} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" value={v.code} autoComplete="off" onChange={set('code')} />
        <TextField type="password" label={t('newPassword')} helperText={t('passwordRule')} value={v.newPassword} autoComplete="new-password" onChange={set('newPassword')} />
        <TextField type="password" label={t('passwordAgain')} value={v.again} autoComplete="new-password" error={mismatch} helperText={mismatch ? t('mismatch') : ''} onChange={set('again')} />
        <Button type="submit" variant="contained" disabled={!valid || recover.isPending}>{t('recoverButton')}</Button>
        <Button onClick={onBack}>{t('back')}</Button>
      </Stack>
    </Paper>
  );
}

export function Login() {
  const t = useT();
  const showError = useError();
  const login = useSignIn('/auth/login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [forgot, setForgot] = useState(false);
  if (forgot) return <Recover onBack={() => setForgot(false)} />;
  return (
    <Paper sx={{ p: 3, maxWidth: 400, mx: 'auto', width: '100%' }} component="form" onSubmit={(e: React.FormEvent) => {
      e.preventDefault();
      login.mutate({ username, password }, { onError: () => setPassword('') });
    }}>
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">{t('signIn')}</Typography>
        {login.error && <Alert severity="error">{showError(login.error)}</Alert>}
        <TextField autoFocus label={t('username')} value={username} autoComplete="username" onChange={(e) => setUsername(e.target.value)} />
        <TextField type="password" label={t('password')} value={password} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} />
        <Button type="submit" variant="contained" disabled={login.isPending || !username || !password}>{t('signIn')}</Button>
        {platform.kind === 'desktop' && <Button onClick={() => setForgot(true)}>{t('forgot')}</Button>}
      </Stack>
    </Paper>
  );
}

export function Setup() {
  const t = useT();
  const showError = useError();
  const setup = useSignIn('/setup');
  const [store, setStore] = useState<StoreProfileInput>(emptyStore);
  const [owner, setOwner] = useState({ displayName: '', username: '', password: '', again: '', pin: '' });
  const [checked, setChecked] = useState(false);
  const badStore = invalidFields(store);
  const bad = {
    displayName: !owner.displayName.trim(),
    username: !usernameSchema.safeParse(owner.username).success,
    password: !passwordSchema.safeParse(owner.password).success,
    again: owner.again !== owner.password,
    pin: !pinSchema.safeParse(owner.pin).success,
  };
  const valid = badStore.size === 0 && !Object.values(bad).some(Boolean);
  const field = (key: keyof typeof owner, label: string, help = '', type = 'text') => (
    <TextField required type={type} label={label} helperText={help} value={owner[key]} error={checked && bad[key]}
      autoComplete={type === 'password' ? 'new-password' : 'off'} onChange={(e) => setOwner({ ...owner, [key]: e.target.value })} />
  );
  return (
    <Paper sx={{ p: 3 }} component="form" noValidate onSubmit={(e: React.FormEvent) => {
      e.preventDefault();
      setChecked(true);
      const { again: _again, ...account } = owner;
      if (valid) setup.mutate({ store, owner: account });
    }}>
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">{t('setupTitle')}</Typography>
        <StoreForm value={store} onChange={setStore} invalid={checked ? badStore : new Set()} />
        <Typography variant="h6" component="h2">{t('ownerDetails')}</Typography>
        {field('displayName', t('fullName'))}
        {field('username', t('username'), t('usernameRule'))}
        {field('password', t('password'), t('passwordRule'), 'password')}
        {field('again', t('passwordAgain'), checked && bad.again ? t('mismatch') : '', 'password')}
        {field('pin', t('pin'), t('pinRule'), 'password')}
        <Alert severity="warning">{t('ownerWarning')}</Alert>
        {checked && !valid && <Alert severity="error">{t('checkFields')}</Alert>}
        {setup.error && <Alert severity="error">{showError(setup.error)}</Alert>}
        <Button type="submit" variant="contained" disabled={setup.isPending}>{t('finish')}</Button>
      </Stack>
    </Paper>
  );
}
