/**
 * Shared WebRTC ICE server configuration for both Real-Time Gameplay DataChannels
 * and Team Voice Chat across different WiFi networks, mobile 4G/5G CGNAT, and symmetric NATs.
 *
 * Supports optional custom TURN overrides via Vite env vars:
 * - VITE_ICE_SERVERS (JSON array of RTCIceServer)
 * - VITE_TURN_URL, VITE_TURN_USERNAME, VITE_TURN_CREDENTIAL
 */
export function buildRtcConfig(): RTCConfiguration {
  const iceServers: RTCIceServer[] = [
    // Fast geographically distributed STUN servers for direct P2P hole-punching
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];

  // Optional custom ICE servers from environment (e.g. Cloudflare Calls, Twilio, Metered Pro)
  try {
    const rawJson = import.meta.env.VITE_ICE_SERVERS?.trim();
    if (rawJson) {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed)) {
        for (const s of parsed) {
          if (s && s.urls) iceServers.push(s as RTCIceServer);
        }
      }
    }
    const turnUrl = import.meta.env.VITE_TURN_URL?.trim();
    if (turnUrl) {
      iceServers.push({
        urls: turnUrl.split(',').map((u: string) => u.trim()).filter(Boolean),
        username: import.meta.env.VITE_TURN_USERNAME?.trim() || undefined,
        credential: import.meta.env.VITE_TURN_CREDENTIAL?.trim() || undefined,
      });
    }
  } catch {
    // Ignore malformed custom env vars
  }

  // OpenRelay public TURN relays (UDP + TCP + TLS on port 80/443) so devices on
  // different WiFi routers or mobile hotspots behind symmetric NAT/CGNAT still connect via WebRTC!
  iceServers.push(
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turn:openrelay.metered.ca:443?transport=tcp',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turns:openrelay.metered.ca:443?transport=tcp',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    }
  );

  return {
    iceServers,
    iceCandidatePoolSize: 6,
    bundlePolicy: 'max-bundle',
  };
}
