import {
  CASE_STATUSES,
  COMMAND_STATUSES,
  FORM_HOLDERS,
  SESSION_STATES,
  TRANSMISSION_STATUSES,
} from '@citipod/shared';
import { scopeOf } from '../src/auth/principal.js';
import { resolveRequestId, safePath } from '../src/common/logging.js';
import { detectType, newReference, parseReference } from '../src/modules/cases/case-policy.js';
import { renderReceipt } from '../src/modules/cases/receipt.js';
import {
  CaseStatus,
  CommandStatus,
  FormHolder,
  SessionState,
  TransmissionStatus,
} from '#prisma/enums.js';
import { isOriginAllowed } from '../src/realtime/redis-io.adapter.js';

describe('modèle de données', () => {
  it('garde les mêmes états de session que les contrats partagés', () => {
    expect(Object.values(SessionState)).toEqual([...SESSION_STATES]);
  });

  it('garde les mêmes statuts de commande que les contrats partagés', () => {
    expect(Object.values(CommandStatus)).toEqual([...COMMAND_STATUSES]);
  });

  it('garde les mêmes statuts d’envoi que les contrats partagés', () => {
    expect(Object.values(TransmissionStatus)).toEqual([...TRANSMISSION_STATUSES]);
  });

  it('garde les mêmes détenteurs de formulaire que les contrats partagés', () => {
    expect(Object.values(FormHolder)).toEqual([...FORM_HOLDERS]);
  });
});

describe('dossiers', () => {
  it('garde les mêmes statuts que les contrats partagés', () => {
    expect(Object.values(CaseStatus)).toEqual([...CASE_STATUSES]);
  });

  it('relit une référence dictée ou mal recopiée', () => {
    const reference = newReference();
    expect(reference).toMatch(/^CP-[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/);
    expect(parseReference(reference)).toBe(reference);
    expect(parseReference('cp 1o0l abcd 2345')).toBe('CP-1001-ABCD-2345');
    for (const wrong of ['', 'CP-1234', `${reference}0`, 'CP-1234-5678-9AB*'])
      expect(parseReference(wrong)).toBeNull();
  });

  it('reconnaît un fichier à son contenu', () => {
    expect(detectType(Buffer.from('%PDF-1.7'))).toBe('application/pdf');
    expect(detectType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    for (const other of ['<html>', '', '%PD']) expect(detectType(Buffer.from(other))).toBeNull();
  });

  it('produit un récépissé PDF, même avec des caractères hors du français', async () => {
    const pdf = await renderReceipt({
      reference: 'CP-0000-0000-0000',
      submittedAt: '2026-12-26T10:00:00.000Z',
      administration: 'Mairie de Ŋor',
      service: 'Extrait de naissance 漢',
      center: 'Dakar',
      documents: ['Pièce d’identité'],
      feeAmount: 1500,
    });
    expect(detectType(pdf)).toBe('application/pdf');
    expect(pdf.subarray(-6).toString()).toContain('EOF');
  });
});

describe('journaux', () => {
  it('retire les paramètres de la requête', () => {
    expect(safePath('/v1/cases?nom=Ndiaye')).toBe('/v1/cases');
  });

  it('conserve un identifiant sain et remplace les autres', () => {
    expect(resolveRequestId('abcdef0123456789')).toBe('abcdef0123456789');
    expect(resolveRequestId('x\n{"faux":"journal"}')).toMatch(/^[0-9a-f-]{36}$/);
    expect(resolveRequestId(undefined)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('temps réel', () => {
  it('refuse une origine inconnue', () => {
    expect(isOriginAllowed('http://pirate.test', ['http://a.test'])).toBe(false);
    expect(isOriginAllowed('http://a.test', ['http://a.test'])).toBe(true);
    expect(isOriginAllowed(undefined, ['http://a.test'])).toBe(true);
  });
});

describe('périmètre d’une identité', () => {
  const staff = {
    kind: 'staff',
    userId: 'u',
    roles: ['operator'],
    administrationId: null,
    administrationIds: ['a'],
    serviceIds: [],
  } as const;

  it('ne donne toute la plateforme qu’à super_admin', () => {
    expect(scopeOf(staff)).toEqual({ kind: 'administrations', administrationIds: ['a'] });
    expect(scopeOf({ ...staff, roles: ['super_admin'] })).toEqual({ kind: 'platform' });
    expect(scopeOf({ kind: 'terminal', terminalId: 't', centerId: 'c' })).toEqual({
      kind: 'terminal',
      terminalId: 't',
    });
  });
});
