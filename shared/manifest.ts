// ツールのマニフェスト（仕様書 7.3）と、提出された ZIP の中身の検証（仕様書 7.4 の「ファイル構造・容量・展開先を検証する」）。
// ブラウザでもサーバーでも動く純粋な関数だけを置く。ZIP の展開はサーバー側（tool-files.ts）が行う。
import { z } from 'zod';
import { SHARED_KIND_NAMES } from './shared-data.ts';
import type { ToolPermission } from './registry.ts';

export const MAX_FILES = 200;
export const MAX_TOTAL_BYTES = 5 * 1024 * 1024;
export const ALLOWED_EXTENSIONS = ['.html', '.js', '.mjs', '.css', '.json', '.svg', '.png', '.webp', '.txt', '.md'];

const kindPattern = SHARED_KIND_NAMES.join('|');
const permissionPattern = new RegExp(`^(data:read:(equipment|jobs|skill-tree-nodes|skills)|storage|shared:(read|write):(${kindPattern}))$`);

/** ZIP の中のパス（展開先の外に出ないもの）。ディレクトリ区切りは / のみ */
export function isSafePath(path: string): boolean {
	if (path === '' || path.startsWith('/') || path.includes('\\') || path.includes('\u0000') || /^[a-zA-Z]:/.test(path)) return false;
	return path.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

/** ひな形に入っている仮の説明。書き換えずに提出するのを防ぐ */
export const DESCRIPTION_PLACEHOLDER = 'ここにツールの説明を書く';
export const DESCRIPTION_MIN = 20;
export const DESCRIPTION_MAX = 200;

export const manifestSchema = z.object({
	id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,39}$/, 'id は英小文字、数字、ハイフンの 3〜40 文字にしてください'),
	name: z.string().trim().min(1, 'name は、機能が分かる日本語の名前を 1〜40 文字で書いてください').max(40, 'name は 40 文字以内にしてください'),
	version: z.string().regex(/^\d+\.\d+\.\d+$/, 'version は 1.0.0 の形にしてください'),
	sdkMajor: z.literal(1),
	entry: z.string().refine((p) => isSafePath(p) && p.endsWith('.html'), 'entry は ZIP 内の .html ファイルのパスにしてください'),
	description: z
		.string({ error: 'description がありません。どういうツールか分かる説明を書いてください' })
		.trim()
		.min(DESCRIPTION_MIN, `description は、どういうツールか分かる説明を ${DESCRIPTION_MIN} 文字以上で書いてください（何をするツールで、誰がどんなときに使うか）`)
		.max(DESCRIPTION_MAX, `description は ${DESCRIPTION_MAX} 文字以内にしてください`)
		.refine((d) => !d.includes(DESCRIPTION_PLACEHOLDER), 'description が、ひな形の仮の文のままです。ツールの説明に書き換えてください'),
	permissions: z
		.array(z.string().regex(permissionPattern, '知らない権限が含まれています'))
		.max(20)
		.transform((p) => p as ToolPermission[]),
	uses: z.array(z.string().max(40)).max(20).default([]),
	category: z.string().trim().min(1).max(20),
	tags: z.array(z.string().trim().min(1).max(20)).max(10).default([]),
	gameVersion: z.string().trim().max(30).default('未指定')
});

export type ToolManifest = z.infer<typeof manifestSchema>;

export type PackageCheck = { ok: true; manifest: ToolManifest } | { ok: false; message: string };

/** 展開前のファイル名と宣言サイズの一覧と、マニフェストの文字列から、提出物として受け付けてよいか確かめる */
export function checkPackage(entries: { name: string; size: number }[], manifestText: string | null): PackageCheck {
	if (entries.length > MAX_FILES) return { ok: false, message: `ファイルが多すぎます（${MAX_FILES} 個まで）` };
	let total = 0;
	for (const e of entries) {
		if (!isSafePath(e.name)) return { ok: false, message: `使えないパスがあります: ${e.name}` };
		if (!ALLOWED_EXTENSIONS.some((ext) => e.name.toLowerCase().endsWith(ext))) return { ok: false, message: `使えない種類のファイルです: ${e.name}` };
		total += e.size;
	}
	if (total > MAX_TOTAL_BYTES) return { ok: false, message: `合計容量が大きすぎます（${MAX_TOTAL_BYTES / 1024 / 1024}MB まで）` };
	if (manifestText === null) return { ok: false, message: 'manifest.json が ZIP の直下にありません' };
	let json: unknown;
	try {
		json = JSON.parse(manifestText);
	} catch {
		return { ok: false, message: 'manifest.json が JSON として読めません' };
	}
	const parsed = manifestSchema.safeParse(json);
	if (!parsed.success) {
		const issue = parsed.error.issues[0];
		return { ok: false, message: `manifest.json の ${issue.path.join('.') || '全体'}: ${issue.message}` };
	}
	if (!entries.some((e) => e.name === parsed.data.entry)) return { ok: false, message: `entry のファイルが ZIP にありません: ${parsed.data.entry}` };
	return { ok: true, manifest: parsed.data };
}
