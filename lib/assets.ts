// SDK と共通 UI の CSS を、ツール配信の場所（tool-server。本番は R2）から取りに行く。
// 元になるファイルは配信側にあり、dev-kit は写しを持たない。取得できたら手元に保存し、取得できなかったら前回の保存を使う。
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 取りに行くファイル（配信側の URL の道筋）。SDK と共通 UI の CSS は、版（v1）つきの固定の道筋で配られる */
export const ASSET_PATHS = { sdk: '/sdk/v1/sdk.js', css: '/ui/v1/ui.css' } as const;

/** 配信側の既定の場所。手元でサイトを動かしているときの tool-server。本番の配信ができたら、ここを本番のアドレスにする */
export const DEFAULT_TOOL_ORIGIN = 'http://localhost:5174';

export type DevAssets = {
	sdk: string;
	css: string;
	/** network: 今回取得した。cache: 取得できず、前回の保存を使った */
	source: 'network' | 'cache';
	origin: string;
};

export type EnsureAssetsOptions = {
	origin?: string;
	/** 保存先。既定は一時フォルダの中（取得先ごとに別の場所） */
	cacheDir?: string;
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
};

/** 取得も保存の利用もできなかったときの、利用者向けのエラー */
export class AssetsUnavailableError extends Error {
	// Node の型の読み飛ばしは、引数に readonly を付けた書き方（引数プロパティ）を読めないので、項目は別に宣言する
	readonly origin: string;
	constructor(origin: string) {
		super(
			`ツールの共通部品（SDK と共通デザイン）を取得できませんでした。取得先: ${origin}\n` +
				'インターネットにつながっているか、手元でサイトを動かしている場合は、サイトの配信サーバーが起動しているかを確かめてください。\n' +
				'取得先を変えるときは、--tool-origin <アドレス> で指定します。'
		);
		this.name = 'AssetsUnavailableError';
		this.origin = origin;
	}
}

export function defaultCacheDir(origin: string): string {
	return join(tmpdir(), 'genso-assets', createHash('sha256').update(origin).digest('hex').slice(0, 16));
}

/** 取得先のアドレスを整える。http か https 以外は受け付けない */
export function normalizeToolOrigin(raw: string): string {
	const url = new URL(raw);
	if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('取得先は http か https のアドレスで指定してください');
	return url.origin;
}

async function fetchText(fetchImpl: typeof fetch, url: string, timeoutMs: number): Promise<string | null> {
	try {
		const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
		if (!res.ok) return null;
		const text = await res.text();
		return text.length > 0 ? text : null;
	} catch {
		return null;
	}
}

/** 起動のたびに取り直す。取れたら保存し、取れなければ前回の保存を使う。どちらも無ければ AssetsUnavailableError */
export async function ensureAssets(options: EnsureAssetsOptions = {}): Promise<DevAssets> {
	const origin = normalizeToolOrigin(options.origin ?? DEFAULT_TOOL_ORIGIN);
	const cacheDir = options.cacheDir ?? defaultCacheDir(origin);
	const fetchImpl = options.fetchImpl ?? fetch;
	const timeoutMs = options.timeoutMs ?? 5000;

	const result: Record<'sdk' | 'css', string> = { sdk: '', css: '' };
	let usedCache = false;
	for (const key of ['sdk', 'css'] as const) {
		const file = join(cacheDir, key === 'sdk' ? 'sdk.js' : 'ui.css');
		const fresh = await fetchText(fetchImpl, origin + ASSET_PATHS[key], timeoutMs);
		if (fresh !== null) {
			mkdirSync(cacheDir, { recursive: true });
			writeFileSync(file, fresh);
			result[key] = fresh;
			continue;
		}
		try {
			result[key] = readFileSync(file, 'utf-8');
			usedCache = true;
		} catch {
			throw new AssetsUnavailableError(origin);
		}
	}
	return { ...result, source: usedCache ? 'cache' : 'network', origin };
}
