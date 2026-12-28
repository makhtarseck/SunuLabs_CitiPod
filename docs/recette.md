# Cahier de test de CitiPod

Situation au 26 décembre 2026, lots B1 à B9 et E1 à E6.

Ce document permet de vérifier à la main tout ce qui est fait, écran par écran. Chaque test dit quoi faire
et ce qui doit se passer. Notez OK ou KO dans la dernière colonne.

- **Une vérification rapide** (30 minutes environ) : la partie 1 seulement.
- **Une recette complète** (une demi-journée environ) : toutes les parties, dans l'ordre. Certains tests
  utilisent ce qu'un test précédent a créé ; c'est alors indiqué.

## Avant de commencer

### Démarrer

```sh
git switch feat/ecrans-supervision   # ou main, une fois le lot E6 mergé
make setup
make dev
make verify      # doit afficher OK partout
make accounts    # affiche le mot de passe commun aux comptes de test
```

| Écran             | Adresse                       | Qui s'en sert                        |
| ----------------- | ----------------------------- | ------------------------------------ |
| Borne             | http://citoyen.localhost:8080 | Le citoyen, sans connexion           |
| Console opérateur | http://console.localhost:8080 | L'opérateur, le superviseur          |
| Back-office       | http://admin.localhost:8080   | L'administration, l'équipe technique |

### Comptes de test

| Compte               | Nom affiché   | Rôle et périmètre                                     |
| -------------------- | ------------- | ----------------------------------------------------- |
| `operator`           | Mariama Démo  | Opératrice de l'État civil                            |
| `operator_mutualise` | Ousmane Démo  | Opérateur commun : casier judiciaire et aide générale |
| `supervisor`         | Fatou Démo    | Supervise l'extrait de naissance                      |
| `agency_admin`       | Ibrahima Démo | Administre l'État civil                               |
| `technician`         | Cheikh Démo   | Équipe technique                                      |
| `super_admin`        | Awa Démo      | Gère toute la plateforme                              |

### Ouvrir plusieurs comptes à la fois

La connexion est commune à la console et au back-office : dans un même navigateur, on ne peut être
qu'une seule personne. Préparez donc trois espaces séparés, par exemple :

1. une fenêtre normale pour la borne et l'opérateur ;
2. une fenêtre privée pour l'administration ;
3. un autre navigateur pour un second opérateur.

Autorisez la caméra et le micro à la borne et à la console. Mettez un casque ou coupez le son d'un côté,
sinon l'appel siffle.

La lecture d'une pièce et la voix sont réelles. La borne lit une question à voix haute seulement si
[quelqu'un l'a enregistrée](../services/voice/recordings/README.md).

### Ce qui est simulé

