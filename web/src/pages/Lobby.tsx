import { useState } from 'react';
import { canStart } from '@mafia/shared';
import type { GameSetup, LobbyView, RoleId, SlotSpec } from '@mafia/shared';
import { ROLE_CATALOG } from '@mafia/shared';
import { roleName, send, useGame } from '../store/gameStore.js';
import { ReturnCode } from './Game.js';
import { RoundTable } from '../components/RoundTable.js';

// ============================================================
// Лобби: круглый стол, код на сукне, назначение ведущего ★,
// редактор расклада и старт.
// ============================================================

export function Lobby({ view }: { view: LobbyView }) {
  const [showRoles, setShowRoles] = useState(false);
  const seats = view.players.filter((p) => p.seat > 0).length;
  const canBegin =
    canStart(seats, view.setup.slots, {
      allowBothMedics: view.setup.options.allowBothMedics,
    }) && (view.mode === 'auto' || view.hostName !== null);

  function updateSlots(slots: SlotSpec[]): void {
    send({ t: 'setup.update', setup: { ...view.setup, slots } });
  }

  function bump(role: RoleId, delta: number): void {
    const def = ROLE_CATALOG[role];
    const current = view.setup.slots.find((s) => s.role === role)?.count ?? 0;
    const next = Math.max(0, Math.min(def.maxPerTable, current + delta));
    const others = view.setup.slots.filter((s) => s.role !== role);
    const slots = next === 0 && current === 0 ? others : [...others, { role, count: next }];
    updateSlots(slots.sort((a, b) => a.role.localeCompare(b.role)));
  }

  const roleCount = view.setup.slots.reduce((a, s) => a + s.count, 0);

  return (
    <main className="lobby">
      <header className="room-head">
        <div>
          <span className="label">Код комнаты</span>
          <h2 className="code">{view.roomCode}</h2>
        </div>
        <span className="mode-badge">{view.mode === 'host' ? 'с ведущим' : 'авто'}</span>
      </header>

      <section className="card table-card">
        <h3>
          За столом · {seats}
          {view.mode === 'host' && (
            <span className={view.hostName !== null ? 'host-line ok-line' : 'host-line err'}>
              {' '}· ведущий: {view.hostName ?? 'не выбран'}
            </span>
          )}
        </h3>
        <RoundTable
          players={view.players.map((p) => ({
            id: p.id,
            name: p.name,
            seat: p.seat,
            alive: true,
            online: p.online,
            role: null,
            teamLabel: p.seat === 0 ? 'ведущий' : null,
            mayorRevealed: false,
            crown: view.hostId === p.id,
          }))}
          me={view.you}
          onAssignHost={
            view.mode === 'host' && view.isCreator
              ? (id) => send({ t: 'host.assign', playerId: id })
              : undefined
          }
          center={
            <>
              <span className="hub-code">{view.roomCode}</span>
              <span className="hub-hint">
                {view.mode === 'host'
                  ? view.isCreator
                    ? '♛ — назначить ведущего'
                    : view.hostName !== null
                      ? `ведёт ${view.hostName}`
                      : 'ждём ведущего'
                  : 'сервер ведёт сам'}
              </span>
              <span className="hub-round">{seats} за столом</span>
            </>
          }
        />
      </section>

      {(view.isCreator || view.youIsHost) && (
        <section className="card">
          <button type="button" className="collapse" onClick={() => setShowRoles(!showRoles)}>
            Расклад · {roleCount}/{seats}
            <span className="chev">{showRoles ? '−' : '+'}</span>
          </button>

          {showRoles && (
            <ul className="slot-editor">
              {Object.values(ROLE_CATALOG).map((r) => {
                const count = view.setup.slots.find((s) => s.role === r.id)?.count ?? 0;
                return (
                  <li key={r.id}>
                    <div className="slot-info">
                      <span className="slot-name">{r.name}</span>
                      <span className="slot-desc">{r.description}</span>
                    </div>
                    <div className="slot-ctrl">
                      <button type="button" onClick={() => bump(r.id, -1)} disabled={count === 0} aria-label={`Убрать ${r.name}`}>
                        −
                      </button>
                      <span className="slot-count">{count}</span>
                      <button
                        type="button"
                        onClick={() => bump(r.id, 1)}
                        disabled={count >= r.maxPerTable}
                        aria-label={`Добавить ${r.name}`}
                      >
                        +
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <section className="card validation">
        {view.validation.length > 0 ? (
          view.validation.map((e) => (
            <p key={e.code} className="err">
              {e.msg}
            </p>
          ))
        ) : (
          <p className="ok-line">Расклад сходится. Минимум игроков — 5.</p>
        )}
      </section>

      {(view.mode === 'auto' ? view.isCreator : view.youIsHost) && (
        <button type="button" className="primary big" disabled={!canBegin} onClick={() => send({ t: 'game.start' })}>
          {canBegin
            ? 'Раздать роли и начать'
            : view.mode === 'host' && view.hostName === null
              ? 'Сначала назначьте ведущего'
              : 'Расклад не сходится'}
        </button>
      )}

      <ReturnCode />
    </main>
  );
}
