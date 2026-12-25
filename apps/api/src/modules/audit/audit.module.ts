import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service.js';

/** Traçabilité des opérations sensibles (§10). La table est en ajout seul. */
@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
