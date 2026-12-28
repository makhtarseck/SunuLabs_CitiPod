# Avancement de CitiPod

Situation au 28 décembre 2026.

## En bref

- **Le backend d'une démarche complète fonctionne**, de l'arrivée du citoyen à la remise du
  document délivré par l'administration.
  Des scénarios automatiques le vérifient sur une pile Docker complète, sans passer par les écrans.
- **Une démarche complète se fait maintenant à l'écran** : choix du service, visio, formulaire à deux,
  numérisation, photo, lecture d'une pièce, voix, accord du citoyen, dépôt, récépissé imprimé et remise du
  document. L'administration traite ensuite le dossier dans le
  back-office, et y règle ses services, ses formulaires et ses comptes. L'équipe technique et les administrations suivent l'activité et les pannes.
- **La lecture des pièces d'identité est réelle**, essayée sur des pièces fictives seulement.
- **La photo d'une pièce** se prend avec la caméra de l'écran, essayée avec une caméra simulée seulement.
- **La voix est réelle, en français et en wolof**, sans Internet. Le français convient à des
  réponses courtes. Le wolof aide, mais demande plus de corrections. Aucun essai avec de vrais usagers.
- **Le portrait par la caméra de l'agent et l'administration connectée sont simulés.** L'imprimante et le
  scanner peuvent être de vrais appareils du réseau ([guide](installation.md#4-brancher-une-vraie-imprimante-et-un-vrai-scanner)), pas encore essayés en réel.
- **Les neuf lots de backend et tous les lots d'écrans prévus sont terminés et mergés.** Les
  écarts relevés côté backend sont en cours : la clôture par le citoyen est faite.
- **Tout se teste à la main** avec le [Cahier de test](recette.md).

## Parcours couvert

1. Le citoyen choisit un service à la borne et entre dans la file d'attente.
2. Un opérateur habilité, disponible et parlant sa langue lui est affecté.
3. La visio s'ouvre quand l'opérateur accepte.
4. L'opérateur ouvre un formulaire. Un seul des deux saisit à la fois, l'autre voit tout en direct.
5. Les pièces sont envoyées depuis la borne, ou numérisées et photographiées à la demande de
   l'opérateur.
6. Les informations lues sur une pièce ou dites à voix haute préremplissent le formulaire, puis le
   citoyen ou l'opérateur les confirme.
7. Le citoyen donne son accord sur le contenu affiché, puis le dossier est déposé une seule fois.
8. Le récépissé PDF est produit et peut être imprimé à la borne.
9. Le dossier part vers l'administration connectée, ou est traité à la main dans le back-office.
10. Le document délivré est remis au citoyen à la borne, une fois son identité vérifiée par
    l'opérateur, et peut être imprimé.

## Lots

| Lot                            | État                 | PR       |
| ------------------------------ | -------------------- | -------- |
| Socle du projet                | Mergé                | #1       |
| B1 Sécurité                    | Mergé                | #2       |
| B2 Administration et catalogue | Mergé                | #3       |
| B3 Sessions et files d'attente | Mergé                | #4       |
| B4 Visio                       | Mergé                | #5       |
| B5 Formulaires partagés        | Mergé                | #6       |
| B6 Dossiers et récépissé       | Mergé                | #7       |
| B7 Périphériques               | Mergé                | #8       |
| B8 Extraction                  | Mergé                | #9       |
| B9 Connecteurs et supervision  | Mergé                | #10      |
| E1 Base commune des écrans     | Mergé                | #11      |
| E2 Accueil et visio            | Mergé                | #12      |
| E3 Formulaire partagé          | Mergé                | #13      |
| E5 Back-office : dossiers      | Mergé                | #14      |
| E5 Back-office : réglages      | Mergé                | #15      |
| E4 Périphériques et extraction | Mergé                | #16      |
| E6 Supervision                 | Mergé                | #17      |
| Écart : clôture par le citoyen | Mergé                | #18      |
| Imprimante et scanner réseau   | Terminé, PR à ouvrir | à ouvrir |

Le paiement et la biométrie sont hors du premier périmètre.

## Ce qui est fait

**Socle.** Environnement Docker complet, trois applications web, API, services Python, connexion
Keycloak et intégration continue.

**B1 Sécurité.** Chaque membre du personnel et chaque borne a sa propre identité, révocable. Les
données d'une administration sont isolées des autres à deux niveaux : dans l'API et dans la base. Les
actions sensibles sont tracées.

**B2 Administration et catalogue.** Gestion des administrations, services, centres, bornes et
comptes du personnel. L'API crée elle-même les accès dans Keycloak.

**B3 Sessions et files d'attente.** Affectation automatique, transfert, pause et supervision. Un
opérateur peut servir une seule administration ou être mutualisé. Après une coupure, la reprise doit
être confirmée, car une autre personne a pu s'installer devant la borne.

**B4 Visio.** Une salle par affectation, changée à chaque transfert. L'opérateur peut inviter un
collègue. Aucun participant n'a le droit d'enregistrer.

**B5 Formulaires partagés.** Une administration crée et publie ses formulaires sans modifier le code.
La saisie est partagée en temps réel et historisée. Toute correction annule l'accord du citoyen.

**B6 Dossiers.** Pièces jointes PDF, JPEG ou PNG jusqu'à 10 Mo, dépôt sans doublon, récépissé PDF,
sauvegarde d'un dossier incomplet et reprise dans une autre session.

**B7 Périphériques.** Numérisation, photo et impression du récépissé, commandées à distance parmi une
liste fermée. Chaque commande est exécutée une seule fois et expire après deux minutes.
Depuis le lot B9, aucune photo n'est prise sans l'accord du citoyen, donné à la borne.

**B8 Extraction.** Le formulaire se préremplit à partir d'une pièce ou de la voix du citoyen. Rien n'est
retenu sans confirmation humaine, et une saisie n'est jamais écrasée. La voix est activée par
l'opérateur et n'est jamais enregistrée. Les moteurs, réels et locaux depuis, sont interchangeables.

**B9 Connecteurs et supervision.** Un dossier déposé est transmis à l'administration connectée, avec de
nouvelles tentatives en cas de panne, et son statut suit celui de l'administration. Le document
délivré est remis et imprimé à la borne. L'équipe technique voit l'état des services et des bornes ;
chaque administration voit son activité et ses statistiques. Le connecteur fourni est simulé.

**E1 Base commune des écrans.** Les trois applications partagent la même charte et les mêmes
composants, vérifiés par un outil d'accessibilité. Elles suivent les changements en direct et se
reconnectent seules après une coupure. La borne reçoit son identité de l'agent installé sur la même
machine. Aucune police ni icône ne vient d'un site extérieur.

**E2 Accueil et visio.** À la borne : choix du service, aide générale, attente avec la place dans la
file, appel, reprise après une coupure et fin de session. À la console : disponibilité, file d'attente,
demande entrante avec sonnerie, appel, invitation d'un collègue et transfert. Un superviseur voit les
files de ses services.

**E3 Formulaire partagé.** Le citoyen et l'opérateur remplissent le formulaire à tour de rôle et se suivent
en direct. L'opérateur fait numériser les pièces et les consulte. Le citoyen relit, donne son accord, puis
voit son numéro de dossier. Un dossier incomplet se sauvegarde et se reprend dans une autre session.

**E5 Back-office, dossiers.** L'administration voit ses dossiers à traiter, consulte les réponses et les
pièces, accepte ou refuse avec un motif, puis ajoute le document à remettre au citoyen. Le superviseur y
accède pour ses services.

**E5 Back-office, réglages.** Sans toucher au code, une administration crée ses services, compose et publie
ses formulaires en trois langues, gère ses comptes et leurs habilitations, ouvre ou ferme ses files. La
plateforme gère en plus les administrations, les centres et les bornes, avec leur secret d'installation.

**E4 Périphériques et extraction.** L'opérateur demande une photo, que le citoyen accepte ou refuse à la
borne. Il fait lire une pièce numérisée et peut activer la voix : ce qui est lu ou entendu reste à confirmer
par une personne. Il imprime le récépissé, et remet le document délivré lors d'une autre visite après avoir
vérifié l'identité.

**E6 Supervision.** Le technicien voit d'un coup d'œil les bornes en difficulté, ce qu'il faut réparer et
les services de la plateforme en panne. Les administrations suivent leur activité et leurs statistiques, par
période et par service. Une borne mise en maintenance l'affiche aussitôt et n'ouvre plus de session.

**Clôture par le citoyen.** Une fois le dossier transmis ou le document remis, le citoyen ferme lui-même la
session à la borne, même si l'opérateur a perdu la connexion. Ses informations s'effacent aussitôt, et
l'opérateur est prévenu.

**Imprimante et scanner réseau.** L'agent de la borne imprime sur une imprimante IPP et numérise avec un
scanner eSCL, désignés par leur adresse. Une commande de diagnostic les trouve et donne les réglages. La console
dit ce qui bloque, par exemple un manque de papier. Sans adresse, les appareils restent simulés.

**Lecture des pièces d'identité.** Le service lit le texte imprimé et la zone MRZ d'une pièce numérisée, sur la
machine et sans Internet, puis préremplit le formulaire. Une valeur douteuse est signalée, et une personne
confirme ou corrige toujours. Rien n'est inventé quand la pièce est illisible.

**Photo d'une pièce.** Sans scanner, l'opérateur demande une photo. Le citoyen place sa pièce dans un cadre
devant la caméra de la borne, vérifie l'image, puis l'envoie, la recommence ou refuse. La photo se lit comme une
pièce numérisée.

Le fonctionnement détaillé est dans [Architecture](architecture.md).

## Vérifications

Les 27 et 28 décembre 2026. Seuls les contrôles marqués « Clôture » et « Réseau » ont été relancés pour les derniers lots.

| Contrôle                                                                                           | Lot     | Résultat     |
| -------------------------------------------------------------------------------------------------- | ------- | ------------ |
| Format, lint, types et tests unitaires                                                             | Réseau  | Réussi       |
| Clôture à la borne : récépissé, impression en cours, opérateur disparu, remise                     | Clôture | Réussie      |
| Tests d'intégration avec PostgreSQL                                                                | Voix    | 150 sur 150  |
| Tests de la voix, avec deux vraies voix, un silence et un bruit                                    | Voix    | 84 sur 84    |
| Voix FLEURS en français, 40 phrases : mots mal écrits                                              | Voix    | 11 à 17 %    |
| Voix FLEURS en wolof, 40 phrases : mots mal écrits (lettres : 19 %)                                | Voix    | 46 à 50 %    |
| Formulaire rempli à la voix dans un navigateur, avec une voix de synthèse                          | Voix    | Réussi       |
| Supervision par rôle, statistiques, maintenance d'une borne                                        | E6      | Réussies     |
| Accessibilité des écrans E6 (contrôle automatique)                                                 | E6      | Aucun défaut |
| Cahier de test : droits d'accès, refus, transfert, maintenance, services arrêtés, attentes longues | E6      | Réussis      |
| Photo, lecture, voix, impression, puis remise à une autre visite                                   | E4      | Réussis      |
| Lecture et voix en panne, coupure pendant une demande de photo                                     | E4      | Réussies     |
| Accessibilité des écrans E4 (contrôle automatique)                                                 | E4      | Aucun défaut |
| Traitement d'un dossier au navigateur, jusqu'au document délivré                                   | E5      | Réussi       |
| Service et formulaire créés, publiés, puis visibles à la borne                                     | E5      | Réussi       |
| Compte créé, première connexion, habilitation, suspension                                          | E5      | Réussi       |
| Centre et borne créés, maintenance, désactivation, secret                                          | E5      | Réussi       |
| Accessibilité du back-office (contrôle automatique)                                                | E5      | Aucun défaut |
| Démarche complète au navigateur, du choix au récépissé                                             | E3      | Réussie      |
| Coupure, sauvegarde, reprise et collègue invité au navigateur                                      | E3      | Réussis      |
| Accessibilité des écrans E3 (contrôle automatique)                                                 | E3      | Aucun défaut |
| Visio à deux et à trois dans un navigateur, avec caméras simulées                                  | E2      | Réussie      |
| Transfert, refus, coupure de la borne et reprise au navigateur                                     | E2      | Réussis      |
| Accessibilité des écrans E2 (contrôle automatique)                                                 | E2      | Aucun défaut |
| Tests du Device Agent                                                                              | Réseau  | 49 sur 49    |
| Impression IPP en quatre formats et numérisation eSCL, contre des simulateurs                      | Réseau  | Réussies     |
| Photo d'une pièce fictive dans un navigateur, avec visio, puis lecture                             | Photo   | Réussie      |
| Tests de la lecture des pièces                                                                     | Lecture | 36 sur 36    |
| Lecture de pièces fictives de travers, à l'envers, floues ou pâles, sauf en très basse résolution  | Lecture | Réussie      |
| Scénarios métier sur une pile neuve, de B2 à B9                                                    | B9      | Tous réussis |
| Recherche de jetons, secrets et valeurs saisies dans les logs                                      | B9      | Aucun trouvé |

Le portrait par la caméra de l'agent est simulé. La voix n'a été essayée ni avec un vrai micro, ni dans le bruit d'un centre, ni avec des réponses de formulaire dites en wolof. La lecture n'a été essayée sur aucune vraie pièce, ni la photo guidée avec une vraie caméra. L'imprimante réseau a été essayée avec le simulateur de CUPS, et le scanner avec un serveur de test : aucun vrai appareil. La visio n'a pas été essayée avec de vraies caméras, ni entre deux machines.

Aucun test de charge ni audit de sécurité externe n'a été fait.

## Ce qui reste à faire

- **Écarts côté backend**, relevés pendant les écrans et notés dans [Écrans](ecrans.md).
- **Connecteurs réels**, un par administration, selon ce que chacune propose.
- **Alertes et notifications** : rien ne prévient l'équipe technique d'une panne, ni le citoyen que son
  document est prêt.
- **Avant la production** : pilote de la vraie caméra, essai de l'imprimante et du scanner réels, évaluation de la lecture sur de vraies pièces, évaluation de la voix avec de vrais usagers, questions enregistrées, OpenVidu, sauvegardes, certificats,
  antivirus. La liste complète est dans
  [Architecture](architecture.md#à-faire-avant-toute-mise-en-production).

## Décisions à prendre

| Question                                                     | Aujourd'hui                           |
| ------------------------------------------------------------ | ------------------------------------- |
| Comment prouver l'identité à la remise d'un document ?       | L'opérateur atteste l'avoir vérifiée  |
| Combien de temps garder un dossier déposé ?                  | Jamais supprimé, durée légale à fixer |
| Combien de temps garder un dossier sauvegardé ?              | 30 jours                              |
| Le `super_admin` doit-il voir les dossiers des citoyens ?    | Non                                   |
| Suffit-il que l'agent retire ses commandes, sans signature ? | Oui, par requête authentifiée         |
| À partir de quelle confiance une lecture est-elle signalée ? | En dessous de 80 %, à régler          |
| Qui relit les textes en wolof ?                              | Seul le mot d'accueil, non relu       |

Les choix techniques déjà arrêtés sont dans [decisions](decisions/).
