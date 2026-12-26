// Source-level regression checks for small-screen layout and the
// rematch-unavailable timing (disconnect detection, not button press).
const fs = require("fs");
const path = require("path");
const { test } = require("node:test");
const assert = require("assert");

const html = fs.readFileSync(
  path.join(__dirname, "../../mirrorxdeck/index.html"), "utf8");

test("short-viewport shrink applies to the normal battle screen", () => {
  const block = html.slice(html.indexOf("@media (max-height:760px){"));
  assert.ok(block.includes("#battle #hand .hcard{min-height:clamp(64px,9.5dvh,78px)"));
  assert.ok(block.includes("#battle .status{padding:4px 8px}"));
  assert.ok(!block.slice(0, 2000).includes("#battle.replaying #hand"));
});

test("battle top row stays on one line on narrow phones", () => {
  assert.ok(html.includes("@media (max-width:480px){"));
  assert.ok(/#battle \.onlinebar\{font-size:11px;padding:4px 6px;white-space:nowrap/.test(html));
});

test("no-rematch state syncs at disconnect detection in finished", () => {
  assert.ok(html.includes("ONLINE.oppGone=!!(oppP&&!oppP.connected)"));
  assert.ok(html.includes("ONLINE.oppGone=!!(oppR&&!oppR.connected)"));
  assert.ok(html.includes(
    'if(oppLeft&&(inOnlineReplay||(G&&G.online&&G.over)))'));
});

test("narrow phones shrink the whole setup screen", () => {
  assert.ok(html.includes("#setup .quickbtn{font-size:12.5px;padding:8px 3px;white-space:nowrap}"));
  assert.ok(html.includes("#setup .seg{gap:4px;flex-wrap:nowrap}"));
  assert.ok(html.includes("#setup .settingrow{gap:5px;padding:5px 0;flex-wrap:nowrap}"));
  assert.ok(html.includes("#setup .deckrow{gap:4px;margin-top:4px}"));
});

test("narrow phones shrink modal interiors incl. online modal", () => {
  const tail = html.slice(html.indexOf("modal interiors"));
  assert.ok(tail.includes("#modalBox .btnrow .btn,#modalBox .btn.big{font-size:12.5px"));
  assert.ok(tail.includes("#modalBox .onlinemodal input{font-size:13px"));
  assert.ok(tail.includes("#modalBox .onlinemodal .roomhead{font-size:11.5px}"));
  assert.ok(html.includes('class="hint roomhead"'));
  assert.ok(!html.includes('class="hint" style="font-size:14px"'));
});
