import test from 'node:test';
import assert from 'node:assert/strict';
import type { NightAction, RoleId } from '@mafia/shared';
import { applyCommand } from '../src/engine/reducer.js';
import type { ApplyOk } from '../src/engine/reducer.js';
import { detCtx, id, makeNightGame, run, tryRun } from './helpers.js';

type Act = { actor: string; kind: NightAction['kind']; target?: string };

interface Scene {
  specs: { name: string; role: RoleId }[];
  acts: Act[];
}

interface NightResult {
  dead: string[];
  room: ReturnType<typeof makeNightGame>;
  privates: { playerId: string; event: { payload: { e: string } } }[];
}

/** Прогоняет одну ночь (добивая TIMEOUT) и собирает итог. */
function playNight(scene: Scene): NightResult {
  const room = makeNightGame(scene.specs);
  const privates: ApplyOk['privates'] = [];
  for (const a of scene.acts) {
    const action: NightAction =
      a.kind === 'pass'
        ? { kind: 'pass' }
        : ({ kind: a.kind, target: id(room, a.target!) } as NightAction);
    const r = run(room, { c: 'NIGHT_ACTION', actor: id(room, a.actor), action });
    privates.push(...r.privates);
  }
  const t = applyCommand(room, { c: 'TIMEOUT' }, detCtx());
  if (t.ok) privates.push(...t.privates);
  const dead = [...room.players.values()]
    .filter((p) => !p.isHost && !p.alive)
    .map((p) => p.name);
  return { dead, room, privates };
}

test('дон заблокирован путаной — выстрела нет', () => {
  const { dead } = playNight({
    specs: [
      { name: 'Дон', role: 'don' },
      { name: 'Путана', role: 'hooker' },
      { name: 'Комиссар', role: 'detective' },
      { name: 'Доктор', role: 'doctor' },
      { name: 'Аня', role: 'civilian' },
      { name: 'Борис', role: 'civilian' },
    ],
    acts: [
      { actor: 'Путана', kind: 'block', target: 'Дон' },
      { actor: 'Дон', kind: 'kill', target: 'Аня' },
    ],
  });
  assert.deepEqual(dead, []);
});

test('доктор спас жертву мафии и получил приватное «спас»', () => {
  const { dead, room, privates } = playNight({
    specs: [
      { name: 'Дон', role: 'don' },
      { name: 'Доктор', role: 'doctor' },
      { name: 'Аня', role: 'civilian' },
      { name: 'Борис', role: 'civilian' },
      { name: 'Вера', role: 'civilian' },
      { name: 'Глеб', role: 'civilian' },
    ],
    acts: [
      { actor: 'Дон', kind: 'kill', target: 'Аня' },
      { actor: 'Доктор', kind: 'heal', target: 'Аня' },
    ],
  });
  assert.deepEqual(dead, []);
  const saved = privates.find(
    (p) => p.playerId === id(room, 'Доктор') && p.event.payload.e === 'saved',
  );
  assert.ok(saved, 'у доктора должно быть приватное событие saved');
});

test('телохранитель умирает вместо жертвы', () => {
  const { dead } = playNight({
    specs: [
      { name: 'Дон', role: 'don' },
      { name: 'Телохранитель', role: 'bodyguard' },
      { name: 'Аня', role: 'civilian' },
      { name: 'Борис', role: 'civilian' },
      { name: 'Вера', role: 'civilian' },
      { name: 'Глеб', role: 'civilian' },
    ],
    acts: [
      { actor: 'Дон', kind: 'kill', target: 'Аня' },
      { actor: 'Телохранитель', kind: 'guard', target: 'Аня' },
    ],
  });
  assert.deepEqual(dead, ['Телохранитель']);
});

test('маньяк и мафия в одну цель без лечения — одна смерть', () => {
  const { dead } = playNight({
    specs: [
      { name: 'Дон', role: 'don' },
      { name: 'Маньяк', role: 'maniac' },
      { name: 'Аня', role: 'civilian' },
      { name: 'Борис', role: 'civilian' },
      { name: 'Вера', role: 'civilian' },
      { name: 'Глеб', role: 'civilian' },
    ],
    acts: [
      { actor: 'Дон', kind: 'kill', target: 'Аня' },
      { actor: 'Маньяк', kind: 'maniacKill', target: 'Аня' },
    ],
  });
  assert.deepEqual(dead, ['Аня']);
});

