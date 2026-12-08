// tool:submit の中身。AI 経由の提出（ブラウザでの承認）。
//   1. start: ZIP を作り、ZIP のハッシュと内容の概要をサイトに送る → 承認の番号と、承認画面のアドレスをもらう
//   2. 利用者が、ブラウザで内容を確かめて許可する（パスワードも合言葉も、この道具や AI には渡さない）
//   3. finish: 許可されたかを問い合わせ、許可されたら、同じ ZIP を送る
// サイトのコードには依存しない（HTTP だけで話す）。--start と --finish に分けられるのは、AI が、番号を利用者に伝えてから待てるようにするため。
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PackError, packTool } from './pack.ts';

export class SubmitError extends Error {}

export type Prepared = { zipPath: string; zipSha256: string; claims: { toolId: string; name: string; version: string; description: string; permissions: string[] }; warnings: number };

type State = { site: string; pollToken: string; zipPath: string; zipSha256: string; code: string; verifyUrl: string; expiresAt: number; tool: { name: string; version: string } };

/** 作業用の置き場（フォルダごとに 1 つ）。ZIP と、承認待ちの状態を置く。ツールのフォルダの中には置かない（ZIP に混ざらないように） */
function workDir(dir: string): string {
	const key = createHash('sha256').update(resolve(dir)).digest('hex').slice(0, 16);
	const p = join(tmpdir(), 'genso-submit', key);
	mkdirSync(p, { recursive: true });
	return p;
}

export function normalizeSite(site: string): string {
	let url: URL;
	try {
		url = new URL(site);
	} catch {
		throw new SubmitError(`提出先のアドレスが正しくありません: ${site}`);
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SubmitError(`提出先のアドレスは http か https で始めてください: ${site}`);
	return url.origin;
}

/** ツールのフォルダから提出用の ZIP を作り、サイトに送る内容を用意する。説明文などの規則に合わなければ、PackError で止まる */
export function prepare(dir: string): Prepared {
	const packed = packTool(dir, workDir(dir));
	const bytes = readFileSync(packed.zipPath);
	const m = packed.manifest;
	return {
		zipPath: packed.zipPath,
		zipSha256: createHash('sha256').update(bytes).digest('hex'),
		claims: { toolId: m.id, name: m.name, version: m.version, description: m.description, permissions: [...m.permissions] },
		warnings: packed.warnings.length
	};
}

async function postJson<T>(site: string, path: string, body: unknown): Promise<{ status: number; body: T & { message?: string } }> {
	let res: Response;
	try {
		res = await fetch(`${site}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	} catch {
		throw new SubmitError(`提出先（${site}）につながりません。サイトが動いているか、アドレスが合っているかを確かめてください`);
	}
	return { status: res.status, body: (await res.json().catch(() => ({}))) as T & { message?: string } };
}

export type StartInfo = { code: string; verifyUrl: string; expiresInSeconds: number };

/** 提出の依頼を作り、状態を保存する。利用者に、承認画面のアドレスと番号を伝える */
export async function start(dir: string, siteInput: string): Promise<StartInfo & { tool: Prepared['claims']; warnings: number }> {
	const site = normalizeSite(siteInput);
	const prepared = prepare(dir);
	const { status, body } = await postJson<{ code: string; pollToken: string; verifyUrl: string; expiresInSeconds: number }>(site, '/api/v1/tool-submit/start', { zipSha256: prepared.zipSha256, ...prepared.claims });
	if (status !== 200) throw new SubmitError(body.message ?? `提出の依頼に失敗しました（${status}）`);
	const state: State = {
		site,
		pollToken: body.pollToken,
		zipPath: prepared.zipPath,
		zipSha256: prepared.zipSha256,
		code: body.code,
		verifyUrl: body.verifyUrl,
		expiresAt: Date.now() + body.expiresInSeconds * 1000,
		tool: { name: prepared.claims.name, version: prepared.claims.version }
	};
	writeFileSync(join(workDir(dir), 'state.json'), JSON.stringify(state), { mode: 0o600 });
	return { code: body.code, verifyUrl: body.verifyUrl, expiresInSeconds: body.expiresInSeconds, tool: prepared.claims, warnings: prepared.warnings };
}

export type FinishResult =
	| { status: 'submitted'; message: string }
	| { status: 'waiting' }
	| { status: 'denied' | 'expired' | 'unknown'; message: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 許可を待ち（waitSeconds 秒まで）、許可されたら ZIP を送る。許可がまだなら waiting を返す */
export async function finish(dir: string, waitSeconds: number): Promise<FinishResult> {
	let state: State;
	try {
		state = JSON.parse(readFileSync(join(workDir(dir), 'state.json'), 'utf-8')) as State;
	} catch {
		throw new SubmitError('提出の依頼が見つかりません。先に、提出の依頼（--start）を行ってください');
	}
	const until = Date.now() + waitSeconds * 1000;
	for (;;) {
		const { status, body } = await postJson<{ status: string }>(state.site, '/api/v1/tool-submit/poll', { pollToken: state.pollToken });
		if (status !== 200) throw new SubmitError(body.message ?? `許可の確認に失敗しました（${status}）`);
		if (body.status === 'approved') break;
		if (body.status === 'denied') return { status: 'denied', message: 'ブラウザで、提出が断られました。何も提出されていません' };
		if (body.status === 'expired') return { status: 'expired', message: '許可の期限（10 分）が切れました。提出をやり直してください' };
		if (body.status === 'used') return { status: 'unknown', message: 'この依頼は、すでに使われています。提出をやり直してください' };
		if (body.status === 'unknown') return { status: 'unknown', message: '提出の依頼が、サイトに見つかりません。提出をやり直してください' };
		if (Date.now() >= until) return { status: 'waiting' };
		await sleep(2000);
	}
	const bytes = readFileSync(state.zipPath);
	if (createHash('sha256').update(bytes).digest('hex') !== state.zipSha256) throw new SubmitError('許可を待つ間に、提出用のファイルが変わりました。提出をやり直してください');
	let res: Response;
	try {
		res = await fetch(`${state.site}/api/v1/tool-submit/upload`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-submit-token': state.pollToken }, body: bytes });
	} catch {
		throw new SubmitError('ファイルを送れませんでした。インターネットの接続を確かめて、提出をやり直してください');
	}
	const out = (await res.json().catch(() => ({}))) as { message?: string };
	if (!res.ok) throw new SubmitError(out.message ?? `提出に失敗しました（${res.status}）`);
	return { status: 'submitted', message: out.message ?? '提出しました' };
}

export { PackError };
