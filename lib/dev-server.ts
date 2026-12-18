// tool:dev の中身。ツールのフォルダを、本番と同じ URL の形（/tools/<id>/<版>/…）で手元に配信する。
// 本番のツール配信（tool-server/server.mjs）と同じ CSP を付けるので、外部通信などの違反は手元でも画面に出る。
// SDK と共通 UI の CSS は、ツール配信の場所（tool-server。本番は R2）から取得したものを返す（assets.ts）。SDK は本物をそのまま返す。違うのは、SDK の要求に答えるホスト側の窓口の置き場所だけ。
//   手元モード（既定）: このサーバーの / がホストの画面（host/main.ts をビルドして配信）。データはサンプル。サイトもデータベースも要らない
//   サイト接続モード（site: true）: ローカルのサイトの /dev/tool が、このサーバーのツールを iframe で開く。データはサイトの本物
import { readFileSync, statSync, watch, type FSWatcher } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { z } from 'zod';
import type { DevAssets } from './assets.ts';
import { manifestSchema, type ToolManifest } from './site-rules.ts';

const MOCK_DIR = fileURLToPath(new URL('../mock', import.meta.url));
const HOST_ENTRY = fileURLToPath(new URL('../host/main.ts', import.meta.url));
const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url));

const TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.webp': 'image/webp',
	'.txt': 'text/plain; charset=utf-8',
	'.md': 'text/plain; charset=utf-8'
};

export type DevServerOptions = {
	/** SDK と共通 UI の CSS の中身（ensureAssets で取得したもの） */
	assets: Pick<DevAssets, 'sdk' | 'css'>;
	/** 指定があれば、SDK と CSS の要求のたびに、これで中身を取り直す（開発中に、配信元の変更をすぐ反映する）。無ければ assets をそのまま返す */
	getAssets?: () => Promise<Pick<DevAssets, 'sdk' | 'css'>>;
	/** true なら、ローカルのサイトにつなぐ（サイトの /dev/tool から開く）。false なら、手元モード（サンプルのデータ） */
	site?: boolean;
	/** サイト接続モードで、ツールを埋め込んでよいサイトのオリジン（空白区切り） */
	siteOrigins?: string;
};

export const DEFAULT_SITE_ORIGINS = 'http://localhost:5173 http://localhost:4173';

