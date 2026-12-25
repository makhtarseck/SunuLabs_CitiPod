# Avancement de CitiPod

Situation au 25 décembre 2026.

## En bref

- **Le backend d'une démarche complète fonctionne**, de l'arrivée du citoyen à la remise du
  document délivré par l'administration.
  Des scénarios automatiques le vérifient sur une pile Docker complète, sans passer par les écrans.
- **Les écrans sont commencés.** Leur base est prête : charte, langues, accès à l'API et temps réel.
  Les écrans métier suivent, à partir des [maquettes](ecrans.md).
- **Les périphériques, l'OCR, la voix et l'administration connectée sont simulés.** Rien n'a encore été
  essayé sur une vraie borne ni avec une vraie administration.
- **Les neuf lots de backend sont terminés.** La suite, ce sont les écrans.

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
| B9 Connecteurs et supervision  | Terminé, PR à ouvrir | à ouvrir |
| E1 Base commune des écrans     | Terminé, PR à ouvrir | à ouvrir |
| E2 à E6 Écrans métier          | À faire              |          |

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
l'opérateur et n'est jamais enregistrée. Les moteurs sont simulés et interchangeables.

**B9 Connecteurs et supervision.** Un dossier déposé est transmis à l'administration connectée, avec de
nouvelles tentatives en cas de panne, et son statut suit celui de l'administration. Le document
délivré est remis et imprimé à la borne. L'équipe technique voit l'état des services et des bornes ;
chaque administration voit son activité et ses statistiques. Le connecteur fourni est simulé.

**E1 Base commune des écrans.** Les trois applications partagent la même charte et les mêmes
composants, vérifiés par un outil d'accessibilité. Elles suivent les changements en direct et se
reconnectent seules après une coupure. La borne reçoit son identité de l'agent installé sur la même
machine. Aucune police ni icône ne vient d'un site extérieur.

Le fonctionnement détaillé est dans [Architecture](architecture.md).

## Vérifications

Dernière exécution sur le code du lot B9, le 25 décembre 2026 :

| Contrôle                                                      | Résultat     |
| ------------------------------------------------------------- | ------------ |
| Format, lint, types et tests unitaires                        | Réussi       |
| Tests d'intégration avec PostgreSQL                           | 132 sur 132  |
| Tests du Device Agent                                         | 26 sur 26    |
| Tests des services OCR et voix                                | 20 sur 20    |
| Scénarios métier sur une pile neuve, de B2 à B9               | Tous réussis |
| Reconnexion de l'agent après une coupure (vérifiée au lot B7) | Réussie      |
| Recherche de jetons, secrets et valeurs saisies dans les logs | Aucun trouvé |

Aucun test de charge ni audit de sécurité externe n'a été fait.

## Ce qui reste à faire

- **Écrans métier**, lots E2 à E6, puis les écarts notés dans [Écrans](ecrans.md).
- **Connecteurs réels**, un par administration, selon ce que chacune propose.
- **Alertes et notifications** : rien ne prévient l'équipe technique d'une panne, ni le citoyen que son
  document est prêt.
- **Avant la production** : vrais pilotes de périphériques, vrais moteurs d'OCR et de voix, OpenVidu, sauvegardes, certificats,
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
| Qui relit les textes en wolof ?                              | Seul l'accueil est traduit, non relu  |

Les choix techniques déjà arrêtés sont dans [decisions](decisions/).
