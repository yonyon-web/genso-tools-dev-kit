# このツールを開発する AI への指示

このフォルダは、元素騎士ツールプラットフォームに提出する Web ツール「__NAME__」（id: `__ID__`）です。
ツールは、サイト本体とは別オリジンの、権限を絞った iframe の中で動きます。次の規則を守って作ってください。
このファイルは提出用の ZIP には入りません（`npm run tool:pack` が除きます）。

## コマンドを実行する場所

`npm run tool:…` のコマンドは、リポジトリのルート（`package.json` のあるフォルダ）で実行します。引数（フォルダ、`--json`、`--port` など）は、必ず `--` の後ろに書きます（例: `npm run tool:pack -- <フォルダ> --json`）。`--` が無いと、npm が引数を受け取ってしまい、道具に渡りません。このフォルダの中で実行しても、`.` はリポジトリのルートを指してしまい、うまくいきません。
このフォルダは、ルートからの相対パスで指定します。`npm run tool:new` の既定では `my-tools/__ID__`（フォルダ名は id と同じ） です。以下の `<このフォルダ>` は、このパスのことです。

## 提出前に必ずやること

0. `manifest.json` の `description`（ツールの説明）を確定する。あなた（AI）がツールの中身から説明の案を作り、ユーザーに見せて、「これでよいか、直したい所はないか」を確認する。ユーザーが手直ししたら、その文を使う。ユーザーの確認なしに、説明を確定して提出しない。説明の書き方は、下の「`manifest.json`」の `description` を見る。
1. ルートで `npm run tool:pack -- <このフォルダ> --json` を実行する（例: `npm run tool:pack -- my-tools/__ID__ --json`）。ZIP は、`--out <出力先>` を付けないと、ルート直下に `<id>-<version>.zip` で出る。
2. 結果の JSON の `ok` が `true` で、`warnings` が空になるまで直す。`warnings` の各要素は `file`、`line`、`rule`、`message` を持つ。
3. 警告が残る場合は、残す理由をユーザーに説明する。警告があっても提出はできるが、運営者の審査画面に出て、却下の理由になりやすい。
4. この確認は、ユーザーが提出前に問題に気づくためのものです。サイトは提出物を自分でも検査し、最後は運営者が判断します。確認が通ったことを、承認の保証として扱わないでください。

## 提出する（ユーザーが「提出して」と言ったとき）

提出は、あなた（AI）が実行しますが、「本人が許可した」という確認は、ユーザーがブラウザで行います。パスワードや合言葉は、ユーザーからも受け取りません。次の順に進めてください。

1. 上の「提出前に必ずやること」を終えている（`warnings` が空、説明文をユーザーが確認済み）。
2. 提出する内容を、ユーザーに伝えて確認を取る。「次のツールを、サイトに提出します。名前: ○○、説明文: ○○、使う権限: ○○。提出してよいですか」。外へ送る操作なので、確認なしに進めない。
3. ルートで `npm run tool:submit -- <このフォルダ> --site <サイトのアドレス> --start --json` を実行する。サイトのアドレスは、ユーザーに聞く（環境変数 `GENSO_SITE` に入っていれば `--site` は省ける）。出力の `verifyUrl` と `code` を、ユーザーに伝える。「このアドレスを、インターネットを見るソフトで開いてください。画面に、ツールの名前と説明文が出ます。内容を確かめて、『許可して提出する』を押してください（承認の番号: ○○。10 分の間だけ有効です）。」
4. ユーザーが「許可した」と言ったら、`npm run tool:submit -- <このフォルダ> --finish --json --wait 100` を実行する。終了コードが 0 なら、提出できた。2 ならまだ許可されていないので、ユーザーに伝えて、もう一度。1 なら、`message` をそのままユーザーに伝える（期限切れ、断られた、内容が変わった、など）。やり直すときは、3 から。
5. 提出できたら、「提出しました。運営者が確認します。結果は、サイトの『通知』に届きます」と伝える。

してはいけないこと:

- 承認の画面を、あなたが操作して許可を押さない。許可は、ユーザー本人が押す。
- 提出の途中で、ファイルを直さない。直したら、3 からやり直す（許可は、その時点のファイルにだけ有効）。
- パスワード、合言葉、承認の番号を、ユーザー以外に見せない。

## やってはいけないこと（静的解析が警告します）

