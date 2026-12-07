// ひな形のツール。装備の一覧を出し、開いた回数をツール専用データに保存する。
// ツールは genso SDK（window.genso）を通してだけ、サイトの機能を使える。
(async function () {
	'use strict';
	var status = document.getElementById('status');
	try {
		await genso.ready();
		var items = await genso.data.list('equipment');
		var list = document.getElementById('list');
		items.forEach(function (it) {
			var li = document.createElement('li');
			li.textContent = it.name + '（攻撃 ' + it.attack + ' / 防御 ' + it.defense + '）';
			list.appendChild(li);
		});
		var visits = ((await genso.storage.get('visits')) || 0) + 1;
		await genso.storage.set('visits', visits);
		document.getElementById('visits').textContent = String(visits);
		status.textContent = '準備完了';
	} catch (e) {
		status.textContent = 'エラー: ' + (e && e.message);
	}
})();
