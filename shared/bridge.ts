// SDK からの要求を受けて処理する、ホスト（サイト本体）側の窓口
// ツールは信頼できないコードとして扱う。要求ごとに形式、権限、頻度、値の大きさを検証する。
import { z } from 'zod';
import type { ToolEntry, ToolPermission } from './registry';
import { MAX_BULK_ITEMS, SHARED_KIND_NAMES, SHARED_KINDS, SharedLimitError, type Referrer, type SharedKind, type SharedRecord, type UpdateManyResult, type UpdateSharedResult } from './shared-data';

/** data.list で読める公開ゲームデータ。観測記録と集計は装備データの一部なので、権限は装備データの読み取りと同じ */
export const DATA_KINDS = ['equipment', 'observations', 'observation-summaries', 'hypotheses', 'jobs', 'skill-tree-nodes', 'skills'] as const;
export type DataKind = (typeof DATA_KINDS)[number];

/** 種類ごとの読み取り権限 */
const DATA_KIND_PERMISSION: Record<DataKind, ToolPermission> = {
	equipment: 'data:read:equipment',
	observations: 'data:read:equipment',
	'observation-summaries': 'data:read:equipment',
	hypotheses: 'data:read:equipment',
	jobs: 'data:read:jobs',
	'skill-tree-nodes': 'data:read:skill-tree-nodes',
	skills: 'data:read:skills'
};

export type BridgeHandlers = {
	listData(kind: DataKind): Promise<unknown[]>;
	storageGet(key: string): Promise<unknown>;
	storageSet(key: string, value: unknown): Promise<void>;
	storageRemove(key: string): Promise<void>;
	authStatus(): Promise<{ loggedIn: boolean }>;
	/** 個人の共通データの権限を、利用者が許可しているか。未許可ならサイト本体で確認画面を出し、答えを待つ */
	ensureConsent(permission: ToolPermission): Promise<boolean>;
	/** 削除の前に、サイト本体で利用者に確認する（仕様書 10.4「本人確認付きで可能」） */
	/** referrers は、この記録を参照している、ほかの種類の記録の件数。1 件でもあれば、確認の画面で警告する */
	confirmDelete(kind: SharedKind, record: SharedRecord, referrers: Referrer[]): Promise<boolean>;
	sharedReferrers(kind: SharedKind, id: string): Promise<Referrer[]>;
	sharedUpdateMany(kind: SharedKind, items: { id: string; version: number; value: unknown }[]): Promise<UpdateManyResult>;
	sharedList(kind: SharedKind): Promise<SharedRecord[]>;
	sharedGet(kind: SharedKind, id: string): Promise<SharedRecord | null>;
	sharedAdd(kind: SharedKind, value: unknown): Promise<SharedRecord>;
	sharedUpdate(kind: SharedKind, id: string, version: number, value: unknown): Promise<UpdateSharedResult>;
	sharedRemove(kind: SharedKind, id: string): Promise<boolean>;
	/** 短い間に多くの更新が続いたとき、サイト本体で利用者に確認する（仕様書 10.5「大量更新時は本人確認を求める」） */
	confirmBulk(kind: SharedKind, count: number): Promise<boolean>;
};

export type BridgeResponse =
	| { id: number; ok: true; result: unknown }
	| { id: number; ok: false; error: { code: string; message: string; current?: unknown } };

const key = z
	.string()
	.min(1)
	.max(100)
	.regex(/^[\w.:-]+$/);

const sharedKind = z.enum(SHARED_KIND_NAMES as [SharedKind, ...SharedKind[]]);