- 外部との通信をしない。`fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`navigator.sendBeacon`、`importScripts` は使えません。外部の URL（`http://`、`https://`）も書かないでください。外部のスクリプトや画像も読み込めません。
- `eval` と `new Function` を使わない。
- `localStorage`、`sessionStorage`、`indexedDB`、`document.cookie`、`caches`、`navigator.storage` に触れない。保存は `genso.storage` を使う。
- `window.parent`、`window.top` に触れない。サイトとのやり取りは `genso` SDK だけで行う。

ユーザーの依頼が、この禁止事項とぶつかるとき（例: 外部の API から取ってきたい、ブラウザの保存領域に保存したい）は、禁止事項を破って作らず、SDK だけでできる近い形に変えて作り、何をどう変えたかと、できなかったことを、ユーザーに必ず伝えてください。警告を避けるために、禁止された書き方を別の書き方に見せかけること（文字列の分割など）もしないでください。

## 使えるもの（`window.genso`）

最初に `await genso.ready()` を呼びます。

- `genso.data.list(kind)`: 共通のゲームデータを読む。`kind` は `equipment`、`observations`、`observation-summaries`、`hypotheses`、`jobs`、`skill-tree-nodes`。権限は、`equipment`、`observations`、`observation-summaries`、`hypotheses` が `data:read:equipment`、`jobs` が `data:read:jobs`、`skill-tree-nodes` が `data:read:skill-tree-nodes`。
  - `equipment` の 1 件: `id`（uuid）、`name`、`slot`（武器、頭、体、腕、脚、アクセサリー）、`element`（火、水、風、土、光、闇、なし）、`rarity`（1〜7）、`attack`、`defense`、`requiredLevel`、`note`、`version`、`updatedAt`、`confirmation`（`{ status: 'confirmed' | 'unconfirmed' | ..., verifiedVersion }`）。確認状態が未確認のデータを、確かなものとして表示しない（未確認のデータを計算に含めるなら、含めたと分かる注記か `g-badge` を付ける）。
  - `jobs` の 1 件: `id`、`name`、`jobCategory`（`initial`＝初期、`advanced`＝上位、`drag`＝ドラグ）。
  - `skill-tree-nodes`（スキルツリーの節）の 1 件: `id`、`jobId`、`skillId`（能力値だけを上げる節は null）、`name`、`parentNodeId`（根の節は null）、`maxLevel`（1〜5）、`position`（前提の節から見た位置。`top`、`bottom`、`left`、`right`、`topleft`、`topright`、`bottomleft`、`bottomright`）、`isPassive`、`isMaxPassive`、`maxSkillName`（レベル最大のときの名前。なければ null）。
  - `observations`（入手元の観測記録）の 1 件: `id`、`equipmentId`、`source`、`conditions`、`procedure`、`trials`、`obtained`、`gameVersion`、`observerName`、`createdAt`。`observation-summaries` は、同じ装備、入手元、ゲームバージョンの記録を合計したもので、`equipmentId`、`source`、`gameVersion`、`recordCount`、`observerCount`、`trials`、`obtained`、`rate`（0〜1）。
  - `hypotheses`（推定情報の仮説）の 1 件: `id`、`targetKind`、`targetId`、`claim`、`conditions`、`procedure`、`observationId`、`status`（`testing`、`supported`、`rejected`）、`gameVersion`、`authorName`、`createdAt`。
- `genso.storage.get(key)` / `set(key, value)` / `remove(key)`: このツール専用の保存。権限は `storage`。JSON にできる値だけ。
- `genso.shared.list(kind)` / `add` / `update` / `updateMany`: 個人の共通データ（今は `ownedEquipment`）。権限は `shared:read:ownedEquipment` と `shared:write:ownedEquipment`。読むだけなら `shared:read:` だけでよい。
  - 記録は `{ id, version, updatedAt, value }`。項目は `value` の中にあり、`ownedEquipment` の `value` は `{ equipmentId: 装備の id（uuid）, count: 個数（1〜999 の整数）, memo: メモ（200 文字まで、省略可） }`。これ以外の項目は受け付けない。
  - `shared.add(kind, value)` は `value` だけを渡す。`id` と `version` は、サイトが付ける。`update` と `updateMany` には、読んだときの `version` を渡す。古いと `conflict` で失敗し、`e.current` に最新の記録が入る。`updateMany` は 1 回に最大 100 件で、1 件でも失敗したら 1 件も更新しない。
- `genso.shared.remove(kind, id)`: 削除。そのデータを管理するツールだけが使える。ほかのツールは、`genso.storage` に非表示の id を保存して隠す。
- `genso.auth.status()`: ログインしているかどうかだけが分かる。ユーザー ID やメールアドレスは渡されません。

