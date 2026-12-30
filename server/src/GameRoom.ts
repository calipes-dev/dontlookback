import { Server } from 'socket.io';
import { GameEngine } from '../../shared/GameEngine.js';
import {
  captureWorldSnapshot,
  needsFullKeyframeFast,
  packCompactTickFast,
  WorldSnapshot,
} from '../../shared/netSync.js';
import { recordLeaderboardResults } from './db.js';

export class GameRoom extends GameEngine {
  private lastWorldSnap: WorldSnapshot | null = null;
  private tickSeq = 0;
  private ticksSinceKeyframe = 0;
  public lastActivityAt = Date.now();

  public touchActivity(): void {
    this.lastActivityAt = Date.now();
  }

  constructor(code: string, io: Server, isMatchmaking = false) {
    super(
      code,
      {
        onBroadcastState: (state) => {
          this.tickSeq++;
          // Reliable WebSockets never drop packets, so only send full 9KB keyframes on structural
          // changes (join/leave/role/phase/map) or every 300 ticks (~15s) to avoid 2s TCP bursts!
          const forceFull =
            needsFullKeyframeFast(this.lastWorldSnap, state) ||
            this.ticksSinceKeyframe >= 300;

          // Skip redundant 20Hz broadcasts during non-playing idle lobby/ended phases (frees Render 0.1 vCPU for instant ping echoes!)
          if (state.phase !== 'playing' && state.phase !== 'loading' && !forceFull) {
            return;
          }

          if (forceFull) {
            this.ticksSinceKeyframe = 0;
            this.lastWorldSnap = captureWorldSnapshot(state);
            io.to(code).emit('room_state', state);
            return;
          }

          this.ticksSinceKeyframe++;
          const { tick, worldChanged, nextSnap } = packCompactTickFast(
            state,
            this.tickSeq,
            this.lastWorldSnap
          );
          this.lastWorldSnap = nextSnap;

          // Reliable tiny delta if any door/pallet/chair/chest/trap changed
          if (worldChanged) {
            io.to(code).emit('world_delta', worldChanged);
          }
          // Volatile ultra-compact ~500B tick so TCP congestion never queues stale frames
          io.to(code).volatile.emit('room_tick', tick);
        },
        onEmitEvent: (evt) => {
          io.to(code).emit('game_event', evt);
        },
        onMatchFinished: (players, finishedSeconds) => {
          void recordLeaderboardResults(players, finishedSeconds);
        },
      },
      isMatchmaking
    );
  }
}
