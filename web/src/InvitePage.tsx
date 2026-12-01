import { useMemo, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { Panel } from './components/echo/panel';
import type { Overview } from './types';
import { Field } from './components/echo/field';
import { HardwareButton } from './components/echo/hardware-button';
import { Checkbox } from './components/echo/checkbox';
import { Select } from './components/echo/select';

interface Props {
  overview: Overview;
  onError: (err: unknown) => void;
}

interface Issued {
  code: string;
  expiresAt: string;
  kind: 'new' | 'takeover';
}

const TERMINAL = new Set(['done', 'cancelled']);

/**
 * Issues one-time invitation codes. A code is shown once, here, and the server keeps
 * only a digest. The operator hands it to the chat that should join.
 */
export function InvitePage({ overview, onError }: Props) {
  const { t, locale } = useI18n();
  const [issued, setIssued] = useState<Issued | null>(null);
  const [roleId, setRoleId] = useState(overview.roles[0]?.id ?? '');
  const [ttl, setTtl] = useState(60);
  const [fromActorId, setFromActorId] = useState('');
  const [issueIds, setIssueIds] = useState<string[]>([]);
  const [takeoverRole, setTakeoverRole] = useState(overview.roles[0]?.id ?? '');

  const agents = overview.members.filter((m) => m.kind === 'agent');
  const predecessorIssues = useMemo(
    () => overview.issues.filter((i) => i.ownerActorId === fromActorId && !TERMINAL.has(i.status)),
    [overview.issues, fromActorId],
  );

  return (
    <Panel className="page-card">
      {issued && (
        <div className="notice" role="status">
          <h3>{issued.kind === 'new' ? t('New member code') : t('Takeover code')}</h3>
          <p>{t('Shown once. Give it to the chat that should join, then close this message.')}</p>
          <p className="mono code">{issued.code}</p>
          <p className="note">
            {t('Expires')} {new Date(issued.expiresAt).toLocaleString(locale)}
          </p>
          <HardwareButton variant="neutral" onClick={() => setIssued(null)}>{t('I have copied it')}</HardwareButton>
        </div>
      )}

      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const result = await api<{ code: string; expiresAt: string }>('POST', '/api/invitations', {
              projectId: overview.project.id,
              roleId,
              ttlMinutes: ttl,
            });
            setIssued({ code: result.code, expiresAt: result.expiresAt, kind: 'new' });
          } catch (err) {
            onError(err);
          }
        }}
      >
        <h2>{t('New member')}</h2>
        <p className="note">{t('Creates a new Actor in the chosen role. Each code works once.')}</p>
        <Select
          aria-label={t('Role')}
          value={roleId}
          onValueChange={(value) => setRoleId(value)}
          options={overview.roles.map((r) => ({ value: r.id, label: r.name }))}
        />
        <Field
          type="number"
          aria-label={t('Valid for (minutes)')}
          value={String(ttl)}
          onValueChange={(value) => setTtl(Math.min(10080, Math.max(1, Number(value) || 1)))}
        />
        <HardwareButton variant="primary" type="submit" disabled={!roleId}>
          {t('Create code')}
        </HardwareButton>
      </form>

      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const result = await api<{ code: string; expiresAt: string }>('POST', '/api/takeover-invitations', {
              projectId: overview.project.id,
              roleId: takeoverRole,
              fromActorId,
              issueIds,
              ttlMinutes: ttl,
            });
            setIssued({ code: result.code, expiresAt: result.expiresAt, kind: 'takeover' });
            setIssueIds([]);
          } catch (err) {
            onError(err);
          }
        }}
      >
        <h2>{t('Takeover')}</h2>
        <p className="note">
          {t('A successor joins as a new Actor and receives only the issues chosen here. The predecessor keeps its history and loses the right to act on them.')}
        </p>
        <Select
          aria-label={t('Predecessor')}
          value={fromActorId}
          onValueChange={(value) => {
            setFromActorId(value);
            setIssueIds([]);
          }}
          options={[
            { value: '', label: t('Choose the predecessor') },
            ...agents.map((a) => ({ value: a.actorId, label: `${a.displayName} (${a.role})` })),
          ]}
        />
        <fieldset>
          <legend>{t('Issues to hand over')}</legend>
          {fromActorId && predecessorIssues.length === 0 && <p className="note">{t('This member owns no unfinished issues.')}</p>}
          {predecessorIssues.map((i) => (
            <label key={i.id} className="check">
              <Checkbox
                aria-label={i.title}
                checked={issueIds.includes(i.id)}
                onCheckedChange={(checked) => setIssueIds((current) => (checked ? [...current, i.id] : current.filter((id) => id !== i.id)))}
              />
              {i.title} <span className="note">({t(i.status === 'in_progress' ? 'in progress' : i.status)})</span>
            </label>
          ))}
        </fieldset>
        <Select
          aria-label={t('Role for the successor')}
          value={takeoverRole}
          onValueChange={(value) => setTakeoverRole(value)}
          options={overview.roles.map((r) => ({ value: r.id, label: r.name }))}
        />
        <HardwareButton variant="primary" type="submit" disabled={!fromActorId || issueIds.length === 0 || !takeoverRole}>
          {t('Create takeover code')}
        </HardwareButton>
      </form>
    </Panel>
  );
}
