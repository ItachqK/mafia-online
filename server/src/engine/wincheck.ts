import type { TeamId } from '@mafia/shared';
import { isMafiaTeam } from '@mafia/shared';
import type { Player, Room } from './state.js';
import { aliveSeated } from './state.js';

// ============================================================
// Проверка победы. Вызывается после каждой смерти.
// Порядок строгий: lovers → maniac → mafia → city.
// ============================================================

export function checkWin(room: Room): TeamId | null {
  const alive = aliveSeated(room);

  // 1. Влюблённая пара осталась вдвоём.
  if (alive.length === 2) {
    const [a, b] = alive;
    if (a.loverWith === b.id && b.loverWith === a.id) return 'lovers';
  }

  // 2. Маньяк остался вдвоём с кем угодно.
  if (alive.length === 2 && alive.some((p) => p.role === 'maniac')) return 'maniac';

  const count = (pred: (p: Player) => boolean) => alive.filter(pred).length;
  const mafia = count((p) => p.role !== null && isMafiaTeam(p.role));
  const maniac = count((p) => p.role === 'maniac');

  // 3. Мафия сравнялась или превысила остальных.
  if (mafia > 0 && mafia >= alive.length - mafia) return 'mafia';

  // 4. Город зачистил всех врагов.
  if (mafia === 0 && maniac === 0) return 'city';

  return null;
}
