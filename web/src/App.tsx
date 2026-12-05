import { GameSocket } from './ws/client.js';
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
