// tool:dev の中身。ツールのフォルダを、偽の SDK つきで手元に配信する。
// 本番のツール配信（tool-server/server.mjs）と同じ CSP を付けるので、外部通信などの違反は手元でも画面に出る。
import { readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestSchema, SHARED_KINDS } from './site-rules.ts';

const MOCK_DIR = fileURLToPath(new URL('../mock', import.meta.url));
const UI_CSS = fileURLToPath(new URL('../../tool-server/public/ui/v1/ui.css', import.meta.url));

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

export function createDevServer(toolDir: string, port: number): Server {
	const root = resolve(toolDir);
	const origin = `http://localhost:${port}`;
	const csp = [
		"default-src 'none'",
		`script-src ${origin}`,
		`style-src ${origin} 'unsafe-inline'`,
		`img-src ${origin} data:`,
		`font-src ${origin}`,
		"connect-src 'none'",
		"form-action 'none'",
		"base-uri 'none'"
	].join('; ');

	const readManifest = () => {
		let json: unknown;
		try {
			json = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf-8'));
		} catch {
			return { ok: false as const, message: 'manifest.json が読めません' };
		}
		const parsed = manifestSchema.safeParse(json);
		if (!parsed.success) return { ok: false as const, message: `manifest.json の ${parsed.error.issues[0].path.join('.') || '全体'}: ${parsed.error.issues[0].message}` };
		return { ok: true as const, manifest: parsed.data };
	};

	return createServer((req, res) => {
		const send = (status: number, type: string, body: string | Buffer) => {
			res.writeHead(status, { 'Content-Type': type, 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
			res.end(body);
		};
		try {
			const m = readManifest();
			if (!m.ok) return send(500, 'text/plain; charset=utf-8', m.message);
			let path = decodeURIComponent(new URL(req.url ?? '/', origin).pathname);
			if (path === '/ui/v1/ui.css') {
				// 本番と同じ URL で、共通 UI の CSS を返す（正本は tool-server/public/ui/v1/ui.css）
				return send(200, TYPES['.css'], readFileSync(UI_CSS, 'utf-8'));
			}
			if (path === '/sdk/v1/sdk.js') {
				// 本番の SDK と同じ URL で、偽の SDK を返す。権限は manifest.json の宣言をそのまま使う
				const cfg = {
					toolId: m.manifest.id,
					version: m.manifest.version,
					permissions: m.manifest.permissions,
					managedKinds: Object.entries(SHARED_KINDS).filter(([, k]) => k.managerToolId === m.manifest.id).map(([name]) => name),
					equipment: JSON.parse(readFileSync(join(MOCK_DIR, 'equipment.json'), 'utf-8')),
					...JSON.parse(readFileSync(join(MOCK_DIR, 'observations.json'), 'utf-8'))
				};
				return send(200, TYPES['.js'], `window.__GENSO_MOCK__ = ${JSON.stringify(cfg)};\n${readFileSync(join(MOCK_DIR, 'sdk.js'), 'utf-8')}`);
			}
			if (path === '/') path = `/${m.manifest.entry}`;
			const file = normalize(join(root, path));
			if (!file.startsWith(root + sep)) return send(403, 'text/plain; charset=utf-8', 'forbidden');
			if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return send(404, 'text/plain; charset=utf-8', 'not found');
			send(200, TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', readFileSync(file));
		} catch {
			send(500, 'text/plain; charset=utf-8', 'error');
		}
	});
}
