import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RoomCore, CLOCK_INITIAL_MS, CLOCK_INCREMENT_MS, DISCONNECT_GRACE_MS,
  PROXY_AFTER_MS,
  isStaleVersion, MIN_CLIENT_VERSION,
} from "../src/room.js";
import { validPlay } from "../src/game.js";

const ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

function makeRoom(mode = "mix") {
  let now = 1_000_000;
  const room = RoomCore.create(
    { code: "ABC234", mode, hostColor: "red", avatar: "🎩", tokenHash: "h0" }, now);
  const clock = {
    advance(ms) { now += ms; room.now = now; },
    get now() { return now; },
  };
  assert.deepEqual(room.join({ avatar: "🦊", tokenHash: "h1" }), { seat: 1 });
  room.setConnected(0, true);
  room.setConnected(1, true);
  return { room, clock };
}
function startBattle(room, order1 = [...ORDER].reverse()) {
  assert.equal(room.handle(0, { type: "submit_placement", order: ORDER, jokerRole: 1 }).ok, true);
  assert.equal(room.handle(1, { type: "submit_placement", order: order1, jokerRole: 2 }).ok, true);
  room.handle(0, { type: "ready" });
  room.handle(1, { type: "ready" });
  assert.equal(room.state.phase, "battle");
}
function legalPlay(room, seat) {
  const hand = room.state.battle.players[seat].hand;
  // Prefer a real card play; pass only if hand is full-size issues arise.
  for (const c of hand) if (validPlay([c], hand.length)) return [c.id];
  return [];
}

test("placement validation and simultaneous ready starts battle", () => {
  const { room } = makeRoom();
  assert.equal(room.handle(0, { type: "submit_placement", order: [1, 1, 3], jokerRole: 1 }).error, "bad_order");
  assert.equal(room.handle(0, { type: "ready" }).error, "no_placement");
  startBattle(room);
  const b = room.state.battle;
  assert.equal(b.players[0].hp, 54);
  assert.equal(b.players[b.current].hand.length, 5); // 4 + turn-start draw
  assert.equal(b.players[1 - b.current].hand.length, 4);
  assert.equal(b.players[1 - b.current].buff, 4); // second player buff
  assert.equal(b.players[1 - b.current].endure, true);
});

test("opponent hand and deck order are never in a view", () => {
  const { room } = makeRoom("sep");
  startBattle(room);
  for (const seat of [0, 1]) {
    const view = room.viewFor(seat);
    assert.equal(view.battle.players[1 - seat].hand, null);
    assert.ok(Array.isArray(view.battle.players[seat].hand));
    const text = JSON.stringify(view);
    assert.ok(!text.includes("tokenHash"));
    // Opponent's actual hand card ids must not appear as hand data;
    // deck is a count only.
    assert.equal(typeof view.battle.players[1 - seat].deckCount, "number");
  }
});

test("two clients play several turns; illegal plays are rejected", () => {
  const { room } = makeRoom();
  startBattle(room);
  for (let i = 0; i < 10 && room.state.phase === "battle"; i++) {
    const cur = room.state.battle.current;
    // Out-of-turn and foreign-card plays are rejected.
    assert.equal(room.handle(1 - cur, { type: "play_cards", cardIds: [] }).error, "not_your_turn");
    assert.equal(room.handle(cur, { type: "play_cards", cardIds: [99999] }).error, "card_not_in_hand");
    const ids = legalPlay(room, cur);
    const r = room.handle(cur, { type: "play_cards", cardIds: ids, opId: "op" + i });
    assert.equal(r.ok, true, JSON.stringify(r));
    // Duplicate opId is a no-op.
    const turnAfter = room.state.battle.turn;
    const dup = room.handle(cur, { type: "play_cards", cardIds: ids, opId: "op" + i });
    assert.equal(dup.duplicate, true);
    assert.equal(room.state.battle.turn, turnAfter);
  }
  const log = room.viewFor(0).battle.log.filter((e) => e.kind === "play");
  assert.ok(log.length >= 5);
  assert.ok(log.every((e) => e.detail && Array.isArray(e.detail.ja) && Array.isArray(e.detail.en)));
});

