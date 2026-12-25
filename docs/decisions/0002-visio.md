# 0002 : LiveKit en développement, OpenVidu en production

**Statut** : accepté le 24 décembre 2026, à confirmer par un essai d'OpenVidu avant la production

## Contexte

La visio doit être open source, hébergeable au Sénégal et intégrée aux interfaces, sans application
externe. Le cahier des charges cite Jitsi Meet et LiveKit.

## Décision

- Développement : le serveur LiveKit, dans un seul conteneur (profil `video`).
- Production : OpenVidu, compatible avec l'API de LiveKit, le moment venu.
- Jitsi Meet est écarté : c'est une application complète, plus difficile à intégrer dans une
  interface sur mesure.

## Conséquences

- Le code métier n'utilisera que l'API et les SDK LiveKit, sans fonction propre à OpenVidu.
- Les jetons d'accès aux salles seront émis par l'API, jamais par un frontend.
- La visio exige HTTPS hors de `localhost`, et l'ouverture de ports UDP.
- À vérifier avec OpenVidu : édition et licence retenues, reconnexion sur réseau instable, transfert
  d'opérateur, consommation par session.
- L'API signe les jetons et appelle RoomService elle-même, sans le SDK serveur : cinq appels simples
  ne justifient pas une dépendance de plus. Aucun écran de visio n'existe encore.
