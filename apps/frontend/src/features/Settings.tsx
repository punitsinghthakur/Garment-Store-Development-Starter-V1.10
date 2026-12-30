import {
  Alert, Button, Box, Checkbox, Dialog, DialogActions, DialogContent, FormControlLabel, MenuItem, Paper, Stack, Switch, Tab,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useContext, useState } from 'react';
import {
  PERMISSIONS, PROFIT_SURFACES, ROLES, isAdministrator, passwordSchema, pinSchema, usernameSchema,
  type AuditEntry, type Permission, type ProfitSettings, type RecoveryCodeResult, type Role, type StoreProfile, type StoreProfileInput, type UserInfo,
} from '@garment/contracts';
import { useError, useT, type TextKey } from '../i18n';
import { platform } from '../platform';
import { ShowRecoveryCode, useSave, useSession } from '../session';
import { Icon, Loading, PasswordField, Section, ThemeSwitch, usePhone, type IconName } from '../ui';
import { Backups } from './Backups';
import { Lan } from './Lan';
import { StoreForm, invalidFields } from './StoreForm';

const get = <T,>(path: string) => () => platform.request('GET', path) as Promise<T>;

function Result({ save }: { save: { error: Error | null; isSuccess: boolean } }) {
  const t = useT();
  const showError = useError();
  if (save.error) return <Alert severity="error">{showError(save.error)}</Alert>;
  return save.isSuccess ? <Alert>{t('saved')}</Alert> : null;
}

function StoreSettings() {
  const t = useT();
  const store = useQuery({ queryKey: ['store'], queryFn: get<StoreProfile>('/store') });
  const printers = useQuery({ queryKey: ['printers'], queryFn: get<string[]>('/printers') });
  // The version is taken when editing starts, so someone else's change in between is not overwritten.
  const [draft, setDraft] = useState<{ version: number; profile: StoreProfileInput } | null>(null);
  const save = useSave<{ version: number; profile: StoreProfileInput }>('PUT', () => '/store');
  if (!store.data) return <Loading />;
  const { currency: _c, timezone: _t, version, ...saved } = store.data;
  const profile = draft?.profile ?? saved;
  const invalid = invalidFields(profile);
  return (
    <Stack spacing={2}>
      <StoreForm value={profile} printers={printers.data ?? []} invalid={invalid} onChange={(p) => { save.reset(); setDraft({ version: draft?.version ?? version, profile: p }); }} />
      <Result save={save} />
      <Button variant="contained" disabled={!draft || invalid.size > 0 || save.isPending}
        onClick={() => save.mutate(draft!, { onSettled: () => setDraft(null) })}>{t('save')}</Button>
    </Stack>
  );
}

