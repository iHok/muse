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

test("detail modal buttons stay on one row on narrow phones", () => {
  assert.ok(html.includes('class="btnrow detailbtnrow"'));
  assert.ok(html.includes("#modalBox .detailbtnrow{flex-wrap:nowrap}"));
  assert.ok(html.includes("#modalBox .detailbtnrow .btn{flex:1 1 0;min-width:0;font-size:11.5px"));
  assert.ok(html.includes("#modalBox .detailbtnrow .btn{font-size:10.5px;padding:7px 1px}"));
});

test("PC battle uses spare height for taller cards and larger text", () => {
  assert.ok(html.includes("@media (min-width:760px) and (min-height:561px){"));
  // PC enlargement is cards only: no status/log/button/tutorial blow-up
  assert.ok(!html.includes("#battle .status .name,#battle .status .hpnum{font-size:20px}"));
  assert.ok(!html.includes("#battle .tutorialbar{font-size:15.5px"));
  assert.ok(html.includes("#battle #hand .hcard .ricon{font-size:28px"));
  assert.ok(html.includes("#battle .centerpanel{flex:1 1 auto;min-height:0}"));
  assert.ok(!html.includes("max-height:36dvh")); // capped log panel left a gap below the play button
  assert.ok(html.includes("#battle #hand .hcard{min-height:clamp(124px,19dvh,168px)"));
  assert.ok(html.includes("#battle #hand .hcard .eff{font-size:14.5px"));
  // PC block must come after the max-height shrink block, or the
  // small-phone shrink overrides PC sizes in short app panels.
  assert.ok(html.indexOf("PC battle (wide screens") >
    html.indexOf("@media (max-height:760px){"));
});

test("tutorial pass dimmed; final step auto-returns before play, text only", () => {
  assert.ok(html.includes("playBtn.classList.toggle(\"tut-pass-dim\",!!tutPass)"));
  assert.ok(html.includes("playBtn.disabled=tutPass||"));
  assert.ok(html.includes("TUTORIAL.active&&!sel.length)return;"));
  assert.ok(html.includes("チュートリアルは以上です。出す前に戻ります。")); assert.ok(!html.includes("カードを出す前に戻りますか"));
  // No return/continue choice: auto-return, Finish only
  assert.ok(!html.includes('id="btnTutorialBack"'));
  assert.ok(!html.includes("出す前に戻る"));
  assert.ok(html.includes("TUTORIAL.pendingReturn=true"));
  assert.ok(html.includes("TUTORIAL.returnTimer=setTimeout(tutorialAutoReturn,1400)"));
  assert.ok(html.includes("function tutorialAutoReturn()"));
  assert.ok(html.includes("G.selected={}; /* back to the initial state, selection cleared */"));
  assert.ok(html.includes('$("btnTutorialFinish").onclick=tutorialFinishFinal;'));
  assert.ok(!html.includes("最初から始める"));
  // Battle cannot continue/be lost while final text is up:
  // intercept before checkEnd/CPU turn, block play/hand/surrender
  assert.ok(html.indexOf("TUTORIAL.pendingReturn){") < html.indexOf("if(checkEnd())"));
  assert.ok(html.includes("TUTORIAL.step>=4||(TUTORIAL.step===2&&sel.length===1)"));
  assert.ok(html.includes("TUTORIAL.active&&TUTORIAL.step>=4"));
});

test("tutorial intro shares the combo shadow and card tap skips selection step", () => {
  assert.ok(html.includes("if(!TUTORIAL.active||!TUTORIAL.highlight||TUTORIAL.step>=3)return null;"));
  assert.ok(html.includes("var ids=tutorialCompletingIds(sel,G.you.hand);"));
  assert.ok(html.includes("#hand .hcard,#modalBg"));
  assert.ok(html.includes("if(TUTORIAL.step<=2&&sel.length>=2&&combo(sel).valid){TUTORIAL.step=3;return}"));
  assert.ok(html.includes("if(TUTORIAL.step<=1&&sel.length)TUTORIAL.step=2;"));
});

