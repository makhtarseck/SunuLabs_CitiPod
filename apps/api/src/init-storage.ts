import { loadEnvOrExit } from './config/env.js';
import { StorageService } from './storage/storage.service.js';

/** Crée le bucket s'il manque. Exécuté par un conteneur dédié, avant l'API. */
const storage = new StorageService(loadEnvOrExit());
await storage.ensureBucket();
storage.onModuleDestroy();
process.stdout.write('Bucket prêt.\n');
