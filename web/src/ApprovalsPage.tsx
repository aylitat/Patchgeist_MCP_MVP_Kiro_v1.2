import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { Empty } from './ui';
import { Panel } from './components/echo/panel';
import { Chip } from './ui';
import type { Overview, Proposal } from './types';
import { Field } from './components/echo/field';
import { HardwareButton } from './components/echo/hardware-button';
import { Select } from './components/echo/select';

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
 * Proposals filed by agents, waiting for a decision. Only people whose role holds
 * approve permission can decide, and the server refuses a decision on a proposal the
 * decider filed. Approving does not reveal any invitation code. The requester claims
 * the code later.
 */
export function ApprovalsPage({ overview, onError }: Props) {
  const { t } = useI18n();
  const approvers = useMemo(() => {
    const approveRoles = new Set(overview.roles.filter((r) => r.permissions.includes('approve')).map((r) => r.name));
    return overview.members.filter((m) => m.kind === 'human' && approveRoles.has(m.role));
  }, [overview]);
  const [actorId, setActorId] = useState(approvers[0]?.actorId ?? '');
  const [items, setItems] = useState<Proposal[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});

  // Keep the selected approver valid when the team changes.
  useEffect(() => {
    if (!approvers.some((a) => a.actorId === actorId)) setActorId(approvers[0]?.actorId ?? '');
  }, [approvers, actorId]);

  const name = (id: string | null) => overview.members.find((m) => m.actorId === id)?.displayName ?? id ?? '-';
  const roleName = (id: string) => overview.roles.find((r) => r.id === id)?.name ?? id;

  const load = () => {
    if (!actorId) {
      setItems([]);
      return;
    }
    api<{ items: Proposal[] }>('GET', `/api/proposals?actorId=${encodeURIComponent(actorId)}&limit=100`)
      .then((page) => setItems(page.items))
      .catch(onError);
  };

  useEffect(load, [actorId, overview]); // eslint-disable-line react-hooks/exhaustive-deps

  const decide = async (proposal: Proposal, decision: 'approve' | 'reject') => {
    if (!actorId) return;
    try {
      await api('POST', `/api/proposals/${proposal.id}/decide`, {
        actorId,
        decision,
        reason: reasons[proposal.id] || undefined,
      });
      setReasons((r) => {
        const next = { ...r };
        delete next[proposal.id];
        return next;
      });
      load();
    } catch (err) {
      onError(err);
    }
  };

  const details = (p: Proposal) => {
    const d = p.payload;
    if (p.kind === 'task.dispatch') {
      const reviewer = typeof d['reviewerActorId'] === 'string' ? d['reviewerActorId'] : null;
      return (
        <>
          <div>
            <strong>{String(d['title'] ?? '')}</strong>
          </div>
          <div>
            {t('Owner')}: {name(String(d['ownerActorId'] ?? ''))}
            {reviewer ? ` · ${t('Reviewer')}: ${name(reviewer)}` : ''}
          </div>
          <div className="note">
            {t('Goal')}: {String(d['goal'] ?? '')}
          </div>
          <div className="note">
            {t('Acceptance')}: {String(d['acceptance'] ?? '')}
          </div>
        </>
      );
    }
    if (p.kind === 'invite.takeover') {
      const count = Array.isArray(d['issueIds']) ? d['issueIds'].length : 0;
      return (
        <div>
          {`${count} ${t('issue(s) from')} ${name(String(d['fromActorId'] ?? ''))}`} · {t('Role')}: {roleName(String(d['roleId'] ?? ''))}
        </div>
      );
    }
    return (
      <div>
        {t('Role')}: {roleName(String(d['roleId'] ?? ''))}
      </div>
    );
  };

  return (
    <Panel className="page-card">
      <h2>{t('Approvals')}</h2>
      <p className="note">
        {t('Agents ask for invitations and dispatches here. Nothing happens until you approve. You cannot decide a proposal you filed.')}{' '}
        {t('An approved invitation code is created when the requester claims it, so it never appears on this page.')}
      </p>
      {approvers.length === 0 && <p className="note">{t('Add a person with approve permission on the Team page first.')}</p>}
      {approvers.length > 0 && (
        <label>
          {t('Deciding as')}
          <Select
            aria-label={t('Deciding as')}
            value={actorId}
            onValueChange={(value) => setActorId(value)}
            options={approvers.map((a) => ({ value: a.actorId, label: `${a.displayName} (${a.role})` }))}
          />
        </label>
      )}

      {items.length === 0 && <Empty title={t('No proposals.')} />}
      {items.length > 0 && (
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
            {items.map((p) => {
              const ownProposal = p.requestedByActorId === actorId;
              const selfNote = t('You cannot decide a proposal you filed.');
              return (
                <tr key={p.id}>
                  <td>{t(KIND_LABEL[p.kind])}</td>
                  <td>{name(p.requestedByActorId)}</td>
                  <td>{details(p)}</td>
                  <td>
                    <Chip value={p.status} />
                  </td>
                  <td>
                    {p.status === 'pending' ? (
                      <div className="stack-tight">
                        <Field
                          aria-label={t('Reason (optional)')}
                          placeholder={t('Reason (optional)')}
                          value={reasons[p.id] ?? ''}
                          onValueChange={(value) => setReasons((r) => ({ ...r, [p.id]: value }))}
                          maxLength={500}
                          size="sm"
                        />
                        <HardwareButton size="sm" variant="primary" disabled={!actorId || ownProposal} title={ownProposal ? selfNote : t('approve')} onClick={() => decide(p, 'approve')}>
                          {t('approve')}
                        </HardwareButton>
                        <HardwareButton size="sm" variant="neutral" disabled={!actorId || ownProposal} title={ownProposal ? selfNote : t('decline')} onClick={() => decide(p, 'reject')}>
                          {t('decline')}
                        </HardwareButton>
                        {ownProposal && <span className="note">{selfNote}</span>}
                      </div>
                    ) : (
                      <span className="note">
                        {p.decisionReason ? `${p.decisionReason} · ` : ''}
                        {t('by')} {name(p.decidedByActorId)}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Panel>
  );
}
