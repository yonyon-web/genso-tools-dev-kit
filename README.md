# dev-kit（ツール開発者向けの道具）

ツールを手元で作り、動かし、提出用の ZIP にするためのコマンド。この `dev-kit/` は、後で別パッケージに切り出せるようにしてある。

## 使い方

```powershell
pnpm tool:new my-tool
pnpm tool:dev my-tools/my-tool
pnpm tool:pack my-tools/my-tool
```

- `tool:new <id> [フォルダ]`: ひな形を作る（フォルダの既定は `my-tools/<id>`）
- `tool:dev <フォルダ> [--port 5175]`: 偽の SDK つきで配信する。データはサンプルの装備とブラウザの localStorage で、本番には触れない。権限は `manifest.json` の `permissions` のとおりに判定する。本番と同じ CSP を付ける。ファイルを直したら、ブラウザで再読み込みする
- `tool:pack <フォルダ> [--out 出力先] [--json]`: サイトの提出時と同じ検証と静的解析をして、`<id>-<version>.zip` を作る。警告は表示するだけで、ZIP は作る。できた ZIP をサイトの `/tools/submit` に出す。`--json` を付けると、結果（`ok`、`warnings` など）を JSON の 1 行で出し、AI が読める。失敗したときも `{"ok": false, "error": ...}` を出して終了コード 1
- `tool:new` が作るフォルダには、開発する AI への規則ファイル（`CLAUDE.md`、`AGENTS.md`）が入る。禁止事項、使える SDK、提出前に `pnpm tool:pack . --json` で警告をなくす手順が書いてある。この 2 つは提出用の ZIP には入らない。開発者の AI が確認しても、サイトは結果を信用せず、提出物を自分でも検査し、最後は運営者が判断する

偽の SDK が本物と違う点: 個人データの許可の確認画面は出さず自動で許可する。共通データの値の形は検証しない。

## 切り出すときの注意

- `dev-kit/` の外に依存するのは `lib/site-rules.ts` だけ。サイトの検証コード（`src/lib/tools/manifest.ts`、`shared-data.ts`）を読み込んでいる。切り出すときはここを差し替える
- `lib/dev-kit.spec.ts` の1件（ZIP がサイトの `parseZip` に通る確認）だけがサイト本体を読む。サイト側のテストへ移す
- ルートの `package.json` のスクリプトと `fflate` の依存、`vite.config.ts` のテスト対象、`tsconfig.json` の対象も、dev-kit のために足してある
