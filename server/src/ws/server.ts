import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { LIMITS } from '@mafia/shared';
import type { C2S, GameSetup } from '@mafia/shared';
import type { Command } from '../engine/commands.js';
import { isPlayerCommand } from '../engine/commands.js';
import { buildView } from '../engine/sanitize.js';
import { RoomManager } from '../rooms/RoomManager.js';
import type { RoomRuntime } from '../rooms/RoomRuntime.js';
import { sendJson, type Session } from './json.js';
import { WebSocketServer, type WebSocket } from 'ws';

// ============================================================
// WS-сервер: auth по первому сообщению, потом только команды
// в очередь комнаты. Секреты — в сообщениях, не в URL.
// ============================================================

export function startServer(port: number): void {
  const manager = new RoomManager();
  manager.startSweeping();

  const webDist = process.env.WEB_DIST ?? join(process.cwd(), 'web', 'dist');
  const mime: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
  };

  const http = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, rooms: manager.count() }));
      return;
    }
    // Статика собранного клиента: один процесс — весь проект.
    if (existsSync(webDist)) {
      const rel = req.url === '/' || req.url === undefined ? 'index.html' : req.url.split('?')[0];
      const file = normalize(join(webDist, rel));
      if (file.startsWith(normalize(webDist)) && existsSync(file)) {
        res.writeHead(200, { 'content-type': mime[extname(file)] ?? 'application/octet-stream' });
        res.end(readFileSync(file));
        return;
      }
    }
    res.writeHead(404);
    res.end('mafia-online server');
  });

  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: LIMITS.maxFrameBytes });

  const closeRoom = (runtime: RoomRuntime, reason: string) => {
    runtime.close(reason);
    manager.delete(runtime);
  };

  wss.on('connection', (ws: WebSocket) => {
    const session: Session = { ws, connId: randomUUID(), roomId: null, playerId: null, msgTimes: [], rtcTimes: [], authed: false };
    const authDeadline = setTimeout(() => {
      if (!session.authed) {
        sendJson(ws, { t: 'auth.err', code: 'authTimeout', msg: 'Не дождавшись авторизации.' });
        ws.close();
      }
    }, LIMITS.authTimeoutMs);

    ws.on('message', (raw: unknown) => {
      void handleFrame(ws, session, raw, { manager, closeRoom });
    });

    ws.on('close', () => {
      clearTimeout(authDeadline);
      void onDisconnect(session, manager);
    });

    // Ping-обмен: мёртвые сокеты должны отваливаться.
    ws.on('pong', () => {
      void 0;
    });
  });

  const pinger = setInterval(() => {
    for (const client of wss.clients) {
      if (client.readyState === 1) client.ping();
    }
  }, 30_000);

  http.listen(port);
  console.log(`[mafia-online] ws-сервер слушает :${port} (path /ws)`);
  void pinger;
}

// ------------------------------------------------------------
// Обработка кадров
// ------------------------------------------------------------

interface Deps {
  manager: RoomManager;
  closeRoom: (runtime: RoomRuntime, reason: string) => void;
}