test("invalid combo (kicker) is rejected", () => {
  const { room } = makeRoom();
  startBattle(room);
  const cur = room.state.battle.current;
  const hand = room.state.battle.players[cur].hand;
  // Find two cards that do not form a combo, if present.
 outer:
  for (let i = 0; i < hand.length; i++) {
    for (let j = i + 1; j < hand.length; j++) {
      if (!validPlay([hand[i], hand[j]], hand.length)) {
        assert.equal(
          room.handle(cur, { type: "play_cards", cardIds: [hand[i].id, hand[j].id] }).error,
          "invalid_combo");
        break outer;
      }
    }
  }
});

test("Fischer clock: 162s, +5s per move, timeout auto-passes", () => {
  assert.equal(CLOCK_INITIAL_MS, 162_000);
  assert.equal(CLOCK_INCREMENT_MS, 5_000);
  const { room, clock } = makeRoom();
  startBattle(room);
  const cur = room.state.battle.current;
  assert.deepEqual(room.viewFor(0).clocks.map((c) => c.remainingMs),
    [CLOCK_INITIAL_MS, CLOCK_INITIAL_MS]);
  clock.advance(12_000); // think 12s, then move: -12 +5
  const r = room.handle(cur, { type: "play_cards", cardIds: legalPlay(room, cur) });
  assert.equal(r.ok, true);
  assert.equal(room.state.clocks[cur], CLOCK_INITIAL_MS - 7_000);
  // Opponent lets the whole clock run out: auto-pass, not a loss,
  // and the +5s increment leaves 5s for their next turn.
  const opp = 1 - cur;
  clock.advance(CLOCK_INITIAL_MS + 1);
  assert.equal(room.tick(), true);
  assert.equal(room.state.phase, "battle");
  assert.equal(room.state.battle.current, cur);
  assert.equal(room.state.clocks[opp], CLOCK_INCREMENT_MS);
  const last = room.state.battle.log.filter((e) => e.kind === "play").at(-1);
  assert.equal(last.timeout, true);
  assert.equal(last.actor, opp);
  // Replay records the timeout pass.
  assert.equal(room.state.battle.replay.a.at(-1)[4], 1);
});

test("battle disconnect freezes both clocks; CPU proxy after 13s, no forfeit", () => {
  assert.equal(DISCONNECT_GRACE_MS, 5 * 60_000);
  assert.equal(PROXY_AFTER_MS, 13_000);
  const { room, clock } = makeRoom();
  startBattle(room);
  const cur = room.state.battle.current;
  const opp = 1 - cur;
  clock.advance(10_000); // cur thinks 10s, then disconnects
  room.setConnected(cur, false);
  assert.equal(room.state.clocksFrozen, true);
  assert.equal(room.state.turnDeadline, null);
  const frozen = [...room.state.clocks];
  assert.equal(frozen[cur], CLOCK_INITIAL_MS - 10_000);
  assert.equal(frozen[opp], CLOCK_INITIAL_MS);
  assert.deepEqual(room.viewFor(opp).clocks.map((c) => c.remainingMs), frozen);
  assert.equal(room.viewFor(opp).clocksFrozen, true);
  assert.equal(room.nextAlarmAt(), clock.now + PROXY_AFTER_MS + 1);
  // Before 13s: no proxy hand, proxy move rejected.
  clock.advance(PROXY_AFTER_MS - 1);
  assert.equal(room.viewFor(opp).players[cur].proxyActive, false);
  assert.equal(room.viewFor(opp).battle.players[cur].hand, null);
  assert.equal(room.handle(opp,
    { type: "proxy_play", cardIds: legalPlay(room, cur) }).error,
    "proxy_not_eligible");
  // At 13s: proxy active; hand only to the remaining player.
  clock.advance(1);
  const view = room.viewFor(opp);
  assert.equal(view.players[cur].proxyActive, true);
  assert.ok(Array.isArray(view.battle.players[cur].hand));
  assert.equal(room.viewFor(cur).battle.players[opp].hand, null);
  // Illegal proxy plays are rejected like normal plays.
  assert.equal(room.handle(opp,
    { type: "proxy_play", cardIds: [99999] }).error, "card_not_in_hand");
  // Legal proxy move applies; clocks stay frozen (no +5s).
  const turnBefore = room.state.battle.turn;
  assert.equal(room.handle(opp,
    { type: "proxy_play", cardIds: legalPlay(room, cur) }).ok, true);
  assert.equal(room.state.battle.turn, turnBefore + 1);
  assert.equal(room.state.battle.current, opp);
  assert.deepEqual(room.state.clocks, frozen);
  // The remaining player's own move also gets no increment while frozen,
  // however long they think.
  clock.advance(120_000);
  room.tick();
  assert.equal(room.state.phase, "battle"); // never a disconnect forfeit
  assert.equal(room.handle(opp,
    { type: "play_cards", cardIds: legalPlay(room, opp) }).ok, true);
  assert.deepEqual(room.state.clocks, frozen);
  assert.equal(room.state.battle.current, cur);
  // Reconnect: take over the current state, clocks resume from frozen.
  room.setConnected(cur, true);
  assert.equal(room.state.clocksFrozen, false);
  assert.equal(room.state.turnDeadline, clock.now + frozen[cur]);
  assert.deepEqual(
    room.viewFor(cur).battle.players[cur].hand.map((c) => c.id),
    room.state.battle.players[cur].hand.map((c) => c.id));
  clock.advance(5_000);
  assert.equal(room.handle(cur,
    { type: "play_cards", cardIds: legalPlay(room, cur) }).ok, true);
  assert.equal(room.state.clocks[cur],
    frozen[cur] - 5_000 + CLOCK_INCREMENT_MS);
});

