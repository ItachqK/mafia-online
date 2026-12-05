import {
  LIMITS,
  MAX_PLAYERS,
  canStart,
  validateSetup,
} from '@mafia/shared';
import type {
  ErrCode,
  EventPayload,
  GameEvent,
  PlayerId,
  RoleId,
  TeamId,
} from '@mafia/shared';
import type { Command, PlayerCommand } from './commands.js';
import { isPlayerCommand } from './commands.js';
import { applyDayDeath, pendingNightActors, resolveNight, validateNightTarget } from './night.js';
import type { Ctx, Room } from './state.js';
import {
  addPlayerToRoom,
  aliveSeated,
  autoEnd,
  createPlayer,
  isAuto,
  nextRound,
  nextSeat,
  pushEvent,
  pushMafiaEvent,
  seated,
  setPhase,
} from './state.js';
import { checkWin } from './wincheck.js';
import { canVote, decideExecution, eligibleVoters, tallyVotes } from './vote.js';

// ============================================================
// Единая точка входа игры: applyCommand(room, cmd, ctx).
// Мутирует комнату, возвращает события. Чисто от IO: ни сокетов,
// ни таймеров, ни Date.now — только ctx-инъекция.
// ============================================================

export interface PrivateMsg {
  playerId: PlayerId;
  event: GameEvent;
}

export interface ApplyOk {
  ok: true;
  events: GameEvent[];
  privates: PrivateMsg[];
  /** Ответ для ws-слоя (id/secret нового игрока и т.п.). */
  result?: Record<string, unknown>;
}

export interface ApplyErr {
  ok: false;
  error: ErrCode;
  msg: string;
}

export type ApplyResult = ApplyOk | ApplyErr;

interface Out {
  events: GameEvent[];
  privates: PrivateMsg[];
}

function out(): Out {
  return { events: [], privates: [] };
}

function push(room: Room, o: Out, payload: EventPayload, ctx: Ctx): void {
  o.events.push(pushEvent(room, payload, ctx));
}

function privateTo(room: Room, o: Out, playerId: PlayerId, payload: EventPayload, ctx: Ctx): void {
  room.seq += 1;
  const event: GameEvent = {
    seq: room.seq,
    round: room.phase.round,
    phase: room.phase.id,
    at: ctx.now,
    payload,
  };
  o.privates.push({ playerId, event });
}

function err(error: ErrCode, msg: string): ApplyErr {
  return { ok: false, error, msg };
}

export function applyCommand(room: Room, cmd: Command, ctx: Ctx): ApplyResult {
  const o = out();
  const r = dispatch(room, cmd, ctx, o);
  if (!r.ok) return r;
  return { ok: true, events: o.events, privates: o.privates, result: r.result };
}

function dispatch(room: Room, cmd: Command, ctx: Ctx, o: Out): ApplyResult {
  switch (cmd.c) {
    case 'JOIN':
      return cmdJoin(room, cmd, ctx, o);
    case 'SET_CONN':
      return cmdSetConn(room, cmd, ctx, o);
    case 'PLAYER_LEFT':
      return cmdLeft(room, cmd, ctx, o);
    case 'SETUP_UPDATE':
      return cmdSetupUpdate(room, cmd, ctx, o);
    case 'ASSIGN_HOST':
      return cmdAssignHost(room, cmd, ctx, o);
    case 'START':
      return cmdStart(room, cmd, ctx, o);
    case 'NIGHT_ACTION':
      return cmdNightAction(room, cmd, ctx, o);
    case 'HUNTER_SHOOT':
      return cmdHunterShoot(room, cmd, ctx, o);
    case 'VOTE':
      return cmdVote(room, cmd, ctx, o);
    case 'CHAT':
      return cmdChat(room, cmd, ctx, o);
    case 'LAST_WORDS':
      return cmdLastWords(room, cmd, ctx, o);
    case 'LAWYER_DEFEND':
      return cmdLawyerDefend(room, cmd, ctx, o);
    case 'MAYOR_REVEAL':
      return cmdMayorReveal(room, cmd, ctx, o);
    case 'HOST_ADVANCE':
      return cmdHostAdvance(room, cmd, ctx, o);
    case 'HOST_PAUSE':
      return cmdHostPause(room, cmd, ctx, o);
    case 'HOST_RESUME':
      return cmdHostResume(room, cmd, ctx, o);
    case 'HOST_SET_TIMER':
      return cmdHostSetTimer(room, cmd, ctx, o);
    case 'HOST_ACT_FOR':
      return cmdHostActFor(room, cmd, ctx, o);
    case 'HOST_REVEAL':
      return cmdHostReveal(room, cmd, ctx, o);
    case 'HOST_END_GAME':
      return cmdHostEndGame(room, cmd, ctx, o);
    case 'TIMEOUT':
      return cmdTimeout(room, ctx, o);
    default:
      return err('unknown', 'Неизвестная команда.');
  }
}

