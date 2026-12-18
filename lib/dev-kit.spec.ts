// dev-kit の単体テスト。tool:pack が作る ZIP が、提出時の検証（shared/manifest.ts の checkPackage）に通ることを確かめる。
// サイト本体の提出処理（parseZip）に通ることは、サイト側のテスト（src/lib/server/tool-pack-compat.spec.ts）が確かめる。
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { checkPackage } from '../shared/manifest.ts';
import { AssetsUnavailableError, createLiveAssets, ensureAssets, isLocalOrigin, normalizeToolOrigin } from './assets.ts';
import { createDevServer } from './dev-server.ts';
import { collectFiles, PackError, packTool } from './pack.ts';
import { staticCheck } from './static-check.ts';
import { normalizeSite, SubmitError } from './submit.ts';
import { createTool as create, NewToolError } from './template.ts';

/** 既存のテスト用: id を指定してひな形を作り、説明文を有効なものに書き換える（ひな形の仮の説明は、提出できない） */
function createTool(dir: string, id: string): void {
	create(dir, 'テスト用のツール', id);
	const p = join(dir, 'manifest.json');
	const m = JSON.parse(readFileSync(p, 'utf-8'));
	m.description = 'dev-kit のテストで使う、動作確認用のツールです。';
	writeFileSync(p, JSON.stringify(m));
}

let work: string;
beforeEach(() => (work = mkdtempSync(join(tmpdir(), 'genso-devkit-'))));
afterEach(() => rmSync(work, { recursive: true, force: true }));

/** ZIP を、提出時と同じ検証（checkPackage）にかけて、中身を返す。サイト本体の parseZip と同じ手順 */
function parseZip(buf: Uint8Array) {
	const entries: { name: string; size: number }[] = [];
	unzipSync(buf, {
		filter: (f) => {
			if (!f.name.endsWith('/')) entries.push({ name: f.name, size: f.originalSize });
			return false;
		}
	});
	const m = unzipSync(buf, { filter: (f) => f.name === 'manifest.json' });
	const checked = checkPackage(entries, m['manifest.json'] ? new TextDecoder('utf-8').decode(m['manifest.json']) : null);
	if (!checked.ok) return checked;
	return { ok: true as const, manifest: checked.manifest, files: unzipSync(buf, { filter: (f) => !f.name.endsWith('/') }) };
}

describe('staticCheck', () => {
	it('外部通信、外部 URL、保存領域への直接のアクセスを警告する', () => {
		const w = staticCheck({
			'app.js': "fetch('/x');\nvar a = new XMLHttpRequest();\nlocalStorage.setItem('a','b');\neval('1');",
			'index.html': '<script src="https://cdn.example.com/a.js"></script>',
			'icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
		});
		expect(w.map((x) => `${x.file}:${x.line}:${x.rule}`).sort()).toEqual(
			['app.js:1:fetch', 'app.js:2:xhr', 'app.js:3:browser-storage', 'app.js:4:eval', 'index.html:1:external-url'].sort()
		);
	});
	it('問題がなければ警告は出ない', () => {
		expect(staticCheck({ 'app.js': 'genso.storage.get("a");' })).toEqual([]);
	});
});

