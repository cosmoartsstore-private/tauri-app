import type { OpenDialogOptions, SaveDialogOptions } from '@tauri-apps/plugin-dialog';

/** OS pickerだけを専用pathの返却へ置換する。ZIP・DB・復元・再読込は本体を実行する。 */
function inputs() {
  const text = document.getElementById('probe-input')?.textContent;
  if (!text) throw new Error('picker用の専用入力がありません。');
  return JSON.parse(text) as { backup_path: string; restore_path: string };
}
function assertZipFilter(options: OpenDialogOptions | SaveDialogOptions) {
  if (options.filters?.length !== 1 || JSON.stringify(options.filters[0].extensions) !== '["zip"]') throw new Error('backup用のZIP filterが異なります。');
}
export async function open(options: OpenDialogOptions = {}) {
  assertZipFilter(options);
  if (options.multiple !== false || options.directory !== false) throw new Error('復元用の単一file選択ではありません。');
  return inputs().restore_path;
}
export async function save(options: SaveDialogOptions = {}) { assertZipFilter(options); return inputs().backup_path; }