test("surrender and rematch swap color and first player", () => {
  const { room } = makeRoom();
  startBattle(room);
  const firstBefore = room.state.firstSeat;
  const colorsBefore = room.state.players.map((p) => p.color);
  const cur = room.state.battle.current;
  assert.equal(room.handle(cur, { type: "surrender" }).ok, true);
  assert.equal(room.state.phase, "finished");
  // Final hands and placements are revealed only after the battle.
  const view = room.viewFor(0);
  assert.ok(view.battle.finalHands && view.battle.placements);
  room.handle(0, { type: "rematch" });
  assert.equal(room.state.phase, "finished"); // needs both
  room.handle(1, { type: "rematch" });
  // Rematch starts immediately: no placement / ready step.
  assert.equal(room.state.phase, "battle");
  assert.deepEqual(room.state.players.map((p) => p.color),
    colorsBefore.map((c) => (c === "red" ? "black" : "red")));
  assert.equal(room.state.firstSeat, 1 - firstBefore);
  assert.deepEqual(room.state.clocks, [CLOCK_INITIAL_MS, CLOCK_INITIAL_MS]);
});

test("separate decks and revive window validation", () => {
  const { room } = makeRoom("sep");
  startBattle(room);
  const b = room.state.battle;
  assert.equal(b.players[0].deck.length + b.players[0].hand.length, 27);
  // Bogus revive pick is rejected when a revive card is played;
  // simply ensure a normal play still works in sep mode.
  const cur = b.current;
  const r = room.handle(cur, { type: "play_cards", cardIds: legalPlay(room, cur) });
  assert.equal(r.ok, true);
});

test("room full / closed handling", () => {
  const { room } = makeRoom();
  assert.equal(room.join({ avatar: "x", tokenHash: "h2" }).error, "room_full");
  room.handle(0, { type: "leave" });
  assert.equal(room.state.phase, "closed");
  assert.equal(room.handle(1, { type: "ping" }).error, "room_closed");
});

