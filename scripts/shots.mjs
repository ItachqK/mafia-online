// ============================================================
// Снимает скриншоты интерфейса: боты создают живые сцены по WS,
// headless-браузер заходит по токенам игроков и делает PNG.
// Запуск: node scripts/shots.mjs  (сервер на :3000)
// ============================================================
import WebSocket from 'ws';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.env.SHOTS_DIR ?? 'C:/Temp/opencode/shots';
const APP = process.env.APP_URL ?? 'http://localhost:3000';
const WSS = APP.replace(/^http/, 'ws') + '/ws';
const CDP_PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (msg) => {
  console.error(`✖ ${msg}`);
  process.exit(1);
};

mkdirSync(OUT, { recursive: true });

// ------------------------------------------------------------
// Боты
// ------------------------------------------------------------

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
          reject(new Error(`auth.err ${m.code}: ${m.msg ?? ''}`));
        } else if (m.t === 'state.sync') {
          this.view = m.view;
        } else if (m.t === 'private' && m.e.payload.e === 'roleDealt') {
          this.role = m.e.payload.role;
        }
      });
      ws.on('open', () => ws.send(JSON.stringify(auth)));
      ws.on('error', (e) => reject(e));
    });
  }

  send(m) {
    this.ws.send(JSON.stringify(m));
  }

  async waitFor(pred, ms = 15000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (pred(this.view)) return true;
      await sleep(120);
    }
    return false;
  }
}

const SETUP = {
  mode: 'host',
  slots: [
    { role: 'civilian', count: 2 },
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

async function makeScene() {
  const names = ['Аня', 'Борис', 'Вера', 'Глеб', 'Дима', 'Егор'];
  const creator = new Bot('Аня');
  await creator.connect({ t: 'room.create', name: 'Аня', setup: SETUP });
  const code = creator.view.roomCode;
  const bots = [creator];
  for (const name of names.slice(1)) {
    const b = new Bot(name);
    await b.connect({ t: 'room.join', code, name });
    bots.push(b);
  }
  // Аня назначает Бориса ведущим.
  const boris = bots[1];
  creator.send({ t: 'host.assign', playerId: boris.token.playerId });
  if (!(await boris.waitFor((v) => v.kind === 'lobby' && v.hostName === 'Борис'))) {
    fail('ведущий не назначился');
  }
  return { code, bots, creator, host: boris };
}

// ------------------------------------------------------------
// CDP
// ------------------------------------------------------------

const consoleErrors = [];

function findBrowser() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Yandex\\YandexBrowser\\Application\\browser.exe',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  fail('Не найден Chrome/Edge для скриншотов');
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.waiters = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.id !== undefined && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message));
        else resolve(m.result);
      } else if (m.method !== undefined) {
        this.waiters = this.waiters.filter((w) => !w(m));
        if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
          consoleErrors.push(`${m.params.entry.source}: ${m.params.entry.text}`);
        }
        if (m.method === 'Runtime.exceptionThrown') {
          consoleErrors.push(`exception: ${JSON.stringify(m.params.exceptionDetails).slice(0, 200)}`);
        }
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  waitEvent(method, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`таймаут события ${method}`)), timeoutMs);
      this.waiters.push((m) => {
        if (m.method === method) {
          clearTimeout(timer);
          resolve(m.params);
          return true;
        }
        return false;
      });
    });
  }
}

async function newTab(url) {
  const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
  return res.json();
}

async function shot(name, token, w, h, mobile) {
  // Вкладка с about:blank: полную навигацию делает CDP, и событие
  // загрузки гарантированно ловится (хешевые переходы его не дают).
  const tab = await newTab('about:blank');
  const cdp = new Cdp(new WebSocket(tab.webSocketDebuggerUrl));
  await new Promise((res, rej) => {
    cdp.ws.on('open', res);
    cdp.ws.on('error', rej);
  });
  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: w,
      height: h,
      deviceScaleFactor: mobile ? 2 : 1,
      mobile,
    });
    // Навигируем после подписки: событие загрузки гарантированно поймается.
    await cdp.send('Page.navigate', { url: `${APP}/#shot-${name}` });
    await cdp.waitEvent('Page.loadEventFired');
    await sleep(600);
    // Токен подкладываем до перезагрузки: после reload приложение
    // само возвращается в партию (авто-реконнект).
    if (token !== null) {
      await cdp.send('Runtime.evaluate', {
        expression: `localStorage.setItem('mafia-online:token', ${JSON.stringify(JSON.stringify(token))})`,
      });
      await cdp.send('Page.reload');
      await cdp.waitEvent('Page.loadEventFired');
      await sleep(2800);
    } else {
      await cdp.send('Runtime.evaluate', { expression: `localStorage.clear()` });
      await cdp.send('Page.reload');
      await cdp.waitEvent('Page.loadEventFired');
      await sleep(800);
    }
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const file = join(OUT, `${name}.png`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    console.log(`✓ ${name} (${w}x${h})`);
    return file;
  } finally {
    cdp.ws.close();
    await fetch(`http://127.0.0.1:${CDP_PORT}/json/close/${tab.id}`).catch(() => undefined);
  }
}

