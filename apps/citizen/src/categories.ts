import type { IconName, Tone } from '@citipod/ui';

/** Présentation des familles de services de la charte. Le code vient du catalogue. */
const CATEGORIES: Record<string, { icon: IconName; tone: Tone }> = {
  'etat-civil': { icon: 'description', tone: 'indigo' },
  identite: { icon: 'badge', tone: 'green' },
  justice: { icon: 'balance', tone: 'amber' },
  impots: { icon: 'account_balance', tone: 'blue' },
  education: { icon: 'school', tone: 'pink' },
  'protection-sociale': { icon: 'diversity_1', tone: 'purple' },
  entrepreneuriat: { icon: 'work', tone: 'orange' },
};

export const lookOf = (category: string) =>
  CATEGORIES[category] ?? ({ icon: 'folder_managed', tone: 'cyan' } as const);

/** Une administration peut créer une famille que la borne ne connaît pas : son code sert de nom. */
export function readable(category: string): string {
  const words = category.replaceAll(/[-_]/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
