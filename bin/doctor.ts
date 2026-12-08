// npm run tool:doctor -- [--port 5175] [--site <サイトのアドレス>] [--tool-origin <アドレス>] [--json]  ツールを作る環境が整っているかを調べる
//   結果の JSON: { ok, checks: [{ id, status: ok|warn|error, message, fix? }], suggestedPort? }
//   error があれば終了コード 1。warn は、進められるが注意が要るもの。message と fix は、そのまま利用者に見せられる文章
import { diagnose, formatReport } from '../lib/doctor.ts';

const args = process.argv.slice(2);
const option = (name: string) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
};
const portText = option('--port');
const port = portText === undefined ? undefined : Number(portText);
if (port !== undefined && !Number.isInteger(port)) {
	console.error('使い方: npm run tool:doctor -- [--port 5175] [--site <サイトのアドレス>] [--tool-origin <アドレス>] [--json]');
	process.exit(1);
}
const report = await diagnose({ port, site: option('--site'), toolOrigin: option('--tool-origin') ?? process.env.GENSO_TOOL_ORIGIN });
console.log(args.includes('--json') ? JSON.stringify(report) : formatReport(report));
// process.exit は使わない。取得の通信が閉じる途中で終了すると、Windows では Node が異常終了することがある
process.exitCode = report.ok ? 0 : 1;
