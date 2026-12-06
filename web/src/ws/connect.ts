import type { C2S, View } from '@mafia/shared';
import { GameSocket } from './client.js';
import { useGame } from '../store/gameStore.js';
import { voice } from './voice.js';

// ============================================================
// Общая фабрика сокета: Home создаёт комнаты, App автоматически
// возвращается в партию по сохранённому токену.
// ============================================================

export function connectSocket(): GameSocket {
  return new GameSocket({
    onState: (v: View) => useGame.getState().pushState(v),
    onEvent: (e) => useGame.getState().pushEvent(e),
    onPrivate: (e) => useGame.getState().pushPrivate(e),
    onRtc: (from, data) => voice.handleSignal(from, data as never),
    onStatus: (s) => {
      useGame.getState().setStatus(s);
      if (s === 'reconnecting') useGame.getState().setNotice('Связь потеряна, возвращаемся…');
    },
    onClosed: (reason) => useGame.getState().setRoomClosed(reason),
    onError: (code, msg) => {
      // Тихий отказ автоворзврата: комната умерла — просто остаёмся на главной.
      if (code === 'badToken' && useGame.getState().view === null) {
        GameSocket.forgetToken();
        useGame.getState().reset();
        return;
      }
      useGame.getState().setNotice(msg || 'Не получилось войти.');
      GameSocket.forgetToken();
      useGame.getState().reset();
    },
  });
}

export type { C2S };
