import type { C2S, GameEvent, View } from '@mafia/shared';
import { ROLE_CATALOG } from '@mafia/shared';
import { create } from 'zustand';
import { GameSocket, type SocketStatus } from '../ws/client.js';

// ============================================================
// Состояние клиента: одна вьюха, событийный лог и сокет.
// ============================================================

interface GameState {
  status: SocketStatus;
  view: View | null;
  log: GameEvent[];
  notice: string | null;
  roomClosed: string | null;
  socket: GameSocket | null;
  setStatus: (s: SocketStatus) => void;
  setSocket: (s: GameSocket) => void;
  pushState: (v: View) => void;
  pushEvent: (e: GameEvent) => void;
  pushPrivate: (e: GameEvent) => void;
  setNotice: (n: string | null) => void;
  setRoomClosed: (r: string | null) => void;
  reset: () => void;
}

export const useGame = create<GameState>((set, get) => ({
  status: 'idle',
  view: null,
  log: [],
  notice: null,
  roomClosed: null,
  socket: null,

  setStatus: (status) => set({ status }),
  setSocket: (socket) => set({ socket }),
  pushState: (view) => {
    // События, которых ещё нет в логе, добираем из полной вьюхи.
    const known = get().log.length;
    const events = view.kind === 'game' ? view.events : view.kind === 'host' ? view.events : [];
    const merged = known === 0 ? [...events] : [...get().log];
    for (const ev of events) {
      if (!merged.some((x) => x.seq === ev.seq)) merged.push(ev);
    }
    merged.sort((a, b) => a.seq - b.seq);
    set({ view, log: merged.slice(-200) });
  },
  pushEvent: (e) => set({ log: [...get().log, e].slice(-200) }),
  pushPrivate: (e) => set({ log: [...get().log, e].slice(-200) }),
  setNotice: (notice) => set({ notice }),
  setRoomClosed: (roomClosed) => set({ roomClosed }),
  reset: () => set({ view: null, log: [], notice: null, roomClosed: null, status: 'idle' }),
}));

export function send(msg: C2S): void {
  useGame.getState().socket?.send(msg);
}

export function roleName(id: string): string {
  return ROLE_CATALOG[id as keyof typeof ROLE_CATALOG]?.name ?? id;
}

export function roleDescription(id: string): string {
  return ROLE_CATALOG[id as keyof typeof ROLE_CATALOG]?.description ?? '';
}

const MAFIAISH = new Set(['mafia', 'don', 'consigliere', 'blackmailer']);

/** Короткая метка команды на карте: мафия/город/маньяк/шут. */
export function roleTeamShort(id: string): string {
  if (MAFIAISH.has(id)) return 'мафия';
  if (id === 'maniac') return 'маньяк';
  if (id === 'jester') return 'шут';
  return 'город';
}
