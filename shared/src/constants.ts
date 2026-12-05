import type { GameOptions, Timings } from './types.js';

export const MIN_PLAYERS = 5;
export const MAX_PLAYERS = 15;
export const CODE_LENGTH = 5;
/** Алфавит кодов комнат без похожих символов (0/O, 1/I). */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const DEFAULT_TIMINGS: Timings = {
  nightSec: 60,
  discussionSec: 120,
  voteSec: 45,
  hunterShotSec: 30,
  lastWordsSec: 20,
  dawnSec: 7,
};

export const DEFAULT_OPTIONS: GameOptions = {
  showRoleOnDeath: true,
  jesterEndsGame: false,
  nightMafiaChat: true,
  absentAutoKillAfterRounds: 0,
  allowBothMedics: false,
};

/** Лимиты протокола. */
export const LIMITS = {
  maxFrameBytes: 4096,
  maxMsgPerSec: 5,
  maxNameLen: 24,
  maxChatLen: 500,
  authTimeoutMs: 8000,
  /** Сколько секунд ведущему даётся на реконнект, прежде чем комната умрёт. */
  hostGraceMs: 120_000,
};

/** TTL комнат для уборки. */
export const ROOM_TTL = {
  endedMs: 10 * 60_000,
  emptyLobbyMs: 60 * 60_000,
};

export const DEFAULT_SETUP_SLOTS: { role: string; count: number }[] = [
  { role: 'civilian', count: 3 },
  { role: 'mafia', count: 1 },
  { role: 'detective', count: 1 },
  { role: 'doctor', count: 1 },
];
