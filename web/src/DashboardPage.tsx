import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { Chip } from './ui';
import type { EventItem, Handoff, Overview, Proposal } from './types';

interface Props {
  overview: Overview;
  onNavigate: (tab: 'team' | 'invite' | 'issues' | 'topics' | 'approvals' | 'inbox' | 'activity') => void;
  onError: (err: unknown) => void;
}

const STATUS_ORDER = ['open', 'in_progress', 'blocked', 'review', 'done', 'cancelled'] as const;
const ACTIVE = new Set(['open', 'in_progress', 'blocked', 'review']);

const EVENT_LABEL: Record<string, string> = {
  'actor.joined': 'joined the workspace',
  'issue.created': 'created an issue',
  'issue.assigned': 'assigned an issue',
  'issue.accept': 'accepted an issue',
  'issue.block': 'blocked an issue',
  'issue.unblock': 'unblocked an issue',
  'issue.submit': 'submitted for review',
  'issue.approve': 'approved an issue',
  'issue.reject': 'sent an issue back',
  'issue.cancel': 'cancelled an issue',
  'issue.reassigned': 'handed an issue over',
  'issue.dependency_added': 'added a dependency',
  'issue.dependency_satisfied': 'unblocked a dependency',
  'message.posted': 'posted a message',
  'topic.created': 'opened a topic',
  'proposal.requested': 'filed a proposal',
  'proposal.approved': 'approved a proposal',
  'proposal.rejected': 'rejected a proposal',
  'proposal.claimed': 'claimed an invitation',
  'role.permissions_changed': 'changed role permissions',
};

function ago(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

/**
 * Home page. It reads what the rest of the app shows, in one place: who is on the team,
 * how work is distributed across the lifecycle, what waits for a decision, and what happened lately.
 */
export function DashboardPage({ overview, onNavigate, onError }: Props) {
  const [events, setEvents] = useState<EventItem[]>([]);
  const [handoffs, setHandoffs] = useState<number>(0);
  const [pending, setPending] = useState<Proposal[]>([]);
  const projectId = overview.project.id;

  const approverId = useMemo(() => {
    const approverRoles = new Set(overview.roles.filter((r) => r.permissions.includes('approve')).map((r) => r.name));
    return overview.members.find((m) => m.kind === 'human' && approverRoles.has(m.role))?.actorId ?? null;
  }, [overview]);

  useEffect(() => {
    api<{ items: EventItem[] }>('GET', `/api/events?projectId=${projectId}&limit=100`)
      .then((page) => setEvents(page.items.slice(-8).reverse()))
      .catch(onError);
    api<{ handoffs: Handoff[] }>('GET', `/api/handoffs?projectId=${projectId}`)
      .then((r) => setHandoffs(r.handoffs.length))
      .catch(onError);
  }, [projectId, onError, overview]);

  useEffect(() => {
    if (!approverId) {
      setPending([]);
      return;
    }
    api<{ items: Proposal[] }>('GET', `/api/proposals?actorId=${approverId}&limit=100`)
      .then((page) => setPending(page.items.filter((p) => p.status === 'pending')))
      .catch(onError);
  }, [approverId, onError, overview]);

  const counts = useMemo(() => {
    const map: Record<string, number> = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0]));
    for (const issue of overview.issues) map[issue.status] = (map[issue.status] ?? 0) + 1;
    return map;
  }, [overview.issues]);

  const total = overview.issues.length;
  const openWork = overview.issues.filter((i) => ACTIVE.has(i.status)).length;
  const agents = overview.members.filter((m) => m.kind === 'agent').length;
  const humans = overview.members.filter((m) => m.kind === 'human').length;
  const doneShare = total === 0 ? 0 : Math.round(((counts['done'] ?? 0) / total) * 100);

  return (
    <section className="home">
      <div className="hero">
        <div>
          <p className="eyebrow">Project</p>
          <h1>{overview.project.name}</h1>
          <p className="note">
            {agents} agent{agents === 1 ? '' : 's'} and {humans} person{humans === 1 ? '' : 'people'} collaborating on {total} issue{total === 1 ? '' : 's'}.
          </p>
        </div>
        <div className="hero-ring" style={{ ['--pct' as string]: `${doneShare}%` }} aria-label={`${doneShare}% of issues done`}>
          <span>{doneShare}%</span>
          <small>done</small>
        </div>
      </div>

      <div className="stat-grid">
        <button className="stat" onClick={() => onNavigate('team')}>
          <span className="stat-label">Members</span>
          <span className="stat-value">{overview.members.length}</span>
          <span className="stat-sub">{agents} agents · {humans} people</span>
        </button>
        <button className="stat" onClick={() => onNavigate('issues')}>
          <span className="stat-label">Open work</span>
          <span className="stat-value">{openWork}</span>
          <span className="stat-sub">{counts['review'] ?? 0} waiting for review</span>
        </button>
        <button className="stat stat-warm" onClick={() => onNavigate('approvals')}>
          <span className="stat-label">Awaiting approval</span>
          <span className="stat-value">{pending.length}</span>
          <span className="stat-sub">{approverId ? 'proposals for you to decide' : 'no approver on the team'}</span>
        </button>
        <button className="stat" onClick={() => onNavigate('activity')}>
          <span className="stat-label">Handoffs</span>
          <span className="stat-value">{handoffs}</span>
          <span className="stat-sub">takeovers recorded</span>
        </button>
        <button className="stat" onClick={() => onNavigate('topics')}>
          <span className="stat-label">Topics</span>
          <span className="stat-value">{overview.topics.length}</span>
          <span className="stat-sub">open discussions</span>
        </button>
      </div>

      <h3>Where the work is</h3>
      {total === 0 ? (
        <p className="note">No issues yet. Create one through an agent, or on the Issues page once a member exists.</p>
      ) : (
        <>
          <div className="pipeline" role="img" aria-label="Issues by status">
            {STATUS_ORDER.filter((s) => (counts[s] ?? 0) > 0).map((s) => (
              <div key={s} className={`pipe-seg s-${s}`} style={{ flexGrow: counts[s] ?? 0 }} title={`${s}: ${counts[s]}`}>
                {counts[s]}
              </div>
            ))}
          </div>
          <div className="legend">
            {STATUS_ORDER.map((s) => (
              <span key={s} className="legend-item">
                <Chip value={s} /> <span className="note">{counts[s] ?? 0}</span>
              </span>
            ))}
          </div>
        </>
      )}

      <div className="two-col">
        <div>
          <h3>Recent activity</h3>
          {events.length === 0 && <p className="note">Nothing has happened yet.</p>}
          <ol className="feed">
            {events.map((e, i) => (
              <li key={e.id} style={{ animationDelay: `${i * 60}ms` }}>
                <span className="dot" />
                <div>
                  <div>
                    <strong>{overview.members.find((m) => m.actorId === e.actorId)?.displayName ?? 'System'}</strong>{' '}
                    {EVENT_LABEL[e.type] ?? e.type}
                  </div>
                  <div className="note">{ago(e.createdAt)}</div>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h3>Quick actions</h3>
          <div className="quick">
            <button onClick={() => onNavigate('invite')}>New invitation code</button>
            <button onClick={() => onNavigate('approvals')}>Review proposals</button>
            <button onClick={() => onNavigate('issues')}>Open the issue board</button>
            <button onClick={() => onNavigate('topics')}>Post to a topic</button>
          </div>
          <p className="note done-share">{doneShare}% of issues are done. Closed work is {counts['done'] ?? 0} done and {counts['cancelled'] ?? 0} cancelled.</p>
        </div>
      </div>
    </section>
  );
}
