// ホスト側の窓口の組み立て（サイト本体の /tools/[id]、/dev/tool と、tool:dev の手元の画面が、同じものを使う）。
// 窓口の中身（権限、頻度、値の検証、更新番号、確認の流れ）は bridge.ts と shared-data.ts にある。
// ここでは、それらにつなぐ「データの出どころ」を、差し替えられる口（リポジトリ）として受け取る。
//   サイト本体: 装備データは API から、保存はサイトの IndexedDB
//   tool:dev の手元の画面: 装備データはサンプルから、保存はそのブラウザの IndexedDB（同じ createSharedStore を使うので、履歴や件数の上限も本物と同じ）
import type { BridgeHandlers, DataKind } from './bridge';
import { createConsentGate, type GrantStore } from './consent';
import type { ToolEntry, ToolPermission } from './registry';
import { SHARED_KINDS, type createSharedStore, type SharedKind, type SharedRecord } from './shared-data';

/** 共通のゲームデータの読み取り（data.list の出どころ） */
export type GameDataRepository = { list(kind: DataKind): Promise<unknown[]> };

/** ツール専用データの保存（storage.* の出どころ） */
export type ToolStorageRepository = { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void>; remove(key: string): Promise<void> };

/** 個人の共通データ（shared.* の出どころ）。実体は shared-data.ts の createSharedStore */
export type SharedRepository = Pick<ReturnType<typeof createSharedStore>, 'list' | 'get' | 'add' | 'update' | 'updateMany' | 'remove' | 'referrers'>;

export type HostRepositories = {
	gameData: GameDataRepository;
	toolStorage: ToolStorageRepository;
	shared: SharedRepository;
	grants: GrantStore;
	/** ログインしているかどうか（ツールにはこれだけを渡す） */
	loggedIn: () => Promise<boolean>;
};

/** 利用者への確認画面。サイト本体では画面に、tool:dev の手元の画面では簡易な画面に出す */
export type HostPrompter = {
	askConsent(permissions: ToolPermission[]): Promise<boolean>;
	confirm(req: { message: string; action: string }): Promise<boolean>;
};

export type HostOptions = {
	tool: ToolEntry;
	repos: HostRepositories;
	prompter: HostPrompter;
	/** 許可の保存と取り消しの鍵に付ける印。開発中のツールが、公開版と同じ id を名乗っても、公開版の許可を引き継がないために使う（保存の側も同じ印にする） */
	grantNamespace?: string;
	/** 許可が増えた、または取り消されたときに呼ぶ（画面の表示を更新するため） */
	onGrantsChanged?: () => void;
};

/** 確認画面の説明で使う、装備の最小限の形(サイト本体の PublicEquipment のうち、ここで読む項目だけ) */
type EquipmentLabel = { id: string; name: string };

/** 削除の確認画面に、何を消すのかを利用者の言葉で出す */
async function describeRecord(repos: HostRepositories, kind: SharedKind, record: SharedRecord): Promise<string> {
	// 種類が増えたら、種類ごとの説明をここに足す
	const v = record.value as { equipmentId: string; count: number };
	const equipment = (await repos.gameData.list('equipment').catch(() => [])) as EquipmentLabel[];
	const item = equipment.find((it) => it.id === v.equipmentId);
	return `${SHARED_KINDS[kind].label}「${item?.name ?? '不明な装備'} × ${v.count}」`;
}

export function createHostHandlers(opts: HostOptions) {
	const { tool, repos, prompter } = opts;
	const ns = opts.grantNamespace ?? '';
	const grantId = (id: string) => ns + id;

	const gate = createConsentGate({
		toolId: grantId(tool.id),
		toolPermissions: tool.permissions,
		grants: {
			get: (id) => repos.grants.get(id),
			grant: async (id, perms) => {
				await repos.grants.grant(id, perms);
				opts.onGrantsChanged?.();
			},
			revokeAll: async (id) => {
				await repos.grants.revokeAll(id);
				opts.onGrantsChanged?.();
			}
		},
		ask: (permissions) => prompter.askConsent(permissions)
	});

	const handlers: BridgeHandlers = {
		listData: (kind) => repos.gameData.list(kind),
		storageGet: (key) => repos.toolStorage.get(key),
		storageSet: (key, value) => repos.toolStorage.set(key, value),
		storageRemove: (key) => repos.toolStorage.remove(key),
		// ツールにはログインの有無だけを渡す。ID、メールアドレス、トークンは渡さない
		authStatus: async () => ({ loggedIn: await repos.loggedIn() }),
		ensureConsent: (permission) => gate.ensureConsent(permission),
		confirmDelete: async (kind, record, referrers) => {
			const warn = referrers.length > 0 ? `この記録は、${referrers.map((r) => `${SHARED_KINDS[r.kind].label} ${r.count} 件`).join('、')}から参照されています。` : '';
			return prompter.confirm({ message: `${tool.name} が ${await describeRecord(repos, kind, record)} を削除しようとしています。${warn}削除してよいですか？`, action: '削除する' });
		},
		sharedList: (kind) => repos.shared.list(kind),
		sharedGet: (kind, id) => repos.shared.get(kind, id),
		sharedReferrers: (kind, id) => repos.shared.referrers(kind, id),
		sharedAdd: (kind, value) => repos.shared.add(kind, value, tool.id),
		sharedUpdate: (kind, id, version, value) => repos.shared.update(kind, id, version, value, tool.id),
		sharedUpdateMany: (kind, items) => repos.shared.updateMany(kind, items, tool.id),
		sharedRemove: (kind, id) => repos.shared.remove(kind, id, tool.id),
		confirmBulk: (kind, count) =>
			prompter.confirm({ message: `${tool.name} が、${SHARED_KINDS[kind].label}を短い間に ${count} 件以上更新しようとしています。続けてよいですか？`, action: '続ける' })
	};

	return {
		handlers,
		/** 許可を取り消す。取り消したあとの要求では、また確認画面を出す */
		revokeAll: () => gate.revokeAll(),
		/** いま許可されている権限（画面に出すため） */
		granted: () => repos.grants.get(grantId(tool.id))
	};
}
