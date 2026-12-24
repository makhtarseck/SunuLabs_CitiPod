# 0001 : NestJS pour l'API

**Statut** : accepté le 24 décembre 2026

## Contexte

Le cahier des charges cite FastAPI et Celery comme technologies candidates. L'API doit surtout
gérer du temps réel, des rôles, des files d'attente et des contrats partagés avec trois
applications React.

## Décision

L'API et le worker sont en NestJS, avec Prisma, Socket.IO et BullMQ. Python reste utilisé pour
l'OCR, la voix et le Device Agent. Le back-office est développé en React, sans Odoo pour l'instant.

## Conséquences

- Les types, états de session et événements sont écrits une seule fois, dans `packages/shared`.
- L'équipe maintient deux langages. Les services Python restent petits et isolés derrière HTTP.
- NestJS 12 est distribué en modules ES. Jest exige pour cela Node 24.9 ou plus : le projet utilise
  Node 26, la version LTS active, maintenue jusqu'en avril 2029.
- TypeScript reste en 6.0 tant que typescript-eslint et ts-jest n'acceptent pas la version 7.
- Prisma reste en 7.10 : au moment du choix, `@prisma/client` n'est pas publié en version 8.
