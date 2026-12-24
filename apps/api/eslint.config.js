import base from '@citipod/config/eslint';

export default [
  ...base,
  {
    // Les modules déclarés sont volontairement vides dans le socle.
    files: ['src/**/*.module.ts'],
    rules: { '@typescript-eslint/no-extraneous-class': 'off' },
  },
];
