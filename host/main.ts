// tool:dev の手元モードの画面（ブラウザで動く）。サイト本体の /tools/[id] と同じ窓口を、サイトなしで動かす。
// 窓口の部品（bridge、共通データの保存、許可、確認の流れ）は、サイト本体と同じコードをそのまま使う。
// サイト本体と違うのは、データの出どころ（装備などはサンプルのファイルから）と、確認画面の見た目（簡易）だけ。
// tool:dev がこのファイルをビルドして /__dev/host.js として配信する。
import { connectIframe } from '../../src/lib/tools/bridge.ts';
import { createHostHandlers } from '../../src/lib/tools/host-handlers.ts';
import { permissionLabel, toolUrl, type ToolEntry, type ToolPermission } from '../../src/lib/tools/registry.ts';
import { createGrantStore, createSharedStore, type SharedKind } from '../../src/lib/tools/shared-data.ts';
import { createToolStorage } from '../../src/lib/tools/tool-storage.ts';

type DevConfig = {
	tool: ToolEntry;
	/** data.list の kind ごとのサンプル */
	samples: Record<string, unknown[]>;
	/** 最初に入れておく個人の共通データ（種類ごとの { id, value } の配列） */
	sharedSeed: Record<string, { id: string; value: unknown }[]>;
};

const USER_KEY = 'dev';
const SEEDED_FLAG = 'genso-dev:seeded:v1';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function main() {
	const config = (await (await fetch('/__dev/config.json')).json()) as DevConfig;
	const tool = config.tool;
	const shared = createSharedStore(USER_KEY);

	// 初めて開いたときだけ、サンプルの個人データを入れる。「サンプルに戻す」で、保存したものを消してやり直せる
	if (!localStorage.getItem(SEEDED_FLAG)) {
		for (const [kind, items] of Object.entries(config.sharedSeed)) await shared.importRecords(kind as SharedKind, items);
		localStorage.setItem(SEEDED_FLAG, '1');
	}

	const grants = createGrantStore(USER_KEY);
	const render = async () => {
		const granted = await grants.get(tool.id);
		$('granted').textContent = granted.length > 0 ? `許可済み: ${granted.map((p) => permissionLabel(p as ToolPermission)).join('、')}` : '個人データの許可: まだありません';
	};

	/** 簡易な確認画面。サイト本体の確認画面と同じ問いを、同じ言葉で出す */
	function ask(title: string, lines: string[], ok: string, cancel: string): Promise<boolean> {
		return new Promise((resolve) => {
			const box = $('prompt');
			box.replaceChildren();
			box.hidden = false;
			const h = document.createElement('p');
			h.className = 'title';
			h.textContent = title;
			box.append(h);
			for (const l of lines) {
				const p = document.createElement('p');
				p.textContent = l;
				box.append(p);
			}
			const done = (v: boolean) => {
				box.hidden = true;
				box.replaceChildren();
				resolve(v);
			};
			const yes = document.createElement('button');
			yes.textContent = ok;
			yes.dataset.testid = 'prompt-ok';
			yes.onclick = () => done(true);
			const no = document.createElement('button');
			no.textContent = cancel;
			no.dataset.testid = 'prompt-cancel';
			no.onclick = () => done(false);
			box.append(yes, no);
		});
	}

	const host = createHostHandlers({
		tool,
		repos: {
			gameData: {
				list: async (kind) => {
					const rows = config.samples[kind];
					if (!rows) throw new Error(`サンプルのデータがありません: ${kind}`);
					return rows;
				}
			},
			toolStorage: createToolStorage(tool.id, USER_KEY),
			shared,
			grants,
			loggedIn: async () => true
		},
		prompter: {
			askConsent: (permissions) =>
				ask(`${tool.name} が、あなたの個人データを使う許可を求めています`, permissions.map((p) => `・${permissionLabel(p)}`), '許可する', '許可しない'),
			confirm: ({ message, action }) => ask('サイトからの確認', [message], action, 'やめる')
		},
		onGrantsChanged: () => void render()
	});

	$('title').textContent = `${tool.name} v${tool.version}`;
	$('permissions').textContent = `このツールに登録されている権限: ${tool.permissions.map(permissionLabel).join('、')}`;
	await render();

	$('revoke').onclick = async () => {
		await host.revokeAll();
		await render();
	};
	$('reset').onclick = async () => {
		if (!confirm('保存したデータ（許可、ツール専用データ、個人の共通データ）を消して、サンプルに戻します。よいですか？')) return;
		localStorage.removeItem(SEEDED_FLAG);
		for (const name of ['genso-shared', 'genso-host']) await new Promise((r) => (indexedDB.deleteDatabase(name).onsuccess = r));
		location.reload();
	};

	const frame = $<HTMLIFrameElement>('frame');
	const stopped = $('stopped');
	connectIframe(frame, tool, host.handlers, (reason) => {
		stopped.textContent = reason;
		stopped.hidden = false;
	});
	// 本番と同じ URL の形（/tools/<id>/<版>/<entry>）で読み込む
	frame.src = toolUrl(location.origin, tool);
}

main().catch((e) => {
	$('stopped').textContent = `手元モードを開始できませんでした: ${e instanceof Error ? e.message : String(e)}`;
	$('stopped').hidden = false;
});
