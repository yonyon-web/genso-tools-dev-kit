// tool:doctor の中身。ツールを作る環境が整っているかを調べ、結果を、AI が読める形で返す。
// 案内の文章は、エンジニアでない利用者にそのまま見せられるよう、専門用語を避けて書く（message が「何が起きたか」、fix が「どうすればよいか」）。
// 調べる対象は差し替えられる（Env）。テストでは、偽の環境で、各つまずきを再現する。
import { accessSync, constants, mkdtempSync, rmSync, statfsSync } from 'node:fs';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DEFAULT_TOOL_ORIGIN, ensureAssets } from './assets.ts';

export const REQUIRED_NODE_MAJOR = 24;
export const DEFAULT_PORT = 5175;
/** 必要な空き容量（バイト）。取り込む部品が約 100 MB のため、余裕を見る */
export const MIN_FREE_BYTES = 300 * 1024 * 1024;
/** ツールの開発に必要な部品（package.json の依存のうち、手元で動かす道具が使うもの） */
export const REQUIRED_PACKAGES = ['vite', 'zod', 'fflate'];

export type Status = 'ok' | 'warn' | 'error';
/** command は、AI が直すときに実行するコマンド（利用者には見せない）。message と fix は、利用者にそのまま見せられる文章 */
export type Check = { id: string; status: Status; message: string; fix?: string; command?: string };
export type Report = { ok: boolean; checks: Check[]; suggestedPort?: number };

export type Env = {
	nodeVersion: string;
	cwd: string;
	/** npm のバージョン。入っていなければ null */
	npmVersion: () => string | null;
	/** 部品が取り込まれているか（名前ごと） */
	hasPackage: (name: string) => boolean;
	/** 窓口の番号（ポート）が空いているか */
	portFree: (port: number) => Promise<boolean>;
	/** フォルダにファイルを作れるか */
	canWrite: (dir: string) => boolean;
	/** 作業用フォルダの空き容量（バイト）。分からなければ null */
	freeBytes: (dir: string) => number | null;
	/** 提出先のサイトにつながるか（状態コード。つながらなければ null） */
	siteStatus: (site: string) => Promise<number | null>;
	/** ツールの共通部品（SDK と共通デザイン）を、配信の場所から取得できるか。network: 今取得できた、cache: 前回の保存だけ使える、null: どちらも無理 */
	assetsSource: (toolOrigin: string) => Promise<'network' | 'cache' | null>;
};

export type Options = { port?: number; site?: string; toolOrigin?: string };

export function realEnv(): Env {
	const require = createRequire(join(process.cwd(), 'package.json'));
	return {
		nodeVersion: process.versions.node,
		cwd: process.cwd(),
		npmVersion: () => {
			// 引数を渡さず、1 つの文字列で呼ぶ（Windows で npm.cmd を呼ぶために shell が要る。引数つきだと、警告が出る）
			const r = spawnSync('npm -v', { encoding: 'utf-8', shell: true, timeout: 15_000 });
			return r.status === 0 ? r.stdout.trim() : null;
		},
		hasPackage: (name) => {
			try {
				require.resolve(`${name}/package.json`);
				return true;
			} catch {
				try {
					require.resolve(name);
					return true;
				} catch {
					return false;
				}
			}
		},
		portFree: (port) =>
			new Promise((resolve) => {
				const s = createServer();
				s.once('error', () => resolve(false));
				s.once('listening', () => s.close(() => resolve(true)));
				s.listen(port, '127.0.0.1');
			}),
		canWrite: (dir) => {
			try {
				accessSync(dir, constants.W_OK);
				const t = mkdtempSync(join(dir, '.genso-doctor-'));
				rmSync(t, { recursive: true, force: true });
				return true;
			} catch {
				return false;
			}
		},
		freeBytes: (dir) => {
			try {
				const s = statfsSync(dir);
				return Number(s.bavail) * Number(s.bsize);
			} catch {
				return null;
			}
		},
		assetsSource: async (toolOrigin) => {
			try {
				return (await ensureAssets({ origin: toolOrigin })).source;
			} catch {
				return null;
			}
		},
		siteStatus: async (site) => {
			try {
				const res = await fetch(site, { signal: AbortSignal.timeout(8000) });
				return res.status;
			} catch {
				return null;
			}
		}
	};
}

