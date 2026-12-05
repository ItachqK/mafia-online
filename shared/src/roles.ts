import type { RoleId, TeamId } from './types.js';

/** Приоритеты шагов ночи. */
export const P = {
  link: 5, // купидон
  block: 10, // путана
  check: 20, // комиссар / сержант / консильере / журналист
  protect: 30, // доктор / медсестра / телохранитель
  blackmail: 40, // шантажист
  kill: 50, // мафия / маньяк
} as const;

export type ExclusiveGroup = 'checkers' | 'medics';

export interface RoleDefinition {
  id: RoleId;
  name: string;
  team: TeamId;
  /** Шаг ночи, null — ночного хода нет. */
  nightPriority: number | null;
  /** Вид ночного хода для UI. */
  nightKind?: 'kill' | 'check' | 'checkDead' | 'heal' | 'block' | 'guard' | 'blackmail' | 'maniacKill' | 'link';
  maxPerTable: number;
  /** Взаимоисключающие роли за одним столом. */
  exclusiveGroup?: ExclusiveGroup;
  description: string;
}

export const ROLE_CATALOG: Record<RoleId, RoleDefinition> = {
  civilian: {
    id: 'civilian',
    name: 'Мирный житель',
    team: 'city',
    nightPriority: null,
    maxPerTable: 15,
    description: 'Ночью спит. Днём ищет мафию словом и голосом.',
  },
  mafia: {
    id: 'mafia',
    name: 'Мафия',
    team: 'mafia',
    nightPriority: P.kill,
    nightKind: 'kill',
    maxPerTable: 4,
    description: 'Ночью семья выбирает жертву — выстрел один на всех.',
  },
  don: {
    id: 'don',
    name: 'Дон',
    team: 'mafia',
    nightPriority: P.kill,
    nightKind: 'kill',
    maxPerTable: 1,
    description: 'Автор выстрела мафии. Комиссару показывается чистым.',
  },
  consigliere: {
    id: 'consigliere',
    name: 'Консильере',
    team: 'mafia',
    nightPriority: P.check,
    nightKind: 'check',
    maxPerTable: 1,
    description: 'Каждую ночь узнаёт команду игрока. Дон виден честно.',
  },
  blackmailer: {
    id: 'blackmailer',
    name: 'Шантажист',
    team: 'mafia',
    nightPriority: P.blackmail,
    nightKind: 'blackmail',
    maxPerTable: 1,
    description: 'Зашивает рот: цель молчит и не голосует весь следующий день.',
  },
  detective: {
    id: 'detective',
    name: 'Комиссар',
    team: 'city',
    nightPriority: P.check,
    nightKind: 'check',
    maxPerTable: 1,
    exclusiveGroup: 'checkers',
    description: 'Проверяет одного за ночь: мафия или чист. Дон — чист.',
  },
  sergeant: {
    id: 'sergeant',
    name: 'Сержант',
    team: 'city',
    nightPriority: P.check,
    nightKind: 'check',
    maxPerTable: 1,
    exclusiveGroup: 'checkers',
    description: 'Проверяет как комиссар, но результат приходит на следующее утро.',
  },
  journalist: {
    id: 'journalist',
    name: 'Журналист',
    team: 'city',
    nightPriority: P.check,
    nightKind: 'checkDead',
    maxPerTable: 1,
    description: 'Ночью узнаёт точную роль любого погибшего.',
  },
  doctor: {
    id: 'doctor',
    name: 'Доктор',
    team: 'city',
    nightPriority: P.protect,
    nightKind: 'heal',
    maxPerTable: 1,
    exclusiveGroup: 'medics',
    description: 'Лечит от выстрелов. Себя — раз за партию, одну цель — не две ночи подряд.',
  },
  nurse: {
    id: 'nurse',
    name: 'Медсестра',
    team: 'city',
    nightPriority: P.protect,
    nightKind: 'heal',
    maxPerTable: 1,
    exclusiveGroup: 'medics',
    description: 'Лечит как доктор, но себя не лечит вовсе.',
  },
  hooker: {
    id: 'hooker',
    name: 'Путана',
    team: 'city',
    nightPriority: P.block,
    nightKind: 'block',
    maxPerTable: 1,
    description: 'Ночью лишает хода: блок дона отменяет выстрел мафии.',
  },
  bodyguard: {
    id: 'bodyguard',
    name: 'Телохранитель',
    team: 'city',
    nightPriority: P.protect,
    nightKind: 'guard',
    maxPerTable: 1,
    description: 'Погибает вместо того, кого охранял этой ночью.',
  },
  avenger: {
    id: 'avenger',
    name: 'Мститель',
    team: 'city',
    nightPriority: null,
    maxPerTable: 1,
    description: 'Погибнув ночью, забирает с собой автора выстрела.',
  },
  hunter: {
    id: 'hunter',
    name: 'Охотник',
    team: 'city',
    nightPriority: null,
    maxPerTable: 1,
    description: 'Погибнув, успевает выстрелить в любого.',
  },
  lawyer: {
    id: 'lawyer',
    name: 'Адвокат',
    team: 'city',
    nightPriority: null,
    maxPerTable: 1,
    description: 'Раз за партию: защита на суде требует двух третей голосов.',
  },
  mayor: {
    id: 'mayor',
    name: 'Мэр',
    team: 'city',
    nightPriority: null,
    maxPerTable: 1,
    description: 'Раскрытый голос на суде считается за два.',
  },
  maniac: {
    id: 'maniac',
    name: 'Маньяк',
    team: 'maniac',
    nightPriority: P.kill,
    nightKind: 'maniacKill',
    maxPerTable: 1,
    description: 'Убивает каждую ночь. Побеждает, оставшись вдвоём с кем угодно.',
  },
  jester: {
    id: 'jester',
    name: 'Шут',
    team: 'jester',
    nightPriority: null,
    maxPerTable: 1,
    description: 'Побеждает, если город казнит его днём.',
  },
  cupid: {
    id: 'cupid',
    name: 'Купидон',
    team: 'city',
    nightPriority: P.link,
    nightKind: 'link',
    maxPerTable: 1,
    description: 'Первой ночью связывает двоих: один погибнет — умрёт и второй.',
  },
};

export const MAFIA_TEAM_ROLES: RoleId[] = ['mafia', 'don', 'consigliere', 'blackmailer'];

export function roleDef(id: RoleId): RoleDefinition {
  return ROLE_CATALOG[id];
}

export function isMafiaTeam(id: RoleId): boolean {
  return MAFIA_TEAM_ROLES.includes(id);
}