// ------------------------------------------------------------
// Лобби
// ------------------------------------------------------------

function cmdJoin(room: Room, cmd: Extract<Command, { c: 'JOIN' }>, ctx: Ctx, o: Out): ApplyResult {
  if (room.phase.id !== 'lobby') return err('wrongPhase', 'Партия уже началась.');
  const name = cmd.name.trim().slice(0, LIMITS.maxNameLen);
  if (name.length === 0) return err('notAllowed', 'Имя не может быть пустым.');
  if (seated(room).length >= MAX_PLAYERS) return err('notAllowed', 'Стол полон.');
  if ([...room.players.values()].some((p) => p.status !== 'left' && p.name === name)) {
    return err('notAllowed', 'Имя уже занято.');
  }
  const player = createPlayer(cmd.playerId, name, nextSeat(room), false, ctx);
  player.reconnectSecretHash = cmd.secretHash;
  addPlayerToRoom(room, player, ctx);
  refreshLobbyValidation(room);
  return { ok: true, events: o.events, privates: o.privates, result: { playerId: player.id } };
}

function cmdSetConn(
  room: Room,
  cmd: Extract<Command, { c: 'SET_CONN' }>,
  ctx: Ctx,
  _o: Out,
): ApplyResult {
  const p = room.players.get(cmd.playerId);
  if (p === undefined) return err('notAllowed', 'Нет такого игрока.');
  p.status = cmd.status;
  p.lastSeenAt = ctx.now;
  if (cmd.status === 'online') p.offlineRounds = 0;
  return { ok: true, events: [], privates: [] };
}

function cmdLeft(room: Room, cmd: Extract<Command, { c: 'PLAYER_LEFT' }>, ctx: Ctx, o: Out): ApplyResult {
  const p = room.players.get(cmd.playerId);
  if (p === undefined) return err('notAllowed', 'Нет такого игрока.');

  if (room.phase.id === 'lobby') {
    p.status = 'left';
    room.seats = room.seats.filter((id) => id !== p.id);
    push(room, o, { e: 'playerLeft', playerId: p.id }, ctx);
    refreshLobbyValidation(room);
    return { ok: true, events: o.events, privates: o.privates };
  }

  // Посреди партии выход = немедленная смерть (иначе ломается паритет).
  p.status = 'left';
  if (p.alive) {
    p.alive = false;
    p.death = { round: room.phase.round, cause: 'quit' };
    push(room, o, { e: 'hostMessage', text: `${p.name} покинул партию.` }, ctx);
    applyDayDeath(room, p.id, 'quit', ctx);
    // Фазу не трогаем: голосование/ночь продолжаются, победа
    // проверится на ближайшем разрешении. Исключение — уже конец.
    const winner = checkWin(room);
    if (winner !== null) endGame(room, ctx, o, winner, `${p.name} ушёл, и этим всё сказано.`);
  }
  return { ok: true, events: o.events, privates: o.privates };
}

function cmdSetupUpdate(
  room: Room,
  cmd: Extract<Command, { c: 'SETUP_UPDATE' }>,
  ctx: Ctx,
  o: Out,
): ApplyResult {
  if (room.phase.id !== 'lobby') return err('wrongPhase', 'Партия уже началась.');
  const isHost = room.setup.mode === 'host' && cmd.actor === room.hostId;
  if (cmd.actor !== room.creatorId && !isHost) {
    return err('notAllowed', 'Настройки меняет создатель или ведущий.');
  }
  room.setup = {
    ...room.setup,
    slots: cmd.setup.slots.filter((s) => s.count > 0),
    timings: { ...room.setup.timings, ...cmd.setup.timings },
    options: { ...room.setup.options, ...cmd.setup.options },
  };
  refreshLobbyValidation(room);
  push(room, o, { e: 'setupChanged', setup: room.setup }, ctx);
  return { ok: true, events: o.events, privates: o.privates };
}

// ------------------------------------------------------------
// Назначение ведущего (host-режим, лобби, только создатель)
// ------------------------------------------------------------

