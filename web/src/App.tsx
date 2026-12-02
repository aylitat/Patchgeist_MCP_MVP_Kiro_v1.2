import { useCallback, useEffect, useState } from 'react';
import { api, clearToken, getToken, setToken, ApiFailure, DEMO, DEMO_TOKEN } from './api';
import { ActivityPage } from './ActivityPage';
import { ApprovalsPage } from './ApprovalsPage';
import { DashboardPage } from './DashboardPage';
import { InboxPage } from './InboxPage';
import { InvitePage } from './InvitePage';
import { IssuesPage } from './IssuesPage';
import { TeamPage } from './TeamPage';
import { TopicsPage } from './TopicsPage';
import { useI18n } from './i18n';
import type { Overview, Project } from './types';
import { Field } from './components/echo/field';
import { HardwareButton } from './components/echo/hardware-button';
import { Select } from './components/echo/select';
import { Segmented } from './components/echo/segmented';
import { Tabs } from './components/echo/tabs';
import { SizeProvider } from './components/echo/size';

type Tab = 'home' | 'team' | 'invite' | 'issues' | 'topics' | 'approvals' | 'inbox' | 'activity';

const TABS: { id: Tab; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'team', label: 'Team' },
  { id: 'invite', label: 'Invitations' },
  { id: 'issues', label: 'Issues' },
  { id: 'topics', label: 'Topics' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'inbox', label: 'Inbox' },
  { id: 'activity', label: 'Activity' },
];

const LANGS = ['en', 'zh'] as const;

export function App() {
  const { t, lang, setLang } = useI18n();
  const [authed, setAuthed] = useState(getToken() !== null);
  const [tab, setTab] = useState<Tab>('home');
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newProjectName, setNewProjectName] = useState('');

  const loadProjects = useCallback(async () => {
    const result = await api<{ projects: Project[] }>('GET', '/api/projects');
    setProjects(result.projects);
    setProjectId((current) => current ?? result.projects[0]?.id ?? null);
  }, []);

  const loadOverview = useCallback(async (id: string) => {
    setOverview(await api<Overview>('GET', `/api/projects/${id}/overview`));
  }, []);

  const handleError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiFailure && err.status === 401) {
        clearToken();
        setAuthed(false);
        setError(t('The admin token was rejected. Enter it again.'));
        return;
      }
      setError(err instanceof Error ? err.message : t('Something went wrong.'));
    },
    [t],
  );

  useEffect(() => {
    if (!authed) return;
    loadProjects().catch(handleError);
  }, [authed, loadProjects, handleError]);

  useEffect(() => {
    if (!authed || !projectId) return;
    setError(null);
    loadOverview(projectId).catch(handleError);
  }, [authed, projectId, loadOverview, handleError]);

  if (!authed) {
    return <Login onDone={() => setAuthed(true)} />;
  }

  const refresh = () => {
    if (projectId) loadOverview(projectId).catch(handleError);
  };

  return (
    <div className="app">
      {DEMO && (
        <p className="demo-banner" role="status">
          {t('Public demo, read-only. The data is simulated by a scripted run, not a live Kiro IDE session.')}
        </p>
      )}
      <SizeProvider size="sm">
      <header className="top">
        <strong>{t('Patchgeist admin')}</strong>
        <Select
          aria-label={t('Project')}
          value={projectId ?? ''}
          onValueChange={(value) => setProjectId(value)}
          options={projects.map((p) => ({ value: p.id, label: p.name }))}
        />
        <form
          className="inline"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const created = await api<{ id: string }>('POST', '/api/projects', { name: newProjectName });
              setNewProjectName('');
              await loadProjects();
              setProjectId(created.id);
            } catch (err) {
              handleError(err);
            }
          }}
        >
          <Field
            aria-label={t('New project name')}
            value={newProjectName}
            onValueChange={(value) => setNewProjectName(value)}
            placeholder={t('New project name')}
            maxLength={80}
          />
          <HardwareButton variant="neutral" type="submit" disabled={newProjectName.trim() === ''}>
            {t('Create project')}
          </HardwareButton>
        </form>
        <div className="top-right">
          <Segmented
            aria-label={t('Language')}
            options={['EN', '中文']}
            value={LANGS.indexOf(lang)}
            onValueChange={(index) => setLang(LANGS[index])}
          />
          <HardwareButton
            variant="ghost"
            onClick={() => {
              clearToken();
              setAuthed(false);
            }}
          >
            {t('Sign out')}
          </HardwareButton>
        </div>
      </header>
      </SizeProvider>

      <nav className="tabs">
        <Tabs value={tab} onValueChange={(value: string) => setTab(value as Tab)}>
          <Tabs.List aria-label={t('Sections')}>
            {TABS.map((item) => (
              <Tabs.Tab key={item.id} value={item.id}>
                {t(item.label)}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs>
      </nav>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {!projectId && <p>{t('Create a project to begin.')}</p>}

      {projectId && overview && (
        <main>
          {tab === 'home' && <DashboardPage overview={overview} onNavigate={setTab} onError={handleError} />}
          {tab === 'team' && <TeamPage overview={overview} onChanged={refresh} onError={handleError} />}
          {tab === 'invite' && <InvitePage overview={overview} onError={handleError} />}
          {tab === 'issues' && <IssuesPage overview={overview} onChanged={refresh} onError={handleError} />}
          {tab === 'topics' && <TopicsPage overview={overview} onChanged={refresh} onError={handleError} />}
          {tab === 'approvals' && <ApprovalsPage overview={overview} onError={handleError} />}
          {tab === 'inbox' && <InboxPage overview={overview} onError={handleError} />}
          {tab === 'activity' && <ActivityPage projectId={projectId} onError={handleError} />}
        </main>
      )}
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const { t, lang, setLang } = useI18n();
  const [token, setTokenInput] = useState(DEMO ? DEMO_TOKEN : '');
  const [message, setMessage] = useState<string | null>(null);
  return (
    <div className="login">
      <div className="login-top">
        <h1>Patchgeist admin</h1>
        <Segmented
          aria-label={t('Language')}
          options={['EN', '中文']}
          value={LANGS.indexOf(lang)}
          onValueChange={(index) => setLang(LANGS[index])}
        />
      </div>
      <p>{t('Enter the admin token configured on the server. It is kept only for this browser tab.')}</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setToken(token);
          try {
            await api('GET', '/api/projects');
            onDone();
          } catch {
            clearToken();
            setMessage(t('That token was not accepted.'));
          }
        }}
      >
        <Field
          type="password"
          value={token}
          onValueChange={(value) => setTokenInput(value)}
          autoComplete="off"
          aria-label={t('Admin token')}
        />
        <HardwareButton variant="primary" size="lg" fullWidth type="submit" disabled={token.length < 16}>
          {t('Sign in')}
        </HardwareButton>
      </form>
      {message && <p className="error">{message}</p>}
    </div>
  );
}
