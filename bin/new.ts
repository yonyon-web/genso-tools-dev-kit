// pnpm tool:new <id> [フォルダ]  ツールのひな形を作る（フォルダの既定は my-tools/<id>）
import { createTool, NewToolError } from '../lib/template.ts';

const [id, dir] = process.argv.slice(2);
if (!id) {
	console.error('使い方: pnpm tool:new <id> [フォルダ]');
	process.exit(1);
}
const target = dir ?? `my-tools/${id}`;
try {
	createTool(target, id);
	console.log(`ひな形を作りました: ${target}`);
	console.log(`動かす: pnpm tool:dev ${target}（本物のサイトのデータにつなぐ: pnpm tool:dev ${target} --site）`);
	console.log(`提出用の ZIP を作る: pnpm tool:pack ${target}（--json を付けると AI が結果を読める）`);
	console.log(`AI に作らせるときは、${target}/CLAUDE.md を読ませる（開発の規則が書いてある）`);
} catch (e) {
	if (!(e instanceof NewToolError)) throw e;
	console.error(e.message);
	process.exit(1);
}
