import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createConsentGate } from './consent';
import { countReferrers, createGrantStore, createSharedStore, SHARED_KINDS, SharedLimitError } from './shared-data';

const v = (count: number) => ({ equipmentId: '11111111-1111-4111-8111-111111111111', count, memo: '' });

describe('createSharedStore', () => {
	it('登録、更新、論理削除ができ、削除したものは一覧に出ない', async () => {
		const s = createSharedStore('user-1', new IDBFactory());
		const a = await s.add('ownedEquipment', v(1), 'tool-a');
		expect(await s.list('ownedEquipment')).toEqual([a]);

		const u = await s.update('ownedEquipment', a.id, 1, v(5), 'tool-b');
		expect(u).toMatchObject({ ok: true, record: { version: 2, value: v(5) } });

		expect(await s.remove('ownedEquipment', a.id, 'tool-a')).toBe(true);
		expect(await s.list('ownedEquipment')).toEqual([]);
		expect(await s.get('ownedEquipment', a.id)).toBeNull();
		expect(await s.update('ownedEquipment', a.id, 3, v(1), 'tool-a')).toEqual({ ok: false, reason: 'not_found' });
	});

	it('更新番号が違えば書き込まず、今の値を返す', async () => {
		const s = createSharedStore('user-1', new IDBFactory());
		const a = await s.add('ownedEquipment', v(1), 't');
		await s.update('ownedEquipment', a.id, 1, v(2), 't');
		const r = await s.update('ownedEquipment', a.id, 1, v(9), 't');
		expect(r).toMatchObject({ ok: false, reason: 'conflict', current: { version: 2, value: v(2) } });
	});

	it('利用者ごとに保存領域を分ける', async () => {
		const idb = new IDBFactory();
		await createSharedStore('user-1', idb).add('ownedEquipment', v(1), 't');
		expect(await createSharedStore('guest', idb).list('ownedEquipment')).toEqual([]);
	});

	it('件数の上限を超えて登録しない', async () => {
		const s = createSharedStore('user-1', new IDBFactory());
		const max = SHARED_KINDS.ownedEquipment.maxRecords;
		for (let i = 0; i < max; i++) await s.add('ownedEquipment', v(1), 't');
		await expect(s.add('ownedEquipment', v(1), 't')).rejects.toBeInstanceOf(SharedLimitError);
		// 削除した分は数えないので、1 件消せばまた登録できる
		const [first] = await s.list('ownedEquipment');
		await s.remove('ownedEquipment', first.id, 't');
		await expect(s.add('ownedEquipment', v(1), 't')).resolves.toMatchObject({ version: 1 });
	}, 60_000);
});

describe('updateMany', () => {
	it('複数の記録を 1 つの操作で更新し、更新前の状態を履歴に残す', async () => {
		let t = 0;
		const s = createSharedStore('user-1', new IDBFactory(), () => new Date((t += 600_000)));
		const a = await s.add('ownedEquipment', v(1), 'tool-a');
		const b = await s.add('ownedEquipment', v(2), 'tool-a');
		const r = await s.updateMany('ownedEquipment', [{ id: a.id, version: 1, value: v(10) }, { id: b.id, version: 1, value: v(2) }], 'tool-b');
		expect(r).toMatchObject({ ok: true });
		// 値が変わらない 2 件目は何もしない
		const byId = new Map((await s.list('ownedEquipment')).map((x) => [x.id, [x.version, (x.value as { count: number }).count]]));
		expect([byId.get(a.id), byId.get(b.id)]).toEqual([[2, 10], [1, 2]]);
		expect((await s.history('ownedEquipment', a.id)).map((h) => h.value)).toEqual([v(1)]);
		expect(await s.history('ownedEquipment', b.id)).toEqual([]);
	});

	it('1 件でも見つからない、または更新番号が違えば、1 件も書かない', async () => {
		const s = createSharedStore('user-1', new IDBFactory());
		const a = await s.add('ownedEquipment', v(1), 't');
		const b = await s.add('ownedEquipment', v(2), 't');
		expect(await s.updateMany('ownedEquipment', [{ id: a.id, version: 1, value: v(10) }, { id: b.id, version: 7, value: v(20) }], 't')).toMatchObject({ ok: false, reason: 'conflict', id: b.id, current: { version: 1 } });
		const missing = crypto.randomUUID();
		expect(await s.updateMany('ownedEquipment', [{ id: a.id, version: 1, value: v(10) }, { id: missing, version: 1, value: v(20) }], 't')).toEqual({ ok: false, reason: 'not_found', id: missing });
		const byId = new Map((await s.list('ownedEquipment')).map((x) => [x.id, (x.value as { count: number }).count]));
		expect([byId.get(a.id), byId.get(b.id)]).toEqual([1, 2]);
	});
});

