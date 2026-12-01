import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { EchoCheck } from 'echo-ui-core/check';
import { SoundProvider } from 'echo-ui-core/sound';
import { App } from './App';
import { LanguageProvider } from './i18n';
import './components/echo/echo-theme.css';
import './styles.css';

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    {/* Sound starts muted and remembers the person's choice; it never breaks anything when off. */}
    <SoundProvider>
      <LanguageProvider>
        <App />
      </LanguageProvider>
    </SoundProvider>
    {/* Development-only checks; renders nothing in production builds. */}
    <EchoCheck />
  </StrictMode>,
);
