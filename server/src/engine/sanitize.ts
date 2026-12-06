import type {
  CheckResult,
  GameEvent,
  HostView,
  LobbyView,
  PlayerId,
  PlayerListItem,
  PlayerView,
  Prompt,
  RoleId,
  HostPlayerItem,
} from '@mafia/shared';
import { isMafiaTeam } from '@mafia/shared';
import { hasNightAction } from './night.js';
import type { Player, Room } from './state.js';
import { aliveSeated, seated } from './state.js';
import { canVote, votedList } from './vote.js';

// ============================================================
// Санитайзер: строит вьюху с нуля под конкретного наблюдателя.
// Никогда не «удаляет поля» из полного состояния — иначе одна
// ошибка stringify утечёт всем чужие роли.
// ============================================================

export function buildView(room: Room, observerId: PlayerId): LobbyView | PlayerView | HostView {
  const you = room.players.get(observerId);
  if (you === undefined) throw new Error('observer not in room: ' + observerId);
  // В лобби секретов нет: ведущий видит то же лобби, что и все.
  if (you.isHost && room.setup.mode === 'host' && room.phase.id !== 'lobby') {
    return buildHostView(room, you.id);
  }
  if (room.phase.id === 'lobby') return buildLobbyView(room, you.id);
  return buildPlayerView(room, you.id);
}

function buildLobbyView(room: Room, you: PlayerId): LobbyView {
  const youP = room.players.get(you)!;
  const host = room.hostId !== null ? room.players.get(room.hostId) : undefined;
  return {
    kind: 'lobby',
    roomCode: room.code,
    you,
    isCreator: room.creatorId === you,
    youIsHost: room.hostId === you,
    mode: room.setup.mode,
    hostName: host !== undefined && host.status !== 'left' ? host.name : null,
    hostId: room.hostId,
    players: [...room.players.values()]
      .filter((p) => p.status !== 'left')
      .sort((a, b) => a.seat - b.seat)
      .map(playerListItem(room, you)),
    setup: room.setup,
    validation: room.lobbyValidation ?? [],
  };
}

function buildPlayerView(room: Room, you: PlayerId): PlayerView {
  const youP = room.players.get(you)!;
  const gameEnded = room.phase.id === 'ended';
  const showRoleOnDeath = room.setup.options.showRoleOnDeath;

  const players = seated(room)
    .sort((a, b) => a.seat - b.seat)
    .map(playerListItem(room, you));

  const yourChecks: CheckResult[] = youP.role !== null ? youP.checkLog : [];
  const pendingAction = promptFor(room, youP);

  return {
    kind: 'game',
    roomCode: room.code,
    you,
    phase: room.phase,
    mode: room.setup.mode,
    yourRole: youP.role,
    yourLovers: youP.loverWith !== null ? [youP.loverWith] : [],
    yourChecks,
    blackmailedToday: youP.blackmailedUntilRound === room.phase.round,
    players,
    pendingAction,
    voteState: room.phase.id === 'vote' ? votedList(room) : null,
    events: room.events,
    mafiaChat: canSeeMafiaChat(room, youP) ? room.mafiaChat : [],
    voiceRoster: voiceRoster(room),
    winner: room.winner as PlayerView['winner'],
  };
}

function voiceRoster(room: Room): PlayerId[] {
  const ids = room.seats.slice();
  if (room.hostId !== null) ids.push(room.hostId);
  return ids;
}

function buildHostView(room: Room, you: PlayerId): HostView {
  const players: HostPlayerItem[] = [...room.players.values()]
    .sort((a, b) => a.seat - b.seat)
    .filter((p) => p.status !== 'left')
    .map((p) => ({
      ...playerListItem(room, you)(p),
      role: p.role,
      checkLog: p.checkLog,
      loverWith: p.loverWith,
      blackmailedUntilRound: p.blackmailedUntilRound,
      offlineRounds: p.offlineRounds,
      nightAction: room.nightActions.get(p.id) ?? null,
      voteTarget: room.votes.get(p.id) ?? null,
    }));
  return {
    kind: 'host',
    roomCode: room.code,
    you,
    hostId: room.hostId,
    phase: room.phase,
    mode: 'host',
    players,
    setup: room.setup,
    lastNight: room.lastNight,
    pendingNightActors: pendingActors(room),
    events: room.events,
    voiceRoster: voiceRoster(room),
    winner: room.winner as HostView['winner'],
  };
}

function playerListItem(room: Room, you: PlayerId) {
  return (p: { id: PlayerId; name: string; seat: number; status: string; alive: boolean; role: RoleId | null; mayorRevealed: boolean }): PlayerListItem => {
    const gameEnded = room.phase.id === 'ended';
    const showRole =
      p.id === you ||
      gameEnded ||
      room.publicRevealed.has(p.id) ||
      (!p.alive && room.setup.options.showRoleOnDeath);
    return {
      id: p.id,
      name: p.name,
      seat: p.seat,
      online: p.status === 'online',
      alive: p.alive,
      role: showRole ? p.role : null,
      mayorRevealed: p.mayorRevealed,
    };
  };
}

function promptFor(room: Room, you: Player): Prompt | null {
  if (you.isHost) return { k: 'wait' };
  if (room.phase.id === 'ended') return null;
  if (!you.alive) return { k: 'spectate' };
  switch (room.phase.id) {
    case 'night':
      return hasNightAction(room, you, room.phase.round)
        ? { k: 'nightAction', role: you.role!, deadline: room.phase.endsAt }
        : { k: 'sleep' };
    case 'vote':
      return canVote(room, you)
        ? { k: 'vote', deadline: room.phase.endsAt }
        : { k: 'wait' };
    case 'hunterShot':
      return room.pendingHunter === you.id
        ? { k: 'hunterShot', deadline: room.phase.endsAt }
        : { k: 'wait' };
    case 'lastWords':
      return room.lastWordsOf === you.id ? { k: 'lastWords', deadline: room.phase.endsAt } : { k: 'wait' };
    default:
      return null;
  }
}

function pendingActors(room: Room): PlayerId[] {
  if (room.phase.id !== 'night') return [];
  const submitted = new Set(room.nightActions.keys());
  return aliveSeated(room)
    .filter((p) => p.role !== null && hasNightAction(room, p, room.phase.round) && !submitted.has(p.id))
    .map((p) => p.id);
}

function canSeeMafiaChat(room: Room, you: Player): boolean {
  if (you.isHost) return true;
  if (!room.setup.options.nightMafiaChat) return false;
  return (
    you.role !== null &&
    isMafiaTeam(you.role) &&
    (you.alive || room.phase.id === 'ended')
  );
}