describe('tool:new と tool:pack', () => {
	it('ひな形から作った ZIP は、警告がなく、サイトの提出時の検証にも通る', () => {
		const dir = join(work, 'my-tool');
		createTool(dir, 'my-tool');
		const r = packTool(dir, join(work, 'out'));
		expect(r.warnings).toEqual([]);
		expect(r.manifest.id).toBe('my-tool');
		const parsed = parseZip(new Uint8Array(readFileSync(r.zipPath)));
		expect(parsed.ok).toBe(true);
	});
	it('名前は日本語で付け、id は UUID を自動で採番する。名前に引用符があっても壊れない。ひな形の説明のままでは ZIP を作れない', () => {
		const a = create(join(work, 'a'), '所持装備の"合計"攻撃力');
		const b = create(join(work, 'b2'), 'x');
		expect(a.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		expect(b.id).not.toBe(a.id);
		const manifest = JSON.parse(readFileSync(join(work, 'a', 'manifest.json'), 'utf-8'));
		expect(manifest).toMatchObject({ id: a.id, name: '所持装備の"合計"攻撃力' });
		expect(readFileSync(join(work, 'a', 'index.html'), 'utf-8')).toContain('所持装備の&quot;合計&quot;攻撃力');
		expect(() => packTool(join(work, 'a'), join(work, 'out'))).toThrow(/description/);
		expect(() => create(join(work, 'c'), '   ')).toThrow(NewToolError);
		expect(() => create(join(work, 'd'), 'あ'.repeat(41))).toThrow(NewToolError);
	});
	it('id が正しくないとき、空でないフォルダのときは、ひな形を作らない', () => {
		expect(() => createTool(join(work, 'a'), 'A')).toThrow(NewToolError);
		mkdirSync(join(work, 'b'));
		writeFileSync(join(work, 'b', 'x.txt'), 'x');
		expect(() => createTool(join(work, 'b'), 'valid-id')).toThrow(NewToolError);
	});
	it('マニフェストが無い、entry が無い、使えない拡張子があるときは ZIP を作らない', () => {
		const dir = join(work, 't');
		createTool(dir, 'my-tool');
		writeFileSync(join(dir, 'run.exe'), 'x');
		expect(() => packTool(dir, join(work, 'out'))).toThrow(PackError);
		rmSync(join(dir, 'run.exe'));
		rmSync(join(dir, 'index.html'));
		expect(() => packTool(dir, join(work, 'out'))).toThrow(/entry/);
		rmSync(join(dir, 'manifest.json'));
		expect(() => packTool(dir, join(work, 'out'))).toThrow(/manifest\.json/);
	});
	it('警告があっても ZIP は作り、警告を返す', () => {
		const dir = join(work, 't');
		createTool(dir, 'my-tool');
		writeFileSync(join(dir, 'app.js'), "fetch('/x');");
		const r = packTool(dir, join(work, 'out'));
		expect(r.warnings.map((w) => w.rule)).toEqual(['fetch']);
	});
});

describe('AI への規則ファイルと tool:pack --json', () => {
	it('ひな形に規則ファイルが入り、id が差し込まれ、提出用の ZIP には入らない', () => {
		const dir = join(work, 'ai-tool');
		createTool(dir, 'ai-tool');
		const rules = readFileSync(join(dir, 'CLAUDE.md'), 'utf-8');
		expect(rules).toContain('ai-tool');
		expect(rules).not.toContain('__ID__');
		expect(rules).toContain('npm run tool:pack -- my-tools/ai-tool --json');
		expect(readFileSync(join(dir, 'AGENTS.md'), 'utf-8')).toContain('CLAUDE.md');
		const r = packTool(dir, join(work, 'out'));
		const parsed = parseZip(new Uint8Array(readFileSync(r.zipPath)));
		expect(parsed.ok && Object.keys(parsed.files).sort()).not.toContain('CLAUDE.md');
		expect(parsed.ok && Object.keys(parsed.files)).not.toContain('AGENTS.md');
		// サブフォルダの CLAUDE.md は除かない（直下だけを除く）
		mkdirSync(join(dir, 'docs'));
		writeFileSync(join(dir, 'docs', 'CLAUDE.md'), 'x');
		expect(Object.keys(collectFiles(dir))).toContain('docs/CLAUDE.md');
	});
	it('規則ファイルに書いた禁止事項は、静的解析のルールと対応している', () => {
		const rules = readFileSync(join(fileURLToPath(new URL('../template', import.meta.url)), 'CLAUDE.md'), 'utf-8');
		for (const word of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'eval', 'new Function', 'localStorage', 'indexedDB', 'window.parent']) {
			expect(rules, word).toContain(word);
			expect(staticCheck({ 'a.js': word === 'new Function' ? 'new Function("x")' : word === 'sendBeacon' ? 'navigator.sendBeacon("x")' : word.includes('.') ? word : `${word}(1)` }).length, word).toBeGreaterThan(0);
		}
	});
	it('--json は結果を JSON の 1 行で出す。失敗したときは ok:false と終了コード 1', () => {
		const dir = join(work, 'json-tool');
		createTool(dir, 'json-tool');
		writeFileSync(join(dir, 'app.js'), "fetch('/x');");
		const bin = fileURLToPath(new URL('../bin/pack.ts', import.meta.url));
		const ok = spawnSync(process.execPath, [bin, dir, '--out', join(work, 'out'), '--json'], { encoding: 'utf-8' });
		const body = JSON.parse(ok.stdout);
		expect(ok.status).toBe(0);
		expect(body).toMatchObject({ ok: true, id: 'json-tool', version: '1.0.0' });
		expect(body.warnings.map((w: { rule: string }) => w.rule)).toEqual(['fetch']);
		const ng = spawnSync(process.execPath, [bin, join(work, 'nothing'), '--json'], { encoding: 'utf-8' });
		expect(ng.status).toBe(1);
		expect(JSON.parse(ng.stdout)).toMatchObject({ ok: false });
	});
});

