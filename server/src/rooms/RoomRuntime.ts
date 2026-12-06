import { LIMITS } from '@mafia/shared';
import type { PlayerId } from '@mafia/shared';
import type { Command } from '../engine/commands.js';
import type { ApplyResult } from '../engine/reducer.js';
import { applyCommand } from '../engine/reducer.js';
import type { Room } from '../engine/state.js';
import { buildView } from '../engine/sanitize.js';
import type { Ctx } from '../engine/state.js';
import { sendJson } from '../ws/json.js';
import type { Session } from '../ws/json.js';

// ============================================================
// RoomRuntime: одна комната = одна FIFO-очередь команд,
// один активный таймер фазы и набор сокет-сессий.
// ============================================================

export interface RoomHooks {
  /** Комната закрыта: сообщить всем и удалить. */
  onClosed: (room: Room) => void;
  /** Ведущий пропал (host-режим): запустить grace-таймер. */
  onHostLost: (room: Room) => void;
}

export class RoomRuntime {
  readonly room: Room;
  readonly sessions = new Map<string, Session>();
  private queue: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private timerEndsAt: number | null = null;
  private hostGraceTimer: NodeJS.Timeout | null = null;
  private hooks: RoomHooks;
  private liveCtx(): Ctx {
    return { now: Date.now(), rng: Math.random };
  }

  constructor(room: Room, hooks: RoomHooks) {
    this.room = room;
    this.hooks = hooks;
  }

  /** Все команды комнаты идут строго по очереди. */
  enqueue(cmd: Command): Promise<ApplyResult> {
    const run = this.queue.then(() => this.apply(cmd));
    // Ошибки внутри очереди не должны ронять цепочку.
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private apply(cmd: Command): ApplyResult {
    const before = { id: this.room.phase.id, endsAt: this.room.phase.endsAt, paused: this.room.phase.paused };
    const result = applyCommand(this.room, cmd, this.liveCtx());
    if (result.ok) {
      this.deliver(result.events.map((e) => e.seq), result.privates ?? []);
      this.broadcastViews();
      this.rescheduleTimer(before.endsAt);
      this.watchHostPresence();
    }
    return result;
  }

  /** События и приватные сообщения поверх полной синхронизации вьюх. */
  private deliver(publicSeqs: number[], privates: { playerId: string; event: unknown }[]): void {
    const bySeq = new Map<number, unknown>();
    for (const seq of publicSeqs) {
      const ev = this.room.events.find((e) => e.seq === seq);
      if (ev !== undefined) bySeq.set(seq, ev);
    }
    for (const session of this.sessions.values()) {
      for (const ev of bySeq.values()) {
        sendJson(session.ws, { t: 'event', e: ev });
      }
    }
    for (const p of privates) {
      for (const session of this.sessions.values()) {
        if (session.playerId === p.playerId) {
          sendJson(session.ws, { t: 'private', e: p.event });
        }
      }
    }
  }

  broadcastViews(): void {
    for (const session of this.sessions.values()) {
      if (session.playerId === null) continue;
      try {
        const view = buildView(this.room, session.playerId);
        sendJson(session.ws, { t: 'state.sync', view });
      } catch {
        // Наблюдателя нет в комнате — уберём на следующей чистке.
      }
    }
  }

  /** Один активный таймер фазы на комнату. */
  private rescheduleTimer(prevEndsAt: number | null): void {
    const endsAt = this.room.phase.endsAt;
    if (endsAt === prevEndsAt && this.timer !== null) return;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.timerEndsAt = endsAt;
    if (endsAt === null) return;
    const delay = Math.max(0, endsAt - Date.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      this.timerEndsAt = null;
      void this.enqueue({ c: 'TIMEOUT' });
    }, delay);
  }

  /** Ведущий offline в host-режиме — grace, потом комната умирает. */
  private watchHostPresence(): void {
    const hostId = this.room.hostId;
    if (this.room.setup.mode !== 'host' || hostId === null) return;
    const hostOnline = [...this.sessions.values()].some((s) => s.playerId === hostId);
    const hostPlayer = this.room.players.get(hostId);
    if (hostOnline || this.room.phase.id === 'ended') {
      if (this.hostGraceTimer !== null) {
        clearTimeout(this.hostGraceTimer);
        this.hostGraceTimer = null;
      }
      return;
    }
    if (this.hostGraceTimer === null && hostPlayer !== undefined) {
      this.hostGraceTimer = setTimeout(() => {
        this.hostGraceTimer = null;
        const stillOffline = ![...this.sessions.values()].some((s) => s.playerId === hostId);
        if (stillOffline && this.room.phase.id !== 'ended') {
          this.hooks.onClosed(this.room);
        }
      }, LIMITS.hostGraceMs);
    }
  }

  close(reason: string): void {
    for (const session of this.sessions.values()) {
      sendJson(session.ws, { t: 'room.closed', reason });
      session.ws.close(1000, reason);
    }
    this.sessions.clear();
    if (this.timer !== null) clearTimeout(this.timer);
    if (this.hostGraceTimer !== null) clearTimeout(this.hostGraceTimer);
  }

  /** Доставка адресному игроку (сигналы голоса, служебное). */
  sendToPlayer(playerId: PlayerId, payload: unknown): void {
    for (const session of this.sessions.values()) {
      if (session.playerId === playerId) sendJson(session.ws, payload);
    }
  }

  hasOnlineSessions(): boolean {
    return [...this.sessions.values()].some((s) => s.playerId !== null);
  }

  onlineCount(): number {
    return [...this.sessions.values()].filter((s) => s.playerId !== null).length;
  }
}
