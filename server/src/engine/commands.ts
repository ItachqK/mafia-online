import type { GameSetup, NightAction, PlayerId } from '@mafia/shared';

/**
 * Все входы игры — команды через per-room очередь, включая TIMEOUT
 * и действия ведущего. Движок не знает про сокеты.
 */
export type Command =
  | { c: 'JOIN'; name: string; playerId: PlayerId; secretHash: string }
  | { c: 'SET_CONN'; playerId: PlayerId; status: 'online' | 'offline' }
  | { c: 'PLAYER_LEFT'; playerId: PlayerId }
  | { c: 'SETUP_UPDATE'; actor: PlayerId; setup: GameSetup }
  | { c: 'ASSIGN_HOST'; actor: PlayerId; playerId: PlayerId }
  | { c: 'START'; actor: PlayerId }
  | { c: 'NIGHT_ACTION'; actor: PlayerId; action: NightAction }
  | { c: 'VOTE'; actor: PlayerId; target: PlayerId | 'abstain' }
  | { c: 'CHAT'; actor: PlayerId; channel: 'day' | 'mafia'; text: string }
  | { c: 'LAST_WORDS'; actor: PlayerId; text: string }
  | { c: 'LAWYER_DEFEND'; actor: PlayerId; target: PlayerId }
  | { c: 'MAYOR_REVEAL'; actor: PlayerId }
  | { c: 'HUNTER_SHOOT'; actor: PlayerId; target: PlayerId | 'pass' }
  // ── только host-режим, только от hostId ──
  | { c: 'HOST_ADVANCE'; actor: PlayerId }
  | { c: 'HOST_PAUSE'; actor: PlayerId }
  | { c: 'HOST_RESUME'; actor: PlayerId }
  | { c: 'HOST_SET_TIMER'; actor: PlayerId; sec: number | null }
  | { c: 'HOST_ACT_FOR'; actor: PlayerId; playerId: PlayerId; inner: PlayerCommand }
  | { c: 'HOST_REVEAL'; actor: PlayerId; playerId: PlayerId }
  | { c: 'HOST_END_GAME'; actor: PlayerId; reason: string }
  /** Часы фазы дотянули. Генерируется RoomRuntime, не клиентами. */
  | { c: 'TIMEOUT' };

/** Команды, которые ведущий может выполнить за игрока. */
export type PlayerCommand = Extract<
  Command,
  | { c: 'NIGHT_ACTION' }
  | { c: 'VOTE' }
  | { c: 'CHAT' }
  | { c: 'LAST_WORDS' }
  | { c: 'LAWYER_DEFEND' }
  | { c: 'MAYOR_REVEAL' }
  | { c: 'HUNTER_SHOOT' }
>;

export function isPlayerCommand(cmd: Command): cmd is PlayerCommand {
  const c = cmd.c;
  return (
    c === 'NIGHT_ACTION' ||
    c === 'VOTE' ||
    c === 'CHAT' ||
    c === 'LAST_WORDS' ||
    c === 'LAWYER_DEFEND' ||
    c === 'MAYOR_REVEAL' ||
    c === 'HUNTER_SHOOT'
  );
}
