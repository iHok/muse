// Pure game logic extracted from mirrorxdeck/index.html (2026-12-24).
// Keep in sync with the client: components/combo/resolveEntries/applyPlay
// are copied verbatim except Math.random -> rng() (seedable, so the
// server can replay a play on a clone to render detail text in the
// other language with identical random outcomes) and the small
// language/name stubs below.
let lang="ja";
let setup={avatar:"🙂",avatarTone:""};
let G=null;
let cardSeq=1;
let _rngState=null;
function setSeed(seed){_rngState=seed>>>0||1}
function getSeedState(){return _rngState}
function setSeedState(v){_rngState=v}
function rng(){
  if(_rngState===null)return Math.random();
  _rngState=(_rngState*1664525+1013904223)>>>0;
  return _rngState/4294967296;
}
function shuffleArr(a){for(var i=a.length-1;i>0;i--){var j=Math.floor(rng()*(i+1));var x=a[i];a[i]=a[j];a[j]=x}return a}
const RANK_LABEL={1:"A",11:"J",12:"Q",13:"K"};
function rankLabel(r){return RANK_LABEL[r]||String(r)}
function roleName(r){return lang==="ja"?r.ja:r.en}
function roleIcon(r){return r.icon}
const T={ja:{you:"あなた",cpu:"相手",fullBlocked:"🧱完全防御で無効",hp1:"✊耐えるでHP1残り",hp1First:"✊耐える（ターン1）でHP1残り",hp1Self:"🩸自傷ではHP1残り"},
en:{you:"You",cpu:"Opponent",fullBlocked:"🧱Full guard: negated",hp1:"✊Endure: HP left at 1",hp1First:"✊Endure (turn 1): HP left at 1",hp1Self:"🩸Self-damage leaves HP at 1"}};
function t(k){return T[lang][k]}
function playerName(p){return p.key===G?.youKey?t("you"):t("cpu")}
var ROLES=[
 {id:1,icon:"⚔️",ja:"剣士",en:"Swordsman",formulaJa:"💥n+1",formulaEn:"💥n+1",
  descJa:"数字に比例したダメージ。安定した攻撃役。",descEn:"Damage scaling with the number. A steady attacker."},
 {id:2,icon:"🛡️",ja:"守護者",en:"Guardian",formulaJa:"🛡️n+3＋4〜10は✊耐える／11〜13は🧱完全防御（1〜3は追加なし）",
  formulaEn:"🛡️n+3 + ✊Endure on 4-10 / 🧱Full guard on 11-13 (nothing extra on 1-3)",
  fxJa:["🛡️n+3","1〜3は追加なし","4〜10 ✊耐える","11〜13 🧱完全防御"],
  fxEn:["🛡️n+3","1-3 nothing extra","4-10 ✊Endure","11-13 🧱Full guard"],
  descJa:"n+3のシールドに加え、4〜10は次の相手ターンの間ダメージでHPが1未満にならない✊耐える、11〜13は通常ダメージと貫通を全て無効化する🧱完全防御（毒は通過、破盾はシールドがある時だけ有効）。1〜3はシールドのみ。",
  descEn:"Shield of n+3 plus, on 4-10, ✊Endure (HP cannot drop below 1 during the next enemy turn), or on 11-13, 🧱Full guard (negates normal damage and pierce; poison passes, shield-break works only while shield remains). On 1-3, shield only."},
 {id:3,icon:"✨",ja:"僧侶",en:"Priest",formulaJa:"✨n+3＋☠️-ceil(0.4(n+3))",formulaEn:"✨n+3 + ☠️-ceil(0.4(n+3))",
  descJa:"大きく回復し、自分の毒も消す。",descEn:"Heals a lot and cures your poison."},
 {id:4,icon:"🏹",ja:"弓兵",en:"Archer",formulaJa:"🏹貫通ceil(0.9n)",formulaEn:"🏹Pierce ceil(0.9n)",
  descJa:"シールドを無視してHPへ直接ダメージ。ただし完全防御中は無効。",descEn:"Damage straight to HP, ignoring shield, but negated by full guard."},
 {id:5,icon:"🧛",skin:1,ja:"吸血騎士",en:"Vampire Knight",formulaJa:"💥ceil(0.8n)＋🦇1+ceil(HPダメージ/2)",formulaEn:"💥ceil(0.8n) + 🦇1+ceil(HP damage/2)",
  descJa:"ダメージを与え、その吸血騎士自身がHPに入れたダメージ（絵札ボーナス分を含む）の半分（切り上げ）＋1を🦇吸血回復する。シールドや完全防御で全て防がれ、HPダメージが0なら回復しない。役・強化・ジョーカー係数はダメージ側に掛かり、回復量はその結果から決まる。",
  descEn:"Deals damage and heals 🦇 by 1 + ceil(half the HP damage that Vampire Knight itself dealt, including its face bonus). No heal if fully blocked by shield or full guard (0 HP damage). Combos, buffs and the Joker factor apply to the damage; the heal follows from the result."},
 {id:6,icon:"☠️",ja:"毒術師",en:"Poisoner",formulaJa:"☠️+ceil(0.5n)",formulaEn:"☠️+ceil(0.5n)",
  descJa:"相手に☠️ceil(0.5n)の毒を付ける。毒は相手ターン開始時にシールド貫通でHPへ入り、その後ceil(毒/3)減る。毒ではHPが0にならない。",
  descEn:"Poisons the foe for ☠️ceil(0.5n). At their turn start it hits HP through shield, then drops by ceil(poison/3). Poison cannot reduce HP below 1."},
 {id:7,icon:"⚗️",ja:"錬金術師",en:"Alchemist",formulaJa:"🛡️ceil(0.25n)＋8〜13は1枚ドロー／他は⬆️強化ceil(0.25n)（7は♥・♠側がドロー）",
  formulaEn:"🛡️ceil(0.25n) + draw on 8-13 / ⬆️buff ceil(0.25n) otherwise (♥/♠ 7 draws)",
  fxJa:["🛡️ceil(0.25n)","低 ⬆️ceil(0.25n) または","高 🃏ドロー1"],
  fxEn:["🛡️ceil(0.25n)","Low ⬆️ceil(0.25n) or","High 🃏draw 1"],
  descJa:"小さいシールドと、手札効果。8〜13はドロー、1〜6は次のプレイへの強化。7はマークの強い方（♥／♠側）がドローで、もう片方が強化。",
  descEn:"Small shield plus a hand effect: draw on 8-13, buff for your next play on 1-6. Of the 7s, the stronger suit (♥/♠) draws and the other buffs."},
 {id:8,icon:"🗡️",ja:"盗賊",en:"Thief",formulaJa:"💥ceil(0.2n)（1〜3干渉なし／4〜10破棄／11〜13は盗むのみ）",
  formulaEn:"💥ceil(0.2n) (1-3 no interference / 4-10 discard / 11-13 steal only)",
  fxJa:["💥ceil(0.2n)","1〜3は干渉なし","4〜10は破棄","11〜13は盗むのみ"],
  fxEn:["💥ceil(0.2n)","1-3 no interference","4-10 discard","11-13 steal only"],
  descJa:"4〜10は相手の手札をランダムに1枚破棄する（1〜3は干渉なし）。11〜13は通常ダメージなしで代わりに1枚盗む（自分の手札が上限なら破棄）。",
  descEn:"On 4-10, discards a random card from the foe's hand (no interference on 1-3). On 11-13, no normal damage; instead steal a card (discard if your hand is full)."},
 {id:9,icon:"📖",ja:"賢者",en:"Sage",formulaJa:"✨ceil(0.4n)＋⬆️強化ceil(0.6n)",formulaEn:"✨ceil(0.4n) + ⬆️Buff ceil(0.6n)",
  descJa:"回復しながら、次の自分のプレイへの強化を貯める。保持している強化は先に書かれた回復側に乗るので、強化に強化が乗ることはない。",
  descEn:"Heals while banking a buff for your next play. A held buff lands on the heal listed first, so a buff never stacks onto a buff."},
 {id:10,icon:"🔨",ja:"破盾士",en:"Shieldbreaker",formulaJa:"🔨ceil(0.5n+2)（シールドには2倍）",
  formulaEn:"🔨ceil(0.5n+2) (double vs shield)",
  fxJa:["🔨ceil(0.5n+2)","（シールドには2倍）"],
  fxEn:["🔨ceil(0.5n+2)","(double vs shield)"],
  descJa:"ダメージより先に処理し、シールドを2倍の効率で割り、余りはHPへ。完全防御中はシールドがある時だけ有効。",
  descEn:"Resolved before damage: breaks shield at double efficiency; the rest hits HP. Against full guard it works only while shield remains."},
 {id:11,icon:"🪞",ja:"鏡騎士",en:"Mirror Knight",formulaJa:"🛡️ceil(0.4n)＋💥ceil(0.75n)",formulaEn:"🛡️ceil(0.4n) + 💥ceil(0.75n)",
  descJa:"守りながら攻撃するバランス型。",descEn:"Attacks while defending."},
 {id:12,icon:"🪦",ja:"死霊術師",en:"Necromancer",formulaJa:"💥ceil(0.25n)＋8〜13は⚰️復活／他は☠️毒ceil(0.25n)（7は♥・♠側が⚰️）",
  formulaEn:"💥ceil(0.25n) + ⚰️Revive on 8-13 / ☠️poison ceil(0.25n) otherwise (♥/♠ 7 revives)",
  fxJa:["💥ceil(0.25n)","低 ☠️ceil(0.25n) または","高 ⚰️復活"],
  fxEn:["💥ceil(0.25n)","Low ☠️ceil(0.25n) or","High ⚰️Revive"],
  descJa:"小さいダメージに加え、8〜13は⚰️復活：1つ前の自分のターンから現在までに捨てられたカード（別山札でも相手の捨札を含む）から1枚選んで手札に戻す（ジョーカーと、復活持ちの死霊術師は対象外。対象が無い時は山札から1枚引く）。1〜6は相手に毒を付ける。7はマークの強い方（♥／♠側）が⚰️復活で、もう片方が毒。",
  descEn:"Small damage plus, on 8-13, ⚰️Revive: choose 1 card discarded from your previous turn up to now (including the foe's discard pile in separate decks) and return it to your hand (Jokers and Necromancers with Revive are not eligible; draw 1 from the deck if there is none). On 1-6, poison the foe. Of the 7s, the stronger suit (♥/♠) revives and the other poisons."},
 {id:13,icon:"🪓",ja:"狂戦士",en:"Berserker",formulaJa:"💥(n+1)+ceil(0.4n)＋🩸自傷ceil(0.3n)+1",
  formulaEn:"💥(n+1)+ceil(0.4n) + 🩸self ceil(0.3n)+1",
  descJa:"最大級のダメージと引き換えに、シールド無視の自傷を受ける。役が成立すると自傷は軽減される。自傷ではHPが1残る。",
  descEn:"Huge damage at the cost of self-damage that ignores shield. Combos reduce the self-damage. Self-damage cannot reduce HP below 1."}
];
function roleById(id){for(var i=0;i<ROLES.length;i++)if(ROLES[i].id===id)return ROLES[i];return null}
/* The Joker has its own 13 dedicated roles (not the placement
   characters). Every role also draws 1 card (added in
   jokerComponents), bringing each to roughly a 13's value.
   Effect order matters: the first-listed effect is the main
   effect and the one a held ⬆️buff can land on — the Poison
   Brewer's main effect is poison, the Dancer's is the buff
   itself, and Gambler / Esper lead with their damage. skin:1
   marks a person emoji that follows the player's skin-tone
   setting (see roleIcon; the Vampire Knight in ROLES too). */
