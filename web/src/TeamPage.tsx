import { useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { Panel } from './components/echo/panel';
import type { Overview, Permission } from './types';
import { Field } from './components/echo/field';
import { HardwareButton } from './components/echo/hardware-button';
import { Checkbox } from './components/echo/checkbox';
import { Select } from './components/echo/select';
import { Textarea } from './components/echo/textarea';

const PERMISSION_HELP: Record<Permission, string> = {
  propose: 'May file proposals for invitations, takeovers and task dispatch.',
  approve: 'May approve or reject proposals. Cannot decide a proposal they filed.',
};

interface Props {
  overview: Overview;
  onChanged: () => void;
  onError: (err: unknown) => void;
}

export function TeamPage({ overview, onChanged, onError }: Props) {
  const { t, locale } = useI18n();
  const [roleName, setRoleName] = useState('');
  const [roleProfile, setRoleProfile] = useState('');
  const [rolePermissions, setRolePermissions] = useState<Permission[]>([]);
  const [editRoleId, setEditRoleId] = useState(overview.roles[0]?.id ?? '');
  const editingRole = overview.roles.find((r) => r.id === editRoleId);
  const [editPermissions, setEditPermissions] = useState<Permission[]>(editingRole?.permissions ?? []);
  const [humanName, setHumanName] = useState('');
  const [humanRole, setHumanRole] = useState(overview.roles[0]?.id ?? '');

  return (
    <Panel className="page-card">
      <h2>{t('Roles')}</h2>
      <table>
        <thead>
          <tr>
            <th>{t('Role')}</th>
            <th>{t('Profile')}</th>
            <th>{t('Permissions')}</th>
          </tr>
        </thead>
        <tbody>
          {overview.roles.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td>{r.profile}</td>
              <td>{r.permissions.length > 0 ? r.permissions.join(', ') : t('none')}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api('POST', '/api/roles', { projectId: overview.project.id, name: roleName, profile: roleProfile, permissions: rolePermissions });
            setRoleName('');
            setRoleProfile('');
            setRolePermissions([]);
            onChanged();
          } catch (err) {
            onError(err);
          }
        }}
      >
        <h3>{t('New role')}</h3>
        <Field aria-label={t('Role name')} value={roleName} onValueChange={(value) => setRoleName(value)} placeholder={t('Name, e.g. QA')} maxLength={40} required />
        <Textarea aria-label={t('What this role owns')} value={roleProfile} onValueChange={(value) => setRoleProfile(value)} placeholder={t('What this role owns')} maxLength={4000} rows={3} required />
        <fieldset>
          <legend>{t('Permissions')}</legend>
          {(Object.keys(PERMISSION_HELP) as Permission[]).map((p) => (
            <label key={p} className="check" title={t(PERMISSION_HELP[p])}>
              <Checkbox
                aria-label={p}
                checked={rolePermissions.includes(p)}
                onCheckedChange={(checked) => setRolePermissions((cur) => (checked ? [...cur, p] : cur.filter((x) => x !== p)))}
              />
              {p} <span className="note">{t(PERMISSION_HELP[p])}</span>
            </label>
          ))}
        </fieldset>
        <HardwareButton variant="primary" type="submit">{t('Create role')}</HardwareButton>
      </form>

      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!editingRole) return;
          try {
            await api('PATCH', `/api/roles/${editingRole.id}`, { projectId: overview.project.id, permissions: editPermissions });
            onChanged();
          } catch (err) {
            onError(err);
          }
        }}
      >
        <h3>{t('Change permissions')}</h3>
        <p className="note">
          {t('Takes effect immediately for every member of the role. The change is recorded in the event log with its before and after values.')}
        </p>
        <Select
          aria-label={t('Role to change')}
          value={editRoleId}
          onValueChange={(value) => {
            setEditRoleId(value);
            setEditPermissions(overview.roles.find((r) => r.id === value)?.permissions ?? []);
          }}
          options={overview.roles.map((r) => ({ value: r.id, label: r.name }))}
        />
        <fieldset>
          <legend>{t('Permissions')}</legend>
          {(Object.keys(PERMISSION_HELP) as Permission[]).map((p) => (
            <label key={p} className="check" title={t(PERMISSION_HELP[p])}>
              <Checkbox
                aria-label={p}
                checked={editPermissions.includes(p)}
                onCheckedChange={(checked) => setEditPermissions((cur) => (checked ? [...cur, p] : cur.filter((x) => x !== p)))}
              />
              {p} <span className="note">{t(PERMISSION_HELP[p])}</span>
            </label>
          ))}
        </fieldset>
        <HardwareButton variant="primary" type="submit" disabled={!editingRole}>
          {t('Save permissions')}
        </HardwareButton>
      </form>

      <h2>{t('Members')}</h2>
      <p className="note">{t('Last seen is the time of the latest authenticated call. It does not show whether someone is online.')}</p>
      <table>
        <thead>
          <tr>
            <th>{t('Name')}</th>
            <th>{t('Kind')}</th>
            <th>{t('Role')}</th>
            <th>{t('Status')}</th>
            <th>{t('Last seen')}</th>
            <th>{t('Actor id')}</th>
          </tr>
        </thead>
        <tbody>
          {overview.members.map((m) => (
            <tr key={m.actorId}>
              <td>{m.displayName}</td>
              <td>{m.kind}</td>
              <td>{m.role}</td>
              <td>{m.status}</td>
              <td>{m.lastSeenAt ? new Date(m.lastSeenAt).toLocaleString(locale) : t('never')}</td>
              <td className="mono">{m.actorId}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api('POST', '/api/humans', { projectId: overview.project.id, roleId: humanRole, displayName: humanName });
            setHumanName('');
            onChanged();
          } catch (err) {
            onError(err);
          }
        }}
      >
        <h3>{t('Add a person')}</h3>
        <p className="note">
          {t('A person acts in this UI as a human member. Humans cannot own issues, and they hold no agent session.')}
        </p>
        <Field aria-label={t('Display name')} value={humanName} onValueChange={(value) => setHumanName(value)} placeholder={t('Display name')} maxLength={64} required />
        <Select
          aria-label={t('Role for the person')}
          value={humanRole}
          onValueChange={(value) => setHumanRole(value)}
          options={overview.roles.map((r) => ({ value: r.id, label: r.name }))}
        />
        <HardwareButton variant="primary" type="submit" disabled={!humanRole}>
          {t('Add person')}
        </HardwareButton>
      </form>
    </Panel>
  );
}
