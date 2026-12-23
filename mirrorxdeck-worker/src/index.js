// MirrorXDeck match server: Cloudflare Worker + Durable Object.
// One Durable Object per room code. The Pages frontend talks to
//   POST /rooms                 create room -> {code, seat, token}
//   POST /rooms/:code/join      join room   -> {code, seat, token}
//   GET  /rooms/:code/ws        WebSocket; first message {type:"auth",token}
//   GET  /health
import { RoomCore } from "./room.js";

const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L
const ALLOWED_ORIGINS = [
  "https://mirrorxdeck.pages.dev",
  "http://localhost:8788", "http://127.0.0.1:8788",
  "http://localhost:8000", "http://127.0.0.1:8000",
];

function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "";
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}
function json(req, obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status, headers: { "Content-Type": "application/json", ...corsHeaders(req) },
  });
}
function randomCode() {
  const buf = new Uint8Array(6);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
}
function randomToken() {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hashToken(token) {
  const digest = await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(String(token)));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Best-effort per-isolate rate limit for room creation / joins.
const rateHits = new Map();
function rateLimited(req, bucket, limit, windowMs) {
  const ip = req.headers.get("CF-Connecting-IP") || "local";
  const key = bucket + ":" + ip;
  const now = Date.now();
  const hits = (rateHits.get(key) || []).filter((t) => now - t < windowMs);
  hits.push(now);
  rateHits.set(key, hits);
  return hits.length > limit;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS")
      return new Response(null, { status: 204, headers: corsHeaders(req) });
    if (url.pathname === "/health") return json(req, { ok: true });

    if (req.method === "POST" && url.pathname === "/rooms") {
      if (rateLimited(req, "create", 10, 60_000))
        return json(req, { error: "rate_limited" }, 429);
      let body;
      try { body = await req.json(); } catch { return json(req, { error: "bad_json" }, 400); }
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = randomCode();
        const token = randomToken();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const res = await stub.fetch("https://room/init", {
          method: "POST",
          body: JSON.stringify({
            code, mode: body.mode, hostColor: body.color,
            avatar: body.avatar, tokenHash: await hashToken(token),
          }),
        });
        if (res.status === 200) return json(req, { code, seat: 0, token });
        if (res.status !== 409) return json(req, { error: "create_failed" }, 500);
      }
      return json(req, { error: "create_failed" }, 500);
    }

    const m = url.pathname.match(/^\/rooms\/([A-Za-z0-9]{6})\/(join|ws)$/);
    if (m) {
      const code = m[1].toUpperCase();
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      if (m[2] === "join" && req.method === "POST") {
        if (rateLimited(req, "join", 30, 60_000))
          return json(req, { error: "rate_limited" }, 429);
        let body = {};
        try { body = await req.json(); } catch { /* avatar optional */ }
        const token = randomToken();
        const res = await stub.fetch("https://room/join", {
          method: "POST",
          body: JSON.stringify({
            avatar: body.avatar, tokenHash: await hashToken(token),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status !== 200) return json(req, data, res.status);
        return json(req, { code, seat: 1, token });
      }
      if (m[2] === "ws") {
        const origin = req.headers.get("Origin") || "";
        if (origin && !ALLOWED_ORIGINS.includes(origin))
          return json(req, { error: "bad_origin" }, 403);
        return stub.fetch(req);
      }
    }
    return json(req, { error: "not_found" }, 404);
  },
};

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.room = null;
    this.sockets = new Map(); // seat -> WebSocket
    this.loaded = ctx.storage.get("state").then((state) => {
      if (state) this.room = new RoomCore(state);
    });
  }
  async persist() {
    if (this.room) await this.ctx.storage.put("state", this.room.state);
    const at = this.room ? this.room.nextAlarmAt() : null;
    if (at) await this.ctx.storage.setAlarm(at);
    else await this.ctx.storage.deleteAlarm();
  }
  broadcast() {
    if (!this.room) return;
    for (const [seat, ws] of this.sockets) {
      try { ws.send(JSON.stringify(this.room.viewFor(seat))); } catch { /* closed */ }
    }
  }
  async fetch(req) {
    await this.loaded;
    const url = new URL(req.url);
    if (url.pathname === "/init" && req.method === "POST") {
      if (this.room && this.room.state.phase !== "closed")
        return new Response(JSON.stringify({ error: "exists" }), { status: 409 });
      const body = await req.json();
      this.room = RoomCore.create(body);
      await this.persist();
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (url.pathname === "/join" && req.method === "POST") {
      if (!this.room)
        return new Response(JSON.stringify({ error: "room_not_found" }), { status: 404 });
      this.room.now = Date.now();
      const body = await req.json();
      const r = this.room.join(body);
      if (r.error) return new Response(JSON.stringify(r), { status: 409 });
      await this.persist();
      this.broadcast();
      return new Response(JSON.stringify(r), { status: 200 });
    }
    if (req.headers.get("Upgrade") === "websocket") {
      if (!this.room) return new Response("room not found", { status: 404 });
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();
      let seat = -1;
      server.addEventListener("message", async (event) => {
        try {
          if (typeof event.data !== "string" || event.data.length > 8192) return;
          const msg = JSON.parse(event.data);
          this.room.now = Date.now();
          if (seat < 0) {
            if (msg.type !== "auth" || !msg.token) {
              server.send(JSON.stringify({ type: "error", error: "auth_required" }));
              return;
            }
            seat = this.room.seatForTokenHash(await hashToken(msg.token));
            if (seat < 0) {
              server.send(JSON.stringify({ type: "error", error: "bad_token" }));
              server.close(4001, "bad token");
              return;
            }
            const old = this.sockets.get(seat);
            if (old && old !== server) { try { old.close(4002, "replaced"); } catch {} }
            this.sockets.set(seat, server);
            this.room.setConnected(seat, true);
            await this.persist();
            this.broadcast();
            return;
          }
          const r = this.room.handle(seat, msg);
          if (r.error)
            server.send(JSON.stringify({ type: "error", error: r.error, opId: msg.opId || null }));
          await this.persist();
          this.broadcast();
        } catch {
          try { server.send(JSON.stringify({ type: "error", error: "bad_message" })); } catch {}
        }
      });
      const onClose = async () => {
        if (seat >= 0 && this.sockets.get(seat) === server) {
          this.sockets.delete(seat);
          this.room.now = Date.now();
          this.room.setConnected(seat, false);
          await this.persist();
          this.broadcast();
        }
      };
      server.addEventListener("close", onClose);
      server.addEventListener("error", onClose);
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response("not found", { status: 404 });
  }
  async alarm() {
    await this.loaded;
    if (!this.room) return;
    this.room.now = Date.now();
    this.room.tick();
    await this.persist();
    this.broadcast();
    if (this.room.state.phase === "closed") {
      for (const ws of this.sockets.values()) { try { ws.close(4000, "room closed"); } catch {} }
      this.sockets.clear();
      await this.ctx.storage.deleteAll();
      this.room = null;
    }
  }
}
