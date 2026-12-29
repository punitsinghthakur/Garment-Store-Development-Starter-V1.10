import { Alert, Button, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { passwordSchema, pinSchema, recoveryCodeSchema, usernameSchema, type StoreProfileInput } from '@garment/contracts';
import { useError, useT } from '../i18n';
import { platform } from '../platform';
import { useSignIn } from '../session';
import { PasswordField, Section } from '../ui';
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
    <Section title={t('forgot')} icon="lock"><form onSubmit={(e: React.FormEvent) => {
      e.preventDefault();
      recover.mutate({ username: v.username, code: v.code, newPassword: v.newPassword });
    }}>
      <Stack spacing={2}>
        {recover.error && <Alert severity="error">{showError(recover.error)}</Alert>}
        <TextField autoFocus label={t('username')} value={v.username} onChange={set('username')} />
        <TextField label={t('recoveryCode')} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" value={v.code} autoComplete="off" onChange={set('code')} />
        <PasswordField label={t('newPassword')} helperText={t('passwordRule')} value={v.newPassword} autoComplete="new-password" onChange={set('newPassword')} />
        <PasswordField label={t('passwordAgain')} value={v.again} autoComplete="new-password" error={mismatch} helperText={mismatch ? t('mismatch') : ''} onChange={set('again')} />
        <Button type="submit" size="large" variant="contained" disabled={!valid || recover.isPending}>{t('recoverButton')}</Button>
        <Button onClick={onBack}>{t('back')}</Button>
      </Stack>
    </form></Section>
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
    <Section title={t('signIn')} icon="user"><form onSubmit={(e: React.FormEvent) => {
      e.preventDefault();
      login.mutate({ username, password }, { onError: () => setPassword('') });
    }}>
      <Stack spacing={2}>
        {login.error && <Alert severity="error">{showError(login.error)}</Alert>}
        <TextField autoFocus label={t('username')} value={username} autoComplete="username" onChange={(e) => setUsername(e.target.value)} />
        <PasswordField label={t('password')} value={password} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} />
        <Button type="submit" size="large" variant="contained" disabled={login.isPending || !username || !password}>{t('signIn')}</Button>
        {platform.kind === 'desktop' && <Button onClick={() => setForgot(true)}>{t('forgot')}</Button>}
      </Stack>
    </form></Section>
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
  const field = (key: keyof typeof owner, label: string, help = '', Input: typeof PasswordField | typeof TextField = TextField) => (
    <Input required label={label} helperText={help} value={owner[key]} error={checked && bad[key]}
      autoComplete={Input === PasswordField ? 'new-password' : 'off'} onChange={(e) => setOwner({ ...owner, [key]: e.target.value })} />
  );
  return (
    <Section title={t('setupTitle')} icon="shop"><form noValidate onSubmit={(e: React.FormEvent) => {
      e.preventDefault();
      setChecked(true);
      const { again: _again, ...account } = owner;
      if (valid) setup.mutate({ store, owner: account });
    }}>
      <Stack spacing={2}>
        <StoreForm value={store} onChange={setStore} invalid={checked ? badStore : new Set()} />
        <Typography variant="h3" component="h2" sx={{ pt: 1 }}>{t('ownerDetails')}</Typography>
        {field('displayName', t('fullName'))}
        {field('username', t('username'), t('usernameRule'))}
        {field('password', t('password'), t('passwordRule'), PasswordField)}
        {field('again', t('passwordAgain'), checked && bad.again ? t('mismatch') : '', PasswordField)}
        {field('pin', t('pin'), t('pinRule'), PasswordField)}
        <Alert severity="warning">{t('ownerWarning')}</Alert>
        {checked && !valid && <Alert severity="error">{t('checkFields')}</Alert>}
        {setup.error && <Alert severity="error">{showError(setup.error)}</Alert>}
        <Button type="submit" size="large" variant="contained" disabled={setup.isPending}>{t('finish')}</Button>
      </Stack>
    </form></Section>
  );
}
