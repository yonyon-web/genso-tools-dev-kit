// 個人の共通データ（仕様書 10.3〜10.5）
// 複数のツールで使う個人データ。データの形はプラットフォーム（ここ）で定義し、サイト本体のオリジンの IndexedDB に置く。
// 保存領域は利用者（ログインユーザーID、未ログインなら guest）ごとに分ける。ツールは SDK を通してだけ読み書きする。
import { z } from 'zod';

export const SHARED_KINDS = {
	ownedEquipment: {
		label: '所持装備',
		/** このデータを定義した管理ツール。削除できるのは管理ツールだけ（仕様書 10.4） */
		managerToolId: 'owned-equipment',
		/** 1 人が持てる件数の上限（仕様書 10.5「更新件数・頻度を制限する」） */
		maxRecords: 2000,
		/**
		 * 更新前の状態の履歴（仕様書 10.5）。データの種類ごとに、残す世代数と、連続した更新を 1 世代にまとめる秒数を決める。
		 * 同じツールが、最後の更新から mergeSeconds 秒以内に続けて更新したときは、新しい世代を作らない。
		 * ツールには設定させない（長い履歴を指定して保存容量を圧迫できてしまうため）
		 */
		history: { generations: 5, mergeSeconds: 30 },
		/** 値が指す先。読み込みのときに、参照先が存在するかを確かめる（仕様書 10.6「参照関係を検証する」） */
		references: [{ field: 'equipmentId', target: 'equipment' }] as { field: string; target: string }[],
		schema: z
			.object({
				equipmentId: z.uuid(),
				count: z.number().int().min(1).max(999),
				memo: z.string().max(200).default('')
			})
			.strict()
	}
} as const;

export type SharedKind = keyof typeof SHARED_KINDS;
export const SHARED_KIND_NAMES = Object.keys(SHARED_KINDS) as SharedKind[];

/** ツールに渡す形。削除済みの印や、どのツールが書いたかは渡さない（仕様書 10.5「管理情報を変更できないようにする」） */
export type SharedRecord = { id: string; version: number; updatedAt: string; value: unknown };

type StoredRecord = {
	userKey: string;
	kind: SharedKind;
	id: string;
	version: number;
	deleted: boolean;
	value: unknown;
	createdByTool: string;
	updatedByTool: string;
	updatedAt: string;
};

export type UpdateSharedResult =
	| { ok: true; record: SharedRecord }
	| { ok: false; reason: 'not_found' }
	| { ok: false; reason: 'conflict'; current: SharedRecord };

const DB_NAME = 'genso-shared';
const RECORDS = 'records';
const GRANTS = 'grants';
const HISTORY = 'history';

/** 利用者が「保存データ」画面から行う操作を、ツールの書き込みと区別するための名前 */
export const SITE_ACTOR = 'site';

/** 世代数と秒数が極端な値にならないよう、設定値に上限と下限を置く */
export function historyLimits(kind: SharedKind): { generations: number; mergeMs: number } {
	const h = SHARED_KINDS[kind].history;
	return { generations: Math.min(20, Math.max(1, Math.floor(h.generations))), mergeMs: Math.min(300, Math.max(0, h.mergeSeconds)) * 1000 };
}

/** 履歴 1 件（更新や削除の直前の状態）。changedByTool はその状態を書き換えたツール */
export type HistoryEntry = { seq: number; version: number; value: unknown; changedByTool: string; changedAt: string };
type StoredHistory = HistoryEntry & { userKey: string; kind: SharedKind; id: string };