function cmdAssignHost(
  room: Room,
  cmd: Extract<Command, { c: 'ASSIGN_HOST' }>,
  ctx: Ctx,
  o: Out,
): ApplyResult {
  if (room.phase.id !== 'lobby') return err('wrongPhase', 'Ведущего назначают до старта.');
  if (room.setup.mode !== 'host') return err('notAllowed', 'Эта партия идёт без ведущего.');
  if (cmd.actor !== room.creatorId) return err('notAllowed', 'Ведущего назначает создатель комнаты.');
  const target = room.players.get(cmd.playerId);
  if (target === undefined || target.status === 'left') return err('badTarget', 'Такого игрока нет.');
  if (target.isHost) return err('notAllowed', `${target.name} уже ведущий.`);
  if (target.id === room.creatorId && room.hostId === target.id) {
    return err('notAllowed', 'Вы уже ведущий.');
  }

  // Прежний ведущий, если был, возвращается за стол.
  if (room.hostId !== null) {
    const prev = room.players.get(room.hostId);
    if (prev !== undefined) {
      prev.isHost = false;
      prev.seat = nextSeat(room);
      room.seats.push(prev.id);
    }
  }
  // Новый ведущий покидает стол.
  target.isHost = true;
  target.seat = 0;
  room.seats = room.seats.filter((id) => id !== target.id);
  room.hostId = target.id;

  push(room, o, { e: 'hostAssigned', playerId: target.id, name: target.name }, ctx);
  refreshLobbyValidation(room);
  return { ok: true, events: o.events, privates: o.privates };
}

function refreshLobbyValidation(room: Room): void {
  const errors: { code: string; msg: string }[] = validateSetup(
    seated(room).length,
    room.setup.slots,
    { allowBothMedics: room.setup.options.allowBothMedics },
  );
  if (room.setup.mode === 'host' && room.hostId === null) {
    errors.push({ code: 'noHost', msg: 'Назначьте ведущего: нажмите «★ ведущий» рядом с игроком.' });
  }
  room.lobbyValidation = errors;
}

// ------------------------------------------------------------
// Старт и раздача
// ------------------------------------------------------------

function cmdStart(room: Room, cmd: Extract<Command, { c: 'START' }>, ctx: Ctx, o: Out): ApplyResult {
  if (room.phase.id !== 'lobby') return err('wrongPhase', 'Партия уже началась.');
  const startedByHost = room.setup.mode === 'host' && cmd.actor === room.hostId;
  const startedByCreator = room.setup.mode === 'auto' && cmd.actor === room.creatorId;
  if (!startedByHost && !startedByCreator) {
    return err(
      'notAllowed',
      room.setup.mode === 'host'
        ? 'Партию начинает назначенный ведущий.'
        : 'Начать может только создатель партии.',
    );
  }
  if (room.setup.mode === 'host' && room.hostId === null) {
    return err('validationFailed', 'Сначала назначьте ведущего.');
  }
  if (!canStart(seated(room).length, room.setup.slots, { allowBothMedics: room.setup.options.allowBothMedics })) {
    return err('validationFailed', 'Расклад не сходится — проверьте настройки.');
  }

  // Раздача: пул ролей, перемешанный ctx.rng.
  const pool: RoleId[] = [];
  for (const slot of room.setup.slots) {
    for (let i = 0; i < slot.count; i++) pool.push(slot.role);
  }
  shuffle(pool, ctx.rng);
  const seatedPlayers = seated(room);
  for (let i = 0; i < seatedPlayers.length; i++) {
    seatedPlayers[i].role = pool[i] ?? 'civilian';
  }

  push(room, o, { e: 'gameStarted' }, ctx);
  for (const p of seatedPlayers) {
    privateTo(room, o, p.id, { e: 'roleDealt', role: p.role! }, ctx);
  }

  room.phase = { id: 'night', round: 1, endsAt: autoEnd(room, room.setup.timings.nightSec, ctx), paused: false };
  push(room, o, { e: 'nightBegins', round: 1 }, ctx);

  // Ночь без единого актора не должна висеть.
  if (pendingNightActors(room).length === 0) {
    finishNight(room, ctx, o);
  }
  return { ok: true, events: o.events, privates: o.privates };
}

// ------------------------------------------------------------
// Ночь
// ------------------------------------------------------------

function cmdNightAction(
  room: Room,
  cmd: Extract<Command, { c: 'NIGHT_ACTION' }>,
  ctx: Ctx,
  o: Out,
): ApplyResult {
  if (room.phase.id !== 'night') return err('wrongPhase', 'Сейчас не ночь.');
  const actor = room.players.get(cmd.actor);
  if (actor === undefined || actor.isHost) return err('notAllowed', 'Вы не за столом.');
  if (!actor.alive) return err('notAllowed', 'Погибшие не ходят.');
  if (room.nightActions.has(actor.id)) return err('notYourTurn', 'Ход уже сделан.');
  const bad = validateNightTarget(room, actor, cmd.action);
  if (bad !== null) return err('badTarget', bad);

  room.nightActions.set(actor.id, cmd.action);
  maybeResolveNight(room, ctx, o);
  return { ok: true, events: o.events, privates: o.privates };
}

