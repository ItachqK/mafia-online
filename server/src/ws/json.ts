import type { WebSocket } from 'ws';

export interface Session {
  ws: WebSocket;
  connId: string;
  roomId: string | null;
  playerId: string | null;
  /** Окно rate-limit: метки времени сообщений. */
  msgTimes: number[];
  authed: boolean;
}

export function sendJson(ws: WebSocket, data: unknown): void {
  if (ws.readyState !== ws.OPEN) return;
  try {
    ws.send(JSON.stringify(data));
  } catch {
    // Сокет умер — почистит(close)-обработчик.
  }
}
