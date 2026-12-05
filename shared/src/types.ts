// ============================================================
// Мафия по сети — общие типы для сервера и клиента.
// Файл — единый источник истины по модели данных игры.
// ============================================================

export type TeamId = 'city' | 'mafia' | 'maniac' | 'jester' | 'lovers';

export type RoleId =
  | 'civilian'
  | 'mafia'
  | 'don'
  | 'consigliere'
  | 'blackmailer'
  | 'detective'
  | 'sergeant'
  | 'journalist'
  | 'doctor'
  | 'nurse'
  | 'hooker'
  | 'bodyguard'
  | 'avenger'
  | 'hunter'
  | 'lawyer'
  | 'mayor'
  | 'maniac'
  | 'jester'
  | 'cupid';

export type PlayerId = string;

/** Состояние соединения игрока. Место за столом живёт отдельно от сокета. */
export type ConnStatus = 'online' | 'offline' | 'left';

export type GamePhaseId =
  | 'lobby'
  | 'night'
  | 'dawn'
  | 'hunterShot'
  | 'day'
  | 'vote'
  | 'lastWords'
  | 'ended';

export interface GamePhase {
  id: GamePhaseId;
  /** Сутки. Ночь первой раздачи = 1. */
  round: number;
  /** epoch ms, когда фаза кончится (авто-режим); null — ждём ведущего или бессрочно. */
  endsAt: number | null;
  paused: boolean;
}

export type DeathCause =
  | 'mafia'
  | 'maniac'
  | 'vote'
  | 'hunterShot'
  | 'avenger'
  | 'loversGrief'
  | 'autoAbsent'
  | 'quit';

export type CheckOutcome =
  | 'mafia'
  | 'clean'
  | 'team:city'
  | 'team:mafia'
  | 'team:maniac'
  | 'role';

export interface CheckResult {
  round: number;
  target: PlayerId;
  outcome: CheckOutcome;
  /** Точная роль, если outcome === 'role' (журналист). */
  role?: RoleId;
  /** В какие сутки результат выдан (у сержанта — round + 1). */
  deliveredRound: number;
}

// ------------------------------------------------------------
// Настройка партии
// ------------------------------------------------------------

export interface SlotSpec {
  role: RoleId;
  count: number;
}

export interface Timings {
  nightSec: number;
  discussionSec: number;
  voteSec: number;
  hunterShotSec: number;
  lastWordsSec: number;
  dawnSec: number;
}

export interface GameOptions {
  /** Раскрывать роль погибшего. */
  showRoleOnDeath: boolean;
  /** Казнь шута немедленно заканчивает партию его победой. */
  jesterEndsGame: boolean;
  /** Ночной чат мафии. */
  nightMafiaChat: boolean;
  /** 0 — выключено; иначе N ночей подряд offline = авто-смерть. */
  absentAutoKillAfterRounds: number;
  /** Разрешить за столом одновременно и доктора, и медсестру. */
  allowBothMedics: boolean;
}

export interface GameSetup {
  mode: 'auto' | 'host';
  slots: SlotSpec[];
  timings: Timings;
  options: GameOptions;
}

// ------------------------------------------------------------
// Ночные действия
// ------------------------------------------------------------

export type NightActionKind =
  | 'kill' // мафия: автор выстрела (дон, иначе старший живой)
  | 'check' // комиссар / сержант / консильере
  | 'checkDead' // журналист: точная роль мёртвого
  | 'heal' // доктор / медсестра
  | 'block' // путана
  | 'guard' // телохранитель
  | 'blackmail' // шантажист
  | 'maniacKill' // маньяк
  | 'link' // купидон: только первая ночь
  | 'pass';

export type NightAction =
  | { kind: 'kill'; target: PlayerId }
  | { kind: 'check'; target: PlayerId }
  | { kind: 'checkDead'; target: PlayerId }
  | { kind: 'heal'; target: PlayerId }
  | { kind: 'block'; target: PlayerId }
  | { kind: 'guard'; target: PlayerId }
  | { kind: 'blackmail'; target: PlayerId }
  | { kind: 'maniacKill'; target: PlayerId }
  | { kind: 'link'; a: PlayerId; b: PlayerId }
  | { kind: 'pass' };

// ------------------------------------------------------------
// Игрок. Живёт только в памяти сервера.
// ------------------------------------------------------------