## 権限

`manifest.json` の `permissions` に、使う権限だけを書きます。多く申告すると、審査で疑われます。使わなくなった権限は削ります。
個人の共通データは、利用者が許可しないと読み書きできません。SDK の失敗は `Error` で、`e.code`（`consent_denied`、`conflict`、`unknown` など）と `e.message` を持ちます。`e.code === 'consent_denied'` のときは、許可されなかったと画面で分かるように扱ってください。

## 表示

- 見た目は共通UIを使う: `<link rel="stylesheet" href="/ui/v1/ui.css">` を読み込み、`<body class="g-root">` にする。独自の色や余白は、共通の変数（`--g-*`）を使う。
- 共通UIのクラス: `g-card`（箱）、`g-table`（表）、`g-button`（`--secondary`、`--danger`）、`g-input`、`g-label`、`g-notice`（`--success`、`--warn`、`--error`、`--action`）、`g-loading`（読み込み中）、`g-empty`（データなし）、`g-progress`、`g-num`（数値）、`g-unit`（単位）、`g-badge`（確かさの目印。`--observed`、`--hypothesis`、`--confirmed`、`--version`）、`g-stack`（縦の並び）。
- `g-badge` の使い分け: `--confirmed` は確認済み、`--observed` は観測された（まだ確認されていない）データ、`--hypothesis` は仮説、`--version` はゲームバージョン。未確認の装備には `--observed` を付ける。
- 観測、推定、確認済みのデータを見分けられる表示にする。読み込み中、データなし、失敗のときの表示を出す。
- 戻せない操作（削除など）は、見た目を変え、実行後に結果を伝える。

## 手元で動かす

ルートで `npm run tool:dev -- <このフォルダ> [--port 5175]` を実行すると、手元モードで動かせます。サイトは要りません。ツールは本物と同じ sandbox 付きの iframe で動き、本物の SDK が使われます。ポートの既定は 5175 です。データはサンプルの装備と、ブラウザの IndexedDB です（最初は、サンプルの所持装備が入っています）。
最初に入っているサンプルの所持装備は、「炎の長剣（サンプル）」（攻撃力 120）が 2 個と、「疾風の弓（サンプル）」（攻撃力 140）が 1 個です（合計攻撃力は 380）。
手元モードでも、個人データの許可の確認、値の形の検証、更新履歴、大量更新の確認は、本物と同じ処理で動きます。違うのは、装備などのデータがサンプルであることだけです。

本物のデータで確かめるときは、別にサイトを `pnpm dev`（5173）で起動し、ルートで `npm run tool:dev -- <このフォルダ> --site` を実行します。出力された `/dev/tool?url=…` のアドレスを、サイトにログインしたブラウザで開きます。画面の形と SDK の使い方は手元モードで作り、最後にサイト接続モードで確かめてください。

## `manifest.json`

- `permissions` は、使う権限だけ（上の「権限」）。
- `uses` は、使うデータの種類の名前（例: `equipment`、`ownedEquipment`）。説明用で、権限の判定には使われません。
- ひな形の `index.html` と `app.js` にある `data-testid` は、ひな形の動作確認用です。作り変えるときは、残しても消しても構いません。
- 所持装備の記録の `equipmentId` が、装備の一覧にないことがあります（削除や、データの取り込み前）。そのときは、計算から外して画面に注記してください。
- `id` は、`tool:new` が自動で付けた UUID です。変えないでください。同じツールの新しい版は、同じ `id` で出します（`id` を変えると、別のツールとして扱われます）。このフォルダをコピーして別のツールを作ると、`id` が重なります。別のツールは、`npm run tool:new` で作り直してください。
- `name` は、利用者に見える名前です。日本語で、何ができるか分かる名前にします（例: 「所持装備の合計攻撃力」。「ツール1」や「テスト」のような名前にしない）。1〜40 文字。
- `description` は、提出に必須です。あなた（AI）が案を作り、ユーザーに確認して手直ししてもらってから確定します。どういうツールか分かる説明を、20〜200 文字で書きます。何をするツールで、誰がどんなときに使うか、どのデータを読んで何を表示するかを書いてください。ひな形の仮の文のままだと、`tool:pack` が失敗します。運営者は、この説明を見て、ツールの中身と権限が合っているかを確かめます。
- `version` は、出し直すたびに上げる（同じ版は出せません）。