test("tutorial end label and bar shrinks on small screens", () => {
  assert.ok(html.includes('(ja?"終了":"Finish")')); assert.ok(!html.includes('(ja?"閉じる"')); assert.ok(!html.includes("終了する"));
  assert.ok(!html.includes("スキップ"));
  assert.ok(html.includes("#battle .tutorialbar{font-size:12px;padding:6px 7px;gap:5px}"));
  assert.ok(html.includes("#battle .tutorialbar button{padding:4px 7px;font-size:12px;white-space:nowrap}"));
  assert.ok(html.includes("#battle .tutorialbar{font-size:11.5px;padding:5px 6px;gap:4px}"));
});

test("tutorial next only on step 1, prominent bar tap advances steps 2-4", () => {
  assert.ok(html.includes("(TUTORIAL.step===0"));
  assert.ok(html.includes("if(TUTORIAL.step>3)return;"));
  assert.ok(html.includes('t.closest("button,a,input,select,textarea,#hand .hcard,#modalBg")'));
  assert.ok(html.includes('if(TUTORIAL.step>=1&&!(t&&t.closest&&t.closest("#tutorialBar")))return;'));
  assert.ok(html.includes("!!(tutIds&&!tutIds[card.id]&&!isSel)"));
  // tutorial step texts keep 。 punctuation
  const steps=html.slice(html.indexOf("var TUTORIAL_STEPS="),html.indexOf("function tutorialEligible"));
  assert.ok(steps.includes("対戦カードゲームです。"));
  assert.ok(steps.includes("明るいカードをタップしてください。"));
  assert.ok(steps.includes("効果が強くなります。"));
  assert.ok(steps.includes("効果が発動します。相手のHPを0にすれば勝ちです。"));
});

test("tutorial step 3 single-card play dimmed, step 4 playable", () => {
  assert.ok(html.includes("TUTORIAL.step===2&&sel.length===1"));
  assert.ok(html.includes('playBtn.classList.toggle("tut-pass-dim",!!tutSingle)'));
  assert.ok(html.includes("playBtn.disabled=tutSingle||"));
});

test("small-phone setting labels size to text, no overlap", () => {
  assert.ok(html.includes("#setup .settinglabel{width:max-content;min-width:3.1em;font-size:12px}"));
  assert.ok(html.includes("#setup .settinglabel{width:max-content;min-width:3.1em;font-size:11.5px}"));
  assert.ok(html.includes("#setup .volseg .volkind{width:max-content;min-width:3.1em;font-size:11px}"));
  assert.ok(!html.includes("#setup .settinglabel{width:2.9em"));
  assert.ok(!html.includes("#setup .settinglabel{width:2.7em"));
});

test("tutorial blocks discard/surrender/detail clicks, look unchanged", () => {
  assert.ok(html.includes('t.closest("#btnSurrender,#btnDetail,.discardbtn,.deckbtn")'));
  // blocking runs before the final-step early return, so step 5 is covered too
  assert.ok(html.indexOf("#btnSurrender,#btnDetail") < html.indexOf("if(TUTORIAL.step>3)return;"));
});

test("bookmark/install button in setup header, public host only", () => {
  const header = html.slice(html.indexOf('class="topbtns"'),
    html.indexOf('id="subtitle"'));
  assert.ok(header.indexOf('id="btnContact"') < header.indexOf('id="btnShareX"'));
  assert.ok(header.indexOf('id="btnShareX"') < header.indexOf('id="btnInstall"'));
  assert.ok(header.indexOf('id="btnInstall"') < header.indexOf('id="btnLang"'));
  assert.ok(header.includes(">🔖</button>"));
  // Same visibility gate as 📩/📤, hidden once installed/standalone
  assert.ok(html.includes(
    'onlineAvailable()&&!isStandaloneApp()?"":"none"'));
  assert.ok(html.includes('window.addEventListener("beforeinstallprompt"'));
  assert.ok(html.includes("e.preventDefault();deferredInstallPrompt=e;"));
  assert.ok(html.includes("promptEvent.prompt();"));
  // Fallback instructions (iOS has no install prompt)
  assert.ok(html.includes("ホーム画面に追加"));
  assert.ok(html.includes("Add to Home Screen"));
  assert.ok(html.includes('window.addEventListener("appinstalled"'));
});
