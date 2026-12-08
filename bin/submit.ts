// npm run tool:submit -- <フォルダ> [--site <サイトのアドレス>] [--start | --finish] [--wait <秒>] [--json]
//   AI 経由の提出。利用者は、ブラウザで内容を確かめて許可する（パスワードも合言葉も、この道具や AI には渡さない）。
//   指定なし: 依頼を作り、許可されるまで待って、提出する（人が直接使うとき）
//   --start:  依頼を作って、承認画面のアドレスと番号を出して終わる（AI が、利用者に伝えるため）
//   --finish: 許可を待って（--wait 秒まで。既定 100 秒）、許可されたら提出する。まだなら終了コード 2
//   サイトのアドレス: --site、または環境変数 GENSO_SITE（既定: http://localhost:5173）
import { finish, PackError, start, SubmitError } from '../lib/submit.ts';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
};
const dir = args.find((a, i) => !a.startsWith('--') && !['--site', '--wait'].includes(args[i - 1] ?? ''));
const json = flag('--json');
const site = option('--site') ?? process.env.GENSO_SITE ?? 'http://localhost:5173';
const wait = option('--wait') === undefined ? undefined : Number(option('--wait'));

if (!dir || (wait !== undefined && !Number.isFinite(wait))) {
	console.error('使い方: npm run tool:submit -- <フォルダ> [--site <サイトのアドレス>] [--start | --finish] [--wait <秒>] [--json]');
	process.exit(1);
}

const out = (obj: Record<string, unknown>, text: string) => (json ? console.log(JSON.stringify(obj)) : console.log(text));

async function doStart() {
	const r = await start(dir!, site);
	out(
		{ ok: true, step: 'waiting-for-approval', code: r.code, verifyUrl: r.verifyUrl, expiresInSeconds: r.expiresInSeconds, tool: r.tool, warnings: r.warnings },
		[
			`提出の準備ができました。ツール: ${r.tool.name}（版 ${r.tool.version}）`,
			'次のことを、あなた（利用者）にお願いしてください:',
			`  1. 次のアドレスを、インターネットを見るソフトで開く: ${r.verifyUrl}`,
			`  2. 画面の内容（名前、説明文、使う権限）を確かめて、「許可して提出する」を押す（承認の番号: ${r.code}、${r.expiresInSeconds / 60} 分の間だけ有効）`,
			'許可されたら、続けて提出を進めます。'
		].join('\n')
	);
}

async function doFinish(seconds: number) {
	const r = await finish(dir!, seconds);
	if (r.status === 'waiting') {
		out({ ok: false, step: 'waiting-for-approval' }, 'まだ許可されていません。ブラウザで、許可して提出するを押してもらってから、もう一度実行してください。');
		process.exit(2);
	}
	if (r.status === 'submitted') {
		out({ ok: true, step: 'submitted', message: r.message }, r.message);
		return;
	}
	out({ ok: false, step: r.status, message: r.message }, r.message);
	process.exit(1);
}

try {
	if (flag('--start')) await doStart();
	else if (flag('--finish')) await doFinish(wait ?? 100);
	else {
		await doStart();
		await doFinish(wait ?? 600);
	}
} catch (e) {
	if (!(e instanceof SubmitError) && !(e instanceof PackError)) throw e;
	out({ ok: false, step: 'error', message: e.message }, e.message);
	process.exit(1);
}
