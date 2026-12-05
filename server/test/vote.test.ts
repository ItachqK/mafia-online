import test from 'node:test';
import assert from 'node:assert/strict';
import { id, makeNightGame, run, tryRun } from './helpers.js';

/** Комната в фазе голосования: шестеро живых. */
function voteRoom() {
  const room = makeNightGame([
    { name: 'Дон', role: 'don' },
    { name: 'Аня', role: 'civilian' },
    { name: 'Борис', role: 'civilian' },
    { name: 'Вера', role: 'civilian' },
    { name: 'Глеб', role: 'civilian' },
    { name: 'Маньяк', role: 'maniac' },
  ]);
  tryRun(room, { c: 'TIMEOUT' }); // ночь 1 без ходов
  tryRun(room, { c: 'TIMEOUT' }); // dawn → day
  tryRun(room, { c: 'TIMEOUT' }); // day → vote
  assert.equal(room.phase.id, 'vote');
  return room;
}

test('простое большинство казнит', () => {
  const room = voteRoom();
  run(room, { c: 'VOTE', actor: id(room, 'Аня'), target: id(room, 'Дон') });
  run(room, { c: 'VOTE', actor: id(room, 'Борис'), target: id(room, 'Дон') });
  run(room, { c: 'VOTE', actor: id(room, 'Вера'), target: id(room, 'Дон') });
  run(room, { c: 'VOTE', actor: id(room, 'Глеб'), target: id(room, 'Дон') });
  assert.equal(room.phase.id, 'vote', 'суд ждёт, пока скажутся все');
  run(room, { c: 'VOTE', actor: id(room, 'Дон'), target: id(room, 'Аня') });
  run(room, { c: 'VOTE', actor: id(room, 'Маньяк'), target: 'abstain' });
  assert.equal(room.phase.id, 'lastWords', 'после казни — последние слова');
  const don = [...room.players.values()].find((p) => p.name === 'Дон')!;
  assert.ok(!don.alive);
});

test('ничья топ-2 — никого не казнят', () => {
  const room = voteRoom();
  run(room, { c: 'VOTE', actor: id(room, 'Аня'), target: id(room, 'Дон') });
  run(room, { c: 'VOTE', actor: id(room, 'Борис'), target: id(room, 'Дон') });
  run(room, { c: 'VOTE', actor: id(room, 'Вера'), target: id(room, 'Аня') });
  run(room, { c: 'VOTE', actor: id(room, 'Глеб'), target: id(room, 'Аня') });
  run(room, { c: 'VOTE', actor: id(room, 'Дон'), target: 'abstain' });
  run(room, { c: 'VOTE', actor: id(room, 'Маньяк'), target: 'abstain' });
  const noExec = room.events.find((e) => e.payload.e === 'noExecution');
  assert.ok(noExec, 'должно быть событие noExecution');
  assert.equal((noExec!.payload as { reason: string }).reason, 'tie');
  assert.equal(room.phase.id, 'night', 'после неудачного суда — новая ночь');
});

test('раскрытый мэр голосует за двоих', () => {
  const room = makeNightGame([
    { name: 'Дон', role: 'don' },
    { name: 'Мэр', role: 'mayor' },
    { name: 'Аня', role: 'civilian' },
    { name: 'Борис', role: 'civilian' },
    { name: 'Вера', role: 'civilian' },
    { name: 'Глеб', role: 'civilian' },
  ]);
  tryRun(room, { c: 'TIMEOUT' }); // ночь 1
  tryRun(room, { c: 'TIMEOUT' }); // dawn → day
  const reveal = tryRun(room, { c: 'MAYOR_REVEAL', actor: id(room, 'Мэр') });
  assert.ok(reveal.ok, reveal.ok ? '' : reveal.msg);
  tryRun(room, { c: 'TIMEOUT' }); // day → vote
  // Мэр (вес 2) + Аня + Борис против; Дон за Аню, Вера и Глеб воздержались.
  // Будь голос мэра обычным, вышел бы 3:1 — не больше половины, никто бы не казнили.
  run(room, { c: 'VOTE', actor: id(room, 'Мэр'), target: id(room, 'Дон') });
  run(room, { c: 'VOTE', actor: id(room, 'Аня'), target: id(room, 'Дон') });
  run(room, { c: 'VOTE', actor: id(room, 'Борис'), target: id(room, 'Дон') });
  run(room, { c: 'VOTE', actor: id(room, 'Дон'), target: id(room, 'Аня') });
  run(room, { c: 'VOTE', actor: id(room, 'Вера'), target: 'abstain' });
  run(room, { c: 'VOTE', actor: id(room, 'Глеб'), target: 'abstain' });
  const don = [...room.players.values()].find((p) => p.name === 'Дон')!;
  assert.ok(!don.alive, 'казнь возможна только если голос мэра весит два');
});

test('адвокат отбивает простое большинство', () => {
  // Семеро: большинство 4/7 есть, двух третей (5) — нет.
  const room = makeNightGame([
    { name: 'Дон', role: 'don' },
    { name: 'Адвокат', role: 'lawyer' },
    { name: 'Аня', role: 'civilian' },
    { name: 'Борис', role: 'civilian' },
    { name: 'Вера', role: 'civilian' },
    { name: 'Глеб', role: 'civilian' },
    { name: 'Дима', role: 'civilian' },
  ]);
  tryRun(room, { c: 'TIMEOUT' }); // ночь 1
  tryRun(room, { c: 'TIMEOUT' }); // dawn → day
  const defend = tryRun(room, { c: 'LAWYER_DEFEND', actor: id(room, 'Адвокат'), target: id(room, 'Дон') });
  assert.ok(defend.ok, defend.ok ? '' : defend.msg);
  tryRun(room, { c: 'TIMEOUT' }); // day → vote
  run(room, { c: 'VOTE', actor: id(room, 'Аня'), target: id(room, 'Дон') });
  run(room, { c: 'VOTE', actor: id(room, 'Борис'), target: id(room, 'Дон') });
  run(room, { c: 'VOTE', actor: id(room, 'Вера'), target: id(room, 'Дон') });
  run(room, { c: 'VOTE', actor: id(room, 'Глеб'), target: id(room, 'Дон') });
  run(room, { c: 'VOTE', actor: id(room, 'Дима'), target: 'abstain' });
  run(room, { c: 'VOTE', actor: id(room, 'Адвокат'), target: 'abstain' });
  run(room, { c: 'VOTE', actor: id(room, 'Дон'), target: 'abstain' });
  const noExec = room.events.find((e) => e.payload.e === 'noExecution');
  assert.ok(noExec);
  assert.equal((noExec!.payload as { reason: string }).reason, 'supermajorityFailed');
  const don = [...room.players.values()].find((p) => p.name === 'Дон')!;
  assert.ok(don.alive);
});
