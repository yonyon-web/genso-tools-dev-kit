// SETUP.md（AI 向けの初期セットアップの手順書）が、道具の実際の動きとずれていないかを確かめる。
// 手順書の中のコマンドが package.json の scripts と対応していること、利用者に見せる文章に、専門用語が混ざっていないこと。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf-8');
const setup = read('../SETUP.md');
const scripts = JSON.parse(read('../../package.json')).scripts as Record<string, string>;

describe('SETUP.md', () => {
	it('手順書の中の npm run tool:… は、package.json にあるコマンドと対応している', () => {
		const used = new Set([...setup.matchAll(/npm run (tool:\w+)/g)].map((m) => m[1]));
		expect(used.size).toBeGreaterThan(0);
		for (const name of used) expect(scripts[name], name).toBeTruthy();
		// 引数は、必ず -- の後ろ（npm が引数を受け取ってしまうのを防ぐ）
		for (const m of setup.matchAll(/npm run tool:\w+ (?!--)(\S+)/g)) expect(m[1].startsWith('-') || m[1].startsWith('`') || m[1].startsWith('を') || m[1].startsWith('の'), m[0]).toBe(true);
	});

	it('pnpm の書き方が残っていない（ツールを作る人は npm だけを使う）', () => {
		expect(setup).not.toContain('pnpm');
	});

	it('段階 0 から 9 がそろっている', () => {
		for (let i = 0; i <= 9; i++) expect(setup, `段階 ${i}`).toMatch(new RegExp(`### 段階 ${i} `));
	});

	it('利用者に見せる文（> 「…」）に、使わない語が混ざっていない', () => {
		const forbidden = ['ターミナル', 'コマンド', 'シェル', 'PATH', '環境変数', '依存', 'パッケージ', 'リポジトリ', 'プロキシ', '管理者権限', 'npm install', 'ポート', '警告'];
		const quoted = [...setup.matchAll(/> 「([^」]*(?:」[^\n]*)?)/g)].map((m) => m[0]);
		expect(quoted.length).toBeGreaterThan(20);
		for (const text of quoted) for (const word of forbidden) expect(text, `${word} in ${text.slice(0, 30)}`).not.toContain(word);
	});

	it('AI が勝手にしてはいけないことと、確認の型が書いてある', () => {
		for (const word of ['ソフトの導入', 'アカウントの作成', 'パスワード', '確認の型', '3 回直そうとして直らなければ、止める']) expect(setup, word).toContain(word);
	});
});