var JOKER_ROLES=[
 {id:1,icon:"🔪",ja:"殺し屋",en:"Hitman"},
 {id:2,icon:"🔫",ja:"狙撃手",en:"Sniper"},
 {id:3,icon:"🧨",ja:"爆弾魔",en:"Bomber"},
 {id:4,icon:"👮‍♂️",skin:1,ja:"護衛",en:"Bodyguard"},
 {id:5,icon:"💃",skin:1,ja:"踊り子",en:"Dancer"},
 {id:6,icon:"💊",ja:"薬師",en:"Apothecary"},
 {id:7,icon:"🧪",ja:"毒薬師",en:"Poison Brewer"},
 {id:8,icon:"♟️",ja:"参謀",en:"Tactician"},
 {id:9,icon:"🕵️",skin:1,ja:"諜報員",en:"Spy"},
 {id:10,icon:"🎲",ja:"博徒",en:"Gambler"},
 {id:11,icon:"🦹",skin:1,ja:"超能力者",en:"Esper"},
 {id:12,icon:"🦟",ja:"寄生体",en:"Parasite"},
 {id:13,icon:"🤡",ja:"道化師",en:"Clown"}
];
function jokerRoleById(id){for(var i=0;i<JOKER_ROLES.length;i++)if(JOKER_ROLES[i].id===id)return JOKER_ROLES[i];return JOKER_ROLES[0]}

