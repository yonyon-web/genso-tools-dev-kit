// 提出時の検証（マニフェストと ZIP の中身のルール）と、共通データの種類の定義を、まとめて読み込む入口。
// 実体は shared/ にあり、サイト本体も同じものを取り込んで使う（ルールが 1 つで、ずれない）。
export { ALLOWED_EXTENSIONS, checkPackage, manifestSchema, MAX_FILES, MAX_TOTAL_BYTES, type ToolManifest } from '../shared/manifest.ts';
export { staticCheck, type Warning } from '../shared/static-check.ts';
export { SHARED_KINDS } from '../shared/shared-data.ts';
