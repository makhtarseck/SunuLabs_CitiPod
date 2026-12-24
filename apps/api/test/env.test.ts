import { InvalidEnvError, parseEnv } from '../src/config/env.js';
import { validEnv } from './fixtures.js';

describe('parseEnv', () => {
  it('accepte une configuration complète et découpe les origines', () => {
    expect(parseEnv(validEnv).CORS_ORIGINS).toEqual([
      'http://citoyen.localhost:8080',
      'http://console.localhost:8080',
    ]);
  });

  it('nomme la variable manquante', () => {
    expect(() => parseEnv({ ...validEnv, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });

  it("n'affiche jamais la valeur fautive", () => {
    try {
      parseEnv({ ...validEnv, S3_SECRET_ACCESS_KEY: 'trop-court' });
      throw new Error('aurait dû échouer');
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidEnvError);
      expect((error as Error).message).toContain('S3_SECRET_ACCESS_KEY');
      expect((error as Error).message).not.toContain('trop-court');
    }
  });

  it.each(['*', 'http://a.test/chemin', ''])('refuse l’origine CORS « %s »', (value) => {
    expect(() => parseEnv({ ...validEnv, CORS_ORIGINS: value })).toThrow(/CORS_ORIGINS/);
  });
});
