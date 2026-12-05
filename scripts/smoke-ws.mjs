// ============================================================
// Smoke-тест без браузера: боты играют полную автопартию по WS.
// Запуск: npm run smoke (сервер должен быть поднят на :3000).
// ============================================================
import WebSocket from 'ws';

const PORT = process.env.PORT ?? 3000;
const URL = process.env.SMOKE_URL ?? `ws://localhost:${PORT}/ws`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

class Bot {
  constructor(name) {
    this.name = name;
    this.ws = null;
    this.token = null;
    this.view = null;
    this.privates = [];
    this.awaiting = [];
  }

  connect(authMsg) {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(URL);
      this.ws.on('error', reject);
      this.ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.t === 'auth.ok') {
          this.token = msg.token;
          this.view = msg.view;
          resolve(msg);
        } else if (msg.t === 'state.sync') {
          this.view = msg.view;
        } else if (msg.t === 'private') {
          this.privates.push(msg.e);
        } else if (msg.t === 'event') {
          // Живой лог — сигналят ожидающим.
        } else if (msg.t === 'error') {
          // Ошибки ходов не фатальны (бот мог поторопиться).
        } else if (msg.t === 'auth.err') {
          reject(new Error(`auth.err ${msg.code}: ${msg.msg ?? ''}`));
        }
      });
      this.ws.on('open', () => this.ws.send(JSON.stringify(authMsg)));
    });
  }

  send(msg) {
    this.ws.send(JSON.stringify(msg));
  }

  get phase() {
    return this.view?.phase?.id;
  }

  get you() {
    return this.view?.you;
  }

  get prompt() {
    return this.view?.pendingAction ?? null;
  }

  /** Разумный ход бота: валидная цель из своей вьюхи. */
  act() {
    const v = this.view;
    if (v === null || v.pendingAction === null) return;
    const prompt = v.pendingAction;
    const alive = v.players.filter((p) => p.alive && p.id !== this.you);
    const first = alive[0]?.id ?? 'pass';
    switch (prompt.k) {
      case 'nightAction': {
        const kindByRole = {
          kill: 'kill',
          check: 'check',
          checkDead: 'checkDead',
          heal: 'heal',
          block: 'block',
          guard: 'guard',
          blackmail: 'blackmail',
          maniacKill: 'maniacKill',
          link: 'link',
        };
        const kind = kindByRole[prompt.role] ?? 'pass';
        if (kind === 'link') {
          this.send({ t: 'night.action', action: { kind: 'link', a: alive[0].id, b: alive[1].id } });
        } else if (kind === 'checkDead') {
          const dead = v.players.find((p) => !p.alive);
          this.send({ t: 'night.action', action: dead ? { kind: 'checkDead', target: dead.id } : { kind: 'pass' } });
        } else if (kind === 'heal' || kind === 'block' || kind === 'guard' || kind === 'blackmail') {
          this.send({ t: 'night.action', action: { kind, target: first } });
        } else {
          this.send({ t: 'night.action', action: { kind, target: first } });
        }
        return;
      }
      case 'vote': {
        this.send({ t: 'vote.cast', target: first });
        return;
      }
      case 'hunterShot': {
        this.send({ t: 'hunter.shoot', target: first });
        return;
      }
      case 'lastWords': {
        this.send({ t: 'lastWords', text: 'Город, я не мафия!' });
        return;
      }
      default:
        return;
    }
  }

  close() {
    this.ws.close();
  }
}

async function waitFor(pred, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pred()) return;
    await sleep(50);
  }
  fail(`таймаут ожидания: ${what}`);
}

const SETUP = {
  mode: 'auto',
  slots: [
    { role: 'civilian', count: 4 },
    { role: 'don', count: 1 },
    { role: 'detective', count: 1 },
    { role: 'doctor', count: 1 },
    { role: 'maniac', count: 1 },
  ],
  timings: { nightSec: 3, discussionSec: 3, voteSec: 3, hunterShotSec: 3, lastWordsSec: 2, dawnSec: 1 },
  options: {
    showRoleOnDeath: true,
    jesterEndsGame: false,
    nightMafiaChat: true,
    absentAutoKillAfterRounds: 0,
    allowBothMedics: false,
  },
};

async function main() {
  console.log('▶ smoke: подключение создателя');
  const creator = new Bot('Создатель');
  const auth = await creator.connect({ t: 'room.create', name: 'Создатель', setup: SETUP });
  const code = auth.view.roomCode;
  console.log(`✓ комната ${code} создана, режим ${auth.view.mode}`);

  const bots = [creator];
  for (let i = 1; i < 8; i++) {
    const bot = new Bot(`Игрок${i}`);
    await bot.connect({ t: 'room.join', code, name: `Игрок${i}` });
    bots.push(bot);
  }
  console.log('✓ 8 игроков за столом');

  await waitFor(() => bots.every((b) => b.view.players.length === 8), 5000, 'все видят лобби');

  creator.send({ t: 'game.start' });
  await waitFor(() => creator.phase === 'night', 5000, 'старт партии');
  console.log('✓ роли розданы, ночь 1');

  // Все получили СВОЮ роль и только свою.
  await waitFor(() => bots.every((b) => b.view.yourRole !== null), 5000, 'роли у всех');
  const rolesSeen = new Set(bots.map((b) => b.view.yourRole));
  if (rolesSeen.size < 5) fail('ролей меньше, чем должно быть');
  const othersLeaked = bots.some((b) => b.view.players.some((p) => p.role !== null && p.id !== b.you));
  if (othersLeaked) fail('чужая роль утекла в PlayerView!');

  // Полная партия: боты ходят по подсказкам, фазы гонит сервер.
  let ended = false;
  let winner = null;
  const onEnded = [];
  for (const bot of bots) {
    bot.ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.t === 'event' && msg.e.payload.e === 'gameEnded') {
        ended = true;
        winner = msg.e.payload.winner;
        for (const cb of onEnded) cb();
      }
    });
  }

  const drive = setInterval(() => {
    for (const bot of bots) bot.act();
  }, 200);

  await waitFor(() => ended, 120_000, 'партия до конца');
  clearInterval(drive);
  console.log(`✓ партия закончена, победитель: ${winner ?? 'никто (ведущий?)'}`);

  // Реконнект: игрок рвёт сокет и возвращается по секрету.
  const quitter = bots[3];
  const roleBefore = quitter.view.yourRole;
  const secret = quitter.token.secret;
  quitter.close();
  await sleep(300);
  const reborn = new Bot(quitter.name);
  await reborn.connect({ t: 'auth.reconnect', code, secret });
  if (reborn.view.yourRole !== roleBefore) fail('роль после реконнекта не совпала');
  console.log('✓ реконнект вернул роль');

  for (const bot of [reborn, ...bots.filter((b) => b !== reborn && b !== quitter)]) bot.close();
  console.log('✔ smoke пройден');
  process.exit(0);
}

main().catch((e) => fail(e.message));