var ceil=Math.ceil;
function components(card){
  if(card.joker)return jokerComponents(card.jokerRole);
  var n=Math.min(card.rank,10),a=[];
  function add(type,amt){a.push({type:type,amt:amt,base:amt})}
  switch(card.role){
    case 1:add("dmg",ceil(1.1*n));break;
    case 2:add("shield",n+3); /* 1-3 shield only, 4-10 endure, 11-13 full guard */
      if(card.rank>=11)add("full",0);else if(card.rank>=4)add("endure",0);break;
    case 3:add("heal",n+3);add("cure",ceil(0.4*(n+3)));break;
    case 4:add("pierce",ceil(0.9*n));break;
    case 5:add("dmg",ceil(0.8*n));add("vheal",0);break; /* heal = 1+ceil(own HP damage/2), set in applyPlay */
    case 6:add("poison",ceil(0.5*n));break;
    case 7:add("shield",ceil(n/4));
      if(card.rank>=8||(card.rank===7&&card.sevenMain))add("draw",1);else add("buff",ceil(n/4));break;
    case 8:if(card.rank>=11)add("steal",1);
      else{add("dmg",ceil(n/5));if(card.rank>=4)add("discard",1)}break;
    case 9:add("heal",ceil(0.4*n));add("buff",ceil(0.6*n));break;
    case 10:add("break",ceil(0.5*n+2));break;
    case 11:add("shield",ceil(0.4*n));add("dmg",ceil(0.75*n));break;
    case 12:add("dmg",ceil(n/4));
      if(card.rank>=8||(card.rank===7&&card.sevenMain))add("revive",1);else add("poison",ceil(n/4));break;
    case 13:add("dmg",(n+1)+ceil(0.4*n));add("self",ceil(0.3*n)+1);break;
  }
  if(card.rank===11)add("fshield",3);
  if(card.rank===12)add("fheal",3);
  if(card.rank===13)add("fdmg",3);
  return a;
}
function jokerComponents(roleId){
  var a=[];function add(type,amt){a.push({type:type,amt:amt,base:amt})}
  /* Dedicated Joker roles; the first effect listed is the main
     effect (see JOKER_ROLES). Parasite's 🦇2 is a fixed drain
     heal, unlike the Vampire Knight's derived one. */
  switch(roleId){
    case 1:add("dmg",7);break;                       /* 殺し屋 */
    case 2:add("pierce",6);break;                    /* 狙撃手 */
    case 3:add("break",5);break;                     /* 爆弾魔 */
    case 4:add("shield",6);add("buff",3);break;      /* 護衛 */
    case 5:add("buff",3);add("heal",5);break;        /* 踊り子: main = buff */
    case 6:add("heal",7);add("cure",3);break;        /* 薬師 */
    case 7:add("poison",2);add("dmg",3);break;       /* 毒薬師: main = poison */
    case 8:add("dmg",1);add("buff",8);break;         /* 参謀 */
    case 9:add("dmg",1);add("discard",1);break;      /* 諜報員 */
    case 10:add("dmg",1);add("draw",1);break;        /* 博徒: main = damage, +extra draw */
    case 11:add("dmg",1);add("full",0);break;        /* 超能力者: main = damage */
    case 12:add("dmg",5);add("vheal",2);break;       /* 寄生体 */
    case 13:add("dmg",9);add("self",2);break;        /* 道化師 */
    default:add("dmg",7);
  }
  add("draw",1); /* common to every Joker role */
  return a;
}
/* The Vampire Knight (role 5, never a Joker): its 💥 damage
   (face bonus included) resolves last among damage, so the other
   damage eats the shield first and its 🦇 drain heal follows the
   HP damage it actually dealt. */
function isVampireKnightCard(card){return !!card&&!card.joker&&card.role===5}
var EFF_ICON={dmg:"💥",fdmg:"💥",pierce:"🏹",break:"🔨",shield:"🛡️",fshield:"🛡️",heal:"✨",fheal:"✨",
  vheal:"🦇",poison:"☠️",cure:"☠️",buff:"⬆️",draw:"🃏",discard:"🗑️",steal:"🤏",self:"🩸",endure:"✊",full:"🧱",revive:"⚰️"};
function repeatStr(str,n){var out="";for(var i=0;i<Math.max(1,n);i++)out+=str;return out}
function effPart(type,amt,base,kind){
  if(type==="endure")return lang==="ja"?'✊<b class="effword c-endure">耐える</b>':'✊<b class="effword c-endure">Endure</b>';
  if(type==="full")return lang==="ja"?'🧱<b class="effword c-full">完全防御</b>':'🧱<b class="effword c-full">Full guard</b>';
  /* Drain heal has no fixed amount before resolution (it follows
     the HP damage dealt), so cards show the word; once applyPlay
     has set the amount, the number shows instead. */
  if(type==="vheal"&&!amt)return lang==="ja"?'🦇<b class="effword c-vheal">吸血</b>':'🦇<b class="effword c-vheal">Drain</b>';
  var icon=EFF_ICON[type];
  var adj=(base!==undefined&&base!==null&&base!==amt);
  /* Numbers carry the effect-type color (the same palette as the
     totals and both logs); inside hand/placement cards CSS turns
     them back to plain dark ink. When a combo adjusts the amount,
     show only the adjusted number (no base→adjusted), colored by the
     combo kind of that card instead (number = gold, straight/flush
     = mint, role
     pair = blue, both = purple). */
  function num(text){
    /* a lone card (no combo) colors all its numbers gray, changed or not */
    if(!adj&&kind!=="single")return '<span class="c-'+type+'">'+text+"</span>";
    return '<span class="adjnum '+(kind?"combo-"+kind:"c-"+type)+'">'+text+"</span>";
  }
  if(type==="cure")return icon+num("-"+amt);
  /* Steal/draw/discard carry no number: the mark itself repeats
     per count (🤏盗む🤏盗む, 🃏🃏, 🗑️🗑️). */
  if(type==="steal")return repeatStr(icon+'<b class="effword c-steal">'+t("stealWord")+"</b>",amt);
  if(type==="draw"||type==="discard"||type==="revive")return repeatStr(icon,amt);
  if(type==="self")return icon+num("-"+amt);
  if(type==="dmg"||type==="fdmg"||type==="pierce"||type==="break")
    return icon+num(amt);
  return icon+num("+"+amt);
}
function effText(comps){
  return comps.map(function(c){return effPart(c.type,c.amt)}).join(" ");
}
/* hand card effect: main effects, then face-card bonus in parentheses;
   entries may carry base so combo-adjusted numbers show in effect color */
function handEffText(entries){
  var isFace=function(x){return x.type==="fdmg"||x.type==="fshield"||x.type==="fheal"};
  var main=entries.filter(function(x){return !isFace(x)})
    .map(function(x){return effPart(x.type,x.amt,x.base,x.kind)});
  var face=entries.filter(isFace)
    .map(function(x){return '<span class="facebonus"><span class="paren">(</span>'+effPart(x.type,x.amt,x.base,x.kind)+'<span class="paren">)</span></span>'});
  return main.concat(face).join(" ");
}
function cardEffText(card){return effText(components(card))}
/* Total number colored by effect type (detail-log palette).
   With plain=true, the same total without markup, for the
   detail log's 合計 line. */
