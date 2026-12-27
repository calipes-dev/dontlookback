import { neon } from '@neondatabase/serverless';

let schemaReady = false;

async function ensureSchema(sql: ReturnType<typeof neon>) {
  if (schemaReady) return;
  await sql`
    CREATE TABLE IF NOT EXISTS online_presence (
      player_token VARCHAR(64) PRIMARY KEY,
      last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS game_rooms (
      code VARCHAR(8) PRIMARY KEY,
      host_token VARCHAR(64) NOT NULL,
      is_public BOOLEAN NOT NULL DEFAULT FALSE,
      phase VARCHAR(16) NOT NULL DEFAULT 'lobby',
      human_count INTEGER NOT NULL DEFAULT 1,
      state_json JSONB,
      events_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      event_seq INTEGER NOT NULL DEFAULT 0,
      guest_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  schemaReady = true;
}

function makeRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const dbUrl = process.env.DATABASE_URL?.trim();
  if (!dbUrl) {
    return res.status(200).json({
      ok: false,
      configured: false,
      onlineCount: 1,
      error: 'Connect DATABASE_URL (Neon PostgreSQL) in Vercel Environment Variables to enable online multiplayer rooms.',
    });
  }

  try {
    const sql = neon(dbUrl);
    await ensureSchema(sql);

    const body =
      req.method === 'POST'
        ? typeof req.body === 'string'
          ? JSON.parse(req.body || '{}')
          : req.body || {}
        : req.query || {};

    const action = String(body.action || '');
    const playerToken = String(body.playerToken || '').trim().slice(0, 64);

    // 1. Online Presence Heartbeat + Automatic Stale Pruning
    if (action === 'heartbeat') {
      if (playerToken) {
        await sql`
          INSERT INTO online_presence (player_token, last_seen)
          VALUES (${playerToken}, NOW())
          ON CONFLICT (player_token) DO UPDATE SET last_seen = NOW()
        `;
      }
      await sql`DELETE FROM online_presence WHERE last_seen < NOW() - INTERVAL '45 seconds'`;
      await sql`DELETE FROM game_rooms WHERE updated_at < NOW() - INTERVAL '3 minutes'`;
      const rows = (await sql`SELECT COUNT(*)::int AS cnt FROM online_presence`) as { cnt: number }[];
      return res.status(200).json({
        ok: true,
        configured: true,
        onlineCount: Math.max(1, rows[0]?.cnt ?? 1),
      });
    }

    // 2. Create Private or Public Co-op Room (Host runs authoritative GameEngine in browser!)
    if (action === 'create_room') {
      const isPublic = Boolean(body.isPublic);
      const initialState = body.state ? JSON.stringify(body.state) : null;
      let code = makeRoomCode();
      for (let attempt = 0; attempt < 5; attempt++) {
        const existing = (await sql`SELECT code FROM game_rooms WHERE code = ${code}`) as any[];
        if (existing.length === 0) break;
        code = makeRoomCode();
      }
      await sql`
        INSERT INTO game_rooms (code, host_token, is_public, phase, human_count, state_json, events_json, event_seq, guest_actions, updated_at)
        VALUES (${code}, ${playerToken}, ${isPublic}, 'lobby', 1, ${initialState}::jsonb, '[]'::jsonb, 0, '[]'::jsonb, NOW())
      `;
      return res.status(200).json({ ok: true, configured: true, code, isHost: true });
    }

    // 3. Find a Match (Join an open public lobby OR create one as Host)
    if (action === 'find_match') {
      const playerName = String(body.playerName || 'Survivor').trim().slice(0, 20) || 'Survivor';
      await sql`DELETE FROM game_rooms WHERE updated_at < NOW() - INTERVAL '3 minutes'`;
      const openRooms = (await sql`
        SELECT code, state_json, event_seq
        FROM game_rooms
        WHERE is_public = TRUE
          AND phase = 'lobby'
          AND human_count < 4
          AND host_token <> ${playerToken}
          AND updated_at > NOW() - INTERVAL '18 seconds'
        ORDER BY updated_at DESC
        LIMIT 1
      `) as any[];

      if (openRooms.length > 0) {
        const room = openRooms[0];
        const joinAction = JSON.stringify([
          { type: 'join', playerToken, playerName, ts: Date.now() },
        ]);
        await sql`
          UPDATE game_rooms
          SET guest_actions = guest_actions || ${joinAction}::jsonb
          WHERE code = ${room.code}
        `;
        return res.status(200).json({
          ok: true,
          configured: true,
          code: room.code,
          isHost: false,
          state: room.state_json,
          eventSeq: room.event_seq ?? 0,
        });
      }

      // No public room open -> become Host of a new public room!
      const code = makeRoomCode();
      await sql`
        INSERT INTO game_rooms (code, host_token, is_public, phase, human_count, state_json, events_json, event_seq, guest_actions, updated_at)
        VALUES (${code}, ${playerToken}, TRUE, 'lobby', 1, NULL, '[]'::jsonb, 0, '[]'::jsonb, NOW())
      `;
      return res.status(200).json({ ok: true, configured: true, code, isHost: true });
    }

    // 4. Join Room by 5-character Code
    if (action === 'join_room') {
      const code = String(body.code || '').trim().toUpperCase();
      const playerName = String(body.playerName || 'Survivor').trim().slice(0, 20) || 'Survivor';
      const rows = (await sql`
        SELECT code, host_token, phase, human_count, state_json, event_seq, updated_at
        FROM game_rooms
        WHERE code = ${code}
        LIMIT 1
      `) as any[];

      if (rows.length === 0) {
        return res.status(200).json({ ok: false, configured: true, error: 'Room not found.' });
      }
      const room = rows[0];
      if (room.human_count >= 4) {
        return res.status(200).json({
          ok: false,
          configured: true,
          error: 'Room is full (max 4 survivors).',
        });
      }

      const joinAction = JSON.stringify([
        { type: 'join', playerToken, playerName, ts: Date.now() },
      ]);
      await sql`
        UPDATE game_rooms
        SET guest_actions = guest_actions || ${joinAction}::jsonb
        WHERE code = ${code}
      `;
      return res.status(200).json({
        ok: true,
        configured: true,
        code,
        isHost: false,
        state: room.state_json,
        eventSeq: room.event_seq ?? 0,
      });
    }

    // 5. Host Sync: Write authoritative RoomState + new Events, and atomically pop queued Guest Actions!
    if (action === 'host_sync') {
      const code = String(body.code || '').trim().toUpperCase();
      const phase = String(body.phase || 'lobby').slice(0, 16);
      const humanCount = Math.max(1, Math.min(4, Number(body.humanCount) || 1));
      const stateJson = JSON.stringify(body.state ?? null);
      const newEvents = Array.isArray(body.events) ? body.events.slice(-24) : [];

      const existingRows = (await sql`
        SELECT events_json, event_seq
        FROM game_rooms
        WHERE code = ${code} AND host_token = ${playerToken}
        LIMIT 1
      `) as any[];

      if (existingRows.length === 0) {
        return res.status(200).json({ ok: false, configured: true, error: 'Room closed.' });
      }

      let curSeq = Number(existingRows[0].event_seq) || 0;
      const prevEvents = Array.isArray(existingRows[0].events_json)
        ? existingRows[0].events_json
        : [];
      const stamped = newEvents.map((e: any) => ({ seq: ++curSeq, event: e }));
      const mergedEvents = [...prevEvents, ...stamped].slice(-40);
      const eventsJson = JSON.stringify(mergedEvents);

      const popped = (await sql`
        WITH old AS (
          SELECT code, guest_actions
          FROM game_rooms
          WHERE code = ${code} AND host_token = ${playerToken}
          FOR UPDATE
        )
        UPDATE game_rooms r
        SET phase = ${phase},
            human_count = ${humanCount},
            state_json = ${stateJson}::jsonb,
            events_json = ${eventsJson}::jsonb,
            event_seq = ${curSeq},
            guest_actions = '[]'::jsonb,
            updated_at = NOW()
        FROM old
        WHERE r.code = old.code
        RETURNING old.guest_actions AS popped_actions
      `) as any[];

      return res.status(200).json({
        ok: true,
        configured: true,
        guestActions: Array.isArray(popped[0]?.popped_actions) ? popped[0].popped_actions : [],
        eventSeq: curSeq,
      });
    }

    // 6. Guest Sync: Push queued guest input/actions & read latest Host state + new events!
    if (action === 'guest_sync') {
      const code = String(body.code || '').trim().toUpperCase();
      const lastEventSeq = Number(body.lastEventSeq) || 0;
      const incoming = Array.isArray(body.actions) ? body.actions.slice(0, 12) : [];

      let rows: any[];
      if (incoming.length > 0) {
        const actionsJson = JSON.stringify(incoming);
        rows = (await sql`
          UPDATE game_rooms
          SET guest_actions = guest_actions || ${actionsJson}::jsonb
          WHERE code = ${code}
          RETURNING state_json, events_json, event_seq, updated_at
        `) as any[];
      } else {
        rows = (await sql`
          SELECT state_json, events_json, event_seq, updated_at
          FROM game_rooms
          WHERE code = ${code}
          LIMIT 1
        `) as any[];
      }

      if (rows.length === 0) {
        return res.status(200).json({ ok: false, configured: true, error: 'Room ended.' });
      }

      const row = rows[0];
      const allEvents = Array.isArray(row.events_json) ? row.events_json : [];
      const freshEvents = allEvents
        .filter((e: any) => (Number(e?.seq) || 0) > lastEventSeq)
        .map((e: any) => e.event);
      const updatedMs = new Date(row.updated_at).getTime();
      const hostAlive = Date.now() - updatedMs < 20000;

      return res.status(200).json({
        ok: true,
        configured: true,
        state: row.state_json,
        events: freshEvents,
        eventSeq: Number(row.event_seq) || lastEventSeq,
        hostAlive,
      });
    }

    // 7. Check Ongoing Session after Browser Refresh (Reconnect or Quit prompt!)
    if (action === 'check_session') {
      const code = String(body.code || '').trim().toUpperCase();
      const rows = (await sql`
        SELECT code, phase, state_json, updated_at
        FROM game_rooms
        WHERE code = ${code}
          AND phase IN ('playing', 'loading')
          AND updated_at > NOW() - INTERVAL '25 seconds'
        LIMIT 1
      `) as any[];

      if (rows.length === 0 || !rows[0].state_json) {
        return res.status(200).json({ active: false });
      }
      const state = rows[0].state_json;
      const me = Array.isArray(state.players)
        ? state.players.find((p: any) => p.id === playerToken)
        : null;
      if (!me) {
        return res.status(200).json({ active: false });
      }
      return res.status(200).json({
        active: true,
        roomCode: code,
        theme: state.theme,
        role: me.role,
        timeRemaining: Math.round(Number(state.timeRemaining) || 0),
      });
    }

    // 8. Reconnect Guest into Ongoing Match
    if (action === 'reconnect_room') {
      const code = String(body.code || '').trim().toUpperCase();
      const rows = (await sql`
        SELECT code, host_token, state_json, event_seq
        FROM game_rooms
        WHERE code = ${code} AND phase IN ('playing', 'loading')
        LIMIT 1
      `) as any[];
      if (rows.length === 0) {
        return res.status(200).json({ ok: false, error: 'Match has already ended.' });
      }
      const reconAction = JSON.stringify([{ type: 'reconnect', playerToken, ts: Date.now() }]);
      await sql`
        UPDATE game_rooms
        SET guest_actions = guest_actions || ${reconAction}::jsonb
        WHERE code = ${code}
      `;
      return res.status(200).json({
        ok: true,
        code,
        isHost: false,
        state: rows[0].state_json,
        eventSeq: Number(rows[0].event_seq) || 0,
      });
    }

    // 9. Leave / Close Room
    if (action === 'leave_room') {
      const code = String(body.code || '').trim().toUpperCase();
      if (!code) return res.status(200).json({ ok: true });
      const rows = (await sql`SELECT host_token FROM game_rooms WHERE code = ${code} LIMIT 1`) as any[];
      if (rows.length > 0 && rows[0].host_token === playerToken) {
        await sql`DELETE FROM game_rooms WHERE code = ${code}`;
      } else if (rows.length > 0) {
        const leaveAct = JSON.stringify([{ type: 'leave', playerToken, ts: Date.now() }]);
        await sql`
          UPDATE game_rooms
          SET guest_actions = guest_actions || ${leaveAct}::jsonb
          WHERE code = ${code}
        `;
      }
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ ok: false, error: 'Unknown action' });
  } catch (err) {
    console.error('[api/rooms]', err);
    return res.status(500).json({ ok: false, error: 'Serverless room error' });
  }
}
