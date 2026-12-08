// npm run tool:dev -- <フォルダ> [--port 5175] [--site]  ツールを手元に配信する
//   既定（手元モード）: このサーバーの画面で動かす。データはサンプル。サイトもデータベースも要らない
//   --site（サイト接続モード）: ローカルのサイトの /dev/tool で動かす。データはサイトの本物。サイト（pnpm dev）の起動とログインが要る
import { createDevServer, DEFAULT_SITE_ORIGINS } from '../lib/dev-server.ts';

const args = process.argv.slice(2);
const portAt = args.indexOf('--port');
const port = portAt >= 0 ? Number(args[portAt + 1]) : 5175;
const site = args.includes('--site');
const dir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--port');
if (!dir || !Number.isInteger(port)) {
	console.error('使い方: npm run tool:dev -- <フォルダ> [--port 5175] [--site]');
	process.exit(1);
}
const siteOrigins = process.env.SITE_ORIGINS ?? DEFAULT_SITE_ORIGINS;
createDevServer(dir, port, { site, siteOrigins }).listen(port, () => {
	if (site) {
		console.log('サイト接続モードで配信しています（データはサイトの本物）。');
		console.log(`ローカルのサイト（pnpm dev）にログインして、${siteOrigins.split(/\s+/)[0]}/dev/tool?url=${encodeURIComponent(`http://localhost:${port}`)} を開いてください`);
	} else {
		console.log(`http://localhost:${port} を開くと、手元モード（データはサンプル）でツールが動きます。ファイルを直したら、ブラウザで再読み込みしてください`);
	}
});