function effPartTotal(type,total,plain){
  var cls="totnum c-"+type;
  if(type==="endure")return plain?(lang==="ja"?"✊耐える":"✊Endure")
    :lang==="ja"?'✊<b class="effword c-endure">耐える</b>':'✊<b class="effword c-endure">Endure</b>';
  if(type==="full")return plain?(lang==="ja"?"🧱完全防御":"🧱Full guard")
    :lang==="ja"?'🧱<b class="effword c-full">完全防御</b>':'🧱<b class="effword c-full">Full guard</b>';
  var icon=EFF_ICON[type];
  if(type==="cure"||type==="self")return plain?icon+"-"+total:icon+'<span class="'+cls+'">-'+total+"</span>";
  if(type==="steal")return repeatStr(icon+(plain?t("stealWord"):'<b class="effword c-steal">'+t("stealWord")+"</b>"),total);
  if(type==="draw"||type==="discard"||type==="revive")return repeatStr(icon,total);
  if(type==="dmg"||type==="pierce"||type==="break")
    return plain?icon+total:icon+'<span class="'+cls+'">'+total+"</span>";
  return plain?icon+"+"+total:icon+'<span class="'+cls+'">+'+total+"</span>";
}
/* ================= combo =================
   The number component and the character component are judged
   separately, and both may stand at once (e.g. a number straight
   plus a character full house). Each component has its own cap,
   applied to the cards that belong to it; a card in both
   components gets both caps added. A play is valid when every
   card belongs to at least one component. Components are shown
   as separate pills, colored by kind: number pairs gold,
   straight/flush mint green, character blue, a card in both
   purple. */
function groupsOf(cards,kind){
  var map={},order=[];
  cards.forEach(function(c,i){
    var v=kind==="num"?c.rank:(c.role>0?c.role:0);
    if(!v)return;
    if(!map[v]){map[v]=[];order.push(v)}
    map[v].push(i);
  });
  return order.map(function(v){return map[v]});
}
function pairGroupsOf(cards,kind){
  return groupsOf(cards,kind).filter(function(g){return g.length>=2});
}
function unionIdx(groups){
  var seen={},out=[];
  groups.forEach(function(g){g.forEach(function(i){
    if(!seen[i]){seen[i]=1;out.push(i)}
  })});
  return out.sort(function(a,b){return a-b});
}
/* Name/cap of one kind's group structure. */
function componentNameCap(groups){
  var sizes=groups.map(function(g){return g.length}).sort(function(a,b){return b-a});
  if(sizes.length===2&&sizes[0]===3&&sizes[1]===2)return{name:"フルハウス",cap:8.5};
  if(groups.length===1&&sizes[0]>=3)
    return{name:sizes[0]===3?"スリーカード":sizes[0]===4?"フォーカード":"ファイブカード",
           cap:sizes[0]===3?6.5:sizes[0]===4?9.5:14.5};
  var units=groups.reduce(function(s,g){return s+Math.floor(g.length/2)},0);
  var caps=[0,3.5,5,8,9.5,11];
  return{name:units===1?"ワンペア":units===2?"ツーペア":"ペア×"+units,
         cap:caps[Math.min(units,5)],units:units};
}
function mkPart(name,kind,indices,n,cap){
  var kinds=[];for(var i=0;i<n;i++)kinds.push(null);
  indices.forEach(function(i){kinds[i]=kind});
  return{name:name,kind:kind,indices:indices,kinds:kinds,cap:cap,
         suffixKinds:[kind]};
}
/* Candidate components of one kind (at most one is chosen). The
   number kind also has the straight/flush family; the character
   kind is judged on matching characters only. */
function kindCandidates(cards,kind){
  var n=cards.length,cands=[];
  var allIdx=cards.map(function(_,i){return i});
  var groups=pairGroupsOf(cards,kind);
  if(groups.length){
    var nc=componentNameCap(groups);
    cands.push(mkPart(nc.name,kind,unionIdx(groups),n,nc.cap));
  }
  groups.forEach(function(g){
    if(g.length<3)return;
    var nc=componentNameCap([g]);
    cands.push(mkPart(nc.name,kind,g.slice(),n,nc.cap));
  });
  if(n===5){
    var sizes=groupsOf(cards,kind).map(function(g){return g.length})
      .sort(function(a,b){return b-a});
    if(sizes[0]===3&&sizes[1]===2)
      cands.push(mkPart("フルハウス",kind,allIdx,n,8.5));
  }
  if(kind==="num"&&n===5){
    var ranks=cards.map(function(c){return c.rank}).sort(function(a,b){return a-b});
    var uniq=ranks.filter(function(v,i){return ranks.indexOf(v)===i});
    var royalSeq=JSON.stringify(ranks)==="[1,10,11,12,13]";
    var straight=uniq.length===5&&((ranks[4]-ranks[0]===4)||royalSeq);
    var flush=cards.every(function(c){return c.suit===cards[0].suit});
    if(straight||flush){
      var sfName=flush&&royalSeq?"ロイヤルストレートフラッシュ":
        straight&&flush?"ストレートフラッシュ":flush?"フラッシュ":"ストレート";
      var sfCap={"ストレート":6.5,"フラッシュ":7,"ストレートフラッシュ":11,
        "ロイヤルストレートフラッシュ":13}[sfName];
      var sfPart=mkPart(sfName,"num",allIdx,n,sfCap);
      sfPart.sf=true; /* straight/flush family: mint, not gold */
      sfPart.suffixKinds=[];
      cands.push(sfPart);
    }
  }
  return cands;
}
function finalizeCombo(cards,parts,cardCaps,cardCapParts){
  var n=cards.length,cardKinds=[],coverage=0;
  for(var i=0;i<n;i++){
    var num=false,sf=false,role=false;
    parts.forEach(function(p){
      if(p.kinds[i]==="num"&&p.sf)sf=true;
      else if(p.kinds[i]==="num")num=true;
      if(p.kinds[i]==="role")role=true;
    });
    cardKinds.push((num||sf)&&role?"both":sf?"sf":num?"num":role?"role":null);
    if(cardKinds[i])coverage++;
  }
  var cap=parts.reduce(function(s,p){return Math.max(s,p.cap)},0);
  return{name:parts.length?parts[0].name:(n===5?"ハイカード":"役なし"),
         cap:cap,parts:parts,cardCaps:cardCaps,cardCapParts:cardCapParts,
         cardKinds:cardKinds,coverage:coverage,
         valid:parts.length>0&&coverage===n};
}
function comboScore(cb){
  return (cb.valid?100000:0)+cb.coverage*1000+
    cb.cardCaps.reduce(function(s,v){return s+v},0)*10+cb.cap;
}
function comboPlain(cards){
  var n=cards.length;
  var zeros=cards.map(function(){return 0});
  var zeroParts=cards.map(function(){return{num:0,sf:0,role:0}});
  if(n<2)return finalizeCombo(cards,[],zeros,zeroParts);
  var numCands=[null].concat(kindCandidates(cards,"num"));
  var roleCands=[null].concat(kindCandidates(cards,"role"));
  var best=null;
  numCands.forEach(function(nc){
    roleCands.forEach(function(rc){
      if(!nc&&!rc)return;
      /* Stronger component first (number first on a tie). */
      var parts=[nc,rc].filter(Boolean).sort(function(a,b){
        return b.cap-a.cap||(a.kind==="num"?-1:1);
      });
      var cardCaps=[],cardCapParts=[];
      for(var i=0;i<n;i++){
        var inNum=nc&&nc.indices.indexOf(i)>=0;
        var numCap=inNum&&!nc.sf?nc.cap:0;
        var sfCap=inNum&&nc.sf?nc.cap:0;
        var roleCap=rc&&rc.indices.indexOf(i)>=0?rc.cap:0;
        cardCaps.push(numCap+sfCap+roleCap);
        cardCapParts.push({num:numCap,sf:sfCap,role:roleCap});
      }
      var cb=finalizeCombo(cards,parts,cardCaps,cardCapParts);
      if(!best||comboScore(cb)>comboScore(best))best=cb;
    });
  });
  return best||finalizeCombo(cards,[],zeros,zeroParts);
}
var comboCache={};
function combo(cards){
  /* order-sensitive key: parts/cardCaps are aligned to input order */
  var key=cards.map(function(c){return c.joker?"J":c.rank+c.suit+"#"+c.role}).join(",");
  if(comboCache[key])return comboCache[key];
  var jokerIdx=[];
  cards.forEach(function(c,i){if(c.joker)jokerIdx.push(i)});
  var result;
  if(!jokerIdx.length)result=comboPlain(cards);
  else{
    /* Joker is wild for rank/suit only (never counts for role
       components); pick the assignment with the best analysis.
       Suit only matters for a flush, so only try the flush suit
       (and one non-flush suit) when a flush is possible at all. */
    var nonJokerSuits=cards.filter(function(c){return !c.joker})
      .map(function(c){return c.suit});
    var flushSuit=cards.length===5&&nonJokerSuits.length&&
      nonJokerSuits.every(function(x){return x===nonJokerSuits[0]})
      ?nonJokerSuits[0]:null;
    var suitOptions=flushSuit?[flushSuit,flushSuit==="♥"?"♠":"♥"]:["♥"];
    var best=null;
    var assign=function(k,current){
      if(k===jokerIdx.length){
        var cb=comboPlain(current);
        if(!best||comboScore(cb)>comboScore(best))best=cb;
        return;
      }
      var idx=jokerIdx[k];
      /* Descending rank: on an equal analysis the Joker pairs with
         the larger number (e.g. 10・4・🃏 pairs with the 10). */
      for(var r=13;r>=1;r--){
        var suits=suitOptions;
        for(var s=0;s<suits.length;s++){
          var next=current.slice();
          var copy={};for(var p in current[idx])copy[p]=current[idx][p];
          copy.rank=r;copy.suit=suits[s];copy.role=-1-idx;copy.joker=false;
          next[idx]=copy;assign(k+1,next);
        }
      }
    };
    assign(0,cards.slice());
    result=best;
  }
  comboCache[key]=result;return result;
}
function validPlay(cards,handSize){
  if(cards.length===0)return handSize<8;
  if(cards.length===1)return true;
  return combo(cards).valid;
}

