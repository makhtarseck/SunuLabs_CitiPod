// HEALTHCHECK de l'API (par défaut) et du worker (argument « worker »).
import { readFile } from 'node:fs/promises';

const MAX_HEARTBEAT_AGE_MS = 20_000;

try {
  if (process.argv[2] === 'worker') {
    const beat = Number(await readFile('/tmp/worker-heartbeat', 'utf8'));
    if (!(Date.now() - beat < MAX_HEARTBEAT_AGE_MS)) throw new Error('battement trop ancien');
  } else {
    const url = `http://127.0.0.1:${process.env.PORT ?? 3000}/health/ready`;
    const response = await fetch(url, { signal: AbortSignal.timeout(4_500) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