const requestSchema = z.discriminatedUnion('method', [
	z.object({ id: z.number().int(), method: z.literal('data.list'), params: z.object({ kind: z.enum(DATA_KINDS) }) }),
	z.object({ id: z.number().int(), method: z.literal('storage.get'), params: z.object({ key }) }),
	z.object({ id: z.number().int(), method: z.literal('storage.set'), params: z.object({ key, value: z.unknown() }) }),
	z.object({ id: z.number().int(), method: z.literal('storage.remove'), params: z.object({ key }) }),
	z.object({ id: z.number().int(), method: z.literal('auth.status'), params: z.null() }),
	z.object({ id: z.number().int(), method: z.literal('shared.list'), params: z.object({ kind: sharedKind }) }),
	z.object({ id: z.number().int(), method: z.literal('shared.add'), params: z.object({ kind: sharedKind, value: z.unknown() }) }),
	z.object({
		id: z.number().int(),
		method: z.literal('shared.update'),
		params: z.object({ kind: sharedKind, id: z.uuid(), version: z.number().int().min(1), value: z.unknown() })
	}),
	z.object({
		id: z.number().int(),
		method: z.literal('shared.updateMany'),
		params: z.object({
			kind: sharedKind,
			items: z.array(z.object({ id: z.uuid(), version: z.number().int().min(1), value: z.unknown() })).min(1).max(MAX_BULK_ITEMS)
		})
	}),
	z.object({ id: z.number().int(), method: z.literal('shared.remove'), params: z.object({ kind: sharedKind, id: z.uuid() }) })
]);

type BridgeRequest = z.infer<typeof requestSchema>;

/** 要求に必要な権限。個人の共通データはデータの種類ごとに決まる */
function requiredPermission(req: BridgeRequest): ToolPermission | null {
	switch (req.method) {
		case 'data.list':
			return DATA_KIND_PERMISSION[req.params.kind];
		case 'storage.get':
		case 'storage.set':
		case 'storage.remove':
			return 'storage';
		case 'auth.status':
			return null;
		case 'shared.list':
			return `shared:read:${req.params.kind}`;
		case 'shared.add':
		case 'shared.update':
		case 'shared.updateMany':
		case 'shared.remove':
			return `shared:write:${req.params.kind}`;
	}
}

/** 1つの値として保存できる大きさの上限（JSON 文字列の長さ） */
export const MAX_VALUE_LENGTH = 100_000;

export type BridgeOptions = {
	/** 1秒あたりの要求数の上限 */
	ratePerSecond?: number;
	now?: () => number;
	/** この件数に達する更新か削除が、窓の時間の中で続いたら、利用者に確認する（仮値 10 件） */
	bulkThreshold?: number;
	/** 件数を数える時間（仮値 60 秒） */
	bulkWindowMs?: number;
};