async function handleFrame(ws: WebSocket, session: Session, raw: unknown, deps: Deps): Promise<void> {
  let msg: C2S;
  try {
    msg = JSON.parse(String(raw)) as C2S;
  } catch {
    sendJson(ws, { t: 'auth.err', code: 'badMessage', msg: 'Кривой JSON.' });
    return;
  }

  if (!session.authed) {
    await handleAuth(ws, session, msg, deps);
    return;
  }

  // Rate limit: 5 сообщений в секунду.
  const now = Date.now();
  session.msgTimes = session.msgTimes.filter((t) => now - t < 1000);
  if (session.msgTimes.length >= LIMITS.maxMsgPerSec) {
    sendJson(ws, { t: 'error', code: 'notAllowed', msg: 'Слишком много сообщений.' });
    return;
  }
  session.msgTimes.push(now);

  const runtime = session.roomId !== null ? deps.manager.get(session.roomId) : undefined;
  if (runtime === undefined) {
    sendJson(ws, { t: 'room.closed', reason: 'Комната не найдена.' });
    return;
  }

  switch (msg.t) {
    case 'sync.request': {
      if (session.playerId !== null) {
        sendJson(ws, { t: 'state.sync', view: buildView(runtime.room, session.playerId) });
      }
      return;
    }
    case 'rtc.signal': {
      // Голос: сигналы WebRTC просто перебрасываются адресату.
      // Свой бюджет rate-limit: mesh из 15 игроков даёт всплеск обменов.
      const now2 = Date.now();
      session.rtcTimes = session.rtcTimes.filter((t) => now2 - t < 1000);
      if (session.rtcTimes.length >= 25) return;
      session.rtcTimes.push(now2);
      if (session.playerId !== null) {
        runtime.sendToPlayer(msg.to, { t: 'rtc.signal', from: session.playerId, data: msg.data });
      }
      return;
    }
    case 'host.actFor': {
      const inner = msg.c2s as C2S;
      const cmd = c2sToCommand(inner, session.playerId!);
      if (cmd === null || !isPlayerCommand(cmd)) {
        sendJson(ws, { t: 'error', code: 'notAllowed', msg: 'За игрока — только его ходы.' });
        return;
      }
      const result = await runtime.enqueue({
        c: 'HOST_ACT_FOR',
        actor: session.playerId!,
        playerId: msg.playerId,
        inner: cmd,
      });
      sendErrIf(ws, result);
      return;
    }
    default: {
      const cmd = c2sToCommand(msg, session.playerId!);
      if (cmd === null) {
        sendJson(ws, { t: 'error', code: 'unknown', msg: 'Неизвестное сообщение.' });
        return;
      }
      const result = await runtime.enqueue(cmd);
      sendErrIf(ws, result);
      return;
    }
  }
}

function sendErrIf(ws: WebSocket, result: { ok: boolean; error?: string; msg?: string }): void {
  if (!result.ok) {
    sendJson(ws, { t: 'error', code: result.error ?? 'unknown', msg: result.msg });
  }
}

// ------------------------------------------------------------
// Авторизация
// ------------------------------------------------------------

async function handleAuth(ws: WebSocket, session: Session, msg: C2S, deps: Deps): Promise<void> {
  const { manager } = deps;

  if (msg.t === 'room.create') {
    const name = msg.name.trim().slice(0, LIMITS.maxNameLen);
    if (name.length === 0) {
      sendJson(ws, { t: 'auth.err', code: 'badMessage', msg: 'Имя не может быть пустым.' });
      return;
    }
    const setup = normalizeSetup(msg.setup);
    const runtime = manager.create(name, setup, {
      onClosed: (room) => {
        const rt = manager.get(room.code);
        if (rt !== undefined) deps.closeRoom(rt, 'Ведущий пропал и не вернулся.');
      },
      onHostLost: () => void 0,
    });
    const creatorId = runtime.room.creatorId;
    const token = manager.tokenFor(runtime.room, creatorId);
    bindSession(session, runtime, creatorId);
    session.authed = true;
    // Создатель уже сидит в комнате (JOIN не нужен).
    sendJson(ws, { t: 'auth.ok', token, view: buildView(runtime.room, creatorId) });
    runtime.broadcastViews();
    return;
  }

  if (msg.t === 'room.join') {
    const runtime = manager.get(msg.code);
    if (runtime === undefined) {
      sendJson(ws, { t: 'auth.err', code: 'badCode', msg: 'Комната не найдена.' });
      return;
    }
    const name = msg.name.trim().slice(0, LIMITS.maxNameLen);
    const joined = await manager.join(runtime, name);
    if (!joined.ok) {
      sendJson(ws, { t: 'auth.err', code: joined.code, msg: joined.msg });
      return;
    }
    bindSession(session, runtime, joined.playerId);
    session.authed = true;
    sendJson(ws, { t: 'auth.ok', token: joined.token, view: buildView(runtime.room, joined.playerId) });
    runtime.broadcastViews();
    return;
  }

  if (msg.t === 'auth.reconnect') {
    const found = manager.reconnect(msg.code, msg.secret);
    if (found === null) {
      sendJson(ws, { t: 'auth.err', code: 'badToken', msg: 'Партия не найдена или код возврата неверен.' });
      return;
    }
    const runtime = manager.get(msg.code)!;
    bindSession(session, runtime, found.playerId);
    session.authed = true;
    // Реконнект: одно место — один сокет, старый отвалится сам.
    await runtime.enqueue({ c: 'SET_CONN', playerId: found.playerId, status: 'online' });
    sendJson(ws, { t: 'auth.ok', token: { roomCode: found.room.code, playerId: found.playerId, secret: msg.secret }, view: buildView(found.room, found.playerId) });
    runtime.broadcastViews();
    return;
  }

  sendJson(ws, { t: 'auth.err', code: 'badMessage', msg: 'Сначала войдите в комнату.' });
}

