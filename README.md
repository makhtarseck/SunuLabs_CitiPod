# CitiPod

Guichet administratif à distance pour le Sénégal. Depuis une borne, un citoyen fait une
démarche en visio avec un opérateur distant. Ils partagent un formulaire en temps réel, et
l'opérateur pilote le scanner et l'imprimante de la borne.

**État actuel : backend et écrans terminés, avec des périphériques simulés.** L'API couvre une démarche complète : file d'attente,
visio, formulaire partagé, pièces, dépôt et récépissé. Les pièces d'identité sont
lues et la voix est comprise pour de bon, en local. Les périphériques et l'administration destinataire sont simulés. Côté écrans, un citoyen fait sa
démarche avec un opérateur, du choix du service au récépissé imprimé puis à la remise du
document, et l'administration traite le dossier dans le back-office, où se règlent aussi services,
formulaires, comptes et bornes. Une page de supervision montre l'état des bornes et des services,
l'activité et les statistiques.
Détail dans [Avancement](docs/avancement.md).

## Prérequis

- Docker avec Compose 2.24 ou plus récent, et Make. Node et Python ne sont pas nécessaires.
- Environ 5 Go de mémoire libre pour tout lancer, et 20 Go de disque.

## Démarrage

```sh
make setup   # crée .env avec des secrets aléatoires et construit les images
make dev     # démarre tout et affiche les adresses
make verify  # vérifie la santé, la connexion, les rôles et le WebSocket
```

La première construction prend plusieurs minutes. Sur une machine modeste, limitez les profils :
`make dev PROFILES="frontend device"`. Sans `device`, la borne n'a pas d'identité et reste
hors ligne ; sans `video`, l'appel ne s'ouvre pas.

| Adresse                        | Contenu                                 |
| ------------------------------ | --------------------------------------- |
| http://citoyen.localhost:8080  | Interface de la borne                   |
| http://console.localhost:8080  | Console opérateur                       |
| http://admin.localhost:8080    | Back-office                             |
| http://api.localhost:8080/docs | Documentation OpenAPI (hors production) |
| http://auth.localhost:8080     | Keycloak                                |

Les composants de la charte se voient sur http://citoyen.localhost:8080/galerie.html, en
développement seulement.

Pour essayer un appel : ouvrez la borne et la console dans deux fenêtres, connectez-vous avec `operator`
et cliquez sur « Prendre des demandes ». À la borne, choisissez « État civil » et continuez avec un
opérateur. Le navigateur demande l'accès à la caméra et au micro de chaque côté.

## Comptes de test

Un compte par rôle, plus un opérateur mutualisé, en développement uniquement. `make accounts` affiche le mot de passe, commun
à tous les comptes et généré sur votre machine.

| Compte               | Console opérateur | Back-office |
| -------------------- | :---------------: | :---------: |
| `operator`           |        oui        |     non     |
| `operator_mutualise` |        oui        |     non     |
| `supervisor`         |        oui        |     oui     |
| `agency_admin`       |        non        |     oui     |
| `technician`         |        non        |     oui     |
| `super_admin`        |        non        |     oui     |

## Au quotidien

| Commande                      | Effet                                           |
| ----------------------------- | ----------------------------------------------- |
| `make logs s=api`             | Suit les journaux d'un service                  |
| `make ps`                     | État des conteneurs                             |
| `make test`                   | Format, lint, types et tests, dans Docker       |
| `make test-integration`       | Teste l'API sur un PostgreSQL jetable           |
| `make e2e`                    | Joue les scénarios métier sur la pile démarrée  |
| `make format`                 | Met en forme le code TypeScript                 |
| `make migration name=ajout_x` | Crée une migration après modification du schéma |
| `make migrate`, `make seed`   | Applique les migrations, recharge les données   |
| `make build`                  | À relancer après un changement de dépendance    |
| `make images check-images`    | Construit et contrôle les images de production  |
| `make down`                   | Arrête tout, en conservant les données          |
| `make reset`                  | Supprime toutes les données locales             |

`make e2e` crée des données fictives (administration, compte, borne) et ne les supprime pas.

Le code de `src/` est rechargé à chaud. Un changement de `package.json`, de `pyproject.toml` ou
du schéma Prisma demande `make build` puis `make dev`.

## Dépannage

- **« lancez make setup » après une mise à jour** : `.env` attend de nouvelles variables. `make setup`
  les ajoute sans toucher aux autres.
- **Après une mise à jour du code** : `make setup`, puis `make dev`. Les migrations s'appliquent au
  démarrage.
- **Si votre pile date d'avant le lot B2 (administration)** : la base et Keycloak ont changé. Lancez
  `make setup`, `make reset` (efface les données locales), puis `make dev`.
- **La borne affiche « Connexion perdue »** : elle demande son jeton au Device Agent. Vérifiez avec
  `make ps` que `device-agent` est démarré.
- **Port déjà utilisé** : changez-le dans `.env`. Pour `DEVICE_AGENT_PORT`, changez aussi
  `PUBLIC_AGENT_URL`. Pour `HTTP_PORT`, changez aussi les adresses
  `PUBLIC_*`, puis lancez `make reset` : Keycloak a enregistré les anciennes adresses.
- **`*.localhost` introuvable** : Chrome, Edge et Firefox le gèrent. Pour un autre outil, ajoutez
  les cinq noms à votre fichier `hosts`, vers `127.0.0.1`.
- **Un conteneur n'est pas « healthy »** : `make ps`, puis `make logs s=<service>`.
- **« Configuration invalide » au démarrage de l'API** : le message nomme la variable en cause.
  Comparez votre `.env` à `.env.example`.
- **Mot de passe refusé après suppression de `.env`** : les bases gardent les anciens secrets.
  `make reset`, puis `make dev`.
- **Le realm Keycloak ne change pas** : il n'est importé que s'il n'existe pas. `make reset`.

## Documentation

- [Avancement](docs/avancement.md) : ce qui est fait, ce qui reste, les décisions à prendre
- [Installation pour une démo](docs/installation.md) : lancer CitiPod sur un nouveau PC, Ubuntu ou Windows,
  et brancher une vraie imprimante et un vrai scanner
- [Cahier de test](docs/recette.md) : vérifier à la main chaque fonctionnalité, écran par écran
- [Architecture](docs/architecture.md) : fonctionnement détaillé et préparation de la production
- [Écrans](docs/ecrans.md) : maquettes, lots, et écarts avec le backend à corriger ensuite
- Décisions : [NestJS](docs/decisions/0001-nestjs.md), [visio](docs/decisions/0002-visio.md),
  [stockage S3](docs/decisions/0003-stockage-s3.md)