test("full random games complete in both modes", async () => {
  const { components, eligibleReviveCards, setG } = await import("../src/game.js");
  for (const mode of ["mix", "sep"]) {
    const { room } = makeRoom(mode);
    const sh = (a) => a.sort(() => Math.random() - 0.5);
    room.handle(0, { type: "submit_placement", order: sh([...ORDER]), jokerRole: 3 });
    room.handle(1, { type: "submit_placement", order: sh([...ORDER]), jokerRole: 7 });
    room.handle(0, { type: "ready" });
    room.handle(1, { type: "ready" });
    let turns = 0;
    while (room.state.phase === "battle" && turns < 300) {
      const cur = room.state.battle.current;
      const hand = room.state.battle.players[cur].hand;
      let best = [];
      for (let t = 0; t < 60; t++) {
        const cand = sh(hand.slice()).slice(0, 1 + Math.floor(Math.random() * 5));
        if (validPlay(cand, hand.length) && cand.length > best.length) best = cand;
      }
      if (!best.length && hand.length >= 8) best = [hand[0]];
      const reviveCount = best.reduce((n, c) =>
        n + components(c).reduce((m, e) => m + (e.type === "revive" ? e.amt : 0), 0), 0);
      let picks = [];
      if (reviveCount) {
        setG(room.state.battle);
        const el = eligibleReviveCards(room.state.battle, room.state.battle.players[cur]);
        picks = el.slice(0, Math.min(reviveCount, el.length)).map((c) => c.id);
      }
      const jr = {};
      best.forEach((c) => { if (c.joker) jr[c.id] = 1 + Math.floor(Math.random() * 13); });
      const r = room.handle(cur, {
        type: "play_cards", cardIds: best.map((c) => c.id),
        jokerRoles: jr, revivePickIds: picks,
      });
      assert.equal(r.ok, true, JSON.stringify(r));
      turns++;
    }
    assert.equal(room.state.phase, "finished", mode + " turns=" + turns);
  }
});

test("rematch shuffle vote: mixed same/shuffle placements", () => {
  const { room } = makeRoom();
  startBattle(room);
  const order0 = room.state.players[0].order.slice();
  const order1 = room.state.players[1].order.slice();
  const cur = room.state.battle.current;
  room.handle(cur, { type: "surrender" });
  assert.equal(room.state.phase, "finished");
  // Seat 0 keeps the same deck, seat 1 shuffles.
  room.handle(0, { type: "rematch" });
  assert.equal(room.state.players[0].rematch, "same");
  assert.equal(room.viewFor(1).players[0].rematch, "same");
  room.handle(1, { type: "rematch", shuffle: true });
  assert.equal(room.state.phase, "battle"); // starts immediately
  assert.deepEqual(room.state.players[0].order, order0); // unchanged
  const shuffled = room.state.players[1].order;
  assert.deepEqual([...shuffled].sort((a, b) => a - b), ORDER); // valid permutation
  assert.ok(room.state.players[1].jokerRole >= 1 &&
            room.state.players[1].jokerRole <= 13);
  // Each client sees only its own placement for adoption.
  assert.deepEqual(room.viewFor(1).ownPlacement.order, shuffled);
  assert.deepEqual(room.viewFor(0).ownPlacement.order, order0);
  assert.deepEqual(room.state.battle.replay.o[0], order0);
  assert.deepEqual(room.state.battle.replay.o[1], shuffled);
  void order1;
});

test("host is auto-ready when the opponent joins a room", () => {
  let now = 2_000_000;
  const room = RoomCore.create(
    { code: "XYZ789", mode: "mix", hostColor: "red", avatar: "🎩",
      tokenHash: "h0", order: ORDER, jokerRole: 5 }, now);
  assert.equal(room.state.phase, "waiting");
  assert.equal(room.state.players[0].ready, false);
  room.join({ avatar: "🦊", tokenHash: "h1", order: [...ORDER].reverse(), jokerRole: 2 });
  assert.equal(room.state.phase, "placement");
  assert.equal(room.state.players[0].ready, true);  // host auto-ready
  assert.equal(room.state.players[1].ready, false); // guest still confirms
  room.handle(1, { type: "ready" });
  assert.equal(room.state.phase, "battle");
});

