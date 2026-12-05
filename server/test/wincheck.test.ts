import test from 'node:test';
import assert from 'node:assert/strict';
import type { RoleId } from '@mafia/shared';
import { id, makeNightGame } from './helpers.js';
import { checkWin } from '../src/engine/wincheck.js';

function withRoles(specs: [string, RoleId][], loverPair?: [string, string]) {
  const room = makeNightGame(
    specs.map(([name, role]) => ({ name, role })),
  );
  if (loverPair) {
    const a = [...room.players.values()].find((p) => p.name === loverPair[0])!;
    const b = [...room.players.values()].find((p) => p.name === loverPair[1])!;
    a.loverWith = b.id;
    b.loverWith = a.id;
  }
  return room;
}

function killAll(room: ReturnType<typeof makeNightGame>, except: string[]) {
  for (const p of [...room.players.values()]) {
    if (!p.isHost && !except.includes(p.name)) {
      p.alive = false;
      p.death = { round: 1, cause: 'mafia' };
    }
  }
}

test('влюблённая пара вдвоём побеждает', () => {
  const room = withRoles(
    [
      ['Дон', 'don'],
      ['Аня', 'civilian'],
      ['Борис', 'civilian'],
      ['Вера', 'civilian'],
      ['Глеб', 'civilian'],
      ['Маньяк', 'maniac'],
    ],
    ['Аня', 'Борис'],
  );
  killAll(room, ['Аня', 'Борис']);
  assert.equal(checkWin(room), 'lovers');
});

test('маньяк вдвоём с кем угодно побеждает', () => {
  const room = withRoles([
    ['Дон', 'don'],
    ['Маньяк', 'maniac'],
    ['Аня', 'civilian'],
    ['Борис', 'civilian'],
    ['Вера', 'civilian'],
    ['Глеб', 'civilian'],
  ]);
  killAll(room, ['Маньяк', 'Аня']);
  assert.equal(checkWin(room), 'maniac');
});

test('маньяк сильнее мафии при равном остатке', () => {
  const room = withRoles([
    ['Дон', 'don'],
    ['Маньяк', 'maniac'],
    ['Аня', 'civilian'],
    ['Борис', 'civilian'],
    ['Вера', 'civilian'],
    ['Глеб', 'civilian'],
  ]);
  killAll(room, ['Маньяк', 'Дон']);
  assert.equal(checkWin(room), 'maniac', 'порядок проверки: маньяк раньше мафии');
});

test('мафия при паритете побеждает', () => {
  const room = withRoles([
    ['Дон', 'don'],
    ['Мафия', 'mafia'],
    ['Аня', 'civilian'],
    ['Борис', 'civilian'],
    ['Вера', 'civilian'],
    ['Глеб', 'civilian'],
  ]);
  killAll(room, ['Дон', 'Мафия', 'Аня']);
  // 2 мафии против 1 мирного.
  assert.equal(checkWin(room), 'mafia');
});

test('город побеждает без мафии и маньяка', () => {
  const room = withRoles([
    ['Дон', 'don'],
    ['Аня', 'civilian'],
    ['Борис', 'civilian'],
    ['Вера', 'civilian'],
    ['Глеб', 'civilian'],
    ['Шут', 'jester'],
  ]);
  killAll(room, ['Аня', 'Борис', 'Вера', 'Глеб', 'Шут']);
  assert.equal(checkWin(room), 'city');
});

test('шут не считается командой в проверке побед', () => {
  const room = withRoles([
    ['Дон', 'don'],
    ['Шут', 'jester'],
    ['Аня', 'civilian'],
    ['Борис', 'civilian'],
    ['Вера', 'civilian'],
    ['Глеб', 'civilian'],
  ]);
  killAll(room, ['Дон', 'Вера', 'Глеб']);
  // Остались: Дон (мафия), Аня, Борис. Мафия 1 < 2 — город ещё не победил, мафия не победила.
  assert.equal(checkWin(room), null);
  void id;
});