export function openSharedDb(idb: IDBFactory): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = idb.open(DB_NAME, 2);
		req.onupgradeneeded = (ev) => {
			const db = req.result;
			if (ev.oldVersion < 1) {
				const records = db.createObjectStore(RECORDS, { keyPath: ['userKey', 'kind', 'id'] });
				records.createIndex('byOwnerKind', ['userKey', 'kind']);
				db.createObjectStore(GRANTS);
			}
			if (ev.oldVersion < 2) {
				const history = db.createObjectStore(HISTORY, { keyPath: 'seq', autoIncrement: true });
				history.createIndex('byRecord', ['userKey', 'kind', 'id']);
				history.createIndex('byOwner', ['userKey']);
			}
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

/**
 * 1 つの IndexedDB トランザクションの中で読み書きする。
 * 更新番号の照合と書き込みを同じトランザクションで行うため、別タブの書き込みと混ざらない。
 */
function inTx<T>(db: IDBDatabase, store: string, mode: IDBTransactionMode, body: (s: IDBObjectStore, done: (v: T) => void) => void): Promise<T> {
	return new Promise((resolve, reject) => {
		const tx = db.transaction(store, mode);
		let result: T;
		body(tx.objectStore(store), (v) => (result = v));
		tx.oncomplete = () => resolve(result);
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error ?? new Error('aborted'));
	});
}

/** 複数の保存先（records と history）をまたいで、1 つのトランザクションで読み書きする */
function inTxs<T>(db: IDBDatabase, stores: string[], body: (s: Record<string, IDBObjectStore>, done: (v: T) => void) => void): Promise<T> {
	return new Promise((resolve, reject) => {
		const tx = db.transaction(stores, 'readwrite');
		let result: T;
		body(Object.fromEntries(stores.map((n) => [n, tx.objectStore(n)])), (v) => (result = v));
		tx.oncomplete = () => resolve(result);
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error ?? new Error('aborted'));
	});
}

