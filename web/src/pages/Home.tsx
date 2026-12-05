import { useState } from 'react';
import { DEFAULT_OPTIONS, DEFAULT_SETUP_SLOTS, DEFAULT_TIMINGS, MAX_PLAYERS, MIN_PLAYERS } from '@mafia/shared';
import type { GameSetup, RoleId, SlotSpec } from '@mafia/shared';
import { ROLE_CATALOG } from '@mafia/shared';
import { GameSocket } from '../ws/client.js';
import { roleName, send, useGame } from '../store/gameStore.js';

// ============================================================
// Главная: создать комнату, войти по коду или вернуться в партию.
// ============================================================

export function Home() {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [mode, setMode] = useState<'auto' | 'host'>('auto');
  const [rejoinCode, setRejoinCode] = useState('');
  const [rejoinSecret, setRejoinSecret] = useState('');
  const setSocket = useGame((s) => s.setSocket);
  const setStatus = useGame((s) => s.setStatus);
  const setNotice = useGame((s) => s.setNotice);
  const hasToken = GameSocket.hasToken();

  function wire(): GameSocket {
    const socket = new GameSocket({
      onState: (v) => useGame.getState().pushState(v),
      onEvent: (e) => useGame.getState().pushEvent(e),
      onPrivate: (e) => useGame.getState().pushPrivate(e),
      onStatus: (s) => {
        setStatus(s);
        if (s === 'reconnecting') setNotice('Связь потеряна, возвращаемся…');
      },
      onClosed: (reason) => useGame.getState().setRoomClosed(reason),
      onError: (_c, msg) => {
        setNotice(msg || 'Не получилось войти.');
        GameSocket.forgetToken();
        useGame.getState().reset();
      },
    });
    setSocket(socket);
    return socket;
  }

  function createRoom() {
    if (name.trim().length === 0) {
      setNotice('Представьтесь городу.');
      return;
    }
    const slots: SlotSpec[] = DEFAULT_SETUP_SLOTS.map((s) => ({ role: s.role as RoleId, count: s.count }));
    const setup: GameSetup = {
      mode,
      slots,
      timings: DEFAULT_TIMINGS,
      options: DEFAULT_OPTIONS,
    };
    wire().create(name.trim(), setup);
  }

  function joinRoom() {
    if (name.trim().length === 0 || code.trim().length < 4) {
      setNotice('Нужны имя и код комнаты.');
      return;
    }
    wire().join(code.trim(), name.trim());
  }

  function returnToGame() {
    const socket = wire();
    if (!socket.reconnectByToken()) {
      setNotice('Код возврата не найден.');
    }
  }

  function rejoinByCode() {
    if (rejoinCode.trim().length < 4 || rejoinSecret.trim().length < 8) {
      setNotice('Нужны код комнаты и ваш код возврата.');
      return;
    }
    wire().connect({ t: 'auth.reconnect', code: rejoinCode.trim().toUpperCase(), secret: rejoinSecret.trim() });
  }

  return (
    <main className="home">
      <header className="home-head">
        <h1>
          Мафия <span>по сети</span>
        </h1>
        <p className="tagline">
          Город просыпается, когда засыпает честный люд. {MIN_PLAYERS}–{MAX_PLAYERS} игроков, стол в кармане.
        </p>
      </header>

      <section className="card form">
        <label className="field">
          <span>Как вас зовут</span>
          <input
            value={name}
            maxLength={24}
            onChange={(e) => setName(e.target.value)}
            placeholder="Имя за столом"
          />
        </label>

        <div className="modes">
          <button type="button" className={mode === 'auto' ? 'chip active' : 'chip'} onClick={() => setMode('auto')}>
            Без ведущего
          </button>
          <button type="button" className={mode === 'host' ? 'chip active' : 'chip'} onClick={() => setMode('host')}>
            С ведущим
          </button>
        </div>
        <p className="hint">
          {mode === 'auto'
            ? 'Сервер сам ведёт партию: таймеры, ночь, суд, подсчёт.'
            : 'Вы — ведущий: видите все роли и ведёте партию с отдельного экрана.'}
        </p>

        <button type="button" className="primary" onClick={createRoom}>
          Создать комнату
        </button>

        <div className="divider">
          <span>или войти</span>
        </div>

        <label className="field">
          <span>Код комнаты</span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="Например, K7X2M"
            className="code-input"
          />
        </label>
        <button type="button" className="primary ghost" onClick={joinRoom}>
          Войти по коду
        </button>

        {hasToken && (
          <button type="button" className="ghost small" onClick={returnToGame}>
            Вернуться в свою партию
          </button>
        )}

        <div className="divider">
          <span>оборвалась ссылка?</span>
        </div>

        <div className="rejoin">
          <p className="hint">
            Если адрес игры сменился (туннель перезапустили), войдите по коду комнаты и личному коду возврата — место и роль вернутся.
          </p>
          <div className="rejoin-row">
            <input
              value={rejoinCode}
              onChange={(e) => setRejoinCode(e.target.value.toUpperCase())}
              placeholder="КОМНАТА"
              aria-label="Код комнаты"
            />
            <input
              value={rejoinSecret}
              onChange={(e) => setRejoinSecret(e.target.value.trim())}
              placeholder="Код возврата"
              aria-label="Код возврата"
            />
          </div>
          <button type="button" className="ghost" onClick={rejoinByCode}>
            Войти по коду возврата
          </button>
        </div>

        <p className="roles-preview">
          {Object.values(ROLE_CATALOG)
            .slice(1, 8)
            .map((r) => roleName(r.id))
            .join(' · ')}
          <br />
          и ещё {Object.values(ROLE_CATALOG).length - 8} ролей в настройках
        </p>
      </section>

      <Notice />
    </main>
  );
}

export function Notice() {
  const notice = useGame((s) => s.notice);
  const setNotice = useGame((s) => s.setNotice);
  const status = useGame((s) => s.status);
  if (notice === null && status !== 'connecting' && status !== 'reconnecting') return null;
  return (
    <div className="notice" role="status">
      <span>{notice ?? (status === 'connecting' ? 'Подключаемся…' : 'Возвращаемся в партию…')}</span>
      <button type="button" onClick={() => setNotice(null)} aria-label="Закрыть">
        ×
      </button>
    </div>
  );
}

export { send };