/** 手元モードのホスト画面（HTML）。中身は /__dev/host.js が組み立てる */
const HOST_HTML = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>手元モード</title>
<style>
body{font:14px system-ui,sans-serif;margin:0;padding:16px;background:#f8fafc;color:#0f172a}
.banner{background:#fef3c7;color:#78350f;border:1px solid #f59e0b;border-radius:4px;padding:6px 10px;margin-bottom:12px}
h1{font-size:20px;margin:0 0 4px}
#permissions,#granted{margin:0 0 4px;color:#475569}
#prompt{border:2px solid #1e293b;background:#fff;border-radius:4px;padding:12px;margin:12px 0}
#prompt .title{font-weight:bold}
#prompt button{margin-right:8px}
#stopped{background:#fef2f2;color:#991b1b;padding:6px 10px;border-radius:4px;margin:8px 0}
iframe{width:100%;height:600px;border:1px solid #e2e8f0;border-radius:4px;background:#fff}
button{cursor:pointer}
</style></head><body>
<div class="banner" data-testid="dev-banner">手元モード: データはサンプルです（装備、観測記録、サンプルの所持装備）。サイト本体の確認の流れ、権限、保存の仕組みは本物と同じコードで動きます。
<button id="reset" type="button">サンプルに戻す</button></div>
<h1 id="title"></h1>
<p id="permissions"></p>
<p><span id="granted"></span> <button id="revoke" type="button">許可を取り消す</button></p>
<div id="stopped" hidden></div>
<div id="prompt" role="dialog" aria-label="サイトからの確認" data-testid="host-prompt" hidden></div>
<iframe id="frame" scrolling="no" sandbox="allow-scripts" referrerpolicy="no-referrer" allow="" title="ツール" data-testid="tool-frame"></iframe>
<script src="/__dev/host.js"></script>
</body></html>`;

export function createDevServer(toolDir: string, port: number, options: DevServerOptions): Server {
	const root = resolve(toolDir);
	const origin = `http://localhost:${port}`;
	const site = options.site === true;
	const siteOrigins = (options.siteOrigins ?? DEFAULT_SITE_ORIGINS).trim();
	// ツールのファイルに付ける CSP（本番のツール配信と同じ。埋め込んでよい親ページだけが違う）
	const toolCsp = [
		"default-src 'none'",
		`script-src ${origin}`,
		`style-src ${origin} 'unsafe-inline'`,
		`img-src ${origin} data:`,
		`font-src ${origin}`,
		"connect-src 'none'",
		"form-action 'none'",
		"base-uri 'none'",
		`frame-ancestors ${site ? siteOrigins : origin}`
	].join('; ');
	// 手元モードのホスト画面に付ける CSP
	const hostCsp = ["default-src 'none'", `script-src ${origin}`, "style-src 'unsafe-inline'", `frame-src ${origin}`, `connect-src ${origin}`, 'img-src data:', "base-uri 'none'", "form-action 'none'"].join('; ');

	const devManifestSchema = manifestSchema.extend({ description: z.string().default('') });
	const readManifest = () => {
		let json: unknown;
		try {
			json = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf-8'));
		} catch {
			return { ok: false as const, message: 'manifest.json が読めません' };
		}
		// 手元で動かす間は、説明文の規則を適用しない（tool:new の直後でも動かせるように）。説明文は tool:pack と提出で必須
		const parsed = devManifestSchema.safeParse(json);
		if (!parsed.success) return { ok: false as const, message: `manifest.json の ${parsed.error.issues[0].path.join('.') || '全体'}: ${parsed.error.issues[0].message}` };
		return { ok: true as const, manifest: parsed.data };
	};

	/** ホスト側の窓口が使う、ツールの情報（承認済みのツールと同じ形） */
	const toolEntry = (m: ToolManifest) => ({
		id: m.id,
		name: m.name,
		version: m.version,
		sdkMajor: 1 as const,
		entry: m.entry,
		description: m.description,
		permissions: m.permissions,
		category: m.category,
		tags: m.tags,
		developer: '開発中',
		gameVersion: m.gameVersion,
		updatedAt: new Date().toLocaleDateString('sv-SE')
	});

	const sample = (name: string) => JSON.parse(readFileSync(join(MOCK_DIR, name), 'utf-8'));

	/** 手元モードのホスト画面のスクリプトは、サイト本体と同じ部品を含めてビルドして配信する（最初の要求で 1 回だけビルド） */
	let hostBundle: Promise<string> | null = null;
	const buildHost = () =>
		(hostBundle ??= build({
			configFile: false,
			logLevel: 'silent',
			root: PACKAGE_ROOT,
			build: { write: false, minify: false, lib: { entry: HOST_ENTRY, formats: ['iife'], name: 'GensoDevHost', fileName: 'host' } }
		}).then((r) => {
			const out = (Array.isArray(r) ? r[0] : r) as { output: { type: string; code?: string }[] };
			const chunk = out.output.find((o) => o.type === 'chunk');
			if (!chunk?.code) throw new Error('ホスト画面のビルドに失敗しました');
			return chunk.code;
		}));

	// ツールのファイルが変わったことを、開いている画面(サイトの /dev/tool)に知らせる(Server-Sent Events)。
	// 保存の途中で何度も変更が出るので、少し待ってまとめて1回知らせる
	const listeners = new Set<ServerResponse>();
	let watcher: FSWatcher | null = null;
	let timer: ReturnType<typeof setTimeout> | null = null;
	function notifyChanged() {
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => {
			for (const l of listeners) l.write('data: changed\n\n');
		}, 150);
	}
	function startWatching() {
		if (watcher) return;
		try {
			watcher = watch(root, { recursive: true }, notifyChanged);
		} catch (e) {
			console.error('ファイルの変更を見張れませんでした:', e);
		}
	}

	const server = createServer(async (req, res) => {
		if (new URL(req.url ?? '/', origin).pathname === '/__dev/events') {
			res.writeHead(200, {
				'Content-Type': 'text/event-stream',
				'Cache-Control': 'no-store',
				Connection: 'keep-alive',
				'Access-Control-Allow-Origin': '*'
			});
			res.write(': connected\n\n');
			listeners.add(res);
			startWatching();
			// 接続が切れていないことを保つ(プロキシや OS に切られないように)
			const beat = setInterval(() => res.write(': \n\n'), 25_000);
			req.on('close', () => {
				clearInterval(beat);
				listeners.delete(res);
			});
			return;
		}
		const send = (status: number, type: string, body: string | Buffer, extra: Record<string, string> = {}) => {
			res.writeHead(status, {
				'Content-Type': type,
				'X-Content-Type-Options': 'nosniff',
				'Cache-Control': 'no-store',
				// サンドボックス（オリジンが null）の iframe から読めるようにする（本番のツール配信と同じ）
				'Access-Control-Allow-Origin': '*',
				'Cross-Origin-Resource-Policy': 'cross-origin',
				...extra
			});
			res.end(body);
		};
		try {
			const m = readManifest();
			if (!m.ok) return send(500, 'text/plain; charset=utf-8', m.message);
			const tool = toolEntry(m.manifest);
			const path = decodeURIComponent(new URL(req.url ?? '/', origin).pathname);

			if (path === '/__dev/manifest.json') return send(200, TYPES['.json'], JSON.stringify({ tool }));
			if (path === '/sdk/v1/sdk.js') return send(200, TYPES['.js'], (await (options.getAssets?.() ?? options.assets)).sdk, { 'Content-Security-Policy': toolCsp });
			if (path === '/ui/v1/ui.css') return send(200, TYPES['.css'], (await (options.getAssets?.() ?? options.assets)).css, { 'Content-Security-Policy': toolCsp });

			if (path === '/') {
				if (site) {
					return send(
						200,
						'text/plain; charset=utf-8',
						`サイト接続モードで配信中です。ローカルのサイトにログインして、次の画面を開いてください。\n${siteOrigins.split(/\s+/)[0]}/dev/tool?url=${encodeURIComponent(origin)}\n`
					);
				}
				return send(200, 'text/html; charset=utf-8', HOST_HTML, { 'Content-Security-Policy': hostCsp });
			}
			if (!site && path === '/__dev/host.js') return send(200, TYPES['.js'], await buildHost(), { 'Content-Security-Policy': hostCsp });
			if (!site && path === '/__dev/config.json') {
				const obs = sample('observations.json');
				const seed = sample('shared.json').sharedSeed as Record<string, { id: string; value: unknown }[]>;
				return send(
					200,
					TYPES['.json'],
					JSON.stringify({
						tool,
						samples: { equipment: sample('equipment.json'), observations: obs.observations, 'observation-summaries': obs.observationSummaries, hypotheses: obs.hypotheses, jobs: sample('jobs.json'), 'skill-tree-nodes': sample('skill-tree-nodes.json'), skills: sample('skills.json') },
						sharedSeed: Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ id: r.id, value: r.value }))]))
					}),
					{ 'Content-Security-Policy': hostCsp }
				);
			}

			// ツールのファイル。本番と同じ URL の形（/tools/<id>/<版>/…）で配信する
			const prefix = `/tools/${m.manifest.id}/${m.manifest.version}/`;
			if (!path.startsWith(prefix)) return send(404, 'text/plain; charset=utf-8', 'not found');
			const rel = path.slice(prefix.length) || m.manifest.entry;
			const file = normalize(join(root, rel));
			if (!file.startsWith(root + sep)) return send(403, 'text/plain; charset=utf-8', 'forbidden');
			if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return send(404, 'text/plain; charset=utf-8', 'not found');
			send(200, TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', readFileSync(file), { 'Content-Security-Policy': toolCsp, 'Referrer-Policy': 'no-referrer' });
		} catch (e) {
			console.error(e);
			send(500, 'text/plain; charset=utf-8', 'error');
		}
	});
	server.on('close', () => {
		watcher?.close();
		if (timer) clearTimeout(timer);
	});
	return server;
}
