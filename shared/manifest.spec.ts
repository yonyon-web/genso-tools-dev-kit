import { describe, expect, it } from 'vitest';
import { checkPackage, isSafePath, MAX_FILES, MAX_TOTAL_BYTES } from './manifest';

const manifest = (over: Record<string, unknown> = {}) =>
	JSON.stringify({ id: 'my-tool', name: 'テスト', version: '1.0.0', sdkMajor: 1, entry: 'index.html', description: '装備の攻撃力を一覧にして、比べやすくするツールです。', permissions: ['storage'], category: '装備', ...over });
const files = [
	{ name: 'manifest.json', size: 100 },
	{ name: 'index.html', size: 100 }
];

describe('isSafePath', () => {
	it('展開先の外に出るパスを拒む', () => {
		for (const p of ['../a.js', 'a/../../b.js', '/etc/a.js', 'C:/a.js', 'a\\b.js', 'a//b.js', './a.js', '']) expect(isSafePath(p), p).toBe(false);
		expect(isSafePath('a/b.js')).toBe(true);
	});
});

describe('checkPackage', () => {
	it('正しい提出物を受け付ける', () => {
		const r = checkPackage(files, manifest());
		expect(r.ok).toBe(true);
		if (r.ok) expect(r.manifest.gameVersion).toBe('未指定');
	});
	it('マニフェストが無い、壊れている、形が違うときは拒む', () => {
		expect(checkPackage(files, null).ok).toBe(false);
		expect(checkPackage(files, '{').ok).toBe(false);
		expect(checkPackage(files, manifest({ id: 'A' })).ok).toBe(false);
		expect(checkPackage(files, manifest({ permissions: ['admin'] })).ok).toBe(false);
		expect(checkPackage(files, manifest({ sdkMajor: 2 })).ok).toBe(false);
	});
	it('説明文は必須。短すぎる、無い、ひな形の仮の文のままは拒み、理由を日本語で返す', () => {
		for (const description of ['', '短い説明', 'ここにツールの説明を書く。あと少し足して二十文字を超える', undefined]) {
			const r = checkPackage(files, manifest({ description }));
			expect(r.ok, String(description)).toBe(false);
			if (!r.ok) expect(r.message).toContain('description');
		}
		const noDescription = JSON.parse(manifest());
		delete noDescription.description;
		expect(checkPackage(files, JSON.stringify(noDescription)).ok).toBe(false);
		expect(checkPackage(files, manifest({ description: 'あ'.repeat(201) })).ok).toBe(false);
		expect(checkPackage(files, manifest({ description: 'あ'.repeat(20) })).ok).toBe(true);
	});
	it('entry のファイルが無いときは拒む', () => {
		expect(checkPackage(files, manifest({ entry: 'main.html' })).ok).toBe(false);
	});
	it('パス、拡張子、数、容量の違反を拒む', () => {
		expect(checkPackage([...files, { name: '../x.js', size: 1 }], manifest()).ok).toBe(false);
		expect(checkPackage([...files, { name: 'run.exe', size: 1 }], manifest()).ok).toBe(false);
		expect(checkPackage(Array.from({ length: MAX_FILES + 1 }, (_, i) => ({ name: `f${i}.js`, size: 1 })), manifest()).ok).toBe(false);
		expect(checkPackage([...files, { name: 'big.js', size: MAX_TOTAL_BYTES }], manifest()).ok).toBe(false);
	});
});
