# このツールを開発する AI への指示

このフォルダは、元素騎士ツールプラットフォームに提出する Web ツール「__ID__」です。
ツールは、サイト本体とは別オリジンの、権限を絞った iframe の中で動きます。次の規則を守って作ってください。
このファイルは提出用の ZIP には入りません（`pnpm tool:pack` が除きます）。

## 提出前に必ずやること

1. `pnpm tool:pack . --json` を実行する（フォルダは、このフォルダを指定する）。
2. 結果の JSON の `ok` が `true` で、`warnings` が空になるまで直す。`warnings` の各要素は `file`、`line`、`rule`、`message` を持つ。
3. 警告が残る場合は、残す理由をユーザーに説明する。警告があっても提出はできるが、運営者の審査画面に出て、却下の理由になりやすい。
4. この確認は、ユーザーが提出前に問題に気づくためのものです。サイトは提出物を自分でも検査し、最後は運営者が判断します。確認が通ったことを、承認の保証として扱わないでください。

## やってはいけないこと（静的解析が警告します）

- 外部との通信をしない。`fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`navigator.sendBeacon`、`importScripts` は使えません。外部の URL（`http://`、`https://`）も書かないでください。外部のスクリプトや画像も読み込めません。
- `eval` と `new Function` を使わない。
- `localStorage`、`sessionStorage`、`indexedDB`、`document.cookie`、`caches`、`navigator.storage` に触れない。保存は `genso.storage` を使う。
- `window.parent`、`window.top` に触れない。サイトとのやり取りは `genso` SDK だけで行う。

## 使えるもの（`window.genso`）

最初に `await genso.ready()` を呼びます。

- `genso.data.list(kind)`: 共通のゲームデータを読む。`kind` は `equipment`、`observations`、`observation-summaries`、`hypotheses`。権限は `data:read:equipment`。
- `genso.storage.get(key)` / `set(key, value)` / `remove(key)`: このツール専用の保存。権限は `storage`。JSON にできる値だけ。
- `genso.shared.list(kind)` / `add` / `update` / `updateMany`: 個人の共通データ（今は `ownedEquipment`）。権限は `shared:read:ownedEquipment` と `shared:write:ownedEquipment`。`update` と `updateMany` には、読んだときの `version` を渡す。古いと `conflict` で失敗し、`e.current` に最新の記録が入る。`updateMany` は 1 回に最大 100 件で、1 件でも失敗したら 1 件も更新しない。
- `genso.shared.remove(kind, id)`: 削除。そのデータを管理するツールだけが使える。ほかのツールは、`genso.storage` に非表示の id を保存して隠す。
- `genso.auth.status()`: ログインしているかどうかだけが分かる。ユーザー ID やメールアドレスは渡されません。

## 権限

`manifest.json` の `permissions` に、使う権限だけを書きます。多く申告すると、審査で疑われます。使わなくなった権限は削ります。
個人の共通データは、利用者が許可しないと読み書きできません。`consent_denied` のエラーを、画面で分かるように扱ってください。

## 表示

- 見た目は共通UIを使う: `<link rel="stylesheet" href="/ui/v1/ui.css">` を読み込み、`<body class="g-root">` にする。独自の色や余白は、共通の変数（`--g-*`）を使う。
- 観測、推定、確認済みのデータを見分けられる表示にする。読み込み中、データなし、失敗のときの表示を出す。
- 戻せない操作（削除など）は、見た目を変え、実行後に結果を伝える。

## 手元で動かす

`pnpm tool:dev .` で、偽の SDK つきで動かせます。偽の SDK は本物と違い、個人データの許可の確認を出さず、共通データの値の形も検証しません。