export async function diagnose(options: Options = {}, env: Env = realEnv()): Promise<Report> {
	const checks: Check[] = [];

	// 1. Node.js の版
	const major = Number(env.nodeVersion.split('.')[0]);
	if (!Number.isFinite(major) || major < REQUIRED_NODE_MAJOR) {
		checks.push({
			id: 'node',
			status: 'error',
			message: `ツールを動かすためのソフト（Node.js）の版が古く、この道具では動きません（今の版: ${env.nodeVersion}、必要な版: ${REQUIRED_NODE_MAJOR} 以上）`,
			fix: `Node.js ${REQUIRED_NODE_MAJOR} を入れてください。パソコン全体に入るソフトなので、入れる前に、あなたに確認します`
		});
	} else if (major > REQUIRED_NODE_MAJOR) {
		checks.push({
			id: 'node',
			status: 'warn',
			message: `Node.js の版（${env.nodeVersion}）は、この道具で動作を確かめている版（${REQUIRED_NODE_MAJOR}）より新しいものです。たぶん動きますが、確かめていません`,
			fix: '動かないときは、Node.js 24 を入れ直してください。そのままで進めても構いません'
		});
	} else checks.push({ id: 'node', status: 'ok', message: `Node.js ${env.nodeVersion}` });

	// 2. npm
	const npm = env.npmVersion();
	checks.push(npm ? { id: 'npm', status: 'ok', message: `npm ${npm}` } : { id: 'npm', status: 'error', message: '部品を取り込むためのソフト（npm）が見つかりません', fix: 'Node.js を入れ直すと、npm も一緒に入ります。入れ直したあとは、この画面（または AI のアプリ）を、いったん閉じて開き直してください' });

	// 3. 必要な部品
	const missing = REQUIRED_PACKAGES.filter((p) => !env.hasPackage(p));
	checks.push(
		missing.length === 0
			? { id: 'packages', status: 'ok', message: '必要な部品は、取り込み済みです' }
			: { id: 'packages', status: 'error', message: `必要な部品が、まだ取り込まれていません（${missing.join('、')}）`, fix: '「必要な部品を取り込む作業」を行ってください。数分かかります', command: 'npm install --omit=dev' }
	);

	// 4. 作業用フォルダ
	if (!env.canWrite(env.cwd)) {
		checks.push({ id: 'write', status: 'error', message: `作業用のフォルダ（${env.cwd}）に、ファイルを作れません`, fix: '別のフォルダ（英数字だけの名前。例: C:\\genso-tools）に道具一式を置き直して、そこで作業してください' });
	} else checks.push({ id: 'write', status: 'ok', message: '作業用のフォルダに、ファイルを作れます' });

	// 5. フォルダの名前（日本語や空白は、一部の操作で失敗しやすい）
	if (/[^\x20-\x7e]|\s/.test(env.cwd)) {
		checks.push({ id: 'path', status: 'warn', message: `作業用のフォルダの場所（${env.cwd}）に、日本語や空白が入っています。一部の操作で失敗することがあります`, fix: '失敗したときは、英数字だけの名前のフォルダ（例: C:\\genso-tools）に置き直してください' });
	} else checks.push({ id: 'path', status: 'ok', message: '作業用のフォルダの場所に、問題はありません' });

	// 6. 空き容量
	const free = env.freeBytes(env.cwd);
	if (free !== null && free < MIN_FREE_BYTES) {
		checks.push({ id: 'disk', status: 'warn', message: `保存する場所の空きが少なくなっています（約 ${Math.floor(free / 1024 / 1024)} MB）`, fix: `不要なファイルを整理するか、別の場所（別のドライブなど）を使ってください。この作業には、約 ${MIN_FREE_BYTES / 1024 / 1024} MB の空きが要ります` });
	} else checks.push({ id: 'disk', status: 'ok', message: free === null ? '空き容量は、確かめられませんでした' : '空き容量は足りています' });

	// 7. ツールを見るための窓口の番号（ポート）
	const port = options.port ?? DEFAULT_PORT;
	let suggestedPort: number | undefined;
	if (await env.portFree(port)) checks.push({ id: 'port', status: 'ok', message: `ツールを見るための窓口の番号（${port}）は、空いています` });
	else {
		for (let p = port + 1; p <= port + 20 && suggestedPort === undefined; p++) if (await env.portFree(p)) suggestedPort = p;
		checks.push({
			id: 'port',
			status: 'warn',
			message: `ツールを見るための窓口の番号（${port}）が、ほかのもので使われています`,
			fix: suggestedPort ? `別の番号（${suggestedPort}）で動かします。AI が、動かすときの指定を変えます` : '少し待ってから、もう一度試してください。ほかのソフトを閉じると空くことがあります'
		});
	}

	// 8. ツールの共通部品（手元で動かすときに、配信の場所から取得する）
	const toolOrigin = options.toolOrigin ?? DEFAULT_TOOL_ORIGIN;
	const assets = await env.assetsSource(toolOrigin);
	checks.push(
		assets === 'network'
			? { id: 'assets', status: 'ok', message: `ツールの共通部品を、${toolOrigin} から取得できます` }
			: assets === 'cache'
				? { id: 'assets', status: 'warn', message: `${toolOrigin} につながらないので、前回取得した共通部品を使います`, fix: '手元で動かすことはできますが、本番と違う版のことがあります。つながるようになったら、動かし直してください' }
				: { id: 'assets', status: 'error', message: `ツールの共通部品を、${toolOrigin} から取得できません`, fix: 'インターネットにつながっているか確かめてください。手元でサイトを動かしている場合は、サイトの配信サーバーが起動しているかも確かめてください' }
	);

	// 9. 提出先のサイト（指定されたときだけ）
	if (options.site) {
		const status = await env.siteStatus(options.site);
		checks.push(
			status !== null && status < 500
				? { id: 'site', status: 'ok', message: `提出先のサイト（${options.site}）につながります` }
				: { id: 'site', status: 'error', message: `提出先のサイト（${options.site}）につながりません`, fix: 'インターネットにつながっているか、アドレスが合っているかを確かめてください。手元のサイトに出すときは、そのサイトが動いているかも確かめてください' }
		);
	}

	return { ok: checks.every((c) => c.status !== 'error'), checks, ...(suggestedPort ? { suggestedPort } : {}) };
}

/** 人が読む形にする（AI は、--json の出力を読む） */
export function formatReport(report: Report): string {
	const mark = { ok: '〇', warn: '△', error: '×' } as const;
	const lines = report.checks.map((c) => `${mark[c.status]} ${c.message}${c.fix && c.status !== 'ok' ? `\n    → ${c.fix}` : ''}`);
	lines.push(report.ok ? '\n環境は整っています。続けて進められます。' : '\n直す必要のある点があります。上の「→」の案内に従ってください。');
	return lines.join('\n');
}
