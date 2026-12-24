import { type ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { z } from 'zod';
import { loadRuntimeConfig } from './runtime-config.js';

/** Charge la configuration du conteneur puis affiche l'application. */
export async function bootstrap<T>(
  schema: z.ZodType<T>,
  render: (config: T) => ReactNode,
): Promise<void> {
  const container = document.getElementById('root');
  if (!container) throw new Error('Élément #root introuvable');
  const root = createRoot(container);
  try {
    const config = await loadRuntimeConfig(schema);
    root.render(<StrictMode>{render(config)}</StrictMode>);
  } catch {
    root.render(<p role="alert">Application indisponible : configuration invalide.</p>);
  }
}
