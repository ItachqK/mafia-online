import { createHash, randomBytes } from 'node:crypto';
import { LIMITS, MAX_PLAYERS, ROOM_TTL } from '@mafia/shared';
import type { GameSetup, PlayerId, ReconnectToken } from '@mafia/shared';
import type { Command } from '../engine/commands.js';
import { createRoom, genCode } from '../engine/state.js';
import type { Room } from '../engine/state.js';
import { RoomRuntime } from './RoomRuntime.js';

// ============================================================
// RoomManager: коды комнат, секреты реконнекта, TTL-уборка.
// ============================================================

export interface JoinResult {
  ok: true;
  runtime: RoomRuntime;
  playerId: PlayerId;
  token: ReconnectToken;
}

export interface JoinReject {
  ok: false;
  code: 'badCode' | 'full' | 'nameTaken' | 'inProgress' | 'badSetup';
  msg?: string;
}

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function newSecret(): string {
  return randomBytes(16).toString('hex');
}

export class RoomManager {
  private rooms = new Map<string, RoomRuntime>();
  private taken = new Set<string>();

  create(creatorName: string, setup: GameSetup, hooks: ConstructorParameters<typeof RoomRuntime>[1]): RoomRuntime {
    const ctx = { now: Date.now(), rng: Math.random };
    const code = genCode(ctx, this.taken);
    const room = createRoom(code, creatorName, setup, ctx);
    const runtime = new RoomRuntime(room, hooks);
    this.rooms.set(code, runtime);
    this.taken.add(code);
    return runtime;
  }

  get(code: string): RoomRuntime | undefined {
    return this.rooms.get(code.toUpperCase());
  }

  /** Код комнаты для выдачи игрокам. */
  codeOf(room: Room): string {
    return room.code;
  }

  delete(runtime: RoomRuntime): void {
    this.rooms.delete(runtime.room.code);
    this.taken.delete(runtime.room.code);
  }

  async join(runtime: RoomRuntime, name: string): Promise<JoinResult | JoinReject> {
    const room = runtime.room;
    if (room.phase.id !== 'lobby') {
      return { ok: false, code: 'inProgress', msg: 'Партия уже началась — войдите по коду возврата.' };
    }
    if (room.seats.length >= MAX_PLAYERS) {
      return { ok: false, code: 'full', msg: 'Стол полон.' };
    }
    const taken = [...room.players.values()].some(
      (p) => p.status !== 'left' && p.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) {
      return { ok: false, code: 'nameTaken', msg: 'Такое имя уже за столом.' };
    }
    const playerId = 'p_' + randomBytes(8).toString('hex');
    const secret = newSecret();
    const cmd: Command = {
      c: 'JOIN',
      name,
      playerId,
      secretHash: hashSecret(secret),
    };
    // JOIN идёт через ту же очередь: к моменту применения комната
    // могла уйти из лобби — тогда честно отклоняем.
    const applied = await runtime.enqueue(cmd);
    if (!applied.ok) {
      return { ok: false, code: 'inProgress', msg: 'Партия уже началась.' };
    }
    return { ok: true, runtime, playerId, token: { roomCode: room.code, playerId, secret } };
  }

  reconnect(code: string, secret: string): { playerId: PlayerId; room: Room } | null {
    const runtime = this.get(code);
    if (runtime === undefined) return null;
    const hash = hashSecret(secret);
    for (const p of runtime.room.players.values()) {
      if (p.reconnectSecretHash !== '' && p.reconnectSecretHash === hash) {
        return { playerId: p.id, room: runtime.room };
      }
    }
    return null;
  }

  /** Создателю выдаём токен сразу: он уже в комнате. */
  tokenFor(room: Room, playerId: PlayerId): ReconnectToken {
    const secret = newSecret();
    const player = room.players.get(playerId)!;
    player.reconnectSecretHash = hashSecret(secret);
    return { roomCode: room.code, playerId, secret };
  }

  /** Уборка: законченные и брошенные лобби. */
  sweep(now = Date.now()): void {
    for (const runtime of [...this.rooms.values()]) {
      const room = runtime.room;
      const lastEventAt = room.events.length > 0 ? room.events[room.events.length - 1].at : room.createdAt;
      const idle = now - lastEventAt;
      if (room.phase.id === 'ended' && idle > ROOM_TTL.endedMs && !runtime.hasOnlineSessions()) {
        runtime.close('Партия давно закончилась.');
        this.delete(runtime);
        continue;
      }
      if (room.phase.id === 'lobby' && !runtime.hasOnlineSessions() && idle > ROOM_TTL.emptyLobbyMs) {
        runtime.close('Лобби пустое.');
        this.delete(runtime);
      }
    }
  }

  /** Число живых комнат (для /healthz). */
  count(): number {
    return this.rooms.size;
  }

  startSweeping(intervalMs = 60_000): NodeJS.Timeout {
    return setInterval(() => this.sweep(), intervalMs);
  }
}