export interface Player {
  id: PlayerId;
  name: string;
  /** 1..15, порядок за столом. 0 у ведущего (он не сидит). */
  seat: number;
  /** Ведущий в host-режиме: не играет, роли нет. */
  isHost: boolean;
  status: ConnStatus;
  /** sha256 секрета реконнекта. Секрет целиком клиенту, сюда не возвращаем. */
  reconnectSecretHash: string;
  lastSeenAt: number;
  /** Сколько ночей подряд офлайн. */
  offlineRounds: number;

  // --- игровые поля ---
  role: RoleId | null;
  alive: boolean;
  death: { round: number; cause: DeathCause } | null;
  /** Личная история проверок (комиссар/сержант/консильере/журналист). */
  checkLog: CheckResult[];
  /** Проверки сержанта, которые выдадут на следующем рассвете. */
  pendingChecks: CheckResult[];
  heal: { usedSelfHeal: boolean; lastTarget: PlayerId | null };
  lawyerDefenceUsed: boolean;
  mayorRevealed: boolean;
  loverWith: PlayerId | null;
  /** Сутки, в которые шантаж заткнул игрока (день тех же суток). */
  blackmailedUntilRound: number | null;
  /** Личная победа (шут). */
  personalWin: boolean;
}

// ------------------------------------------------------------
// События
// ------------------------------------------------------------

export type EventPayload =
  | { e: 'playerJoined'; playerId: PlayerId; name: string; seat: number }
  | { e: 'playerLeft'; playerId: PlayerId }
  | { e: 'hostAssigned'; playerId: PlayerId; name: string }
  | { e: 'setupChanged'; setup: GameSetup }
  | { e: 'gameStarted' }
  // 🔒 private: только конкретному сокету
  | { e: 'roleDealt'; role: RoleId }
  | { e: 'loversLinked'; with: PlayerId }
  | { e: 'checkResult'; r: CheckResult }
  | { e: 'saved'; target: PlayerId } // 🔒 private медику: атака отбита
  | { e: 'nightBegins'; round: number }
  | {
      e: 'dawnReport';
      deaths: { playerId: PlayerId; role?: RoleId }[];
      quiet: boolean;
    }
  | { e: 'dayBegins'; round: number }
  | { e: 'voteCast'; voter: PlayerId } // за кого — только ведущий видит
  | { e: 'mayorRevealed'; playerId: PlayerId }
  | { e: 'lawyerDefends'; lawyer: PlayerId; target: PlayerId }
  | { e: 'blackmailed' } // без имени: город знает, что кто-то заткнут
  | { e: 'lastWords'; playerId: PlayerId; text: string }
  | {
      e: 'executed';
      playerId: PlayerId;
      votesFor: number;
      votesTotal: number;
      role?: RoleId;
    }
  | { e: 'noExecution'; reason: 'tie' | 'supermajorityFailed' | 'noVotes' }
  | { e: 'loversGrief'; dead: PlayerId; grief: PlayerId }
  | { e: 'personalWin'; playerId: PlayerId }
  | {
      e: 'gameEnded';
      winner: TeamId | null;
      reason: string;
      standings: { playerId: PlayerId; role: RoleId; personalWin: boolean }[];
    }
  | { e: 'phaseChanged'; phase: GamePhaseId; round: number }
  | { e: 'hunterShot'; hunter: PlayerId; target: PlayerId | null }
  | { e: 'hunterMayShoot'; hunter: PlayerId }
  | { e: 'chat'; channel: 'day' | 'mafia'; from: PlayerId; name: string; text: string }
  | { e: 'hostMessage'; text: string };

export interface GameEvent {
  seq: number;
  round: number;
  phase: GamePhaseId;
  at: number;
  payload: EventPayload;
}

// ------------------------------------------------------------
// Итог разрешения ночи — только для ведущего и лога.
// ------------------------------------------------------------

export interface NightResolution {
  round: number;
  blocked: PlayerId[];
  killsAttempted: {
    attackerTeam: 'mafia' | 'maniac';
    target: PlayerId;
    author: PlayerId;
  }[];
  killsVoidedByBlock: PlayerId[];
  saved: { target: PlayerId; by: PlayerId }[];
  bodyguardDiedFor: PlayerId[];
  deaths: { player: PlayerId; cause: DeathCause }[];
  avengerRevenged: { avenger: PlayerId; killed: PlayerId } | null;
}

/** Токен реконнекта. Хранится у клиента в localStorage. */
export interface ReconnectToken {
  roomCode: string;
  playerId: PlayerId;
  secret: string;
}