- **Scanner, caméra de la borne et imprimante** (sauf si vous avez [branché de vrais appareils](installation.md#4-brancher-une-vraie-imprimante-et-un-vrai-scanner)) : la pièce et la photo sont des images fictives, rien ne
  sort sur papier.
- **Administration connectée** (casier judiciaire) : elle accepte tout et délivre un spécimen en une
  vingtaine de secondes.

N'utilisez que des informations inventées.

## 1. Vérification rapide : une démarche complète

Comptes : `operator` à la console, `agency_admin` au back-office.

| N°   | À faire                                                                                             | Résultat attendu                                                                                                                    | OK / KO |
| ---- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1.1  | Console : se connecter, cliquer sur « Prendre des demandes »                                        | La disponibilité passe de « En pause » à « En service »                                                                             |         |
| 1.2  | Borne : « État civil », « Extrait de naissance », puis « Continuer avec un opérateur »              | La borne dit qu'un opérateur va répondre ; la console sonne et affiche « Nouvelle demande »                                         |         |
| 1.3  | Console : « Répondre »                                                                              | L'appel s'ouvre des deux côtés, avec l'image et le son                                                                              |         |
| 1.4  | Console : « Ouvrir » la « Demande d'extrait de naissance »                                          | Le formulaire s'affiche à la borne ; la console voit « Le citoyen remplit »                                                         |         |
| 1.5  | Borne : remplir le nom, les prénoms, la date de naissance et le motif, puis cocher la certification | Chaque réponse apparaît à la console en une seconde environ                                                                         |         |
| 1.6  | Console : « Numériser » la pièce d'identité                                                         | La borne demande de poser le document, puis la pièce est « Reçue » des deux côtés                                                   |         |
| 1.7  | Console : « Vérifier le dossier », puis « Demander l'accord du citoyen »                            | La borne affiche « Vérifiez vos informations » ; « Transmettre le dossier » reste grisé à la console                                |         |
| 1.8  | Borne : « Tout est exact, je donne mon accord »                                                     | La console affiche « Le citoyen a donné son accord »                                                                                |         |
| 1.9  | Console : « Transmettre le dossier ». **Noter le numéro CP-…**                                      | Les deux écrans affichent le même numéro de dossier                                                                                 |         |
| 1.10 | Console : « Imprimer le récépissé »                                                                 | « Imprimé » à la console ; la borne invite à prendre ses feuilles                                                                   |         |
| 1.11 | Console : « Terminer », puis confirmer                                                              | La borne remercie, puis revient seule à l'accueil en 8 secondes. Aucune donnée ne reste affichée                                    |         |
| 1.12 | Back-office : « Dossiers », ouvrir le numéro noté                                                   | Les réponses, la pièce et le récépissé se consultent                                                                                |         |
| 1.13 | Back-office : « Accepter », puis « Ajouter le document à remettre » (un PDF quelconque)             | Le dossier passe à « Accepté », puis à « Document disponible »                                                                      |         |
| 1.14 | Refaire 1.2 et 1.3. Console : saisir le numéro dans « Dossier existant », puis « Rechercher »       | L'état « Document disponible » s'affiche ; « Remettre le document » reste grisé tant que l'identité n'est pas attestée              |         |
| 1.15 | Console : cocher l'attestation d'identité, puis « Remettre le document »                            | La borne affiche « Votre document est prêt » ; « Lire mon document » ouvre le PDF ajouté en 1.13                                    |         |
| 1.16 | Console : « Imprimer le document », puis « Terminer »                                               | L'impression est signalée des deux côtés et la borne redevient libre                                                                |         |
| 1.17 | Refaire 1.2 à 1.9. Console : « Imprimer le récépissé ». Borne : « Clôturer la session »             | Pendant l'impression, « Terminer » reste grisé et la borne dit d'attendre les feuilles                                              |         |
| 1.18 | Borne : une fois l'impression finie, « Terminer »                                                   | La borne remercie et n'affiche plus rien du dossier. La console indique « La session est terminée » et l'opérateur reste en service |         |

## 2. Borne : accueil et attente

| N°  | À faire                                                                                                         | Résultat attendu                                                                                                      | OK / KO |
| --- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------- |
| 2.1 | Ouvrir la borne                                                                                                 | L'accueil est en français ; le pied de page indique « Connecté »                                                      |         |
| 2.2 | Toucher « English », puis « Wolof »                                                                             | Tout passe en anglais. En wolof, seul le mot d'accueil est traduit, le reste est en français                          |         |
| 2.3 | En anglais, ouvrir une famille de services, puis ne plus rien toucher pendant 90 secondes                       | La borne revient à l'accueil, en français                                                                             |         |
| 2.4 | Mettre tous les opérateurs en pause, puis demander un extrait de naissance                                      | La place dans la file s'affiche, avec « Aucun opérateur n'est en service pour le moment »                             |         |
| 2.5 | Toucher « Annuler et choisir un autre service »                                                                 | Retour au choix du service ; la demande disparaît de la file à la console                                             |         |
| 2.6 | `operator_mutualise` prend des demandes ; à la borne, toucher « Besoin d'aide ? »                               | La console de l'opérateur mutualisé reçoit une « Assistance générale », sans service précisé                          |         |
| 2.7 | Terminer. Seul `operator` prend des demandes. À la borne, passer en anglais et demander un extrait de naissance | L'opératrice ne parle pas anglais : la demande attend 2 minutes, puis lui est proposée pour ne pas bloquer le citoyen |         |

## 3. Console : appel, transfert et invitation

Comptes : `operator` et `operator_mutualise`, dans deux navigateurs.

Le test 3.7 demande un second opérateur habilité pour l'extrait de naissance : créez-le d'abord avec les
tests 7.9 et 7.10. `operator_mutualise` peut être invité, mais ne peut pas reprendre ce service, réservé à
l'État civil.

| N°   | À faire                                                                                                               | Résultat attendu                                                                                            | OK / KO |
| ---- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------- |
| 3.1  | Un seul opérateur en service reçoit une demande et clique sur « Refuser et passer en pause »                          | Il passe « En pause » ; la demande reste dans la file et la borne continue d'attendre                       |         |
| 3.2  | Reprendre des demandes, faire une nouvelle demande à la borne et la laisser sonner 30 secondes sans répondre          | L'opérateur passe « En pause » tout seul ; la demande revient dans la file et la borne continue d'attendre  |         |
| 3.3  | Reprendre des demandes, répondre, puis couper et rétablir le micro et la caméra                                       | L'autre côté voit et entend la différence                                                                   |         |
| 3.4  | Mettre le second opérateur en service. Le premier clique sur « Inviter » et choisit son collègue                      | Le collègue reçoit l'invitation ; après « Rejoindre », les trois personnes se voient                        |         |
| 3.5  | Ouvrir un formulaire pendant que le collègue est présent                                                              | Il voit les réponses et les pièces, sans pouvoir rien changer                                               |         |
| 3.6  | « Retirer » le collègue                                                                                               | Il quitte l'appel ; l'opérateur et le citoyen continuent                                                    |         |
| 3.7  | « Transférer » la session au second opérateur de l'extrait de naissance, en service                                   | Il reçoit la demande. Après « Répondre », il parle au citoyen ; « Continuer » rouvre le formulaire commencé |         |
| 3.8  | `operator_mutualise` répond à une demande de casier judiciaire, puis la transfère au service « Extrait de naissance » | `operator`, en service, reçoit la demande ; le citoyen reste en ligne                                       |         |
| 3.9  | Pendant un appel, ouvrir la console dans un second onglet                                                             | L'appel passe dans le nouvel onglet ; l'ancien propose « Reprendre ici »                                    |         |
| 3.10 | Borne : toucher « Fin » avant le dépôt, puis « Terminer »                                                             | La borne demande confirmation et prévient que rien ne sera transmis ; la session se ferme des deux côtés    |         |

## 4. Formulaire à deux

Pendant un appel pour un extrait de naissance, formulaire ouvert.

| N°  | À faire                                                                                                  | Résultat attendu                                                                                            | OK / KO |
| --- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------- |
| 4.1 | Console : « Prendre la main », puis écrire un nom                                                        | La borne affiche « L'opérateur remplit le formulaire pour vous » et montre la saisie                        |         |
| 4.2 | Console : regarder la certification, dans la liste de ce qui manque                                      | Elle est marquée « à cocher par le citoyen » : l'opérateur ne peut pas la donner à sa place                 |         |
| 4.3 | « Rendre la main ». Borne : choisir le motif « Autre »                                                   | Le champ « Précisez le motif » apparaît ; il disparaît avec un autre motif                                  |         |
| 4.4 | Borne : saisir une date de naissance dans le futur                                                       | « Cette date est dans le futur » ; la vérification est refusée                                              |         |
| 4.5 | Console : « Vérifier le dossier » alors qu'une réponse ou la pièce manque                                | L'étape est refusée ; la console liste ce qui manque                                                        |         |
| 4.6 | Console : « Voir » la pièce, puis « Retirer »                                                            | Elle s'ouvre dans la page, sans bouton pour l'enregistrer ; une fois retirée, elle est de nouveau à fournir |         |
| 4.7 | Aller jusqu'à l'accord du citoyen. Console : « Corriger », changer une réponse, puis redemander l'accord | L'ancien accord ne vaut plus : le citoyen doit le redonner                                                  |         |
| 4.8 | Sur un autre dossier, « Sauvegarder », **noter le numéro**, puis terminer la session                     | La borne et la console affichent le numéro et le délai de 30 jours                                          |         |
| 4.9 | Nouvelle session pour le même service : chercher ce numéro, puis « Reprendre ce dossier »                | Les réponses et les pièces sont de retour                                                                   |         |

## 5. Photo, lecture d'une pièce et voix

La photo demande un formulaire qui en contient une. Créez-le d'abord avec le test 7.3, puis ouvrez-le pendant
l'appel. Les tests 5.4 à 5.15 fonctionnent aussi avec la « Demande d'extrait de naissance ».

| N°   | À faire                                                                                                                           | Résultat attendu                                                                                                                            | OK / KO |
| ---- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 5.1  | Console : « Prendre la photo ». Borne : « Je refuse »                                                                             | Aucune photo n'est prise ; la console affiche « Le citoyen a refusé la photo »                                                              |         |
| 5.2  | Recommencer. Borne : « J'accepte la photo », puis « Voir ma photo »                                                               | Une image simulée s'affiche. Ce que le citoyen avait saisi est toujours là                                                                  |         |
| 5.3  | Demander une photo et ne pas répondre pendant 2 minutes                                                                           | La demande expire ; la console affiche « Pas de réponse à temps »                                                                           |         |
| 5.4  | Borne : saisir seulement le nom « Sarr ». Console : « Numériser », « Lire », « Lire la pièce »                                    | Les prénoms et la date de la pièce fictive sont proposés. Le nom « Sarr » est gardé et la différence est signalée                           |         |
| 5.5  | Console : « Vérifier le dossier » sans rien confirmer                                                                             | Refusé : des réponses sont encore « à confirmer »                                                                                           |         |
| 5.6  | Borne : confirmer les prénoms avec « C'est exact », corriger la date                                                              | Une fois tout traité, le rappel disparaît                                                                                                   |         |
| 5.7  | Console : « Activer » la saisie vocale. Borne : « Parler » sous le téléphone, dire « 77 123 45 67 », puis « J'ai fini de parler » | En 5 secondes environ, la borne affiche ce qu'elle a « Compris » et remplit le numéro, à confirmer                                          |         |
| 5.8  | Borne : « Tout dire d'un coup », puis « Je m'appelle Awa Ndiaye, je suis née le 3 mars 1990 à Kaolack »                           | Seules les réponses encore vides sont proposées ; les autres ne changent pas                                                                |         |
| 5.9  | Console : « Couper » la saisie vocale                                                                                             | Les boutons « Parler » disparaissent de la borne                                                                                            |         |
| 5.10 | Retirer la pièce. Console : « Demander une photo ». Borne : « Ouvrir la caméra »                                                  | Un cadre s'affiche sur l'image. La console n'a plus l'image du citoyen, mais garde le son                                                   |         |
| 5.11 | Borne : placer un document **fictif**, « Prendre la photo », « Recommencer », puis « Envoyer cette photo »                        | Compte à rebours de 3 secondes. Rien n'arrive à la console avant l'envoi ; la pièce passe ensuite à « Reçue » et l'image du citoyen revient |         |
| 5.12 | Console : « Lire », puis « Lire la pièce »                                                                                        | Les réponses lisibles sont proposées, à confirmer                                                                                           |         |
| 5.13 | Retirer la pièce, redemander une photo. Borne : « Je refuse »                                                                     | « Le citoyen a refusé la photo » ; le formulaire revient avec la saisie intacte                                                             |         |
| 5.14 | Borne : « Parler » sous la date, dire « bonjour » ou se taire                                                                     | « Je n'ai pas compris » ; rien n'est rempli                                                                                                 |         |
| 5.15 | Nouvelle session en **wolof** : répondre en wolof à la date, au motif et au nombre d'exemplaires                                  | Noter ce qui est compris. Tout est « À vérifier »                                                                                           |         |

## 6. Traitement des dossiers

Compte : `agency_admin`, sauf indication. Il faut quelques dossiers d'extrait de naissance déposés.

| N°  | À faire                                                                                                                                                 | Résultat attendu                                                                                     | OK / KO |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------- |
| 6.1 | Ouvrir « Dossiers »                                                                                                                                     | La liste n'affiche aucun nom de citoyen ; dans « À traiter », le plus ancien est en premier          |         |
| 6.2 | Chercher un dossier par son numéro                                                                                                                      | Seul ce dossier s'affiche                                                                            |         |
| 6.3 | Ouvrir un dossier, cliquer sur « Prendre en charge »                                                                                                    | Il passe « En traitement ». L'historique montre l'étape et, dans « Consultations », qui l'a ouvert   |         |
| 6.4 | « Refuser » sans motif, puis avec un motif                                                                                                              | Impossible sans motif. Avec un motif, le dossier est « Refusé » et ne peut plus être accepté         |         |
| 6.5 | Pendant un appel, chercher ce numéro à la console                                                                                                       | L'état et le motif s'affichent, sans action possible                                                 |         |
| 6.6 | Accepter un autre dossier, y ajouter un PDF, puis le remplacer par un autre                                                                             | « Document disponible » ; seul le dernier PDF est conservé                                           |         |
| 6.7 | « Clore » un dossier refusé ou un dossier dont le document est disponible                                                                               | Il passe dans « Clos » et ne change plus                                                             |         |
| 6.8 | Se connecter avec `supervisor`                                                                                                                          | Il voit les mêmes dossiers et peut décider, mais seul l'administrateur ajoute le document à remettre |         |
| 6.9 | Déposer un casier judiciaire avec `operator_mutualise`, attendre 30 secondes, puis chercher son numéro lors d'une nouvelle session de casier judiciaire | « Document disponible » sans intervention humaine. Après attestation, la borne ouvre un « Spécimen » |         |

## 7. Réglages d'une administration

Compte : `agency_admin`. Ajoutez un repère à vos noms, comme vos initiales, pour les retrouver.

| N°   | À faire                                                                                                                                                 | Résultat attendu                                                                                                        | OK / KO |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------- |
| 7.1  | « Services » : ajouter « Acte de mariage », famille État civil, avec un justificatif                                                                    | Il est créé « Masqué » ; la page prévient qu'aucun formulaire n'est en service et la borne ne le montre pas             |         |
| 7.2  | Depuis ce service, créer un formulaire. Ajouter un « Choix unique », puis un « Texte court » affiché seulement pour l'un des choix. Ouvrir l'« Aperçu » | Le texte apparaît seulement avec le bon choix                                                                           |         |
| 7.3  | Dans « Formulaires », créer un second formulaire pour « Extrait de naissance », avec un « Texte court » et une « Photo ». Enregistrer, puis « Publier » | « Version 1 en service » ; il est proposé à l'opérateur lors du prochain appel                                          |         |
| 7.4  | Changer un libellé, puis cliquer sur un autre menu                                                                                                      | L'écran demande confirmation avant de perdre la saisie                                                                  |         |
| 7.5  | Vider le libellé français d'un champ                                                                                                                    | L'éditeur dit ce qui est à corriger ; enregistrer et publier sont impossibles                                           |         |
| 7.6  | Enregistrer un nouveau brouillon, sans publier                                                                                                          | L'opérateur ouvre toujours la version en service. Après publication, il obtient la nouvelle                             |         |
| 7.7  | « Versions » : reprendre la version 1                                                                                                                   | Son contenu revient dans l'éditeur ; rien ne change sur les bornes avant la publication                                 |         |
| 7.8  | Publier le formulaire du test 7.2, puis cocher « Proposer ce service sur les bornes » dans le service                                                   | Le service devient « Proposé » et apparaît à la borne, avec son justificatif                                            |         |
| 7.9  | « Comptes » : créer un opérateur, puis lui ajouter le service « Extrait de naissance »                                                                  | Le mot de passe provisoire s'affiche une seule fois. Sans service, la page dit que la personne ne reçoit aucune demande |         |
| 7.10 | Se connecter à la console avec ce compte, dans un autre navigateur                                                                                      | Un nouveau mot de passe est demandé, puis la console s'ouvre                                                            |         |
| 7.11 | « Suspendre » ce compte                                                                                                                                 | La personne est déconnectée et ne peut plus entrer, jusqu'à « Réactiver »                                               |         |
| 7.12 | Ouvrir son propre compte (Ibrahima Démo)                                                                                                                | Consultation seulement : un collègue doit modifier ses droits                                                           |         |
| 7.13 | « Files d'attente » : fermer la file « Extrait de naissance », essayer à la borne, puis la rouvrir                                                      | La borne n'accepte plus de nouvelle demande pour ce service, puis l'accepte de nouveau                                  |         |
| 7.14 | Dans un service, cocher « Un responsable valide chaque dossier avant son traitement », puis y déposer un dossier                                        | Le dossier arrive « À valider » ; « Valider le dépôt » l'envoie au traitement. **Décochez ensuite cette option**        |         |

## 8. Gestion de la plateforme

Compte : `super_admin`.

| N°  | À faire                                                                                                  | Résultat attendu                                                                                                                                                                                                         | OK / KO |
| --- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| 8.1 | Regarder le menu                                                                                         | « Dossiers » n'y est pas : les données des citoyens lui sont fermées                                                                                                                                                     |         |
| 8.2 | « Administrations » : en ajouter une, puis choisir « Simulation (démonstration) » comme système connecté | Elle apparaît dans la liste ; un second ajout avec le même nom est refusé                                                                                                                                                |         |
| 8.3 | « Centres et bornes » : créer un centre, puis enregistrer une borne dans ce centre                       | L'identifiant et le secret s'affichent une seule fois. La borne est « Jamais connectée »                                                                                                                                 |         |
| 8.4 | Sur cette nouvelle borne : renouveler le secret, puis désactiver et réactiver                            | Chaque action sensible demande confirmation ; un nouveau secret s'affiche                                                                                                                                                |         |
| 8.5 | Sur cette nouvelle borne : ajouter, puis retirer un périphérique                                         | La liste se met à jour                                                                                                                                                                                                   |         |
| 8.6 | « Comptes » : créer un administrateur d'agence pour « Justice (démo) », puis se connecter avec lui       | Il ne voit que la Justice : les dossiers de casier judiciaire (faire 6.9 avant), avec leur « Référence interne », et aucun de l'État civil. « Suivi automatique » s'affiche seulement pendant les secondes de traitement |         |

## 9. Supervision et maintenance

| N°  | À faire                                                                               | Résultat attendu                                                                                                       | OK / KO |
| --- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------- |
| 9.1 | `technician` : se connecter au back-office                                            | Il arrive sur « Supervision » : DEMO-BORNE-01 est « En ligne », les 8 services sont « Disponible »                     |         |
| 9.2 | Ouvrir DEMO-BORNE-01, « Mettre en maintenance »                                       | La borne affiche aussitôt « Borne en maintenance »                                                                     |         |
| 9.3 | « Terminer la maintenance »                                                           | La borne revient seule à l'accueil ; elle repasse « En ligne » en moins de 30 secondes au back-office                  |         |
| 9.4 | Remettre en maintenance pendant un appel                                              | L'appel continue. L'écran de maintenance n'apparaît qu'après la fin de la session. **Terminez ensuite la maintenance** |         |
| 9.5 | `agency_admin` : ouvrir « Supervision » pendant qu'un citoyen attend                  | « Citoyens en attente » passe à 1 en 15 secondes au plus. Ni les bornes ni les services techniques ne sont visibles    |         |
| 9.6 | Changer la période et le service, survoler le graphique, ouvrir « Voir les chiffres » | Les nombres, le graphique et les tableaux suivent les filtres ; sur 90 jours, il y a une colonne par semaine           |         |
| 9.7 | « Choisir les dates » avec un début après la fin, puis avec plus d'un an              | Un message explique quoi corriger                                                                                      |         |
| 9.8 | `supervisor` : se connecter à la console                                              | Il arrive sur les files de ses services : attente et opérateurs libres. Il n'a pas de poste d'opérateur                |         |

## 10. Pannes et reprises

À faire sur votre machine de développement seulement. Rallumez chaque service arrêté avant de continuer.

| N°   | À faire                                                                | Résultat attendu                                                                                                                         | OK / KO |
| ---- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 10.1 | Pendant une saisie, recharger la page de la borne                      | La borne retrouve l'appel et le formulaire                                                                                               |         |
| 10.2 | Pendant une saisie, fermer l'onglet de la borne et attendre une minute | La console prévient que « La borne a perdu la connexion »                                                                                |         |
| 10.3 | Rouvrir la borne                                                       | Le dossier reste caché à la borne. La console demande « Est-ce toujours la même personne ? » ; après « Oui, reprendre », il revient      |         |
| 10.4 | `docker stop citipod-ocr-1`, puis lire une pièce                       | Un message dit que la lecture est indisponible ; la saisie à la main continue. La supervision indique « En panne »                       |         |
| 10.5 | `docker start citipod-ocr-1`                                           | La lecture refonctionne sans recharger la page                                                                                           |         |
| 10.6 | `docker stop citipod-device-agent-1`, puis attendre une minute         | La console affiche les périphériques « Sans réponse » et ne permet plus de numériser. `docker start citipod-device-agent-1` les rétablit |         |
| 10.7 | `docker stop citipod-api-1`, puis recharger la borne                   | « Borne momentanément indisponible ». Après `docker start citipod-api-1`, l'accueil revient seul                                         |         |

## 11. Droits d'accès

| N°   | À faire                                                                  | Résultat attendu                            | OK / KO |
| ---- | ------------------------------------------------------------------------ | ------------------------------------------- | ------- |
| 11.1 | Ouvrir le back-office avec `operator`                                    | Accès refusé                                |         |
| 11.2 | Ouvrir la console avec `agency_admin`, puis avec `technician`            | Accès refusé                                |         |
| 11.3 | Avec `technician`, saisir l'adresse http://admin.localhost:8080/dossiers | Accès refusé, même en passant par l'adresse |         |
| 11.4 | Avec `supervisor`, saisir l'adresse http://admin.localhost:8080/comptes  | Accès refusé                                |         |
| 11.5 | Ouvrir http://api.localhost:8080/v1/access/me sans être connecté         | Une erreur 401, sans aucune donnée          |         |

## 12. Tests automatiques

Ils complètent les tests à la main, surtout pour ce qui ne se voit pas à l'écran : séparation des données
entre administrations, double dépôt, administration connectée en panne.

| N°   | Commande                | Ce qu'elle vérifie                                                                        | OK / KO |
| ---- | ----------------------- | ----------------------------------------------------------------------------------------- | ------- |
| 12.1 | `make verify`           | La pile est démarrée : adresses, connexion, rôles, temps réel                             |         |
| 12.2 | `make test`             | Code, écrans et services Python                                                           |         |
| 12.3 | `make test-integration` | Règles de l'API avec une vraie base de données, jetable                                   |         |
| 12.4 | `make e2e`              | Huit scénarios métier. Fermez la borne et la console avant ; il crée des données fictives |         |

## Ce qui n'est pas à tester

- **Hors du premier périmètre** : paiement, empreinte digitale, envoi de SMS.
- **Pas encore fait** : impression lancée par le
  citoyen, suivi d'un dossier sans opérateur, consultation des journaux. La liste complète est dans
  [Écrans](ecrans.md).
- **À prévoir avec le vrai matériel** : scanner, caméra, imprimante, lecture, voix de vrais usagers,
  appel entre deux lieux différents, nombreux appels en même temps.

## Signaler un défaut

Pour chaque KO, notez :

1. le numéro du test, l'heure et le compte utilisé ;
2. ce que vous avez vu, avec une capture d'écran ;
3. si le défaut revient en recommençant.

L'équipe technique retrouve la cause avec `make logs s=api`. Pour repartir de données neuves, `make reset`
efface **toutes** les données locales, puis `make dev` recrée les comptes de test.

## Bilan

Testé par, le :

| Partie                            | Tests | OK  | KO  | Remarques |
| --------------------------------- | ----- | --- | --- | --------- |
| 1. Démarche complète              | 18    |     |     |           |
| 2. Borne : accueil et attente     | 7     |     |     |           |
| 3. Appel, transfert et invitation | 10    |     |     |           |
| 4. Formulaire à deux              | 9     |     |     |           |
| 5. Photo, lecture et voix         | 15    |     |     |           |
| 6. Traitement des dossiers        | 9     |     |     |           |
| 7. Réglages d'une administration  | 14    |     |     |           |
| 8. Gestion de la plateforme       | 6     |     |     |           |
| 9. Supervision et maintenance     | 8     |     |     |           |
| 10. Pannes et reprises            | 7     |     |     |           |
| 11. Droits d'accès                | 5     |     |     |           |
| 12. Tests automatiques            | 4     |     |     |           |