/** 更新前の状態を履歴に足し、世代数を超えた古いものを消す。同じトランザクションの中で呼ぶ */
function pushHistory(h: IDBObjectStore, before: StoredRecord, actor: string, at: string) {
	const entry: Omit<StoredHistory, 'seq'> = { userKey: before.userKey, kind: before.kind, id: before.id, version: before.version, value: before.value, changedByTool: actor, changedAt: at };
	h.add(entry);
	const all = h.index('byRecord').getAll([before.userKey, before.kind, before.id]);
	all.onsuccess = () => {
		const rows = (all.result as StoredHistory[]).sort((a, b) => a.seq - b.seq);
		for (const old of rows.slice(0, Math.max(0, rows.length - historyLimits(before.kind).generations))) h.delete(old.seq);
	};
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 1 回で更新できる件数の上限（仕様書 10.5「更新件数を制限する」） */
export const MAX_BULK_ITEMS = 100;

/** あるデータ種類の記録が、ほかのデータ種類の記録から参照されている件数（削除の確認で警告するために使う） */
export type Referrer = { kind: SharedKind; count: number };

/**
 * target に指定された種類（kind）を参照している種類を探し、id を指している生きた記録の件数を数える。
 * 定義（kinds）と、種類ごとの記録の一覧（recordsOf）を受け取る純粋な関数にして、定義が増えても同じ形で使えるようにする
 */
export function countReferrers(
	kinds: Record<string, { references: readonly { field: string; target: string }[] }>,
	kind: string,
	id: string,
	recordsOf: (kind: string) => { value: unknown }[]
): { kind: string; count: number }[] {
	const out: { kind: string; count: number }[] = [];
	for (const [k, def] of Object.entries(kinds)) {
		if (k === kind) continue;
		const fields = def.references.filter((r) => r.target === kind).map((r) => r.field);
		if (fields.length === 0) continue;
		const count = recordsOf(k).filter((r) => fields.some((f) => (r.value as Record<string, unknown>)?.[f] === id)).length;
		if (count > 0) out.push({ kind: k, count });
	}
	return out;
}

export type UpdateManyResult =
	| { ok: true; records: SharedRecord[] }
	| { ok: false; reason: 'not_found'; id: string }
	| { ok: false; reason: 'conflict'; id: string; current: SharedRecord };

const toShared = (r: StoredRecord): SharedRecord => ({ id: r.id, version: r.version, updatedAt: r.updatedAt, value: r.value });

export class SharedLimitError extends Error {}

export function createSharedStore(userKey: string, idb: IDBFactory = indexedDB, now: () => Date = () => new Date()) {
	let dbPromise: Promise<IDBDatabase> | null = null;
	const db = () => (dbPromise ??= openSharedDb(idb));

	function listAll(d: IDBDatabase, kind: SharedKind) {
		return inTx<StoredRecord[]>(d, RECORDS, 'readonly', (s, done) => {
			const req = s.index('byOwnerKind').getAll([userKey, kind]);
			req.onsuccess = () => done(req.result as StoredRecord[]);
		});
	}

	return {
		/** 削除済みを除いた一覧 */
		async list(kind: SharedKind): Promise<SharedRecord[]> {
			const rows = await listAll(await db(), kind);
			return rows.filter((r) => !r.deleted).map(toShared);
		},

		async add(kind: SharedKind, value: unknown, toolId: string): Promise<SharedRecord> {
			const result = await inTx<SharedRecord | 'limit'>(await db(), RECORDS, 'readwrite', (s, done) => {
				// 削除済みは数えない（数えると、登録と削除を繰り返した利用者が二度と登録できなくなる）
				const allReq = s.index('byOwnerKind').getAll([userKey, kind]);
				allReq.onsuccess = () => {
					const alive = (allReq.result as StoredRecord[]).filter((r) => !r.deleted).length;
					if (alive >= SHARED_KINDS[kind].maxRecords) return done('limit');
					const rec: StoredRecord = {
						userKey,
						kind,
						id: crypto.randomUUID(),
						version: 1,
						deleted: false,
						value,
						createdByTool: toolId,
						updatedByTool: toolId,
						updatedAt: now().toISOString()
					};
					s.add(rec);
					done(toShared(rec));
				};
			});
			if (result === 'limit') throw new SharedLimitError('件数の上限に達しています');
			return result;
		},

		/**
		 * 更新番号（expectedVersion）が一致したときだけ値を置き換える（仕様書 10.5「更新番号による競合検知」）。
		 * 更新前の状態は履歴に残す。ただし、値が変わらない更新は何もせず、
		 * 同じツールが最後の更新から設定秒数以内に続けた更新は、新しい世代を作らない（連続の始まる直前の状態が履歴に残っている）
		 */
		async update(kind: SharedKind, id: string, expectedVersion: number, value: unknown, toolId: string): Promise<UpdateSharedResult> {
			return inTxs<UpdateSharedResult>(await db(), [RECORDS, HISTORY], (st, done) => {
				const req = st[RECORDS].get([userKey, kind, id]);
				req.onsuccess = () => {
					const cur = req.result as StoredRecord | undefined;
					if (!cur || cur.deleted) return done({ ok: false, reason: 'not_found' });
					if (cur.version !== expectedVersion) return done({ ok: false, reason: 'conflict', current: toShared(cur) });
					if (sameValue(cur.value, value)) return done({ ok: true, record: toShared(cur) });
					const at = now();
					const merged = cur.updatedByTool === toolId && at.getTime() - new Date(cur.updatedAt).getTime() <= historyLimits(kind).mergeMs;
					if (!merged) pushHistory(st[HISTORY], cur, toolId, at.toISOString());
					const next: StoredRecord = { ...cur, value, version: cur.version + 1, updatedByTool: toolId, updatedAt: at.toISOString() };
					st[RECORDS].put(next);
					done({ ok: true, record: toShared(next) });
				};
			});
		},

		/**
		 * 複数の記録を、1 回の操作でまとめて更新する。1 件でも見つからないか更新番号が違えば、何も書かない。
		 * 履歴は、1 件ずつの更新と同じ規則（値が変わらないものは何もしない、同じツールの連続は 1 世代にまとめる）で残す
		 */
		async updateMany(kind: SharedKind, items: { id: string; version: number; value: unknown }[], toolId: string): Promise<UpdateManyResult> {
			if (items.length > MAX_BULK_ITEMS) throw new SharedLimitError(`1 回で更新できるのは ${MAX_BULK_ITEMS} 件までです`);
			return inTxs<UpdateManyResult>(await db(), [RECORDS, HISTORY], (st, done) => {
				const current = new Map<string, StoredRecord>();
				let pending = items.length;
				let settled = false;
				const finish = (r: UpdateManyResult) => {
					if (settled) return;
					settled = true;
					done(r);
				};
				if (items.length === 0) return finish({ ok: true, records: [] });
				for (const item of items) {
					const req = st[RECORDS].get([userKey, kind, item.id]);
					req.onsuccess = () => {
						const cur = req.result as StoredRecord | undefined;
						if (settled) return;
						if (!cur || cur.deleted) return finish({ ok: false, reason: 'not_found', id: item.id });
						if (cur.version !== item.version) return finish({ ok: false, reason: 'conflict', id: item.id, current: toShared(cur) });
						current.set(item.id, cur);
						if (--pending > 0) return;
						// 全件の照合が通ったので、書き込む。ここまでに 1 件も書いていないので、途中で失敗しても何も残らない
						const at = now();
						const records: SharedRecord[] = [];
						for (const it of items) {
							const cur = current.get(it.id)!;
							if (sameValue(cur.value, it.value)) {
								records.push(toShared(cur));
								continue;
							}
							const merged = cur.updatedByTool === toolId && at.getTime() - new Date(cur.updatedAt).getTime() <= historyLimits(kind).mergeMs;
							if (!merged) pushHistory(st[HISTORY], cur, toolId, at.toISOString());
							const next: StoredRecord = { ...cur, value: it.value, version: cur.version + 1, updatedByTool: toolId, updatedAt: at.toISOString() };
							st[RECORDS].put(next);
							records.push(toShared(next));
						}
						finish({ ok: true, records });
					};
				}
			});
		},

		/** 削除の確認で警告するため、この記録を参照している、ほかの種類の記録の件数を数える */
		async referrers(kind: SharedKind, id: string): Promise<Referrer[]> {
			const d = await db();
			const lists = new Map<string, { value: unknown }[]>();
			for (const k of SHARED_KIND_NAMES) lists.set(k, (await listAll(d, k)).filter((r) => !r.deleted));
			return countReferrers(SHARED_KINDS, kind, id, (k) => lists.get(k) ?? []) as Referrer[];
		},

		/** 論理削除（仕様書 10.5「削除は論理削除とする」）。削除の直前の状態は、時間にかかわらず新しい世代として履歴に残す。見つからなければ false */
		async remove(kind: SharedKind, id: string, toolId: string): Promise<boolean> {
			return inTxs<boolean>(await db(), [RECORDS, HISTORY], (st, done) => {
				const req = st[RECORDS].get([userKey, kind, id]);
				req.onsuccess = () => {
					const cur = req.result as StoredRecord | undefined;
					if (!cur || cur.deleted) return done(false);
					const at = now().toISOString();
					pushHistory(st[HISTORY], cur, toolId, at);
					st[RECORDS].put({ ...cur, deleted: true, version: cur.version + 1, updatedByTool: toolId, updatedAt: at });
					done(true);
				};
			});
		},

		/** 削除の確認画面に出すため、1 件を読む */
		async get(kind: SharedKind, id: string): Promise<SharedRecord | null> {
			const rec = await inTx<StoredRecord | undefined>(await db(), RECORDS, 'readonly', (s, done) => {
				const req = s.get([userKey, kind, id]);
				req.onsuccess = () => done(req.result as StoredRecord | undefined);
			});
			return rec && !rec.deleted ? toShared(rec) : null;
		},

		// ここから下は、利用者が「保存データ」画面から行う操作（仕様書 10.6）。ツールからは呼べない

		/** 削除済みの一覧（復元と完全削除の候補） */
		async listDeleted(kind: SharedKind): Promise<SharedRecord[]> {
			return (await listAll(await db(), kind)).filter((r) => r.deleted).map(toShared);
		},

		/** 削除済みのデータを元に戻す。件数の上限に達しているときは SharedLimitError */
		async restoreDeleted(kind: SharedKind, id: string): Promise<SharedRecord | null> {
			const result = await inTx<SharedRecord | 'limit' | null>(await db(), RECORDS, 'readwrite', (s, done) => {
				const req = s.get([userKey, kind, id]);
				req.onsuccess = () => {
					const cur = req.result as StoredRecord | undefined;
					if (!cur || !cur.deleted) return done(null);
					const allReq = s.index('byOwnerKind').getAll([userKey, kind]);
					allReq.onsuccess = () => {
						if ((allReq.result as StoredRecord[]).filter((r) => !r.deleted).length >= SHARED_KINDS[kind].maxRecords) return done('limit');
						const next: StoredRecord = { ...cur, deleted: false, version: cur.version + 1, updatedByTool: SITE_ACTOR, updatedAt: now().toISOString() };
						s.put(next);
						done(toShared(next));
					};
				};
			});
			if (result === 'limit') throw new SharedLimitError('件数の上限に達しています');
			return result;
		},

		/** 削除済みのデータを、履歴ごと完全に消す（仕様書 10.6「本人による完全削除」）。削除済みでないものは消さない */
		async purgeDeleted(kind: SharedKind, id: string): Promise<boolean> {
			return inTxs<boolean>(await db(), [RECORDS, HISTORY], (st, done) => {
				const req = st[RECORDS].get([userKey, kind, id]);
				req.onsuccess = () => {
					const cur = req.result as StoredRecord | undefined;
					if (!cur || !cur.deleted) return done(false);
					st[RECORDS].delete([userKey, kind, id]);
					const keys = st[HISTORY].index('byRecord').getAllKeys([userKey, kind, id]);
					keys.onsuccess = () => {
						for (const k of keys.result) st[HISTORY].delete(k);
						done(true);
					};
				};
			});
		},

		/** 1 件の更新前の履歴（新しい順） */
		async history(kind: SharedKind, id: string): Promise<HistoryEntry[]> {
			const rows = await inTx<StoredHistory[]>(await db(), HISTORY, 'readonly', (s, done) => {
				const req = s.index('byRecord').getAll([userKey, kind, id]);
				req.onsuccess = () => done(req.result as StoredHistory[]);
			});
			return rows.sort((a, b) => b.seq - a.seq).map(({ seq, version, value, changedByTool, changedAt }) => ({ seq, version, value, changedByTool, changedAt }));
		},

		/** 履歴の 1 世代の値に戻す。戻す前の状態も履歴に残すので、戻し直せる。見つからなければ null、今の定義に合わない値なら 'invalid' */
		async restoreHistory(kind: SharedKind, id: string, seq: number): Promise<SharedRecord | 'invalid' | null> {
			return inTxs<SharedRecord | 'invalid' | null>(await db(), [RECORDS, HISTORY], (st, done) => {
				const req = st[RECORDS].get([userKey, kind, id]);
				req.onsuccess = () => {
					const cur = req.result as StoredRecord | undefined;
					const hreq = st[HISTORY].get(seq);
					hreq.onsuccess = () => {
						const h = hreq.result as StoredHistory | undefined;
						if (!cur || cur.deleted || !h || h.userKey !== userKey || h.kind !== kind || h.id !== id) return done(null);
						// 項目の決まりが変わったあとの古い値は、今の決まりで検証し直し、通らなければ戻さない
						const parsed = SHARED_KINDS[kind].schema.safeParse(h.value);
						if (!parsed.success) return done('invalid');
						const at = now().toISOString();
						pushHistory(st[HISTORY], cur, SITE_ACTOR, at);
						const next: StoredRecord = { ...cur, value: parsed.data, version: cur.version + 1, updatedByTool: SITE_ACTOR, updatedAt: at };
						st[RECORDS].put(next);
						done(toShared(next));
					};
				};
			});
		},

		/** 削除済みを含む全件（書き出しと読み込みの照合に使う） */
		async listIncludingDeleted(kind: SharedKind): Promise<(SharedRecord & { deleted: boolean })[]> {
			return (await listAll(await db(), kind)).map((r) => ({ ...toShared(r), deleted: r.deleted }));
		},

		/**
		 * JSON の読み込み。items は検証済みで、同じ id が今ある（削除済みを除く）ものは、呼び出し側が上書きを選んだものだけを渡す。
		 * 新しい id と削除済みの id は追加（元に戻す）、今ある id は上書きし、上書き前の状態は履歴に残す。
		 * 件数の上限を超えるときは、何も書かずに SharedLimitError
		 */
		async importRecords(kind: SharedKind, items: { id: string; value: unknown }[]): Promise<{ added: number; overwritten: number }> {
			const result = await inTxs<{ added: number; overwritten: number } | 'limit'>(await db(), [RECORDS, HISTORY], (st, done) => {
				const allReq = st[RECORDS].index('byOwnerKind').getAll([userKey, kind]);
				allReq.onsuccess = () => {
					const existing = new Map((allReq.result as StoredRecord[]).map((r) => [r.id, r]));
					const alive = [...existing.values()].filter((r) => !r.deleted).length;
					const newlyAlive = items.filter((i) => !existing.get(i.id) || existing.get(i.id)!.deleted).length;
					if (alive + newlyAlive > SHARED_KINDS[kind].maxRecords) return done('limit');
					const at = now().toISOString();
					let added = 0;
					let overwritten = 0;
					for (const it of items) {
						const cur = existing.get(it.id);
						if (cur && !cur.deleted) {
							pushHistory(st[HISTORY], cur, SITE_ACTOR, at);
							st[RECORDS].put({ ...cur, value: it.value, version: cur.version + 1, updatedByTool: SITE_ACTOR, updatedAt: at });
							overwritten++;
						} else {
							st[RECORDS].put({
								userKey,
								kind,
								id: it.id,
								version: (cur?.version ?? 0) + 1,
								deleted: false,
								value: it.value,
								createdByTool: cur?.createdByTool ?? SITE_ACTOR,
								updatedByTool: SITE_ACTOR,
								updatedAt: at
							});
							added++;
						}
					}
					done({ added, overwritten });
				};
			});
			if (result === 'limit') throw new SharedLimitError('件数の上限を超えるため、読み込めません');
			return result;
		},

		/** 保存容量の目安（仕様書 10.6）。JSON にした文字数を、バイト数の代わりに使う */
		async usage(): Promise<{ records: number; deleted: number; historyEntries: number; approxBytes: number }> {
			const d = await db();
			let records = 0;
			let deleted = 0;
			let approxBytes = 0;
			for (const kind of SHARED_KIND_NAMES) {
				for (const r of await listAll(d, kind)) {
					if (r.deleted) deleted++;
					else records++;
					approxBytes += JSON.stringify(r).length;
				}
			}
			const hist = await inTx<StoredHistory[]>(d, HISTORY, 'readonly', (s, done) => {
				const req = s.index('byOwner').getAll([userKey]);
				req.onsuccess = () => done(req.result as StoredHistory[]);
			});
			for (const h of hist) approxBytes += JSON.stringify(h).length;
			return { records, deleted, historyEntries: hist.length, approxBytes };
		}
	};
}

/**
 * 利用者がツールに与えた個人データの許可（仕様書 11.1「ユーザー許可」、11.2「許可した権限を取り消せる」）。
 * 利用者とツールの組ごとに、許可した権限の一覧を保存する。
 */
export function createGrantStore(userKey: string, idb: IDBFactory = indexedDB) {
	let dbPromise: Promise<IDBDatabase> | null = null;
	const db = () => (dbPromise ??= openSharedDb(idb));
	const keyOf = (toolId: string) => `${userKey}\u0000${toolId}`;

	return {
		async get(toolId: string): Promise<string[]> {
			const v = await inTx<unknown>(await db(), GRANTS, 'readonly', (s, done) => {
				const req = s.get(keyOf(toolId));
				req.onsuccess = () => done(req.result);
			});
			return Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string') : [];
		},
		async grant(toolId: string, permissions: string[]): Promise<void> {
			const current = await this.get(toolId);
			const next = [...new Set([...current, ...permissions])];
			await inTx<void>(await db(), GRANTS, 'readwrite', (s) => void s.put(next, keyOf(toolId)));
		},
		async revokeAll(toolId: string): Promise<void> {
			await inTx<void>(await db(), GRANTS, 'readwrite', (s) => void s.delete(keyOf(toolId)));
		}
	};
}
