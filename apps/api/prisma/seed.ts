import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '#prisma/client.js';

// Données entièrement fictives, réservées au développement.
if (process.env.NODE_ENV === 'production') {
  throw new Error('Le seed fictif est interdit en production.');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function upsertAdministration(code: string, name: string) {
  return prisma.administration.upsert({
    where: { code },
    update: { name },
    create: { code, name },
  });
}

async function upsertService(
  administrationId: string,
  code: string,
  data: { category: string; name: Record<string, string>; routingMode: 'DEDICATED' | 'SHARED' },
) {
  const service = await prisma.service.upsert({
    where: { administrationId_code: { administrationId, code } },
    update: data,
    create: { administrationId, code, ...data },
  });
  await prisma.queue.upsert({
    where: { serviceId_name: { serviceId: service.id, name: 'principale' } },
    update: {},
    create: { administrationId, serviceId: service.id, name: 'principale' },
  });
  return service;
}

async function main() {
  const etatCivil = await upsertAdministration('DEMO-ETAT-CIVIL', 'État civil (démo)');
  const justice = await upsertAdministration('DEMO-JUSTICE', 'Justice (démo)');

  // Un service par configuration organisationnelle. Libellés wolof à faire relire.
  const naissance = await upsertService(etatCivil.id, 'extrait-naissance', {
    category: 'etat-civil',
    name: { fr: 'Extrait de naissance', en: 'Birth certificate' },
    routingMode: 'DEDICATED',
  });
  const casier = await upsertService(justice.id, 'casier-judiciaire', {
    category: 'justice',
    name: { fr: 'Casier judiciaire', en: 'Criminal record' },
    routingMode: 'SHARED',
  });

  const center = await prisma.center.upsert({
    where: { code: 'DEMO-CENTRE-01' },
    update: {},
    create: { code: 'DEMO-CENTRE-01', name: 'Centre de démonstration', city: 'Bargny' },
  });
  const terminal = await prisma.terminal.upsert({
    where: { code: 'DEMO-BORNE-01' },
    update: {},
    create: {
      code: 'DEMO-BORNE-01',
      keycloakClientId: 'terminal-demo-borne-01',
      centerId: center.id,
    },
  });
  for (const [type, label] of [
    ['SCANNER', 'Scanner simulé'],
    ['PRINTER', 'Imprimante simulée'],
    ['CAMERA', 'Caméra simulée'],
  ] as const) {
    await prisma.peripheral.upsert({
      where: { terminalId_label: { terminalId: terminal.id, label } },
      update: {},
      create: { terminalId: terminal.id, type, label },
    });
  }

  // Identifiants fixés dans infra/keycloak/citipod-dev-realm.json.
  for (const [suffix, displayName, administrationId, services] of [
    ['1', 'Awa Démo', null, []],
    ['2', 'Ibrahima Démo', etatCivil.id, []],
    ['3', 'Fatou Démo', etatCivil.id, [naissance]],
    ['4', 'Cheikh Démo', null, []],
    // Configuration A : opérateur propre à une administration.
    ['5', 'Mariama Démo', etatCivil.id, [naissance]],
    // Configuration B : opérateur mutualisé, habilité dans deux administrations.
    ['6', 'Ousmane Démo', null, [naissance, casier]],
  ] as const) {
    const keycloakId = `0b7e9a52-0000-4000-8000-00000000000${suffix}`;
    const user = await prisma.user.upsert({
      where: { keycloakId },
      update: {},
      create: { keycloakId, displayName, administrationId, languages: ['fr', 'wo'] },
    });
    for (const service of services) {
      await prisma.operatorAuthorization.upsert({
        where: { userId_serviceId: { userId: user.id, serviceId: service.id } },
        update: {},
        create: {
          userId: user.id,
          serviceId: service.id,
          administrationId: service.administrationId,
        },
      });
    }
  }
}

try {
  await main();
  process.stdout.write('Seed fictif appliqué.\n');
} finally {
  await prisma.$disconnect();
}
