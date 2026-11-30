import { useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import type { Overview, Permission } from './types';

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
    <section>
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
        <input value={roleName} onChange={(e) => setRoleName(e.target.value)} placeholder={t('Name, e.g. QA')} maxLength={40} required />
        <textarea value={roleProfile} onChange={(e) => setRoleProfile(e.target.value)} placeholder={t('What this role owns')} maxLength={4000} rows={3} required />
        <fieldset>
          <legend>{t('Permissions')}</legend>
          {(Object.keys(PERMISSION_HELP) as Permission[]).map((p) => (
            <label key={p} className="check" title={t(PERMISSION_HELP[p])}>
              <input
                type="checkbox"
                checked={rolePermissions.includes(p)}
                onChange={(e) => setRolePermissions((cur) => (e.target.checked ? [...cur, p] : cur.filter((x) => x !== p)))}
              />
              {p} <span className="note">{t(PERMISSION_HELP[p])}</span>
            </label>
          ))}
        </fieldset>
        <button type="submit">{t('Create role')}</button>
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
        <select
          value={editRoleId}
          onChange={(e) => {
            setEditRoleId(e.target.value);
            setEditPermissions(overview.roles.find((r) => r.id === e.target.value)?.permissions ?? []);
          }}
          aria-label={t('Role to change')}
        >
          {overview.roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <fieldset>
          <legend>{t('Permissions')}</legend>
          {(Object.keys(PERMISSION_HELP) as Permission[]).map((p) => (
            <label key={p} className="check" title={t(PERMISSION_HELP[p])}>
              <input
                type="checkbox"
                checked={editPermissions.includes(p)}
                onChange={(e) => setEditPermissions((cur) => (e.target.checked ? [...cur, p] : cur.filter((x) => x !== p)))}
              />
              {p} <span className="note">{t(PERMISSION_HELP[p])}</span>
            </label>
          ))}
        </fieldset>
        <button type="submit" disabled={!editingRole}>
          {t('Save permissions')}
        </button>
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
        <input value={humanName} onChange={(e) => setHumanName(e.target.value)} placeholder={t('Display name')} maxLength={64} required />
        <select value={humanRole} onChange={(e) => setHumanRole(e.target.value)} aria-label={t('Role for the person')}>
          {overview.roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <button type="submit" disabled={!humanRole}>
          {t('Add person')}
        </button>
      </form>
    </section>
  );
}