function maybeResolveNight(room: Room, ctx: Ctx, o: Out): void {
  const pending = pendingNightActors(room).filter((p) => !room.nightActions.has(p.id));
  if (pending.length === 0) finishNight(room, ctx, o);
}

function finishNight(room: Room, ctx: Ctx, o: Out): void {
  // 1. Выдача отложенных проверок сержанта с прошлой ночи.
  for (const p of seated(room)) {
    const due = p.pendingChecks.filter((c) => c.deliveredRound <= room.phase.round);
    if (due.length > 0) {
      p.pendingChecks = p.pendingChecks.filter((c) => c.deliveredRound > room.phase.round);
      p.checkLog.push(...due);
      for (const c of due) privateTo(room, o, p.id, { e: 'checkResult', r: c }, ctx);
    }
  }

  // 2. Снимок длины личных логов — чтобы выдать только новые проверки.
  const logLen = new Map<PlayerId, number>();
  for (const p of seated(room)) logLen.set(p.id, p.checkLog.length);

  // 3. Разрешение ночи.
  const { resolution, pendingHunter } = resolveNight(room, ctx);
  room.lastNight = resolution;

  // Приватные результаты проверок этой ночи.
  for (const p of seated(room)) {
    const from = logLen.get(p.id) ?? 0;
    for (const c of p.checkLog.slice(from)) {
      privateTo(room, o, p.id, { e: 'checkResult', r: c }, ctx);
    }
  }
  // Приватное «спасение» медику.
  for (const saved of resolution.saved) {
    const healer = [...room.nightActions.entries()].find(
      ([, a]) => a.kind === 'heal' && a.target === saved.target,
    );
    if (healer !== undefined) privateTo(room, o, healer[0], { e: 'saved', target: saved.target }, ctx);
  }

  // Приватное знакомство влюблённых.
  for (const [, a] of room.nightActions) {
    if (a.kind !== 'link') continue;
    const pa = room.players.get(a.a)!;
    const pb = room.players.get(a.b)!;
    if (pa.loverWith === a.b && pb.loverWith === a.a) {
      privateTo(room, o, a.a, { e: 'loversLinked', with: a.b }, ctx);
      privateTo(room, o, a.b, { e: 'loversLinked', with: a.a }, ctx);
    }
  }

  // 4. Прогул офлайна.
  const absentDeaths = applyAbsentRule(room, ctx, o);

  // 5. Отчёт рассвета: ночные смерти + выбывшие за прогул.
  const showRole = room.setup.options.showRoleOnDeath;
  const allDeaths = [...resolution.deaths, ...absentDeaths];
  push(
    room,
    o,
    {
      e: 'dawnReport',
      deaths: allDeaths.map((d) => {
        const p = room.players.get(d.player)!;
        return { playerId: d.player, role: showRole ? (p.role ?? undefined) : undefined };
      }),
      quiet: allDeaths.length === 0,
    },
    ctx,
  );

  // 6. Ночной шантаж объявляется без имени цели.
  if (hasBlackmailThisNight(room)) {
    push(room, o, { e: 'blackmailed' }, ctx);
  }

  room.pendingHunter = pendingHunter;
  room.afterHunterGoto = 'day';

  // 7. Победа после ночных смертей.
  const winner = checkWin(room);
  if (winner !== null) {
    endGame(room, ctx, o, winner, 'Ночная бойня решила исход.');
    return;
  }

  // 8. Рассвет (короткая пауза, чтобы прочитать отчёт).
  setPhase(room, 'dawn', autoEnd(room, room.setup.timings.dawnSec, ctx), ctx);
  // Очистка ночи.
  room.nightActions = new Map();
}

function hasBlackmailThisNight(room: Room): boolean {
  return seated(room).some((p) => p.blackmailedUntilRound === room.phase.round);
}

function applyAbsentRule(room: Room, ctx: Ctx, o: Out): { player: PlayerId; cause: 'autoAbsent' }[] {
  const limit = room.setup.options.absentAutoKillAfterRounds;
  const deaths: { player: PlayerId; cause: 'autoAbsent' }[] = [];
  for (const p of aliveSeated(room)) {
    if (p.status === 'offline') {
      p.offlineRounds += 1;
      if (limit > 0 && p.offlineRounds >= limit) {
        p.alive = false;
        p.death = { round: room.phase.round, cause: 'autoAbsent' };
        deaths.push({ player: p.id, cause: 'autoAbsent' });
        push(room, o, { e: 'hostMessage', text: `${p.name} пропустил ${limit} ночей подряд и выбывает.` }, ctx);
      }
    } else if (p.status === 'online') {
      p.offlineRounds = 0;
    }
  }
  return deaths;
}

