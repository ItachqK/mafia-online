import type {
  CheckResult,
  DeathCause,
  NightAction,
  NightResolution,
  Player,
  PlayerId,
} from '@mafia/shared';
import { isMafiaTeam } from '@mafia/shared';
import type { Room } from './state.js';
import { aliveSeated, pushEvent, seated } from './state.js';

// ============================================================
// Разрешение ночи. Чистая функция над комнатой.
// Порядок строгий: блок → проверки → лечение/охрана → шантаж
// → убийства → триггеры смертей (итеративно).
// ============================================================

export interface NightOutcome {
  resolution: NightResolution;
  /** Смерти ночи в порядке возникновения (для dawnReport). */
  deaths: { player: PlayerId; cause: DeathCause }[];
  /** Охотник погиб — дать выстрел. */
  pendingHunter: PlayerId | null;
}

/** Старший живой мафии — автор командного выстрела. */
export function mafiaKillAuthor(room: Room): Player | null {
  const order = ['don', 'consigliere', 'mafia'] as const;
  for (const role of order) {
    const p = aliveSeated(room).find((x) => x.role === role);
    if (p) return p;
  }
  return null;
}

/** Кто обязан подать ночной ход (не подал — pass по таймауту). */
export function pendingNightActors(room: Room): Player[] {
  const round = room.phase.round;
  return aliveSeated(room).filter((p) => p.role !== null && hasNightAction(room, p, round));
}

export function hasNightAction(room: Room, p: Player, round: number): boolean {
  const role = p.role;
  if (role === null) return false;
  switch (role) {
    case 'hooker':
    case 'detective':
    case 'sergeant':
    case 'consigliere':
    case 'blackmailer':
    case 'maniac':
    case 'bodyguard':
    case 'doctor':
    case 'nurse':
      return true;
    case 'journalist':
      return seated(room).some((x) => !x.alive && x.id !== p.id);
    case 'cupid':
      return round === 1;
    case 'mafia':
    case 'don':
      // Выстрел подаёт только автор; прочая мафия совещается в чате.
      return mafiaKillAuthor(room)?.id === p.id;
    default:
      return false;
  }
}

/** Валидация ночного хода. null — допустим. */
export function validateNightTarget(room: Room, actor: Player, action: NightAction): string | null {
  const alive = (id: PlayerId) => {
    const t = room.players.get(id);
    return t !== undefined && !t.isHost && t.alive;
  };
  const dead = (id: PlayerId) => {
    const t = room.players.get(id);
    return t !== undefined && !t.isHost && !t.alive;
  };
  switch (action.kind) {
    case 'pass':
      return null;
    case 'checkDead':
      if (actor.role === 'journalist') {
        return dead(action.target) ? null : 'Журналист может проверить только погибшего.';
      }
      return 'Не ваш ход.';
    case 'heal': {
      if (actor.role !== 'doctor' && actor.role !== 'nurse') return 'Не ваш ход.';
      if (!alive(action.target)) return 'Цель недоступна.';
      if (action.target === actor.id) {
        if (actor.role === 'nurse') return 'Медсестра не лечит себя.';
        if (actor.heal.usedSelfHeal) return 'Лечить себя можно раз за партию.';
      }
      if (action.target === actor.heal.lastTarget) {
        return 'Одну и ту же цель нельзя лечить две ночи подряд.';
      }
      return null;
    }
    case 'link': {
      if (actor.role !== 'cupid' || room.phase.round !== 1) return 'Не ваш ход.';
      if (!alive(action.a) || !alive(action.b)) return 'Обе цели должны быть живы.';
      if (action.a === action.b) return 'Нужно два разных игрока.';
      if (action.a === actor.id || action.b === actor.id) return 'Купидон не связывает себя.';
      return null;
    }
    case 'kill': {
      if (mafiaKillAuthor(room)?.id !== actor.id) return 'Выстрел выбирает старший мафии.';
      if (action.target === actor.id) return 'Нельзя стрелять в своего.';
      return alive(action.target) ? null : 'Цель недоступна.';
    }
    case 'maniacKill': {
      if (actor.role !== 'maniac') return 'Не ваш ход.';
      return alive(action.target) ? null : 'Цель недоступна.';
    }
    case 'check':
    case 'block':
    case 'guard':
    case 'blackmail': {
      const okRole =
        action.kind === 'check'
          ? actor.role === 'detective' || actor.role === 'sergeant' || actor.role === 'consigliere'
          : action.kind === 'block'
            ? actor.role === 'hooker'
            : action.kind === 'guard'
              ? actor.role === 'bodyguard'
              : actor.role === 'blackmailer';
      if (!okRole) return 'Не ваш ход.';
      if (action.target === actor.id) return 'Нельзя выбрать себя.';
      return alive(action.target) ? null : 'Цель недоступна.';
    }
    default:
      return 'Неизвестный ход.';
  }
}