test('мститель забирает автора выстрела', () => {
  const { dead } = playNight({
    specs: [
      { name: 'Дон', role: 'don' },
      { name: 'Мститель', role: 'avenger' },
      { name: 'Аня', role: 'civilian' },
      { name: 'Борис', role: 'civilian' },
      { name: 'Вера', role: 'civilian' },
      { name: 'Глеб', role: 'civilian' },
    ],
    acts: [{ actor: 'Дон', kind: 'kill', target: 'Мститель' }],
  });
  assert.deepEqual(dead.sort(), ['Дон', 'Мститель']);
});

test('комиссар: мафия видна, дон показывается чистым', () => {
  const base = [
    { name: 'Дон', role: 'don' as RoleId },
    { name: 'Мафия', role: 'mafia' as RoleId },
    { name: 'Комиссар', role: 'detective' as RoleId },
    { name: 'Аня', role: 'civilian' as RoleId },
    { name: 'Борис', role: 'civilian' as RoleId },
    { name: 'Вера', role: 'civilian' as RoleId },
  ];

  const r1 = playNight({ specs: base, acts: [{ actor: 'Комиссар', kind: 'check', target: 'Мафия' }] });
  const komissar1 = [...r1.room.players.values()].find((p) => p.name === 'Комиссар')!;
  assert.equal(komissar1.checkLog[0].outcome, 'mafia');

  const r2 = playNight({ specs: base, acts: [{ actor: 'Комиссар', kind: 'check', target: 'Дон' }] });
  const komissar2 = [...r2.room.players.values()].find((p) => p.name === 'Комиссар')!;
  assert.equal(komissar2.checkLog[0].outcome, 'clean');

  // И приватное событие checkResult ушло комиссару.
  assert.ok(
    r1.privates.some((p) => p.playerId === id(r1.room, 'Комиссар') && p.event.payload.e === 'checkResult'),
  );
});

test('сержант получает результат на следующее утро', () => {
  const room = makeNightGame([
    { name: 'Дон', role: 'don' },
    { name: 'Сержант', role: 'sergeant' },
    { name: 'Аня', role: 'civilian' },
    { name: 'Борис', role: 'civilian' },
    { name: 'Вера', role: 'civilian' },
    { name: 'Глеб', role: 'civilian' },
  ]);
  run(room, { c: 'NIGHT_ACTION', actor: id(room, 'Сержант'), action: { kind: 'check', target: id(room, 'Дон') } });
  tryRun(room, { c: 'TIMEOUT' }); // ночь 1
  const ser = [...room.players.values()].find((p) => p.name === 'Сержант')!;
  assert.equal(ser.checkLog.length, 0, 'результат ещё не выдан');
  assert.equal(ser.pendingChecks.length, 1);
  tryRun(room, { c: 'TIMEOUT' }); // dawn → day
  tryRun(room, { c: 'TIMEOUT' }); // day → vote
  tryRun(room, { c: 'TIMEOUT' }); // vote → ночь 2
  tryRun(room, { c: 'TIMEOUT' }); // ночь 2 без ходов → рассвет 2
  assert.equal(ser.checkLog.length, 1);
  assert.equal(ser.pendingChecks.length, 0);
  assert.equal(ser.checkLog[0].outcome, 'clean', 'дон показывается чистым');
});

test('шантажист глушит цель на следующий день', () => {
  const room = makeNightGame([
    { name: 'Дон', role: 'don' },
    { name: 'Шантажист', role: 'blackmailer' },
    { name: 'Аня', role: 'civilian' },
    { name: 'Борис', role: 'civilian' },
    { name: 'Вера', role: 'civilian' },
    { name: 'Глеб', role: 'civilian' },
  ]);
  run(room, { c: 'NIGHT_ACTION', actor: id(room, 'Шантажист'), action: { kind: 'blackmail', target: id(room, 'Аня') } });
  tryRun(room, { c: 'TIMEOUT' }); // ночь 1
  tryRun(room, { c: 'TIMEOUT' }); // dawn → day
  const anya = [...room.players.values()].find((p) => p.name === 'Аня')!;
  assert.equal(anya.blackmailedUntilRound, 1);
  // Аня молчит в чате.
  const chat = tryRun(room, { c: 'CHAT', actor: anya.id, channel: 'day', text: 'Привет' });
  assert.ok(!chat.ok);
  // И не голосует.
  tryRun(room, { c: 'TIMEOUT' }); // day → vote
  const vote = tryRun(room, { c: 'VOTE', actor: anya.id, target: id(room, 'Борис') });
  assert.ok(!vote.ok);
});

