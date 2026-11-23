import { useEffect, useState } from 'react';
import { api } from './api';
import type { InboxView, Overview } from './types';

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
    <section>
      <h2>Inbox</h2>
      <p className="note">Read-only. Reading does not acknowledge items. An acknowledgement is the actor's own action, and it does not answer a request.</p>
      <label>
        Member
        <select value={actorId} onChange={(e) => setActorId(e.target.value)} aria-label="Member">
          {overview.members.map((m) => (
            <option key={m.actorId} value={m.actorId}>
              {m.displayName} ({m.kind})
            </option>
          ))}
        </select>
      </label>

      {view && (
        <>
          <h3>Active issues</h3>
          {view.ownedIssues.length === 0 && <p className="note">None.</p>}
          <ul>
            {view.ownedIssues.map((i) => (
              <li key={i.id}>
                {i.title} · {i.status} · version {i.version}, owner {i.assignmentVersion}
              </li>
            ))}
          </ul>

          <h3>Unacknowledged notices</h3>
          {view.inbox.items.length === 0 && <p className="note">Nothing waiting.</p>}
          <ul>
            {view.inbox.items.map((item) => (
              <li key={item.id}>
                {item.kind} · {new Date(item.createdAt).toLocaleString()}
                {item.issueId ? ` · issue ${item.issueId}` : ''}
              </li>
            ))}
          </ul>

          <h3>Requests waiting for a reply</h3>
          {view.pendingResponses.length === 0 && <p className="note">None.</p>}
          <ul>
            {view.pendingResponses.map((m) => (
              <li key={m.id}>
                From {name(m.authorActorId)}: {m.body}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
