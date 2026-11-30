import { useEffect, useState } from 'react';
import { api } from './api';
import { Chip } from './ui';
import { LifecycleFlow } from './LifecycleFlow';
import type { Issue, Message, Overview } from './types';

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
const OWNER_ACTIONS = new Set(['accept', 'block', 'unblock', 'submit']);

const LEGAL_FROM: Record<(typeof ACTIONS)[number], readonly string[]> = {
  accept: ['open'],
  block: ['in_progress'],
  unblock: ['blocked'],
  submit: ['in_progress'],
  approve: ['review'],
  reject: ['review'],
  cancel: ['open', 'in_progress', 'blocked', 'review'],
};

/**
 * Explains why an action would be refused, using the same rules as the server.
 * This only sets the button state and the tooltip. The server still decides.
 */
export function refusalReason(issue: Issue, actorId: string, action: (typeof ACTIONS)[number]): string | null {
  if (!LEGAL_FROM[action].includes(issue.status)) return `The issue is ${issue.status}.`;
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
    <section className="split">
      <div>
        <h2>Issues</h2>
        {humans.length === 0 && <p className="note">Add a person on the Team page to act on issues.</p>}
        <label>
          Acting as
          <select value={actorId} onChange={(e) => setActorId(e.target.value)} aria-label="Acting as">
            {humans.map((h) => (
              <option key={h.actorId} value={h.actorId}>
                {h.displayName}
              </option>
            ))}
          </select>
        </label>
        <table>
          <thead>
            <tr>
              <th>Title</th>
              <th>Status</th>
              <th>Owner</th>
              <th>Version</th>
            </tr>
          </thead>
          <tbody>
            {overview.issues.map((i) => (
              <tr key={i.id} className={i.id === selectedId ? 'selected' : ''} onClick={() => setSelectedId(i.id)}>
                <td>{i.title}</td>
                <td><Chip value={i.status} /></td>
                <td>{memberName(i.ownerActorId)}</td>
                <td>
                  {i.version} / owner {i.assignmentVersion}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div>
        {!detail && <p className="note">Select an issue to read it.</p>}
        {detail && (
          <article>
            <h2>{detail.issue.title}</h2>
            <p>
              <strong>Goal.</strong> {detail.issue.goal}
            </p>
            <p>
              <strong>Acceptance.</strong> {detail.issue.acceptance}
            </p>
            <p className="note">
              Status {detail.issue.status}, owner {memberName(detail.issue.ownerActorId)}, reviewer{' '}
              {memberName(detail.issue.reviewerActorId ?? detail.issue.createdByActorId)}, version {detail.issue.version}, assignment{' '}
              {detail.issue.assignmentVersion}.
            </p>
            {detail.issue.unmetBlockers && detail.issue.unmetBlockers.length > 0 && (
              <p className="warn">Blocked by {detail.issue.unmetBlockers.length} unfinished issue(s).</p>
            )}

            <LifecycleFlow status={detail.issue.status} />

            <div className="actions">
              <label>
                Owner assignment version
                <input type="number" min={1} value={assignmentVersion} onChange={(e) => setAssignmentVersion(Number(e.target.value))} />
              </label>
              {ACTIONS.map((action) => (
                <button
                  key={action}
                  disabled={refusalReason(detail.issue, actorId, action) !== null}
                  title={refusalReason(detail.issue, actorId, action) ?? 'Allowed for this member'}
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
                  {action}
                </button>
              ))}
            </div>

            <h3>Thread</h3>
            {detail.messages.items.length === 0 && <p className="note">No messages yet.</p>}
            <ol className="thread">
              {detail.messages.items.map((m) => (
                <li key={m.id}>
                  <div className="note">
                    {memberName(m.authorActorId)} · {new Date(m.createdAt).toLocaleString()}
                    {m.requiresResponse ? ' · needs a response' : ''}
                  </div>
                  <div>{m.body}</div>
                </li>
              ))}
            </ol>
          </article>
        )}
      </div>
    </section>
  );
}
