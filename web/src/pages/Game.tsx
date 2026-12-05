import { useEffect, useRef, useState } from 'react';
import type { GameEvent, NightAction, PlayerId, PlayerView, RoleId } from '@mafia/shared';
import { ROLE_CATALOG } from '@mafia/shared';
import { roleDescription, roleName, send, useGame } from '../store/gameStore.js';

// ============================================================
// Экран игрока: стол, своя роль, ночные ходы, суд и лог.
// ============================================================

const PHASE_NAMES: Record<string, string> = {
  lobby: 'Лобби',
  night: 'Ночь',
  dawn: 'Рассвет',
  hunterShot: 'Выстрел охотника',
  day: 'День',
  vote: 'Город голосует',
  lastWords: 'Последние слова',
  ended: 'Партия окончена',
};

export function Game({ view }: { view: PlayerView }) {
  const log = useGame((s) => s.log);
  const you = view.players.find((p) => p.id === view.you);
  const def = view.yourRole !== null ? ROLE_CATALOG[view.yourRole] : null;

  return (
    <main className="game">
      <header className="game-head">
        <span className="label">
          {view.roomCode} · {PHASE_NAMES[view.phase.id] ?? view.phase.id}
        </span>
        <Timer endsAt={view.phase.paused ? null : view.phase.endsAt} paused={view.phase.paused} />
      </header>

      {view.winner !== null && (
        <div className={view.winner === 'mafia' ? 'banner win-mafia' : 'banner win-city'}>
          {view.winner === 'mafia'
            ? 'Мафия взяла город.'
            : view.winner === 'city'
              ? 'Город зачистил мафию.'
              : view.winner === 'maniac'
                ? 'Маньяк остался последним.'
                : view.winner === 'lovers'
                  ? 'Влюблённые сбежали от всех.'
                  : 'Шут добился своего.'}
        </div>
      )}

      {def !== null && (
        <section className={def.team === 'mafia' ? 'rolecard mafia' : def.team === 'city' ? 'rolecard city' : 'rolecard'}>
          <span className="label">ваша роль</span>
          <h3>{def.name}</h3>
          <p>{def.description}</p>
          {view.yourLovers.length > 0 && (
            <p className="lovers">
              Влюблён с {view.players.find((p) => p.id === view.yourLovers[0])?.name ?? '…'}
            </p>
          )}
          {view.yourChecks.length > 0 && (
            <div className="checks">
              <span className="label">ваши проверки</span>
              <ul>
                {view.yourChecks.map((c, i) => (
                  <li key={i}>
                    {view.players.find((p) => p.id === c.target)?.name ?? '…'} —{' '}
                    {c.outcome === 'mafia'
                      ? 'мафия'
                      : c.outcome === 'clean'
                        ? 'чист'
                        : c.outcome === 'role' && c.role
                          ? roleName(c.role)
                          : c.outcome.startsWith('team:')
                            ? ({ 'team:city': 'город', 'team:mafia': 'мафия', 'team:maniac': 'маньяк' } as Record<string, string>)[c.outcome] ?? c.outcome
                            : c.outcome}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <section className="card">
        <h3>Стол · {view.players.filter((p) => p.alive).length} живых</h3>
        <ul className="player-list game-list">
          {view.players.map((p) => (
            <li
              key={p.id}
              className={[
                p.id === view.you ? 'you' : '',
                p.alive ? '' : 'dead',
                view.voteState?.voted.includes(p.id) ? 'voted' : '',
              ].join(' ')}
            >
              <span className="seat">{p.seat}</span>
              <span className="pname">{p.name}</span>
              {p.mayorRevealed && <span className="badge">мэр ×2</span>}
              {p.role !== null && p.id !== view.you && <span className="badge role-badge">{roleName(p.role)}</span>}
              {p.id === view.you && p.role !== null && <span className="badge role-badge you-role">{roleName(p.role)}</span>}
              <span className={p.online ? 'dot on' : 'dot'} />
            </li>
          ))}
        </ul>
        {view.blackmailedToday && <p className="err">Шантажист зашил вам рот: сегодня вы молчите и не голосуете.</p>}
      </section>

      <ActionPanel view={view} />
      <DayAbilities view={view} />
      <ReturnCode />
      {view.mafiaChat.length > 0 && (
        <section className="card log-panel">
          <h3>Совет мафии</h3>
          <ul className="log">
            {view.mafiaChat
              .filter((e) => e.payload.e === 'chat')
              .slice(-30)
              .map((e) => {
                const c = e.payload as { e: 'chat'; name: string; text: string };
                return (
                  <li key={e.seq} className="chat">
                    {c.name}: {c.text}
                  </li>
                );
              })}
          </ul>
          {view.phase.id === 'night' && view.pendingAction?.k === 'nightAction' && view.pendingAction.role === 'don' && (
            <form
              className="chat-row"
              onSubmit={(ev) => {
                ev.preventDefault();
                const input = (ev.currentTarget.elements.namedItem('mafiaText') as HTMLInputElement | null);
                if (input !== null && input.value.trim().length > 0) {
                  send({ t: 'chat.send', channel: 'mafia', text: input.value.trim() });
                  input.value = '';
                }
              }}
            >
              <input name="mafiaText" maxLength={500} placeholder="Семья, кого берём?.." />
              <button type="submit" className="primary">
                Сказать
              </button>
            </form>
          )}
        </section>
      )}
      <LogPanel view={view} log={log} youId={view.you} />
    </main>
  );
}

// ------------------------------------------------------------
// Панель действий по подсказке сервера
// ------------------------------------------------------------

function ActionPanel({ view }: { view: PlayerView }) {
  const prompt = view.pendingAction;
  if (prompt === null || view.winner !== null) return null;
  const others = view.players.filter((p) => p.alive && p.id !== view.you);
  const dead = view.players.filter((p) => !p.alive);

  switch (prompt.k) {
    case 'nightAction': {
      const def = ROLE_CATALOG[prompt.role];
      const isJournalist = prompt.role === 'journalist';
      const isCupid = prompt.role === 'cupid';
      return (
        <section className="card action">
          <h3>Ночной ход · {def.name}</h3>
          <p className="hint">{def.description}</p>
          {isCupid ? (
            <CupidPicker candidates={others} />
          ) : (
            <TargetGrid
              candidates={isJournalist ? dead : others}
              onPick={(id) => send({ t: 'night.action', action: actionFor(prompt.role, id) })}
            />
          )}
          <button type="button" className="ghost" onClick={() => send({ t: 'night.action', action: { kind: 'pass' } })}>
            Пропустить
          </button>
        </section>
      );
    }
    case 'vote': {
      const notVoted = view.voteState?.notVoted ?? [];
      return (
        <section className="card action">
          <h3>Голосование</h3>
          <p className="hint">
            Сказались {view.voteState?.voted.length ?? 0}, молчат {notVoted.length}.
          </p>
          <TargetGrid
            candidates={others}
            onPick={(id) => send({ t: 'vote.cast', target: id })}
          />
          <button type="button" className="ghost" onClick={() => send({ t: 'vote.cast', target: 'abstain' })}>
            Воздержаться
          </button>
        </section>
      );
    }
    case 'hunterShot': {
      return (
        <section className="card action">
          <h3>Выстрел охотника</h3>
          <TargetGrid candidates={others} onPick={(id) => send({ t: 'hunter.shoot', target: id })} />
          <button type="button" className="ghost" onClick={() => send({ t: 'hunter.shoot', target: 'pass' })}>
            Опустить ружьё
          </button>
        </section>
      );
    }
    case 'lastWords': {
      return <LastWords />;
    }
    case 'sleep': {
      return (
        <section className="card action dim">
          <h3>Спите</h3>
          <p className="hint">Город спит. Ваш ход не сейчас.</p>
        </section>
      );
    }
    case 'spectate': {
      return (
        <section className="card action dim">
          <h3>Вы наблюдаете</h3>
          <p className="hint">Мёртвые видят город, но не говорят.</p>
        </section>
      );
    }
    default:
      return null;
  }
}

function actionFor(role: RoleId, target: PlayerId): NightAction {
  switch (role) {
    case 'don':
    case 'mafia':
      return { kind: 'kill', target };
    case 'consigliere':
    case 'detective':
    case 'sergeant':
      return { kind: 'check', target };
    case 'journalist':
      return { kind: 'checkDead', target };
    case 'doctor':
    case 'nurse':
      return { kind: 'heal', target };
    case 'hooker':
      return { kind: 'block', target };
    case 'bodyguard':
      return { kind: 'guard', target };
    case 'blackmailer':
      return { kind: 'blackmail', target };
    case 'maniac':
      return { kind: 'maniacKill', target };
    default:
      return { kind: 'pass' };
  }
}

function TargetGrid({ candidates, onPick }: { candidates: { id: string; name: string; seat: number }[]; onPick: (id: PlayerId) => void }) {
  if (candidates.length === 0) {
    return <p className="hint">Подходящих целей нет.</p>;
  }
  return (
    <div className="targets">
      {candidates.map((c) => (
        <button type="button" key={c.id} className="target" onClick={() => onPick(c.id)}>
          <span className="tseat">{c.seat}</span>
          {c.name}
        </button>
      ))}
    </div>
  );
}

function CupidPicker({ candidates }: { candidates: { id: string; name: string; seat: number }[] }) {
  const [a, setA] = useState<PlayerId | null>(null);
  return (
    <>
      <p className="hint">Выберите двоих: {a !== null ? 'остался второй' : 'первый'}</p>
      <div className="targets">
        {candidates.map((c) => (
          <button
            type="button"
            key={c.id}
            className={a === c.id ? 'target picked' : 'target'}
            onClick={() => {
              if (a === null) setA(c.id);
              else if (a === c.id) setA(null);
              else send({ t: 'night.action', action: { kind: 'link', a, b: c.id } });
            }}
          >
            <span className="tseat">{c.seat}</span>
            {c.name}
          </button>
        ))}
      </div>
    </>
  );
}

function LastWords() {
  const [text, setText] = useState('');
  return (
    <section className="card action">
      <h3>Последние слова</h3>
      <textarea
        value={text}
        maxLength={500}
        onChange={(e) => setText(e.target.value)}
        placeholder="Город, вы ошиблись…"
      />
      <button type="button" className="primary" onClick={() => send({ t: 'lastWords', text })}>
        Сказать и уйти
      </button>
    </section>
  );
}

// ------------------------------------------------------------
// Дневные способности
// ------------------------------------------------------------

function DayAbilities({ view }: { view: PlayerView }) {
  const you = view.players.find((p) => p.id === view.you);
  const dayish = view.phase.id === 'day' || view.phase.id === 'vote';
  if (!dayish || you === undefined || !you.alive || view.winner !== null) return null;
  const role = view.yourRole;
  const lawyerUsed = you.role !== null && role === 'lawyer' && lawyerUsedIn(view);
  void lawyerUsed;
  const others = view.players.filter((p) => p.alive && p.id !== view.you);
  return (
    <>
      {role === 'lawyer' && !lawyerUsedIn(view) && (
        <section className="card action">
          <h3>Защита адвоката</h3>
          <p className="hint">Раз за партию: цель казнят только двумя третями голосов.</p>
          <TargetGrid candidates={others} onPick={(id) => send({ t: 'lawyer.defend', target: id })} />
        </section>
      )}
      {role === 'mayor' && !you.mayorRevealed && (
        <section className="card action">
          <h3>Мэр</h3>
          <button type="button" className="primary" onClick={() => send({ t: 'mayor.reveal' })}>
            Раскрыться: голос за двоих
          </button>
        </section>
      )}
    </>
  );
}

function lawyerUsedIn(view: PlayerView): boolean {
  // Признак «защита потрачена» приходит событием lawyerDefends.
  return view.events.some((e) => e.payload.e === 'lawyerDefends');
}

// ------------------------------------------------------------
// Лог и чат
// ------------------------------------------------------------

function LogPanel({ view, log, youId }: { view: PlayerView; log: GameEvent[]; youId: PlayerId }) {
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);
  const dayish = view.phase.id === 'day' || view.phase.id === 'vote';
  const canTalk =
    dayish &&
    view.players.find((p) => p.id === youId)?.alive === true &&
    !view.blackmailedToday;

  useEffect(() => {
    if (endRef.current !== null) endRef.current.scrollIntoView({ block: 'end' });
  }, [log.length]);

  return (
    <section className="card log-panel">
      <h3>Протокол города</h3>
      <ul className="log">
        {log
          .slice(-60)
          .map((e) => {
            const d = describe(e, view);
            return d.text.length === 0 ? null : (
              <li key={e.seq} className={d.cls}>
                {d.text}
              </li>
            );
          })}
      </ul>
      <div ref={endRef} />
      {canTalk && (
        <form
          className="chat-row"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (text.trim().length > 0) {
              send({ t: 'chat.send', channel: 'day', text: text.trim() });
              setText('');
            }
          }}
        >
          <input value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="Слово в город…" />
          <button type="submit" className="primary">
            Сказать
          </button>
        </form>
      )}
    </section>
  );
}

function describe(e: GameEvent, view: PlayerView): { text: string; cls: string } {
  const name = (id: PlayerId) => view.players.find((p) => p.id === id)?.name ?? 'кто-то';
  const p = e.payload;
  switch (p.e) {
    case 'playerJoined':
      return { text: `${p.name} садится за стол.`, cls: 'dim' };
    case 'playerLeft':
      return { text: `${name(p.playerId)} покидает стол.`, cls: 'dim' };
    case 'setupChanged':
      return { text: 'Настройки партии обновлены.', cls: 'dim' };
    case 'gameStarted':
      return { text: 'Роли розданы. Город засыпает.', cls: 'strong' };
    case 'roleDealt':
      return { text: `Ваша роль: ${roleName(p.role)}.`, cls: 'strong private' };
    case 'loversLinked':
      return { text: `Вы влюблены в ${name(p.with)}.`, cls: 'private' };
    case 'checkResult':
      return { text: `Проверка: ${name(p.r.target)} — ${p.r.outcome === 'mafia' ? 'мафия' : p.r.outcome === 'clean' ? 'чист' : p.r.role ? roleName(p.r.role) : p.r.outcome}.`, cls: 'private' };
    case 'saved':
      return { text: `Ночью вы спасли ${name(p.target)}.`, cls: 'private' };
    case 'nightBegins':
      return { text: `Ночь ${p.round}. Город спит.`, cls: 'strong' };
    case 'dawnReport':
      return {
        text:
          p.deaths.length === 0
            ? 'Утро. Ночь прошла спокойно.'
            : `Утро. Без ${p.deaths.map((d) => name(d.playerId)).join(', ')}${p.deaths.some((d) => d.role) ? ` (${p.deaths.map((d) => (d.role ? roleName(d.role) : '')).filter(Boolean).join(', ')})` : ''}.`,
        cls: 'strong',
      };
    case 'dayBegins':
      return { text: `День ${p.round}. Город говорит.`, cls: 'strong' };
    case 'voteCast':
      return { text: `${name(p.voter)} проголосовал.`, cls: 'dim' };
    case 'mayorRevealed':
      return { text: `${name(p.playerId)} — мэр. Его голос за двоих.`, cls: 'strong' };
    case 'lawyerDefends':
      return { text: `Адвокат встаёт на защиту ${name(p.target)}.`, cls: 'strong' };
    case 'blackmailed':
      return { text: 'Кто-то за этим столом сегодня молчит: рот зашит шантажом.', cls: 'dim' };
    case 'lastWords':
      return { text: `${name(p.playerId)}: «${p.text}»`, cls: 'lastwords' };
    case 'executed':
      return { text: `Город казнил ${name(p.playerId)}${p.role ? ` — ${roleName(p.role)}` : ''} (${p.votesFor} голосов).`, cls: 'strong' };
    case 'noExecution':
      return { text: 'Город никого не казнил.', cls: 'dim' };
    case 'loversGrief':
      return { text: `${name(p.grief)} умирает от горя по ${name(p.dead)}.`, cls: 'strong' };
    case 'personalWin':
      return { text: `Шут ${name(p.playerId)} добился своего: его казнили.`, cls: 'strong' };
    case 'gameEnded':
      return {
        text: `Партия окончена. ${p.winner !== null ? (p.winner === 'city' ? 'Побеждает город.' : p.winner === 'mafia' ? 'Побеждает мафия.' : p.winner === 'maniac' ? 'Побеждает маньяк.' : p.winner === 'lovers' ? 'Побеждают влюблённые.' : 'Побеждает шут.') : p.reason}`,
        cls: 'strong',
      };
    case 'phaseChanged':
      return { text: `— ${PHASE_NAMES[p.phase] ?? p.phase} —`, cls: 'phase' };
    case 'hunterMayShoot':
      return { text: `У ${name(p.hunter)} было ружьё.`, cls: 'strong' };
    case 'hunterShot':
      return { text: p.target !== null ? `Охотник ${name(p.hunter)} забирает с собой ${name(p.target)}.` : 'Охотник опустил ружьё.', cls: 'strong' };
    case 'chat':
      return { text: `${p.name}: ${p.text}`, cls: p.from === view.you ? 'chat you' : 'chat' };
    case 'hostMessage':
      return { text: p.text, cls: 'dim' };
    default:
      return { text: '', cls: '' };
  }
}

// ------------------------------------------------------------
// Код возврата: страховка от смены адреса игры
// ------------------------------------------------------------

export function ReturnCode() {
  const [token] = useState<null | { roomCode: string; secret: string }>(() => {
    try {
      return JSON.parse(localStorage.getItem('mafia-online:token') ?? 'null');
    } catch {
      return null;
    }
  });
  const [copied, setCopied] = useState(false);
  if (token === null) return null;
  return (
    <section className="card rejoin-card">
      <span className="label">код возврата</span>
      <p className="hint">Запишите: он вернёт вас в партию, если адрес игры сменится.</p>
      <div className="rejoin-row">
        <code>{token.roomCode}</code>
        <code className="secret">{token.secret.slice(0, 12)}…</code>
        <button
          type="button"
          className="chip tiny"
          onClick={() => {
            void navigator.clipboard?.writeText(`${token.roomCode} ${token.secret}`);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? 'скопировано' : 'копировать'}
        </button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------
// Таймер
// ------------------------------------------------------------

function Timer({ endsAt, paused }: { endsAt: number | null; paused: boolean }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (endsAt === null) {
      setLeft(null);
      return;
    }
    const tick = () => setLeft(Math.max(0, Math.round((endsAt - Date.now()) / 1000)));
    tick();
    const iv = setInterval(tick, 250);
    return () => clearInterval(iv);
  }, [endsAt]);
  if (paused) return <span className="timer paused">пауза</span>;
  if (left === null) return <span className="timer" />;
  const mm = Math.floor(left / 60);
  const ss = left % 60;
  return (
    <span className={left <= 10 ? 'timer low' : 'timer'}>
      {mm}:{String(ss).padStart(2, '0')}
    </span>
  );
}
