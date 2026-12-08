// npm run tool:new -- <ツールの名前> [フォルダ]  ツールのひな形を作る
//   ツールの名前: 機能が分かる日本語の名前（40 文字まで）。画面に出る名前になる
//   id は UUID を自動で採番する。フォルダの既定は my-tools/<id>
import { createTool, NewToolError } from '../lib/template.ts';

const [name, dir] = process.argv.slice(2);
if (!name) {
	console.error('使い方: npm run tool:new -- <ツールの名前> [フォルダ]（例: npm run tool:new -- "所持装備の合計攻撃力"）');
	process.exit(1);
}
try {
	const made = createTool(dir, name);
	console.log(`ひな形を作りました: ${made.dir}`);
	console.log(`ツールの名前: ${made.name}（id は自動で付けました: ${made.id}。id は変えないでください）`);
	console.log(`動かす: npm run tool:dev -- ${made.dir}（本物のサイトのデータにつなぐ: npm run tool:dev -- ${made.dir} --site）`);
	console.log(`提出用の ZIP を作る: npm run tool:pack -- ${made.dir}（--json を付けると AI が結果を読める）`);
	console.log(`AI に作らせるときは、${made.dir}/CLAUDE.md を読ませる（開発の規則が書いてある）`);
} catch (e) {
	if (!(e instanceof NewToolError)) throw e;
	console.error(e.message);
	process.exit(1);
}
