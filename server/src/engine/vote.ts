import type { Player, PlayerId, Room } from './state.js';
import { aliveSeated, seated } from './state.js';

// ============================================================
// Подсчёт дневного суда.
// ============================================================

export function eligibleVoters(room: Room): Player[] {
  return aliveSeated(room).filter((p) => p.blackmailedUntilRound !== room.phase.round);
}

export interface VoteTally {
  /** target → взвешенные голоса. */
  scores: Map<PlayerId, number>;
  abstain: number;
  totalWeight: number;
  eligible: number;
  /** Кто за кого — только для ведущего. */
  detail: { voter: PlayerId; target: PlayerId | 'abstain' }[];
  notVoted: PlayerId[];
}

export function tallyVotes(room: Room): VoteTally {
  const eligible = eligibleVoters(room);
  const scores = new Map<PlayerId, number>();
  let abstain = 0;
  let totalWeight = 0;
  const detail: { voter: PlayerId; target: PlayerId | 'abstain' }[] = [];
  const notVoted: PlayerId[] = [];

  for (const voter of eligible) {
    const cast = room.votes.get(voter.id);
    if (cast === undefined) {
      notVoted.push(voter.id);
      continue;
    }
    const weight = voter.role === 'mayor' && voter.mayorRevealed ? 2 : 1;
    totalWeight += weight;
    if (cast === 'abstain') {
      abstain += weight;
      detail.push({ voter: voter.id, target: 'abstain' });
    } else {
      scores.set(cast, (scores.get(cast) ?? 0) + weight);
      detail.push({ voter: voter.id, target: cast });
    }
  }

  return { scores, abstain, totalWeight, eligible: eligible.length, detail, notVoted };
}

export type Execution =
  | { kind: 'execute'; playerId: PlayerId; votesFor: number; votesTotal: number }
  | { kind: 'none'; reason: 'tie' | 'supermajorityFailed' | 'noVotes' };

/**
 * Кого казнят. Правила:
 *  - кандидат должен набрать строго больше половины голосующих (по весу);
 *  - ничья в топе — никого;
 *  - цель адвоката казнится только при ≥ 2/3 голосующих;
 *  - воздержание — не «за», но входит в знаменатель.
 */
export function decideExecution(room: Room, tally: VoteTally): Execution {
  const eligible = tally.eligible;
  if (tally.scores.size === 0 && tally.abstain === 0 && tally.notVoted.length === eligible) {
    return { kind: 'none', reason: 'noVotes' };
  }

  const sorted = [...tally.scores.entries()].sort((a, b) => b[1] - a[1]);
  const top = sorted[0];
  if (top === undefined) return { kind: 'none', reason: 'noVotes' };

  // Ничья в топ-2.
  if (sorted.length > 1 && sorted[1][1] === top[1]) {
    return { kind: 'none', reason: 'tie' };
  }

  const votesFor = top[1];
  const needMajority = Math.floor(eligible / 2); // строго > половины голов
  if (votesFor <= needMajority) {
    return { kind: 'none', reason: 'tie' };
  }

  // Защита адвоката: нужно ≥ 2/3 голосующих.
  if (room.lawyerDefence !== null && room.lawyerDefence.target === top[0]) {
    const need = Math.ceil((2 * eligible) / 3);
    if (votesFor < need) {
      return { kind: 'none', reason: 'supermajorityFailed' };
    }
  }

  return { kind: 'execute', playerId: top[0], votesFor, votesTotal: tally.totalWeight + tally.notVoted.length };
}

/** Голосующий жив и имеет право голоса сегодня? */
export function canVote(room: Room, voter: Player): boolean {
  return (
    voter.alive &&
    !voter.isHost &&
    voter.blackmailedUntilRound !== room.phase.round
  );
}

export function votedList(room: Room): { voted: PlayerId[]; notVoted: PlayerId[] } {
  const voted: PlayerId[] = [];
  const notVoted: PlayerId[] = [];
  for (const p of eligibleVoters(room)) {
    (room.votes.has(p.id) ? voted : notVoted).push(p.id);
  }
  return { voted, notVoted };
}

export function seatedById(room: Room, id: PlayerId): Player | undefined {
  const p = room.players.get(id);
  return p !== undefined && seated(room).includes(p) ? p : undefined;
}
