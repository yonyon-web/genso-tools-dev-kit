// npm run tool:dev -- <フォルダ> [--port 5175] [--site] [--tool-origin <アドレス>] [--refresh]  ツールを手元に配信する
//   既定（手元モード）: このサーバーの画面で動かす。データはサンプル。サイトもデータベースも要らない
//   --site（サイト接続モード）: ローカルのサイトの /dev/tool で動かす。データはサイトの本物。サイト（pnpm dev）の起動とログインが要る
//   SDK と共通 UI の CSS は、ツール配信の場所から取得する（取得先: --tool-origin か環境変数 GENSO_TOOL_ORIGIN。既定は手元の配信サーバー）
//   取得先が手元（localhost など）のときは、ブラウザの再読み込みのたびに取り直す（3秒以内の再取得は省く）。それ以外の取得先は、起動時に1回だけ取得する。--refresh を付ければ、どの取得先でも取り直す
import { AssetsUnavailableError, createLiveAssets, DEFAULT_TOOL_ORIGIN, ensureAssets, isLocalOrigin } from '../lib/assets.ts';
import { createDevServer, DEFAULT_SITE_ORIGINS } from '../lib/dev-server.ts';

const args = process.argv.slice(2);
const valueOf = (name: string) => {
	const at = args.indexOf(name);
	return at >= 0 ? args[at + 1] : undefined;
};
const port = valueOf('--port') !== undefined ? Number(valueOf('--port')) : 5175;
const site = args.includes('--site');
const toolOrigin = valueOf('--tool-origin') ?? process.env.GENSO_TOOL_ORIGIN ?? DEFAULT_TOOL_ORIGIN;
const refresh = args.includes('--refresh');
const dir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--port' && args[i - 1] !== '--tool-origin');
if (!dir || !Number.isInteger(port)) {
	console.error('使い方: npm run tool:dev -- <フォルダ> [--port 5175] [--site] [--tool-origin <アドレス>] [--refresh]');
	process.exit(1);
}
const siteOrigins = process.env.SITE_ORIGINS ?? DEFAULT_SITE_ORIGINS;

let assets;
try {
	assets = await ensureAssets({ origin: toolOrigin });
} catch (e) {
	console.error(e instanceof AssetsUnavailableError ? e.message : `取得先のアドレスが正しくありません: ${toolOrigin}`);
	// process.exit は使わない。取得の通信が閉じる途中で終了すると、Windows では Node が異常終了することがある
	process.exitCode = 1;
}
if (assets?.source === 'cache') console.log(`注意: ${assets.origin} に接続できなかったので、前回取得した共通部品を使っています。本番と違う版のことがあります`);

// 取得先が手元か --refresh のときは、要求のたびに取り直す（失敗しても、直前の内容で動き続ける）
const live = assets && (refresh || isLocalOrigin(toolOrigin)) ? createLiveAssets(assets, { origin: toolOrigin }) : undefined;
if (assets) createDevServer(dir, port, { site, siteOrigins, assets, getAssets: live }).listen(port, () => {
	if (live) console.log('共通部品（SDK と共通デザイン）は、ブラウザを再読み込みするたびに、取得先から取り直します');
	if (site) {
		console.log('サイト接続モードで配信しています（データはサイトの本物）。');
		console.log(`ローカルのサイト（pnpm dev）にログインして、${siteOrigins.split(/\s+/)[0]}/dev/tool?url=${encodeURIComponent(`http://localhost:${port}`)} を開いてください`);
	} else {
		console.log(`http://localhost:${port} を開くと、手元モード（データはサンプル）でツールが動きます。ファイルを直したら、ブラウザで再読み込みしてください`);
	}
});
