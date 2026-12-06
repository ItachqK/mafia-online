// ============================================================
// Голос за столом: WebRTC-сетки браузер-браузер, сигналы летят
// через наш WS-сервер (relay). Push-кнопка включает микрофон,
// собеседники слышат напрямую, сервер трафик не касается.
// ============================================================
import { create } from 'zustand';
import type { PlayerId } from '@mafia/shared';

interface VoiceState {
  /** Я говорю сейчас. */
  myTalking: boolean;
  /** Кто говорит сейчас (id → момент). */
  talking: Record<PlayerId, number>;
  micError: string | null;
  setMyTalking: (v: boolean) => void;
  setTalking: (id: PlayerId, on: boolean) => void;
  setMicError: (e: string | null) => void;
}

export const useVoice = create<VoiceState>((set) => ({
  myTalking: false,
  talking: {},
  micError: null,
  setMyTalking: (myTalking) => set({ myTalking }),
  setTalking: (id, on) =>
    set((s) => {
      const talking = { ...s.talking };
      if (on) talking[id] = Date.now();
      else delete talking[id];
      return { talking };
    }),
  setMicError: (micError) => set({ micError }),
}));

const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

class VoiceMesh {
  private peers = new Map<PlayerId, RTCPeerConnection>();
  private audios = new Map<PlayerId, HTMLAudioElement>();
  private local: MediaStream | null = null;
  private me: PlayerId | null = null;
  private roster: PlayerId[] = [];
  private send: ((to: PlayerId, data: unknown) => void) | null = null;
  private starting = false;

  /** Первый раз включаем микрофон — по клику, иначе браузер не даст. */
  async ensureMic(): Promise<boolean> {
    if (this.local !== null) return true;
    try {
      this.local = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Микрофон молчит, пока не нажата кнопка.
      for (const t of this.local.getAudioTracks()) t.enabled = false;
      // В уже открытые пиры добавляем дорожку.
      for (const [id, pc] of this.peers) {
        for (const t of this.local.getAudioTracks()) pc.addTrack(t, this.local!);
      }
      return true;
    } catch {
      useVoice.getState().setMicError('Браузер не дал доступ к микрофону.');
      return false;
    }
  }

  hasMic(): boolean {
    return this.local !== null;
  }

  /** Меняет состав участников: докидывает новых, закрывает ушедших. */
  syncRoster(roster: PlayerId[], me: PlayerId, send: (to: PlayerId, data: unknown) => void): void {
    this.me = me;
    this.send = send;
    this.roster = roster;
    for (const id of roster) {
      if (id === me || this.peers.has(id)) continue;
      this.connectPeer(id, me < id);
    }
    for (const id of [...this.peers.keys()]) {
      if (!roster.includes(id)) this.closePeer(id);
    }
  }

  private connectPeer(id: PlayerId, initiator: boolean): void {
    const pc = new RTCPeerConnection(ICE);
    this.peers.set(id, pc);
    pc.onicecandidate = (e) => {
      if (e.candidate !== null) this.send?.(id, { kind: 'ice', candidate: e.candidate });
    };
    pc.ontrack = (e) => {
      let audio = this.audios.get(id);
      if (audio === undefined) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        this.audios.set(id, audio);
      }
      audio.srcObject = e.streams[0];
      void audio.play().catch(() => undefined);
    };
    if (initiator && this.local !== null) {
      for (const t of this.local.getAudioTracks()) pc.addTrack(t, this.local);
      void this.makeOffer(id, pc);
    }
  }

  private async makeOffer(id: PlayerId, pc: RTCPeerConnection): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.send?.(id, { kind: 'offer', sdp: pc.localDescription });
    } catch {
      // Сетку поднимет вторая сторона или следующий syncRoster.
    } finally {
      this.starting = false;
    }
  }

  handleSignal(from: PlayerId, data: { kind: string; sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit; talking?: boolean }): void {
    if (data.kind === 'talking') {
      useVoice.getState().setTalking(from, data.talking === true);
      if (data.talking !== true) return;
    }
    const pc = this.peers.get(from);
    if (pc === undefined) return;
    switch (data.kind) {
      case 'offer':
        if (data.sdp !== undefined) {
          void pc.setRemoteDescription(data.sdp).then(async () => {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            this.send?.(from, { kind: 'answer', sdp: pc.localDescription });
          });
        }
        return;
      case 'answer':
        if (data.sdp !== undefined) void pc.setRemoteDescription(data.sdp);
        return;
      case 'ice':
        if (data.candidate !== undefined) void pc.addIceCandidate(data.candidate);
        return;
      default:
        return;
    }
  }

  /** Кнопка микрофона: вкл/выкл своей дорожки. */
  async setTalking(on: boolean): Promise<void> {
    if (on) {
      const ok = await this.ensureMic();
      if (!ok) return;
    }
    if (this.local !== null) {
      for (const t of this.local.getAudioTracks()) t.enabled = on;
    }
    for (const id of this.roster) {
      if (id !== this.me) this.send?.(id, { kind: 'talking', talking: on });
    }
    useVoice.getState().setMyTalking(on);
  }

  private closePeer(id: PlayerId): void {
    this.peers.get(id)?.close();
    this.peers.delete(id);
    const audio = this.audios.get(id);
    if (audio !== undefined) {
      audio.srcObject = null;
      this.audios.delete(id);
    }
  }

  stopAll(): void {
    for (const id of [...this.peers.keys()]) this.closePeer(id);
    for (const t of this.local?.getAudioTracks() ?? []) t.stop();
    this.local = null;
    useVoice.getState().setMyTalking(false);
    useVoice.setState({ talking: {} });
  }
}

export const voice = new VoiceMesh();
