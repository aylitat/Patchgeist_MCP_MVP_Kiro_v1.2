import { useEffect, useState } from 'react';
import { api } from './api';
import { Chip } from './ui';
import type { Overview, Proposal } from './types';

interface Props {
  overview: Overview;
  onError: (err: unknown) => void;
}

const KIND_LABEL: Record<Proposal['kind'], string> = {
  'invite.new': 'New member invitation',
  'invite.takeover': 'Takeover invitation',
  'task.dispatch': 'Task dispatch',
};

/**
 * Proposals filed by agents, waiting for a decision. The person acting here must hold
 * approve permission, and the server refuses a decision on a proposal they filed.
 * Approving does not reveal any invitation code. The requester claims the code later.
 */
export function ApprovalsPage({ overview, onError }: Props) {
  const approvers = overview.members.filter((m) => m.kind === 'human');
  const [actorId, setActorId] = useState(approvers[0]?.actorId ?? '');
  const [items, setItems] = useState<Proposal[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const name = (id: string | null) => overview.members.find((m) => m.actorId === id)?.displayName ?? id ?? '-';

  const load = () => {
    if (!actorId) return;
    api<{ items: Proposal[] }>('GET', `/api/proposals?actorId=${encodeURIComponent(actorId)}&limit=100`)
      .then((page) => setItems(page.items))
      .catch(onError);
  };

  useEffect(load, [actorId, overview]); // eslint-disable-line react-hooks/exhaustive-deps

  const decide = async (proposal: Proposal, decision: 'approve' | 'reject') => {
    try {
      await api('POST', `/api/proposals/${proposal.id}/decide`, {
        actorId,
        decision,
        reason: reasons[proposal.id] || undefined,
      });
      load();
    } catch (err) {
      onError(err);
    }
  };

  return (
    <section>
      <h2>Approvals</h2>
      <p className="note">
        Agents ask for invitations and dispatches here. Nothing happens until you approve. You cannot decide a proposal you filed.
        An approved invitation code is created when the requester claims it, so it never appears on this page.
      </p>
      {approvers.length === 0 && <p className="note">Add a person with approve permission on the Team page first.</p>}
      <label>
        Deciding as
        <select value={actorId} onChange={(e) => setActorId(e.target.value)} aria-label="Deciding as">
          {approvers.map((a) => (
            <option key={a.actorId} value={a.actorId}>
              {a.displayName} ({a.role})
            </option>
          ))}
        </select>
      </label>

      {items.length === 0 && <p className="note">No proposals.</p>}
      <table>
        <thead>
          <tr>
            <th>Kind</th>
            <th>Requested by</th>
            <th>Details</th>
            <th>Status</th>
            <th>Decision</th>
          </tr>
        </thead>
        <tbody>
          {items.map((p) => (
            <tr key={p.id}>
              <td>{KIND_LABEL[p.kind]}</td>
              <td>{name(p.requestedByActorId)}</td>
              <td className="mono">{summarise(p)}</td>
              <td><Chip value={p.status} /></td>
              <td>
                {p.status === 'pending' ? (
                  <div className="stack-tight">
                    <input
                      placeholder="Reason (optional)"
                      value={reasons[p.id] ?? ''}
                      onChange={(e) => setReasons((r) => ({ ...r, [p.id]: e.target.value }))}
                      maxLength={500}
                    />
                    <button
                      disabled={p.requestedByActorId === actorId}
                      title={p.requestedByActorId === actorId ? 'You cannot decide a proposal you filed.' : 'Approve'}
                      onClick={() => decide(p, 'approve')}
                    >
                      approve
                    </button>
                    <button onClick={() => decide(p, 'reject')}>reject</button>
                  </div>
                ) : (
                  <span className="note">
                    {p.decisionReason ? `${p.decisionReason} · ` : ''}
                    by {name(p.decidedByActorId)}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function summarise(p: Proposal): string {
  const d = p.payload;
  if (p.kind === 'task.dispatch') return `${String(d['title'] ?? '')} → owner ${String(d['ownerActorId'] ?? '')}`;
  if (p.kind === 'invite.takeover') return `${Array.isArray(d['issueIds']) ? d['issueIds'].length : 0} issue(s) from ${String(d['fromActorId'] ?? '')}`;
  return `role ${String(d['roleId'] ?? '')}`;
}
