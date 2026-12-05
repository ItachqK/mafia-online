import {
  DEFAULT_OPTIONS,
  DEFAULT_TIMINGS,
  CODE_ALPHABET,
  CODE_LENGTH,
} from '@mafia/shared';
import type {
  GameEvent,
  GamePhase,
  GamePhaseId,
  GameSetup,
  NightAction,
  NightResolution,
  Player,
  PlayerId,
  EventPayload,
} from '@mafia/shared';

// Игрок и его id — общие типы: движок и протокол говорят об одном и том же.
export type { Player, PlayerId } from '@mafia/shared';

// ============================================================
// Полное состояние комнаты. Живёт ТОЛЬКО в памяти сервера.
// Клиентам уходят санифицированные вьюхи (engine/sanitize.ts).
// ============================================================

export interface Room {
  code: string;
  createdAt: number;
  creatorId: PlayerId;
  /** Ведущий в host-режиме; в auto — null. */
  hostId: PlayerId | null;
  setup: GameSetup;
  phase: GamePhase;
  players: Map<PlayerId, Player>;
  /** Порядок за столом. */
  seats: PlayerId[];
  /** Ходы текущей ночи. */
  nightActions: Map<PlayerId, NightAction>;
  lastNight: NightResolution | null;
  votes: Map<PlayerId, PlayerId | 'abstain'>;
  /** Защита адвоката на текущий день. */
  lawyerDefence: { lawyer: PlayerId; target: PlayerId } | null;
  /** Охотник, которому дать выстрел. */
  pendingHunter: PlayerId | null;
  /** Куда идти после выстрела охотника. */
  afterHunterGoto: 'day' | 'night';
  /** События, публичные всем. Сквозной seq. */
  events: GameEvent[];
  /** Ночной чат мафии. Не попадает в публичный лог. */
  mafiaChat: GameEvent[];
  /** Роли, которые ведущий раскрыл всем. */
  publicRevealed: Set<PlayerId>;
  winner: string | null;
  seq: number;
  /** Ошибки валидации лобби для UI (включая «не выбран ведущий»). */
  lobbyValidation: { code: string; msg: string }[];
  /** Чьи сейчас последние слова. */
  lastWordsOf: PlayerId | null;
  /** Остаток фазы в момент паузы, мс. */
  pausedRemainingMs: number | null;
}

export interface Ctx {
  now: number;
  rng: () => number;
}

/** Контекст, достаточный для событий и фаз (время без генератора). */
export interface TimeCtx {
  now: number;
}

/** Заводит пустую комнату в лобби. Создатель — игрок; в host-режиме
 *  ведущего назначает создатель командой ASSIGN_HOST (можно себя). */
export function createRoom(code: string, creatorName: string, setup: GameSetup, ctx: Ctx): Room {
  const host = createPlayer(genId(ctx), creatorName, 1, false, ctx);
  const room: Room = {
    code,
    createdAt: ctx.now,
    creatorId: host.id,
    hostId: null,
    setup: normalizedSetup(setup),
    phase: { id: 'lobby', round: 0, endsAt: null, paused: false },
    players: new Map(),
    seats: [],
    nightActions: new Map(),
    lastNight: null,
    votes: new Map(),
    lawyerDefence: null,
    pendingHunter: null,
    afterHunterGoto: 'day',
    events: [],
    mafiaChat: [],
    publicRevealed: new Set(),
    winner: null,
    seq: 0,
    lobbyValidation: [],
    lastWordsOf: null,
    pausedRemainingMs: null,
  };
  addPlayerToRoom(room, host, ctx);
  room.hostId = null;
  return room;
}

