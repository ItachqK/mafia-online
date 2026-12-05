import { useState } from 'react';
import { canStart } from '@mafia/shared';
import type { GameSetup, LobbyView, RoleId, SlotSpec } from '@mafia/shared';
import { ROLE_CATALOG } from '@mafia/shared';
import { roleName, send, useGame } from '../store/gameStore.js';
import { ReturnCode } from './Game.js';

// ============================================================
// Лобби: код на экран, список стола, редактор расклада, старт.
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

      <section className="card">
        <h3>За столом · {seats}</h3>
        {view.mode === 'host' && (
          <p className={view.hostName !== null ? 'host-line ok-line' : 'host-line'}>
            Ведущий: {view.hostName ?? 'не выбран'}
            {view.isCreator && ' — нажмите «★» рядом с игроком'}
          </p>
        )}
        <ul className="player-list">
          {view.players.map((p) => (
            <li key={p.id} className={p.id === view.you ? 'you' : ''}>
              <span className="seat">{p.seat > 0 ? p.seat : '★'}</span>
              <span className="pname">{p.name}</span>
              {p.id === view.you && <span className="you-tag">вы</span>}
              {view.mode === 'host' && view.isCreator && p.seat > 0 && (
                <button
                  type="button"
                  className="chip tiny"
                  title="Сделать ведущим"
                  onClick={() => send({ t: 'host.assign', playerId: p.id })}
                >
                  ★ ведущий
                </button>
              )}
              <span className={p.online ? 'dot on' : 'dot'} aria-label={p.online ? 'в сети' : 'офлайн'} />
            </li>
          ))}
        </ul>
      </section>

      {(view.isCreator || view.youIsHost) && (
        <section className="card">
          <button type="button" className="collapse" onClick={() => setShowRoles(!showRoles)}>
            Расклад · {roleCount}/{seats}
            <span className="chev">{showRoles ? '−' : '+'}</span>
          </button>

          {showRoles && (
            <ul className="slot-editor">
              {Object.values(ROLE_CATALOG)
                .filter((r) => r.id !== 'civilian' || true)
                .map((r) => {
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
            ? view.mode === 'host' && view.hostName === null
              ? 'Сначала назначьте ведущего'
              : 'Раздать роли и начать'
            : 'Расклад не сходится'}
        </button>
      )}

      <ReturnCode />
    </main>
  );
}
