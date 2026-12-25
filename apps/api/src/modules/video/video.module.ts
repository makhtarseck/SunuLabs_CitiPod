import { Module } from '@nestjs/common';
import { VideoServer } from './video-server.service.js';

/** Accès au serveur de visio (§4.5). Les règles d'accès sont dans le module `sessions`. */
@Module({ providers: [VideoServer], exports: [VideoServer] })
export class VideoModule {}
