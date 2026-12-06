import type {
  CheckResult,
  GameEvent,
  GamePhase,
  GameSetup,
  NightAction,
  NightResolution,
  PlayerId,
  ReconnectToken,
  RoleId,
  TeamId,
} from './types.js';

// ============================================================
// C2S: клиент → сервер. Всё, кроме auth-сообщений, требует
// успешной авторизации и идёт в очередь комнаты.
// ============================================================

export type C2S =
  | { t: 'room.create'; name: string; setup: GameSetup }
  | { t: 'room.join'; code: string; name: string }
  | { t: 'auth.reconnect'; code: string; secret: string }
  | { t: 'sync.request' }
  | { t: 'setup.update'; setup: GameSetup }
  | { t: 'game.start' }
  | { t: 'night.action'; action: NightAction }
  | { t: 'hunter.shoot'; target: PlayerId | 'pass' }
  | { t: 'vote.cast'; target: PlayerId | 'abstain' }
  | { t: 'chat.send'; channel: 'day' | 'mafia'; text: string }
  | { t: 'lastWords'; text: string }
  | { t: 'lawyer.defend'; target: PlayerId }
  | { t: 'mayor.reveal' }
  // ── голос: сигналы WebRTC идут через сервер напрямую браузер-браузер ──
  | { t: 'rtc.signal'; to: PlayerId; data: unknown }
  | { t: 'host.assign'; playerId: PlayerId }
  // ── только host-режим, только от ведущего ──
  | { t: 'host.advance' }
  | { t: 'host.pause' }
  | { t: 'host.resume' }
  | { t: 'host.setTimer'; sec: number | null }
  | { t: 'host.actFor'; playerId: PlayerId; c2s: C2S }
  | { t: 'host.reveal'; playerId: PlayerId }
  | { t: 'host.endGame'; reason: string };

// ============================================================
// S2C: сервер → клиент
// ============================================================

export type AuthErrCode =
  | 'badCode'
  | 'full'
  | 'nameTaken'
  | 'badToken'
  | 'inProgress'
  | 'badSetup'
  | 'badMessage'
  | 'authTimeout'
  | 'rateLimited';

export type ErrCode =
  | 'notYourTurn'
  | 'wrongPhase'
  | 'badTarget'
  | 'notAllowed'
  | 'notHost'
  | 'validationFailed'
  | 'unknown';

export type S2C =
  /** Секрет выдаётся целиком ровно один раз — здесь и в localStorage клиента. */
  | { t: 'auth.ok'; token: ReconnectToken; view: View }
  | { t: 'auth.err'; code: AuthErrCode; msg?: string }
  | { t: 'state.sync'; view: View }
  | { t: 'event'; e: GameEvent }
  | { t: 'private'; e: GameEvent }
  | { t: 'rtc.signal'; from: PlayerId; data: unknown }
  | { t: 'error'; code: ErrCode; msg?: string }
  | { t: 'room.closed'; reason: string };

// ============================================================
// View: санифицированное состояние под конкретного наблюдателя.
// Ничего из этого не является «полным состоянием комнаты»:
// санитайзер строит вьюху с нуля.
// ============================================================

export type View = LobbyView | PlayerView | HostView;

export interface PlayerListItem {
  id: PlayerId;
  name: string;
  seat: number;
  online: boolean;
  alive: boolean;
  /** Только если: это вы; showRoleOnDeath и игрок мёртв; роль раскрыта ведущим; игра закончена. */
  role: RoleId | null;
  mayorRevealed: boolean;
}

export interface LobbyView {
  kind: 'lobby';
  roomCode: string;
  you: PlayerId;
  isCreator: boolean;
  /** Назначен ли вы ведущим (режим «с ведущим»). */
  youIsHost: boolean;
  mode: 'auto' | 'host';
  /** Кто сейчас ведущий; null — ещё не выбран. */
  hostName: string | null;
  /** id ведущего для короны за столом. */
  hostId: PlayerId | null;
  players: PlayerListItem[];
  setup: GameSetup;
  validation: { code: string; msg: string }[];
}

export type Prompt =
  | { k: 'nightAction'; role: RoleId; deadline: number | null }
  | { k: 'vote'; deadline: number | null }
  | { k: 'hunterShot'; deadline: number | null }
  | { k: 'lastWords'; deadline: number | null }
  | { k: 'sleep' }
  | { k: 'spectate' }
  | { k: 'wait' };

export interface PlayerView {
  kind: 'game';
  roomCode: string;
  you: PlayerId;
  phase: GamePhase;
  mode: 'auto' | 'host';
  yourRole: RoleId | null;
  yourLovers: PlayerId[];
  yourChecks: CheckResult[];
  blackmailedToday: boolean;
  players: PlayerListItem[];
  pendingAction: Prompt | null;
  voteState: { voted: PlayerId[]; notVoted: PlayerId[] } | null;
  events: GameEvent[];
  mafiaChat: GameEvent[];
  /** Участники голосового стола: игроки + ведущий, если есть. */
  voiceRoster: PlayerId[];
  winner: TeamId | null;
}

export interface HostPlayerItem extends PlayerListItem {
  role: RoleId | null; // ВСЕ роли, всегда
  checkLog: CheckResult[];
  loverWith: PlayerId | null;
  blackmailedUntilRound: number | null;
  offlineRounds: number;
  nightAction: NightAction | null;
  voteTarget: PlayerId | 'abstain' | null;
}

export interface HostView {
  kind: 'host';
  roomCode: string;
  you: PlayerId;
  /** id ведущего (обычно это вы). */
  hostId: PlayerId | null;
  phase: GamePhase;
  mode: 'host';
  players: HostPlayerItem[];
  setup: GameSetup;
  lastNight: NightResolution | null;
  pendingNightActors: PlayerId[];
  events: GameEvent[];
  /** Участники голосового стола: игроки + ведущий. */
  voiceRoster: PlayerId[];
  winner: TeamId | null;
}
