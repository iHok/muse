# mirrorxdeck-match（オンライン対戦サーバー）

『ミラクデク / MirrorXDeck』の部屋コード対戦サーバー。
Cloudflare Worker + Durable Object（部屋1つにつき1個）で、
判定はすべてサーバー側で行う。山札の順番はブラウザへ送らない。
相手の手札も原則送らないが、対戦中のCPU代行（下記）の間だけ、
代行側の手札を残った側のクライアントへ送る（画面には出さない）。

- 画面: Cloudflare Pages `https://mirrorxdeck.pages.dev/`
  （リポジトリの `mirrorxdeck/index.html`。オンライン対戦の
  UIはこの中にある）
- 対戦サーバー: このフォルダの Worker
  `https://mirrorxdeck-match.ihokya.workers.dev`
  （フロント側の `ONLINE_API` 定数と一致させること）

## ルール（対戦まわり）

- 部屋を作る人が山札ルール（混合／別）と自分の色を決める
- 部屋コードは6文字（0/O/1/I/L は使わない）。招待URLは
  `https://mirrorxdeck.pages.dev/?room=XXXXXX`
- 配置は同時提出。両者が「準備完了」で開始。準備後に配置を
  編集すると準備は取り消される
- 先手はランダム（再戦時は交代）。後攻は強化+4と✊耐える
- 持ち時間はフィッシャールール: 各162秒、1手ごとに5秒回復（上限なし）。
  持ち時間が0になると自動パス（手札上限時はランダム1枚）し、回復分で次は5秒から
- 対戦中の切断は負けにならない。切断した時点で両者の持ち時間が
  完全に止まり（着手による5秒回復も無し）、切断が13秒続くと切断側は
  残った側クライアントの思考ルーチン（強さ「普通」固定、残った側の
  手札は枚数だけのダミーで評価）によるCPU代行で打ち続ける。
  本人が復帰すればCPUが打った手も含めたその時点の状態を引き継ぎ、
  時計は止まっていた値から再開する。両者切断中は進行も止まり、
  片方が戻ればもう片方を代行する。サーバーは代行手について
  「相手が13秒以上切断中・相手の手番・合法な手」を検証する
- 対戦開始前（入室待ち・準備中）と対戦終了後の切断猶予は54秒。
  猶予を過ぎると部屋を閉じる（準備中の客側はホストが入室待ちに戻る）
- 再戦は両者の希望で成立し、色と先手が交代する
- 順番待ち（ランダムマッチング）あり: 山札・色・先手ランダム。
  待っている間CPU対戦でき、相手が見つかると約3秒後に自動で移動する
- リプレイはURLに全データ（配置・山札の種・操作）を圧縮して入れる形。
  オンライン分は対戦終了後にだけサーバーから渡される
- アカウント登録・チャットはなし
- 部屋の期限: 相手待ち30分／配置10分／終了後1時間

## デプロイ手順

注意: 順番待ち用の Durable Object クラス `Queue` が増えたため、
再デプロイ時に wrangler.toml の migration `v2`
（new_sqlite_classes = ["Queue"]）が適用される。APIで直接
アップロードする場合は、metadata の bindings に QUEUE
（durable_object_namespace, class_name "Queue"）を追加し、
migrations に new_tag "v2" / new_sqlite_classes ["Queue"] を
含めること。

前提: Cloudflareアカウントにログインできること。
このリポジトリをGitHubへコミットした後、どちらか一方でよい。

### A. ローカルから wrangler でデプロイ

```sh
cd mirrorxdeck-worker
npm install
npx wrangler login
npx wrangler deploy
```

デプロイ後に表示されるURLが
`https://mirrorxdeck-match.ihokya.workers.dev` であることを確認する。
違うサブドメインになった場合は、`mirrorxdeck/index.html` の
`ONLINE_API` をそのURLに書き換えてからPages側へ反映する。

動作確認:

```sh
curl https://mirrorxdeck-match.ihokya.workers.dev/health
# {"ok":true}
```

### B. Cloudflare ダッシュボードの Workers Builds（GitHub連携）

1. Cloudflare ダッシュボード → Workers & Pages → Create application
   → 「Continue with GitHub」でリポジトリ `iHok/muse` を選ぶ
2. Worker名を `mirrorxdeck-match` にする
3. ビルド設定:
   - ルートディレクトリ（Path）: `mirrorxdeck-worker`
   - ビルドコマンド: 空
   - デプロイコマンド: `npx wrangler deploy`
4. Deploy を押す。以後はこのフォルダへのコミットで自動デプロイされる

注意: フロント（Pages）は `mirrorxdeck/` がルートディレクトリなので、
Worker側の変更だけのコミットでもPagesの再デプロイが走ることがある
（害はない）。

### ローカル開発

```sh
cd mirrorxdeck-worker
npm install
npx wrangler dev        # http://localhost:8787
npm test                # 部屋ロジックのテスト（Nodeのみ）
```

ローカルのフロントから繋ぐ場合は、`mirrorxdeck/index.html` の
`ONLINE_API` を一時的に `http://localhost:8787` に変える。
CORS許可オリジンには `http://localhost:8788` / `:8000` を含めてある
（`src/index.js` の `ALLOWED_ORIGINS`）。

## 構成

- `src/game.js` — ゲームロジック。`mirrorxdeck/index.html` から
  抽出した純粋部分（効果・役判定・解決順）。クライアント側の
  ルールを変えたら、こちらも同じ変更を入れること
  （`Math.random` → 種付き `rng()` と言語スタブだけが違い）
- `src/room.js` — 部屋の状態機械（配置・対戦・タイマー・再接続・
  再戦）。通信に依存しないのでNodeでテストできる
- `src/index.js` — Worker本体とDurable Object。部屋作成／入室の
  HTTP、WebSocket、保存、アラーム（タイマー）
- `test/room.test.js` — 2人対戦の進行、不正手の拒否、時間切れ、
  切断時の時計停止・CPU代行・代行手検証、降参・再戦、両モード完走のテスト

## 通信の概要

- `POST /rooms` `{mode, color, avatar}` → `{code, seat, token}`
- `POST /rooms/:code/join` `{avatar}` → `{code, seat, token}`
- `GET /rooms/:code/ws` WebSocket。最初に `{type:"auth", token}`。
  トークンはサーバー側でハッシュ化して保存する
- 以後は操作だけを送る: `submit_placement` / `ready` / `unready` /
  `play_cards`（`cardIds`, `jokerRoles`, `revivePickIds`）/ `pass` /
  `proxy_play`（切断中の相手の代行手、形式は `play_cards` と同じ）/
  `surrender` / `rematch` / `leave`。各操作に `opId` を付けると
  再送が二重実行されない
- サーバーからは、そのプレイヤーから見える状態だけが
  `{type:"state", ...}` で届く
