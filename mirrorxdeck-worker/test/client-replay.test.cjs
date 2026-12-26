// Headless client test: stub DOM, load the game script, play a CPU
// battle by driving doPlay directly, then verify replay encode/
// decode + re-simulation reproduces the final state.
const fs = require("fs");
const path = require("path");
const { test } = require("node:test");
const vm = require("vm");
const assert = require("assert");

function makeEl(depth) { depth = depth || 0;
  const el = {
    style: {}, children: depth < 2 ? [makeEl(depth+1), makeEl(depth+1), makeEl(depth+1), makeEl(depth+1)] : [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    dataset: {}, value: "", textContent: "", innerHTML: "", className: "",
    disabled: false, scrollTop: 0, scrollHeight: 0, clientHeight: 0,
    appendChild(c) { this.children.push(c); return c; },
    remove() {}, click() {}, focus() {}, select() {},
    setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, querySelector() { return makeEl(); },
    querySelectorAll() { return []; }, closest() { return null; },
  };
  return el;
}
const elements = {};
const sandbox = {
  console, btoa, atob, setTimeout, clearTimeout, setInterval, clearInterval,
  TextEncoder, TextDecoder, Blob, Response, CompressionStream, DecompressionStream,
  URL, navigator: {}, history: { replaceState() {} },
  location: { search: "", hash: "", href: "https://mirrorxdeck.pages.dev/",
    origin: "https://mirrorxdeck.pages.dev", pathname: "/" },
  localStorage: { _m: {}, getItem(k) { return this._m[k] ?? null; },
    setItem(k, v) { this._m[k] = String(v); }, removeItem(k) { delete this._m[k]; } },
  document: {
    getElementById(id) { if (!sandbox.__loaded && id === "setup") return null; return elements[id] ??= makeEl(); },
    createElement() { return makeEl(); },
    querySelectorAll() { return []; },
    addEventListener() {},
    body: makeEl(), documentElement: makeEl(),
  },
  module: { exports: {} },
};
sandbox.window = sandbox; sandbox.scrollTo = () => {}; sandbox.open = () => null;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
const html = fs.readFileSync(path.join(__dirname, "../../mirrorxdeck/index.html"), "utf8");
const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
vm.runInContext(script, sandbox);
sandbox.__loaded = true;
const api = sandbox.module.exports;
assert.ok(api.replayEncode && api.replaySimulate, "replay exports");

// Drive internals through a small injected driver.
const driver = `
;(async () => {
  // Simulate a CPU battle recording: replicate startBattle's record
  // setup, then play legal single cards via doPlay.
  setup.mode = "mix"; setup.color = "red"; setup.modeRandom = false;
  setup.colorRandom = false;
  startBattle(false);
  if (G.cpuTimer) { clearTimeout(G.cpuTimer); G.cpuTimer = null; }
  let guard = 0;
  while (!G.over && guard++ < 60) {
    const actor = G.current;
    const card = actor.hand.find(c => validPlay([c], actor.hand.length));
    const cards = card && guard % 3 !== 2 ? [card] : [];
    if (cards.length && cards[0].joker) cards[0].jokerRole = 7;
    doPlay(actor, cards, []);
    if (G.cpuTimer) { clearTimeout(G.cpuTimer); G.cpuTimer = null; }
    G.busy = false;
  }
  if (!G.over) { recordAction(G.you, [], [], 2); G.over = true; G.result = "lose"; }
  const data = G.replayData;
  const finalHp = [G.you.hp, G.cpu.hp];
  const finalHands = [G.you.hand.map(cardKey).sort((a,b)=>a-b),
                      G.cpu.hand.map(cardKey).sort((a,b)=>a-b)];
  const enc = await replayEncode(data);
  const dec = await replayDecode(enc);
  const snapshots = replaySimulate(dec);
  const last = snapshots[snapshots.length - 1];
  return { encLen: enc.length, actions: data.a.length,
    snapshots: snapshots.length, finalHp,
    replayHp: [last.you.hp, last.cpu.hp],
    handsMatch: JSON.stringify(finalHands) === JSON.stringify(
      [last.you.hand.map(cardKey).sort((a,b)=>a-b),
       last.cpu.hand.map(cardKey).sort((a,b)=>a-b)]),
    buffMatch: last.you.buff === G.you.buff && last.cpu.buff === G.cpu.buff };
})()`;
test("client replay encode/decode + re-simulation", async () => {
  const r = await vm.runInContext(driver, sandbox);
  console.log(r);
  assert.ok(r.actions > 5);
  assert.equal(r.snapshots, r.actions + 1);
  assert.deepEqual(r.replayHp, r.finalHp);
  assert.ok(r.handsMatch && r.buffMatch);
  console.log("CLIENT_REPLAY_OK url_param_chars=" + r.encLen);
});

// Same-screen replay contexts, CPU proxy blindness/level, and the
// online display rows (room header options, rematch notice).
const driver2 = `
;(async () => {
  lang = "ja";
  const out = {};
  // Share hashtag spacing.
  out.share = shareHeaderText();
  // Room header: waiting keeps copy+meta, preparation drops copy,
  // battle bar drops copy+meta.
  ONLINE.active = true; ONLINE.code = "ABC234"; ONLINE.seat = 0;
  const v0 = { mode: "mix", phase: "waiting",
    players: [{ color: "red", connected: true },
              { color: "black", connected: true }] };
  out.headerWaiting = roomHeaderHTML(v0, v0.players[0]);
  out.headerPrep = roomHeaderHTML(v0, v0.players[0], { copy: false });
  out.headerBattle = roomHeaderHTML(v0, v0.players[0],
    { copy: false, meta: false });
  // Battle bar: finished + opponent shuffle-rematch wish.
  ONLINE.view = { code: "ABC234", mode: "mix", phase: "finished",
    seat: 0, serverNow: Date.now(),
    players: [{ color: "red", connected: true, rematch: false },
              { color: "black", connected: true, rematch: "shuffle",
                avatar: "🦊" }],
    clocks: [{ remainingMs: 162000, running: false },
             { remainingMs: 150000, running: false }],
    battle: { turn: 9, current: 0, over: true, log: [] } };
  ONLINE.ws = { readyState: 1 };
  onlineUpdateBattleBar();
  out.barHeader = document.getElementById("onlineBattleBar").innerHTML;
  out.barSpot = document.getElementById("onlineClockSpot").innerHTML;
  // Online replay result modal first row.
  G = { replay: true, over: true, surrendered: false, result: "win",
        turn: 9, mode: "mix", endDeckSaved: { you: false, cpu: false },
        you: mkPlayer("you", "red", setup.order, 1),
        cpu: mkPlayer("cpu", "black", setup.order, 1) };
  REPLAY.active = true; REPLAY.context = "online";
  openEndModal();
  out.onlineReplayModal =
    document.getElementById("modalBox").innerHTML;
  // Online replay loss says 相手の勝ち, never CPUの勝ち; a shared
  // online replay (no room connection) does too, while a CPU
  // replay still says CPUの勝ち.
  G.result = "lose"; G.onlineReplay = true; G.detail = [];
  openEndModal();
  out.onlineReplayLoseModal =
    document.getElementById("modalBox").innerHTML;
  // Detail log inside a replay has no replay button.
  openDetail(true);
  out.detailInReplay =
    document.getElementById("modalBox").innerHTML;
  ONLINE.active = false; REPLAY.context = null;
  openEndModal();
  out.sharedOnlineLoseModal =
    document.getElementById("modalBox").innerHTML;
  G.onlineReplay = false;
  openEndModal();
  out.cpuReplayLoseModal =
    document.getElementById("modalBox").innerHTML;
  // 配置に戻る from an online replay leaves the room and lands on
  // the placement screen, not back on the result.
  ONLINE.active = true; ONLINE.code = "ABC234"; ONLINE.seat = 0;
  ONLINE.token = "tok"; ONLINE.view = { phase: "finished" };
  let leaveSent = 0;
  ONLINE.ws = { readyState: 1, send() { leaveSent++; }, close() {} };
  REPLAY.active = true; REPLAY.context = "online";
  const realRenderSetup1 = renderSetup;
  renderSetup = function() {};
  backToSetup();
  renderSetup = realRenderSetup1;
  out.replayBackSetup = { leaveSent, onlineActive: ONLINE.active,
    replayActive: REPLAY.active,
    battleDisplay: document.getElementById("battle").style.display,
    setupDisplay: document.getElementById("setup").style.display };
  REPLAY.active = false; REPLAY.context = null;
  ONLINE.active = false; ONLINE.view = null; ONLINE.ws = null;
  // Queue-waiting CPU replay stays on this screen, queue intact.
  setup.mode = "mix"; setup.color = "red";
  setup.modeRandom = false; setup.colorRandom = false;
  startBattle(false);
  if (G.cpuTimer) { clearTimeout(G.cpuTimer); G.cpuTimer = null; }
  const underlying = G;
  G.over = true; G.result = "win"; G.busy = false;
  QUEUE.active = true; QUEUE.cpuWait = true;
  const hrefBefore = location.href;
  openReplay();
  out.queueReplay = { active: REPLAY.active, context: REPLAY.context,
    queueActive: QUEUE.active, cpuWait: QUEUE.cpuWait,
    hrefSame: location.href === hrefBefore,
    isReplayBoard: G !== underlying && !!G.replay };
  replayReturn();
  out.queueReturn = { restored: G === underlying,
    replayActive: REPLAY.active, queueActive: QUEUE.active };
  QUEUE.active = false; QUEUE.cpuWait = false;
  // CPU proxy: blind to the remaining player's hand, normal level
  // even when the setting is hard.
  setup.cpuLevel = "hard";
  const proxyHand = [
    { id: 11, rank: 10, suit: "♠", owner: "p1", joker: false,
      role: 1, sevenMain: false, jokerRole: 0 },
    { id: 12, rank: 10, suit: "♣", owner: "p1", joker: false,
      role: 2, sevenMain: false, jokerRole: 0 },
    { id: 13, rank: 3, suit: "♠", owner: "p1", joker: false,
      role: 3, sevenMain: false, jokerRole: 0 },
    { id: 14, rank: 5, suit: "♣", owner: "p1", joker: false,
      role: 4, sevenMain: false, jokerRole: 0 },
  ];
  const view = { code: "ABC234", mode: "sep", phase: "battle", seat: 0,
    players: [{ color: "red", connected: true },
              { color: "black", connected: false, proxyActive: true,
                disconnectedAt: 1 }],
    battle: { turn: 5, current: 1, over: false, log: [1, 2, 3],
      sharedDeckCount: null, sharedDiscard: null,
      players: [
        { hp: 40, shield: 2, poison: 0, buff: 0, endure: false,
          fullGuard: false, handCount: 6, deckCount: 15,
          discard: [],
          hand: [{ id: 901 }, { id: 902 }] },
        { hp: 35, shield: 0, poison: 1, buff: 3, endure: false,
          fullGuard: false, handCount: 4, deckCount: 16,
          discard: [], hand: proxyHand } ] } };
  const levels = [], foeHands = [];
  const realEstimate = estimatePlay;
  estimatePlay = function(actor, foe, cards, lv) {
    levels.push(lv);
    foeHands.push(foe.hand.map(c => [c.id, c.rank]));
    return realEstimate(actor, foe, cards, lv);
  };
  const gBefore = G;
  let move;
  try { move = chooseOnlineProxyMove(view); }
  finally { estimatePlay = realEstimate; }
  out.proxy = { move, levels: [...new Set(levels)],
    foeHandSample: foeHands[0], gRestored: G === gBefore,
    proxyIds: proxyHand.map(c => c.id) };
  // Rematch: result modal closes at battle start and the shown key
  // resets, so a rematch ending on the same turn count still shows
  // its result modal.
  const bp = () => ({ hp: 30, shield: 0, poison: 0, buff: 0,
    endure: false, fullGuard: false, handCount: 4, deckCount: 20,
    discard: [], hand: [] });
  const mkView = (phase, over) => ({ code: "ABC234", mode: "mix",
    phase, seat: 0, serverNow: Date.now(),
    players: [{ color: "red", connected: true, rematch: false },
              { color: "black", connected: true, rematch: false,
                avatar: "🦊" }],
    clocks: [{ remainingMs: 162000, running: false },
             { remainingMs: 162000, running: false }],
    battle: { turn: 9, current: 0, over, draw: false, winner: 0,
      log: [], sharedDeckCount: 0, sharedDiscard: [],
      players: [bp(), bp()] } });
  ONLINE.active = true; ONLINE.code = "ABC234"; ONLINE.seat = 0;
  ONLINE.ws = { readyState: 1 }; ONLINE.view = mkView("finished", true);
  ONLINE.endModalShownFor = "ABC234-9-over";
  openModal('<div class="endpanel">result</div>');
  onlineOnState(mkView("battle", false));
  out.rematchStart = {
    modalClosed: document.getElementById("modalBg").className
      .indexOf("open") < 0,
    keyReset: ONLINE.endModalShownFor === null };
  onlineOnState(mkView("finished", true));
  out.rematchEndShownFlag = G.endModalShown;
  openEndModal();
  out.rematchEndModal = document.getElementById("modalBox").innerHTML
    .includes("色/先手交代で再戦");
  closeModal();
  ONLINE.active = false; ONLINE.view = null; ONLINE.ws = null;
  // Modal close while connecting (view null) ends waiting.
  ONLINE.active = true; ONLINE.view = null; ONLINE.code = "ABC234";
  let left = 0;
  const realLeave = onlineLeave, realRenderSetup = renderSetup;
  onlineLeave = function() { left++; ONLINE.active = false; };
  renderSetup = function() {};
  globalThis.confirm = () => true;
  onlineModalClose();
  onlineLeave = realLeave; renderSetup = realRenderSetup;
  out.connectingCloseLeft = left;
  return out;
})()`;
test("same-screen replay, proxy blindness, online display rows", async () => {
  const r = await vm.runInContext(driver2, sandbox);
  assert.ok(r.share.includes("『 #ミラクデク 』"), r.share);
  assert.ok(r.headerWaiting.includes("コピー"));
  assert.ok(!r.headerPrep.includes("コピー"));
  assert.ok(r.headerPrep.includes("混合山札"));
  assert.ok(!r.headerBattle.includes("コピー"));
  assert.ok(!r.headerBattle.includes("混合山札"));
  assert.ok(r.headerBattle.includes("ABC234"));
  assert.ok(!r.barHeader.includes("コピー"), r.barHeader);
  assert.ok(r.barSpot.includes("相手が再戦希望（シャッフル）"), r.barSpot);
  assert.ok(r.onlineReplayModal.includes("対戦結果に戻る"));
  assert.ok(r.onlineReplayModal.includes("配置に戻る"));
  assert.ok(!r.onlineReplayModal.includes("シャッフルで再戦"));
  assert.ok(r.onlineReplayLoseModal.includes("相手の勝ち"),
    r.onlineReplayLoseModal);
  assert.ok(!r.onlineReplayLoseModal.includes("CPUの勝ち"));
  assert.ok(r.sharedOnlineLoseModal.includes("相手の勝ち"),
    r.sharedOnlineLoseModal);
  assert.ok(!r.sharedOnlineLoseModal.includes("CPUの勝ち"));
  assert.ok(r.cpuReplayLoseModal.includes("CPUの勝ち"),
    r.cpuReplayLoseModal);
  assert.ok(!r.detailInReplay.includes('id="btnReplay"'),
    r.detailInReplay);
  assert.deepEqual(r.replayBackSetup, { leaveSent: 1,
    onlineActive: false, replayActive: false,
    battleDisplay: "none", setupDisplay: "" });
  assert.deepEqual(r.queueReplay, { active: true, context: "queue",
    queueActive: true, cpuWait: true, hrefSame: true,
    isReplayBoard: true });
  assert.deepEqual(r.queueReturn, { restored: true,
    replayActive: false, queueActive: true });
  assert.ok(r.proxy.move.cardIds.every(id =>
    r.proxy.proxyIds.includes(id)), JSON.stringify(r.proxy.move));
  assert.deepEqual(r.proxy.levels, ["normal"]);
  assert.equal(r.proxy.foeHandSample.length, 6);
  assert.ok(r.proxy.foeHandSample.every(([id, rank]) =>
    id < 0 && rank === 0), JSON.stringify(r.proxy.foeHandSample));
  assert.equal(r.proxy.gRestored, true);
  assert.equal(r.connectingCloseLeft, 1);
  assert.deepEqual(r.rematchStart, { modalClosed: true, keyReset: true });
  assert.equal(r.rematchEndShownFlag, false);
  assert.equal(r.rematchEndModal, true);
  // One clock emoji, left of own avatar; none inside the seconds.
  assert.equal((r.barSpot.match(/🕰️/g) || []).length, 1, r.barSpot);
  assert.ok(r.barSpot.indexOf("🕰️") < r.barSpot.indexOf("162秒"),
    r.barSpot);
  console.log("CLIENT_CONTEXT_OK");
});
