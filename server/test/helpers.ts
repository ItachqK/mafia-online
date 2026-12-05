import assert from 'node:assert/strict';
import type { GameOptions, GameSetup, RoleId, SlotSpec } from '@mafia/shared';
import { DEFAULT_OPTIONS, DEFAULT_TIMINGS } from '@mafia/shared';
import type { Command } from '../src/engine/commands.js';
import type { ApplyOk, ApplyResult } from '../src/engine/reducer.js';
import { applyCommand } from '../src/engine/reducer.js';
import type { Ctx, Room } from '../src/engine/state.js';
import { addPlayerToRoom, createPlayer, createRoom, genId, nextSeat, seated } from '../src/engine/state.js';

/** Детерминированный rng: 0.001, 0.002, ... — тесты предсказуемы. */
export function detCtx(now = 0): Ctx {
  let n = 0;
  return { now, rng: () => ((n += 1) / 1000) % 1 };
}

export function makeSetup(slots: SlotSpec[], extra: Partial<GameSetup> = {}): GameSetup {
  return {
    mode: extra.mode ?? 'auto',
    slots,
    timings: { ...DEFAULT_TIMINGS, ...(extra.timings ?? {}) },
    options: { ...DEFAULT_OPTIONS, ...(extra.options ?? {}) },
  };
}

export function slotsOf(specs: { role: RoleId }[]): SlotSpec[] {
  const byRole = new Map<RoleId, number>();
  for (const s of specs) byRole.set(s.role, (byRole.get(s.role) ?? 0) + 1);
  return [...byRole.entries()].map(([role, count]) => ({ role, count }));
}

export interface PlayerSpec {
  name: string;
  role: RoleId;
}

/**
 * Комната сразу в ночи 1 с заданными ролями — для точечных тестов
 * ночных конфликтов, без раздачи через START.
 * В host-режиме первый spec — ведущий (роли не получает).
 */
export function makeNightGame(
  specs: PlayerSpec[],
  setupExtra: Partial<Omit<GameSetup, 'options'>> & { options?: Partial<GameOptions> } = {},
): Room {
  const mode = setupExtra.mode ?? 'auto';
  const playerSpecs = mode === 'host' ? specs.slice(1) : specs;
  // Один ctx на всю комнату: иначе genId выдаст одинаковые id.
  const ctx = detCtx();
  const room = createRoom(
    'TESTC',
    specs[0].name,
    makeSetup(slotsOf(playerSpecs), setupExtra as Partial<GameSetup>),
    ctx,
  );
  // Создателя createRoom уже посадил как ИГРОКА. В host-режиме тест
  // назначает ведущего вручную (как это делает создатель в лобби).
  const addFrom = mode === 'host' ? 0 : 1;
  for (const spec of playerSpecs.slice(addFrom)) {
    const p = createPlayer(genId(ctx), spec.name, nextSeat(room), false, ctx);
    addPlayerToRoom(room, p, ctx);
  }
  if (mode === 'host') {
    const creator = room.players.get(room.creatorId)!;
    creator.isHost = true;
    creator.seat = 0;
    room.seats = room.seats.filter((sid) => sid !== creator.id);
    room.hostId = creator.id;
    room.creatorId = creator.id;
  }
  const seatedPlayers = seated(room);
  for (let i = 0; i < seatedPlayers.length; i++) {
    seatedPlayers[i].role = playerSpecs[i].role;
  }
  room.phase = { id: 'night', round: 1, endsAt: null, paused: false };
  return room;
}

export function byName(room: Room, name: string) {
  const p = [...room.players.values()].find((x) => x.name === name);
  assert.ok(p !== undefined, `нет игрока ${name}`);
  return p;
}

export function run(room: Room, cmd: Command): ApplyOk {
  const r = applyCommand(room, cmd, detCtx());
  assert.ok(r.ok, `команда ${cmd.c} упала: ${!r.ok ? r.msg : ''}`);
  return r;
}

export function tryRun(room: Room, cmd: Command): ApplyResult {
  return applyCommand(room, cmd, detCtx());
}

export function id(room: Room, name: string): string {
  return byName(room, name).id;
}
