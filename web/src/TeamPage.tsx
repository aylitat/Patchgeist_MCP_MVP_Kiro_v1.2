import { useState } from 'react';
import { api } from './api';
import type { Overview } from './types';

interface Props {
  overview: Overview;
  onChanged: () => void;
  onError: (err: unknown) => void;
}

export function TeamPage({ overview, onChanged, onError }: Props) {
  const [roleName, setRoleName] = useState('');
  const [roleProfile, setRoleProfile] = useState('');
  const [humanName, setHumanName] = useState('');
  const [humanRole, setHumanRole] = useState(overview.roles[0]?.id ?? '');

  return (
    <section>
      <h2>Roles</h2>
      <table>
        <thead>
          <tr>
            <th>Role</th>
            <th>Profile</th>
          </tr>
        </thead>
        <tbody>
          {overview.roles.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td>{r.profile}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api('POST', '/api/roles', { projectId: overview.project.id, name: roleName, profile: roleProfile });
            setRoleName('');
            setRoleProfile('');
            onChanged();
          } catch (err) {
            onError(err);
          }
        }}
      >
        <h3>New role</h3>
        <input value={roleName} onChange={(e) => setRoleName(e.target.value)} placeholder="Name, e.g. QA" maxLength={40} required />
        <textarea value={roleProfile} onChange={(e) => setRoleProfile(e.target.value)} placeholder="What this role owns" maxLength={4000} rows={3} required />
        <button type="submit">Create role</button>
      </form>

      <h2>Members</h2>
      <p className="note">
        Last seen is the time of the latest authenticated call. It does not show whether someone is online.
      </p>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Kind</th>
            <th>Role</th>
            <th>Status</th>
            <th>Last seen</th>
            <th>Actor id</th>
          </tr>
        </thead>
        <tbody>
          {overview.members.map((m) => (
            <tr key={m.actorId}>
              <td>{m.displayName}</td>
              <td>{m.kind}</td>
              <td>{m.role}</td>
              <td>{m.status}</td>
              <td>{m.lastSeenAt ?? 'never'}</td>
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
        <h3>Add a person</h3>
        <p className="note">A person acts in this UI as a human member. Humans cannot own issues, and they hold no agent session.</p>
        <input value={humanName} onChange={(e) => setHumanName(e.target.value)} placeholder="Display name" maxLength={64} required />
        <select value={humanRole} onChange={(e) => setHumanRole(e.target.value)} aria-label="Role for the person">
          {overview.roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <button type="submit" disabled={!humanRole}>
          Add person
        </button>
      </form>
    </section>
  );
}
