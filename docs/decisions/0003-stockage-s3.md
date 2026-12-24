# 0003 : SeaweedFS pour le stockage S3

**Statut** : accepté le 24 décembre 2026

## Contexte

Les pièces justificatives demandent un stockage compatible S3, open source, maintenu et hébergeable
localement. Le dépôt communautaire de MinIO est archivé depuis avril 2026.

| Solution  | Licence    | Constat                                                    |
| --------- | ---------- | ---------------------------------------------------------- |
| SeaweedFS | Apache 2.0 | Actif, mûr, adapté aux nombreux petits fichiers            |
| RustFS    | Apache 2.0 | Actif et proche de MinIO, mais encore jeune                |
| Garage    | AGPL 3.0   | Pensé pour des sites répartis ; licence plus contraignante |
| Ceph      | LGPL       | Trop lourd pour un premier déploiement                     |

## Décision

SeaweedFS 4.59. L'API n'utilise que le protocole S3 standard : changer de solution reste possible.

## Conséquences

- La télémétrie, active par défaut, est désactivée.
- Seule l'API S3, authentifiée, écoute sur le réseau. Les autres ports restent dans le conteneur.
- Le déploiement actuel est sur un seul nœud, sans réplication : les sauvegardes sont à définir.
