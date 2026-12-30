import { Server } from 'socket.io';
import { GameEngine } from '../../shared/GameEngine.js';
import {
  needsFullKeyframe,
  packCompactTick,
} from '../../shared/netSync.js';
import { RoomStatePayload } from '../../shared/types.js';
import { recordLeaderboardResults } from './db.js';

export class GameRoom extends GameEngine {
  private lastBroadcastState: RoomStatePayload | null = null;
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
          const forceFull =
            needsFullKeyframe(this.lastBroadcastState, state) ||
            this.ticksSinceKeyframe >= 40;

          if (forceFull) {
            this.ticksSinceKeyframe = 0;
            this.lastBroadcastState = structuredClone(state);
            io.to(code).emit('room_state', state);
            return;
          }

          this.ticksSinceKeyframe++;
          const { tick, worldChanged } = packCompactTick(
            state,
            this.tickSeq,
            this.lastBroadcastState
          );
          this.lastBroadcastState = structuredClone(state);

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
