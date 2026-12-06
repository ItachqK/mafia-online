import { useEffect } from 'react';
import type { GameEvent, HostView, PlayerId } from '@mafia/shared';
import { roleName, roleTeamShort, send, useGame } from '../store/gameStore.js';
import { useVoice, voice } from '../ws/voice.js';
import { RoundTable } from '../components/RoundTable.js';
import { MicButton } from '../components/MicButton.js';

// ============================================================
// Консоль ведущего: стол с раскрытыми ролями, кто не сходил,
// рычаги партии и микрофон для объявлений.
// ============================================================

const HOST_PHASES: Record<string, string> = {
  lobby: 'Лобби',
  night: 'Ночь',
  dawn: 'Рассвет',
  hunterShot: 'Выстрел охотника',
  day: 'День',
  vote: 'Голосование',
  lastWords: 'Последние слова',
  ended: 'Окончено',
};

export function HostConsole({ view }: { view: HostView }) {
  const log = useGame((s) => s.log);
  const remoteTalking = useVoice((s) => s.talking);
  const myTalking = useVoice((s) => s.myTalking);
  const canAdvance = view.phase.id !== 'lobby' && view.phase.id !== 'ended';
  const ended = view.phase.id === 'ended';
  const talkingMap: Record<PlayerId, number> = { ...remoteTalking };
  if (myTalking) talkingMap[view.you] = Date.now();

  // Ведущий тоже в голосовой сетке.
  useEffect(() => {
    voice.syncRoster(view.voiceRoster, view.you, (to, data) => send({ t: 'rtc.signal', to, data }));
  }, [view.voiceRoster.join(','), view.you]);

  return (
    <main className="game host">
      <header className="game-head">
        <span className="label">
          {view.roomCode} · {HOST_PHASES[view.phase.id] ?? view.phase.id} · круг {view.phase.round}
        </span>
        {view.phase.paused && <span className="timer paused">пауза</span>}
      </header>

      {view.winner !== null && <div className="banner win-city">Партия окончена.</div>}

      {canAdvance && !ended && (
        <div className="mic-host-row">
          <MicButton hint="Объявляйте город: кто спит, кто говорит, кто казнён." />
        </div>
      )}

      <section className="card table-card">
        <RoundTable
          players={view.players
            .filter((p) => p.seat > 0)
            .map((p) => ({
              id: p.id,
              name: p.name,
              seat: p.seat,
              alive: p.alive,
              online: p.online,
              role: p.role,
              teamLabel: p.role !== null ? roleTeamShort(p.role) : null,
              mayorRevealed: p.mayorRevealed,
              crown: p.role === 'don',
            }))}
          me={view.you}
          votedIds={view.players.filter((p) => p.voteTarget !== null).map((p) => p.id)}
          talking={talkingMap}
          center={
            <>
              <span className="hub-phase">{HOST_PHASES[view.phase.id] ?? view.phase.id}</span>
              <span className="hub-round">круг {view.phase.round}</span>
              {view.phase.id === 'night' && view.pendingNightActors.length > 0 && (
                <span className="hub-hint">
                  не сходили: {view.pendingNightActors.map((pid) => view.players.find((p) => p.id === pid)?.name).join(', ')}
                </span>
              )}
            </>
          }
        />
      </section>

      {canAdvance && (
        <section className="card host-controls">
          <div className="ctl-row">
            <button type="button" className="primary" onClick={() => send({ t: 'host.advance' })}>
              Следующий шаг
            </button>
            {view.phase.paused ? (
              <button type="button" className="ghost" onClick={() => send({ t: 'host.resume' })}>
                Снять с паузы
              </button>
            ) : (
              <button type="button" className="ghost" onClick={() => send({ t: 'host.pause' })}>
                Пауза
              </button>
            )}
            <button type="button" className="ghost" onClick={() => send({ t: 'host.setTimer', sec: null })}>
              Без таймера
            </button>
            <button
              type="button"
              className="danger ghost"
              onClick={() => {
                if (confirm('Завершить партию досрочно?')) {
                  send({ t: 'host.endGame', reason: 'решение ведущего' });
                }
              }}
            >
              Завершить
            </button>
          </div>
          {view.phase.id === 'night' && view.pendingNightActors.length > 0 && (
            <div className="pending">
              <span className="label">не сходили ночью</span>
              {view.pendingNightActors.map((pid) => (
                <button
                  key={pid}
                  type="button"
                  className="chip"
                  onClick={() => send({ t: 'host.actFor', playerId: pid, c2s: { t: 'night.action', action: { kind: 'pass' } } })}
                >
                  {view.players.find((p) => p.id === pid)?.name} · пропустить за него
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {ended && (
        <section className="card">
          <h3>Итог</h3>
          <p className="hint">Партия завершена. Комната закроется сама через несколько минут.</p>
        </section>
      )}

      <section className="card">
        <h3>Стол с раскрытыми ролями</h3>
        <ul className="player-list host-list">
          {view.players
            .filter((p) => p.seat > 0)
            .map((p) => (
              <li key={p.id} className={p.alive ? '' : 'dead'}>
                <span className="seat">{p.seat}</span>
                <span className="pname">{p.name}</span>
                <span className={p.role !== null ? `team-badge team-${roleTeam(p.role)}` : 'team-badge'}>
                  {p.role !== null ? roleName(p.role) : '—'}
                </span>
                <span className="host-extra">
                  {p.voteTarget !== null
                    ? p.voteTarget === 'abstain'
                      ? 'воздержался'
                      : `голос: ${view.players.find((x) => x.id === p.voteTarget)?.name}`
                    : ''}
                  {p.offlineRounds > 0 ? ` · офлайн ${p.offlineRounds} ноч.` : ''}
                </span>
                {!ended && p.role !== null && (
                  <button
                    type="button"
                    className="chip tiny"
                    onClick={() => send({ t: 'host.reveal', playerId: p.id })}
                  >
                    раскрыть
                  </button>
                )}
              </li>
            ))}
        </ul>
      </section>

      {view.lastNight !== null && view.lastNight.round === view.phase.round && (
        <section className="card">
          <h3>Последняя ночь</h3>
          <p className="hint">{nightSummary(view)}</p>
        </section>
      )}

      <section className="card log-panel">
        <h3>Протокол с закрытыми деталями</h3>
        <ul className="log">
          {log.slice(-40).map((e) => (
            <li key={e.seq} className="dim">
              {hostLine(e, view)}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

function roleTeam(role: PlayerId & string): string {
  if (role === 'mafia' || role === 'don' || role === 'consigliere' || role === 'blackmailer') return 'mafia';
  if (role === 'maniac') return 'maniac';
  if (role === 'jester') return 'jester';
  return 'city';
}

function nightSummary(view: HostView): string {
  const n = view.lastNight!;
  const name = (id: PlayerId) => view.players.find((p) => p.id === id)?.name ?? '…';
  const parts: string[] = [];
  if (n.blocked.length > 0) parts.push(`Блок: ${n.blocked.map(name).join(', ')}`);
  if (n.killsVoidedByBlock.length > 0) parts.push('Выстрелы сорваны блоком');
  if (n.saved.length > 0) parts.push(`Спасены: ${n.saved.map((s) => name(s.target)).join(', ')}`);
  if (n.bodyguardDiedFor.length > 0) parts.push(`Телохранитель закрыл: ${n.bodyguardDiedFor.map(name).join(', ')}`);
  if (n.avengerRevenged !== null) {
    parts.push(`${name(n.avengerRevenged.avenger)} мстит — падает ${name(n.avengerRevenged.killed)}`);
  }
  if (parts.length === 0) parts.push('Тихая ночь.');
  return parts.join(' · ');
}

function hostLine(e: GameEvent, view: HostView): string {
  const name = (id: PlayerId) => view.players.find((p) => p.id === id)?.name ?? '…';
  const p = e.payload;
  switch (p.e) {
    case 'nightBegins':
      return `Ночь ${p.round}.`;
    case 'dawnReport':
      return `Рассвет: ${p.deaths.map((d) => name(d.playerId)).join(', ') || 'тихо'}.`;
    case 'voteCast': {
      const voter = view.players.find((x) => x.id === p.voter);
      const target = voter?.voteTarget;
      if (target === undefined || target === null) return `${name(p.voter)} голосует: …`;
      return `${name(p.voter)} голосует: ${target === 'abstain' ? 'воздержаться' : name(target)}`;
    }
    case 'executed':
      return `Казнён ${name(p.playerId)} (${p.votesFor} голосов).`;
    case 'hunterShot':
      return p.target !== null ? `Охотник ${name(p.hunter)} застрелил ${name(p.target)}.` : 'Охотник промолчал.';
    default:
      return '';
  }
}