var BUFFABLE={dmg:1,pierce:1,break:1,shield:1,heal:1,poison:1,cure:1,buff:1};
function resolveEntries(cards,actorBuff){
  var cb=cards.length>=2?combo(cards):{name:"",cap:0};
  var entries=[];
  cards.forEach(function(card,ci){
    components(card).forEach(function(c,ei){
      entries.push({type:c.type,base:c.base,amt:c.amt,card:card,cardIndex:ci,buffed:0,primary:ei===0});
    });
  });
  var buffUsed=0,buffTarget=null;
  if(actorBuff>0){
    entries.forEach(function(e){
      if(e.primary&&BUFFABLE[e.type]&&(!buffTarget||e.base>buffTarget.base))buffTarget=e;
    });
    if(buffTarget){buffTarget.buffed=actorBuff;buffUsed=actorBuff}
  }
  /* Each card's cap comes from the combo analysis: the number
     component's cap plus the character component's cap for the
     components the card belongs to. */
  entries.forEach(function(e){
    if(e.type==="draw"||e.type==="discard"||e.type==="steal"||e.type==="revive"||e.type==="endure"||e.type==="full"||
       (e.type==="vheal"&&!e.base)||e.type==="fdmg"||e.type==="fshield"||e.type==="fheal"){e.amt=e.base;return}
    var cap=cb.cardCaps?cb.cardCaps[e.cardIndex]:0;
    if(!cap){e.amt=e.base;return}
    var boosted=Math.round(e.base+cap*(e.base+4)/(e.base+12));
    if(e.type==="self")e.amt=Math.max(1,e.base-ceil((boosted-e.base)/2));
    else e.amt=boosted;
  });
  /* The held buff lands only now, after the combo calculation, so
     it raises the effect by exactly its number. */
  if(buffTarget)buffTarget.amt+=buffUsed;
  entries.forEach(function(e){e.preJoker=e.amt});
  /* Split each entry's combo boost by origin (number pair /
     straight-flush / character component, in proportion to their
     caps) so the totals breakdown can color the parenthesized +N
     by where it came from: gold, mint, and blue respectively. */
  entries.forEach(function(e){
    /* Combo boost only: the held buff added after it is not
       attributed to any combo component. */
    var add=e.preJoker-e.base-(e.buffed||0);
    var cp=cb.cardCapParts?cb.cardCapParts[e.cardIndex]:null;
    var tot=cp?cp.num+(cp.sf||0)+cp.role:0;
    if(!add||!tot){e.boostNum=0;e.boostSf=0;e.boostRole=0;return}
    e.boostNum=Math.round(add*cp.num/tot);
    e.boostSf=Math.round(add*(cp.sf||0)/tot);
    e.boostRole=cp.role?add-e.boostNum-e.boostSf:0;
    if(!cp.role){ /* rounding residue stays with its own origin */
      if(cp.sf)e.boostSf=add-e.boostNum;else e.boostNum=add-e.boostSf;
    }
  });
  var jokerCoef=false;
  if(cb.cap>0&&cards.some(function(c){return c.joker})){
    jokerCoef=true;
    var keyOf=function(type){
      if(["dmg","fdmg","pierce","break"].indexOf(type)>=0)return "damage";
      if(type==="fshield")return "shield";
      if(type==="fheal"||type==="vheal")return "heal";
      return type;
    };
    var groups={};
    entries.forEach(function(e,i){
      /* self-damage is a cost already reduced by the combo; the
         Joker factor does not reduce it further (minimum 1 stays) */
      if(e.type==="draw"||e.type==="discard"||e.type==="steal"||e.type==="revive"||e.type==="endure"||e.type==="full"||e.type==="self"||(e.type==="vheal"&&!e.base))return;
      var k=keyOf(e.type);(groups[k]=groups[k]||[]).push(i);
    });
    Object.keys(groups).forEach(function(k){
      var idx=groups[k];
      var total=idx.reduce(function(s,i){return s+entries[i].amt},0);
      if(total<=0)return;
      var reduction=total-Math.max(1,Math.floor(total*0.9));
      /* Spread the cut proportionally (largest remainder), so equal
         cards stay equal instead of one card absorbing the whole cut. */
      var shares=idx.map(function(i){
        var exact=reduction*entries[i].amt/total;
        return{i:i,cut:Math.min(entries[i].amt,Math.floor(exact)),
               frac:exact-Math.floor(exact)};
      });
      var left=reduction-shares.reduce(function(s,x){return s+x.cut},0);
      shares.sort(function(a,b){return b.frac-a.frac});
      for(var q=0;q<shares.length&&left>0;q++){
        if(shares[q].cut<entries[shares[q].i].amt){shares[q].cut++;left--}
      }
      shares.forEach(function(x){entries[x.i].amt-=x.cut});
    });
  }
  return{combo:cb,entries:entries,buffUsed:buffUsed,jokerCoef:jokerCoef};
}
function totalsOf(entries){
  var tot={};
  entries.forEach(function(e){
    if(e.type==="endure"||e.type==="full"){tot[e.type]=1;return}
    tot[e.type]=(tot[e.type]||0)+e.amt;
  });
  return tot;
}