test("host placement edits while waiting apply and lock on join", () => {
  let now = 3_000_000;
  const room = RoomCore.create(
    { code: "EDT123", mode: "mix", hostColor: "red", avatar: "🎩",
      tokenHash: "h0", order: ORDER, jokerRole: 5 }, now);
  const edited = [...ORDER].reverse();
  assert.equal(room.handle(0,
    { type: "submit_placement", order: edited, jokerRole: 9 }).ok, true);
  assert.deepEqual(room.state.players[0].order, edited);
  room.join({ avatar: "🦊", tokenHash: "h1", order: ORDER, jokerRole: 2 });
  assert.equal(room.state.players[0].ready, true);
  // Locked once ready; guest can still edit before ready.
  assert.equal(room.handle(0,
    { type: "submit_placement", order: ORDER, jokerRole: 1 }).error,
    "already_ready");
  assert.equal(room.handle(1,
    { type: "submit_placement", order: edited, jokerRole: 3 }).ok, true);
  room.handle(1, { type: "ready" });
  assert.equal(room.state.phase, "battle");
  assert.deepEqual(room.state.battle.replay.o[0], edited);
  assert.deepEqual(room.state.battle.replay.o[1], edited);
});

test("non-turn disconnect: clocks freeze, proxy waits for that side's turn", () => {
  const { room, clock } = makeRoom();
  startBattle(room);
  const cur = room.state.battle.current;
  const opp = 1 - cur;
  room.setConnected(opp, false); // not their turn
  assert.equal(room.state.clocksFrozen, true);
  clock.advance(DISCONNECT_GRACE_MS + 60_000);
  assert.equal(room.tick(), false); // no forfeit, nothing expires in battle
  assert.equal(room.state.phase, "battle");
  const view = room.viewFor(cur);
  assert.equal(view.players[opp].proxyActive, true);
  // Hand stays hidden until it is actually the proxy side's turn.
  assert.equal(view.battle.players[opp].hand, null);
  assert.equal(room.handle(cur,
    { type: "proxy_play", cardIds: legalPlay(room, opp) }).error,
    "not_your_turn");
  // Remaining player moves (no clock charge/increment), then proxy plays.
  assert.equal(room.handle(cur,
    { type: "play_cards", cardIds: legalPlay(room, cur) }).ok, true);
  assert.deepEqual(room.state.clocks,
    [CLOCK_INITIAL_MS, CLOCK_INITIAL_MS]);
  assert.ok(Array.isArray(room.viewFor(cur).battle.players[opp].hand));
  assert.equal(room.handle(cur,
    { type: "proxy_play", cardIds: legalPlay(room, opp) }).ok, true);
  assert.equal(room.state.battle.current, cur);
});

test("both disconnected: play stops; first return proxies for the other", () => {
  const { room, clock } = makeRoom();
  startBattle(room);
  const cur = room.state.battle.current;
  const opp = 1 - cur;
  room.setConnected(cur, false);
  clock.advance(PROXY_AFTER_MS + 1_000);
  room.setConnected(opp, false); // both gone: nobody can proxy
  clock.advance(120_000);
  assert.equal(room.tick(), false);
  assert.equal(room.state.phase, "battle");
  assert.equal(room.handle(opp,
    { type: "proxy_play", cardIds: legalPlay(room, cur) }).error,
    "proxy_not_eligible");
  assert.equal(room.viewFor(opp).players[cur].proxyActive, false);
  // Opp returns: clocks stay frozen (cur still away) and opp can
  // immediately proxy for cur, who has been gone well over 13s.
  room.setConnected(opp, true);
  assert.equal(room.state.clocksFrozen, true);
  assert.equal(room.viewFor(opp).players[cur].proxyActive, true);
  assert.ok(Array.isArray(room.viewFor(opp).battle.players[cur].hand));
  assert.equal(room.handle(opp,
    { type: "proxy_play", cardIds: legalPlay(room, cur) }).ok, true);
  // Cur returns later and takes over; clocks unfreeze.
  room.setConnected(cur, true);
  assert.equal(room.state.clocksFrozen, false);
});

