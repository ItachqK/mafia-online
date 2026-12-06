// ============================================================
// WS-клиент: auth, авто-реконнект с backoff, токен в localStorage.
// ============================================================
import type { C2S, GameEvent, PlayerId, View } from '@mafia/shared';
import type { ReconnectToken } from '@mafia/shared';

export type SocketStatus = 'idle' | 'connecting' | 'authed' | 'reconnecting' | 'dead';

const TOKEN_KEY = 'mafia-online:token';

export interface SocketHandlers {
  onState: (view: View) => void;
  onEvent: (e: GameEvent) => void;
  onPrivate: (e: GameEvent) => void;
  onRtc: (from: PlayerId, data: unknown) => void;
  onStatus: (s: SocketStatus, msg?: string) => void;
  onClosed: (reason: string) => void;
  onError: (code: string, msg?: string) => void;
}

export class GameSocket {
  private ws: WebSocket | null = null;
  private handlers: SocketHandlers;
  private backoff = 0;
  private stopped = false;

  constructor(handlers: SocketHandlers) {
    this.handlers = handlers;
  }

  private url(): string {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  connect(auth: C2S): void {
    this.stopped = false;
    this.handlers.onStatus('connecting');
    const ws = new WebSocket(this.url());
    this.ws = ws;
    ws.addEventListener('open', () => ws.send(JSON.stringify(auth)));
    ws.addEventListener('message', (ev) => this.onMessage(String(ev.data)));
    ws.addEventListener('close', () => this.onClose());
    ws.addEventListener('error', () => void 0);
  }

  create(name: string, setup: unknown): void {
    this.connect({ t: 'room.create', name, setup: setup as never });
  }

  join(code: string, name: string): void {
    this.connect({ t: 'room.join', code: code.toUpperCase(), name });
  }

  reconnectByToken(): boolean {
    const raw = localStorage.getItem(TOKEN_KEY);
    if (raw === null) return false;
    const token: ReconnectToken = JSON.parse(raw);
    this.connect({ t: 'auth.reconnect', code: token.roomCode, secret: token.secret });
    return true;
  }

  private onMessage(data: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    switch (msg.t) {
      case 'auth.ok': {
        const token = msg.token as ReconnectToken;
        localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
        this.backoff = 0;
        this.handlers.onStatus('authed');
        this.handlers.onState(msg.view as View);
        return;
      }
      case 'auth.err':
        localStorage.removeItem(TOKEN_KEY);
        this.handlers.onStatus('dead');
        this.handlers.onError(String(msg.code), String(msg.msg ?? ''));
        return;
      case 'state.sync':
        this.handlers.onState(msg.view as View);
        return;
      case 'event':
        this.handlers.onEvent(msg.e as GameEvent);
        return;
      case 'private':
        this.handlers.onPrivate(msg.e as GameEvent);
        return;
      case 'rtc.signal':
        this.handlers.onRtc(String(msg.from), msg.data);
        return;
      case 'error':
        this.handlers.onError(String(msg.code), String(msg.msg ?? ''));
        return;
      case 'room.closed':
        localStorage.removeItem(TOKEN_KEY);
        this.handlers.onClosed(String(msg.reason));
        this.handlers.onStatus('dead');
        return;
      default:
        return;
    }
  }

  private onClose(): void {
    this.ws = null;
    if (this.stopped) return;
    // Были авторизованы — пробуем вернуться по токену.
    const hasToken = localStorage.getItem(TOKEN_KEY) !== null;
    if (!hasToken) {
      this.handlers.onStatus('dead');
      return;
    }
    this.handlers.onStatus('reconnecting');
    const delay = Math.min(1000 * 2 ** this.backoff, 10_000);
    this.backoff = Math.min(this.backoff + 1, 4);
    setTimeout(() => {
      if (!this.stopped) this.reconnectByToken();
    }, delay);
  }

  send(msg: C2S): void {
    if (this.ws !== null && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  stop(): void {
    this.stopped = true;
    this.ws?.close();
    this.ws = null;
  }

  static forgetToken(): void {
    localStorage.removeItem(TOKEN_KEY);
  }

  static hasToken(): boolean {
    return localStorage.getItem(TOKEN_KEY) !== null;
  }
}
