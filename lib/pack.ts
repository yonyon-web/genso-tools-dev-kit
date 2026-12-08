// tool:pack の中身。フォルダを検証して、提出用の ZIP を作る。
// 検証はサイトの提出時と同じルール（site-rules.ts）。ここで通れば、サイトの提出でも形の検証は通る。
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { zipSync } from 'fflate';
import { checkPackage, type ToolManifest } from './site-rules.ts';
import { staticCheck, type Warning } from './static-check.ts';

export class PackError extends Error {}

/** 開発者の AI に読ませるための指示ファイル。フォルダの直下にあっても、提出物には入れない */
export const AI_INSTRUCTION_FILES = ['CLAUDE.md', 'AGENTS.md'];

/** フォルダの中のファイルを集める。. で始まる名前、node_modules、.zip、AI への指示ファイル（直下だけ）は含めない */
export function collectFiles(dir: string): Record<string, Uint8Array> {
	const root = resolve(dir);
	const out: Record<string, Uint8Array> = {};
	const walk = (d: string) => {
		for (const name of readdirSync(d)) {
			if (name.startsWith('.') || name === 'node_modules' || name.toLowerCase().endsWith('.zip')) continue;
			if (d === root && AI_INSTRUCTION_FILES.includes(name)) continue;
			const p = join(d, name);
			if (statSync(p).isDirectory()) walk(p);
			else out[relative(root, p).split(sep).join('/')] = readFileSync(p);
		}
	};
	walk(root);
	return out;
}

export type PackResult = { zipPath: string; manifest: ToolManifest; warnings: Warning[]; fileCount: number };

/** 検証に通らなければ PackError を投げる。通れば outDir に <id>-<version>.zip を書く */
export function packTool(dir: string, outDir: string): PackResult {
	let files: Record<string, Uint8Array>;
	try {
		files = collectFiles(dir);
	} catch {
		throw new PackError(`フォルダが読めません: ${dir}`);
	}
	const entries = Object.entries(files).map(([name, data]) => ({ name, size: data.length }));
	const manifestText = files['manifest.json'] ? new TextDecoder('utf-8').decode(files['manifest.json']) : null;
	const checked = checkPackage(entries, manifestText);
	if (!checked.ok) throw new PackError(checked.message);
	const text = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new TextDecoder('utf-8').decode(v)]));
	const warnings = staticCheck(text);
	mkdirSync(outDir, { recursive: true });
	const zipPath = join(outDir, `${checked.manifest.id}-${checked.manifest.version}.zip`);
	writeFileSync(zipPath, zipSync(files, { level: 9 }));
	return { zipPath, manifest: checked.manifest, warnings, fileCount: entries.length };
}
