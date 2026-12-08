// tool:doctor の単体テスト。偽の環境で、各つまずきを再現し、案内の文章が専門用語を避けていることを確かめる。
import { describe, expect, it } from 'vitest';
import { diagnose, formatReport, REQUIRED_PACKAGES, type Env } from './doctor.ts';

const good: Env = {
	nodeVersion: '24.13.0',
	cwd: '/work/genso-tools',
	npmVersion: () => '11.6.2',
	hasPackage: () => true,
	portFree: async () => true,
	canWrite: () => true,
	freeBytes: () => 10 * 1024 * 1024 * 1024,
	siteStatus: async () => 200,
	assetsSource: async () => 'network'
};
const status = (r: Awaited<ReturnType<typeof diagnose>>, id: string) => r.checks.find((c) => c.id === id)?.status;

/** 利用者に見せる文章に、使わない語（資料 5-1 の言い換え表の左側）が混ざっていないかを確かめる */
const FORBIDDEN = ['ポート', 'ターミナル', 'コマンド', 'シェル', 'PATH', '環境変数', '依存', 'パッケージ', 'リポジトリ', 'プロキシ', '管理者権限', 'npm install'];

describe('diagnose', () => {
	it('整った環境では、すべて ok で、ok が true', async () => {
		const r = await diagnose({}, good);
		expect(r.ok).toBe(true);
		expect(r.checks.every((c) => c.status === 'ok')).toBe(true);
	});

	it('Node.js が古いと error。新しすぎると warn（進められる）', async () => {
		expect(status(await diagnose({}, { ...good, nodeVersion: '20.11.0' }), 'node')).toBe('error');
		const newer = await diagnose({}, { ...good, nodeVersion: '26.14.0' });
		expect(status(newer, 'node')).toBe('warn');
		expect(newer.ok).toBe(true);
	});

	it('npm が無い、部品が無い、書き込めないは error。直すためのコマンドは command に入り、利用者向けの文章には出ない', async () => {
		const r = await diagnose({}, { ...good, npmVersion: () => null, hasPackage: (n) => n !== REQUIRED_PACKAGES[0], canWrite: () => false });
		expect(r.ok).toBe(false);
		expect(['npm', 'packages', 'write'].map((id) => status(r, id))).toEqual(['error', 'error', 'error']);
		expect(r.checks.find((c) => c.id === 'packages')).toMatchObject({ command: 'npm install --omit=dev' });
		expect(r.checks.find((c) => c.id === 'packages')?.message).toContain(REQUIRED_PACKAGES[0]);
	});

	it('窓口の番号がふさがっていると warn で、空いている別の番号を提案する', async () => {
		const r = await diagnose({ port: 5175 }, { ...good, portFree: async (p) => p >= 5177 });
		expect(status(r, 'port')).toBe('warn');
		expect(r.suggestedPort).toBe(5177);
		expect(r.ok).toBe(true);
	});

	it('フォルダの場所に日本語や空白があると warn。空き容量が少ないと warn', async () => {
		const r = await diagnose({}, { ...good, cwd: 'C:\Users\山田 太郎\tools', freeBytes: () => 50 * 1024 * 1024 });
		expect(status(r, 'path')).toBe('warn');
		expect(status(r, 'disk')).toBe('warn');
	});

	it('提出先のサイトは、指定したときだけ調べる。つながらないと error', async () => {
		expect(await diagnose({}, good).then((r) => r.checks.some((c) => c.id === 'site'))).toBe(false);
		const ng = await diagnose({ site: 'http://localhost:5173' }, { ...good, siteStatus: async () => null });
		expect(status(ng, 'site')).toBe('error');
		expect(ng.ok).toBe(false);
	});

	it('ツールの共通部品は、取得できれば ok、前回の保存だけなら warn、どちらも無理なら error', async () => {
		expect(status(await diagnose({}, good), 'assets')).toBe('ok');
		expect(status(await diagnose({}, { ...good, assetsSource: async () => 'cache' }), 'assets')).toBe('warn');
		const ng = await diagnose({ toolOrigin: 'http://tools.example.test' }, { ...good, assetsSource: async () => null });
		expect(status(ng, 'assets')).toBe('error');
		expect(ng.ok).toBe(false);
		expect(ng.checks.find((c) => c.id === 'assets')?.message).toContain('http://tools.example.test');
	});

	it('どのつまずきの文章にも、専門用語（使わない語）が混ざっていない', async () => {
		const bad: Env = { ...good, nodeVersion: '20.0.0', npmVersion: () => null, hasPackage: () => false, portFree: async () => false, canWrite: () => false, freeBytes: () => 1, cwd: '/日本語 の/場所', siteStatus: async () => null, assetsSource: async () => null };
		const r = await diagnose({ site: 'http://x.test' }, bad);
		const text = r.checks.flatMap((c) => [c.message, c.fix ?? '']).join('\n');
		for (const word of FORBIDDEN) expect(text, word).not.toContain(word);
		expect(r.checks.filter((c) => c.status !== 'ok').every((c) => c.fix)).toBe(true);
	});

	it('人が読む形には、直す点と案内が出る', async () => {
		const text = formatReport(await diagnose({}, { ...good, nodeVersion: '18.0.0' }));
		expect(text).toContain('×');
		expect(text).toContain('→');
	});
});