function bindSession(session: Session, runtime: RoomRuntime, playerId: string): void {
  session.roomId = runtime.room.code;
  session.playerId = playerId;
  runtime.sessions.set(session.connId, session);
}

async function onDisconnect(session: Session, manager: RoomManager): Promise<void> {
  if (session.roomId === null || session.playerId === null) return;
  const runtime = manager.get(session.roomId);
  if (runtime === undefined) return;
  runtime.sessions.delete(session.connId);
  // SET_CONN идёт через очередь; применившись, он же запускает
  // grace-таймер на пропавшего ведущего (см. RoomRuntime).
  await runtime.enqueue({ c: 'SET_CONN', playerId: session.playerId, status: 'offline' });
}

// ------------------------------------------------------------
// C2S → Command
// ------------------------------------------------------------

function c2sToCommand(msg: C2S, actor: string): Command | null {
  switch (msg.t) {
    case 'setup.update':
      return { c: 'SETUP_UPDATE', actor, setup: msg.setup };
    case 'host.assign':
      return { c: 'ASSIGN_HOST', actor, playerId: msg.playerId };
    case 'game.start':
      return { c: 'START', actor };
    case 'night.action':
      return { c: 'NIGHT_ACTION', actor, action: msg.action };
    case 'hunter.shoot':
      return { c: 'HUNTER_SHOOT', actor, target: msg.target };
    case 'vote.cast':
      return { c: 'VOTE', actor, target: msg.target };
    case 'chat.send':
      return { c: 'CHAT', actor, channel: msg.channel, text: msg.text };
    case 'lastWords':
      return { c: 'LAST_WORDS', actor, text: msg.text };
    case 'lawyer.defend':
      return { c: 'LAWYER_DEFEND', actor, target: msg.target };
    case 'mayor.reveal':
      return { c: 'MAYOR_REVEAL', actor };
    case 'host.advance':
      return { c: 'HOST_ADVANCE', actor };
    case 'host.pause':
      return { c: 'HOST_PAUSE', actor };
    case 'host.resume':
      return { c: 'HOST_RESUME', actor };
    case 'host.setTimer':
      return { c: 'HOST_SET_TIMER', actor, sec: msg.sec };
    case 'host.reveal':
      return { c: 'HOST_REVEAL', actor, playerId: msg.playerId };
    case 'host.endGame':
      return { c: 'HOST_END_GAME', actor, reason: msg.reason };
    default:
      return null;
  }
}

function normalizeSetup(setup: GameSetup): GameSetup {
  return {
    mode: setup.mode === 'host' ? 'host' : 'auto',
    slots: (setup.slots ?? []).filter((s) => s.count > 0),
    timings: setup.timings ?? {
      nightSec: 60,
      discussionSec: 120,
      voteSec: 45,
      hunterShotSec: 30,
      lastWordsSec: 20,
      dawnSec: 7,
    },
    options: setup.options ?? {
      showRoleOnDeath: true,
      jesterEndsGame: false,
      nightMafiaChat: true,
      absentAutoKillAfterRounds: 0,
      allowBothMedics: false,
    },
  };
}
