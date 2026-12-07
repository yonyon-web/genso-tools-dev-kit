// pnpm tool:dev <フォルダ> [--port 5175]  偽の SDK つきで、ツールを手元に配信する
import { createDevServer } from '../lib/dev-server.ts';

const args = process.argv.slice(2);
const portAt = args.indexOf('--port');
const port = portAt >= 0 ? Number(args[portAt + 1]) : 5175;
const dir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--port');
if (!dir || !Number.isInteger(port)) {
	console.error('使い方: pnpm tool:dev <フォルダ> [--port 5175]');
	process.exit(1);
}
createDevServer(dir, port).listen(port, () => {
	console.log(`http://localhost:${port} を開くと、偽の SDK（手元のデータ）でツールが動きます。ファイルを直したら、ブラウザで再読み込みしてください`);
});