export function resolveNight(room: Room, ctx: { now: number }): NightOutcome {
  const round = room.phase.round;
  const actions = room.nightActions;
  const get = (id: PlayerId) => room.players.get(id)!;

  const res: NightResolution = {
    round,
    blocked: [],
    killsAttempted: [],
    killsVoidedByBlock: [],
    saved: [],
    bodyguardDiedFor: [],
    deaths: [],
    avengerRevenged: null,
  };

  // P05 — купидон связывает пару (только первая ночь).
  for (const [, a] of actions) {
    if (a.kind === 'link') {
      const pa = get(a.a);
      const pb = get(a.b);
      pa.loverWith = a.b;
      pb.loverWith = a.a;
    }
  }

  // P10 — блок путаны.
  const blocked = new Set<PlayerId>();
  for (const [, a] of actions) {
    if (a.kind === 'block') {
      blocked.add(a.target);
      res.blocked.push(a.target);
    }
  }

  // P20 — проверки.
  for (const [actorId, a] of actions) {
    if (a.kind !== 'check' && a.kind !== 'checkDead') continue;
    const actor = get(actorId);
    const target = get(a.target);
    let check: CheckResult;
    if (a.kind === 'checkDead') {
      check = {
        round,
        target: a.target,
        outcome: 'role',
        role: target.role ?? undefined,
        deliveredRound: round,
      };
      actor.checkLog.push(check);
    } else if (actor.role === 'consigliere') {
      const team =
        target.role !== null && isMafiaTeam(target.role)
          ? 'team:mafia'
          : target.role === 'maniac'
            ? 'team:maniac'
            : 'team:city';
      check = { round, target: a.target, outcome: team, deliveredRound: round };
      actor.checkLog.push(check);
    } else {
      // Комиссар и сержант: дон показывается чистым.
      const isMafia = target.role !== null && isMafiaTeam(target.role) && target.role !== 'don';
      check = { round, target: a.target, outcome: isMafia ? 'mafia' : 'clean', deliveredRound: round };
      if (actor.role === 'sergeant') {
        check.deliveredRound = round + 1; // выдача на следующем рассвете
        actor.pendingChecks.push(check);
      } else {
        actor.checkLog.push(check);
      }
    }
  }

  // P30 — лечение и охрана (раздельные эффекты).
  const healed = new Set<PlayerId>();
  const guards = new Map<PlayerId, PlayerId>(); // цель → телохранитель
  for (const [actorId, a] of actions) {
    if (a.kind === 'heal') {
      healed.add(a.target);
      const actor = get(actorId);
      actor.heal.lastTarget = a.target;
      if (a.target === actorId) actor.heal.usedSelfHeal = true;
    } else if (a.kind === 'guard') {
      guards.set(a.target, actorId);
    }
  }

  // P40 — шантаж.
  for (const [, a] of actions) {
    if (a.kind === 'blackmail') get(a.target).blackmailedUntilRound = round;
  }

  // P50 — убийства.
  const attempts: { author: PlayerId; team: 'mafia' | 'maniac'; target: PlayerId }[] = [];
  for (const [actorId, a] of actions) {
    if (a.kind === 'kill') {
      if (blocked.has(actorId)) {
        res.killsVoidedByBlock.push(actorId);
      } else {
        attempts.push({ author: actorId, team: 'mafia', target: a.target });
      }
    } else if (a.kind === 'maniacKill') {
      if (blocked.has(actorId)) {
        res.killsVoidedByBlock.push(actorId);
      } else {
        attempts.push({ author: actorId, team: 'maniac', target: a.target });
      }
    }
  }
  res.killsAttempted = attempts.map((x) => ({
    attackerTeam: x.team,
    target: x.target,
    author: x.author,
  }));

  const kill = (target: PlayerId, cause: DeathCause) => {
    const t = get(target);
    if (!t.alive) return;
    t.alive = false;
    t.death = { round, cause };
    res.deaths.push({ player: target, cause });
  };

  let bodyguardDied = false;
  for (const at of attempts) {
    if (healed.has(at.target)) {
      // Лечение спасает от ВСЕХ атак этой ночи.
      res.saved.push({ target: at.target, by: at.author });
      continue;
    }
    const guard = guards.get(at.target);
    if (guard !== undefined && !bodyguardDied) {
      // Телохранитель закрывает первую атаку по цели и погибает.
      bodyguardDied = true;
      res.bodyguardDiedFor.push(at.target);
      kill(guard, at.team === 'mafia' ? 'mafia' : 'maniac');
      continue;
    }
    kill(at.target, at.team === 'mafia' ? 'mafia' : 'maniac');
  }

  // Триггеры смертей — итеративно, пока появляются новые.
  let pendingHunter: PlayerId | null = null;
  let avengerDone = false;
  let changed = true;
  while (changed) {
    changed = false;
    for (const d of res.deaths) {
      const p = get(d.player);
      // Мститель погиб ночью от выстрела — умирает автор выстрела.
      if (
        p.role === 'avenger' &&
        !avengerDone &&
        (d.cause === 'mafia' || d.cause === 'maniac')
      ) {
        const author = attempts.find((x) => x.target === d.player)?.author;
        if (author !== undefined && get(author).alive) {
          avengerDone = true;
          res.avengerRevenged = { avenger: d.player, killed: author };
          kill(author, 'avenger');
          changed = true;
        }
      }
      // Влюблённый погиб — партнёр умирает от горя.
      if (p.loverWith !== null && get(p.loverWith).alive) {
        const griefId = p.loverWith;
        const grief = get(griefId);
        grief.alive = false;
        grief.death = { round, cause: 'loversGrief' };
        res.deaths.push({ player: griefId, cause: 'loversGrief' });
        changed = true;
      }
      // Охотник погиб ночью — дать выстрел.
      if (p.role === 'hunter' && d.cause !== 'hunterShot' && pendingHunter === null) {
        pendingHunter = p.id;
      }
    }
  }

  return { resolution: res, deaths: res.deaths, pendingHunter };
}

/**
 * Смерть посреди дня (казнь, выстрел охотника) с триггерами.
 * Возвращает охотника, если погибший был охотником.
 */
export function applyDayDeath(
  room: Room,
  playerId: PlayerId,
  cause: DeathCause,
  ctx: { now: number },
): { hunter: PlayerId | null } {
  const get = (id: PlayerId) => room.players.get(id)!;
  const p = get(playerId);
  if (p.alive) {
    p.alive = false;
    p.death = { round: room.phase.round, cause };
  }
  let hunter: PlayerId | null = null;
  if (p.role === 'hunter' && cause !== 'hunterShot') hunter = p.id;
  // Влюблённый погиб — партнёр умирает от горя.
  if (p.loverWith !== null) {
    const grief = get(p.loverWith);
    if (grief.alive) {
      grief.alive = false;
      grief.death = { round: room.phase.round, cause: 'loversGrief' };
      pushEvent(room, { e: 'loversGrief', dead: p.id, grief: grief.id }, ctx);
      if (grief.role === 'hunter' && hunter === null) hunter = grief.id;
    }
  }
  return { hunter };
}
