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
    style: {}, children: depth < 2 ? [makeEl(depth+1), makeEl(depth+1), makeEl(depth+1), makeEl(depth+1)] : [], classList: { add() {}, remove() {}, contains: () => false },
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