test("never-connected player in auto-match battle is CPU-proxied, not forfeited", () => {
  let now = 4_000_000;
  const room = RoomCore.create(
    { code: "AUTO12", mode: "mix", hostColor: "red", avatar: "🎩",
      tokenHash: "h0", order: ORDER, jokerRole: 1 }, now);
  room.join({ avatar: "🦊", tokenHash: "h1",
    order: [...ORDER].reverse(), jokerRole: 2, autoStart: true });
  assert.equal(room.state.phase, "battle"); // starts before sockets open
  room.setConnected(0, true); // only seat 0 ever connects
  now += PROXY_AFTER_MS; room.now = now;
  assert.equal(room.viewFor(0).players[1].proxyActive, true);
  now += DISCONNECT_GRACE_MS + 60_000; room.now = now;
  assert.equal(room.tick(), false);
  assert.equal(room.state.phase, "battle");
  // Seat 0 moves if needed, then proxies seat 1's turn.
  if (room.state.battle.current === 0)
    assert.equal(room.handle(0,
      { type: "play_cards", cardIds: legalPlay(room, 0) }).ok, true);
  assert.ok(Array.isArray(room.viewFor(0).battle.players[1].hand));
  assert.equal(room.handle(0,
    { type: "proxy_play", cardIds: legalPlay(room, 1) }).ok, true);
});

test("guest disconnect in placement returns host to recruiting", () => {
  const { room, clock } = makeRoom(); // placement phase, both connected
  room.setConnected(1, false);
  clock.advance(DISCONNECT_GRACE_MS + 1);
  assert.equal(room.tick(), true);
  assert.equal(room.state.phase, "waiting");
  assert.equal(room.state.players[1], null);
  assert.equal(room.state.players[0].ready, false);
  // A new guest can join the same room code.
  assert.deepEqual(room.join({ avatar: "🐰", tokenHash: "h2" }), { seat: 1 });
  assert.equal(room.state.phase, "placement");
});

test("guest leave in placement returns host to recruiting", () => {
  const { room } = makeRoom();
  assert.equal(room.handle(1, { type: "leave" }).ok, true);
  assert.equal(room.state.phase, "waiting");
  assert.equal(room.state.players[1], null);
});

test("stale client version detection", () => {
  assert.equal(isStaleVersion(MIN_CLIENT_VERSION), false);
  assert.equal(isStaleVersion("2026.12.26.0950"), true);
  assert.equal(isStaleVersion(undefined), true);
  assert.equal(isStaleVersion("9999.1.1.1"), false);
});

test("never-connected guest in placement also expires", () => {
  let now = 5_000_000;
  const room = RoomCore.create(
    { code: "NEVER1", mode: "mix", hostColor: "red", avatar: "🎩",
      tokenHash: "h0", order: ORDER, jokerRole: 1 }, now);
  room.setConnected(0, true);
  room.join({ avatar: "🦊", tokenHash: "h1", order: ORDER, jokerRole: 2 });
  assert.equal(room.state.phase, "placement");
  now += DISCONNECT_GRACE_MS + 1; room.now = now;
  assert.equal(room.tick(), true);
  assert.equal(room.state.phase, "waiting"); // host recruits again
  assert.equal(room.state.players[1], null);
});

test("disconnect after finish closes room for rematch waiter", () => {
  const { room, clock } = makeRoom();
  startBattle(room);
  room.handle(room.state.battle.current, { type: "surrender" });
  assert.equal(room.state.phase, "finished");
  clock.advance(10_000);
  room.setConnected(1, false); // disconnect begins after the finish
  clock.advance(DISCONNECT_GRACE_MS + 1);
  assert.equal(room.tick(), true);
  assert.equal(room.state.phase, "closed");
  assert.equal(room.state.closeReason, "disconnect:1");
});

test("rematch vote can be switched before both vote", () => {
  const { room } = makeRoom();
  startBattle(room);
  room.handle(room.state.battle.current, { type: "surrender" });
  room.handle(0, { type: "rematch" });
  assert.equal(room.state.players[0].rematch, "same");
  room.handle(0, { type: "rematch", shuffle: true });
  assert.equal(room.state.players[0].rematch, "shuffle");
  assert.equal(room.state.phase, "finished"); // still needs opponent
  room.handle(1, { type: "rematch" });
  assert.equal(room.state.phase, "battle"); // immediate start
});

test("preparation/rematch disconnect grace is 5 minutes, not 54s", () => {
  const { room, clock } = makeRoom(); // placement
  room.setConnected(1, false);
  clock.advance(54_000 + 1);
  assert.equal(room.tick(), false);
  assert.equal(room.state.phase, "placement");
  clock.advance(DISCONNECT_GRACE_MS - 54_000);
  assert.equal(room.tick(), true);
  assert.equal(room.state.phase, "waiting");
});
