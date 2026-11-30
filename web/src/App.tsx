import { useCallback, useEffect, useState } from 'react';
import { api, clearToken, getToken, setToken, ApiFailure } from './api';
import { ActivityPage } from './ActivityPage';
import { InboxPage } from './InboxPage';
import { InvitePage } from './InvitePage';
import { IssuesPage } from './IssuesPage';
import { ApprovalsPage } from './ApprovalsPage';
import { DashboardPage } from './DashboardPage';
import { TeamPage } from './TeamPage';
import { TopicsPage } from './TopicsPage';
import type { Overview, Project } from './types';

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

export function App() {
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

  const handleError = useCallback((err: unknown) => {
    if (err instanceof ApiFailure && err.status === 401) {
      clearToken();
      setAuthed(false);
      setError('The admin token was rejected. Enter it again.');
      return;
    }
    setError(err instanceof Error ? err.message : 'Something went wrong.');
  }, []);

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
      <header className="top">
        <strong>Patchgeist admin</strong>
        <select value={projectId ?? ''} onChange={(e) => setProjectId(e.target.value)} aria-label="Project">
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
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
          <input value={newProjectName} onChange={(e) => setNewProjectName(e.target.value)} placeholder="New project name" maxLength={80} />
          <button type="submit" disabled={newProjectName.trim() === ''}>
            Create project
          </button>
        </form>
        <button
          className="link"
          onClick={() => {
            clearToken();
            setAuthed(false);
          }}
        >
          Sign out
        </button>
      </header>

      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>

      {error && <p className="error" role="alert">{error}</p>}

      {!projectId && <p>Create a project to begin.</p>}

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
  const [token, setTokenInput] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  return (
    <div className="login">
      <h1>Patchgeist admin</h1>
      <p>Enter the admin token configured on the server. It is kept only for this browser tab.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setToken(token);
          try {
            await api('GET', '/api/projects');
            onDone();
          } catch {
            clearToken();
            setMessage('That token was not accepted.');
          }
        }}
      >
        <input type="password" value={token} onChange={(e) => setTokenInput(e.target.value)} autoComplete="off" aria-label="Admin token" />
        <button type="submit" disabled={token.length < 16}>
          Sign in
        </button>
      </form>
      {message && <p className="error">{message}</p>}
    </div>
  );
}