test('журналист узнаёт точную роль мёртвого', () => {
  const room = makeNightGame([
    { name: 'Дон', role: 'don' },
    { name: 'Журналист', role: 'journalist' },
    { name: 'Доктор', role: 'doctor' },
    { name: 'Аня', role: 'civilian' },
    { name: 'Борис', role: 'civilian' },
    { name: 'Вера', role: 'civilian' },
  ]);
  run(room, { c: 'NIGHT_ACTION', actor: id(room, 'Дон'), action: { kind: 'kill', target: id(room, 'Аня') } });
  tryRun(room, { c: 'TIMEOUT' }); // ночь 1
  tryRun(room, { c: 'TIMEOUT' }); // dawn → day
  tryRun(room, { c: 'TIMEOUT' }); // day → vote
  tryRun(room, { c: 'TIMEOUT' }); // vote → ночь 2
  const jour = [...room.players.values()].find((p) => p.name === 'Журналист')!;
  run(room, { c: 'NIGHT_ACTION', actor: id(room, 'Журналист'), action: { kind: 'checkDead', target: id(room, 'Аня') } });
  tryRun(room, { c: 'TIMEOUT' }); // ночь 2
  assert.equal(jour.checkLog.length, 1);
  assert.equal(jour.checkLog[0].role, 'civilian');
});

test('купон связывает пару, гибель одного убивает второго', () => {
  const room = makeNightGame([
    { name: 'Дон', role: 'don' },
    { name: 'Купидон', role: 'cupid' },
    { name: 'Аня', role: 'civilian' },
    { name: 'Борис', role: 'civilian' },
    { name: 'Вера', role: 'civilian' },
    { name: 'Глеб', role: 'civilian' },
  ]);
  run(room, {
    c: 'NIGHT_ACTION',
    actor: id(room, 'Купидон'),
    action: { kind: 'link', a: id(room, 'Аня'), b: id(room, 'Борис') },
  });
  run(room, { c: 'NIGHT_ACTION', actor: id(room, 'Дон'), action: { kind: 'kill', target: id(room, 'Аня') } });
  tryRun(room, { c: 'TIMEOUT' });
  const anya = [...room.players.values()].find((p) => p.name === 'Аня')!;
  const boris = [...room.players.values()].find((p) => p.name === 'Борис')!;
  assert.equal(anya.loverWith, boris.id);
  assert.equal(boris.loverWith, anya.id);
  assert.ok(!boris.alive, 'Борис умирает от горя');
  assert.ok(!anya.alive);
});

test('доктор не лечит одну цель две ночи подряд', () => {
  const room = makeNightGame([
    { name: 'Дон', role: 'don' },
    { name: 'Доктор', role: 'doctor' },
    { name: 'Аня', role: 'civilian' },
    { name: 'Борис', role: 'civilian' },
    { name: 'Вера', role: 'civilian' },
    { name: 'Глеб', role: 'civilian' },
  ]);
  run(room, { c: 'NIGHT_ACTION', actor: id(room, 'Доктор'), action: { kind: 'heal', target: id(room, 'Аня') } });
  tryRun(room, { c: 'TIMEOUT' }); // ночь 1
  tryRun(room, { c: 'TIMEOUT' }); // dawn → day
  tryRun(room, { c: 'TIMEOUT' }); // day → vote
  tryRun(room, { c: 'TIMEOUT' }); // vote → ночь 2
  const again = tryRun(room, {
    c: 'NIGHT_ACTION',
    actor: id(room, 'Доктор'),
    action: { kind: 'heal', target: id(room, 'Аня') },
  });
  assert.ok(!again.ok, 'повторное лечение той же цели должно быть отклонено');
});
