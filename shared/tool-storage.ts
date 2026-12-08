// ツール専用データの保存先（サイト本体のオリジンの IndexedDB）
// sandbox 付き iframe の中では IndexedDB を使えないため、ホスト側で代わりに保存する。
// 保存領域は「ツールID + 利用者（ログインユーザーID、未ログインなら guest）」で分ける。

const DB_NAME = 'genso-host';
const STORE = 'toolData';

function openDb(idb: IDBFactory): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = idb.open(DB_NAME, 1);
		req.onupgradeneeded = () => {
			req.result.createObjectStore(STORE);
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

function run<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE, mode);
		const req = fn(tx.objectStore(STORE));
		tx.oncomplete = () => resolve(req.result as T);
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error);
	});
}

export function createToolStorage(toolId: string, userKey: string, idb: IDBFactory = indexedDB) {
	const prefix = `${toolId}\u0000${userKey}\u0000`;
	let dbPromise: Promise<IDBDatabase> | null = null;
	const db = () => (dbPromise ??= openDb(idb));

	return {
		async get(key: string): Promise<unknown> {
			return (await run<unknown>(await db(), 'readonly', (s) => s.get(prefix + key))) ?? null;
		},
		async set(key: string, value: unknown): Promise<void> {
			await run(await db(), 'readwrite', (s) => s.put(value, prefix + key));
		},
		async remove(key: string): Promise<void> {
			await run(await db(), 'readwrite', (s) => s.delete(prefix + key));
		}
	};
}
