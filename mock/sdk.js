// genso SDK v1 の偽物（手元の開発用）。tool:dev が /sdk/v1/sdk.js として配信する。
// 本物と同じ window.genso の形で、データはサンプルとブラウザの localStorage に置く。本番のデータには触れない。
// 配信時に、先頭へ window.__GENSO_MOCK__ = { toolId, version, permissions, managedKinds, equipment } が付く。
// 本物との違い: 個人データの許可の確認画面は出さず自動で許可する。共通データの値の形は検証しない。
(function () {
	'use strict';
	var cfg = window.__GENSO_MOCK__;
	var MAX_VALUE_LENGTH = 100000;
	var KEY_PATTERN = /^[\w.:-]+$/;
	var prefix = 'genso-mock:' + cfg.toolId + ':';
	var sharedPrefix = 'genso-mock:shared:';

	function GensoError(code, message, current) {
		var e = new Error(message || code);
		e.name = 'GensoError';
		e.code = code;
		if (current !== undefined) e.current = current;
		return e;
	}

	function need(permission) {
		if (cfg.permissions.indexOf(permission) < 0) throw GensoError('forbidden', '権限 ' + permission + ' がありません。manifest.json の permissions に書いてください');
	}

	function readJson(key, fallback) {
		var raw = localStorage.getItem(key);
		return raw === null ? fallback : JSON.parse(raw);
	}

	function run(fn) {
		return new Promise(function (resolve, reject) {
			try {
				resolve(fn());
			} catch (e) {
				reject(e);
			}
		});
	}

	function sharedList(kind) {
		return readJson(sharedPrefix + kind, []);
	}

	function uuid() {
		return crypto.randomUUID();
	}

	window.genso = Object.freeze({
		sdkMajor: 1,
		ready: function () {
			return Promise.resolve({ toolId: cfg.toolId, version: cfg.version, sdkMajor: 1 });
		},
		data: Object.freeze({
			list: function (kind) {
				return run(function () {
					var kinds = { equipment: cfg.equipment, observations: cfg.observations, 'observation-summaries': cfg.observationSummaries, hypotheses: cfg.hypotheses };
					if (!Object.prototype.hasOwnProperty.call(kinds, kind)) throw GensoError('bad_request', '要求の形式が正しくありません');
					need('data:read:equipment');
					return JSON.parse(JSON.stringify(kinds[kind] || []));
				});
			}
		}),
		storage: Object.freeze({
			get: function (key) {
				return run(function () {
					need('storage');
					if (!KEY_PATTERN.test(key)) throw GensoError('bad_request', '要求の形式が正しくありません');
					return readJson(prefix + 'storage:' + key, null);
				});
			},
			set: function (key, value) {
				return run(function () {
					need('storage');
					if (!KEY_PATTERN.test(key)) throw GensoError('bad_request', '要求の形式が正しくありません');
					var json = JSON.stringify(value);
					if (json === undefined) throw GensoError('bad_request', 'JSON にできない値は保存できません');
					if (json.length > MAX_VALUE_LENGTH) throw GensoError('too_large', '値が大きすぎます');
					localStorage.setItem(prefix + 'storage:' + key, json);
					return null;
				});
			},
			remove: function (key) {
				return run(function () {
					need('storage');
					localStorage.removeItem(prefix + 'storage:' + key);
					return null;
				});
			}
		}),
		shared: Object.freeze({
			list: function (kind) {
				return run(function () {
					need('shared:read:' + kind);
					return sharedList(kind);
				});
			},
			add: function (kind, value) {
				return run(function () {
					need('shared:write:' + kind);
					if (typeof value !== 'object' || value === null) throw GensoError('bad_request', '値の形が正しくありません');
					var list = sharedList(kind);
					var rec = { id: uuid(), version: 1, updatedAt: new Date().toISOString(), value: value };
					list.push(rec);
					localStorage.setItem(sharedPrefix + kind, JSON.stringify(list));
					return rec;
				});
			},
			update: function (kind, id, version, value) {
				return run(function () {
					need('shared:write:' + kind);
					var list = sharedList(kind);
					var i = list.findIndex(function (r) {
						return r.id === id;
					});
					if (i < 0) throw GensoError('not_found', '記録が見つかりません');
					if (list[i].version !== version) throw GensoError('conflict', 'ほかの操作で先に更新されました', list[i]);
					list[i] = { id: id, version: version + 1, updatedAt: new Date().toISOString(), value: value };
					localStorage.setItem(sharedPrefix + kind, JSON.stringify(list));
					return list[i];
				});
			},
			updateMany: function (kind, items) {
				return run(function () {
					need('shared:write:' + kind);
					if (!Array.isArray(items) || items.length < 1 || items.length > 100) throw GensoError('bad_request', 'items は 1〜100 件にしてください');
					var list = sharedList(kind);
					// 1 件でも見つからないか更新番号が違えば、何も書かない（本物と同じ）
					var idx = items.map(function (it) {
						var i = list.findIndex(function (r) {
							return r.id === it.id;
						});
						if (i < 0) throw GensoError('not_found', '記録が見つかりません（id: ' + it.id + '）。1 件も更新していません');
						if (list[i].version !== it.version) throw GensoError('conflict', 'ほかの操作で先に更新されました（id: ' + it.id + '）。1 件も更新していません', list[i]);
						return i;
					});
					var out = items.map(function (it, n) {
						list[idx[n]] = { id: it.id, version: it.version + 1, updatedAt: new Date().toISOString(), value: it.value };
						return list[idx[n]];
					});
					localStorage.setItem(sharedPrefix + kind, JSON.stringify(list));
					return out;
				});
			},
			remove: function (kind, id) {
				return run(function () {
					need('shared:write:' + kind);
					if (cfg.managedKinds.indexOf(kind) < 0) throw GensoError('forbidden', '削除できるのは、このデータを管理するツールだけです。ツールの中で非表示にしてください');
					var list = sharedList(kind).filter(function (r) {
						return r.id !== id;
					});
					localStorage.setItem(sharedPrefix + kind, JSON.stringify(list));
					return true;
				});
			}
		}),
		auth: Object.freeze({
			status: function () {
				return Promise.resolve({ loggedIn: true });
			}
		})
	});

	// 偽の SDK で動いていることを、画面の端に出す
	document.addEventListener('DOMContentLoaded', function () {
		var b = document.createElement('div');
		b.textContent = '偽の SDK で動作中（手元のデータ）';
		b.setAttribute('data-testid', 'mock-banner');
		b.style.cssText = 'position:fixed;right:0;bottom:0;background:#fef3c7;color:#78350f;font:12px system-ui;padding:2px 8px;z-index:9999';
		document.body.appendChild(b);
	});
})();