function suitsFor(color){return color==="red"?["♥","♦"]:["♠","♣"]}
function buildDeckCards(color,order,owner,jokerRole){
  var suits=suitsFor(color),d=[];
  suits.forEach(function(s,si){
    for(var r=1;r<=13;r++){
      d.push({id:cardSeq++,rank:r,suit:s,owner:owner,joker:false,
        role:si===0?order[r-1]:order[13-r],sevenMain:(si===0&&r===7),jokerRole:0}); /* 7 high side = stronger suit ♥/♠ (suits[0]) */
    }
  });
  d.push({id:cardSeq++,rank:0,suit:"🃏",owner:owner,joker:true,role:0,sevenMain:false,jokerRole:jokerRole});
  return shuffleArr(d);
}
function mkPlayer(key,color,order,jokerRole){
  return{key:key,color:color,order:order.slice(),jokerRole:jokerRole,hp:54,shield:0,poison:0,buff:0,
    endure:false,fullGuard:false,hand:[],deck:[],discard:[]};
}
function deckOf(p){return G.mode==="mix"?G.shared:p.deck}
function discardOf(p){return G.mode==="mix"?G.sharedDiscard:p.discard}
function drawCards(p,count){
  var drawn=0;
  while(drawn<count&&p.hand.length<8){
    var d=deckOf(p);
    if(!d.length){
      var pile=discardOf(p);
      if(!pile.length)break;
      var nd=shuffleArr(pile.splice(0,pile.length));
      if(G.mode==="mix")G.shared=nd;else p.deck=nd;
      d=deckOf(p);
    }
    p.hand.push(d.pop());drawn++;
  }
  return drawn;
}
/* Cards the Necromancer's ⚰️Revive can take: discarded from the actor's
   previous turn up to now, i.e. on the actor's previous turn
   (turn-2) or the foe's intervening turn (turn-1) — a narrow
   window counted back from the current turn, not everything
   discarded since the battle began. Cards played or discarded
   this turn (discardTurn === turn) are not eligible, so the
   Necromancer cannot revive itself or another card from the same
   play; this
   also keeps the player's pre-play picker, the CPU's automatic
   pick and the preview estimate on the same candidate set.
   Source piles are the shared discard in mixed mode, and both
   players' discard piles in separate mode — the foe's discards
   are eligible there too, so a card the foe just played can be
   revived into the actor's hand (it keeps its original placement
   effect, like a stolen card). The Joker is never eligible
   (reviving it would be the automatic pick every time), and
   neither is a Necromancer that itself carries ⚰️Revive (8-13,
   or the ♥/♠ 7 — mirroring components() case 12): reviving one
   Necromancer with another, then that one again, would loop. A low
   Necromancer (☠️poison side) stays eligible. The picker still shows the
   ineligible cards, disabled, so the rule is visible. */
function isReviveNecromancer(c){
  return !c.joker&&c.role===12&&
    (c.rank>=8||(c.rank===7&&c.sevenMain));
}
function revivePiles(S,actor){
  if(S.mode==="mix")return [S.sharedDiscard];
  var foe=actor===S.players[0]?S.players[1]:S.players[0];
  return [actor.discard,foe.discard];
}
function reviveWindowCards(S,actor,exclude){
  var pile=[].concat.apply([],revivePiles(S,actor));
  return pile.filter(function(c){
    return c.discardTurn!==undefined&&
      c.discardTurn>=S.turn-2&&c.discardTurn<S.turn&&
      !(exclude&&exclude.indexOf(c)>=0);
  });
}
function eligibleReviveCards(S,actor,exclude){
  return reviveWindowCards(S,actor,exclude).filter(function(c){
    return !c.joker&&!isReviveNecromancer(c);
  });
}
function bestReviveChoice(cards){
  var best=cards[0],bestVal=-Infinity;
  cards.forEach(function(c){
    var v=0;
    var comps=components(c);
    var dmgAmt=comps.reduce(function(sum,e){
      return e.type==="dmg"||e.type==="fdmg"?sum+e.amt:sum},0);
    comps.forEach(function(e){
      var w={dmg:1,fdmg:1,pierce:1.1,break:1,shield:.8,fshield:.8,heal:.8,fheal:.8,
        vheal:.8,poison:1.6,cure:.5,buff:.7,draw:6,revive:6,discard:6,steal:9,
        endure:3,full:4,self:-.5}[e.type]||0;
      v+=w*(e.type==="draw"||e.type==="revive"||e.type==="discard"||e.type==="steal"||
            e.type==="endure"||e.type==="full"?1:
            e.type==="vheal"?1+ceil(dmgAmt/2):e.amt);
    });
    if(v>bestVal){bestVal=v;best=c}
  });
  return best;
}
function playerTagText(p){
  return (p.key==="cpu"?"🤖":setup.avatar)+playerName(p)+suitsFor(p.color).join("");
}