describe('tool:submit', () => {
	it('提出先のアドレスは、http か https の正しい形だけを受け付け、末尾の道筋を落とす', () => {
		expect(normalizeSite('http://localhost:5173/some/path')).toBe('http://localhost:5173');
		expect(normalizeSite('https://example.test')).toBe('https://example.test');
		expect(() => normalizeSite('localhost:5173')).toThrow(SubmitError);
		expect(() => normalizeSite('ftp://example.test')).toThrow(SubmitError);
		expect(() => normalizeSite('not a url')).toThrow(SubmitError);
	});
	it('AI 向けの指示に、提出の手順と、許可を AI が押さないことが書いてある', () => {
		const dir = join(work, 'rules');
		create(dir, '指示の確認');
		const text = readFileSync(join(dir, 'CLAUDE.md'), 'utf-8');
		for (const word of ['tool:submit', '--start', '--finish', '許可は、ユーザー本人が押す', '提出してよいですか']) expect(text, word).toContain(word);
		expect(JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf-8')).scripts['tool:submit']).toBe('node bin/submit.ts');
	});
});

describe('SDK と共通 UI の CSS の取得', () => {
	const files: Record<string, string> = { '/sdk/v1/sdk.js': 'SDK-1', '/ui/v1/ui.css': 'CSS-1' };
	const okFetch = (async (url: string | URL | Request) => {
		const path = new URL(String(url)).pathname;
		return path in files ? new Response(files[path]) : new Response('no', { status: 404 });
	}) as typeof fetch;
	const downFetch = (async () => {
		throw new Error('down');
	}) as typeof fetch;

	it('取得できたら、その内容を返し、手元に保存する', async () => {
		const cacheDir = join(work, 'cache');
		const a = await ensureAssets({ origin: 'http://tools.test', cacheDir, fetchImpl: okFetch });
		expect(a).toMatchObject({ sdk: 'SDK-1', css: 'CSS-1', source: 'network', origin: 'http://tools.test' });
		expect(readFileSync(join(cacheDir, 'sdk.js'), 'utf-8')).toBe('SDK-1');
	});

	it('取得できないときは前回の保存を使う。保存も無ければ、取得先を示して止まる', async () => {
		const cacheDir = join(work, 'cache2');
		await expect(ensureAssets({ origin: 'http://tools.test', cacheDir, fetchImpl: downFetch })).rejects.toBeInstanceOf(AssetsUnavailableError);
		await ensureAssets({ origin: 'http://tools.test', cacheDir, fetchImpl: okFetch });
		const b = await ensureAssets({ origin: 'http://tools.test', cacheDir, fetchImpl: downFetch });
		expect(b).toMatchObject({ sdk: 'SDK-1', css: 'CSS-1', source: 'cache' });
		await expect(ensureAssets({ origin: 'http://other.test', cacheDir: join(work, 'cache3'), fetchImpl: downFetch })).rejects.toThrow('http://other.test');
	});

	it('起動のたびに取り直す。配信側が更新されていれば、新しい内容に変わる', async () => {
		const cacheDir = join(work, 'cache4');
		await ensureAssets({ origin: 'http://tools.test', cacheDir, fetchImpl: okFetch });
		files['/sdk/v1/sdk.js'] = 'SDK-2';
		const c = await ensureAssets({ origin: 'http://tools.test', cacheDir, fetchImpl: okFetch });
		expect(c.sdk).toBe('SDK-2');
		files['/sdk/v1/sdk.js'] = 'SDK-1';
	});

	it('404 や空の応答は、取得できなかったものとして扱う。http と https 以外の取得先は拒む', async () => {
		const empty = (async () => new Response('')) as typeof fetch;
		await expect(ensureAssets({ origin: 'http://tools.test', cacheDir: join(work, 'cache5'), fetchImpl: empty })).rejects.toBeInstanceOf(AssetsUnavailableError);
		expect(() => normalizeToolOrigin('file:///etc/passwd')).toThrow();
		expect(normalizeToolOrigin('http://localhost:5174/x/y')).toBe('http://localhost:5174');
	});

	it('手元の取得先(localhost、127.0.0.1、[::1])だけを、取り直しの対象にする', () => {
		expect(isLocalOrigin('http://localhost:5174')).toBe(true);
		expect(isLocalOrigin('http://127.0.0.1:5174')).toBe(true);
		expect(isLocalOrigin('http://[::1]:5174')).toBe(true);
		expect(isLocalOrigin('http://192.168.0.5:5174')).toBe(false);
		expect(isLocalOrigin('https://tools.example.test')).toBe(false);
	});

	it('取り直す版は、3秒以内は取得せず、過ぎたら新しい内容を返し、取得に失敗したら直前の内容を返す', async () => {
		let t = 1000;
		let calls = 0;
		let down = false;
		const live = (async (url: string) => {
			calls++;
			if (down) throw new Error('down');
			return new Response(url.endsWith('sdk.js') ? files['/sdk/v1/sdk.js'] : files['/ui/v1/ui.css']);
		}) as unknown as typeof fetch;
		files['/sdk/v1/sdk.js'] = 'SDK-1';
		files['/ui/v1/ui.css'] = 'CSS-1';
		const get = createLiveAssets({ sdk: 'SDK-1', css: 'CSS-1' }, { origin: 'http://localhost:5174', cacheDir: join(work, 'cache-live'), fetchImpl: live, now: () => t });
		files['/ui/v1/ui.css'] = 'CSS-2';
		t += 1000;
		expect((await get()).css).toBe('CSS-1');
		expect(calls).toBe(0);
		t += 2500;
		expect((await get()).css).toBe('CSS-2');
		const after = calls;
		files['/ui/v1/ui.css'] = 'CSS-3';
		t += 4000;
		down = true;
		expect((await get()).css).toBe('CSS-2');
		expect(calls).toBeGreaterThan(after);
		down = false;
		files['/ui/v1/ui.css'] = 'CSS-1';
	});
});

describe('コマンドの入口', () => {
	it('どのコマンドも、Node がそのまま読める（型の読み飛ばしで読めない書き方が混ざっていない）', () => {
		for (const bin of ['dev', 'doctor', 'new', 'pack', 'submit']) {
			const r = spawnSync('node', [fileURLToPath(new URL(`../bin/${bin}.ts`, import.meta.url)), '--help-not-a-real-option'], { encoding: 'utf-8', timeout: 20000 });
			expect(r.stderr, bin).not.toContain('ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX');
			expect(r.stderr, bin).not.toContain('SyntaxError');
		}
	});
});

describe('tool:doctor の終了コード', () => {
	it('共通部品の取得先につながらないときは、異常終了ではなく、終了コード 1 と、読める結果を返す', () => {
		const r = spawnSync('node', [fileURLToPath(new URL('../bin/doctor.ts', import.meta.url)), '--json', '--tool-origin', 'http://127.0.0.1:9', '--port', '5188'], {
			encoding: 'utf-8',
			timeout: 60000,
			env: { ...process.env, TMPDIR: work, TEMP: work, TMP: work }
		});
		expect(r.status, r.stderr).toBe(1);
		const report = JSON.parse(r.stdout.trim().split(String.fromCharCode(10)).pop() ?? '{}');
		expect(report.checks.find((c: { id: string }) => c.id === 'assets')).toMatchObject({ status: 'error' });
	});
});

describe('tool:dev', () => {
	async function start(dir: string, options = {}) {
		// SDK と CSS は、配信側（tool-server、本番は R2）が元。このテストでは、取得したものとして、見分けのつく文字列を渡す
		const assets = { sdk: 'const SDK_FROM_TOOL_SERVER = 1;', css: '/* CSS_FROM_TOOL_SERVER */' };
		const server = createDevServer(dir, 0, { assets, ...options });
		await new Promise<void>((r) => server.listen(0, r));
		return { server, port: (server.address() as { port: number }).port };
	}

	it('getAssets を渡すと、要求のたびにその内容を返す(サーバーを立て直さずに、CSS の変更が反映される)', async () => {
		const dir = join(work, 'live-css');
		createTool(dir, 'live-css');
		let css = '/* CSS_V1 */';
		const { server, port } = await start(dir, { getAssets: async () => ({ sdk: 'SDK', css }) });
		try {
			expect(await (await fetch(`http://localhost:${port}/ui/v1/ui.css`)).text()).toBe('/* CSS_V1 */');
			css = '/* CSS_V2 */';
			expect(await (await fetch(`http://localhost:${port}/ui/v1/ui.css`)).text()).toBe('/* CSS_V2 */');
		} finally {
			server.close();
		}
	});

	it('手元モードは、本物の SDK を返し、ホストページと設定を配る', async () => {
		const dir = join(work, 'owned-equipment');
		createTool(dir, 'owned-equipment');
		const { server, port } = await start(dir);
		try {
			const sdk = await (await fetch(`http://localhost:${port}/sdk/v1/sdk.js`)).text();
			expect(sdk).toBe('const SDK_FROM_TOOL_SERVER = 1;');
			const top = await fetch(`http://localhost:${port}/`);
			expect(await top.text()).toContain('tool-frame');
			const config = await (await fetch(`http://localhost:${port}/__dev/config.json`)).json();
			expect(config.tool.permissions).toEqual(['data:read:equipment', 'storage']);
			const manifest = await (await fetch(`http://localhost:${port}/__dev/manifest.json`)).json();
			expect(manifest.tool.id).toBe('owned-equipment');
			expect((await fetch(`http://localhost:${port}/..%2f..%2fpackage.json`)).status).not.toBe(200);
		} finally {
			server.close();
		}
	});

	it('サイト接続モードは、サイトの origin だけを frame-ancestors に許し、ホストページを出さない', async () => {
		const dir = join(work, 'site-mode');
		createTool(dir, 'site-mode');
		const { server, port } = await start(dir, { site: true, siteOrigins: 'http://localhost:5173' });
		try {
			const entry = await fetch(`http://localhost:${port}/tools/site-mode/1.0.0/index.html`);
			expect(entry.headers.get('content-security-policy')).toContain('frame-ancestors http://localhost:5173');
			expect((await fetch(`http://localhost:${port}/__dev/config.json`)).status).toBe(404);
			expect(await (await fetch(`http://localhost:${port}/`)).text()).toContain('/dev/tool?url=');
		} finally {
			server.close();
		}
	});
});
