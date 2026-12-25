import type { KioskConfig } from '@citipod/shared';
import { BackendProvider } from '@citipod/ui';
import { useMemo } from 'react';
import { agentToken } from './agent-token.js';
import { Journey } from './journey.js';
import { KioskLayout } from './layout.js';

export function App({ config }: { config: KioskConfig }) {
  const getToken = useMemo(() => agentToken(config.agentUrl), [config.agentUrl]);
  return (
    <BackendProvider apiUrl={config.apiUrl} getToken={getToken}>
      <KioskLayout>
        <Journey />
      </KioskLayout>
    </BackendProvider>
  );
}
