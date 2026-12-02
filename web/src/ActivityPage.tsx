import { useEffect, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { Empty } from './ui';
import { Panel } from './components/echo/panel';
import type { EventItem, Handoff } from './types';
import { HardwareButton } from './components/echo/hardware-button';

interface Props {
  projectId: string;
  onError: (err: unknown) => void;
}

/** Append-only event log with cursor paging, and the handoff record of every takeover. */
export function ActivityPage({ projectId, onError }: Props) {
  const { t, locale } = useI18n();
  const [events, setEvents] = useState<EventItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [handoffs, setHandoffs] = useState<Handoff[]>([]);

  useEffect(() => {
    setEvents([]);
    setNextCursor(null);
    api<{ items: EventItem[]; nextCursor: string | null }>('GET', `/api/events?projectId=${projectId}&limit=50`)
      .then((page) => {
        setEvents(page.items);
        setNextCursor(page.nextCursor);
      })
      .catch(onError);
    api<{ handoffs: Handoff[] }>('GET', `/api/handoffs?projectId=${projectId}`)
      .then((result) => setHandoffs(result.handoffs))
      .catch(onError);
  }, [projectId, onError]);

  return (
    <Panel className="page-card">
      <h2>{t('Handoffs')}</h2>
      {handoffs.length === 0 && <Empty title={t('No takeovers yet.')} />}
      <table>
        <thead>
          <tr>
            <th>{t('When')}</th>
            <th>{t('Issues')}</th>
            <th>{t('From')}</th>
            <th>{t('To')}</th>
            <th>{t('Version')}</th>
          </tr>
        </thead>
        <tbody>
          {handoffs.map((h) => (
            <tr key={h.id}>
              <td>{new Date(h.createdAt).toLocaleString(locale)}</td>
              <td className="mono">{h.issueId}</td>
              <td className="mono">{h.fromActorId}</td>
              <td className="mono">{h.toActorId}</td>
              <td>
                {h.oldAssignmentVersion} → {h.newAssignmentVersion}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>{t('Events')}</h2>
      <table>
        <thead>
          <tr>
            <th>{t('When')}</th>
            <th>{t('Type')}</th>
            <th>{t('Actor')}</th>
            <th>{t('Details')}</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id}>
              <td>{new Date(e.createdAt).toLocaleString(locale)}</td>
              <td>{e.type}</td>
              <td className="mono">{e.actorId ?? '-'}</td>
              <td className="mono">{JSON.stringify(e.payload)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {nextCursor && (
        <HardwareButton
          variant="neutral"
          onClick={() =>
            api<{ items: EventItem[]; nextCursor: string | null }>('GET', `/api/events?projectId=${projectId}&limit=50&cursor=${nextCursor}`)
              .then((page) => {
                setEvents((current) => [...current, ...page.items]);
                setNextCursor(page.nextCursor);
              })
              .catch(onError)
          }
        >
          {t('Load more')}
        </HardwareButton>
      )}
    </Panel>
  );
}
