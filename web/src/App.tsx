import { useEffect } from 'react';
import { GameSocket } from './ws/client.js';
import { connectSocket } from './ws/connect.js';
import { useGame } from './store/gameStore.js';
import { Home, Notice } from './pages/Home.js';
import { Lobby } from './pages/Lobby.js';
import { Game } from './pages/Game.js';
import { HostConsole } from './pages/HostConsole.js';

export default function App() {
  const view = useGame((s) => s.view);
  const status = useGame((s) => s.status);
  const roomClosed = useGame((s) => s.roomClosed);
  const reset = useGame((s) => s.reset);
  const setSocket = useGame((s) => s.setSocket);

  // Открыли ссылку с сохранённым токеном — сразу возвращаемся в партию.
  useEffect(() => {
    if (useGame.getState().view === null && GameSocket.hasToken()) {
      const socket = connectSocket();
      setSocket(socket);
      socket.reconnectByToken();
    }
    // Только на монтировании: повторные попытки — дело кнопок и сокета.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (roomClosed !== null) {
    return (
      <main className="home">
        <section className="card form">
          <h3>Партия прервана</h3>
          <p className="hint">{roomClosed}</p>
          <button
            type="button"
            className="primary"
            onClick={() => {
              GameSocket.forgetToken();
              reset();
            }}
          >
            На главную
          </button>
        </section>
      </main>
    );
  }

  if (view === null) {
    return status === 'authed' ? <p>Загрузка стола…</p> : <Home />;
  }

  return (
    <>
      {view.kind === 'lobby' && <Lobby view={view} />}
      {view.kind === 'game' && <Game view={view} />}
      {view.kind === 'host' && <HostConsole view={view} />}
      <Notice />
    </>
  );
}
