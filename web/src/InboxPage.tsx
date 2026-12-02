import { useEffect, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { Empty } from './ui';
import { Panel } from './components/echo/panel';
import type { InboxView, Overview } from './types';
import { Select } from './components/echo/select';

interface Props {
  overview: Overview;
  onError: (err: unknown) => void;
}

/**
 * Read-only view of what one Actor has in its inbox. Opening it does not
 * acknowledge anything, and the page offers no ACK button, because acknowledging
 * is the Actor's own action.
 */
export function InboxPage({ overview, onError }: Props) {
  const { t, locale } = useI18n();
  const [actorId, setActorId] = useState(overview.members[0]?.actorId ?? '');
  const [view, setView] = useState<InboxView | null>(null);
  const name = (id: string) => overview.members.find((m) => m.actorId === id)?.displayName ?? id;

  useEffect(() => {
    if (!actorId) return;
    api<InboxView>('GET', `/api/actors/${actorId}/inbox?limit=100`)
      .then(setView)
      .catch(onError);
  }, [actorId, onError, overview]);

  return (
    <Panel className="page-card">
      <h2>{t('Inbox')}</h2>
      <p className="note">
        {t('Read-only. Reading does not acknowledge items. An acknowledgement is the actor\'s own action, and it does not answer a request.')}
      </p>
      <label>
        {t('Member')}
        <Select
          aria-label={t('Member')}
          value={actorId}
          onValueChange={(value) => setActorId(value)}
          options={overview.members.map((m) => ({ value: m.actorId, label: `${m.displayName} (${m.kind})` }))}
        />
      </label>

      {view && (
        <>
          <h3>{t('Active issues')}</h3>
          {view.ownedIssues.length === 0 && <p className="note">{t('None.')}</p>}
          <ul>
            {view.ownedIssues.map((i) => (
              <li key={i.id}>
                {i.title} · {t(i.status === 'in_progress' ? 'in progress' : i.status)} · {t('version')} {i.version}, {t('owner')} {i.assignmentVersion}
              </li>
            ))}
          </ul>

          <h3>{t('Unacknowledged notices')}</h3>
          {view.inbox.items.length === 0 && <Empty title={t('Nothing waiting.')} />}
          <ul>
            {view.inbox.items.map((item) => (
              <li key={item.id}>
                {item.kind} · {new Date(item.createdAt).toLocaleString(locale)}
                {item.issueId ? ` · ${t('issue')} ${item.issueId}` : ''}
              </li>
            ))}
          </ul>

          <h3>{t('Requests waiting for a reply')}</h3>
          {view.pendingResponses.length === 0 && <p className="note">{t('None.')}</p>}
          <ul>
            {view.pendingResponses.map((m) => (
              <li key={m.id}>{t('From {name}: {body}', { name: name(m.authorActorId), body: m.body })}</li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
