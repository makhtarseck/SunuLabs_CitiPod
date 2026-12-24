# Architecture du socle CitiPod

## Vue d'ensemble

```mermaid
flowchart LR
  subgraph Clients
    B[Borne : citizen]
    O[operator]
    A[admin]
    D[Device Agent]
  end
  B & O & A --> N[Nginx]
  D -. à venir .-> N
  N --> API[API NestJS]
  N --> K[Keycloak]
  API --> P[(PostgreSQL)]
  API --> R[(Redis)]
  API --> S[(S3 SeaweedFS)]
  R --> W[Worker BullMQ]
  K --> P
  API -. à venir .-> OCR[ocr] & V[voice]
```

| Dossier                 | Rôle                                                                   |
| ----------------------- | ---------------------------------------------------------------------- |
| `apps/api`              | API REST, passerelle Socket.IO et worker (même image)                  |
| `apps/citizen`          | Interface de la borne, sans connexion utilisateur                      |
| `apps/operator`         | Console opérateur                                                      |
| `apps/admin`            | Back-office                                                            |
| `services/ocr`, `voice` | Services d'IA, réponses simulées                                       |
| `services/device-agent` | Périphériques simulés de la borne                                      |
| `packages/shared`       | Contrats communs : rôles, états de session, événements, schémas Zod    |
| `packages/ui`           | Composants React ; `@citipod/ui/auth` n'est jamais importé par citizen |
| `infra`                 | Nginx, Keycloak, PostgreSQL, scripts                                   |

## Réseaux

- `public` : Nginx, frontends, API, worker, Keycloak, Device Agent, LiveKit.
- `internal` : bases de données, S3, services d'IA. Ce réseau n'a pas d'accès à Internet.
- En développement, les bases rejoignent aussi `public`, pour être joignables sur `127.0.0.1`.

## Authentification

L'émetteur des jetons est l'URL publique de Keycloak (`KEYCLOAK_ISSUER`). L'API lit les clés sur
son URL interne (`KEYCLOAK_JWKS_URL`), car `auth.localhost` ne mène nulle part depuis un conteneur.

Toute route HTTP est protégée par défaut. `@Public()` l'ouvre, `@Roles(...)` la restreint.
Les frontends masquent les écrans non autorisés, mais seul le contrôle de l'API fait foi.

La passerelle Socket.IO vérifie l'origine, pas encore l'identité. Les gardes globales s'y appliquent
aussi : tout événement est refusé, sauf le ping/pong, marqué `@Public()`.

## Données

- Une même base sert toutes les administrations, avec `administrationId` sur leurs données. `Center`,
  `Terminal` et `Peripheral` sont partagés et n'en ont donc pas.
- `OperatorAuthorization` habilite un opérateur sur un service : c'est ce qui permet le centre
  mutualisé (configuration B du cahier des charges).
- Les champs d'un formulaire (`FormField`) sont en JSON dans `FormVersion.definition`.
- `IdentityDocument` et `Payment` seront ajoutés avec leurs fonctions.
- Aucune donnée biométrique n'est stockée. Les fichiers vont dans S3, jamais en base.

## Journaux

Format JSON, avec un identifiant de requête transmis de Nginx à l'API (`X-Request-Id`). Ni adresse
IP, ni paramètres d'URL, ni en-têtes, ni corps de requête.

## À faire avant toute mise en production

1. Authentifier les bornes et la passerelle Socket.IO.
2. Appliquer le cloisonnement par administration dans chaque requête : le modèle le permet, mais
   aucun code ne l'impose encore.
3. Créer un realm Keycloak de production, avec double authentification des administrateurs.
4. Fournir les certificats TLS (`TLS_CERTS_DIR`, avec `fullchain.pem` et `privkey.pem`).
5. Définir les sauvegardes, le chiffrement des volumes et les durées de conservation.
6. Déployer et tester OpenVidu.
7. Partager les compteurs de limitation de débit entre instances de l'API (aujourd'hui en mémoire).
8. Faire relire les textes wolof : seul le message d'accueil est traduit, le reste est en français.

## Production

`compose.prod.yaml` attend les mêmes variables que `.env.example`, avec des adresses en `https://`
et `wss://` :

```sh
make images
docker compose --env-file /chemin/protege/prod.env \
  -f compose.yaml -f compose.prod.yaml --profile frontend --profile ai up -d --wait
```
