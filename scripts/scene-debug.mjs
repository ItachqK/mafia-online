// Дебаг сцены: повторяет шаги shots.mjs и печатает ВСЕ ответы сервера.
import WebSocket from 'ws';

const WSS = 'ws://localhost:3000/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Bot {
  constructor(name) {
    this.name = name;
    this.ws = null;
    this.token = null;
    this.view = null;
    this.role = null;
  }
  connect(auth) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(WSS);
      this.ws = ws;
      ws.on('message', (raw) => {
        const m = JSON.parse(String(raw));
        if (m.t === 'auth.ok') {
          this.token = m.token;
          this.view = m.view;
          resolve(m);
        } else if (m.t === 'auth.err') {
          reject(new Error(`auth.err ${m.code}`));
        } else if (m.t === 'state.sync') {
          this.view = m.view;
        } else if (m.t === 'error') {
          console.log(`  [${this.name}] ERROR ${m.code}: ${m.msg}`);
        } else if (m.t === 'private' && m.e.payload.e === 'roleDealt') {
          this.role = m.e.payload.role;
          console.log(`  [${this.name}] роль: ${this.role}`);
        }
      });
      ws.on('open', () => ws.send(JSON.stringify(auth)));
    });
  }
  send(m) {
    this.ws.send(JSON.stringify(m));
  }
}

const SETUP = {
  mode: 'host',
  slots: [
    { role: 'civilian', count: 1 },
    { role: 'don', count: 1 },
    { role: 'detective', count: 1 },
    { role: 'doctor', count: 1 },
  ],
  timings: { nightSec: 120, discussionSec: 120, voteSec: 120, hunterShotSec: 60, lastWordsSec: 30, dawnSec: 60 },
  options: {
    showRoleOnDeath: true,
    jesterEndsGame: false,
    nightMafiaChat: true,
    absentAutoKillAfterRounds: 0,
    allowBothMedics: false,
  },
};

const names = ['Аня', 'Борис', 'Вера', 'Глеб', 'Дима', 'Егор'];
const creator = new Bot('Аня');
await creator.connect({ t: 'room.create', name: 'Аня', setup: SETUP });
console.log('комната', creator.view.roomCode, 'игроков в списке:', creator.view.players.length);
const bots = [creator];
for (const name of names.slice(1)) {
  const b = new Bot(name);
  await b.connect({ t: 'room.join', code: creator.view.roomCode, name });
  bots.push(b);
}
const boris = bots[1];
creator.send({ t: 'host.assign', playerId: boris.token.playerId });
await sleep(500);
console.log('после host.assign: hostName =', creator.view.hostName, 'игроков:', creator.view.players.map((p) => `${p.name}:${p.seat}`).join(', '));
console.log('валидация:', JSON.stringify(creator.view.validation));
console.log('слоты:', JSON.stringify(creator.view.setup.slots));
boris.send({ t: 'game.start' });
await sleep(1500);
console.log('фаза создателя:', creator.view.phase?.id, 'kind:', creator.view.kind);
console.log('роли ботов:', bots.map((b) => `${b.name}=${b.role ?? '-'}`).join(', '));
bots.forEach((b) => b.ws.close());
process.exit(0);
