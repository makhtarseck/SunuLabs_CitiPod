import { defaultClientConditions } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['citipod-source', ...defaultClientConditions] },
  ssr: { resolve: { conditions: ['citipod-source', 'module', 'node', 'development'] } },
  test: { environment: 'jsdom', globals: true },
});
