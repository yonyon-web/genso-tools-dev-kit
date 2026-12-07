// tool:new の中身。dev-kit/template/ のひな形をコピーして、id と名前を差し込む。
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestSchema } from './site-rules.ts';

const TEMPLATE = fileURLToPath(new URL('../template', import.meta.url));

export class NewToolError extends Error {}

export function createTool(dir: string, id: string): void {
	if (!manifestSchema.shape.id.safeParse(id).success) throw new NewToolError('id は英小文字、数字、ハイフンの 3〜40 文字にしてください');
	if (existsSync(dir) && readdirSync(dir).length > 0) throw new NewToolError(`フォルダが空ではありません: ${dir}`);
	cpSync(TEMPLATE, dir, { recursive: true });
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		writeFileSync(p, readFileSync(p, 'utf-8').replaceAll('__ID__', id));
	}
}
