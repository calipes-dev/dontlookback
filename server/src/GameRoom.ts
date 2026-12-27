import { Server } from 'socket.io';
import { GameEngine } from '../../shared/GameEngine.js';
import { recordLeaderboardResults } from './db.js';

export class GameRoom extends GameEngine {
  constructor(code: string, io: Server, isMatchmaking = false) {
    super(
      code,
      {
        onBroadcastState: (state) => {
          io.to(code).emit('room_state', state);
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
