import { useEffect, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { Empty } from './ui';
import { Panel } from './components/echo/panel';
import type { Message, Overview } from './types';
import { Field } from './components/echo/field';
import { HardwareButton } from './components/echo/hardware-button';
import { Checkbox } from './components/echo/checkbox';
import { Item } from './components/echo/item';
import { Select } from './components/echo/select';
import { Textarea } from './components/echo/textarea';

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
  const { t, locale } = useI18n();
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
    <Panel className="split page-card">
      <div>
        <h2>{t('Topics')}</h2>
        {humans.length === 0 && <p className="note">{t('Add a person on the Team page to post.')}</p>}
        <label>
          {t('Posting as')}
          <Select
            aria-label={t('Posting as')}
            value={actorId}
            onValueChange={(value) => setActorId(value)}
            options={humans.map((h) => ({ value: h.actorId, label: h.displayName }))}
          />
        </label>
        <ul className="list">
          {overview.topics.map((item) => (
            <li key={item.id} className={item.id === selectedId ? 'is-selected' : undefined}>
              <Item title={item.title} onClick={() => setSelectedId(item.id)} />
            </li>
          ))}
          {overview.topics.length === 0 && <li><Empty title={t('No topics yet.')} /></li>}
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
          <h3>{t('New topic')}</h3>
          <Field aria-label={t('Title')} value={newTitle} onValueChange={(value) => setNewTitle(value)} placeholder={t('Title')} maxLength={200} required />
          <Field aria-label={t('Channel (optional)')} value={newChannel} onValueChange={(value) => setNewChannel(value)} placeholder={t('Channel (optional)')} maxLength={60} />
          <HardwareButton variant="primary" type="submit" disabled={!actorId || newTitle.trim() === ''}>
            {t('Open topic')}
          </HardwareButton>
        </form>
      </div>

      <div>
        {!thread && <p className="note">{t('Select a topic to read it.')}</p>}
        {thread && thread.topic && (
          <article>
            <h2>{thread.topic.title}</h2>
            <p className="note">
              {thread.topic.channel ? `${t('Channel {channel} · ', { channel: thread.topic.channel })}` : ''}
              {t('opened by')} {name(thread.topic.createdByActorId)}
            </p>
            <ol className="thread">
              {thread.messages.items.map((m) => (
                <li key={m.id}>
                  <div className="note">
                    {name(m.authorActorId)} · {new Date(m.createdAt).toLocaleString(locale)}
                    {m.requiresResponse ? ` · ${t('needs a response')}` : ''}
                    {m.mentions.length > 0 ? ` · ${t('to')} ${m.mentions.map(name).join(', ')}` : ''}
                  </div>
                  <div>{m.body}</div>
                </li>
              ))}
              {thread.messages.items.length === 0 && <li><Empty title={t('No messages yet.')} /></li>}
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
              <Textarea aria-label={t('Write a message')} value={body} onValueChange={(value) => setBody(value)} placeholder={t('Write a message')} rows={3} maxLength={4000} required />
              <Select
                aria-label={t('Mention')}
                value={mention}
                onValueChange={(value) => setMention(value)}
                options={[
                  { value: '', label: t('Mention nobody') },
                  ...overview.members.map((m) => ({ value: m.actorId, label: `@${m.displayName}` })),
                ]}
              />
              <label className="check">
                <Checkbox aria-label={t('Ask the mentioned member to reply')} checked={needsReply} disabled={mention === ''} onCheckedChange={(checked) => setNeedsReply(checked)} />
                {t('Ask the mentioned member to reply')}
              </label>
              <HardwareButton variant="primary" type="submit" disabled={body.trim() === '' || !actorId}>
                {t('Post')}
              </HardwareButton>
            </form>
          </article>
        )}
      </div>
    </Panel>
  );
}
