import { authenticatedConfigSchema } from '@citipod/shared';
import { bootstrap } from '@citipod/ui';
import { AuthProvider } from '@citipod/ui/auth';
import '@citipod/ui/styles.css';
import './console.css';
import { App } from './app.js';

void bootstrap(authenticatedConfigSchema, (config) => (
  <AuthProvider config={config}>
    <App config={config} />
  </AuthProvider>
));
