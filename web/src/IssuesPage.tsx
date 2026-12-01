import { useEffect, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { Panel } from './components/echo/panel';
import { LifecycleFlow } from './LifecycleFlow';
import { Chip } from './ui';
import type { Issue, Message, Overview } from './types';
import { Field } from './components/echo/field';
import { HardwareButton } from './components/echo/hardware-button';
import { Select } from './components/echo/select';

interface Props {
  overview: Overview;
  onChanged: () => void;
  onError: (err: unknown) => void;
}

interface IssueDetail {
  issue: Issue;
  messages: { items: Message[]; nextCursor: string | null };
}

const ACTIONS = ['accept', 'block', 'unblock', 'submit', 'approve', 'reject', 'cancel'] as const;
type Action = (typeof ACTIONS)[number];
const OWNER_ACTIONS = new Set<Action>(['accept', 'block', 'unblock', 'submit']);

const LEGAL_FROM: Record<Action, readonly string[]> = {
  accept: ['open'],
  block: ['in_progress'],
  unblock: ['blocked'],
  submit: ['in_progress'],
  approve: ['review'],
  reject: ['review'],
  cancel: ['open', 'in_progress', 'blocked', 'review'],
};

/**
 * Explains why an action would be refused, using the same rules as the server. Returns
 * an English message, which the caller translates. This only sets the button state and
 * the tooltip. The server still decides.
 */
export function refusalReason(issue: Issue, actorId: string, action: Action): string | null {
  if (!LEGAL_FROM[action].includes(issue.status)) return 'The issue is {status}.';
  if (OWNER_ACTIONS.has(action)) return actorId === issue.ownerActorId ? null : 'Only the owner can do this.';
  if (action === 'cancel') return actorId === issue.createdByActorId ? null : 'Only the creator can cancel.';
  const approver = issue.reviewerActorId ?? issue.createdByActorId;
  if (actorId !== approver) return 'Only the reviewer, or the creator when no reviewer is set, can do this.';
  if (approver === issue.ownerActorId) return 'The owner cannot review their own issue.';
  return null;
}

/**
 * Lists issues and acts on one of them as a human member. The server decides
 * whether that member may perform the action, so this page never hides a
 * button that the server would accept, and it shows the server's refusal.
 */
export function IssuesPage({ overview, onChanged, onError }: Props) {
  const { t } = useI18n();
  const humans = overview.members.filter((m) => m.kind === 'human');
  const [actorId, setActorId] = useState(humans[0]?.actorId ?? '');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<IssueDetail | null>(null);
  const [assignmentVersion, setAssignmentVersion] = useState(1);
  const memberName = (id: string | null) => overview.members.find((m) => m.actorId === id)?.displayName ?? id ?? '-';

  useEffect(() => {
    if (!selectedId || !actorId) {
      setDetail(null);
      return;
    }
    api<IssueDetail>('GET', `/api/issues/${selectedId}?actorId=${encodeURIComponent(actorId)}`)
      .then((result) => {
        setDetail(result);
        setAssignmentVersion(result.issue.assignmentVersion);
      })
      .catch(onError);
  }, [selectedId, actorId, onError, overview]);

  return (
    <Panel className="split page-card">
      <div>
        <h2>{t('Issues')}</h2>
        {humans.length === 0 && <p className="note">{t('Add a person on the Team page to act on issues.')}</p>}
        <label>
          {t('Acting as')}
          <Select
            aria-label={t('Acting as')}
            value={actorId}
            onValueChange={(value) => setActorId(value)}
            options={humans.map((h) => ({ value: h.actorId, label: h.displayName }))}
          />
        </label>
        <table>
          <thead>
            <tr>
              <th>{t('Title')}</th>
              <th>{t('Status')}</th>
              <th>{t('Owner')}</th>
              <th>{t('Version')}</th>
            </tr>
          </thead>
          <tbody>
            {overview.issues.map((i) => (
              <tr key={i.id} className={i.id === selectedId ? 'selected' : ''}>
                <td>
                  <HardwareButton variant="ghost" size="sm" onClick={() => setSelectedId(i.id)}>
                    {i.title}
                  </HardwareButton>
                </td>
                <td>
                  <Chip value={i.status} />
                </td>
                <td>{memberName(i.ownerActorId)}</td>
                <td>
                  {i.version} / {t('owner')} {i.assignmentVersion}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div>
        {!detail && <p className="note">{t('Select an issue to read it.')}</p>}
        {detail && (
          <article>
            <h2>{detail.issue.title}</h2>
            <p>
              <strong>{t('Goal.')}</strong> {detail.issue.goal}
            </p>
            <p>
              <strong>{t('Acceptance.')}</strong> {detail.issue.acceptance}
            </p>
            <p className="note">
              {t('Status {status}, owner {owner}, reviewer {reviewer}, version {version}, assignment {assignment}.', {
                status: t(detail.issue.status === 'in_progress' ? 'in progress' : detail.issue.status),
                owner: memberName(detail.issue.ownerActorId),
                reviewer: memberName(detail.issue.reviewerActorId ?? detail.issue.createdByActorId),
                version: detail.issue.version,
                assignment: detail.issue.assignmentVersion,
              })}
            </p>
            {detail.issue.unmetBlockers && detail.issue.unmetBlockers.length > 0 && (
              <p className="warn">{t('Blocked by {n} unfinished issue(s).', { n: detail.issue.unmetBlockers.length })}</p>
            )}

            <LifecycleFlow status={detail.issue.status} />

            <div className="actions">
              <label>
                {t('Owner assignment version')}
                <Field
                  type="number"
                  aria-label={t('Owner assignment version')}
                  value={String(assignmentVersion)}
                  onValueChange={(value) => setAssignmentVersion(Math.max(1, Number(value) || 1))}
                />
              </label>
              {ACTIONS.map((action) => {
                const reason = refusalReason(detail.issue, actorId, action);
                return (
                  <HardwareButton
                    key={action}
                    size="sm"
                    variant="neutral"
                    disabled={reason !== null}
                    title={reason === null ? t('Allowed for this member') : t(reason, { status: t(detail.issue.status === 'in_progress' ? 'in progress' : detail.issue.status) })}
                    onClick={async () => {
                      try {
                        const body: Record<string, unknown> = {
                          actorId,
                          action,
                          expectedVersion: detail.issue.version,
                        };
                        if (OWNER_ACTIONS.has(action)) body['expectedAssignmentVersion'] = assignmentVersion;
                        await api('POST', `/api/issues/${detail.issue.id}/transition`, body);
                        onChanged();
                        setSelectedId(detail.issue.id);
                      } catch (err) {
                        onError(err);
                      }
                    }}
                  >
                    {t(action)}
                  </HardwareButton>
                );
              })}
            </div>

            <h3>{t('Thread')}</h3>
            {detail.messages.items.length === 0 && <p className="note">{t('No messages yet.')}</p>}
            <ol className="thread">
              {detail.messages.items.map((m) => (
                <li key={m.id}>
                  <div className="note">
                    {memberName(m.authorActorId)} · {new Date(m.createdAt).toLocaleString()}
                    {m.requiresResponse ? ` · ${t('needs a response')}` : ''}
                  </div>
                  <div>{m.body}</div>
                </li>
              ))}
            </ol>
          </article>
        )}
      </div>
    </Panel>
  );
}