export function createBridge(tool: ToolEntry, handlers: BridgeHandlers, options: BridgeOptions = {}) {
	const rate = options.ratePerSecond ?? 30;
	const now = options.now ?? (() => Date.now());
	let windowStart = now();
	let count = 0;
	let stopped = false;
	const bulkThreshold = options.bulkThreshold ?? 10;
	const bulkWindowMs = options.bulkWindowMs ?? 60_000;
	/** 更新と削除をした時刻。窓の外に出たものは捨てる */
	let writes: number[] = [];

	function fail(id: number, code: string, message: string): BridgeResponse {
		return { id, ok: false, error: { code, message } };
	}

	async function handle(raw: unknown): Promise<BridgeResponse | null> {
		const id = typeof raw === 'object' && raw !== null && typeof (raw as { id?: unknown }).id === 'number' ? (raw as { id: number }).id : -1;
		if (stopped) return fail(id, 'stopped', 'このツールは停止されています');

		const t = now();
		if (t - windowStart >= 1000) {
			windowStart = t;
			count = 0;
		}
		if (++count > rate) return fail(id, 'rate_limited', '要求が多すぎます');

		const parsed = requestSchema.safeParse(raw);
		if (!parsed.success) {
			return id === -1 ? null : fail(id, 'bad_request', '要求の形式が正しくありません');
		}
		const req = parsed.data;
		const need = requiredPermission(req);
		// 権限は、ツールの申告ではなくホスト側の登録（registry.ts）の値で判定する
		if (need && !tool.permissions.includes(need)) {
			return fail(req.id, 'forbidden', `権限 ${need} がありません`);
		}
		if (req.method === 'shared.remove' && SHARED_KINDS[req.params.kind].managerToolId !== tool.id) {
			return fail(req.id, 'forbidden', '削除できるのは、このデータを管理するツールだけです。ツールの中で非表示にしてください');
		}
		// 個人の共通データは、登録された権限に加えて利用者の許可が要る
		if (need?.startsWith('shared:') && !(await handlers.ensureConsent(need))) {
			return fail(req.id, 'consent_denied', '利用者が個人データの利用を許可しませんでした');
		}

		try {
			switch (req.method) {
				case 'data.list':
					return { id: req.id, ok: true, result: await handlers.listData(req.params.kind) };
				case 'storage.get':
					return { id: req.id, ok: true, result: (await handlers.storageGet(req.params.key)) ?? null };
				case 'storage.set': {
					let json: string | undefined;
					try {
						json = JSON.stringify(req.params.value);
					} catch {
						json = undefined;
					}
					if (json === undefined) return fail(req.id, 'bad_request', 'JSON にできない値は保存できません');
					if (json.length > MAX_VALUE_LENGTH) return fail(req.id, 'too_large', '値が大きすぎます');
					await handlers.storageSet(req.params.key, JSON.parse(json));
					return { id: req.id, ok: true, result: null };
				}
				case 'storage.remove':
					await handlers.storageRemove(req.params.key);
					return { id: req.id, ok: true, result: null };
				case 'auth.status':
					return { id: req.id, ok: true, result: await handlers.authStatus() };
				case 'shared.list':
					return { id: req.id, ok: true, result: await handlers.sharedList(req.params.kind) };
				case 'shared.add': {
					const value = SHARED_KINDS[req.params.kind].schema.safeParse(req.params.value);
					if (!value.success) return fail(req.id, 'invalid_value', `値が ${req.params.kind} の形に合いません`);
					return { id: req.id, ok: true, result: await handlers.sharedAdd(req.params.kind, value.data) };
				}
				case 'shared.update': {
					const value = SHARED_KINDS[req.params.kind].schema.safeParse(req.params.value);
					if (!value.success) return fail(req.id, 'invalid_value', `値が ${req.params.kind} の形に合いません`);
					// 短い間の更新が閾値に達したら確認する。承認されたら数え直す（次の閾値まで確認しない）
					const nowMs = now();
					writes = writes.filter((w) => nowMs - w < bulkWindowMs);
					if (writes.length + 1 >= bulkThreshold) {
						if (!(await handlers.confirmBulk(req.params.kind, writes.length + 1))) return fail(req.id, 'cancelled', '利用者が大量の更新を取りやめました');
						writes = [];
					}
					writes.push(nowMs);
					const r = await handlers.sharedUpdate(req.params.kind, req.params.id, req.params.version, value.data);
					if (r.ok) return { id: req.id, ok: true, result: r.record };
					if (r.reason === 'not_found') return fail(req.id, 'not_found', '見つかりません');
					return { id: req.id, ok: false, error: { code: 'conflict', message: 'ほかの操作で先に更新されました', current: r.current } };
				}
				case 'shared.updateMany': {
					const { kind, items } = req.params;
					if (new Set(items.map((i) => i.id)).size !== items.length) return fail(req.id, 'bad_request', '同じ id が重複しています');
					const values: { id: string; version: number; value: unknown }[] = [];
					for (const [i, item] of items.entries()) {
						const value = SHARED_KINDS[kind].schema.safeParse(item.value);
						if (!value.success) return fail(req.id, 'invalid_value', `${i + 1} 件目の値が ${kind} の形に合いません`);
						values.push({ id: item.id, version: item.version, value: value.data });
					}
					// まとめて更新した件数も、短い間の更新として数える。閾値に達するなら、1 回だけ確認する。承認されたら数え直す
					const nowMs = now();
					writes = writes.filter((w) => nowMs - w < bulkWindowMs);
					if (writes.length + values.length >= bulkThreshold) {
						if (!(await handlers.confirmBulk(kind, writes.length + values.length))) return fail(req.id, 'cancelled', '利用者が大量の更新を取りやめました');
						writes = [];
					} else {
						for (let i = 0; i < values.length; i++) writes.push(nowMs);
					}
					const r = await handlers.sharedUpdateMany(kind, values);
					if (r.ok) return { id: req.id, ok: true, result: r.records };
					if (r.reason === 'not_found') return fail(req.id, 'not_found', `見つかりません（id: ${r.id}）。1 件も更新していません`);
					return { id: req.id, ok: false, error: { code: 'conflict', message: `ほかの操作で先に更新されました（id: ${r.id}）。1 件も更新していません`, current: r.current } };
				}
				case 'shared.remove': {
					const record = await handlers.sharedGet(req.params.kind, req.params.id);
					if (!record) return fail(req.id, 'not_found', '見つかりません');
					const referrers = await handlers.sharedReferrers(req.params.kind, req.params.id);
					if (!(await handlers.confirmDelete(req.params.kind, record, referrers))) return fail(req.id, 'cancelled', '利用者が削除を取りやめました');
					// 削除は 1 件ずつ利用者が確認しているので、ここでは件数だけ数える（更新の確認の判定に入れる）
					writes.push(now());
					if (!(await handlers.sharedRemove(req.params.kind, req.params.id))) return fail(req.id, 'not_found', '見つかりません');
					return { id: req.id, ok: true, result: null };
				}
			}
		} catch (e) {
			if (e instanceof SharedLimitError) return fail(req.id, 'limit', e.message);
			console.error('[tool bridge]', tool.id, e);
			return fail(req.id, 'internal', '処理に失敗しました');
		}
	}

	return {
		handle,
		/** 緊急停止。以後の要求をすべて拒否する */
		stop() {
			stopped = true;
		}
	};
}

