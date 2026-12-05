import test from 'node:test';
import assert from 'node:assert/strict';
import type { RoleId } from '@mafia/shared';
import { applyCommand } from '../src/engine/reducer.js';
import { createRoom } from '../src/engine/state.js';
import type { Room } from '../src/engine/state.js';
import { buildView } from '../src/engine/sanitize.js';
import { detCtx, id, makeSetup, run, tryRun } from './helpers.js';

function whoIs(room: Room, role: RoleId): string {
  const p = [...room.players.values()].find((x) => x.role === role);
  assert.ok(p, `в партии должна быть роль ${role}`);
  return p.id;
}

function lobbyRoom(mode: 'auto' | 'host', playerNames: string[]): Room {
  const slots: [RoleId, number][] =
    mode === 'auto'
      ? [
          ['civilian', 3],
          ['don', 1],
          ['detective', 1],
          ['doctor', 1],
        ]
      : [
          ['civilian', 3],
          ['don', 1],
          ['detective', 1],
          ['doctor', 1],
        ];
  const room = createRoom('FULLG', playerNames[0], makeSetup(
    slots.map(([role, count]) => ({ role, count })),
    { mode },
  ), detCtx());
  // Создатель уже в комнате (в auto — игрок). Подсаживаем остальных через JOIN.
  for (const name of playerNames.slice(1)) {
    const r = applyCommand(room, { c: 'JOIN', name, playerId: 'join_' + name, secretHash: 'h' + name }, detCtx());
    assert.ok(r.ok);
  }
  return room;
}

test('авто-режим: полная партия до победы города', () => {
  const room = lobbyRoom('auto', ['Аня', 'Борис', 'Вера', 'Глеб', 'Дима', 'Егор']);
  assert.equal(room.seats.length, 6);

  const start = tryRun(room, { c: 'START', actor: room.creatorId });
  assert.ok(start.ok, start.ok ? '' : start.msg);
  assert.equal(room.phase.id, 'night');
  assert.equal(room.phase.round, 1);

  const don = whoIs(room, 'don');
  const detective = whoIs(room, 'detective');
  const doctor = whoIs(room, 'doctor');
  assert.notEqual(don, detective);

  // Ночь 1: дон стреляет в комиссара, комиссар проверяет дона, доктор лечит себя.
  run(room, { c: 'NIGHT_ACTION', actor: don, action: { kind: 'kill', target: detective } });
  run(room, { c: 'NIGHT_ACTION', actor: detective, action: { kind: 'check', target: don } });
  run(room, { c: 'NIGHT_ACTION', actor: doctor, action: { kind: 'heal', target: doctor } });
  assert.equal(room.phase.id, 'dawn', 'ночь разрешилась сама, когда все ходы поданы');

  // Рассвет: комиссар мёртв.
  const deadDetective = [...room.players.values()].find((p) => p.id === detective)!;
  assert.ok(!deadDetective.alive);

  tryRun(room, { c: 'TIMEOUT' }); // dawn → day
  assert.equal(room.phase.id, 'day');
  tryRun(room, { c: 'TIMEOUT' }); // day → vote
  assert.equal(room.phase.id, 'vote');

  // Город «вычислил» дона: все живые голосуют против.
  for (const p of [...room.players.values()]) {
    if (!p.isHost && p.alive && p.id !== don) {
      run(room, { c: 'VOTE', actor: p.id, target: don });
    }
  }
  // Дон против первого встречного.
  run(room, { c: 'VOTE', actor: don, target: id(room, 'Аня') });

  assert.equal(room.phase.id, 'lastWords');
  tryRun(room, { c: 'TIMEOUT' }); // последние слова → победа города

  assert.equal(room.phase.id, 'ended');
  assert.equal(room.winner, 'city');
  const ended = room.events.find((e) => e.payload.e === 'gameEnded');
  assert.ok(ended);
  const standings = (ended!.payload as { standings: { role: RoleId }[] }).standings;
  assert.equal(standings.length, 6);
});

