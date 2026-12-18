// ツールの型と、権限の表示、配信 URL。ブラウザ側でも使うので DB には触れない。
// ツールの一覧は DB（tools と tool_versions の表）にあり、読み取りは src/lib/server/tool-repo.ts が行う。
// 権限は、運営者が承認した版のマニフェストの値を正とする（ツールが後から変えられない）。

import type { SharedKind } from './shared-data';

/** shared:read / shared:write は個人の共通データの権限。登録に加えて、使う前に利用者の許可が要る（仕様書 11.1） */
export type ToolPermission = 'data:read:equipment' | 'data:read:jobs' | 'data:read:skill-tree-nodes' | 'data:read:skills' | 'storage' | `shared:read:${SharedKind}` | `shared:write:${SharedKind}`;

export type ToolEntry = {
	id: string;
	name: string;
	version: string;
	sdkMajor: 1;
	entry: string;
	description: string;
	permissions: ToolPermission[];
	category: string;
	tags: string[];
	/** 開発者とメンテナーの表示名（仕様書 8） */
	developer: string;
	/** 対応ゲームバージョン（仕様書 8）。例: 1.1.16 以降 */
	gameVersion: string;
	/** 公開中の版の最終更新日（YYYY-MM-DD） */
	updatedAt: string;
};

/** 権限を利用者向けの言葉にする */
export function permissionLabel(p: ToolPermission): string {
	if (p === 'storage') return 'ツール専用データの保存';
	if (p === 'data:read:equipment') return '装備データの読み取り';
	if (p === 'data:read:jobs') return '職業データの読み取り';
	if (p === 'data:read:skill-tree-nodes') return 'スキルツリーデータの読み取り';
	if (p === 'data:read:skills') return 'スキルデータ(レベル別の数値と攻撃)の読み取り';
	const [, mode, kind] = p.split(':');
	const label = kind === 'ownedEquipment' ? '所持装備' : kind;
	return mode === 'read' ? `${label}（個人データ）の読み取り` : `${label}（個人データ）の登録と更新`;
}

export function toolUrl(toolOrigin: string, tool: ToolEntry): string {
	return `${toolOrigin}/tools/${encodeURIComponent(tool.id)}/${encodeURIComponent(tool.version)}/${tool.entry}`;
}
