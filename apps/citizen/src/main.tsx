import { kioskConfigSchema } from '@citipod/shared';
import { bootstrap } from '@citipod/ui';
import '@citipod/ui/styles.css';
import { App } from './app.js';
import './i18n/index.js';
import './kiosk.css';

void bootstrap(kioskConfigSchema, (config) => <App config={config} />);
