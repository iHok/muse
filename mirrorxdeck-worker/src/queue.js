// Matchmaking queue state machine. Transport-agnostic like RoomCore:
// the Durable Object wrapper (index.js) owns WebSockets and room
// creation; this class owns who is waiting so it can be unit-tested.
export const QUEUE_TTL_MS = 10 * 60_000;

export function cleanPlacement(pl) {
  if (!pl || !Array.isArray(pl.order) || pl.order.length !== 13) return null;
  if (!pl.order.every((v) => Number.isInteger(v) && v >= 1 && v <= 13)) return null;
  if (new Set(pl.order).size !== 13) return null;
  const jr = pl.jokerRole;
  if (!Number.isInteger(jr) || jr < 1 || jr > 13) return null;
  return { order: pl.order.slice(), jokerRole: jr };
}
function cleanAvatar(a) {
  if (typeof a !== "string") return "🙂";
  const s = a.replace(/[<>&"']/g, "").slice(0, 16);
  return s || "🙂";
}

export class QueueCore {
  constructor(now = Date.now()) {
    this.now = now;
    this.waiting = []; // [{id, avatar, placement, joinedAt, lastSeen}]
  }
  // Returns {matched:[a,b]} when this join completes a pair, else
  // {waiting:true, position}. Re-joining with the same id refreshes
  // the existing entry instead of duplicating it.
  join(id, avatar, placement) {
    this.prune();
    const existing = this.waiting.find((w) => w.id === id);
    if (existing) {
      existing.lastSeen = this.now;
      existing.avatar = cleanAvatar(avatar);
      const pl = cleanPlacement(placement);
      if (pl) existing.placement = pl;
      return { waiting: true, position: this.waiting.indexOf(existing) + 1 };
    }
    const entry = { id, avatar: cleanAvatar(avatar),
      placement: cleanPlacement(placement),
      joinedAt: this.now, lastSeen: this.now };
    const other = this.waiting.shift();
    if (other) return { matched: [other, entry] };
    this.waiting.push(entry);
    return { waiting: true, position: 1 };
  }
  cancel(id) {
    const before = this.waiting.length;
    this.waiting = this.waiting.filter((w) => w.id !== id);
    return this.waiting.length !== before;
  }
  updatePlacement(id, placement) {
    const w = this.waiting.find((x) => x.id === id);
    const pl = cleanPlacement(placement);
    if (!w || !pl) return false;
    w.placement = pl;
    w.lastSeen = this.now;
    return true;
  }
  touch(id) {
    const w = this.waiting.find((x) => x.id === id);
    if (w) w.lastSeen = this.now;
    return !!w;
  }
  // Drop entries whose connection has been silent past the TTL.
  // Returns the dropped ids so the wrapper can close their sockets.
  prune() {
    const dropped = [];
    this.waiting = this.waiting.filter((w) => {
      if (this.now - w.lastSeen > QUEUE_TTL_MS) { dropped.push(w.id); return false; }
      return true;
    });
    return dropped;
  }
  get size() { return this.waiting.length; }
}
