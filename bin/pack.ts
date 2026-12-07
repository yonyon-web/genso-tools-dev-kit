// pnpm tool:pack <フォルダ> [--out 出力先]  検証して、提出用の ZIP を作る（出力先の既定は現在のフォルダ）
import { PackError, packTool } from '../lib/pack.ts';

const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? args[outAt + 1] : '.';
const dir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
if (!dir || !out) {
	console.error('使い方: pnpm tool:pack <フォルダ> [--out 出力先]');
	process.exit(1);
}
try {
	const r = packTool(dir, out);
	for (const w of r.warnings) console.warn(`警告 ${w.file}:${w.line} ${w.message}`);
	console.log(`${r.manifest.name} ${r.manifest.version}（${r.fileCount} ファイル、警告 ${r.warnings.length} 件）`);
	console.log(`作りました: ${r.zipPath}`);
	console.log('サイトの「ツールを提出する」画面から、この ZIP を出してください');
} catch (e) {
	if (!(e instanceof PackError)) throw e;
	console.error(`ZIP を作れませんでした: ${e.message}`);
	process.exit(1);
}
