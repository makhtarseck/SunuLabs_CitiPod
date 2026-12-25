import { type FormDefinition, formDefinitionSchema } from '@citipod/shared';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '#prisma/client.js';

// Données entièrement fictives, réservées au développement.
if (process.env.NODE_ENV === 'production') {
  throw new Error('Le seed fictif est interdit en production.');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function upsertAdministration(code: string, name: string, connector: string | null = null) {
  return prisma.administration.upsert({
    where: { code },
    update: { name },
    create: { code, name, connector },
  });
}

async function upsertService(
  administrationId: string,
  code: string,
  data: {
    category: string;
    name: Record<string, string>;
    routingMode: 'DEDICATED' | 'SHARED';
    requiredDocuments?: { code: string; label: Record<string, string>; mandatory: boolean }[];
  },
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

/** Formulaire de démonstration : une condition, une règle de date, une confirmation. */
const NAISSANCE = {
  sections: [
    {
      key: 'demandeur',
      title: { fr: 'Demandeur', en: 'Applicant' },
      fields: [
        {
          key: 'lastName',
          type: 'text',
          label: { fr: 'Nom', en: 'Last name' },
          voicePrompt: { fr: 'Quel est votre nom de famille ?', en: 'What is your last name?' },
          required: true,
          rules: { format: 'letters', maxLength: 80 },
          prefill: [
            { source: 'IDENTITY_DOCUMENT', name: 'lastName' },
            { source: 'VOICE', name: 'lastName' },
          ],
        },
        {
          key: 'firstName',
          type: 'text',
          label: { fr: 'Prénoms', en: 'First names' },
          required: true,
          rules: { format: 'letters', maxLength: 120 },
          prefill: [
            { source: 'IDENTITY_DOCUMENT', name: 'firstName' },
            { source: 'VOICE', name: 'firstName' },
          ],
        },
        {
          key: 'birthDate',
          type: 'date',
          label: { fr: 'Date de naissance', en: 'Date of birth' },
          required: true,
          rules: { notFuture: true },
          prefill: [
            { source: 'IDENTITY_DOCUMENT', name: 'birthDate' },
            { source: 'VOICE', name: 'birthDate' },
          ],
        },
        { key: 'phone', type: 'phone', label: { fr: 'Téléphone', en: 'Phone' } },
      ],
    },
    {
      key: 'demande',
      title: { fr: 'Demande', en: 'Request' },
      fields: [
        {
          key: 'copies',
          type: 'number',
          label: { fr: 'Nombre d’exemplaires', en: 'Number of copies' },
          required: true,
          rules: { integer: true, min: 1, max: 5 },
          defaultValue: 1,
        },
        {
          key: 'reason',
          type: 'select',
          label: { fr: 'Motif', en: 'Reason' },
          required: true,
          options: [
            {
              value: 'administratif',
              label: { fr: 'Démarche administrative', en: 'Administrative' },
            },
            { value: 'scolaire', label: { fr: 'Inscription scolaire', en: 'School enrolment' } },
            { value: 'autre', label: { fr: 'Autre', en: 'Other' } },
          ],
        },
        {
          key: 'reasonDetail',
          type: 'text',
          label: { fr: 'Précisez le motif', en: 'Specify the reason' },
          required: true,
          visibleWhen: [{ field: 'reason', operator: 'equals', value: 'autre' }],
        },
        {
          key: 'certified',
          type: 'confirmation',
          label: {
            fr: 'Je certifie l’exactitude de ces informations',
            en: 'I certify that this information is accurate',
          },
          required: true,
        },
      ],
    },
  ],
};

async function upsertForm(
  service: { id: string; administrationId: string },
  code: string,
  name: Record<string, string>,
  definition: FormDefinition,
) {
  const { id: serviceId, administrationId } = service;
  const template = await prisma.formTemplate.upsert({
    where: { administrationId_code: { administrationId, code } },
    update: {},
    create: { administrationId, serviceId, code, name },
  });
  if (await prisma.formVersion.count({ where: { templateId: template.id } })) return;
  await prisma.formVersion.create({
    data: {
      administrationId,
      templateId: template.id,
      version: 1,
      status: 'PUBLISHED',
      publishedAt: new Date(),
      definition: JSON.parse(JSON.stringify(definition)),
    },
  });
}

async function main() {
  const etatCivil = await upsertAdministration('DEMO-ETAT-CIVIL', 'État civil (démo)');
  const justice = await upsertAdministration('DEMO-JUSTICE', 'Justice (démo)', 'simulation');

  // Un service par configuration organisationnelle. Libellés wolof à faire relire.
  const naissance = await upsertService(etatCivil.id, 'extrait-naissance', {
    category: 'etat-civil',
    name: { fr: 'Extrait de naissance', en: 'Birth certificate' },
    routingMode: 'DEDICATED',
    requiredDocuments: [
      { code: 'cni', label: { fr: 'Pièce d’identité', en: 'Identity document' }, mandatory: true },
    ],
  });
  const casier = await upsertService(justice.id, 'casier-judiciaire', {
    category: 'justice',
    name: { fr: 'Casier judiciaire', en: 'Criminal record' },
    routingMode: 'SHARED',
  });

  await upsertForm(
    naissance,
    'demande-extrait-naissance',
    { fr: 'Demande d’extrait de naissance', en: 'Birth certificate request' },
    formDefinitionSchema.parse(NAISSANCE),
  );

  // Dossiers transmis à une administration simulée, qui délivre un spécimen.
  await upsertForm(
    casier,
    'demande-casier-judiciaire',
    { fr: 'Demande de casier judiciaire', en: 'Criminal record request' },
    formDefinitionSchema.parse({ sections: [NAISSANCE.sections[0]] }),
  );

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
