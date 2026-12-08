// tool:new の中身。dev-kit/template/ のひな形をコピーして、id（自動採番の UUID）と名前を差し込む。
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestSchema } from './site-rules.ts';

const TEMPLATE = fileURLToPath(new URL('../template', import.meta.url));

export class NewToolError extends Error {}

const escapeHtml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/**
 * ひな形を dir に作る。name は画面に出る名前（日本語で、機能が分かるもの）。
 * id は省略すると UUID を自動で採番する（同じツールの新しい版は、同じ id で出す。別のツールは、tool:new で作り直す）。
 * dir を省略すると my-tools/<id> を使う。作ったフォルダの場所と id を返す。
 */
export function createTool(dir: string | undefined, name: string, id: string = randomUUID()): { dir: string; id: string; name: string } {
	const trimmed = name.trim();
	const nameCheck = manifestSchema.shape.name.safeParse(trimmed);
	if (!nameCheck.success) throw new NewToolError(nameCheck.error.issues[0].message);
	if (!manifestSchema.shape.id.safeParse(id).success) throw new NewToolError('id は英小文字、数字、ハイフンの 3〜40 文字にしてください');
	const target = dir ?? join('my-tools', id);
	if (existsSync(target) && readdirSync(target).length > 0) throw new NewToolError(`フォルダが空ではありません: ${target}`);
	cpSync(TEMPLATE, target, { recursive: true });
	for (const file of readdirSync(target)) {
		const p = join(target, file);
		let text = readFileSync(p, 'utf-8').replaceAll('__ID__', id);
		if (file === 'manifest.json') {
			// 名前に引用符などが入っても壊れないよう、JSON として書き換える
			const manifest = JSON.parse(text);
			manifest.name = trimmed;
			text = JSON.stringify(manifest, null, '\t') + '\n';
		} else {
			text = text.replaceAll('__NAME__', escapeHtml(trimmed));
		}
		writeFileSync(p, text);
	}
	return { dir: target, id, name: trimmed };
}