function applyPlay(S,actor,foe,cards,resolved){
  var sum={hpDealt:0,selfDealt:0,healed:0,shieldGained:0,poisonAdded:0,cured:0,buffGained:0,
    drawn:0,revived:0,discarded:0,stolen:0,blocked:0,hp1Saved:false,selfHp1Saved:false,detail:[]};
  var reviveQueue=(resolved.revivePicks||[]).slice();
  var reviveTaken=[];
  var foeHpBefore=foe.hp,actorHpBefore=actor.hp;
  if(resolved.buffUsed>0){
    actor.buff-=resolved.buffUsed;
    var tgt=null;resolved.entries.forEach(function(e){if(e.buffed)tgt=e});
    if(tgt)sum.detail.push("⬆️"+(lang==="ja"?"強化+":"Buff +")+resolved.buffUsed+" → "+cardLabel(tgt.card));
  }
  function hpDamage(target,amt,fromFoe,isSelf){
    if(amt<=0)return 0;
    /* Self-damage always leaves HP at 1. */
    var floor=isSelf||(fromFoe&&target.endure)||S.turn===1;
    var dealt=amt;
    if(floor&&target.hp-dealt<1){dealt=Math.max(0,target.hp-1);
      if(amt>dealt){if(isSelf)sum.selfHp1Saved=true;else sum.hp1Saved=true}}
    target.hp-=dealt;return dealt;
  }
  function normalDamage(target,amt){
    if(target.fullGuard){sum.blocked+=amt;return 0}
    var absorbed=Math.min(target.shield,amt);
    target.shield-=absorbed;
    return hpDamage(target,amt-absorbed,true);
  }
  /* Detail-log parenthetical with the actual amount, e.g.
     回復3（実回復0）. When the actual amount equals the stated one
     it says nothing new, so the parenthetical is dropped. */
  function actualSuffix(ja,en,amt,actual){
    if(actual===amt)return "";
    return lang==="ja"?"（"+ja+actual+"）":" ("+en+" "+actual+")";
  }
  /* HP damage dealt by each Vampire Knight card itself (its 💥 plus its
     face bonus), keyed by card id: the 🦇 drain heal is
     1+ceil(that/2), and 0 HP damage means no heal at all. */
  var vampHpDmg={};
  /* Shield-break resolves before damage (and pierce): its double
     efficiency must hit the shield while the shield is still there,
     not after normal damage has already eaten through it. E.g.
     shield 9 vs 💥18 + 🔨6: break first (🛡️-9, HP-1), then the
     damage lands on HP in full.
     The Vampire Knight's damage ("vdmg": its 💥 plus its K face
     bonus) resolves last among damage, after the other normal
     damage and pierce, so the shield is eaten by the others first
     and the 🦇 drain follows the HP damage it actually dealt. E.g.
     shield 3 vs 🧛💥10 + 🪓💥16: the Berserker takes the shield
     (HP-13), then the Vampire Knight lands HP-10 and drains 6.
     Heal/cure resolve after self-damage (and after drain heal, so
     drain is not wasted against the HP cap): a Berserker's
     self-damage can be healed back the same turn. The full order
     is listed for players in the rules (処理の順番). */
  var order=["shield","fshield","poison","buff","endure","full",
             "break","dmg","pierce","vdmg","self","vheal","heal","fheal","cure",
             "discard","steal","revive","draw"];
  order.forEach(function(type){
    var list;
    if(type==="dmg"||type==="vdmg"){
      /* Normal damage in one phase: main 💥 entries in hand order,
         then K face bonuses in hand order — split by whether the
         card is a Vampire Knight, whose damage goes last. */
      var wantVamp=type==="vdmg";
      list=resolved.entries.filter(function(e){
        return e.type==="dmg"&&isVampireKnightCard(e.card)===wantVamp;
      }).concat(resolved.entries.filter(function(e){
        return e.type==="fdmg"&&isVampireKnightCard(e.card)===wantVamp;
      }));
    }else{
      list=resolved.entries.filter(function(e){return e.type===type});
    }
    list.forEach(function(e){
      var amt=e.amt,label=cardLabel(e.card);
      /* Face bonus is a prefix on the effect word itself:
         Q♦「🔨破盾士」絵札回復3（実回復0）, 絵札ダメージ3,
         絵札シールド+3. */
      var faceWord=(e.type==="fshield"||e.type==="fheal"||e.type==="fdmg")
        ?(lang==="ja"?"絵札":"face "):"";
      switch(type){
        case "shield":case "fshield":{
          var before=actor.shield;actor.shield=Math.min(30,actor.shield+amt);
          sum.shieldGained+=actor.shield-before;
          if(actor.shield>before)sum.detail.push(label+" 🛡️"+faceWord+"+"+amt+
            actualSuffix("実+","actual +",amt,actor.shield-before));
          break}
        case "heal":case "fheal":{
          var hb=actor.hp;actor.hp=Math.min(54,actor.hp+amt);sum.healed+=actor.hp-hb;
          /* Detail log keeps the attempt even at full HP （実回復0);
             the simple log hides the no-change line instead. */
          if(amt>0)sum.detail.push(label+" ✨"+faceWord+(lang==="ja"?"回復":"Heal ")+amt+actualSuffix("実回復","actual heal",amt,actor.hp-hb));
          break}
        case "cure":{
          var cb2=actor.poison;actor.poison=Math.max(0,actor.poison-amt);sum.cured+=cb2-actor.poison;
          if(actor.poison<cb2)sum.detail.push(label+" ☠️"+(lang==="ja"?"-毒消し":"-Cure ")+amt+(lang==="ja"?"（毒 ":" (poison ")+cb2+"→"+actor.poison+(lang==="ja"?"）":")"));
          break}
        case "poison":{
          var pb=foe.poison;foe.poison+=amt;sum.poisonAdded+=amt;
          if(amt>0)sum.detail.push(label+" ☠️"+(lang==="ja"?"毒+":"Poison +")+amt+(lang==="ja"?"（":" (")+playerName(foe)+(lang==="ja"?"の毒 ":" poison ")+pb+"→"+foe.poison+(lang==="ja"?"）":")"));
          break}
        case "buff":
          actor.buff+=amt;sum.buffGained+=amt;
          if(amt>0)sum.detail.push(label+" ⬆️"+(lang==="ja"?"強化+":"Buff +")+amt);
          break;
        case "endure":
          if(!actor.endure)sum.detail.push(label+" ✊"+(lang==="ja"?"耐える（次の相手ターン、HP1残り）":"Endure (HP floor 1 next enemy turn)"));
          actor.endure=true;
          break;
        case "full":
          if(!actor.fullGuard)sum.detail.push(label+" 🧱"+(lang==="ja"?"完全防御（次の相手ターン）":"Full guard (next enemy turn)"));
          actor.fullGuard=true;
          break;
        case "dmg":case "vdmg":{
          var shieldBeforeDmg=foe.shield;
          var dealt=normalDamage(foe,amt);sum.hpDealt+=dealt;
          if(isVampireKnightCard(e.card))
            vampHpDmg[e.card.id]=(vampHpDmg[e.card.id]||0)+dealt;
          var absorbed=shieldBeforeDmg-foe.shield;
          if(dealt>0||absorbed>0)sum.detail.push(label+" 💥"+faceWord+(lang==="ja"?"ダメージ":"Damage ")+amt+
            (absorbed>0?(lang==="ja"?"（🛡️-":" (🛡️-")+absorbed+(lang==="ja"?"、HP-":" , HP-")+dealt+(lang==="ja"?"）":")")
                       :actualSuffix("HP-","HP-",amt,dealt)));
          break}
        case "pierce":{
          var pd=0;
          if(foe.fullGuard){sum.blocked+=amt}
          else pd=hpDamage(foe,amt,true);
          sum.hpDealt+=pd;
          if(pd>0)sum.detail.push(label+" 🏹"+(lang==="ja"?"貫通":"Pierce ")+amt+actualSuffix("HP-","HP-",amt,pd));
          break}
        case "break":{
          var bd=0,shieldLost=0;
          if(foe.fullGuard&&foe.shield<=0){sum.blocked+=amt}
          else if(foe.shield>=amt*2){shieldLost=amt*2;foe.shield-=shieldLost}
          else{shieldLost=foe.shield;var cost=ceil(foe.shield/2);foe.shield=0;bd=hpDamage(foe,Math.max(0,amt-cost),true)}
          sum.hpDealt+=bd;
          if(bd>0||shieldLost>0)sum.detail.push(label+" 🔨"+(lang==="ja"?"破盾":"Break ")+amt+
            (shieldLost===0&&bd===amt?""
              :(lang==="ja"?"（🛡️-":" (🛡️-")+shieldLost+(lang==="ja"?"、HP-":" , HP-")+bd+(lang==="ja"?"）":")")));
          break}
        case "self":{
          var sd=hpDamage(actor,amt,false,true);sum.selfDealt+=sd;
          if(sd>0)sum.detail.push(label+" 🩸"+(lang==="ja"?"自傷":"Self-damage ")+amt+
            (sd===amt?(lang==="ja"?"（🛡️無視）":" (ignores shield)")
                     :(lang==="ja"?"（🛡️無視、HP-":" (ignores shield, HP-")+sd+(lang==="ja"?"）":")")));
          break}
        case "vheal":{
          /* Fixed drain (Parasite 🦇2, base > 0) heals its stated
             amount; the Vampire Knight's (base 0) is derived from
             the HP damage that card itself dealt. */
          var fixedDrain=e.base>0;
          var ownHpDmg=vampHpDmg[e.card.id]||0;
          var drain=fixedDrain?amt:(ownHpDmg>0?1+ceil(ownHpDmg/2):0);
          if(!fixedDrain){
            /* Write the derived amount back so the preview totals
               and the simple log show the actual heal. */
            e.amt=drain;e.base=drain;e.preJoker=drain;
          }
          if(drain>0){
            var vb=actor.hp;actor.hp=Math.min(54,actor.hp+drain);sum.healed+=actor.hp-vb;
            sum.detail.push(label+" 🦇"+(lang==="ja"?"吸血回復":"Drain heal ")+drain+
              (fixedDrain?"":(lang==="ja"?"（HPダメージ"+ownHpDmg+"の半分＋1）"
                         :" (1 + half of "+ownHpDmg+" HP damage)"))+
              actualSuffix("実回復","actual heal",drain,actor.hp-vb));
          }
          break}
        case "discard":{
          if(foe.hand.length){
            var di=S.preview?foe.hand.length-1:Math.floor(rng()*foe.hand.length);
            var dc=foe.hand.splice(di,1)[0];
            if(!S.preview){dc.discardTurn=S.turn;discardOf(foe).push(dc)}
            sum.discarded++;
            sum.detail.push(label+" 🗑️"+(lang==="ja"?"相手の":"Discarded foe's ")+(S.preview?"":cardLabel(dc))+(lang==="ja"?"を破棄":""));
          }
          break}
        case "steal":{
          if(foe.hand.length){
            var si=S.preview?foe.hand.length-1:Math.floor(rng()*foe.hand.length);
            var sc=foe.hand.splice(si,1)[0];
            if(actor.hand.length<8){actor.hand.push(sc);sum.stolen++;
              sum.detail.push(label+" 🤏"+(lang==="ja"?"相手の":"Stole foe's ")+(S.preview?"":cardLabel(sc))+(lang==="ja"?"を盗んだ":""));
            }else{
              if(!S.preview){sc.discardTurn=S.turn;discardOf(foe).push(sc)}
              sum.discarded++;
              sum.detail.push(label+" 🤏"+(lang==="ja"?"手札上限のため相手の":"Hand full; discarded foe's ")+(S.preview?"":cardLabel(sc))+(lang==="ja"?"を破棄":""));
            }
          }
          break}
        case "revive":{
          var piles=revivePiles(S,actor);
          var pick=null;
          if(reviveQueue.length){
            var cand=reviveQueue.shift();
            if(piles.some(function(pl){return pl.indexOf(cand)>=0})&&
               cand.discardTurn!==undefined&&
               cand.discardTurn>=S.turn-2&&cand.discardTurn<S.turn&&
               !cand.joker&&!isReviveNecromancer(cand))pick=cand;
          }
          if(!pick){
            var elig=eligibleReviveCards(S,actor,reviveTaken);
            if(elig.length)pick=S.preview?elig[0]:bestReviveChoice(elig);
          }
          if(pick&&actor.hand.length<8){
            reviveTaken.push(pick);
            if(S.preview)actor.hand.push(null);
            else{
              /* Remove from whichever pile held it (in separate
                 mode that may be the foe's discard pile). */
              piles.forEach(function(pl){
                var pi=pl.indexOf(pick);if(pi>=0)pl.splice(pi,1);
              });
              actor.hand.push(pick);
            }
            sum.revived++;
            if(!S.preview)sum.detail.push(label+" ⚰️"+(lang==="ja"?"捨札から":"Revived ")+cardLabel(pick)+(lang==="ja"?"を復活":" from the discard pile"));
          }else if(!pick){
            /* No eligible discard (e.g. the first player's turn 1):
               draw from the deck instead; the mark stays ⚰️. */
            var rd=0;
            if(S.preview){rd=Math.min(1,8-actor.hand.length);if(rd)actor.hand.push(null)}
            else{var saveG2=G;G=S;rd=drawCards(actor,1);G=saveG2}
            sum.drawn+=rd;
            if(rd>0&&!S.preview)sum.detail.push(label+" ⚰️"+(lang==="ja"?"復活できる捨札が無いため山札から1枚引いた":"No card to revive; drew 1 from the deck"));
          }
          break}
        case "draw":{
          var dn=0;
          if(S.preview){dn=Math.min(amt,8-actor.hand.length);for(var q=0;q<dn;q++)actor.hand.push(null)}
          else{var saveG=G;G=S;dn=drawCards(actor,amt);G=saveG}
          sum.drawn+=dn;
          if(dn>0)sum.detail.push(label+" 🃏"+dn+(lang==="ja"?"枚引いた":" card(s) drawn"));
          break}
      }
    });
  });
  sum.foeHpBefore=foeHpBefore;sum.actorHpBefore=actorHpBefore;
  /* Like the HP1 floor, a full-guard negation changes no number,
     so it gets its own result line instead of vanishing. */
  if(sum.blocked>0)sum.detail.push(t("fullBlocked"));
  if(sum.hp1Saved)sum.detail.push(S.turn===1?t("hp1First"):t("hp1"));
  if(sum.selfHp1Saved)sum.detail.push(t("hp1Self"));
  return sum;
}

function cardLabel(card){
  if(card.joker){
    var r=jokerRoleById(card.jokerRole);
    return "🃏"+(r?roleIcon(r)+roleName(r):(lang==="ja"?"ジョーカー":"Joker"));
  }
  var role=roleById(card.role);
  return rankLabel(card.rank)+card.suit+"「"+roleIcon(role)+roleName(role)+"」";
}
function cardShort(card){
  if(card.joker)return "🃏"+roleIcon(jokerRoleById(card.jokerRole));
  return rankLabel(card.rank)+card.suit+roleIcon(roleById(card.role));
}

function setG(s){G=s}
function setLang(l){lang=l}
function resetCardSeq(n){cardSeq=n||1}
export {ROLES,JOKER_ROLES,roleById,jokerRoleById,components,jokerComponents,combo,validPlay,
 resolveEntries,totalsOf,suitsFor,buildDeckCards,mkPlayer,drawCards,deckOf,discardOf,
 isReviveNecromancer,reviveWindowCards,eligibleReviveCards,bestReviveChoice,applyPlay,
 cardLabel,cardShort,shuffleArr,setG,setLang,setSeed,getSeedState,setSeedState,resetCardSeq};