describe('countReferrers（削除時の参照警告）', () => {
	const kinds = {
		parent: { references: [] },
		child: { references: [{ field: 'parentId', target: 'parent' }] },
		other: { references: [{ field: 'x', target: 'equipment' }] }
	};
	const records: Record<string, { value: unknown }[]> = { child: [{ value: { parentId: 'p1' } }, { value: { parentId: 'p1' } }, { value: { parentId: 'p2' } }], other: [{ value: { x: 'p1' } }] };

	it('その記録を指している、ほかの種類の記録の件数を数える', () => {
		expect(countReferrers(kinds, 'parent', 'p1', (k) => records[k] ?? [])).toEqual([{ kind: 'child', count: 2 }]);
		expect(countReferrers(kinds, 'parent', 'p3', (k) => records[k] ?? [])).toEqual([]);
	});

	it('今ある定義（所持装備）では、参照している種類がないので空になる', async () => {
		const s = createSharedStore('user-1', new IDBFactory());
		const a = await s.add('ownedEquipment', v(1), 't');
		expect(await s.referrers('ownedEquipment', a.id)).toEqual([]);
	});
});

describe('createConsentGate', () => {
	function setup(answer: boolean) {
		const grants = createGrantStore('user-1', new IDBFactory());
		const asked: string[][] = [];
		const gate = createConsentGate({
			toolId: 't',
			toolPermissions: ['storage', 'shared:read:ownedEquipment', 'shared:write:ownedEquipment'],
			grants,
			ask: async (p) => {
				asked.push(p);
				return answer;
			}
		});
		return { gate, grants, asked };
	}

	it('未許可なら、個人データの権限をまとめて 1 回だけ聞き、許可を保存する', async () => {
		const { gate, grants, asked } = setup(true);
		const results = await Promise.all([gate.ensureConsent('shared:read:ownedEquipment'), gate.ensureConsent('shared:write:ownedEquipment')]);
		expect(results).toEqual([true, true]);
		expect(asked).toEqual([['shared:read:ownedEquipment', 'shared:write:ownedEquipment']]);
		expect(await grants.get('t')).toEqual(['shared:read:ownedEquipment', 'shared:write:ownedEquipment']);
	});

	it('断られたら、取り消すまで聞き直さない', async () => {
		const { gate, asked } = setup(false);
		expect(await gate.ensureConsent('shared:read:ownedEquipment')).toBe(false);
		expect(await gate.ensureConsent('shared:read:ownedEquipment')).toBe(false);
		expect(asked).toHaveLength(1);
		await gate.revokeAll();
		expect(await gate.ensureConsent('shared:read:ownedEquipment')).toBe(false);
		expect(asked).toHaveLength(2);
	});

	it('取り消した後は、許可済みでもまた聞く', async () => {
		const { gate, asked } = setup(true);
		await gate.ensureConsent('shared:read:ownedEquipment');
		await gate.revokeAll();
		await gate.ensureConsent('shared:read:ownedEquipment');
		expect(asked).toHaveLength(2);
	});
});
