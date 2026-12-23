import { test } from "node:test";
import assert from "node:assert/strict";
import { QueueCore, QUEUE_TTL_MS } from "../src/queue.js";
import { RoomCore } from "../src/room.js";
import {
  buildDeckCards, mkPlayer, drawCards, resolveEntries, applyPlay,
  validPlay, setG, setSeed, resetCardSeq, shuffleArr,
} from "../src/game.js";

test("queue pairs two waiting players and cleans up stale entries", () => {
  const q = new QueueCore(1_000);
  assert.deepEqual(q.join("a", "🎩"), { waiting: true, position: 1 });
  // Re-join refreshes instead of duplicating.
  assert.deepEqual(q.join("a", "🎩"), { waiting: true, position: 1 });
  assert.equal(q.size, 1);
  const r = q.join("b", "🦊");
  assert.equal(r.matched.length, 2);
  assert.equal(r.matched[0].id, "a");
  assert.equal(r.matched[1].id, "b");
  assert.equal(q.size, 0);
  // Cancel and TTL prune.
  q.join("c", "🙂");
  assert.equal(q.cancel("c"), true);
  assert.equal(q.size, 0);
  q.now = 2_000;
  q.join("d", "🙂");
  q.now = 2_000 + QUEUE_TTL_MS + 1;
  assert.deepEqual(q.prune(), ["d"]);
  assert.equal(q.size, 0);
});

const ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
function keyOf(c) {
  return (c.owner === "p1" ? 100 : 0) +
    (c.joker ? 4 : { "♥": 0, "♦": 1, "♠": 2, "♣": 3 }[c.suit]) * 14 +
    (c.rank || 0);
}

test("replay record re-simulates an online battle exactly", () => {
  let now = 5_000_000;
  const room = RoomCore.create(
    { code: "XYZ789", mode: "mix", hostColor: "black", avatar: "🎩", tokenHash: "h0" }, now);
  room.join({ avatar: "🦊", tokenHash: "h1" });
  room.setConnected(0, true);
  room.setConnected(1, true);
  room.handle(0, { type: "submit_placement", order: ORDER, jokerRole: 3 });
  room.handle(1, { type: "submit_placement", order: [...ORDER].reverse(), jokerRole: 5 });
  room.handle(0, { type: "ready" });
  room.handle(1, { type: "ready" });
  assert.equal(room.state.phase, "battle");
  // Replay must not leak before the battle ends.
  assert.equal(room.viewFor(0).battle.replay, undefined);
  // Play random legal single cards / passes until someone surrenders.
  for (let i = 0; i < 14 && room.state.phase === "battle"; i++) {
    const cur = room.state.battle.current;
    const hand = room.state.battle.players[cur].hand;
    const card = hand.find((c) => validPlay([c], hand.length));
    const r = room.handle(cur, {
      type: "play_cards",
      cardIds: card && i % 3 !== 2 ? [card.id] : [],
      jokerRoles: card && card.joker ? { [card.id]: 7 } : {},
    });
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  if (room.state.phase === "battle")
    room.handle(room.state.battle.current, { type: "surrender" });
  assert.equal(room.state.phase, "finished");
  const rec = room.viewFor(1).battle.replay;
  assert.ok(rec && rec.v === 1 && rec.a.length > 0);
  const finalBattle = room.state.battle;

  // Re-simulate from the record alone (mirrors the client replay).
  resetCardSeq(1);
  const colors = rec.c ? ["black", "red"] : ["red", "black"];
  const players = [0, 1].map((i) =>
    mkPlayer("p" + i, colors[i], rec.o[i], rec.j[i]));
  const battle = {
    mode: rec.m, turn: 1, current: rec.f, over: false,
    players, shared: [], sharedDiscard: [], log: [], youKey: "p0",
  };
  setSeed(rec.s);
  const decks = [0, 1].map((i) =>
    buildDeckCards(colors[i], rec.o[i], "p" + i, rec.j[i]));
  if (rec.m === "mix") battle.shared = shuffleArr(decks[0].concat(decks[1]));
  else { players[0].deck = decks[0]; players[1].deck = decks[1]; }
  setG(battle);
  for (let i = 0; i < 4; i++) { drawCards(players[0], 1); drawCards(players[1], 1); }
  players[1 - rec.f].buff += 4;
  players[1 - rec.f].endure = true;
  const beginTurn = () => {
    const p = players[battle.current];
    setG(battle);
    drawCards(p, 1);
    if (p.poison > 0) {
      const pd = Math.min(p.poison, Math.max(0, p.hp - 1));
      p.hp -= pd;
      p.poison = Math.max(0, p.poison - Math.ceil(p.poison / 3));
    }
  };
  beginTurn();
  for (const act of rec.a) {
    const actor = players[act[0]];
    const foe = players[1 - act[0]];
    if (act[4] >= 2) { battle.over = true; break; }
    const cards = act[1].map((k) => actor.hand.find((c) => keyOf(c) === k));
    assert.ok(cards.every(Boolean), "recorded card must be in hand");
    cards.forEach((c, i) => { if (c.joker && act[2][i]) c.jokerRole = act[2][i]; });
    const piles = battle.mode === "mix" ? [battle.sharedDiscard]
      : [players[0].discard, players[1].discard];
    const all = piles.flat();
    const picks = act[3].map((k) => all.find((c) => keyOf(c) === k)).filter(Boolean);
    battle.youKey = "p" + act[0];
    setG(battle);
    const resolved = resolveEntries(cards, actor.buff);
    resolved.revivePicks = picks;
    for (const c of cards) {
      actor.hand.splice(actor.hand.indexOf(c), 1);
      c.discardTurn = battle.turn;
      if (battle.mode === "mix") battle.sharedDiscard.push(c);
      else players[c.owner === "p0" ? 0 : 1].discard.push(c);
    }
    applyPlay(battle, actor, foe, cards, resolved);
    foe.endure = false;
    foe.fullGuard = false;
    if (players[0].hp <= 0 || players[1].hp <= 0) { battle.over = true; break; }
    battle.turn++;
    battle.current = 1 - act[0];
    beginTurn();
  }
  for (let i = 0; i < 2; i++) {
    assert.equal(players[i].hp, finalBattle.players[i].hp, "hp seat " + i);
    assert.equal(players[i].shield, finalBattle.players[i].shield);
    assert.equal(players[i].poison, finalBattle.players[i].poison);
    assert.equal(players[i].buff, finalBattle.players[i].buff);
    assert.deepEqual(players[i].hand.map(keyOf).sort((x, y) => x - y),
      finalBattle.players[i].hand.map(keyOf).sort((x, y) => x - y));
  }
});