// ------------------------------------------------------------
// День, суд, последние слова
// ------------------------------------------------------------

function enterDay(room: Room, ctx: Ctx, o: Out): void {
  push(room, o, { e: 'dayBegins', round: room.phase.round }, ctx);
  setPhase(room, 'day', autoEnd(room, room.setup.timings.discussionSec, ctx), ctx);
}

function enterVote(room: Room, ctx: Ctx, o: Out): void {
  setPhase(room, 'vote', autoEnd(room, room.setup.timings.voteSec, ctx), ctx);
}

function enterNight(room: Room, ctx: Ctx, o: Out): void {
  room.votes = new Map();
  room.lawyerDefence = null;
  room.pendingHunter = null;
  room.lastWordsOf = null;
  nextRound(room, 'night', autoEnd(room, room.setup.timings.nightSec, ctx), ctx);
  push(room, o, { e: 'nightBegins', round: room.phase.round }, ctx);
  if (pendingNightActors(room).length === 0) finishNight(room, ctx, o);
}

function afterDeaths(room: Room, ctx: Ctx, o: Out, hunter: PlayerId | null, goto: 'day' | 'night'): void {
  const winner = checkWin(room);
  if (winner !== null) {
    endGame(room, ctx, o, winner, 'Город высказался.');
    return;
  }
  if (hunter !== null) {
    room.pendingHunter = hunter;
    room.afterHunterGoto = goto;
    push(room, o, { e: 'hunterMayShoot', hunter }, ctx);
    setPhase(room, 'hunterShot', autoEnd(room, room.setup.timings.hunterShotSec, ctx), ctx);
    return;
  }
  if (goto === 'night') enterNight(room, ctx, o);
  else enterDay(room, ctx, o);
}

function cmdVote(room: Room, cmd: Extract<Command, { c: 'VOTE' }>, ctx: Ctx, o: Out): ApplyResult {
  if (room.phase.id !== 'vote') return err('wrongPhase', 'Сейчас не голосование.');
  const actor = room.players.get(cmd.actor);
  if (actor === undefined || actor.isHost) return err('notAllowed', 'Вы не за столом.');
  if (!canVote(room, actor)) return err('notAllowed', 'Вы не можете голосовать сегодня.');
  if (room.votes.has(actor.id)) return err('notYourTurn', 'Голос уже отдан.');
  if (cmd.target !== 'abstain') {
    const target = room.players.get(cmd.target);
    if (target === undefined || !target.alive || target.isHost) return err('badTarget', 'Такого кандидата нет.');
  }
  room.votes.set(actor.id, cmd.target);
  push(room, o, { e: 'voteCast', voter: actor.id }, ctx);
  maybeResolveVote(room, ctx, o);
  return { ok: true, events: o.events, privates: o.privates };
}

function maybeResolveVote(room: Room, ctx: Ctx, o: Out): void {
  const notVoted = eligibleVoters(room).filter((p) => !room.votes.has(p.id));
  if (notVoted.length === 0) resolveVote(room, ctx, o);
}

function resolveVote(room: Room, ctx: Ctx, o: Out): void {
  const tally = tallyVotes(room);
  const decision = decideExecution(room, tally);
  room.lawyerDefence = null;

  if (decision.kind === 'none') {
    push(room, o, { e: 'noExecution', reason: decision.reason }, ctx);
    afterDeaths(room, ctx, o, null, 'night');
    return;
  }

  const executed = room.players.get(decision.playerId)!;
  const showRole = room.setup.options.showRoleOnDeath;
  push(
    room,
    o,
    {
      e: 'executed',
      playerId: executed.id,
      votesFor: decision.votesFor,
      votesTotal: decision.votesTotal,
      role: showRole ? (executed.role ?? undefined) : undefined,
    },
    ctx,
  );

  const { hunter } = applyDayDeath(room, executed.id, 'vote', ctx);
  const hunterAfter = executed.role === 'hunter' ? executed.id : hunter;

  // Шут казнён — его личная победа.
  if (executed.role === 'jester') {
    executed.personalWin = true;
    push(room, o, { e: 'personalWin', playerId: executed.id }, ctx);
    if (room.setup.options.jesterEndsGame) {
      endGame(room, ctx, o, 'jester', 'Город казнил шута.');
      return;
    }
  }

  // Последние слова — даже если казнь решила исход партии:
  // город должен услышать казнённого, победа проверится после.
  room.lastWordsOf = executed.id;
  room.pendingHunter = hunterAfter;
  room.afterHunterGoto = 'night';
  setPhase(room, 'lastWords', autoEnd(room, room.setup.timings.lastWordsSec, ctx), ctx);
}

