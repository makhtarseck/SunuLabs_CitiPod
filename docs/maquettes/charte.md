---
name: "CitiPod — Guichet Administratif Numérique de Proximité"
description: "Système de design civique et accessible pour les bornes interactives CitiPod de SunuCorp au Sénégal, alliant clarté institutionnelle, repères visuels forts et accessibilité tactile."
---

## Overview

CitiPod est un guichet administratif numérique de proximité permettant à tout citoyen sénégalais d'effectuer ses démarches à distance en visioconférence avec un opérateur. L'interface adopte un style **Moderne, Civique et Accessible** : des contrastes nets, des cartes tactiles généreuses aux icônes colorées immédiatement identifiables, une hiérarchie guidée étape par étape et un ancrage visuel sénégalais (vert forêt profond et jaune or). L'objectif est de rassurer les utilisateurs peu familiers avec le numérique grâce à une lecture immédiate, des libellés simples et des retours d'état explicites.

## Colors

La palette s'appuie sur le vert institutionnel **SunuCorp / Sénégal** (`#064E29` / `#003519`) pour l'en-tête, les actions principales et la progression active, relevé par le jaune or (`#FACC15`) en accent identitaire. Les surfaces claires (`#F6F9F7` et `#FFFFFF`) garantissent une lisibilité maximale sur borne tactile en environnement public. Les badges de catégories de services utilisent des teintes pastel douces associées à des icônes saturées et contrastées.

```yaml
colors:
  accent-gold: "#FACC15"
  on-accent-gold: "#191C19"
  success: "#15803D"
  on-success: "#FFFFFF"
  success-container: "#E6F4EA"
  on-success-container: "#064E29"
  warning: "#B45309"
  on-warning: "#FFFFFF"
  warning-container: "#FEF3C7"
  on-warning-container: "#78350F"
  badge-indigo-bg: "#E8E8FF"
  badge-indigo-fg: "#3730A3"
  badge-green-bg: "#DCFCE7"
  badge-green-fg: "#15803D"
  badge-amber-bg: "#FEF3C7"
  badge-amber-fg: "#B45309"
  badge-blue-bg: "#E0F2FE"
  badge-blue-fg: "#0369A1"
  badge-pink-bg: "#FCE7F3"
  badge-pink-fg: "#BE185D"
  badge-purple-bg: "#F3E8FF"
  badge-purple-fg: "#7E22CE"
  badge-orange-bg: "#FFEDD5"
  badge-orange-fg: "#C2410C"
  badge-cyan-bg: "#E0F2FE"
  badge-cyan-fg: "#0284C7"
  light:
    primary: "#064E29"
    on-primary: "#FFFFFF"
    primary-container: "#003519"
    on-primary-container: "#FFFFFF"
    secondary: "#4C6451"
    on-secondary: "#FFFFFF"
    secondary-container: "#CEEAD1"
    on-secondary-container: "#064E29"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#93000A"
    background: "#F6F9F7"
    on-background: "#191C19"
    surface: "#F6F9F7"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#EFF4F0"
    surface-container: "#E6EFE9"
    surface-container-high: "#DCE5DA"
    on-surface: "#191C19"
    on-surface-variant: "#404941"
    outline: "#707970"
    outline-variant: "#C0C9BF"
```

## Typography

L'interface associe **Poppins** pour les titres, libellés de cartes et boutons d'action (géométrique, chaleureux et très lisible à distance sur borne) à **PT Sans** pour les descriptions, champs de formulaire et indications secondaires. **Red Hat Mono** est réservé aux horodatages et compteurs tabulaires.

```yaml
typography:
  display-lg:
    fontFamily: "Poppins"
    fontSize: 34px
    fontWeight: 700
    lineHeight: 42px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Poppins"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Poppins"
    fontSize: 26px
    fontWeight: 700
    lineHeight: 32px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Poppins"
    fontSize: 20px
    fontWeight: 700
    lineHeight: 26px
    letterSpacing: 0px
  title-md:
    fontFamily: "Poppins"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "PT Sans"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: "PT Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "PT Sans"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Poppins"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Poppins"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0px
  label-sm:
    fontFamily: "Poppins"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-md:
    fontFamily: "Red Hat Mono"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
```

## Layout & Spacing

Les écrans sont conçus pour une borne tactile en mode portrait (`768x1024`), structurés sur une grille à 2 colonnes pour les catalogues de services et démarches, et une grille asymétrique (38 % / 62 %) pour la console de traitement en visioconférence. Le rythme d'espacement suit un multiple strict de `4px` / `8px`.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 24px
```

## Elevation & Depth

La hiérarchie visuelle repose sur des cartes blanches (`surface-container-lowest`) posées sur un fond vert-gris très doux (`surface`), accompagnées d'ombres portées légères et diffuses ainsi que de bordures subtiles (`outline-variant`). Les éléments sélectionnés ou actifs utilisent une bordure verte franche (`2px`) et une teinte de fond `success-container`.

## Shapes

Les rayons d'angles sont généreux et accueillants pour encourager l'interaction tactile : `12px` pour les champs et badges d'icônes, `16px` pour les cartes de services et panneaux d'information, et `9999px` pour les sélecteurs de langue, étapes et boutons d'action principaux.

```yaml
rounded:
  sm: 8px
  DEFAULT: 12px
  md: 14px
  lg: 16px
  xl: 20px
  full: 9999px
```

## Motion & Micro-interaction

Les transitions sont rapides et franches afin de donner un retour tactile immédiat sur borne. Aucun effet décoratif continu n'est utilisé, à l'exception de l'indicateur de recherche d'opérateur en file d'attente.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

Le ton est **direct, bienveillant et rassurant**, adapté à tous les citoyens quel que soit leur niveau de maîtrise informatique.
- **Casse** : phrase case sur l'ensemble des titres, libellés de cartes et boutons.
- **Actions** : verbes d'action explicites (`Continuer avec un opérateur`, `Valider et continuer`, `Annuler et choisir un autre service`).
- **Multilinguisme** : français par défaut, avec bascule visible vers le wolof et l'anglais.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
