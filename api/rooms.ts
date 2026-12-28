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
      host_signals JSONB NOT NULL DEFAULT '[]'::jsonb,
      signal_seq INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  // Safe incremental migration for existing Neon tables
  await sql`ALTER TABLE game_rooms ADD COLUMN IF NOT EXISTS host_signals JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await sql`ALTER TABLE game_rooms ADD COLUMN IF NOT EXISTS signal_seq INTEGER NOT NULL DEFAULT 0`;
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

    // 1. Online Presence Heartbeat + Stale Cleanup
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

    // 2. Create Private or Public Co-op Room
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
        INSERT INTO game_rooms (code, host_token, is_public, phase, human_count, state_json, events_json, event_seq, guest_actions, host_signals, signal_seq, updated_at)
        VALUES (${code}, ${playerToken}, ${isPublic}, 'lobby', 1, ${initialState}::jsonb, '[]'::jsonb, 0, '[]'::jsonb, '[]'::jsonb, 0, NOW())
      `;
      return res.status(200).json({ ok: true, configured: true, code, isHost: true });
    }

    // 3. Find a Match (Real players only — atomically joins fullest open public lobby or creates one)
    if (action === 'find_match') {
      const playerName = String(body.playerName || 'Survivor').trim().slice(0, 20) || 'Survivor';
      await sql`DELETE FROM game_rooms WHERE updated_at < NOW() - INTERVAL '3 minutes'`;
      // Remove any stale abandoned lobby previously hosted by this same player
      if (playerToken) {
        await sql`DELETE FROM game_rooms WHERE host_token = ${playerToken} AND phase = 'lobby'`;
      }

      const joinAction = JSON.stringify([
        { type: 'join', playerToken, playerName, ts: Date.now() },
      ]);

      // Atomically pick the fullest open public lobby (< 4 humans) and reserve a slot!
      const matched = (await sql`
        WITH candidate AS (
          SELECT code
          FROM game_rooms
          WHERE is_public = TRUE
            AND phase = 'lobby'
            AND human_count < 4
            AND host_token <> ${playerToken}
            AND updated_at > NOW() - INTERVAL '25 seconds'
          ORDER BY human_count DESC, updated_at DESC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE game_rooms r
        SET human_count = LEAST(4, r.human_count + 1),
            guest_actions = r.guest_actions || ${joinAction}::jsonb
        FROM candidate c
        WHERE r.code = c.code
        RETURNING r.code, r.state_json, r.event_seq, r.signal_seq
      `) as any[];

      if (matched.length > 0) {
        const room = matched[0];
        return res.status(200).json({
          ok: true,
          configured: true,
          code: room.code,
          isHost: false,
          state: room.state_json,
          eventSeq: room.event_seq ?? 0,
          signalSeq: room.signal_seq ?? 0,
        });
      }

      let code = makeRoomCode();
      for (let attempt = 0; attempt < 5; attempt++) {
        const existing = (await sql`SELECT code FROM game_rooms WHERE code = ${code}`) as any[];
        if (existing.length === 0) break;
        code = makeRoomCode();
      }
      await sql`
        INSERT INTO game_rooms (code, host_token, is_public, phase, human_count, state_json, events_json, event_seq, guest_actions, host_signals, signal_seq, updated_at)
        VALUES (${code}, ${playerToken}, TRUE, 'lobby', 1, NULL, '[]'::jsonb, 0, '[]'::jsonb, '[]'::jsonb, 0, NOW())
      `;
      return res.status(200).json({ ok: true, configured: true, code, isHost: true });
    }

    // 4. Join Room by Code
    if (action === 'join_room') {
      const code = String(body.code || '').trim().toUpperCase();
      const playerName = String(body.playerName || 'Survivor').trim().slice(0, 20) || 'Survivor';
      const rows = (await sql`
        SELECT code, host_token, phase, human_count, state_json, event_seq, signal_seq
        FROM game_rooms
        WHERE code = ${code}
        LIMIT 1
      `) as any[];

      if (rows.length === 0) {
        return res.status(200).json({ ok: false, configured: true, error: 'Room not found.' });
      }
      const room = rows[0];
      if (room.phase !== 'lobby') {
        return res.status(200).json({
          ok: false,
          configured: true,
          error: 'Match is already in progress.',
        });
      }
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
      const updated = (await sql`
        UPDATE game_rooms
        SET human_count = LEAST(4, human_count + 1),
            guest_actions = guest_actions || ${joinAction}::jsonb
        WHERE code = ${code} AND phase = 'lobby' AND human_count < 4
        RETURNING code
      `) as any[];
      if (updated.length === 0) {
        return res.status(200).json({
          ok: false,
          configured: true,
          error: 'Room is full or match already started.',
        });
      }
      return res.status(200).json({
        ok: true,
        configured: true,
        code,
        isHost: false,
        state: room.state_json,
        eventSeq: room.event_seq ?? 0,
        signalSeq: room.signal_seq ?? 0,
      });
    }

    // 5. FAST SINGLE-QUERY Host Sync: Updates state, appends events & WebRTC signals, and atomically pops guest_actions!
    if (action === 'host_sync') {
      const code = String(body.code || '').trim().toUpperCase();
      const phase = String(body.phase || 'lobby').slice(0, 16);
      const humanCount = Math.max(1, Math.min(4, Number(body.humanCount) || 1));
      const stateJson = JSON.stringify(body.state ?? null);
      const newEvents = Array.isArray(body.events) ? body.events.slice(-24) : [];
      const newSignals = Array.isArray(body.hostSignals) ? body.hostSignals.slice(-64) : [];
      const newEventsJson = JSON.stringify(newEvents);
      const newSignalsJson = JSON.stringify(newSignals);

      const popped = (await sql`
        WITH old AS (
          SELECT code, guest_actions, events_json, event_seq, host_signals, signal_seq
          FROM game_rooms
          WHERE code = ${code} AND host_token = ${playerToken}
          FOR UPDATE
        ),
        merged AS (
          SELECT
            old.code,
            old.guest_actions,
            old.event_seq + jsonb_array_length(${newEventsJson}::jsonb) AS next_event_seq,
            COALESCE(
              (
                SELECT jsonb_agg(item ORDER BY (item->>'seq')::int)
                FROM (
                  SELECT elem AS item
                  FROM jsonb_array_elements(old.events_json) elem
                  UNION ALL
                  SELECT jsonb_build_object('seq', old.event_seq + ord, 'event', val) AS item
                  FROM jsonb_array_elements(${newEventsJson}::jsonb) WITH ORDINALITY AS t(val, ord)
                ) combined
                WHERE (item->>'seq')::int > (old.event_seq + jsonb_array_length(${newEventsJson}::jsonb) - 40)
              ),
              '[]'::jsonb
            ) AS next_events,
            old.signal_seq + jsonb_array_length(${newSignalsJson}::jsonb) AS next_signal_seq,
            COALESCE(
              (
                SELECT jsonb_agg(item ORDER BY (item->>'seq')::int)
                FROM (
                  SELECT elem AS item
                  FROM jsonb_array_elements(old.host_signals) elem
                  UNION ALL
                  SELECT jsonb_build_object('seq', old.signal_seq + ord, 'signal', val) AS item
                  FROM jsonb_array_elements(${newSignalsJson}::jsonb) WITH ORDINALITY AS t(val, ord)
                ) combined_sig
                WHERE (item->>'seq')::int > (old.signal_seq + jsonb_array_length(${newSignalsJson}::jsonb) - 160)
              ),
              '[]'::jsonb
            ) AS next_signals
          FROM old
        )
        UPDATE game_rooms r
        SET phase = ${phase},
            human_count = ${humanCount},
            state_json = ${stateJson}::jsonb,
            events_json = m.next_events,
            event_seq = m.next_event_seq,
            host_signals = m.next_signals,
            signal_seq = m.next_signal_seq,
            guest_actions = '[]'::jsonb,
            updated_at = NOW()
        FROM merged m
        WHERE r.code = m.code
        RETURNING m.guest_actions AS popped_actions, m.next_event_seq AS event_seq
      `) as any[];

      if (popped.length === 0) {
        return res.status(200).json({ ok: false, configured: true, error: 'Room closed.' });
      }

      return res.status(200).json({
        ok: true,
        configured: true,
        guestActions: Array.isArray(popped[0]?.popped_actions) ? popped[0].popped_actions : [],
        eventSeq: Number(popped[0]?.event_seq) || 0,
      });
    }

    // 6. FAST SINGLE-QUERY Guest Sync: Pushes guest actions/RTC offers & reads state + fresh events + WebRTC signals!
    if (action === 'guest_sync') {
      const code = String(body.code || '').trim().toUpperCase();
      const lastEventSeq = Number(body.lastEventSeq) || 0;
      const lastSignalSeq = Number(body.lastSignalSeq) || 0;
      const incoming = Array.isArray(body.actions) ? body.actions.slice(0, 64) : [];
      const skipState = Boolean(body.skipState);

      let rows: any[];
      if (incoming.length > 0) {
        const actionsJson = JSON.stringify(incoming);
        rows = skipState
          ? ((await sql`
              UPDATE game_rooms
              SET guest_actions = guest_actions || ${actionsJson}::jsonb
              WHERE code = ${code}
              RETURNING NULL::jsonb AS state_json, events_json, event_seq, host_signals, signal_seq, updated_at
            `) as any[])
          : ((await sql`
              UPDATE game_rooms
              SET guest_actions = guest_actions || ${actionsJson}::jsonb
              WHERE code = ${code}
              RETURNING state_json, events_json, event_seq, host_signals, signal_seq, updated_at
            `) as any[]);
      } else {
        rows = skipState
          ? ((await sql`
              SELECT NULL::jsonb AS state_json, events_json, event_seq, host_signals, signal_seq, updated_at
              FROM game_rooms
              WHERE code = ${code}
              LIMIT 1
            `) as any[])
          : ((await sql`
              SELECT state_json, events_json, event_seq, host_signals, signal_seq, updated_at
              FROM game_rooms
              WHERE code = ${code}
              LIMIT 1
            `) as any[]);
      }

      if (rows.length === 0) {
        return res.status(200).json({ ok: false, configured: true, error: 'Room ended.' });
      }

      const row = rows[0];
      const allEvents = Array.isArray(row.events_json) ? row.events_json : [];
      const freshEvents = skipState
        ? []
        : allEvents
            .filter((e: any) => (Number(e?.seq) || 0) > lastEventSeq)
            .map((e: any) => e.event);

      const allSignals = Array.isArray(row.host_signals) ? row.host_signals : [];
      const freshSignals = allSignals
        .filter((s: any) => (Number(s?.seq) || 0) > lastSignalSeq && s?.signal?.to === playerToken)
        .map((s: any) => s.signal);

      const updatedMs = new Date(row.updated_at).getTime();
      const hostAlive = Date.now() - updatedMs < 24000;

      return res.status(200).json({
        ok: true,
        configured: true,
        state: row.state_json,
        events: freshEvents,
        eventSeq: Number(row.event_seq) || lastEventSeq,
        signals: freshSignals,
        signalSeq: Number(row.signal_seq) || lastSignalSeq,
        hostAlive,
      });
    }

    // 7. Check Ongoing Session after Browser Refresh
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
        SELECT code, host_token, state_json, event_seq, signal_seq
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
        signalSeq: Number(rows[0].signal_seq) || 0,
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