function cmdLastWords(room: Room, cmd: Extract<Command, { c: 'LAST_WORDS' }>, ctx: Ctx, o: Out): ApplyResult {
  if (room.phase.id !== 'lastWords') return err('wrongPhase', 'Сейчас не последние слова.');
  if (room.lastWordsOf !== cmd.actor) return err('notYourTurn', 'Слово дают казнённому.');
  const text = cmd.text.trim().slice(0, LIMITS.maxChatLen);
  const p = room.players.get(cmd.actor)!;
  push(room, o, { e: 'lastWords', playerId: p.id, text }, ctx);
  finishLastWords(room, ctx, o);
  return { ok: true, events: o.events, privates: o.privates };
}

function finishLastWords(room: Room, ctx: Ctx, o: Out): void {
  const hunter = room.pendingHunter;
  room.lastWordsOf = null;
  room.pendingHunter = null;
  afterDeaths(room, ctx, o, hunter, 'night');
}

function cmdHunterShoot(room: Room, cmd: Extract<Command, { c: 'HUNTER_SHOOT' }>, ctx: Ctx, o: Out): ApplyResult {
  if (room.phase.id !== 'hunterShot') return err('wrongPhase', 'Охотник не стреляет.');
  if (room.pendingHunter !== cmd.actor) return err('notYourTurn', 'Выстрел не ваш.');
  const actor = room.players.get(cmd.actor)!;
  let hunter: PlayerId | null = null;
  if (cmd.target !== 'pass') {
    const target = room.players.get(cmd.target);
    if (target === undefined || !target.alive || target.isHost || target.id === actor.id) {
      return err('badTarget', 'Такой цели нет.');
    }
    push(room, o, { e: 'hunterShot', hunter: actor.id, target: target.id }, ctx);
    const trig = applyDayDeath(room, target.id, 'hunterShot', ctx);
    hunter = trig.hunter;
  } else {
    push(room, o, { e: 'hunterShot', hunter: actor.id, target: null }, ctx);
  }
  room.pendingHunter = null;
  const goto = room.afterHunterGoto;
  afterDeaths(room, ctx, o, hunter, goto);
  return { ok: true, events: o.events, privates: o.privates };
}

// ------------------------------------------------------------
// Дневные способности
// ------------------------------------------------------------

function cmdLawyerDefend(room: Room, cmd: Extract<Command, { c: 'LAWYER_DEFEND' }>, ctx: Ctx, o: Out): ApplyResult {
  if (room.phase.id !== 'day' && room.phase.id !== 'vote') return err('wrongPhase', 'Не время защиты.');
  const actor = room.players.get(cmd.actor);
  if (actor === undefined || actor.role !== 'lawyer' || !actor.alive) return err('notAllowed', 'Вы не адвокат.');
  if (actor.lawyerDefenceUsed) return err('notAllowed', 'Защита уже потрачена.');
  const target = room.players.get(cmd.target);
  if (target === undefined || !target.alive || target.isHost) return err('badTarget', 'Защищать можно живого игрока.');
  actor.lawyerDefenceUsed = true;
  room.lawyerDefence = { lawyer: actor.id, target: target.id };
  push(room, o, { e: 'lawyerDefends', lawyer: actor.id, target: target.id }, ctx);
  return { ok: true, events: o.events, privates: o.privates };
}

function cmdMayorReveal(room: Room, cmd: Extract<Command, { c: 'MAYOR_REVEAL' }>, ctx: Ctx, o: Out): ApplyResult {
  if (room.phase.id !== 'day' && room.phase.id !== 'vote') return err('wrongPhase', 'Не время раскрытия.');
  const actor = room.players.get(cmd.actor);
  if (actor === undefined || actor.role !== 'mayor' || !actor.alive) return err('notAllowed', 'Вы не мэр.');
  if (actor.mayorRevealed) return err('notAllowed', 'Мэр уже раскрылся.');
  actor.mayorRevealed = true;
  push(room, o, { e: 'mayorRevealed', playerId: actor.id }, ctx);
  return { ok: true, events: o.events, privates: o.privates };
}

