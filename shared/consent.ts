// 個人の共通データを使う前に、利用者の許可を確かめる（仕様書 11.1「ユーザー許可」、11.2）
import type { ToolPermission } from './registry';

export type GrantStore = {
	get(toolId: string): Promise<string[]>;
	grant(toolId: string, permissions: string[]): Promise<void>;
	revokeAll(toolId: string): Promise<void>;
};

/**
 * 未許可の権限が要求されたら、ツールが登録している個人データの権限のうち未許可のものをまとめて利用者に聞く。
 * 同時に複数の要求が来ても、確認画面は 1 つだけ出す。
 * 断られたら、この画面を開いている間は同じツールに聞き直さない（ツールが確認画面を出し続けるのを防ぐ）。
 */
export function createConsentGate(opts: {
	toolId: string;
	/** ツールが登録している権限（registry.ts の値） */
	toolPermissions: readonly ToolPermission[];
	grants: GrantStore;
	/** 利用者に確認画面を出し、許可したら true */
	ask(permissions: ToolPermission[]): Promise<boolean>;
}) {
	const shared = opts.toolPermissions.filter((p) => p.startsWith('shared:'));
	let denied = false;
	let queue: Promise<unknown> = Promise.resolve();

	async function decide(permission: ToolPermission): Promise<boolean> {
		const granted = await opts.grants.get(opts.toolId);
		if (granted.includes(permission)) return true;
		if (denied) return false;
		const missing = shared.filter((p) => !granted.includes(p));
		if (await opts.ask(missing)) {
			await opts.grants.grant(opts.toolId, missing);
			return true;
		}
		denied = true;
		return false;
	}

	return {
		ensureConsent(permission: ToolPermission): Promise<boolean> {
			// 1 つずつ順に判定し、前の確認の答えを次の判定で使う
			const result = queue.then(() => decide(permission));
			queue = result.catch(() => undefined);
			return result;
		},
		/** 許可をすべて取り消す。取り消した後の要求では、また確認画面を出す */
		async revokeAll(): Promise<void> {
			await opts.grants.revokeAll(opts.toolId);
			denied = false;
		}
	};
}