function Users() {
  const t = useT();
  const { user: me } = useSession();
  const users = useQuery({ queryKey: ['users'], queryFn: get<UserInfo[]>('/users') });
  const blank = { username: '', displayName: '', password: '', role: 'cashier' as Role };
  const [form, setForm] = useState(blank);
  const [resetting, setResetting] = useState<UserInfo | null>(null);
  const [password, setPassword] = useState('');
  const create = useSave<typeof blank>('POST', () => '/users');
  const update = useSave<{ id: string; change: Partial<UserInfo> }>('PATCH', (v) => `/users/${v.id}`, (v) => v.change);
  const reset = useSave<{ id: string; password: string }>('PUT', (v) => `/users/${v.id}/password`, (v) => ({ password: v.password }));
  const allowed = ROLES.filter((r) => me?.role === 'owner' || !isAdministrator(r));
  const valid = usernameSchema.safeParse(form.username).success && !!form.displayName.trim() && passwordSchema.safeParse(form.password).success;
  const closeReset = () => { setResetting(null); setPassword(''); };
  return (
    <Stack spacing={2}>
      <TableContainer>
        <Table size="small">
          <TableHead><TableRow><TableCell>{t('fullName')}</TableCell><TableCell>{t('role')}</TableCell><TableCell>{t('active')}</TableCell><TableCell /></TableRow></TableHead>
          <TableBody>
            {users.data?.map((u) => {
              const locked = u.id === me?.id || !allowed.includes(u.role);
              return (
                <TableRow key={u.id} data-testid={`user-${u.username}`}>
                  <TableCell>{u.displayName}<br /><small>{u.username}</small></TableCell>
                  <TableCell>
                    {locked ? t(u.role) : (
                      <TextField select size="small" value={u.role} onChange={(e) => update.mutate({ id: u.id, change: { role: e.target.value as Role } })}>
                        {allowed.map((r) => <MenuItem key={r} value={r}>{t(r)}</MenuItem>)}
                      </TextField>
                    )}
                  </TableCell>
                  <TableCell><Switch checked={u.active} disabled={locked} slotProps={{ input: { 'aria-label': `${t('active')} ${u.username}` } }} onChange={(_, active) => update.mutate({ id: u.id, change: { active } })} /></TableCell>
                  <TableCell>{!locked && <Button size="small" onClick={() => setResetting(u)}>{t('resetPassword')}</Button>}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
      <Result save={update} />
      <Typography variant="h3">{t('addUser')}</Typography>
      <Stack spacing={2} component="form" onSubmit={(e: React.FormEvent) => { e.preventDefault(); create.mutate(form, { onSuccess: () => setForm(blank) }); }}>
        <TextField label={t('fullName')} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
        <TextField label={t('username')} helperText={t('usernameRule')} value={form.username} autoComplete="off" onChange={(e) => setForm({ ...form, username: e.target.value })} />
        <PasswordField label={t('password')} helperText={t('passwordRule')} value={form.password} autoComplete="new-password" onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <TextField select label={t('role')} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
          {allowed.map((r) => <MenuItem key={r} value={r}>{t(r)}</MenuItem>)}
        </TextField>
        <Result save={create} />
        <Button type="submit" variant="contained" disabled={!valid || create.isPending}>{t('addUser')}</Button>
      </Stack>
      <Dialog open={!!resetting} onClose={closeReset}>
        <DialogContent>
          <Typography variant="h3" sx={{ mb: 2 }}>{t('resetPassword')}: {resetting?.displayName}</Typography>
          <PasswordField label={t('newPassword')} helperText={t('passwordRule')} value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={closeReset}>{t('cancel')}</Button>
          <Button disabled={!passwordSchema.safeParse(password).success} onClick={() => { reset.mutate({ id: resetting!.id, password }); closeReset(); }}>{t('save')}</Button>
        </DialogActions>
      </Dialog>
      <Result save={reset} />
    </Stack>
  );
}

function RolePermissions() {
  const t = useT();
  const roles = useQuery({ queryKey: ['roles'], queryFn: get<Record<string, Permission[]>>('/roles') });
  const save = useSave<{ role: string; permissions: Permission[] }>('PUT', (v) => `/roles/${v.role}`, (v) => ({ permissions: v.permissions }));
  if (!roles.data) return <Loading />;
  const names = Object.keys(roles.data) as Role[];
  return (
    <Stack spacing={2}>
      <TableContainer>
        <Table size="small">
          <TableHead><TableRow><TableCell />{names.map((r) => <TableCell key={r} align="center">{t(r)}</TableCell>)}</TableRow></TableHead>
          <TableBody>
            {PERMISSIONS.map((p) => (
              <TableRow key={p}>
                <TableCell>{t(p)}</TableCell>
                {names.map((role) => {
                  const has = roles.data[role].includes(p);
                  return (
                    <TableCell key={role} align="center">
                      <Checkbox checked={has} disabled={save.isPending} slotProps={{ input: { 'aria-label': `${role} ${p}` } }}
                        onChange={() => save.mutate({ role, permissions: has ? roles.data[role].filter((x) => x !== p) : [...roles.data[role], p] })} />
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <Result save={save} />
    </Stack>
  );
}

function Privacy() {
  const t = useT();
  const settings = useQuery({ queryKey: ['profit'], queryFn: get<ProfitSettings>('/settings/profit') });
  const save = useSave<ProfitSettings>('PUT', () => '/settings/profit');
  const s = settings.data;
  if (!s) return <Loading />;
  return (
    <Stack spacing={1}>
      <FormControlLabel label={t('profitMaster')} control={<Switch checked={s.enabled} disabled={save.isPending} onChange={(_, enabled) => save.mutate({ ...s, enabled })} />} />
      <Typography color="textSecondary">{t('profitHelp')}</Typography>
      <Typography sx={{ pt: 1 }}>{t('profitWhere')}</Typography>
      {PROFIT_SURFACES.map((k) => (
        <FormControlLabel key={k} label={t(k)} control={<Checkbox checked={s.surfaces[k]} disabled={!s.enabled || save.isPending} onChange={(_, on) => save.mutate({ ...s, surfaces: { ...s.surfaces, [k]: on } })} />} />
      ))}
      <Typography sx={{ pt: 1 }}>{t('profitWho')}</Typography>
      {(['manager', 'cashier', 'accountant', 'staff'] as const).map((r) => (
        <FormControlLabel key={r} label={t(r)} control={<Checkbox checked={s.roles.includes(r)} disabled={!s.enabled || save.isPending} onChange={(_, on) => save.mutate({ ...s, roles: on ? [...s.roles, r] : s.roles.filter((x) => x !== r) })} />} />
      ))}
      <Result save={save} />
    </Stack>
  );
}

function Audit() {
  const t = useT();
  const log = useInfiniteQuery({
    queryKey: ['audit'],
    queryFn: ({ pageParam }) => platform.request('GET', `/audit${pageParam ? `?before=${pageParam}` : ''}`) as Promise<AuditEntry[]>,
    initialPageParam: 0,
    getNextPageParam: (last) => (last.length === 50 ? last.at(-1)!.id : undefined),
  });
  return (
    <Stack spacing={1}>
      <TableContainer>
        <Table size="small">
          <TableBody>
            {log.data?.pages.flat().map((a) => (
              <TableRow key={a.id} data-testid="audit"><TableCell>{new Date(a.at).toLocaleString()}</TableCell><TableCell>{a.actor}</TableCell><TableCell>{a.action}</TableCell><TableCell sx={{ wordBreak: 'break-word' }}>{a.detail}</TableCell></TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {log.hasNextPage && <Button onClick={() => void log.fetchNextPage()}>{t('older')}</Button>}
    </Stack>
  );
}

function SecretForm({ path, field, check, type, rule }: { path: string; field: string; check(v: string): boolean; type: TextKey; rule: TextKey }) {
  const t = useT();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const save = useSave<object>('PUT', () => path);
  return (
    <Stack spacing={2} component="form" onSubmit={(e: React.FormEvent) => {
      e.preventDefault();
      save.mutate({ currentPassword: current, [field]: next }, {
        onSuccess: () => { setNext(''); setAgain(''); },
        onSettled: () => setCurrent(''),
      });
    }}>
      <PasswordField label={t('currentPassword')} value={current} autoComplete="current-password" onChange={(e) => setCurrent(e.target.value)} />
      <PasswordField label={t(type)} value={next} autoComplete="new-password" helperText={t(rule)} error={!!next && !check(next)} onChange={(e) => setNext(e.target.value)} />
      <PasswordField label={`${t(type)} (2)`} value={again} autoComplete="new-password" error={!!again && again !== next} helperText={again && again !== next ? t('mismatch') : ''} onChange={(e) => setAgain(e.target.value)} />
      <Result save={save} />
      <Button type="submit" variant="contained" disabled={!current || !check(next) || next !== again || save.isPending}>{t('save')}</Button>
    </Stack>
  );
}
function RecoveryForm() {
  const t = useT();
  const show = useContext(ShowRecoveryCode);
  const [currentPassword, setCurrent] = useState('');
  const save = useSave<object>('POST', () => '/auth/recovery-code');
  return (
    <Stack spacing={2} component="form" onSubmit={(e: React.FormEvent) => {
      e.preventDefault();
      save.mutate({ currentPassword }, {
        onSuccess: (r) => show((r as RecoveryCodeResult).recoveryCode),
        onSettled: () => setCurrent(''),
      });
    }}>
      <PasswordField label={t('currentPassword')} value={currentPassword} autoComplete="current-password" onChange={(e) => setCurrent(e.target.value)} />
      <Result save={save} />
      <Button type="submit" variant="contained" disabled={!currentPassword || save.isPending}>{t('recoveryNew')}</Button>
    </Stack>
  );
}
function Account() {
  const t = useT();
  const { user } = useSession();
  return (
    <Stack spacing={2}>
      <Section title={t('appearance')} icon="sun"><ThemeSwitch /></Section>
      <Section title={t('changePassword')} icon="lock"><SecretForm path="/auth/password" field="newPassword" type="newPassword" rule="passwordRule" check={(v) => passwordSchema.safeParse(v).success} /></Section>
      {user && isAdministrator(user.role) && platform.kind === 'desktop' && (
        <Section title={t('changePin')} icon="shield"><SecretForm path="/auth/admin-pin" field="pin" type="pin" rule="pinDigits" check={(v) => pinSchema.safeParse(v).success} /></Section>
      )}
      {user?.role === 'owner' && platform.kind === 'desktop' && <Section title={t('recoveryNew')} icon="lock"><RecoveryForm /></Section>}
    </Stack>
  );
}

export function Settings({ start }: { start: TextKey | null }) {
  const t = useT();
  const phone = usePhone();
  const { user, permissions } = useSession();
  const owner = user?.role === 'owner';
  const can = (p: Permission) => platform.kind === 'desktop' && permissions.includes(p);
  // Screens that bring their own cards are not wrapped in another one.
  const all: [TextKey, IconName, boolean, () => React.ReactNode, 'bare'?][] = [
    ['storeTab', 'shop', can('store.manage'), () => <StoreSettings />],
    ['usersTab', 'users', can('users.manage'), () => <Users />],
    ['rolesTab', 'shield', owner && platform.kind === 'desktop', () => <RolePermissions />],
    ['privacyTab', 'lock', owner && platform.kind === 'desktop', () => <Privacy />],
    ['devicesTab', 'device', can('devices.manage'), () => <Lan />, 'bare'],
    ['backups', 'backup', can('backup.manage'), () => <Backups />, 'bare'],
    ['auditTab', 'history', can('audit.view'), () => <Audit />],
    ['accountTab', 'user', true, () => <Account />, 'bare'],
  ];
  const tabs = all.filter(([, , show]) => show);
  const [chosen, setChosen] = useState<TextKey | null>(start);
  const [key, icon, , render, bare] = tabs.find(([k]) => k === chosen) ?? tabs[0];
  return (
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: phone ? 'minmax(0, 1fr)' : '210px minmax(0, 1fr)', alignItems: 'start' }}>
      <Paper variant="outlined" sx={{ borderRadius: '12px', overflow: 'hidden' }}>
        <Tabs value={key} orientation={phone ? 'horizontal' : 'vertical'} onChange={(_, v: TextKey) => setChosen(v)} variant="scrollable" allowScrollButtonsMobile>
          {tabs.map(([k, name]) => <Tab key={k} value={k} label={t(k)} icon={<Icon name={name} fontSize="small" />} iconPosition="start" sx={{ minHeight: 48, justifyContent: 'flex-start' }} />)}
        </Tabs>
      </Paper>
      {bare ? <Box sx={{ minWidth: 0 }}>{render()}</Box> : <Section title={t(key)} icon={icon}>{render()}</Section>}
    </Box>
  );
}
