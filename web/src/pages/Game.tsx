import { useEffect, useRef, useState } from 'react';
import type { GameEvent, NightAction, PlayerId, PlayerView } from '@mafia/shared';
import { ROLE_CATALOG } from '@mafia/shared';
import { roleDescription, roleName, roleTeamShort, send, useGame } from '../store/gameStore.js';
import { useVoice, voice } from '../ws/voice.js';
import { RoundTable } from '../components/RoundTable.js';
import { MicButton } from '../components/MicButton.js';

// ============================================================
// Экран игрока: круглый стол, своя роль, ночные ходы и суд
// выбором места за столом, голос в обсуждении, протокол.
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

const PHASE_HINTS: Record<string, string> = {
  night: 'Город спит. Ходите тихо.',
  dawn: 'Город просыпается и считает потери.',
  day: 'Обсуждение: говорите по одному, микрофон открыт.',
  vote: 'Выберите место за столом — кого казнить.',
  lastWords: 'Слово казнённому.',
  hunterShot: 'Охотник целится.',
};

export function Game({ view }: { view: PlayerView }) {
  const log = useGame((s) => s.log);
  const talking = useVoice((s) => s.talking);
  const myTalking = useVoice((s) => s.myTalking);
  const you = view.players.find((p) => p.id === view.you);
  const alive = you?.alive ?? false;
  const dayish = view.phase.id === 'day' || view.phase.id === 'vote';
  const ended = view.phase.id === 'ended';
  const cupid = useCupidPick(view);
  const pick = pickable(view, cupid);

  // Голосовая сетка: состав участников приходит с вьюхой.
  useEffect(() => {
    voice.syncRoster(view.voiceRoster, view.you, (to, data) => send({ t: 'rtc.signal', to, data }));
  }, [view.voiceRoster.join(','), view.you]);

  // Вне дня микрофон гасим.
  useEffect(() => {
    if (!dayish && useVoice.getState().myTalking) void voice.setTalking(false);
  }, [dayish]);

  const talkingMap: Record<PlayerId, number> = { ...talking };
  if (myTalking) talkingMap[view.you] = Date.now();

  const def = view.yourRole !== null ? ROLE_CATALOG[view.yourRole] : null;

  return (
    <main className="game">
      <header className="game-head">
        <span className="label">
          {view.roomCode} · {PHASE_NAMES[view.phase.id] ?? view.phase.id} · круг {view.phase.round}
        </span>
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
          <RoleArt role={view.yourRole!} big={true} />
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
                          : ({ 'team:city': 'город', 'team:mafia': 'мафия', 'team:maniac': 'маньяк' } as Record<string, string>)[c.outcome] ?? c.outcome}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <RoundTable
        players={view.players.map((p) => ({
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
        talking={talkingMap}
        votedIds={view.voteState?.voted}
        pickableIds={pick.ids}
        markedId={pick.marked}
        onPick={pick.onPick}
        center={
          <>
            <span className="hub-phase">{PHASE_NAMES[view.phase.id] ?? view.phase.id}</span>
            <Timer endsAt={view.phase.paused ? null : view.phase.endsAt} paused={view.phase.paused} inHub />
            <Feed view={view} log={log} />
          </>
        }
      />

      <ActionPanel view={view} />
      <DayAbilities view={view} />
      {dayish && alive && !ended && <MicButton />}
      {view.blackmailedToday && <p className="err center-err">Шантажист зашил вам рот: сегодня вы молчите.</p>}
      <ReturnCode />
      <LogPanel view={view} log={log} youId={view.you} />
    </main>
  );
}

// ------------------------------------------------------------
// Чего сейчас ждёт стол от игрока
// ------------------------------------------------------------

interface Pickable {
  ids: PlayerId[] | null;
  onPick: ((id: PlayerId) => void) | undefined;
  marked: PlayerId | null;
}

function pickable(view: PlayerView, cupid: { marked: PlayerId | null; onPick: (id: PlayerId) => void }): Pickable {
  const prompt = view.pendingAction;
  const others = view.players.filter((p) => p.alive && p.id !== view.you).map((p) => p.id);
  const dead = view.players.filter((p) => !p.alive).map((p) => p.id);
  if (prompt === null || view.winner !== null) return { ids: null, onPick: undefined, marked: null };
  switch (prompt.k) {
    case 'nightAction': {
      const role = prompt.role;
      if (role === 'cupid') {
        // Двое: первый клик отмечает, второй — связывает.
        return { ids: others, onPick: cupid.onPick, marked: cupid.marked };
      }
      const targets = role === 'journalist' ? dead : others;
      return {
        ids: targets,
        marked: null,
        onPick: (id) => send({ t: 'night.action', action: actionFor(role, id) }),
      };
    }
    case 'vote':
      return { ids: others, marked: null, onPick: (id) => send({ t: 'vote.cast', target: id }) };
    case 'hunterShot':
      return { ids: others, marked: null, onPick: (id) => send({ t: 'hunter.shoot', target: id }) };
    default:
      return { ids: null, onPick: undefined, marked: null };
  }
}

function actionFor(role: string, target: PlayerId): NightAction {
  const map: Record<string, NightAction['kind']> = {
    don: 'kill',
    mafia: 'kill',
    consigliere: 'check',
    detective: 'check',
    sergeant: 'check',
    journalist: 'checkDead',
    doctor: 'heal',
    nurse: 'heal',
    hooker: 'block',
    bodyguard: 'guard',
    blackmailer: 'blackmail',
    maniac: 'maniacKill',
  };
  const kind = map[role] ?? 'pass';
  return kind === 'pass' ? { kind: 'pass' } : ({ kind, target } as NightAction);
}

// ------------------------------------------------------------
// Панель действий: подсказка + отказ/воздержание/прочее
// ------------------------------------------------------------

function ActionPanel({ view }: { view: PlayerView }) {
  const prompt = view.pendingAction;
  if (prompt === null || view.winner !== null) return null;
  switch (prompt.k) {
    case 'nightAction': {
      const def = ROLE_CATALOG[prompt.role];
      return (
        <section className="card action">
          <h3>Ночной ход · {def.name}</h3>
          <p className="hint">
            {prompt.role === 'cupid'
              ? 'Выберите двоих за столом: первый клик — отметить, второй — связать сердца.'
              : 'Выберите цель на столе.'}{' '}
            {def.description}
          </p>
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
            Сказались {view.voteState?.voted.length ?? 0}, молчат {notVoted.length}. Кликните по месту казни.
          </p>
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
          <p className="hint">Кликните по жертве на столе.</p>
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
  const [defendId, setDefendId] = useState('');
  if (!dayish || you === undefined || !you.alive || view.winner !== null) return null;
  const role = view.yourRole;
  const lawyerUsed = view.events.some((e) => e.payload.e === 'lawyerDefends');
  return (
    <>
      {role === 'lawyer' && !lawyerUsed && (
        <section className="card action">
          <h3>Защита адвоката</h3>
          <p className="hint">Раз за партию: цель казнят только двумя третями голосов.</p>
          <div className="rejoin-row">
            <select value={defendId} onChange={(e) => setDefendId(e.target.value)} aria-label="Кого защитить">
              <option value="">выберите игрока…</option>
              {view.players
                .filter((p) => p.alive && p.id !== view.you)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            <button
              type="button"
              className="primary"
              disabled={defendId === ''}
              onClick={() => {
                send({ t: 'lawyer.defend', target: defendId });
                setDefendId('');
              }}
            >
              Защитить
            </button>
          </div>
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

// Купидону нужен мультивыбор — он живёт внутри стола.
export function useCupidPick(view: PlayerView): { marked: PlayerId | null; onPick: (id: PlayerId) => void } {
  const [marked, setMarked] = useState<PlayerId | null>(null);
  return {
    marked,
    onPick: (id: PlayerId) => {
      if (marked === null) {
        setMarked(id);
        return;
      }
      if (marked === id) {
        setMarked(null);
        return;
      }
      send({ t: 'night.action', action: { kind: 'link', a: marked, b: id } });
      setMarked(null);
    },
  };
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
    case 'hostAssigned':
      return { text: `Ведущий партии: ${p.name}.`, cls: 'strong' };
    case 'setupChanged':
      return { text: 'Настройки партии обновлены.', cls: 'dim' };
    case 'gameStarted':
      return { text: 'Роли розданы. Город засыпает.', cls: 'strong' };
    case 'roleDealt':
      return { text: `Ваша роль: ${roleName(p.role)}.`, cls: 'strong private' };
    case 'loversLinked':
      return { text: `Вы влюблены в ${name(p.with)}.`, cls: 'private' };
    case 'checkResult':
      return {
        text: `Проверка: ${name(p.r.target)} — ${
          p.r.outcome === 'mafia'
            ? 'мафия'
            : p.r.outcome === 'clean'
              ? 'чист'
              : p.r.role
                ? roleName(p.r.role)
                : ({ 'team:city': 'город', 'team:mafia': 'мафия', 'team:maniac': 'маньяк' } as Record<string, string>)[p.r.outcome] ?? p.r.outcome
        }.`,
        cls: 'private',
      };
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
      return {
        text: `Город казнил ${name(p.playerId)}${p.role ? ` — ${roleName(p.role)}` : ''} (${p.votesFor} голосов).`,
        cls: 'strong',
      };
    case 'noExecution':
      return { text: 'Город никого не казнил.', cls: 'dim' };
    case 'loversGrief':
      return { text: `${name(p.grief)} умирает от горя по ${name(p.dead)}.`, cls: 'strong' };
    case 'personalWin':
      return { text: `Шут ${name(p.playerId)} добился своего: его казнили.`, cls: 'strong' };
    case 'gameEnded':
      return {
        text: `Партия окончена. ${
          p.winner !== null
            ? p.winner === 'city'
              ? 'Побеждает город.'
              : p.winner === 'mafia'
                ? 'Побеждает мафия.'
                : p.winner === 'maniac'
                  ? 'Побеждает маньяк.'
                  : p.winner === 'lovers'
                    ? 'Побеждают влюблённые.'
                    : 'Побеждает шут.'
            : p.reason
        }`,
        cls: 'strong',
      };
    case 'phaseChanged':
      return { text: `— ${PHASE_NAMES[p.phase] ?? p.phase} —`, cls: 'phase' };
    case 'hunterMayShoot':
      return { text: `У ${name(p.hunter)} было ружьё.`, cls: 'strong' };
    case 'hunterShot':
      return {
        text: p.target !== null ? `Охотник ${name(p.hunter)} забирает с собой ${name(p.target)}.` : 'Охотник опустил ружьё.',
        cls: 'strong',
      };
    case 'chat':
      return { text: `${p.name}: ${p.text}`, cls: p.from === view.you ? 'chat you' : 'chat' };
    case 'hostMessage':
      return { text: p.text, cls: 'dim' };
    default:
      return { text: '', cls: '' };
  }
}

// ------------------------------------------------------------
// Таймер
// ------------------------------------------------------------

function Timer({ endsAt, paused, inHub }: { endsAt: number | null; paused: boolean; inHub?: boolean }) {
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
  if (inHub === true) {
    if (paused) return <span className="hub-watch paused">пауза</span>;
    if (left === null) return <span className="hub-watch">—</span>;
    return <span className={left <= 10 ? 'hub-watch low' : 'hub-watch'}>{left}</span>;
  }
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

// ------------------------------------------------------------
// Лента города в центре стола: последние заметные события.
// ------------------------------------------------------------

const FEED_EVENTS = new Set([
  'dawnReport',
  'executed',
  'noExecution',
  'voteCast',
  'chat',
  'nightBegins',
  'dayBegins',
  'gameEnded',
  'personalWin',
  'loversGrief',
  'hunterShot',
  'mayorRevealed',
  'lawyerDefends',
  'lastWords',
]);

function Feed({ view, log }: { view: PlayerView; log: GameEvent[] }) {
  const lines = log
    .filter((e) => FEED_EVENTS.has(e.payload.e))
    .slice(-5)
    .map((e) => {
      const d = describe(e, view);
      if (d.text.length === 0) return null;
      const mafia = e.payload.e === 'chat' && view.yourRole !== null && isMafiaish(view.yourRole);
      return (
        <li key={e.seq} className={mafia ? 'mafia-line' : ''}>
          {d.text}
        </li>
      );
    });
  return <ul className="hub-feed">{lines}</ul>;
}

function isMafiaish(role: string): boolean {
  return role === 'mafia' || role === 'don' || role === 'consigliere' || role === 'blackmailer';
}

// ------------------------------------------------------------
// Портрет роли (картинка кладётся в web/public/roles/<id>.png)
// ------------------------------------------------------------

function RoleArt({ role, big }: { role: string; big?: boolean }) {
  const [ok, setOk] = useState(true);
  if (!ok) return null;
  return (
    <img
      className={big ? 'role-art big' : 'role-art'}
      src={`/roles/${role}.png`}
      alt={roleName(role)}
      onError={() => setOk(false)}
    />
  );
}