/** ツールの枠の高さの範囲(px)。ツールが大きすぎる値や小さすぎる値を送っても、この範囲に収める */
export const MIN_FRAME_HEIGHT = 100;
export const MAX_FRAME_HEIGHT = 20_000;

/** 高さの通知(`{ method: 'ui.resize', params: { height } }`、id なし)なら枠の高さ(px)を返す。それ以外は null */
export function resizeHeight(data: unknown): number | null {
	if (typeof data !== 'object' || data === null) return null;
	const d = data as { id?: unknown; method?: unknown; params?: { height?: unknown } | null };
	if (d.method !== 'ui.resize' || d.id !== undefined) return null;
	const h = d.params?.height;
	if (typeof h !== 'number' || !Number.isFinite(h)) return null;
	return Math.min(MAX_FRAME_HEIGHT, Math.max(MIN_FRAME_HEIGHT, Math.ceil(h)));
}

/**
 * iframe にツールを接続する。
 * sandbox（allow-same-origin なし）の iframe はオリジンが null になるため、送信元はオリジンではなく
 * MessageChannel のポートで識別する。ポートは iframe の最初の読み込み時に一度だけ渡す。
 * iframe が別のページへ移動した（2回目の load）場合は、接続を切って停止する。
 */
export function connectIframe(iframe: HTMLIFrameElement, tool: ToolEntry, handlers: BridgeHandlers, onStopped?: (reason: string) => void) {
	const bridge = createBridge(tool, handlers);
	let channel: MessageChannel | null = null;
	let loads = 0;

	const onLoad = () => {
		loads++;
		if (loads > 1) {
			disconnect('ツールのページが移動したため接続を切りました');
			return;
		}
		channel = new MessageChannel();
		channel.port1.onmessage = async (event) => {
			// ツールの中身の高さの通知。返事は要らない。枠の高さを、範囲を決めて合わせる
			const height = resizeHeight(event.data);
			if (height !== null) {
				iframe.style.height = `${height}px`;
				return;
			}
			const res = await bridge.handle(event.data);
			if (res && channel) channel.port1.postMessage(res);
		};
		iframe.contentWindow?.postMessage(
			{ type: 'genso:init', toolId: tool.id, version: tool.version, sdkMajor: tool.sdkMajor },
			'*',
			[channel.port2]
		);
	};

	function disconnect(reason: string) {
		bridge.stop();
		channel?.port1.close();
		channel = null;
		onStopped?.(reason);
	}

	iframe.addEventListener('load', onLoad);
	return {
		disconnect() {
			iframe.removeEventListener('load', onLoad);
			disconnect('接続を終了しました');
		}
	};
}