function cmdChat(room: Room, cmd: Extract<Command, { c: 'CHAT' }>, ctx: Ctx, o: Out): ApplyResult {
  const actor = room.players.get(cmd.actor);
  if (actor === undefined) return err('notAllowed', 'Нет такого игрока.');
  const text = cmd.text.trim().slice(0, LIMITS.maxChatLen);
  if (text.length === 0) return err('notAllowed', 'Пустое сообщение.');
  if (!actor.alive) return err('notAllowed', 'Мёртвые молчат.');

  if (cmd.channel === 'mafia') {
    if (!room.setup.options.nightMafiaChat) return err('notAllowed', 'Ночной чат мафии выключен.');
    if (room.phase.id !== 'night') return err('wrongPhase', 'Мафия совещается только ночью.');
    if (actor.role === null || !isMafiaRole(actor.role)) return err('notAllowed', 'Это не ваш канал.');
    pushMafiaEvent(room, { e: 'chat', channel: 'mafia', from: actor.id, name: actor.name, text }, ctx);
    return { ok: true, events: [], privates: [] };
  }

  // Дневной канал.
  if (room.phase.id !== 'day' && room.phase.id !== 'vote') return err('wrongPhase', 'Город говорит днём.');
  if (actor.blackmailedUntilRound === room.phase.round) {
    return err('notAllowed', 'Шантажист зашил вам рот на сегодня.');
  }
  push(room, o, { e: 'chat', channel: 'day', from: actor.id, name: actor.name, text }, ctx);
  return { ok: true, events: o.events, privates: o.privates };
}

function isMafiaRole(role: RoleId): boolean {
  return role === 'mafia' || role === 'don' || role === 'consigliere' || role === 'blackmailer';
}

// ------------------------------------------------------------
// Ведущий
// ------------------------------------------------------------

function requireHost(room: Room, actor: PlayerId): ApplyErr | null {
  if (room.setup.mode !== 'host') return err('notHost', 'Эта партия без ведущего.');
  if (room.hostId !== actor) return err('notHost', 'Вы не ведущий.');
  return null;
}

function cmdHostAdvance(room: Room, cmd: Extract<Command, { c: 'HOST_ADVANCE' }>, ctx: Ctx, o: Out): ApplyResult {
  const e = requireHost(room, cmd.actor);
  if (e !== null) return e;
  switch (room.phase.id) {
    case 'night':
      finishNight(room, ctx, o);
      return { ok: true, events: o.events, privates: o.privates };
    case 'dawn':
      afterDawn(room, ctx, o);
      return { ok: true, events: o.events, privates: o.privates };
    case 'day':
      enterVote(room, ctx, o);
      return { ok: true, events: o.events, privates: o.privates };
    case 'vote':
      resolveVote(room, ctx, o);
      return { ok: true, events: o.events, privates: o.privates };
    case 'hunterShot':
      // Ведущий пропускает выстрел.
      push(room, o, { e: 'hunterShot', hunter: room.pendingHunter!, target: null }, ctx);
      room.pendingHunter = null;
      afterDeaths(room, ctx, o, null, room.afterHunterGoto);
      return { ok: true, events: o.events, privates: o.privates };
    case 'lastWords':
      finishLastWords(room, ctx, o);
      return { ok: true, events: o.events, privates: o.privates };
    default:
      return err('wrongPhase', 'Здесь нечего продвигать.');
  }
}

function afterDawn(room: Room, ctx: Ctx, o: Out): void {
  if (room.pendingHunter !== null) {
    const hunter = room.pendingHunter;
    room.pendingHunter = null;
    push(room, o, { e: 'hunterMayShoot', hunter }, ctx);
    // Ведущий ещё не присвоил afterHunterGoto заново — он 'day' после ночи.
    room.afterHunterGoto = 'day';
    setPhase(room, 'hunterShot', autoEnd(room, room.setup.timings.hunterShotSec, ctx), ctx);
    return;
  }
  enterDay(room, ctx, o);
}

function cmdHostPause(room: Room, cmd: Extract<Command, { c: 'HOST_PAUSE' }>, ctx: Ctx, _o: Out): ApplyResult {
  const e = requireHost(room, cmd.actor);
  if (e !== null) return e;
  if (room.phase.paused || room.phase.endsAt === null) return err('wrongPhase', 'Нечего ставить на паузу.');
  room.pausedRemainingMs = room.phase.endsAt - ctx.now;
  room.phase.endsAt = null;
  room.phase.paused = true;
  return { ok: true, events: [], privates: [] };
}

