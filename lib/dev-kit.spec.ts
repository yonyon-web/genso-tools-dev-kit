// dev-kit の単体テスト。tool:pack が作る ZIP は、サイトの提出時の検証（parseZip）にも通ることを確かめる。
// この確認だけが dev-kit の外（サイト本体）を読む。dev-kit を切り出すときは、この1件をサイト側のテストへ移す。
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseZip } from '../../src/lib/server/tool-files.ts';
import { createDevServer } from './dev-server.ts';
import { PackError, packTool } from './pack.ts';
import { staticCheck } from './static-check.ts';
import { createTool, NewToolError } from './template.ts';

let work: string;
beforeEach(() => (work = mkdtempSync(join(tmpdir(), 'genso-devkit-'))));
afterEach(() => rmSync(work, { recursive: true, force: true }));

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

describe('tool:dev の偽の SDK', () => {
	it('本物と同じ URL で偽の SDK を返し、manifest の権限と管理ツールの情報を渡す', async () => {
		const dir = join(work, 'owned-equipment');
		createTool(dir, 'owned-equipment');
		const server = createDevServer(dir, 0);
		await new Promise<void>((r) => server.listen(0, r));
		const port = (server.address() as { port: number }).port;
		try {
			const sdk = await (await fetch(`http://localhost:${port}/sdk/v1/sdk.js`)).text();
			expect(sdk).toContain('window.__GENSO_MOCK__');
			expect(sdk).toContain('"managedKinds":["ownedEquipment"]');
			expect(sdk).toContain('"permissions":["data:read:equipment","storage"]');
			const top = await fetch(`http://localhost:${port}/`);
			expect(top.headers.get('content-security-policy')).toContain("connect-src 'none'");
			expect(await top.text()).toContain('/sdk/v1/sdk.js');
			expect((await fetch(`http://localhost:${port}/..%2f..%2fpackage.json`)).status).not.toBe(200);
		} finally {
			server.close();
		}
	});
});
