// Room state machine for MirrorXDeck online play. Transport-agnostic:
// the Durable Object wrapper (index.js) owns WebSockets, storage and
// alarms; this class owns rules, validation and timers so it can be
// unit-tested in Node with a fake clock.
import {
  buildDeckCards, mkPlayer, drawCards, resolveEntries, applyPlay,
  validPlay, components, eligibleReviveCards, reviveWindowCards,
  setG, setLang, setSeed, getSeedState, setSeedState, resetCardSeq, shuffleArr,
} from "./game.js";

export const CLOCK_INITIAL_MS = 162_000; // Fischer: 162s each
export const CLOCK_INCREMENT_MS = 5_000; // +5s after each move
export const DISCONNECT_GRACE_MS = 54_000; // 54 seconds (pre/post battle)
export const PROXY_AFTER_MS = 13_000; // battle: CPU proxy after 13s disconnected
export const WAITING_TTL_MS = 30 * 60_000;
export const PLACEMENT_TTL_MS = 10 * 60_000;
export const FINISHED_TTL_MS = 60 * 60_000;
// Clients older than this are told to refresh before they wait or
// play: server judging cannot fix a stale client's previews/text.
export const MIN_CLIENT_VERSION = "2026.12.26.1112";
export function isStaleVersion(v) {
  if (typeof v !== "string") return true;
  const a = v.split(".").map((x) => parseInt(x, 10));
  const b = MIN_CLIENT_VERSION.split(".").map((x) => parseInt(x, 10));
  if (a.length !== b.length || a.some((x) => !Number.isInteger(x))) return true;
  for (let i = 0; i < b.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

const clone = (x) => JSON.parse(JSON.stringify(x));
const otherSeat = (s) => 1 - s;

function publicCard(c) {
  return {
    id: c.id, rank: c.rank, suit: c.suit, owner: c.owner,
    joker: !!c.joker, role: c.role, sevenMain: !!c.sevenMain,
    jokerRole: c.jokerRole || 0,
    ...(c.discardTurn !== undefined ? { discardTurn: c.discardTurn } : {}),
  };
}
function statsOf(p) {
  return { hp: p.hp, shield: p.shield, poison: p.poison, buff: p.buff };
}
function validOrder(o) {
  return Array.isArray(o) && o.length === 13 &&
    o.every((v) => Number.isInteger(v) && v >= 1 && v <= 13) &&
    new Set(o).size === 13;
}
function cleanAvatar(a) {
  if (typeof a !== "string") return "🙂";
  const s = a.replace(/[<>&"']/g, "").slice(0, 16);
  return s || "🙂";
}

export class RoomCore {
  constructor(state, now = Date.now()) {
    this.s = state || null;
    this.now = now;
  }
  static create({ code, mode, hostColor, avatar, tokenHash, order, jokerRole }, now = Date.now()) {
    const room = new RoomCore(null, now);
    room.s = {
      code, mode: mode === "sep" ? "sep" : "mix",
      phase: "waiting", // waiting|placement|battle|finished|closed
      createdAt: now, phaseAt: now, version: 1,
      players: [
        { tokenHash, color: hostColor === "black" ? "black" : "red",
          avatar: cleanAvatar(avatar), ready: false, rematch: false,
          order: validOrder(order) ? order.slice() : null,
          jokerRole: Number.isInteger(jokerRole) && jokerRole >= 1 && jokerRole <= 13 ? jokerRole : 1,
          connected: false, disconnectedAt: null },
        null,
      ],
      battle: null, firstSeat: null, nextFirstSeat: null,
      turnDeadline: null, turnRemainingMs: null,
      clocks: [CLOCK_INITIAL_MS, CLOCK_INITIAL_MS],
      clocksFrozen: false,
      lastOpIds: [[], []],
      closeReason: null,
    };
    return room;
  }
  get state() { return this.s; }

  join({ avatar, tokenHash, order, jokerRole, autoStart }) {
    if (!this.s || this.s.phase === "closed") return { error: "room_closed" };
    if (this.s.players[1]) return { error: "room_full" };
    const host = this.s.players[0];
    this.s.players[1] = {
      tokenHash, color: host.color === "red" ? "black" : "red",
      avatar: cleanAvatar(avatar), ready: false, rematch: false,
      order: validOrder(order) ? order.slice() : null,
      jokerRole: Number.isInteger(jokerRole) && jokerRole >= 1 && jokerRole <= 13 ? jokerRole : 1,
      connected: false, disconnectedAt: null,
    };
    this.s.phase = "placement";
    this.s.phaseAt = this.now;
    this.armDisconnectClocks();
    // Room-code flow: the host has been waiting with their placement
    // set, so they count as ready as soon as the opponent joins.
    if (!autoStart && host.order) host.ready = true;
    // Auto-matching: both placements arrived with the queue join,
    // so skip the placement/ready phase and start at once.
    if (autoStart && this.s.players.every((x) => x && x.order))
      this.startBattle();
    this.bump();
    return { seat: 1 };
  }
  seatForTokenHash(hash) {
    if (!this.s) return -1;
    return this.s.players.findIndex((p) => p && p.tokenHash === hash);
  }
  setConnected(seat, connected) {
    const p = this.s.players[seat];
    if (!p) return;
    p.connected = connected;
    if (connected) {
      p.disconnectedAt = null;
      this.maybeUnfreezeClocks();
    } else if (p.disconnectedAt === null) {
      p.disconnectedAt = this.now;
      // Battle disconnect: both clocks stop completely (no Fischer
      // increment either) until every player is back.
      this.freezeClocks();
    }
    this.bump();
  }
  freezeClocks() {
    const s = this.s;
    if (s.phase !== "battle" || !s.battle || s.battle.over || s.clocksFrozen)
      return;
    if (!s.players.some((p) => p && !p.connected)) return;
    if (!Array.isArray(s.clocks))
      s.clocks = [CLOCK_INITIAL_MS, CLOCK_INITIAL_MS];
    const cur = s.battle.current;
    let remain;
    if (s.turnDeadline !== null)
      remain = Math.max(0, s.turnDeadline - this.now);
    else if (s.turnRemainingMs !== null)
      remain = Math.max(0, s.turnRemainingMs);
    else remain = Math.max(0, s.clocks[cur]);
    s.clocks[cur] = remain;
    s.clocksFrozen = true;
    s.turnDeadline = null;
    s.turnRemainingMs = remain;
  }
  maybeUnfreezeClocks() {
    const s = this.s;
    if (!s.clocksFrozen) return;
    if (s.phase !== "battle" || !s.battle || s.battle.over) {
      s.clocksFrozen = false;
      return;
    }
    if (s.players.some((p) => p && !p.connected)) return;
    s.clocksFrozen = false;
    this.armTurnTimer();
  }
  proxyEligible(viewerSeat, targetSeat) {
    const s = this.s;
    const viewer = s.players[viewerSeat];
    const target = s.players[targetSeat];
    return s.phase === "battle" && !!s.battle && !s.battle.over &&
      !!viewer && viewer.connected &&
      !!target && !target.connected && target.disconnectedAt !== null &&
      this.now - target.disconnectedAt >= PROXY_AFTER_MS;
  }
  bump() { this.s.version++; }
  // Start the disconnect grace clock for players who have never
  // connected (e.g. auto-match battle starts before either socket
  // opens, or a guest joins over HTTP and never opens the socket).
  // Without this disconnectedAt stays null and neither the grace
  // expiry nor CPU proxy ever fires, leaving the other player stuck.
  armDisconnectClocks() {
    for (const p of this.s.players)
      if (p && !p.connected && p.disconnectedAt === null)
        p.disconnectedAt = this.now;
    this.freezeClocks();
  }

  // Returns {error} or {ok:true}. opId dedupes retried sends.
  handle(seat, msg) {
    if (!this.s || this.s.phase === "closed") return { error: "room_closed" };
    if (!msg || typeof msg.type !== "string") return { error: "bad_message" };
    if (msg.opId) {
      if (this.s.lastOpIds[seat].includes(msg.opId)) return { ok: true, duplicate: true };
    }
    let r;
    switch (msg.type) {
      case "submit_placement": r = this.submitPlacement(seat, msg); break;
      case "ready": r = this.setReady(seat, true); break;
      case "unready": r = this.setReady(seat, false); break;
      case "play_cards": r = this.playCards(seat, msg); break;
      case "proxy_play": r = this.proxyPlay(seat, msg); break;
      case "pass": r = this.playCards(seat, { ...msg, cardIds: [] }); break;
      case "surrender": r = this.surrender(seat); break;
      case "rematch": r = this.rematch(seat, msg); break;
      case "leave": r = this.leave(seat); break;
      case "ping": r = { ok: true }; break;
      default: return { error: "unknown_type" };
    }
    if (r.ok && msg.opId) {
      const list = this.s.lastOpIds[seat];
      list.push(msg.opId);
      if (list.length > 50) list.splice(0, list.length - 50);
    }
    if (r.ok) this.bump();
    return r;
  }

  submitPlacement(seat, msg) {
    // Also while waiting: the host may keep editing their placement
    // while recruiting; it locks once they become ready on join.
    if (this.s.phase !== "placement" && this.s.phase !== "waiting")
      return { error: "not_placement" };
    if (!validOrder(msg.order)) return { error: "bad_order" };
    const jr = msg.jokerRole;
    if (!Number.isInteger(jr) || jr < 1 || jr > 13) return { error: "bad_joker_role" };
    const p = this.s.players[seat];
    if (p.ready) return { error: "already_ready" }; // locked once ready
    p.ready = false;
    p.order = msg.order.slice();
    p.jokerRole = jr;
    if (msg.avatar) p.avatar = cleanAvatar(msg.avatar);
    return { ok: true };
  }
  setReady(seat, ready) {
    if (this.s.phase !== "placement") return { error: "not_placement" };
    const p = this.s.players[seat];
    if (ready && !p.order) return { error: "no_placement" };
    p.ready = ready;
    if (ready && this.s.players.every((x) => x && x.ready)) this.startBattle();
    return { ok: true };
  }

  startBattle() {
    const s = this.s;
    resetCardSeq(1);
    const seed = (Math.random() * 0xffffffff) >>> 0;
    setSeed(seed);
    const players = s.players.map((p, i) =>
      mkPlayer("p" + i, p.color, p.order, p.jokerRole));
    const battle = {
      mode: s.mode, turn: 1, current: 0, over: false,
      winner: null, draw: false, surrenderedBy: null, timeoutBy: null,
      players, shared: [], sharedDiscard: [], log: [], youKey: "p0",
    };
    const decks = s.players.map((p, i) =>
      buildDeckCards(p.color, p.order, "p" + i, p.jokerRole));
    if (s.mode === "mix") battle.shared = shuffleArr(decks[0].concat(decks[1]));
    else { players[0].deck = decks[0]; players[1].deck = decks[1]; }
    setG(battle);
    for (let i = 0; i < 4; i++) { drawCards(players[0], 1); drawCards(players[1], 1); }
    const first = s.nextFirstSeat !== null && s.nextFirstSeat !== undefined
      ? s.nextFirstSeat : (Math.random() < 0.5 ? 0 : 1);
    s.nextFirstSeat = null;
    s.firstSeat = first;
    battle.current = first;
    const second = players[otherSeat(first)];
    second.buff += 4;
    second.endure = true;
    battle.log.push({ kind: "sys", turn: 1, first, mode: s.mode });
    // Full-data replay record (seat-0 perspective), sent to clients
    // only after the battle ends. All game randomness runs through
    // the seeded rng, so seed + actions re-simulate the battle.
    battle.replay = {
      v: 1, m: s.mode, c: s.players[0].color === "black" ? 1 : 0,
      o: s.players.map((p) => p.order.slice()),
      j: s.players.map((p) => p.jokerRole),
      f: first, s: seed, a: [],
    };
    s.battle = battle;
    s.clocks = [CLOCK_INITIAL_MS, CLOCK_INITIAL_MS];
    s.clocksFrozen = false;
    s.turnDeadline = null;
    s.turnRemainingMs = null;
    s.phase = "battle";
    // The 13-second proxy clock runs from the battle start for a
    // player who is already away; clocks freeze from here too.
    for (const p of s.players)
      if (p && !p.connected) p.disconnectedAt = this.now;
    this.armDisconnectClocks();
    s.phaseAt = this.now;
    s.players.forEach((p) => { p.ready = false; p.rematch = false; });
    this.beginTurn();
  }

  // Turn-start draw + poison tick for battle.current. Appends a
  // poison log entry when poison ticks.
  beginTurn() {
    const b = this.s.battle;
    const p = b.players[b.current];
    setG(b);
    drawCards(p, 1);
    if (p.poison > 0) {
      const before = p.poison;
      const hpBefore = p.hp;
      const pd = Math.min(p.poison, Math.max(0, p.hp - 1));
      p.hp -= pd;
      p.poison = Math.max(0, p.poison - Math.ceil(p.poison / 3));
      b.log.push({
        kind: "poison", turn: b.turn, actor: b.current,
        amount: pd, hpBefore, hpAfter: p.hp,
        poisonBefore: before, poisonAfter: p.poison,
        hp1Saved: pd < before,
      });
    }
    this.armTurnTimer();
  }
  armTurnTimer() {
    const b = this.s.battle;
    const cur = this.s.players[b.current];
    if (!Array.isArray(this.s.clocks))
      this.s.clocks = [CLOCK_INITIAL_MS, CLOCK_INITIAL_MS];
    const remain = Math.max(0, this.s.clocks[b.current]);
    if (this.s.clocksFrozen) {
      this.s.turnDeadline = null;
      this.s.turnRemainingMs = remain;
    } else if (cur.connected) {
      this.s.turnDeadline = this.now + remain;
      this.s.turnRemainingMs = null;
    } else {
      this.s.turnDeadline = null;
      this.s.turnRemainingMs = remain;
    }
  }
  // Charge elapsed thinking time to `seat` and add the Fischer
  // increment (uncapped). Timeout pass: clock hit 0, then +5s, so
  // the player's next turn starts with 5 seconds.
  chargeClock(seat, timeout) {
    // Frozen (someone disconnected): no elapsed charge and no
    // Fischer increment, for the remaining player and proxy alike.
    if (this.s.clocksFrozen) return;
    if (!Array.isArray(this.s.clocks))
      this.s.clocks = [CLOCK_INITIAL_MS, CLOCK_INITIAL_MS];
    let remain;
    if (timeout) remain = 0;
    else if (this.s.turnDeadline !== null)
      remain = Math.max(0, this.s.turnDeadline - this.now);
    else if (this.s.turnRemainingMs !== null)
      remain = Math.max(0, this.s.turnRemainingMs);
    else remain = Math.max(0, this.s.clocks[seat]);
    this.s.clocks[seat] = remain + CLOCK_INCREMENT_MS;
  }
  clockRemainingMs(seat) {
    if (!Array.isArray(this.s.clocks)) return CLOCK_INITIAL_MS;
    if (this.s.clocksFrozen) return Math.max(0, this.s.clocks[seat]);
    const b = this.s.battle;
    if (b && !b.over && this.s.phase === "battle" && b.current === seat) {
      if (this.s.turnDeadline !== null)
        return Math.max(0, this.s.turnDeadline - this.now);
      if (this.s.turnRemainingMs !== null)
        return Math.max(0, this.s.turnRemainingMs);
    }
    return Math.max(0, this.s.clocks[seat]);
  }

  // CPU proxy move submitted by the remaining player's client for
  // the disconnected opponent. The server re-validates everything:
  // opponent disconnected for at least PROXY_AFTER_MS, it is the
  // opponent's turn, and the play itself is legal (playCards).
  proxyPlay(senderSeat, msg) {
    const s = this.s, b = s.battle;
    if (s.phase !== "battle" || !b || b.over) return { error: "not_battle" };
    const targetSeat = otherSeat(senderSeat);
    if (!this.proxyEligible(senderSeat, targetSeat))
      return { error: "proxy_not_eligible" };
    if (b.current !== targetSeat) return { error: "not_your_turn" };
    return this.playCards(targetSeat, { ...msg, timeout: false });
  }

  playCards(seat, msg) {
    const s = this.s, b = s.battle;
    if (s.phase !== "battle" || !b || b.over) return { error: "not_battle" };
    if (b.current !== seat) return { error: "not_your_turn" };
    const ids = msg.cardIds;
    if (!Array.isArray(ids) || ids.length > 5) return { error: "bad_cards" };
    if (new Set(ids).size !== ids.length) return { error: "duplicate_cards" };
    const actor = b.players[seat];
    // Play in hand order, like the client (selection order is ignored).
    const cards = actor.hand.filter((c) => ids.includes(c.id));
    if (cards.length !== ids.length) return { error: "card_not_in_hand" };
    // Joker role choices ride along with the play.
    if (msg.jokerRoles && typeof msg.jokerRoles === "object") {
      for (const c of cards) {
        if (!c.joker) continue;
        const r = msg.jokerRoles[c.id];
        if (r !== undefined) {
          if (!Number.isInteger(r) || r < 1 || r > 13) return { error: "bad_joker_role" };
          c.jokerRole = r;
        }
      }
    }
    if (!validPlay(cards, actor.hand.length)) return { error: "invalid_combo" };
    // Revive picks: validate against the eligible window.
    let revivePicks = [];
    const reviveCount = cards.reduce((n, c) =>
      n + components(c).reduce((m, e) => m + (e.type === "revive" ? e.amt : 0), 0), 0);
    if (reviveCount > 0 && Array.isArray(msg.revivePickIds) && msg.revivePickIds.length) {
      setG(b);
      const eligible = eligibleReviveCards(b, actor);
      const needed = Math.min(reviveCount, eligible.length);
      if (msg.revivePickIds.length > needed) return { error: "bad_revive_picks" };
      revivePicks = msg.revivePickIds.map((id) => eligible.find((c) => c.id === id));
      if (revivePicks.some((c) => !c)) return { error: "bad_revive_picks" };
      if (new Set(msg.revivePickIds).size !== msg.revivePickIds.length)
        return { error: "bad_revive_picks" };
    }
    this.chargeClock(seat, !!msg.timeout);
    this.resolvePlay(seat, cards, revivePicks, !!msg.timeout);
    return { ok: true };
  }

  // One full play resolution, run on `battle` (real or clone) in one
  // language/perspective. Returns {sum, resolved} and mutates battle.
  runPlay(battle, seat, cards, revivePicks, langCode) {
    const actor = battle.players[seat];
    const foe = battle.players[otherSeat(seat)];
    battle.youKey = "p" + seat; // detail text is actor-perspective here
    setG(battle);
    setLang(langCode);
    const resolved = resolveEntries(cards, actor.buff);
    resolved.revivePicks = revivePicks;
    for (const c of cards) {
      actor.hand.splice(actor.hand.indexOf(c), 1);
      c.discardTurn = battle.turn;
      if (battle.mode === "mix") battle.sharedDiscard.push(c);
      else battle.players[c.owner === "p0" ? 0 : 1].discard.push(c);
    }
    const sum = applyPlay(battle, actor, foe, cards, resolved);
    return { sum, resolved };
  }

  resolvePlay(seat, cards, revivePicks, timeout) {
    const s = this.s, b = s.battle;
    const actor = b.players[seat];
    const foe = b.players[otherSeat(seat)];
    const before = { actor: statsOf(actor), foe: statsOf(foe) };
    const cardIds = cards.map((c) => c.id);
    const pickIds = revivePicks.map((c) => c.id);
    const rngState = getSeedState();
    // Detail lines in both languages, actor-perspective ("あなた/相手"
    // relative to the actor). The client swaps the names for the
    // other viewer via the structured fields; see detailFor().
    const detail = {};
    for (const langCode of ["ja", "en"]) {
      const cb = clone(b);
      const cActor = cb.players[seat];
      const cCards = cActor.hand.filter((c) => cardIds.includes(c.id));
      // Preserve joker role choices made for this play.
      for (const cc of cCards) {
        const orig = cards.find((c) => c.id === cc.id);
        if (orig) cc.jokerRole = orig.jokerRole;
      }
      const piles = cb.mode === "mix" ? [cb.sharedDiscard]
        : [cb.players[0].discard, cb.players[1].discard];
      const cPicks = pickIds.map((id) =>
        piles.flat().find((c) => c.id === id)).filter(Boolean);
      setSeedState(rngState);
      const { sum } = this.runPlay(cb, seat, cCards, cPicks, langCode);
      detail[langCode] = sum.detail;
    }
    setSeedState(rngState);
    const { sum, resolved } = this.runPlay(b, seat, cards, revivePicks, "ja");
    if (b.replay) {
      const key = (c) => (c.owner === "p1" ? 100 : 0) +
        (c.joker ? 4 : { "♥": 0, "♦": 1, "♠": 2, "♣": 3 }[c.suit]) * 14 +
        (c.rank || 0);
      b.replay.a.push([seat, cards.map(key),
        cards.map((c) => (c.joker ? c.jokerRole : 0)),
        revivePicks.map(key), timeout ? 1 : 0]);
    }
    const entry = {
      kind: "play", turn: b.turn, actor: seat, timeout: !!timeout,
      cards: cards.map(publicCard),
      combo: {
        name: resolved.combo.name || "", cap: resolved.combo.cap || 0,
        parts: (resolved.combo.parts || []).map((p) => ({
          name: p.name, kind: p.kind, sf: !!p.sf, indices: p.indices,
          suffixKinds: p.suffixKinds || [p.kind],
        })),
        cardCaps: resolved.combo.cardCaps || cards.map(() => 0),
        cardCapParts: resolved.combo.cardCapParts || cards.map(() => ({ num: 0, sf: 0, role: 0 })),
        cardKinds: resolved.combo.cardKinds || cards.map(() => null),
      },
      entries: resolved.entries.map((e) => ({
        type: e.type, amt: e.amt, base: e.base, preJoker: e.preJoker, buffed: e.buffed || 0,
        cardIndex: e.cardIndex, primary: !!e.primary,
        boostNum: e.boostNum || 0, boostSf: e.boostSf || 0, boostRole: e.boostRole || 0,
      })),
      buffUsed: resolved.buffUsed, jokerCoef: !!resolved.jokerCoef,
      before, after: { actor: statsOf(actor), foe: statsOf(foe) },
      sum: {
        blocked: sum.blocked, hp1Saved: sum.hp1Saved,
        selfHp1Saved: sum.selfHp1Saved, healed: sum.healed,
        selfDealt: sum.selfDealt, drawn: sum.drawn,
        discarded: sum.discarded, stolen: sum.stolen, revived: sum.revived,
      },
      detail,
    };
    b.log.push(entry);
    foe.endure = false;
    foe.fullGuard = false;
    if (this.checkEnd()) return;
    b.turn++;
    b.current = otherSeat(seat);
    this.beginTurn();
  }

  checkEnd() {
    const b = this.s.battle;
    const [a, c] = b.players;
    if (a.hp > 0 && c.hp > 0) return false;
    b.over = true;
    b.draw = a.hp <= 0 && c.hp <= 0;
    b.winner = b.draw ? null : (a.hp > 0 ? 0 : 1);
    this.s.phase = "finished";
    this.s.phaseAt = this.now;
    this.s.turnDeadline = null;
    this.s.turnRemainingMs = null;
    this.s.clocksFrozen = false;
    return true;
  }
  surrender(seat, reason) {
    const s = this.s, b = s.battle;
    if (s.phase !== "battle" || !b || b.over) return { error: "not_battle" };
    b.over = true;
    b.winner = otherSeat(seat);
    b.surrenderedBy = seat;
    if (reason) b.timeoutBy = seat;
    b.log.push({ kind: "surrender", turn: b.turn, actor: seat, reason: reason || null });
    if (b.replay) b.replay.a.push([seat, [], [], [], reason === "disconnect" ? 3 : 2]);
    s.phase = "finished";
    s.phaseAt = this.now;
    s.turnDeadline = null;
    s.turnRemainingMs = null;
    s.clocksFrozen = false;
    return { ok: true };
  }
  rematch(seat, msg = {}) {
    const s = this.s;
    if (s.phase !== "finished") return { error: "not_finished" };
    // Each player picks same placement or a shuffled one; mixed
    // combinations are fine (opponent same, me shuffled).
    s.players[seat].rematch = msg.shuffle ? "shuffle" : "same";
    if (s.players.every((p) => p && p.rematch)) {
      // Swap colors and first player. Same-deck voters keep their
      // placement; shuffle voters get a random placement and Joker
      // role pre-filled (clients adopt it and may still edit).
      for (const p of s.players) {
        p.color = p.color === "red" ? "black" : "red";
        p.ready = false;
        if (p.rematch === "shuffle") {
          p.order = shuffleArr([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
          p.jokerRole = 1 + Math.floor(Math.random() * 13);
        }
        p.rematch = false;
      }
      s.nextFirstSeat = s.firstSeat === null ? null : otherSeat(s.firstSeat);
      s.battle = null;
      s.clocksFrozen = false;
      s.turnDeadline = null;
      s.turnRemainingMs = null;
      s.phase = "placement";
      s.phaseAt = this.now;
      this.armDisconnectClocks();
    }
    return { ok: true };
  }
  leave(seat) {
    // Guest leaves before the battle: the host goes back to
    // recruiting instead of losing the room.
    if (this.s.phase === "placement" && seat === 1 && this.s.players[0]) {
      this.returnToWaiting();
      this.bump();
      return { ok: true };
    }
    this.s.phase = "closed";
    this.s.closeReason = "left:" + seat;
    this.bump();
    return { ok: true };
  }
  returnToWaiting() {
    this.s.players[1] = null;
    const host = this.s.players[0];
    if (host) { host.ready = false; host.rematch = false; }
    this.s.battle = null;
    this.s.phase = "waiting";
    this.s.phaseAt = this.now;
    this.s.closeReason = null;
    this.s.turnDeadline = null;
    this.s.turnRemainingMs = null;
    this.s.clocksFrozen = false;
  }

  // Advance timers. Returns true if state changed.
  tick() {
    const s = this.s;
    if (!s || s.phase === "closed") return false;
    let changed = false;
    // Disconnect grace outside battle: close (or return the host
    // to recruiting) after 54s. In battle there is no disconnect
    // forfeit any more: after 13s the remaining player's client
    // plays that side by CPU proxy, and the player may return and
    // take over from the current state at any time.
    const expired = [0, 1].filter((seat) => {
      const p = s.players[seat];
      return p && !p.connected && p.disconnectedAt !== null &&
        s.phase !== "battle" &&
        this.now - p.disconnectedAt > DISCONNECT_GRACE_MS &&
        // A finished room only closes for a disconnect that began
        // after the finish; a disconnect from during the battle
        // must not close the room (and kill rematch) right after
        // the result.
        !(s.phase === "finished" && p.disconnectedAt < s.phaseAt);
    }).sort((a, b) =>
      s.players[a].disconnectedAt - s.players[b].disconnectedAt);
    if (expired.length) {
      const seat = expired[0];
      if (s.phase === "placement" && seat === 1 && s.players[0]) {
        // Guest never came back: host returns to recruiting.
        this.returnToWaiting();
        changed = true;
      } else if (s.phase === "placement" || s.phase === "finished") {
        s.phase = "closed";
        s.closeReason = "disconnect:" + seat;
        changed = true;
      }
    }
    if (s.phase === "closed") { if (changed) this.bump(); return changed; }
    // Clock timeout: auto-pass if legal, else random 1 card (not a loss).
    if (s.phase === "battle" && s.battle && !s.battle.over &&
        s.turnDeadline !== null && this.now >= s.turnDeadline) {
      const seat = s.battle.current;
      const hand = s.battle.players[seat].hand;
      const cardIds = hand.length < 8 ? []
        : [hand[Math.floor(Math.random() * hand.length)].id];
      const r = this.playCards(seat, { cardIds, timeout: true });
      if (r.ok) changed = true;
    }
    // Phase TTLs.
    const ttl = s.phase === "waiting" ? WAITING_TTL_MS
      : s.phase === "placement" ? PLACEMENT_TTL_MS
      : s.phase === "finished" ? FINISHED_TTL_MS : null;
    if (ttl !== null && this.now - s.phaseAt > ttl) {
      s.phase = "closed";
      s.closeReason = "expired:" + s.phase;
      changed = true;
    }
    if (changed) this.bump();
    return changed;
  }
  // Next alarm timestamp, or null.
  nextAlarmAt() {
    const s = this.s;
    if (!s || s.phase === "closed") return null;
    const times = [];
    if (s.turnDeadline !== null) times.push(s.turnDeadline);
    for (const p of s.players) {
      if (!p || p.connected || p.disconnectedAt === null) continue;
      if (s.phase === "battle") {
        // Wake up when CPU proxy becomes available so the remaining
        // client receives the proxy hand and can move.
        const at = p.disconnectedAt + PROXY_AFTER_MS + 1;
        if (at > this.now) times.push(at);
      } else if (s.phase !== "waiting" &&
          !(s.phase === "finished" && p.disconnectedAt < s.phaseAt)) {
        times.push(p.disconnectedAt + DISCONNECT_GRACE_MS + 1);
      }
    }
    const ttl = s.phase === "waiting" ? WAITING_TTL_MS
      : s.phase === "placement" ? PLACEMENT_TTL_MS
      : s.phase === "finished" ? FINISHED_TTL_MS : null;
    if (ttl !== null) times.push(s.phaseAt + ttl + 1);
    return times.length ? Math.min(...times) : null;
  }

  // State as one seat may see it. Deck order is never included;
  // the opponent hand is included only for CPU proxy (see below).
  viewFor(seat) {
    const s = this.s;
    const view = {
      type: "state", version: s.version, serverNow: this.now,
      code: s.code, mode: s.mode, phase: s.phase, seat,
      closeReason: s.closeReason,
      players: s.players.map((p, i) => p ? {
        color: p.color, avatar: p.avatar, ready: p.ready,
        rematch: p.rematch, connected: p.connected,
        hasPlacement: !!p.order,
        disconnectedAt: !p.connected ? p.disconnectedAt : null,
        // Battle only: when CPU proxy for this player starts.
        proxyAt: s.phase === "battle" && !p.connected &&
            p.disconnectedAt !== null
          ? p.disconnectedAt + PROXY_AFTER_MS : null,
        proxyActive: this.proxyEligible(1 - i, i),
        disconnectDeadline: s.phase !== "battle" && !p.connected &&
            p.disconnectedAt !== null
          ? p.disconnectedAt + DISCONNECT_GRACE_MS : null,
      } : null),
      clocksFrozen: !!s.clocksFrozen,
      turnDeadline: s.turnDeadline,
      turnRemainingMs: s.turnRemainingMs,
      clocks: [0, 1].map((i) => ({
        remainingMs: this.clockRemainingMs(i),
        running: s.phase === "battle" && !!s.battle && !s.battle.over &&
          s.battle.current === i && s.turnDeadline !== null,
      })),
      // Own placement only (never the opponent's), so a shuffled
      // rematch deck can be adopted by the client.
      ownPlacement: s.players[seat] && s.players[seat].order
        ? { order: s.players[seat].order.slice(),
            jokerRole: s.players[seat].jokerRole }
        : null,
      battle: null,
    };
    const b = s.battle;
    if (b) {
      view.battle = {
        turn: b.turn, current: b.current, first: s.firstSeat,
        over: b.over, winner: b.winner, draw: b.draw,
        surrenderedBy: b.surrenderedBy,
        sharedDeckCount: s.mode === "mix" ? b.shared.length : null,
        sharedDiscard: s.mode === "mix" ? b.sharedDiscard.map(publicCard) : null,
        log: b.log,
        players: b.players.map((p, i) => ({
          ...statsOf(p), endure: p.endure, fullGuard: p.fullGuard,
          handCount: p.hand.length,
          deckCount: s.mode === "sep" ? p.deck.length : null,
          discard: s.mode === "sep" ? p.discard.map(publicCard) : null,
          // The proxy side's hand goes only to the remaining
          // connected player, only once proxy is eligible and it
          // is the proxy side's turn (accepted trade-off; the
          // client never renders it). Otherwise hands stay hidden.
          hand: i === seat ? p.hand.map(publicCard)
            : (b.current === i && this.proxyEligible(seat, i)
              ? p.hand.map(publicCard) : null),
        })),
      };
      if (b.over) {
        view.battle.replay = b.replay || null;
        view.battle.finalHands = b.players.map((p) => p.hand.map(publicCard));
        view.battle.placements = s.players.map((p) => ({
          order: p.order, jokerRole: p.jokerRole, color: p.color,
        }));
      }
    }
    return view;
  }
}
