// dev-kit がサイト本体のコードに依存するのは、ここだけ。
// 提出時の検証（マニフェストと ZIP の中身のルール）と、共通データの種類の定義を、サイト本体と同じものにするために読み込む。
// dev-kit を別パッケージに切り出すときは、このファイルを「同じルールのコピー、またはサイトが公開するパッケージ」に差し替える。
export { ALLOWED_EXTENSIONS, checkPackage, manifestSchema, MAX_FILES, MAX_TOTAL_BYTES, type ToolManifest } from '../shared/manifest.ts';
export { staticCheck, type Warning } from '../shared/static-check.ts';
export { SHARED_KINDS } from '../shared/shared-data.ts';
