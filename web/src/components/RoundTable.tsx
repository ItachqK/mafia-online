import type { ReactNode } from 'react';
import type { PlayerId } from '@mafia/shared';
import { roleName } from '../store/gameStore.js';

// ============================================================
// Круглый стол: игроки — игральные карты с портретами вокруг
// орнаментальной рамки. В рамке — хаб: фаза, часы, лента города.
// ============================================================

export interface TablePlayer {
  id: PlayerId;
  name: string;
  seat: number;
  alive: boolean;
  online: boolean;
  /** Видимая роль (своя, раскрытая после смерти, конец игры). */
  role: string | null;
  /** Подпись роли под портом: «мафия», «мир»… — null если скрыта. */
  teamLabel: string | null;
  mayorRevealed: boolean;
  /** Корона: дон за мафию или ведущий за партией. */
  crown: boolean;
}

export interface RoundTableProps {
  players: TablePlayer[];
  me: PlayerId;
  /** Венок-рамка по центру: хаб фазы. */
  center: ReactNode;
  talking?: Record<PlayerId, number>;
  votedIds?: PlayerId[];
  pickableIds?: PlayerId[] | null;
  onPick?: (id: PlayerId) => void;
  markedId?: PlayerId | null;
  onAssignHost?: (id: PlayerId) => void;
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
}: RoundTableProps) {
  const n = Math.max(players.length, 1);
  const sizeClass = n <= 6 ? 'many-6' : n <= 10 ? 'many-10' : 'many-15';

  return (
    <div className={`rtable ${sizeClass}`}>
      {players.map((p, i) => {
        // Карта стоит «лицом к центру»: разворот = угол + 90°.
        const angle = (i * 360) / n - 90;
        const rad = (angle * Math.PI) / 180;
        const x = 50 + 41 * Math.cos(rad);
        const y = 50 + 41 * Math.sin(rad);
        const tilt = clampTilt(angle);
        const clickable = pickableIds?.includes(p.id) === true;
        const cls = [
          'card-seat',
          p.id === me ? 'you' : '',
          !p.alive ? 'dead' : '',
          talking[p.id] !== undefined ? 'talking' : '',
          votedIds?.includes(p.id) ? 'voted' : '',
          markedId === p.id ? 'marked' : '',
          clickable ? 'pickable' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const face = (
          <>
            <span className="card-num">{p.seat > 0 ? p.seat : ''}</span>
            <div className="card-face">
              {p.role !== null ? (
                <img
                  className="card-art"
                  src={`/roles/${p.role}.png`}
                  alt={roleName(p.role)}
                  loading="lazy"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                    (e.currentTarget.parentElement!.querySelector('.card-letter') as HTMLElement).style.display = 'block';
                  }}
                />
              ) : null}
              <span className="card-letter" style={{ display: p.role !== null ? 'none' : 'block' }}>
                {p.name.slice(0, 1)}
              </span>
              <span className="card-team">{p.teamLabel ?? ''}</span>
              {p.crown && <span className="card-crown" aria-label="корона">♛</span>}
              {!p.alive && <span className="card-skull" aria-label="погиб">☠</span>}
              {p.mayorRevealed && <span className="card-mayor">×2</span>}
              {!p.online && <span className="card-offline" aria-label="не в сети" />}
            </div>
            <span className="card-name">{p.name}</span>
          </>
        );

        return (
          <div
            key={p.id}
            className={cls}
            style={{ left: `${x}%`, top: `${y}%`, transform: `translate(-50%, -50%) rotate(${tilt}deg)` }}
          >
            {clickable ? (
              <button
                type="button"
                className="card-frame"
                onClick={() => onPick?.(p.id)}
                aria-label={`Выбрать: ${p.name}`}
              >
                {face}
              </button>
            ) : (
              <div className="card-frame">{face}</div>
            )}
            {onAssignHost !== undefined && p.id !== me && (
              <button
                type="button"
                className="card-assign"
                title="Назначить ведущим"
                onClick={() => onAssignHost(p.id)}
              >
                ♛
              </button>
            )}
          </div>
        );
      })}
      <div className="rtable-ornate">
        <span className="orn or-n" aria-hidden="true" />
        <span className="orn or-e" aria-hidden="true" />
        <span className="orn or-s" aria-hidden="true" />
        <span className="orn or-w" aria-hidden="true" />
        <div className="rtable-hub">{center}</div>
      </div>
    </div>
  );
}

/** Карты у краёв слегка завалены к центру, верхние — прямо. */
function clampTilt(angleDeg: number): number {
  let a = angleDeg;
  while (a > 180) a -= 360;
  while (a < -180) a += 360;
  // -90 (верх) → 0°, бока → ±14°, низ → 180..0 симметрично.
  const t = a / 180;
  return Math.round(Math.sin(a * (Math.PI / 180)) * -14 * Math.abs(Math.cos(a * (Math.PI / 180))) * 2 + t * 6);
}
