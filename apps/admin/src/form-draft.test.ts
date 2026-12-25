import { type FormDefinition, formDefinitionSchema } from '@citipod/shared';
import { describe, expect, it } from 'vitest';
import {
  addField,
  addSection,
  BLANK,
  editField,
  fieldAt,
  keyOf,
  move,
  previousFields,
  problemsOf,
  relabel,
  remove,
  renameField,
} from './form-draft.js';

const at = (section: number, field: number | null) => ({ section, field });
const keys = ({ sections }: FormDefinition) =>
  sections.map(({ fields }) => fields.map(({ key }) => key));
const NONE = new Set<string>();

/** Deux sections : [a, b], puis [c, affiché si a est rempli]. */
const sample = formDefinitionSchema.parse({
  sections: [
    {
      key: 's1',
      title: { fr: 'Une' },
      fields: [
        { key: 'a', type: 'text', label: { fr: 'A' } },
        { key: 'b', type: 'document', label: { fr: 'B' } },
      ],
    },
    {
      key: 's2',
      title: { fr: 'Deux' },
      fields: [
        {
          key: 'c',
          type: 'text',
          label: { fr: 'C' },
          visibleWhen: [{ field: 'a', operator: 'filled' }],
        },
      ],
    },
  ],
});

describe('identifiants', () => {
  it('se tire du libellé et reste accepté par l’API', () => {
    expect(keyOf('Date de naissance')).toBe('dateDeNaissance');
    expect(keyOf('2e prénom')).toBe('champ2ePrenom');
    expect(keyOf('N° d’état civil')).toBe('nDEtatCivil');
    expect(keyOf('x'.repeat(80)).length).toBeLessThanOrEqual(40);
  });

  it('suit le libellé d’un champ nouveau, sans doublon', () => {
    let draft = addField(sample, 0, 'text');
    expect(fieldAt(draft, at(0, 2))?.key).toBe('champ');
    for (const fr of ['A', 'Ad', 'Adresse', 'A'])
      draft = relabel(draft, at(0, 2), { fr }, new Set(['a', 'b', 'c']));
    expect(fieldAt(draft, at(0, 2))?.key).toBe('a2');
  });

  it('ne touche ni un champ enregistré, ni un identifiant choisi à la main', () => {
    const label = { fr: 'Autre' };
    expect(fieldAt(relabel(sample, at(0, 0), label, new Set(['a'])), at(0, 0))?.key).toBe('a');
    const chosen = renameField(sample, at(0, 0), 'nomMaire');
    expect(fieldAt(relabel(chosen, at(0, 0), label, NONE), at(0, 0))?.key).toBe('nomMaire');
  });

  it('renomme aussi dans les conditions', () => {
    const renamed = renameField(sample, at(0, 0), 'nom');
    expect(fieldAt(renamed, at(1, 0))?.visibleWhen).toEqual([{ field: 'nom', operator: 'filled' }]);
    expect(problemsOf(renamed)).toEqual([]);
  });
});

describe('déplacements', () => {
  it('passe un champ dans la section voisine, dans les deux sens', () => {
    const down = move(sample, at(0, 1), 1)!;
    expect(keys(down.definition)).toEqual([['a'], ['b', 'c']]);
    expect(down.place).toEqual(at(1, 0));
    const up = move(down.definition, down.place, -1)!;
    expect(up).toEqual({ definition: sample, place: at(0, 1) });
  });

  it('s’arrête aux extrémités', () => {
    expect(move(sample, at(0, 0), -1)).toBeNull();
    expect(move(sample, at(1, 0), 1)).toBeNull();
    expect(move(sample, at(1, null), 1)).toBeNull();
    expect(move(sample, at(0, null), 1)?.place).toEqual(at(1, null));
  });
});

describe('contrôle avant envoi', () => {
  it('dit ce qui manque, et où', () => {
    expect(problemsOf(BLANK)).toEqual([
      { place: at(0, null), message: 'Ajoutez au moins un champ' },
    ]);
    expect(problemsOf(addField(BLANK, 0, 'select'))).toEqual([
      { place: at(0, 0), message: 'Libellé en français à remplir' },
      { place: at(0, 0), message: 'Choix : libellé en français à remplir' },
    ]);
    expect(problemsOf(addSection(sample)).map(({ message }) => message)).toEqual([
      'Titre à remplir',
      'Ajoutez au moins un champ',
    ]);
  });

  it('signale une condition dont le champ a disparu ou est passé après', () => {
    const expected = [{ place: at(1, 0), message: 'Condition : visez un champ placé avant' }];
    expect(problemsOf(remove(sample, at(0, 0)))).toEqual(expected);
    const swapped = move(sample, at(0, null), 1)!.definition;
    expect(problemsOf(swapped)).toEqual([{ ...expected[0], place: at(0, 0) }]);
  });

  it('signale une valeur de départ hors limites et un identifiant en double', () => {
    const wrong = editField(sample, at(0, 0), (field) => ({
      ...field,
      rules: { maxLength: 2 },
      defaultValue: 'trop long',
    }));
    expect(problemsOf(wrong)[0]?.message).toContain('valeur de départ');
    const twice = editField(sample, at(1, 0), (field) => ({ ...field, key: 'b' }));
    expect(problemsOf(twice)[0]?.message).toBe('Identifiant déjà utilisé');
  });
});

it('une condition ne vise que des champs placés avant et comparables', () => {
  expect(previousFields(sample, at(1, 0)).map(({ key }) => key)).toEqual(['a']);
  expect(previousFields(sample, at(0, 0))).toEqual([]);
});