export function createPlayer(
  id: PlayerId,
  name: string,
  seat: number,
  isHost: boolean,
  ctx: Ctx,
): Player {
  return {
    id,
    name,
    seat,
    isHost,
    status: 'online',
    reconnectSecretHash: '',
    lastSeenAt: ctx.now,
    offlineRounds: 0,
    role: null,
    alive: true,
    death: null,
    checkLog: [],
    pendingChecks: [],
    heal: { usedSelfHeal: false, lastTarget: null },
    lawyerDefenceUsed: false,
    mayorRevealed: false,
    loverWith: null,
    blackmailedUntilRound: null,
    personalWin: false,
  };
}

export function addPlayerToRoom(room: Room, player: Player, ctx: Ctx): void {
  room.players.set(player.id, player);
  if (!player.isHost) room.seats.push(player.id);
  pushEvent(room, { e: 'playerJoined', playerId: player.id, name: player.name, seat: player.seat }, ctx);
}

export function nextSeat(room: Room): number {
  // Максимум + 1: номера не должны повторяться после пересадок ведущего.
  let max = 0;
  for (const id of room.seats) {
    const p = room.players.get(id);
    if (p !== undefined && p.seat > max) max = p.seat;
  }
  return max + 1;
}

export function seated(room: Room): Player[] {
  return room.seats
    .map((id) => room.players.get(id))
    .filter((p): p is Player => p !== undefined);
}

export function aliveSeated(room: Room): Player[] {
  return seated(room).filter((p) => p.alive);
}

export function livingCount(room: Room): number {
  return aliveSeated(room).length;
}

export function isAuto(room: Room): boolean {
  return room.setup.mode === 'auto';
}

export function pushEvent(room: Room, payload: EventPayload, ctx: TimeCtx): GameEvent {
  room.seq += 1;
  const ev: GameEvent = {
    seq: room.seq,
    round: room.phase.round,
    phase: room.phase.id,
    at: ctx.now,
    payload,
  };
  room.events.push(ev);
  // Лог растёт всю партию; при serialize режем, в памяти живёт весь.
  return ev;
}

export function pushMafiaEvent(room: Room, payload: EventPayload, ctx: TimeCtx): GameEvent {
  room.seq += 1;
  const ev: GameEvent = {
    seq: room.seq,
    round: room.phase.round,
    phase: room.phase.id,
    at: ctx.now,
    payload,
  };
  room.mafiaChat.push(ev);
  return ev;
}

export function setPhase(room: Room, id: GamePhaseId, endsAt: number | null, ctx: TimeCtx): void {
  room.phase = { id, round: room.phase.round, endsAt, paused: false };
  pushEvent(room, { e: 'phaseChanged', phase: id, round: room.phase.round }, ctx);
}

export function nextRound(room: Room, id: GamePhaseId, endsAt: number | null, ctx: TimeCtx): void {
  room.phase = { id, round: room.phase.round + 1, endsAt, paused: false };
  pushEvent(room, { e: 'phaseChanged', phase: id, round: room.phase.round }, ctx);
}

/** Авто-режим: конец фазы через N секунд; host-режим: ждём ведущего. */
export function autoEnd(room: Room, sec: number, ctx: Ctx): number | null {
  return isAuto(room) ? ctx.now + sec * 1000 : null;
}

export function genId(ctx: Ctx): PlayerId {
  return 'p_' + Math.floor(ctx.rng() * 1e12).toString(36) + ctx.now.toString(36);
}

export function genCode(ctx: Ctx, taken: Set<string>): string {
  for (let i = 0; i < 1000; i++) {
    let code = '';
    for (let j = 0; j < CODE_LENGTH; j++) {
      code += CODE_ALPHABET[Math.floor(ctx.rng() * CODE_ALPHABET.length)];
    }
    if (!taken.has(code)) return code;
  }
  throw new Error('no free room codes');
}

function normalizedSetup(setup: GameSetup): GameSetup {
  return {
    mode: setup.mode === 'host' ? 'host' : 'auto',
    slots: setup.slots.filter((s) => s.count > 0),
    timings: { ...DEFAULT_TIMINGS, ...setup.timings },
    options: { ...DEFAULT_OPTIONS, ...setup.options },
  };
}
