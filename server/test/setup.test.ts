import test from 'node:test';
import assert from 'node:assert/strict';
import { canStart, validateSetup } from '@mafia/shared';
import type { SlotSpec } from '@mafia/shared';

const slots = (pairs: [string, number][]): SlotSpec[] =>
  pairs.map(([role, count]) => ({ role: role as never, count }));

test('корректный расклад на 10 игроков проходит', () => {
  const s = slots([
    ['civilian', 4],
    ['mafia', 2],
    ['don', 1],
    ['detective', 1],
    ['doctor', 1],
    ['maniac', 1],
  ]);
  assert.deepEqual(validateSetup(10, s), []);
  assert.equal(canStart(10, s), true);
});

test('комиссар и сержант вместе не садятся', () => {
  const s = slots([
    ['civilian', 5],
    ['mafia', 1],
    ['detective', 1],
    ['sergeant', 1],
    ['doctor', 1],
  ]);
  const errors = validateSetup(8, s);
  assert.ok(errors.some((e) => e.code === 'exclusiveGroup'));
  assert.equal(canStart(8, s), false);
});

test('доктор и медсестра вместе — только с явной настройкой', () => {
  const s = slots([
    ['civilian', 5],
    ['mafia', 1],
    ['doctor', 1],
    ['nurse', 1],
    ['detective', 1],
  ]);
  assert.ok(validateSetup(9, s).some((e) => e.code === 'exclusiveGroup'));
  assert.equal(validateSetup(9, s, { allowBothMedics: true }).length, 0);
  assert.equal(canStart(9, s, { allowBothMedics: true }), true);
});

test('мафии слишком много', () => {
  const s = slots([
    ['mafia', 3],
    ['don', 1],
    ['civilian', 1],
  ]);
  assert.ok(validateSetup(5, s).some((e) => e.code === 'mafiaOverparity'));
});

test('два дона за одним столом', () => {
  const s = slots([
    ['don', 2],
    ['mafia', 1],
    ['civilian', 5],
    ['detective', 1],
    ['doctor', 1],
  ]);
  assert.ok(validateSetup(10, s).some((e) => e.code === 'maxPerTable'));
});

test('расклад не сходится с числом игроков', () => {
  const s = slots([
    ['civilian', 3],
    ['mafia', 1],
  ]);
  assert.ok(validateSetup(6, s).some((e) => e.code === 'countMismatch'));
});

test('без мафии нельзя начинать', () => {
  const s = slots([
    ['civilian', 5],
    ['detective', 1],
  ]);
  assert.ok(validateSetup(6, s).some((e) => e.code === 'noMafia'));
});