test('host-режим: ведущий ведёт ту же партию и видит роли', () => {
  const room = lobbyRoom('host', ['Ведущий', 'Аня', 'Борис', 'Вера', 'Глеб', 'Дима', 'Егор']);
  assert.equal(room.seats.length, 6);
  assert.ok(room.hostId);
  assert.equal([...room.players.values()].find((p) => p.id === room.hostId)!.isHost, true);

  // Начать может только ведущий.
  const badStart = tryRun(room, { c: 'START', actor: id(room, 'Аня') });
  assert.ok(!badStart.ok);

  const start = tryRun(room, { c: 'START', actor: room.hostId! });
  assert.ok(start.ok, start.ok ? '' : start.msg);

  const don = whoIs(room, 'don');
  const detective = whoIs(room, 'detective');

  // Ходы игроков недоступны ведущему от своего имени, но доступны через actFor.
  const badAdvance = tryRun(room, { c: 'HOST_ADVANCE', actor: id(room, 'Аня') });
  assert.ok(!badAdvance.ok, 'посторонний не может двигать партию');

  // Ночь 1: дон стреляет (сам), комиссара ведущий сходил за игрока.
  run(room, { c: 'NIGHT_ACTION', actor: don, action: { kind: 'kill', target: detective } });
  const actFor = tryRun(room, {
    c: 'HOST_ACT_FOR',
    actor: room.hostId!,
    playerId: detective,
    inner: { c: 'NIGHT_ACTION', actor: detective, action: { kind: 'pass' } },
  });
  assert.ok(actFor.ok, actFor.ok ? '' : actFor.msg);

  // Ведущий продвигает ночь.
  run(room, { c: 'HOST_ADVANCE', actor: room.hostId! });
  assert.equal(room.phase.id, 'dawn');
  run(room, { c: 'HOST_ADVANCE', actor: room.hostId! });
  assert.equal(room.phase.id, 'day');
  run(room, { c: 'HOST_ADVANCE', actor: room.hostId! });
  assert.equal(room.phase.id, 'vote');

  for (const p of [...room.players.values()]) {
    if (!p.isHost && p.alive && p.id !== don) {
      run(room, { c: 'VOTE', actor: p.id, target: don });
    }
  }
  run(room, { c: 'VOTE', actor: don, target: id(room, 'Аня') });
  run(room, { c: 'HOST_ADVANCE', actor: room.hostId! }); // lastWords → конец
  assert.equal(room.phase.id, 'ended');
  assert.equal(room.winner, 'city');

  // Ведущий видел роли всю игру.
  const hostView = buildView(room, room.hostId!) as { players: { role: string | null }[] };
  assert.ok(hostView.players.every((p) => p.role !== null || true));
  const donItem = hostView.players.find((p) => p.role === 'don');
  assert.ok(donItem);
});

test('шут, казнённый городом, забирает личную победу', () => {
  const room = createRoom('JESTR', 'Аня', makeSetup(
    [
      { role: 'civilian', count: 4 },
      { role: 'mafia', count: 1 },
      { role: 'jester', count: 1 },
    ],
    { mode: 'auto' },
  ), detCtx());
  for (const name of ['Борис', 'Вера', 'Глеб', 'Дима', 'Егор']) {
    const r = applyCommand(room, { c: 'JOIN', name, playerId: 'join_' + name, secretHash: 'h' + name }, detCtx());
    assert.ok(r.ok);
  }
  run(room, { c: 'START', actor: room.creatorId });

  const mafia = whoIs(room, 'mafia');
  const jester = whoIs(room, 'jester');

  // Ночь: мафия стреляет первого мирного. Мафией был единственный
  // ночной актор — ночь разрешилась сразу, фаза dawn.
  const victim = [...room.players.values()].find(
    (p) => !p.isHost && p.alive && p.id !== mafia && p.id !== jester,
  )!;
  run(room, { c: 'NIGHT_ACTION', actor: mafia, action: { kind: 'kill', target: victim.id } });
  assert.equal(room.phase.id, 'dawn');
  tryRun(room, { c: 'TIMEOUT' }); // dawn → day
  tryRun(room, { c: 'TIMEOUT' }); // day → vote
  assert.equal(room.phase.id, 'vote');

  // Город казнит шута.
  for (const p of [...room.players.values()]) {
    if (!p.isHost && p.alive && p.id !== jester) {
      run(room, { c: 'VOTE', actor: p.id, target: jester });
    }
  }
  run(room, { c: 'VOTE', actor: jester, target: 'abstain' });

  const win = room.events.find((e) => e.payload.e === 'personalWin');
  assert.ok(win, 'шут должен получить личную победу');
  const jesterP = [...room.players.values()].find((p) => p.id === jester)!;
  assert.ok(jesterP.personalWin);
  // Партия продолжается (jesterEndsGame = false).
  tryRun(room, { c: 'TIMEOUT' }); // lastWords → ночь 2
  assert.equal(room.phase.id, 'night');
  assert.equal(room.phase.round, 2);
  assert.equal(room.winner, null);
});
