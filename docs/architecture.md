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
  D -- jeton --> K
  D -- commandes --> API
  N --> API[API NestJS]
  N --> K[Keycloak]
  API --> P[(PostgreSQL)]
  API --> R[(Redis)]
  API --> S[(S3 SeaweedFS)]
  R --> W[Worker BullMQ]
  K --> P
  API --> OCR[ocr] & V[voice]
  W -- connecteurs --> X[Systèmes des administrations]
  W --> P
  W --> S
```

| Dossier                 | Rôle                                                                   |
| ----------------------- | ---------------------------------------------------------------------- |
| `apps/api`              | API REST, passerelle Socket.IO et worker (même image)                  |
| `apps/citizen`          | Interface de la borne, sans connexion utilisateur                      |
| `apps/operator`         | Console opérateur                                                      |
| `apps/admin`            | Back-office                                                            |
| `services/ocr`          | Lecture des pièces d'identité, en local                                |
| `services/voice`        | Voix en français, en wolof et en anglais, en local                     |
| `services/device-agent` | Périphériques de la borne, réels ou simulés                            |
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

- **Personnel** : connexion Keycloak avec PKCE. Le compte doit aussi exister et être actif dans la
  table `User`.
- **Bornes** : un client Keycloak confidentiel par borne, avec le rôle `terminal`, relié à
  `Terminal.keycloakClientId`. Le secret et ce jeton restent dans le Device Agent, qui n'a accès
  qu'aux périphériques (`/v1/agent`, `@AgentOnly()`).
- **Interface citoyen** : elle demande à l'agent un autre jeton, de cinq minutes, que l'API signe avec
  `KIOSK_TOKEN_SECRET`. Il ouvre les sessions et les formulaires, jamais les périphériques. L'agent ne
  répond qu'à l'origine de cette interface.
- **Révocation** : l'API relit la base à chaque requête. Passer `isActive` à `false` bloque un compte
  ou une borne sans attendre l'expiration du jeton. Une connexion temps réel déjà ouverte se ferme
  au plus tard à l'expiration du jeton.

Toute route est protégée par défaut. `@Public()` l'ouvre, `@Roles(...)` la restreint, et
`@AllowTerminal()` l'ouvre aux bornes, refusées partout ailleurs. Les frontends masquent les écrans
non autorisés, mais seul le contrôle de l'API fait foi.

Une connexion Socket.IO exige un jeton (`auth: { token }`) et une origine connue. Elle est coupée à
l'expiration du jeton : le client se reconnecte avec un jeton neuf.

### Comptes et bornes gérés par l'API

L'API crée elle-même les comptes du personnel et les clients des bornes, avec le compte de service
`citipod-api`. Un mot de passe provisoire ou un secret de borne n'est affiché qu'une fois.

- **Droits** : `manage-users`, `manage-clients` et `view-realm` sur ce seul realm. La portée
  `kc-admin-api` est obligatoire depuis Keycloak 26.8.2 : sans elle, Keycloak répond 401.
- **Audience des bornes** : le rôle `terminal` inclut le rôle `access` du client `citipod-api`, ce qui
  ajoute l'audience attendue au jeton. Keycloak interdit à l'API d'ajouter un mapper à un client.
- **Ordre des écritures** : un accès se ferme d'abord en base et s'y ouvre en dernier. Une panne de
  Keycloak ne laisse donc jamais un accès ouvert par erreur.
- **`agency_admin`** ne gère que les opérateurs et superviseurs de son administration. Personne ne
  modifie ses propres droits.

## Cloisonnement entre administrations

Deux contrôles indépendants :

1. L'API déduit le périmètre de l'identité (`scopeOf`) et passe par `ScopedDatabase.run(scope, ...)`.
2. PostgreSQL applique des politiques Row-Level Security à ce périmètre. L'API se connecte avec
   `citipod_app`, qui ne possède aucune table. Sans périmètre, elle ne lit aucune donnée métier.

| Identité      | Périmètre                                                    |
| ------------- | ------------------------------------------------------------ |
| `super_admin` | Toutes les administrations                                   |
| Autre membre  | Son administration et celles des services où il est habilité |
| Borne         | Services actifs, et ses propres sessions et commandes        |

La base cloisonne par administration, pas par service : chaque module doit aussi vérifier
`principal.serviceIds` quand une donnée dépend d'un service.

**Toute nouvelle table propre à une administration doit recevoir sa politique RLS dans sa migration.**

## Sessions et files d'attente

`SessionEngine` est le seul code qui modifie une session. Un verrou PostgreSQL fait passer les
opérations l'une après l'autre, et chacune finit par l'affectation des demandes en attente. Deux
index uniques garantissent en base une seule session active par borne et par opérateur.

Les transitions autorisées sont dans `packages/shared/src/session.ts` ; les règles d'affectation et
les délais dans `session-policy.ts`.

**Affectation.** Les demandes transférées ou réaffectées passent d'abord, puis les plus anciennes.
L'opérateur choisi est celui qui attend depuis le plus longtemps, parmi ceux qui sont :

- en service, connectés et sans session en cours ;
- habilités sur le service, et rattachés à son administration si le service est `DEDICATED` ;
- capables de parler la langue du citoyen. Après deux minutes d'attente, ce critère est levé.

L'assistance générale (sans service) va aux opérateurs mutualisés, qui orientent par un transfert.

| Situation                        | Effet                                                             |
| -------------------------------- | ----------------------------------------------------------------- |
| Pas de réponse en 30 s           | Demande remise en tête de file, opérateur en pause                |
| Borne absente plus de 30 s       | `CONNECTION_LOST`, puis annulation après 5 min                    |
| Borne revenue                    | `SESSION_RECOVERY` : l'opérateur, ou le citoyen en file, confirme |
| Opérateur absent plus de 30 s    | `OPERATOR_DISCONNECTED`, puis réaffectation après 1 min           |
| Borne non nettoyée après clôture | Libérée après 30 s                                                |

La reprise n'est jamais automatique : une autre personne a pu s'installer devant la borne.

**Présence.** Chaque connexion temps réel ouverte met à jour `lastSeenAt` toutes les dix secondes.
Les coupures se déduisent de cette date : renouveler un jeton ou redémarrer l'API n'interrompt donc
pas une session. Une session dépend de l'interface citoyen (`lastSeenAt`), les commandes dépendent de
l'agent (`agentSeenAt`) : l'arrêt de l'un se voit même si l'autre fonctionne.

**Temps réel.** `session.changed` prévient la borne et l'opérateur, `queue.changed` le personnel
habilité sur le service. Ce sont des signaux sans contenu métier : le client relit l'API.

## Visio

L'API délivre les accès (`POST .../video`) et surveille les salles ; l'image et le son passent
directement entre les navigateurs et LiveKit. `VideoServer` n'utilise que l'API standard de LiveKit.

- **Une salle par affectation.** Son nom est aléatoire et change à chaque transfert : l'ancien
  opérateur ne peut pas revenir avec son ancien jeton. Après `session.changed`, la borne demande un
  nouvel accès. Pendant une coupure, la salle reste la même.
- **Ouverture** à l'acceptation de l'opérateur, fermeture à la clôture. Un jeton d'entrée vaut deux
  minutes, sans droit d'enregistrement ni d'envoi de données. Le citoyen n'y est jamais nommé.
- **Surveillance** toutes les dix secondes : les salles sans session sont fermées, et tout participant
  non prévu est retiré, par exemple un compte désactivé pendant un appel.
- **Invitation** : un collègue libre et habilité, un seul à la fois. Il ne pilote pas la session. Elle
  peut lui être confiée par un transfert, si la règle d'affectation du service le permet.
- **Panne du serveur vidéo** : l'accès répond 503 et la session continue.

Micro, caméra et adaptation au débit se règlent dans les interfaces, avec le SDK LiveKit. Il faudra
alors autoriser l'adresse de LiveKit dans leur politique CSP.

## Formulaires

Les règles de saisie sont dans `packages/shared/src/forms.ts` : l'API et les interfaces contrôlent et
normalisent les valeurs avec le même code. L'API reste seule juge.

**Modèles.** Un modèle a au plus un brouillon et une version publiée. Publier archive la précédente ;
les formulaires déjà ouverts gardent leur version. Une définition publiée est figée par la base.
Les formats de texte sont prédéfinis : une expression régulière libre pourrait bloquer l'API.

**Saisie partagée.**

- Un seul détenteur saisit à la fois. L'opérateur prend le contrôle ou le rend ; l'autre voit tout.
- Chaque champ a sa révision. Une saisie fondée sur une valeur périmée est refusée (409, avec la
  valeur actuelle), et un envoi répété après une coupure est sans effet.
- Chaque saisie est enregistrée aussitôt, avec sa source et son auteur, puis diffusée par
  `form.changed`. Si une révision manque, le client relit le formulaire.
- Une saisie ne verrouille que son formulaire. Seules les étapes passent par `SessionEngine`.

**Accord du citoyen.** Il porte sur la révision affichée, et toute correction l'annule. Les champs
`confirmation` ne peuvent être remplis que par le citoyen.

**Protection.** La borne ne voit rien tant que la reprise après une coupure n'est pas confirmée. Un
transfert vers un autre service n'emporte pas les données. Une minute environ après la fin de la
session, les saisies et leur historique sont supprimés si le dossier n'a été ni déposé ni sauvegardé.

## Dossiers

Le dossier (`Case`) est créé avec le formulaire et reçoit aussitôt sa référence, aléatoire. Les
statuts et leurs transitions sont dans `packages/shared/src/cases.ts`.

**Pièces.** La borne envoie chaque fichier à l'API, tel quel dans le corps de la requête
(`PUT /v1/terminal/session/attachments/...`). S3 reste injoignable de l'extérieur.

- PDF, JPEG ou PNG, reconnus à leur contenu, et dix mégaoctets au plus. La limite est aussi dans
  Nginx.
- Un fichier par champ ou par justificatif : un nouvel envoi remplace le précédent. Une pièce
  recto verso s'envoie en un seul PDF, ou se définit comme deux justificatifs.
- L'empreinte SHA-256 est contrôlée à chaque lecture. Toute pièce ajoutée ou retirée annule l'accord
  du citoyen.
- Les fichiers ne passent pas par un antivirus.

**Dépôt.** Il exige l'accord du citoyen, tous les champs et tous les justificatifs obligatoires. Le
client choisit une `submissionKey` avant le premier envoi et la reprend à chaque nouvel essai : la
réponse est la même et le dossier n'est déposé qu'une fois. Le contenu du récépissé est figé à ce
moment, et le PDF est produit à la demande. Il ne contient aucune donnée saisie par le citoyen.

**Sauvegarde.** L'opérateur peut garder un dossier incomplet. Avec la référence, un opérateur
habilité sur le même service le rouvre dans une autre session.

**Traitement.** `agency_admin` et `supervisor` voient les dossiers déposés de leur périmètre, jamais
ceux en préparation. `super_admin` n'y a pas accès. Si le service exige une validation
(`validationRequired`), le dossier attend celle d'un responsable. Chaque consultation est tracée, et
le journal d'audit sert d'historique au dossier.

| Dossier                 | Conservation                                              |
| ----------------------- | --------------------------------------------------------- |
| Ni déposé ni sauvegardé | Supprimé une minute environ après la session              |
| Sauvegardé              | Supprimé 30 jours après la dernière sauvegarde            |
| Déposé                  | Jamais supprimé : durée légale à fixer par administration |

La suppression emporte le formulaire, l'historique de saisie et les fichiers.

## Périphériques

L'opérateur envoie une commande (`POST /v1/operator/session/commands`), l'agent vient la chercher,
l'exécute, puis rend compte. L'agent n'ouvre que des connexions sortantes.

- **Liste fermée** : `scan`, `capture`, `photograph` et `print`, dans `packages/shared/src/devices.ts`, avec des
  paramètres bornés. L'agent a sa propre liste et revérifie tout. Aucune commande système n'est
  possible.
- **Conditions** : une session en cours, une habilitation encore valable sur le service, un
  périphérique prêt et une seule commande à la fois par périphérique.
- **Photo** : la commande attend l'accord du citoyen, donné sur la borne
  (`POST /v1/terminal/session/commands/:id/consent`). Avant, l'agent ne la voit pas. Sans réponse en deux
  minutes, elle expire. L'opérateur ne peut pas répondre à la place du citoyen.
- **Rejeu** : l'agent retire chaque commande une seule fois. Elle vaut deux minutes, exécution
  comprise, et n'est plus remise si la session est close ou transférée. S'il s'arrête en cours de
  route, elle expire au lieu d'être refaite.
- **Photo d'une pièce** (`photograph`) : prise par le citoyen avec la caméra de l'écran, celle de la visio.
  Aucun périphérique n'est concerné et l'agent ne la reçoit jamais. Le citoyen a cinq minutes pour viser,
  vérifier, puis envoyer (`PUT /v1/terminal/session/attachments/requests/:id`, JPEG) : l'envoi vaut accord.
  Pendant la visée, l'appel rend la caméra : la photo a toute sa définition et la pièce ne passe pas dans la
  vidéo. Une caméra en panne donne `CAMERA_UNAVAILABLE`, et non un refus.
- **Transport** : `command.available` est un signal vide. La commande se lit par une requête HTTPS
  authentifiée : écrire dans Redis ne permet donc pas d'en fabriquer une. C'est ce qui remplace une
  signature.
- **Résultat** : le document numérisé passe par les mêmes contrôles qu'un dépôt fait à la borne. Il est
  refusé si la session a changé : il ne peut pas arriver dans le dossier du citoyen suivant.
- **Panne** : la commande se termine par `DEVICE_UNAVAILABLE`, `REFUSED`, `FAILED` ou `EXPIRED`, avec
  un code technique. La session continue, sans passer par `DEVICE_ERROR` : la saisie reste possible.

L'agent signale ses périphériques à la connexion, puis toutes les vingt secondes. Un périphérique
inconnu est ajouté à la borne ; un périphérique qui n'est plus signalé devient indisponible. Ils sont
simulés, sauf l'imprimante et le scanner dont l'adresse est dans `PRINTER_URL` et `SCANNER_URL` : voir
[Brancher une vraie imprimante et un vrai scanner](installation.md#4-brancher-une-vraie-imprimante-et-un-vrai-scanner).

- **Adresse fixe, sans détection** : un récépissé ne peut pas sortir sur l'imprimante d'un voisin.
- **Imprimante** (`ipp.py`) : le PDF part tel quel, ou converti en PWG Raster, URF ou JPEG selon ce qu'elle
  accepte. Une impression en échec, ou trop longue, est annulée.
- **Scanner** (`escl.py`) : la vitre, en PDF ou en JPEG converti en PDF.

## Extraction

L'opérateur fait lire une pièce du dossier (`POST /v1/operator/session/form/extract`), ou le citoyen
parle (`POST /v1/terminal/session/form/voice`). Le résultat préremplit le formulaire, **à confirmer**.

**Moteur commun.** `ExtractionEngine` transforme toute information en valeur de champ, avec sa source, sa
confiance, sa date et son statut. Un champ annonce ce qu'il attend dans `prefill` : une source et un nom
d'information. Un formulaire ne dépend donc d'aucun moteur.

- Une valeur saisie ou confirmée par une personne n'est jamais écrasée : la lecture est renvoyée en
  proposition. Seule la réponse orale à la question d'un champ remplace sa valeur.
- Les règles du champ s'appliquent. Un champ `confirmation` n'est jamais rempli par une machine.
- Tant qu'une valeur affichée reste `PENDING`, la vérification est refusée (`unconfirmed`). L'opérateur
  ou le citoyen la confirme (`.../form/validate`), la corrige ou la vide.
- `uncertain` signale une confiance inférieure à 0,8, seuil à revoir avec de vrais moteurs.

**Moteurs interchangeables.** `OCR_URL` et `VOICE_URL` désignent les services. Un vrai moteur respecte le
même contrat :

| Route                                      | Reçoit                                        | Rend                                |
| ------------------------------------------ | --------------------------------------------- | ----------------------------------- |
| `POST /v1/documents/read?documentType=...` | Le fichier                                    | `readings` : nom, valeur, confiance |
| `POST /v1/understand`                      | L'audio, la langue, et la question éventuelle | `text` et `readings`                |
| `POST /v1/speech`                          | Un texte et sa langue                         | La question enregistrée, en WAV     |

Le code 422 signifie « illisible ». Un moteur arrêté ou trop lent (20 s) donne 503, et la saisie manuelle
continue. Les moteurs ne reçoivent ni la référence du dossier, ni l'identité de la borne.

Noms d'information rendus par la lecture d'une pièce d'identité : `lastName`, `firstName`, `birthDate`,
`birthPlace`, `nationality`, `documentNumber`, `issueDate`, `expiryDate`. **Lire une pièce n'est pas
vérifier une identité.**

**Lecture d'une pièce.** `services/ocr` utilise RapidOCR (modèles PaddleOCR) sans carte graphique ni Internet : les
modèles sont dans l'image, le fichier reste en mémoire et rien n'est journalisé.

1. La page est redressée et la partie écrite agrandie : la carte peut être de travers ou à l'envers.
2. Les valeurs imprimées sont trouvées par leur libellé, pas par leur place.
3. La zone MRZ est décodée. Une date ou un numéro dont le chiffre de contrôle est faux est abandonné.
4. Les deux sont croisés : d'accord, la confiance monte ; en contradiction, la valeur est « à vérifier ».

Un texte imprimé que rien ne confirme ne dépasse pas 0,9. Une petite lettre accentuée peut perdre son accent
sans être signalée : la confirmation par une personne reste indispensable.

**Voix.** Coupée par défaut, elle est activée par l'opérateur et se coupe à chaque ouverture ou reprise du
formulaire. Avec `field`, le citoyen répond à une question (mode dirigé) ; sans, il donne plusieurs
informations (mode conversationnel). L'audio reste en mémoire le temps de l'appel. Ni lui, ni la
transcription ne sont enregistrés ou journalisés.

`services/voice` transcrit avec Whisper « small » en français et en anglais, et avec sa version entraînée sur
le wolof par [ngia](https://huggingface.co/ngia/whisper-small-wolof). Les deux sont gratuits, sans carte
graphique ni Internet ; leur version et leur empreinte sont fixées dans le `Dockerfile`.

1. Le volume est égalisé et les silences sont retirés : sur un silence, le modèle invente des phrases.
2. Les noms et villes courants (`hints.py`), ou les options de la liste, sont soufflés au modèle. Sans eux,
   « Ndiaye » devient « D.A.I. ».
3. Des règles écrites (`answers.py`) tirent la valeur du texte. Ce qui n'est pas compris donne 422, sans être
   deviné : deux nombres pour un, un numéro avec un mot en trop, « oui et non ».
4. Un texte libre et toute réponse en wolof restent « à vérifier », quelle que soit la confiance du modèle.

Compter 5 secondes par réponse courte sur deux cœurs, et 1 Go de mémoire. Les réponses passent une par une :
au-delà de 10 secondes d'attente, le service répond 503. Le choix du modèle vient d'une mesure sur les voix
[FLEURS](https://huggingface.co/datasets/google/fleurs) : 19 % de lettres fausses en wolof pour ngia, 21 à
61 % pour les quatre autres modèles, essayés sur 8 phrases.

Les questions sont lues par de [vrais enregistrements](../services/voice/recordings/README.md), retrouvés
d'après leur texte.

Restent à faire : la traduction et la lecture à voix haute des valeurs saisies, puis la lecture par QR et NFC.

## Connecteurs vers les administrations

`Administration.connector` nomme le connecteur d'une administration. Sans connecteur, elle traite ses
dossiers dans le back-office et y dépose les documents délivrés (`PUT /v1/cases/:id/documents/:code`).

**Envoi.** Le dépôt inscrit une ligne `Transmission` dans la même transaction ; si le service exige une
validation, c'est elle qui l'inscrit. Le worker fait le reste : le citoyen n'attend jamais l'administration.

1. Il réserve les envois à faire. La réservation expire en cinq minutes si le worker s'arrête.
2. Il transmet les réponses affichées et les pièces, puis enregistre la référence reçue.
3. Il consulte le statut jusqu'à la fin, et reçoit les documents délivrés avec le statut correspondant.

- **Panne** : nouvel essai après 30 s, puis de plus en plus tard, une heure au plus. Après dix échecs de
  suite, ou un refus définitif, l'envoi passe à `FAILED`. Il se relance avec
  `POST /v1/cases/:id/transmission/retry`.
- **Doublons** : un envoi dont la réponse se perd est refait. L'administration doit reconnaître la référence
  CitiPod et répondre la même chose.
- **Statuts** : tant que l'échange est en cours, le back-office ne peut pas modifier le dossier. Un statut
  qui revient en arrière est refusé.

**Ajouter un connecteur** : écrire une classe `Connector` (`submit` et `track`), l'ajouter à `CONNECTORS` et
à `connectors.module.ts`. Il ne connaît ni la base, ni les sessions.

`simulation` est une administration fictive : elle accepte tout et délivre un spécimen en quinze secondes.
Elle n'existe que si `SIMULATED_CONNECTOR` vaut `true`, ce que `compose.dev.yaml` fait en développement.
**Ne jamais l'activer avec de vrais dossiers.**

**Remise au citoyen.** Il revient sur une borne avec sa référence. Elle ne prouve pas son identité :
l'opérateur la vérifie, l'atteste (`identityVerified`) et ouvre la remise
(`POST /v1/operator/session/case/deliver`). La borne peut alors afficher et imprimer les documents. L'accès
se ferme avec la session, ou si l'opérateur change. Chaque remise est tracée.

## Supervision

| Route                           | Contenu                                                        | Rôles                                       |
| ------------------------------- | -------------------------------------------------------------- | ------------------------------------------- |
| `GET /v1/monitoring/services`   | Disponibilité et temps de réponse des services, dont le worker | `super_admin`, `technician`                 |
| `GET /v1/monitoring/terminals`  | Bornes, périphériques, version de l'agent, problèmes           | `super_admin`, `technician`                 |
| `GET /v1/monitoring/activity`   | Sessions en cours, dossiers et envois à suivre                 | `super_admin`, `agency_admin`, `supervisor` |
| `GET /v1/monitoring/statistics` | Fréquentation, abandons, attente et durée, par jour et service | `super_admin`, `agency_admin`, `supervisor` |

Ces routes ne donnent que des nombres et des états techniques. `agency_admin` ne compte que son
administration ; `supervisor` y ajoute les services où il est habilité.

L'attente d'une session transférée n'est pas comptée : sa mise en file suit son premier accueil. Les erreurs
applicatives se lisent dans les journaux. Les alertes automatiques et l'envoi de messages aux citoyens (SMS,
e-mail) restent à faire.

## Audit

`AuditService.record` écrit dans la transaction de l'opération. Le rôle de l'API peut ajouter et lire
des traces, mais ni les modifier ni les supprimer.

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

1. Écrire les pilotes des vrais périphériques et les essayer sur la borne.
2. Installer le Device Agent et son secret sur chaque borne.
3. Créer un realm Keycloak de production, avec double authentification des administrateurs, le client
   `citipod-api` (droits, portée et rôle `access` décrits plus haut) et son secret
   `KEYCLOAK_API_SECRET`.
4. Fournir les certificats TLS (`TLS_CERTS_DIR`, avec `fullchain.pem` et `privkey.pem`).
5. Définir les sauvegardes, le chiffrement des volumes (dont celui de S3) et la durée de conservation
   des dossiers déposés, puis analyser les pièces reçues avec un antivirus.
6. Déployer et tester OpenVidu (`LIVEKIT_INTERNAL_URL`, `PUBLIC_LIVEKIT_URL` en `wss://`).
7. Adapter la limite de débit de Nginx, par adresse IP, aux centres où de nombreux postes partagent la
   même adresse. Celle de l'API compte par jeton.
8. Évaluer la lecture sur de vraies pièces sénégalaises, la voix avec de vrais usagers, en français et en wolof, et régler
   le seuil d'incertitude.
9. Écrire les connecteurs des administrations, avec elles, et vérifier que `SIMULATED_CONNECTOR` est absent.
10. Partager les compteurs de limitation de débit entre instances de l'API (aujourd'hui en mémoire).
11. Faire relire les textes wolof : seul le message d'accueil est traduit, le reste est en français.

## Production

`compose.prod.yaml` attend les mêmes variables que `.env.example`, avec des adresses en `https://`
et `wss://` :

```sh
make images
docker compose --env-file /chemin/protege/prod.env \
  -f compose.yaml -f compose.prod.yaml --profile frontend --profile ai up -d --wait
```
