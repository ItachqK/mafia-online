import type { ReactNode } from 'react';
import type { PlayerId } from '@mafia/shared';
import { roleName } from '../store/gameStore.js';

// ============================================================
// Круглый стол: игроки вокруг сукна, в центре — хаб фазы.
// ============================================================

export interface TablePlayer {
  id: PlayerId;
  name: string;
  seat: number;
  alive: boolean;
  online: boolean;
  /** Видна ли роль (своё, раскрытый мёртвый, конец игры). */
  role: string | null;
  mayorRevealed: boolean;
}

export interface RoundTableProps {
  players: TablePlayer[];
  me: PlayerId;
  /** Содержимое хаба в центре стола. */
  center: ReactNode;
  /** Кто говорит сейчас (голос). */
  talking?: Record<PlayerId, number>;
  /** Уже проголосовали — кольцо вокруг. */
  votedIds?: PlayerId[];
  /** Кого можно выбрать кликом (цели ночи, голосование). */
  pickableIds?: PlayerId[] | null;
  onPick?: (id: PlayerId) => void;
  /** Первая отметка мультивыбора (купон: первый избранник). */
  markedId?: PlayerId | null;
  /** Создатель назначает ведущего: кнопка ★ под каждым. */
  onAssignHost?: (id: PlayerId) => void;
  /** Кто сейчас ведущий (корона). */
  hostId?: PlayerId | null;
  deadDimmed?: boolean;
}

export function RoundTable({
  players,
  me,
  center,
  talking = {},
  votedIds,
  pickableIds = null,
  onPick,
  markedId = null,
  onAssignHost,
  hostId = null,
  deadDimmed = true,
}: RoundTableProps) {
  const n = players.length;
  const chipClass = n <= 6 ? 'size-m' : n <= 10 ? 'size-s' : 'size-xs';

  return (
    <div className={`rtable ${chipClass}`} role="list" aria-label="Круглый стол">
      {players.map((p, i) => {
        const angle = (-90 + (i * 360) / Math.max(n, 1)) * (Math.PI / 180);
        const x = 50 + 40 * Math.cos(angle);
        const y = 50 + 40 * Math.sin(angle);
        const isTalking = talking[p.id] !== undefined;
        const clickable = pickableIds?.includes(p.id) === true;
        const cls = [
          'seat-abs',
          p.id === me ? 'you' : '',
          !p.alive && deadDimmed ? 'dead' : '',
          isTalking ? 'talking' : '',
          votedIds?.includes(p.id) ? 'voted' : '',
          markedId === p.id ? 'marked' : '',
          clickable ? 'pickable' : '',
        ].join(' ');
        const chipFace = (
          <>
            {p.role !== null ? (
              <img
                src={`/roles/${p.role}.png`}
                alt={roleName(p.role)}
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = 'none';
                }}
              />
            ) : (
              <span className="chip-letter">{p.name.slice(0, 1).toUpperCase()}</span>
            )}
            {hostId === p.id && <span className="crown" title="Ведущий">★</span>}
            {p.mayorRevealed && <span className="mayor-mark" title="Мэр">2×</span>}
            {!p.online && <span className="offline-mark" title="офлайн" />}
            {!p.alive && <span className="skull" title="погиб">†</span>}
          </>
        );
        return (
          <div
            key={p.id}
            className={cls}
            style={{ left: `${x}%`, top: `${y}%` }}
            role="listitem"
            aria-label={`${p.name}, место ${p.seat}`}
          >
            {clickable ? (
              <button
                type="button"
                className="chip-circle"
                onClick={() => onPick?.(p.id)}
                title={p.role !== null ? roleName(p.role) : p.name}
              >
                {chipFace}
              </button>
            ) : (
              <div className="chip-circle" title={p.role !== null ? roleName(p.role) : p.name}>
                {chipFace}
              </div>
            )}
            <span className="chip-name">{p.name}</span>
            {onAssignHost !== undefined && p.id !== hostId && (
              <button
                type="button"
                className="assign-host"
                title="Назначить ведущим"
                onClick={() => onAssignHost(p.id)}
              >
                ★
              </button>
            )}
          </div>
        );
      })}
      <div className="rtable-center">{center}</div>
    </div>
  );
}
