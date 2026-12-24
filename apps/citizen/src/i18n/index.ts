import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.json';
import fr from './fr.json';
import wo from './wo.json';

export const LANGUAGES = [
  { code: 'fr', label: 'Français' },
  { code: 'wo', label: 'Wolof' },
  { code: 'en', label: 'English' },
] as const;

export const i18n = i18next.createInstance();

void i18n.use(initReactI18next).init({
  lng: 'fr',
  // Un texte non traduit s'affiche en français.
  fallbackLng: 'fr',
  resources: { fr: { translation: fr }, wo: { translation: wo }, en: { translation: en } },
  interpolation: { escapeValue: false },
});

i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language;
});