function cmdHostResume(room: Room, cmd: Extract<Command, { c: 'HOST_RESUME' }>, ctx: Ctx, _o: Out): ApplyResult {
  const e = requireHost(room, cmd.actor);
  if (e !== null) return e;
  if (!room.phase.paused) return err('wrongPhase', 'Партия не на паузе.');
  const rest = room.pausedRemainingMs ?? 0;
  room.phase.endsAt = ctx.now + Math.max(rest, 1000);
  room.phase.paused = false;
  room.pausedRemainingMs = null;
  return { ok: true, events: [], privates: [] };
}

function cmdHostSetTimer(room: Room, cmd: Extract<Command, { c: 'HOST_SET_TIMER' }>, ctx: Ctx, _o: Out): ApplyResult {
  const e = requireHost(room, cmd.actor);
  if (e !== null) return e;
  if (room.phase.id === 'lobby' || room.phase.id === 'ended') return err('wrongPhase', 'Таймер тут не нужен.');
  if (room.phase.paused) return err('wrongPhase', 'Сначала снимите паузу.');
  room.phase.endsAt = cmd.sec === null ? null : ctx.now + cmd.sec * 1000;
  return { ok: true, events: [], privates: [] };
}

function cmdHostActFor(room: Room, cmd: Extract<Command, { c: 'HOST_ACT_FOR' }>, ctx: Ctx, o: Out): ApplyResult {
  const e = requireHost(room, cmd.actor);
  if (e !== null) return e;
  if (!isPlayerCommand(cmd.inner)) return err('notAllowed', 'За игрока можно делать только его ходы.');
  const target = room.players.get(cmd.playerId);
  if (target === undefined || target.isHost) return err('notAllowed', 'Нет такого игрока.');
  const inner = { ...cmd.inner, actor: cmd.playerId } as PlayerCommand;
  const r = dispatch(room, inner, ctx, o);
  return r;
}

function cmdHostReveal(room: Room, cmd: Extract<Command, { c: 'HOST_REVEAL' }>, ctx: Ctx, o: Out): ApplyResult {
  const e = requireHost(room, cmd.actor);
  if (e !== null) return e;
  const p = room.players.get(cmd.playerId);
  if (p === undefined) return err('notAllowed', 'Нет такого игрока.');
  room.publicRevealed.add(p.id);
  push(room, o, { e: 'hostMessage', text: `Ведущий раскрыл роль: ${p.name}.` }, ctx);
  return { ok: true, events: o.events, privates: o.privates };
}

function cmdHostEndGame(room: Room, cmd: Extract<Command, { c: 'HOST_END_GAME' }>, ctx: Ctx, o: Out): ApplyResult {
  const e = requireHost(room, cmd.actor);
  if (e !== null) return e;
  endGame(room, ctx, o, null, `Ведущий завершил партию: ${cmd.reason}`);
  return { ok: true, events: o.events, privates: o.privates };
}

// ------------------------------------------------------------
// Таймаут фазы
// ------------------------------------------------------------

function cmdTimeout(room: Room, ctx: Ctx, o: Out): ApplyResult {
  if (room.phase.paused) return { ok: true, events: [], privates: [] };
  switch (room.phase.id) {
    case 'night':
      // Не подавшие — автоматически пропускают.
      finishNight(room, ctx, o);
      return { ok: true, events: o.events, privates: o.privates };
    case 'dawn':
      afterDawn(room, ctx, o);
      return { ok: true, events: o.events, privates: o.privates };
    case 'day':
      enterVote(room, ctx, o);
      return { ok: true, events: o.events, privates: o.privates };
    case 'vote':
      resolveVote(room, ctx, o);
      return { ok: true, events: o.events, privates: o.privates };
    case 'hunterShot':
      push(room, o, { e: 'hunterShot', hunter: room.pendingHunter!, target: null }, ctx);
      room.pendingHunter = null;
      afterDeaths(room, ctx, o, null, room.afterHunterGoto);
      return { ok: true, events: o.events, privates: o.privates };
    case 'lastWords':
      finishLastWords(room, ctx, o);
      return { ok: true, events: o.events, privates: o.privates };
    default:
      return { ok: true, events: [], privates: [] };
  }
}

// ------------------------------------------------------------
// Финал
// ------------------------------------------------------------

function endGame(room: Room, ctx: Ctx, o: Out, winner: TeamId | null, reason: string): void {
  room.winner = winner;
  setPhase(room, 'ended', null, ctx);
  push(
    room,
    o,
    {
      e: 'gameEnded',
      winner,
      reason,
      standings: seated(room).map((p) => ({
        playerId: p.id,
        role: p.role!,
        personalWin: p.personalWin,
      })),
    },
    ctx,
  );
}

function shuffle<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}
