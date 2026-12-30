import { RoomPhase } from '../../shared/types.js';
import { Env, jsonResponse } from './env.js';

interface DirectoryRoomEntry {
  code: string;
  isPublic: boolean;
  phase: RoomPhase;
  humanCount: number;
  updatedAt: number;
}

const ROOM_TTL_MS = 12 * 60 * 1000; // 12 min max stale entry TTL
const LOBBY_MATCHMAKING_TTL_MS = 5 * 60 * 1000; // 5 min for open matchmaking lobbies
const PRESENCE_TTL_MS = 55 * 1000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Singleton Durable Object tracking active room codes, open public matchmaking rooms,
 * and online player count. Uses SQLite-backed DO storage so it survives hibernation
 * at $0 idle cost on the Cloudflare Workers Free plan.
 */
export class LobbyDirectoryDO implements DurableObject {
  private loaded = false;
  private rooms = new Map<string, DirectoryRoomEntry>();
  private presence = new Map<string, number>();

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly _env: Env
  ) {}

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    const saved = await this.ctx.storage.get<Record<string, DirectoryRoomEntry>>('rooms');
    if (saved && typeof saved === 'object') {
      for (const [code, entry] of Object.entries(saved)) {
        if (entry && typeof entry.code === 'string') {
          this.rooms.set(code, entry);
        }
      }
    }
    this.loaded = true;
  }

  private async saveRooms(): Promise<void> {
    const obj: Record<string, DirectoryRoomEntry> = {};
    for (const [code, entry] of this.rooms.entries()) {
      obj[code] = entry;
    }
    await this.ctx.storage.put('rooms', obj);
  }

  private pruneStale(now: number): boolean {
    let changed = false;
    for (const [code, entry] of this.rooms.entries()) {
      const ttl = entry.isPublic && entry.phase === 'lobby' ? LOBBY_MATCHMAKING_TTL_MS : ROOM_TTL_MS;
      if (now - entry.updatedAt > ttl) {
        this.rooms.delete(code);
        changed = true;
      }
    }
    for (const [tok, seen] of this.presence.entries()) {
      if (now - seen > PRESENCE_TTL_MS) {
        this.presence.delete(tok);
      }
    }
    return changed;
  }

  private generateUniqueCode(): string {
    for (let attempt = 0; attempt < 24; attempt++) {
      let code = '';
      for (let i = 0; i < 5; i++) {
        code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `${Date.now().toString(36).slice(-5).toUpperCase()}`;
  }

  private computeOnlineCount(): number {
    let roomHumans = 0;
    for (const entry of this.rooms.values()) {
      roomHumans += Math.max(0, entry.humanCount);
    }
    return Math.max(1, this.presence.size, roomHumans);
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensureLoaded();
    const now = Date.now();
    const pruned = this.pruneStale(now);
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/stats') {
      if (pruned) await this.saveRooms();
      let publicOpen = 0;
      for (const entry of this.rooms.values()) {
        if (entry.isPublic && entry.phase === 'lobby' && entry.humanCount < 4) {
          publicOpen++;
        }
      }
      return jsonResponse({
        ok: true,
        rooms: this.rooms.size,
        publicOpen,
        online: this.computeOnlineCount(),
      });
    }

    if (request.method === 'POST' && url.pathname === '/heartbeat') {
      const body = (await request.json().catch(() => ({}))) as { playerToken?: string };
      if (body.playerToken) {
        this.presence.set(String(body.playerToken).slice(0, 64), now);
      }
      if (pruned) await this.saveRooms();
      return jsonResponse({
        ok: true,
        onlineCount: this.computeOnlineCount(),
        rooms: this.rooms.size,
      });
    }

    if (request.method === 'POST' && url.pathname === '/create_room') {
      const code = this.generateUniqueCode();
      this.rooms.set(code, {
        code,
        isPublic: false,
        phase: 'lobby',
        humanCount: 1,
        updatedAt: now,
      });
      await this.saveRooms();
      return jsonResponse({ ok: true, code });
    }

    if (request.method === 'POST' && url.pathname === '/find_match') {
      const body = (await request.json().catch(() => ({}))) as { excludeCode?: string };
      const excludeCode = body.excludeCode ? String(body.excludeCode).toUpperCase() : '';

      // Group real players into the most-populated open matchmaking lobby (< 4 players)
      let best: DirectoryRoomEntry | null = null;
      for (const entry of this.rooms.values()) {
        if (
          entry.isPublic &&
          entry.phase === 'lobby' &&
          entry.humanCount > 0 &&
          entry.humanCount < 4 &&
          entry.code !== excludeCode
        ) {
          if (!best || entry.humanCount > best.humanCount || (entry.humanCount === best.humanCount && entry.updatedAt > best.updatedAt)) {
            best = entry;
          }
        }
      }

      if (best) {
        best.updatedAt = now;
        await this.saveRooms();
        return jsonResponse({ ok: true, code: best.code, isNew: false });
      }

      const code = this.generateUniqueCode();
      this.rooms.set(code, {
        code,
        isPublic: true,
        phase: 'lobby',
        humanCount: 1,
        updatedAt: now,
      });
      await this.saveRooms();
      return jsonResponse({ ok: true, code, isNew: true });
    }

    if (request.method === 'POST' && url.pathname === '/report_room') {
      const body = (await request.json().catch(() => ({}))) as {
        code?: string;
        isPublic?: boolean;
        phase?: RoomPhase;
        humanCount?: number;
        remove?: boolean;
      };
      const code = String(body.code || '').trim().toUpperCase();
      if (!code) return jsonResponse({ ok: false }, 400);

      if (body.remove || (typeof body.humanCount === 'number' && body.humanCount <= 0)) {
        this.rooms.delete(code);
      } else {
        this.rooms.set(code, {
          code,
          isPublic: Boolean(body.isPublic),
          phase: body.phase ?? 'lobby',
          humanCount: Math.max(0, Math.min(4, Number(body.humanCount) || 0)),
          updatedAt: now,
        });
      }
      await this.saveRooms();
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ ok: false, error: 'Not found' }, 404);
  }
}
