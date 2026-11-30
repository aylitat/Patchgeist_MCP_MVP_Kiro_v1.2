import { useEffect, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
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
  const { t } = useI18n();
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

  const summarise = (p: Proposal): string => {
    const d = p.payload;
    if (p.kind === 'task.dispatch') return `${String(d['title'] ?? '')} → ${t('owner')} ${String(d['ownerActorId'] ?? '')}`;
    if (p.kind === 'invite.takeover') {
      const count = Array.isArray(d['issueIds']) ? d['issueIds'].length : 0;
      return `${count} ${t('issue(s) from')} ${String(d['fromActorId'] ?? '')}`;
    }
    return `${t('role')} ${String(d['roleId'] ?? '')}`;
  };

  return (
    <section>
      <h2>{t('Approvals')}</h2>
      <p className="note">
        {t('Agents ask for invitations and dispatches here. Nothing happens until you approve. You cannot decide a proposal you filed.')}{' '}
        {t('An approved invitation code is created when the requester claims it, so it never appears on this page.')}
      </p>
      {approvers.length === 0 && <p className="note">{t('Add a person with approve permission on the Team page first.')}</p>}
      <label>
        {t('Deciding as')}
        <select value={actorId} onChange={(e) => setActorId(e.target.value)} aria-label={t('Deciding as')}>
          {approvers.map((a) => (
            <option key={a.actorId} value={a.actorId}>
              {a.displayName} ({a.role})
            </option>
          ))}
        </select>
      </label>

      {items.length === 0 && <p className="note">{t('No proposals.')}</p>}
      <table>
        <thead>
          <tr>
            <th>{t('Kind')}</th>
            <th>{t('Requested by')}</th>
            <th>{t('Details')}</th>
            <th>{t('Status')}</th>
            <th>{t('Decision')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((p) => (
            <tr key={p.id}>
              <td>{t(KIND_LABEL[p.kind])}</td>
              <td>{name(p.requestedByActorId)}</td>
              <td className="mono">{summarise(p)}</td>
              <td>
                <Chip value={p.status} />
              </td>
              <td>
                {p.status === 'pending' ? (
                  <div className="stack-tight">
                    <input
                      placeholder={t('Reason (optional)')}
                      value={reasons[p.id] ?? ''}
                      onChange={(e) => setReasons((r) => ({ ...r, [p.id]: e.target.value }))}
                      maxLength={500}
                    />
                    <button
                      disabled={p.requestedByActorId === actorId}
                      title={p.requestedByActorId === actorId ? t('You cannot decide a proposal you filed.') : t('approve')}
                      onClick={() => decide(p, 'approve')}
                    >
                      {t('approve')}
                    </button>
                    <button onClick={() => decide(p, 'reject')}>{t('reject')}</button>
                  </div>
                ) : (
                  <span className="note">
                    {p.decisionReason ? `${p.decisionReason} · ` : ''}
                    {t('by')} {name(p.decidedByActorId)}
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
