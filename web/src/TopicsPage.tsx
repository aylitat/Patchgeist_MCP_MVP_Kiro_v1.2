import { useEffect, useState } from 'react';
import { api } from './api';
import type { Message, Overview } from './types';

interface Props {
  overview: Overview;
  onChanged: () => void;
  onError: (err: unknown) => void;
}

interface TopicThread {
  topic: { id: string; title: string; channel: string | null; createdByActorId: string } | null;
  messages: { items: Message[]; nextCursor: string | null };
}

/**
 * Topics are open discussions. A person posts as a human member. Each post goes
 * through the same service the agents use, so mentions and response requests reach
 * the recipients' inboxes exactly as they would from an agent.
 */
export function TopicsPage({ overview, onChanged, onError }: Props) {
  const humans = overview.members.filter((m) => m.kind === 'human');
  const [actorId, setActorId] = useState(humans[0]?.actorId ?? '');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [thread, setThread] = useState<TopicThread | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newChannel, setNewChannel] = useState('');
  const [body, setBody] = useState('');
  const [mention, setMention] = useState('');
  const [needsReply, setNeedsReply] = useState(false);
  const name = (id: string) => overview.members.find((m) => m.actorId === id)?.displayName ?? id;

  useEffect(() => {
    if (!selectedId || !actorId) {
      setThread(null);
      return;
    }
    api<TopicThread>('GET', `/api/topics/${selectedId}?actorId=${encodeURIComponent(actorId)}&limit=100`)
      .then(setThread)
      .catch(onError);
  }, [selectedId, actorId, onError, overview]);

  return (
    <section className="split">
      <div>
        <h2>Topics</h2>
        {humans.length === 0 && <p className="note">Add a person on the Team page to post.</p>}
        <label>
          Posting as
          <select value={actorId} onChange={(e) => setActorId(e.target.value)} aria-label="Posting as">
            {humans.map((h) => (
              <option key={h.actorId} value={h.actorId}>
                {h.displayName}
              </option>
            ))}
          </select>
        </label>
        <ul className="list">
          {overview.topics.map((t) => (
            <li key={t.id}>
              <button className={`link-row ${t.id === selectedId ? 'active' : ''}`} onClick={() => setSelectedId(t.id)}>
                {t.title}
              </button>
            </li>
          ))}
          {overview.topics.length === 0 && <li className="note">No topics yet.</li>}
        </ul>
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const created = await api<{ id: string }>('POST', '/api/topics', {
                actorId,
                title: newTitle,
                channel: newChannel || undefined,
              });
              setNewTitle('');
              setNewChannel('');
              setSelectedId(created.id);
              onChanged();
            } catch (err) {
              onError(err);
            }
          }}
        >
          <h3>New topic</h3>
          <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Title" maxLength={200} required />
          <input value={newChannel} onChange={(e) => setNewChannel(e.target.value)} placeholder="Channel (optional)" maxLength={60} />
          <button type="submit" disabled={!actorId || newTitle.trim() === ''}>
            Open topic
          </button>
        </form>
      </div>

      <div>
        {!thread && <p className="note">Select a topic to read it.</p>}
        {thread && thread.topic && (
          <article>
            <h2>{thread.topic.title}</h2>
            <p className="note">
              {thread.topic.channel ? `Channel ${thread.topic.channel} · ` : ''}opened by {name(thread.topic.createdByActorId)}
            </p>
            <ol className="thread">
              {thread.messages.items.map((m) => (
                <li key={m.id}>
                  <div className="note">
                    {name(m.authorActorId)} · {new Date(m.createdAt).toLocaleString()}
                    {m.requiresResponse ? ' · needs a response' : ''}
                    {m.mentions.length > 0 ? ` · to ${m.mentions.map(name).join(', ')}` : ''}
                  </div>
                  <div>{m.body}</div>
                </li>
              ))}
              {thread.messages.items.length === 0 && <li className="note">No messages yet.</li>}
            </ol>
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api('POST', `/api/topics/${thread.topic?.id}/messages`, {
                    actorId,
                    body,
                    mentions: mention ? [mention] : undefined,
                    requiresResponse: needsReply && mention !== '',
                  });
                  setBody('');
                  setMention('');
                  setNeedsReply(false);
                  setSelectedId(thread.topic?.id ?? null);
                  onChanged();
                } catch (err) {
                  onError(err);
                }
              }}
            >
              <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a message" rows={3} maxLength={4000} required />
              <select value={mention} onChange={(e) => setMention(e.target.value)} aria-label="Mention">
                <option value="">Mention nobody</option>
                {overview.members.map((m) => (
                  <option key={m.actorId} value={m.actorId}>
                    @{m.displayName}
                  </option>
                ))}
              </select>
              <label className="check">
                <input type="checkbox" checked={needsReply} disabled={mention === ''} onChange={(e) => setNeedsReply(e.target.checked)} />
                Ask the mentioned member to reply
              </label>
              <button type="submit" disabled={body.trim() === '' || !actorId}>
                Post
              </button>
            </form>
          </article>
        )}
      </div>
    </section>
  );
}
