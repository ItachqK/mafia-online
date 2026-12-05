import test from 'node:test';
import assert from 'node:assert/strict';
import { detCtx, id, makeNightGame, tryRun } from './helpers.js';
import { buildView } from '../src/engine/sanitize.js';

test('PlayerView не содержит чужих ролей, пока никто не умер', () => {
  const room = makeNightGame([
    { name: 'Дон', role: 'don' },
    { name: 'Доктор', role: 'doctor' },
    { name: 'Аня', role: 'civilian' },
    { name: 'Борис', role: 'civilian' },
    { name: 'Вера', role: 'civilian' },
    { name: 'Глеб', role: 'civilian' },
  ]);
  const view = buildView(room, id(room, 'Аня')) as { kind: string; players: { name: string; role: string | null }[] };
  assert.equal(view.kind, 'game');
  for (const p of view.players) {
    if (p.name === 'Аня') assert.equal(p.role, 'civilian', 'себя видно');
    else assert.equal(p.role, null, `роль ${p.name} не должна быть видна`);
  }
});

test('showRoleOnDeath раскрывает только погибших', () => {
  const room = makeNightGame([
    { name: 'Дон', role: 'don' },
    { name: 'Доктор', role: 'doctor' },
    { name: 'Аня', role: 'civilian' },
    { name: 'Борис', role: 'civilian' },
    { name: 'Вера', role: 'civilian' },
    { name: 'Глеб', role: 'civilian' },
  ]);
  tryRun(room, { c: 'NIGHT_ACTION', actor: id(room, 'Дон'), action: { kind: 'kill', target: id(room, 'Аня') } });
  tryRun(room, { c: 'TIMEOUT' }); // ночь 1
  const view = buildView(room, id(room, 'Борис')) as { players: { name: string; role: string | null; alive: boolean }[] };
  const anna = view.players.find((p) => p.name === 'Аня')!;
  assert.equal(anna.role, 'civilian', 'роль погибшей раскрыта');
  const don = view.players.find((p) => p.name === 'Дон')!;
  assert.equal(don.role, null, 'роль живого дона скрыта');
});

test('с выключенным showRoleOnDeath роли скрыты даже у мёртвых', () => {
  const room = makeNightGame(
    [
      { name: 'Дон', role: 'don' },
      { name: 'Доктор', role: 'doctor' },
      { name: 'Аня', role: 'civilian' },
      { name: 'Борис', role: 'civilian' },
      { name: 'Вера', role: 'civilian' },
      { name: 'Глеб', role: 'civilian' },
    ],
    { options: { showRoleOnDeath: false } },
  );
  tryRun(room, { c: 'NIGHT_ACTION', actor: id(room, 'Дон'), action: { kind: 'kill', target: id(room, 'Аня') } });
  tryRun(room, { c: 'TIMEOUT' });
  const view = buildView(room, id(room, 'Борис')) as { players: { name: string; role: string | null }[] };
  assert.equal(view.players.find((p) => p.name === 'Аня')!.role, null);
});

test('HostView видит все роли и ночные ходы', () => {
  const room = makeNightGame(
    [
      { name: 'Ведущий', role: 'civilian' },
      { name: 'Дон', role: 'don' },
      { name: 'Доктор', role: 'doctor' },
      { name: 'Аня', role: 'civilian' },
      { name: 'Борис', role: 'civilian' },
      { name: 'Вера', role: 'civilian' },
      { name: 'Глеб', role: 'civilian' },
    ],
    { mode: 'host' },
  );
  tryRun(room, { c: 'NIGHT_ACTION', actor: id(room, 'Дон'), action: { kind: 'kill', target: id(room, 'Аня') } });
  const hostView = buildView(room, room.hostId!) as {
    kind: string;
    players: { name: string; role: string | null; nightAction: unknown }[];
  };
  assert.equal(hostView.kind, 'host');
  assert.equal(hostView.players.find((p) => p.name === 'Дон')!.role, 'don');
  assert.equal(hostView.players.find((p) => p.name === 'Доктор')!.role, 'doctor');
  // Обычный игрок всё ещё не видит ролей.
  const playerView = buildView(room, id(room, 'Аня')) as { players: { name: string; role: string | null }[] };
  assert.equal(playerView.players.find((p) => p.name === 'Дон')!.role, null);
});

test('публичные события не содержат приватных payload', () => {
  const room = makeNightGame([
    { name: 'Дон', role: 'don' },
    { name: 'Комиссар', role: 'detective' },
    { name: 'Аня', role: 'civilian' },
    { name: 'Борис', role: 'civilian' },
    { name: 'Вера', role: 'civilian' },
    { name: 'Глеб', role: 'civilian' },
  ]);
  tryRun(room, { c: 'NIGHT_ACTION', actor: id(room, 'Комиссар'), action: { kind: 'check', target: id(room, 'Дон') } });
  tryRun(room, { c: 'TIMEOUT' });
  for (const ev of room.events) {
    assert.notEqual(ev.payload.e, 'roleDealt');
    assert.notEqual(ev.payload.e, 'checkResult');
    assert.notEqual(ev.payload.e, 'saved');
  }
  // Но приватное событие до комиссии дошло (в checkLog).
  const komissar = [...room.players.values()].find((p) => p.name === 'Комиссар')!;
  assert.equal(komissar.checkLog.length, 1);
  void detCtx;
});

test('ночной чат мафии не виден горожанам', () => {
  const room = makeNightGame([
    { name: 'Дон', role: 'don' },
    { name: 'Аня', role: 'civilian' },
    { name: 'Борис', role: 'civilian' },
    { name: 'Вера', role: 'civilian' },
    { name: 'Глеб', role: 'civilian' },
    { name: 'Дима', role: 'civilian' },
  ]);
  tryRun(room, { c: 'CHAT', actor: id(room, 'Дон'), channel: 'mafia', text: 'Мочим Аню' });
  const citizenView = buildView(room, id(room, 'Аня')) as { mafiaChat: unknown[] };
  assert.equal(citizenView.mafiaChat.length, 0);
  // Сам дон чат видит.
  const donView = buildView(room, id(room, 'Дон')) as { mafiaChat: unknown[] };
  assert.equal(donView.mafiaChat.length, 1);
});
