import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { Panel } from './components/echo/panel';
import { Chip } from './ui';
import type { EventItem, Handoff, Overview, Proposal } from './types';
import { HardwareButton } from './components/echo/hardware-button';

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

/**
 * Home page. It reads what the rest of the app shows, in one place: who is on the team,
 * how work is distributed across the lifecycle, what waits for a decision, and what happened lately.
 */
export function DashboardPage({ overview, onNavigate, onError }: Props) {
  const { t, locale } = useI18n();
  const [events, setEvents] = useState<EventItem[]>([]);
  const [handoffs, setHandoffs] = useState<number>(0);
  const [pending, setPending] = useState<Proposal[]>([]);
  const projectId = overview.project.id;

  const approverId = useMemo(() => {
    const approverRoles = new Set(overview.roles.filter((r) => r.permissions.includes('approve')).map((r) => r.name));
    return overview.members.find((m) => m.kind === 'human' && approverRoles.has(m.role))?.actorId ?? null;
  }, [overview]);

  useEffect(() => {
    api<{ items: EventItem[] }>('GET', `/api/events?projectId=${projectId}&latest=8`)
      .then((page) => setEvents(page.items))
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

  const ago = (iso: string): string => {
    const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (seconds < 60) return t('{n}s ago', { n: seconds });
    if (seconds < 3600) return t('{n}m ago', { n: Math.round(seconds / 60) });
    if (seconds < 86400) return t('{n}h ago', { n: Math.round(seconds / 3600) });
    return new Date(iso).toLocaleDateString(locale);
  };

  const total = overview.issues.length;
  const openWork = overview.issues.filter((i) => ACTIVE.has(i.status)).length;
  const agents = overview.members.filter((m) => m.kind === 'agent').length;
  const humans = overview.members.filter((m) => m.kind === 'human').length;
  const doneShare = total === 0 ? 0 : Math.round(((counts['done'] ?? 0) / total) * 100);

  return (
    <Panel className="home page-card">
      <div className="hero">
        <div>
          <p className="eyebrow">{t('Project')}</p>
          <h1>{overview.project.name}</h1>
          <p className="note">
            {t('Agents: {agents} · People: {humans} · Issues: {total}', { agents, humans, total })}
          </p>
        </div>
        <div className="hero-ring" style={{ ['--pct' as string]: `${doneShare}%` }} aria-label={t('{pct}% done', { pct: doneShare })}>
          <span>{doneShare}%</span>
          <small>{t('done')}</small>
        </div>
      </div>

      <div className="stat-grid">
        <button className="stat" onClick={() => onNavigate('team')}>
          <span className="stat-label">{t('Members')}</span>
          <span className="stat-value">{overview.members.length}</span>
          <span className="stat-sub">{t('{agents} agents · {humans} people', { agents, humans })}</span>
        </button>
        <button className="stat" onClick={() => onNavigate('issues')}>
          <span className="stat-label">{t('Open work')}</span>
          <span className="stat-value">{openWork}</span>
          <span className="stat-sub">{t('{n} waiting for review', { n: counts['review'] ?? 0 })}</span>
        </button>
        <button className="stat stat-warm" onClick={() => onNavigate('approvals')}>
          <span className="stat-label">{t('Awaiting approval')}</span>
          <span className="stat-value">{pending.length}</span>
          <span className="stat-sub">{approverId ? t('proposals for you to decide') : t('no approver on the team')}</span>
        </button>
        <button className="stat" onClick={() => onNavigate('activity')}>
          <span className="stat-label">{t('Handoffs')}</span>
          <span className="stat-value">{handoffs}</span>
          <span className="stat-sub">{t('takeovers recorded')}</span>
        </button>
        <button className="stat" onClick={() => onNavigate('topics')}>
          <span className="stat-label">{t('Topics')}</span>
          <span className="stat-value">{overview.topics.length}</span>
          <span className="stat-sub">{t('open discussions')}</span>
        </button>
      </div>

      <h3>{t('Where the work is')}</h3>
      {total === 0 ? (
        <p className="note">{t('No issues yet. Create one through an agent, or on the Issues page once a member exists.')}</p>
      ) : (
        <>
          <div className="pipeline" role="img" aria-label={t('Issues by status')}>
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
          <h3>{t('Recent activity')}</h3>
          {events.length === 0 && <p className="note">{t('Nothing has happened yet.')}</p>}
          <ol className="feed">
            {events.map((e, i) => (
              <li key={e.id} style={{ animationDelay: `${i * 60}ms` }}>
                <span className="dot" />
                <div>
                  <div>
                    <strong>{overview.members.find((m) => m.actorId === e.actorId)?.displayName ?? t('System')}</strong>{' '}
                    {t(EVENT_LABEL[e.type] ?? e.type)}
                  </div>
                  <div className="note">{ago(e.createdAt)}</div>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h3>{t('Quick actions')}</h3>
          <div className="quick">
            <HardwareButton variant="neutral" onClick={() => onNavigate('invite')}>{t('New invitation code')}</HardwareButton>
            <HardwareButton variant="neutral" onClick={() => onNavigate('approvals')}>{t('Review proposals')}</HardwareButton>
            <HardwareButton variant="neutral" onClick={() => onNavigate('issues')}>{t('Open the issue board')}</HardwareButton>
            <HardwareButton variant="neutral" onClick={() => onNavigate('topics')}>{t('Post to a topic')}</HardwareButton>
          </div>
          <p className="note done-share">
            {t('{pct}% of issues are done. Closed work: {done} done, {cancelled} cancelled.', {
              pct: doneShare,
              done: counts['done'] ?? 0,
              cancelled: counts['cancelled'] ?? 0,
            })}
          </p>
        </div>
      </div>
    </Panel>
  );
}