// ------------------------------------------------------------
// Основной сценарий
// ------------------------------------------------------------

async function main() {
  // Сервер жив?
  try {
    await fetch(APP + '/healthz');
  } catch {
    fail('Сервер не отвечает на :3000 — сначала npm run start');
  }

  const scene = await makeScene();
  const { bots, creator, host } = scene;
  console.log(`✓ сцена: комната ${scene.code}, ведущий Борис, 6 игроков`);

  // Запускаем браузер.
  const browserBin = findBrowser();
  const chrome = spawn(
    browserBin,
    [
      '--headless=new',
      `--remote-debugging-port=${CDP_PORT}`,
      '--user-data-dir=C:/Temp/opencode/chrome-shots-profile',
      '--no-first-run',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  // Живой CDP-порт.
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      ready = true;
      break;
    } catch {
      await sleep(400);
    }
  }
  if (!ready) fail('Браузер не поднял CDP-порт');

  // Главная, чистый профиль.
  await shot('01-home-mobile', null, 390, 844, true);
  await shot('02-home-desktop', null, 1440, 900, false);

  // Лобби: взгляд создателя (кнопки «★ ведущий») и обычного игрока.
  await shot('03-lobby-creator-mobile', creator.token, 390, 1600, true);
  await shot('04-lobby-player-desktop', bots[4].token, 1440, 900, false);

  // Начинаем партию: ночь, дон и комиссар сходили, доктор — нет.
  host.send({ t: 'game.start' });
  if (!(await creator.waitFor((v) => v.kind === 'game' && v.phase.id === 'night'))) fail('игра не началась');
  const byRole = (r) => bots.find((b) => b.role === r);
  const don = byRole('don');
  const det = byRole('detective');
  const doc = byRole('doctor');
  if (don === undefined || det === undefined || doc === undefined) fail('роли не пришли ботам');

  const target = bots[5].token.playerId; // Егор — жертва дона
  don.send({ t: 'night.action', action: { kind: 'kill', target } });
  det.send({ t: 'night.action', action: { kind: 'check', target: bots[2].token.playerId } });

  // Ночной ход доктора: панель выбора цели.
  await shot('05-night-doctor-mobile', doc.token, 390, 1600, true);
  // Консоль ведущего: роли, кто не сходил, рычаги.
  await shot('06-host-console-desktop', host.token, 1440, 900, false);

  // Доктор лечится, ведущий доводит до голосования.
  doc.send({ t: 'night.action', action: { kind: 'heal', target: doc.token.playerId } });
  await host.waitFor((v) => v.kind === 'host' && v.phase.id === 'dawn');
  host.send({ t: 'host.advance' });
  await host.waitFor((v) => v.kind === 'host' && v.phase.id === 'day');
  host.send({ t: 'host.advance' });
  await host.waitFor((v) => v.kind === 'host' && v.phase.id === 'vote');

  // Голосование глазами живого мирного (Глеб).
  const gleb = bots.find((b) => b.name === 'Глеб');
  await shot('07-vote-mobile', gleb.token, 390, 1600, true);
  // Утро глазами всех: лог с гибелью Егора.
  await shot('08-day-desktop', bots[2].token, 1440, 900, false);

  chrome.kill();
  bots.forEach((b) => b.ws.close());

  console.log('');
  if (consoleErrors.length === 0) {
    console.log('✔ Ошибок в консоли браузера нет. Скриншоты в ' + OUT);
  } else {
    console.log(`⚠ Ошибок в консоли: ${consoleErrors.length}`);
    consoleErrors.slice(0, 10).forEach((e) => console.log('  — ' + e));
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
