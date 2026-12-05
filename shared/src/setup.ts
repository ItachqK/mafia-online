import { MAX_PLAYERS, MIN_PLAYERS } from './constants.js';
import { ROLE_CATALOG, isMafiaTeam } from './roles.js';
import type { RoleId, SlotSpec } from './types.js';

export interface SetupError {
  code:
    | 'countMismatch'
    | 'tooFewPlayers'
    | 'tooManyPlayers'
    | 'noMafia'
    | 'mafiaOverparity'
    | 'maxPerTable'
    | 'exclusiveGroup'
    | 'unknownRole'
    | 'badCount';
  msg: string;
}

export interface ValidateOpts {
  /** Настройка партии разрешает доктора и медсестру за одним столом. */
  allowBothMedics?: boolean;
}

/**
 * Валидация расклада. Чистая функция: сервер и UI лобби зовут её одинаково.
 * Пустой список — можно начинать.
 */
export function validateSetup(
  playerCount: number,
  slots: SlotSpec[],
  opts: ValidateOpts = {},
): SetupError[] {
  const errors: SetupError[] = [];
  const byRole = new Map<RoleId, number>();

  let sum = 0;
  for (const slot of slots) {
    if (!Object.prototype.hasOwnProperty.call(ROLE_CATALOG, slot.role)) {
      errors.push({ code: 'unknownRole', msg: `Неизвестная роль: ${slot.role}` });
      continue;
    }
    if (!Number.isInteger(slot.count) || slot.count < 0) {
      errors.push({
        code: 'badCount',
        msg: `Количество роли ${ROLE_CATALOG[slot.role].name} задано неверно`,
      });
      continue;
    }
    byRole.set(slot.role, (byRole.get(slot.role) ?? 0) + slot.count);
    sum += slot.count;
  }

  if (sum !== playerCount) {
    errors.push({
      code: 'countMismatch',
      msg: `Расклад сходится на ${sum}, за столом ${playerCount}. Разница: ${playerCount - sum}.`,
    });
  }
  if (playerCount < MIN_PLAYERS) {
    errors.push({ code: 'tooFewPlayers', msg: `Минимум ${MIN_PLAYERS} игроков.` });
  }
  if (playerCount > MAX_PLAYERS) {
    errors.push({ code: 'tooManyPlayers', msg: `Максимум ${MAX_PLAYERS} игроков.` });
  }

  let mafia = 0;
  for (const [role, count] of byRole) {
    const def = ROLE_CATALOG[role];
    if (isMafiaTeam(role)) mafia += count;
    if (count > def.maxPerTable) {
      errors.push({ code: 'maxPerTable', msg: `${def.name}: максимум ${def.maxPerTable} за столом.` });
    }
  }

  if (mafia === 0) {
    errors.push({ code: 'noMafia', msg: 'В раскладе нет мафии.' });
  }
  // Мафия должна оставаться в меньшинстве даже при плохом раскладе города.
  if (mafia >= Math.ceil(playerCount / 2)) {
    errors.push({ code: 'mafiaOverparity', msg: 'Мафии слишком много: она должна быть в меньшинстве.' });
  }

  // Взаимоисключающие группы. Пару «доктор + медсестра» может снять настройка.
  const checkers = countGroup(byRole, 'checkers');
  const medics = countGroup(byRole, 'medics');
  if (checkers > 1) {
    errors.push({
      code: 'exclusiveGroup',
      msg: 'Комиссар и сержант одновременно не садятся: это одна должность.',
    });
  }
  if (medics > 1 && !opts.allowBothMedics) {
    errors.push({
      code: 'exclusiveGroup',
      msg: 'Доктор и медсестра одновременно не садятся: это одна должность.',
    });
  }

  return errors;
}

/** Можно ли нажимать «Раздать роли и начать». */
export function canStart(
  playerCount: number,
  slots: SlotSpec[],
  opts: ValidateOpts = {},
): boolean {
  return validateSetup(playerCount, slots, opts).length === 0;
}

function countGroup(byRole: Map<RoleId, number>, group: 'checkers' | 'medics'): number {
  let n = 0;
  for (const [role, count] of byRole) {
    if (ROLE_CATALOG[role].exclusiveGroup === group) n += count;
  }
  return n;
}
