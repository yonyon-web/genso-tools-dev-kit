// 提出前の簡単な静的チェック（仕様書 13.2「公開前の静的チェック」）。
// 見つけても提出はできる（警告だけ）。運営者の審査で見られる前に、開発者が気づくためのもの。
export type Warning = { file: string; line: number; rule: string; message: string };

const RULES: { rule: string; pattern: RegExp; message: string }[] = [
	{ rule: 'external-url', pattern: /https?:\/\/(?!www\.w3\.org\/)/i, message: '外部の URL があります。ツールは外部と通信できず、外部のファイルも読み込めません' },
	{ rule: 'eval', pattern: /\beval\s*\(/, message: 'eval は使えません' },
	{ rule: 'new-function', pattern: /\bnew\s+Function\b/, message: 'new Function は使えません' },
	{ rule: 'fetch', pattern: /\bfetch\s*\(/, message: 'fetch は使えません（外部通信は禁止です）。データは genso SDK で取得してください' },
	{ rule: 'xhr', pattern: /\bXMLHttpRequest\b/, message: 'XMLHttpRequest は使えません' },
	{ rule: 'websocket', pattern: /\bWebSocket\b/, message: 'WebSocket は使えません' },
	{ rule: 'browser-storage', pattern: /\b(localStorage|sessionStorage|indexedDB)\b|document\.cookie/, message: 'ブラウザの保存領域には触れません。保存は genso.storage を使ってください' },
	{ rule: 'parent-access', pattern: /\bwindow\.(parent|top)\b/, message: '親ページには触れません' }
];

const TEXT_EXTENSIONS = ['.html', '.js', '.mjs', '.css', '.svg'];

/** ファイルの中身（パス → 文字列）を調べて、警告の一覧を返す */
export function staticCheck(files: Record<string, string>): Warning[] {
	const warnings: Warning[] = [];
	for (const [file, text] of Object.entries(files)) {
		if (!TEXT_EXTENSIONS.some((ext) => file.toLowerCase().endsWith(ext))) continue;
		text.split(/\r?\n/).forEach((lineText, i) => {
			for (const r of RULES) {
				if (r.pattern.test(lineText)) warnings.push({ file, line: i + 1, rule: r.rule, message: r.message });
			}
		});
	}
	return warnings;
}
