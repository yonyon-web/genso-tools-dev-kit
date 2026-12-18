import { describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { createBridge, MAX_FRAME_HEIGHT, MAX_VALUE_LENGTH, MIN_FRAME_HEIGHT, resizeHeight, type BridgeHandlers } from './bridge';
import type { ToolEntry } from './registry';
import type { SharedRecord } from './shared-data';
import { createToolStorage } from './tool-storage';

const tool: ToolEntry = {
	id: 't1',
	name: 't',
	version: '1.0.0',
	sdkMajor: 1,
	entry: 'index.html',
	description: '',
	permissions: ['data:read:equipment', 'storage'],
	category: '',
	tags: [],
	developer: '',
	gameVersion: '',
	updatedAt: '2026-01-01'
};

function handlers(opts: { consent?: boolean; confirmDelete?: boolean; confirmBulk?: boolean } = {}): BridgeHandlers & { store: Map<string, unknown>; shared: SharedRecord[] } {
	const store = new Map<string, unknown>();
	const shared: SharedRecord[] = [];
	return {
		store,
		shared,
		listData: async () => [{ id: 'a' }],
		storageGet: async (k) => store.get(k),
		storageSet: async (k, v) => void store.set(k, v),
		storageRemove: async (k) => void store.delete(k),
		authStatus: async () => ({ loggedIn: false }),
		ensureConsent: async () => opts.consent ?? true,
		confirmDelete: async () => opts.confirmDelete ?? true,
		sharedReferrers: async () => [],
		sharedUpdateMany: async (_k, items) => {
			for (const it of items) {
				const r = shared.find((x) => x.id === it.id);
				if (!r) return { ok: false, reason: 'not_found', id: it.id };
				if (r.version !== it.version) return { ok: false, reason: 'conflict', id: it.id, current: r };
			}
			return {
				ok: true,
				records: items.map((it) => {
					const r = shared.find((x) => x.id === it.id)!;
					r.value = it.value;
					r.version++;
					return r;
				})
			};
		},
		sharedList: async () => shared,
		sharedGet: async (_k, id) => shared.find((r) => r.id === id) ?? null,
		sharedAdd: async (_k, value) => {
			const r = { id: crypto.randomUUID(), version: 1, updatedAt: '', value };
			shared.push(r);
			return r;
		},
		sharedUpdate: async (_k, id, version, value) => {
			const r = shared.find((x) => x.id === id);
			if (!r) return { ok: false, reason: 'not_found' };
			if (r.version !== version) return { ok: false, reason: 'conflict', current: r };
			r.value = value;
			r.version++;
			return { ok: true, record: r };
		},
		confirmBulk: async () => opts.confirmBulk ?? true,
		sharedRemove: async (_k, id) => {
			const i = shared.findIndex((x) => x.id === id);
			if (i < 0) return false;
			shared.splice(i, 1);
			return true;
		}
	};
}

const owned = { equipmentId: '11111111-1111-4111-8111-111111111111', count: 2, memo: '' };
const manager: ToolEntry = { ...tool, id: 'owned-equipment', permissions: ['shared:read:ownedEquipment', 'shared:write:ownedEquipment'] };
const reader: ToolEntry = { ...tool, id: 'reader', permissions: ['shared:read:ownedEquipment'] };

describe('createBridge', () => {
	it('権限のある要求に答える', async () => {
		const b = createBridge(tool, handlers());
		expect(await b.handle({ id: 1, method: 'data.list', params: { kind: 'equipment' } })).toEqual({
			id: 1,
			ok: true,
			result: [{ id: 'a' }]
		});
	});

	it('高さの通知は、範囲に収めた枠の高さになり、それ以外の要求は高さにならない', () => {
		expect(resizeHeight({ method: 'ui.resize', params: { height: 850.2 } })).toBe(851);
		expect(resizeHeight({ method: 'ui.resize', params: { height: 5 } })).toBe(MIN_FRAME_HEIGHT);
		expect(resizeHeight({ method: 'ui.resize', params: { height: 1e9 } })).toBe(MAX_FRAME_HEIGHT);
		expect(resizeHeight({ method: 'ui.resize', params: { height: Infinity } })).toBeNull();
		expect(resizeHeight({ method: 'ui.resize', params: { height: '800' } })).toBeNull();
		expect(resizeHeight({ id: 1, method: 'ui.resize', params: { height: 800 } })).toBeNull();
		expect(resizeHeight({ id: 1, method: 'data.list', params: { kind: 'jobs' } })).toBeNull();
		expect(resizeHeight(null)).toBeNull();
	});

	it('職業とスキルツリーは、それぞれの権限がないと読めない', async () => {
		const b = createBridge(tool, handlers());
		expect(await b.handle({ id: 20, method: 'data.list', params: { kind: 'jobs' } })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
		const only = createBridge({ ...tool, permissions: ['data:read:jobs'] }, handlers());
		expect(await only.handle({ id: 21, method: 'data.list', params: { kind: 'jobs' } })).toMatchObject({ ok: true });
		expect(await only.handle({ id: 22, method: 'data.list', params: { kind: 'skill-tree-nodes' } })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
		const tree = createBridge({ ...tool, permissions: ['data:read:skill-tree-nodes'] }, handlers());
		expect(await tree.handle({ id: 23, method: 'data.list', params: { kind: 'skill-tree-nodes' } })).toMatchObject({ ok: true });
		expect(await tree.handle({ id: 24, method: 'data.list', params: { kind: 'skills' } })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
		const skills = createBridge({ ...tool, permissions: ['data:read:skills'] }, handlers());
		expect(await skills.handle({ id: 25, method: 'data.list', params: { kind: 'skills' } })).toMatchObject({ ok: true });
	});

	it('観測記録と集計も、装備データの読み取り権限で読める', async () => {
		const b = createBridge(tool, handlers());
		expect(await b.handle({ id: 5, method: 'data.list', params: { kind: 'observations' } })).toMatchObject({ ok: true });
		expect(await b.handle({ id: 6, method: 'data.list', params: { kind: 'observation-summaries' } })).toMatchObject({ ok: true });
		expect(await b.handle({ id: 9, method: 'data.list', params: { kind: 'hypotheses' } })).toMatchObject({ ok: true });
		expect(await b.handle({ id: 7, method: 'data.list', params: { kind: 'users' } })).toMatchObject({ ok: false, error: { code: 'bad_request' } });
		const none = createBridge({ ...tool, permissions: [] }, handlers());
		expect(await none.handle({ id: 8, method: 'data.list', params: { kind: 'observations' } })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
	});

	it('短い間に更新が閾値に達したら利用者に確認し、断られたら書かない。時間がたてば数え直す', async () => {
		let t = 0;
		const asked: number[] = [];
		const h = { ...handlers(), confirmBulk: async (_k: string, n: number) => (asked.push(n), asked.length !== 1) };
		h.sharedUpdate = async (_k, id, version, value) => ({ ok: true, record: { id, version: version + 1, updatedAt: '', value } });
		const b = createBridge(manager, h, { now: () => t, bulkThreshold: 3 });
		const upd = (id: number) => b.handle({ id, method: 'shared.update', params: { kind: 'ownedEquipment', id: owned.equipmentId, version: 1, value: owned } });
		expect(await upd(1)).toMatchObject({ ok: true });
		expect(await upd(2)).toMatchObject({ ok: true });
		// 3 件目で確認が出て、断られたら書かない
		expect(await upd(3)).toMatchObject({ ok: false, error: { code: 'cancelled' } });
		expect(asked).toEqual([3]);
		// 断られたあとも数え直さないので、次の更新でも確認が出る。承認されたら通り、そこから数え直す
		expect(await upd(4)).toMatchObject({ ok: true });
		expect(asked).toEqual([3, 3]);
		expect(await upd(5)).toMatchObject({ ok: true });
		// 窓（60 秒）を過ぎると、数え直される
		t += 61_000;
		expect(await upd(6)).toMatchObject({ ok: true });
		expect(await upd(7)).toMatchObject({ ok: true });
		expect(asked).toEqual([3, 3]);
	});

	it('権限の無い要求は拒否する', async () => {
		const b = createBridge({ ...tool, permissions: [] }, handlers());
		const res = await b.handle({ id: 2, method: 'storage.get', params: { key: 'x' } });
		expect(res).toMatchObject({ ok: false, error: { code: 'forbidden' } });
	});

	it('形式の違う要求は拒否する', async () => {
		const b = createBridge(tool, handlers());
		expect(await b.handle({ id: 3, method: 'db.query', params: {} })).toMatchObject({ ok: false, error: { code: 'bad_request' } });
		expect(await b.handle({ id: 4, method: 'storage.get', params: { key: '../x' } })).toMatchObject({ ok: false });
		expect(await b.handle('garbage')).toBeNull();
	});

	it('保存した値を読み戻せる', async () => {
		const h = handlers();
		const b = createBridge(tool, h);
		await b.handle({ id: 1, method: 'storage.set', params: { key: 'sel', value: { left: 'a' } } });
		expect(await b.handle({ id: 2, method: 'storage.get', params: { key: 'sel' } })).toEqual({ id: 2, ok: true, result: { left: 'a' } });
	});

	it('大きすぎる値は保存しない', async () => {
		const h = handlers();
		const b = createBridge(tool, h);
		const res = await b.handle({ id: 1, method: 'storage.set', params: { key: 'big', value: 'x'.repeat(MAX_VALUE_LENGTH) } });
		expect(res).toMatchObject({ ok: false, error: { code: 'too_large' } });
		expect(h.store.size).toBe(0);
	});

	it('要求の頻度を制限する', async () => {
		const b = createBridge(tool, handlers(), { ratePerSecond: 2, now: () => 0 });
		await b.handle({ id: 1, method: 'auth.status', params: null });
		await b.handle({ id: 2, method: 'auth.status', params: null });
		expect(await b.handle({ id: 3, method: 'auth.status', params: null })).toMatchObject({ error: { code: 'rate_limited' } });
	});

	it('停止後はすべて拒否する', async () => {
		const b = createBridge(tool, handlers());
		b.stop();
		expect(await b.handle({ id: 1, method: 'auth.status', params: null })).toMatchObject({ error: { code: 'stopped' } });
	});
});

describe('createBridge: 個人の共通データ', () => {
	it('登録に権限がなければ、利用者の許可より前に拒否する', async () => {
		const b = createBridge(tool, handlers());
		expect(await b.handle({ id: 1, method: 'shared.list', params: { kind: 'ownedEquipment' } })).toMatchObject({ error: { code: 'forbidden' } });
	});

	it('読み取りだけの権限では書き込めない', async () => {
		const b = createBridge(reader, handlers());
		expect(await b.handle({ id: 1, method: 'shared.list', params: { kind: 'ownedEquipment' } })).toMatchObject({ ok: true });
		expect(await b.handle({ id: 2, method: 'shared.add', params: { kind: 'ownedEquipment', value: owned } })).toMatchObject({
			error: { code: 'forbidden' }
		});
	});

	it('利用者が許可しなければ拒否する', async () => {
		const b = createBridge(manager, handlers({ consent: false }));
		expect(await b.handle({ id: 1, method: 'shared.list', params: { kind: 'ownedEquipment' } })).toMatchObject({ error: { code: 'consent_denied' } });
	});

	it('データの形に合わない値は保存しない', async () => {
		const h = handlers();
		const b = createBridge(manager, h);
		const bad = [{ ...owned, count: 0 }, { ...owned, equipmentId: 'x' }, { ...owned, extra: 1 }, 'text'];
		for (const value of bad) {
			expect(await b.handle({ id: 1, method: 'shared.add', params: { kind: 'ownedEquipment', value } })).toMatchObject({ error: { code: 'invalid_value' } });
		}
		expect(h.shared).toHaveLength(0);
	});

	it('更新番号が古ければ衝突を返し、最新の値を添える', async () => {
		const b = createBridge(manager, handlers());
		const added = (await b.handle({ id: 1, method: 'shared.add', params: { kind: 'ownedEquipment', value: owned } })) as { result: SharedRecord };
		const id = added.result.id;
		expect(await b.handle({ id: 2, method: 'shared.update', params: { kind: 'ownedEquipment', id, version: 1, value: { ...owned, count: 3 } } })).toMatchObject({
			ok: true,
			result: { version: 2 }
		});
		expect(await b.handle({ id: 3, method: 'shared.update', params: { kind: 'ownedEquipment', id, version: 1, value: owned } })).toMatchObject({
			error: { code: 'conflict', current: { version: 2 } }
		});
	});

	it('削除できるのは管理ツールだけで、利用者が取りやめれば消さない', async () => {
		const h = handlers({ confirmDelete: false });
		const m = createBridge(manager, h);
		const added = (await m.handle({ id: 1, method: 'shared.add', params: { kind: 'ownedEquipment', value: owned } })) as { result: SharedRecord };
		const id = added.result.id;

		const other = createBridge({ ...manager, id: 'other' }, h);
		expect(await other.handle({ id: 2, method: 'shared.remove', params: { kind: 'ownedEquipment', id } })).toMatchObject({ error: { code: 'forbidden' } });
		expect(await m.handle({ id: 3, method: 'shared.remove', params: { kind: 'ownedEquipment', id } })).toMatchObject({ error: { code: 'cancelled' } });
		expect(h.shared).toHaveLength(1);
	});
});

describe('shared.updateMany（まとめて更新）', () => {
	async function seed(h: ReturnType<typeof handlers>, n: number) {
		const m = createBridge(manager, h);
		const ids: string[] = [];
		for (let i = 0; i < n; i++) {
			const r = (await m.handle({ id: i + 1, method: 'shared.add', params: { kind: 'ownedEquipment', value: owned } })) as { result: SharedRecord };
			ids.push(r.result.id);
		}
		return ids;
	}
	const item = (id: string, count = 5, version = 1) => ({ id, version, value: { ...owned, count } });

	it('複数の記録を 1 回で更新し、更新後の記録を返す', async () => {
		const h = handlers();
		const ids = await seed(h, 3);
		const b = createBridge(manager, h);
		const r = (await b.handle({ id: 100, method: 'shared.updateMany', params: { kind: 'ownedEquipment', items: ids.map((id) => item(id)) } })) as { ok: true; result: SharedRecord[] };
		expect(r.ok).toBe(true);
		expect(r.result.map((x) => x.version)).toEqual([2, 2, 2]);
		expect(h.shared.every((x) => (x.value as { count: number }).count === 5)).toBe(true);
	});

	it('1 件でも更新番号が違えば、1 件も更新しない', async () => {
		const h = handlers();
		const ids = await seed(h, 2);
		const b = createBridge(manager, h);
		const r = await b.handle({ id: 100, method: 'shared.updateMany', params: { kind: 'ownedEquipment', items: [item(ids[0]), item(ids[1], 5, 9)] } });
		expect(r).toMatchObject({ ok: false, error: { code: 'conflict' } });
		expect(h.shared.map((x) => x.version)).toEqual([1, 1]);
	});

	it('値の形が違う、id が重複する、101 件以上、書き込み権限がない場合は拒む', async () => {
		const h = handlers();
		const ids = await seed(h, 1);
		const b = createBridge(manager, h);
		expect(await b.handle({ id: 1, method: 'shared.updateMany', params: { kind: 'ownedEquipment', items: [{ id: ids[0], version: 1, value: { count: 0 } }] } })).toMatchObject({ error: { code: 'invalid_value' } });
		expect(await b.handle({ id: 2, method: 'shared.updateMany', params: { kind: 'ownedEquipment', items: [item(ids[0]), item(ids[0])] } })).toMatchObject({ error: { code: 'bad_request' } });
		const many = Array.from({ length: 101 }, () => item(crypto.randomUUID()));
		expect(await b.handle({ id: 3, method: 'shared.updateMany', params: { kind: 'ownedEquipment', items: many } })).toMatchObject({ error: { code: 'bad_request' } });
		const r = createBridge(reader, h);
		expect(await r.handle({ id: 4, method: 'shared.updateMany', params: { kind: 'ownedEquipment', items: [item(ids[0])] } })).toMatchObject({ error: { code: 'forbidden' } });
	});

	it('件数が閾値に達するなら、1 回だけ確認する。断られたら 1 件も書かない', async () => {
		const asked: number[] = [];
		const h = { ...handlers(), confirmBulk: async (_k: string, n: number) => (asked.push(n), false) };
		const ids = await seed(h, 3);
		const b = createBridge(manager, h, { bulkThreshold: 3 });
		const r = await b.handle({ id: 9, method: 'shared.updateMany', params: { kind: 'ownedEquipment', items: ids.map((id) => item(id)) } });
		expect(r).toMatchObject({ ok: false, error: { code: 'cancelled' } });
		expect(asked).toEqual([3]);
		expect(h.shared.map((x) => x.version)).toEqual([1, 1, 1]);
	});

	it('削除の確認に、この記録を参照しているデータの件数を渡す', async () => {
		const seen: unknown[] = [];
		const h = { ...handlers(), sharedReferrers: async () => [{ kind: 'ownedEquipment' as const, count: 2 }], confirmDelete: async (_k: string, _r: SharedRecord, refs: unknown) => (seen.push(refs), true) };
		const ids = await seed(h, 1);
		const b = createBridge(manager, h);
		expect(await b.handle({ id: 5, method: 'shared.remove', params: { kind: 'ownedEquipment', id: ids[0] } })).toMatchObject({ ok: true });
		expect(seen).toEqual([[{ kind: 'ownedEquipment', count: 2 }]]);
	});
});

describe('createToolStorage', () => {
	it('ツールと利用者ごとに保存領域を分ける', async () => {
		const idb = new IDBFactory();
		const a = createToolStorage('tool-a', 'guest', idb);
		const b = createToolStorage('tool-b', 'guest', idb);
		const a2 = createToolStorage('tool-a', 'user-1', idb);
		await a.set('k', 1);
		expect(await a.get('k')).toBe(1);
		expect(await b.get('k')).toBeNull();
		expect(await a2.get('k')).toBeNull();
		await a.remove('k');
		expect(await a.get('k')).toBeNull();
	});
});
