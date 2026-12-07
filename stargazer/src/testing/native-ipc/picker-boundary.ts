/** 実SDKとdialogの返却値を保持し、検証用fileの選択先・I/O境界を照合する。 */

import { getCurrentEventName, getCurrentSessionTimestamp } from '@/lib/db/database';
import { type InvokeArgs, type InvokeOptions, invoke as realInvoke } from '../../../../node_modules/@tauri-apps/api/core.js';
import { assert, equal } from './browser-dom';

export * from '../../../../node_modules/@tauri-apps/api/core.js';

interface PickerPaths { backup_path: string; restore_path: string; invalid_restore_paths: string[]; verify_data_rename_failure?: boolean; verify_storage_failure?: boolean; settings_restore_fault_completed?: boolean; headless_picker?: boolean }
export interface PickerResult { command: string; path: unknown }
export interface PickerFailure { command: string; source_path: string; error: string }
export const pickerResults: PickerResult[] = [];
export const pickerFailures: PickerFailure[] = [];
export const dataCommitFailures: { command: string; restore_token: string; error: string }[] = [];
export const dataRestoreObservations: Record<string, unknown>[] = [];
export const deviceSettingsObservations: Record<string, unknown>[] = [];
export const deviceSettingsFailures: { command: string; error: string }[] = [];
let paths: PickerPaths | undefined;
let preparedCount = 0;
let pendingFixturePicker: { command: string; resolve: (path: string | null) => void } | undefined;
export function beginPickerBoundary(input: PickerPaths) { assert(paths === undefined, 'pickerの境界が二重登録されています。'); paths = input; }

/** 非表示caseではOS dialogだけを置換し、busy確認後に専用fixtureの選択／取消しを返す。 */
export function completeFixturePicker(label: string) {
  if (!paths?.headless_picker) return;
  assert(pendingFixturePicker, '専用pickerの呼出しがありません。');
  const pending = pendingFixturePicker; pendingFixturePicker = undefined;
  equal(pending.command, label.startsWith('backup-') ? 'plugin:dialog|save' : 'plugin:dialog|open', '専用pickerの種類');
  const path = label.endsWith('-cancel') ? null : label === 'restore-invalid-zip-select' ? paths.invalid_restore_paths[0]
    : label === 'restore-invalid-manifest-select' ? paths.invalid_restore_paths[1]
    : label.startsWith('backup-') ? paths.backup_path : paths.restore_path;
  assert(path === null || typeof path === 'string', '専用pickerの返却先がありません。'); pending.resolve(path);
}

export async function observeDeviceSettingsFailure(stage: string, details: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  assert(paths?.verify_storage_failure, '端末設定の共有違反caseではありません。');
  const path = document.querySelector<HTMLMetaElement>('meta[name="stargazer-device-settings-observation"]')?.content;
  assert(typeof path === 'string' && path.startsWith('/__native_device_settings_'), '専用端末設定観測の受信先がありません。');
  const response = await fetch(path, { method: 'POST', body: JSON.stringify({ stage, ...details }) });
  if (!response.ok) throw new Error(`端末設定の観測に失敗しました: ${stage} ${await response.text()}`);
  const observation = await response.json() as Record<string, unknown>; deviceSettingsObservations.push(observation); return observation;
}

/** 専用native testへ実状態を観測させる。commandの結果・例外・引数は変更しない。 */
export async function observeDataRenameFailure(stage: string, details: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  assert(paths?.verify_data_rename_failure, 'Data共有違反の専用caseではありません。');
  const path = document.querySelector<HTMLMetaElement>('meta[name="stargazer-data-rename-observation"]')?.content;
  assert(typeof path === 'string' && path.startsWith('/__native_data_rename_'), '専用Data観測の受信先がありません。');
  const response = await fetch(path, { method: 'POST', body: JSON.stringify({ stage, ...details, current_event: getCurrentEventName(), current_session: getCurrentSessionTimestamp() }) });
  if (!response.ok) throw new Error(`Data共有違反の観測に失敗しました: ${stage} ${await response.text()}`);
  const observation = await response.json() as Record<string, unknown>; dataRestoreObservations.push(observation); return observation;
}

/** 検証対象外のpathをI/O前に拒否し、それ以外の引数・option・返却値は実SDKへ委譲する。 */
export async function invoke<T>(command: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  assert(paths, '専用pickerの選択先が未登録です。');
  const values = args as Record<string, unknown> | undefined;
  if (command === 'create_data_backup_archive') equal(values?.destinationPath, paths.backup_path, '書込前の専用backup保存先');
  const restorePaths = [paths.restore_path, ...paths.invalid_restore_paths];
  if (command === 'prepare_data_backup_restore') assert(restorePaths.includes(values?.sourcePath as string), '読込前のrestore選択先が専用fixtureではありません。');
  const observedCommit = paths.verify_data_rename_failure && command === 'commit_prepared_data_backup_restore';
  const settingsCommit = paths.verify_storage_failure && !paths.settings_restore_fault_completed && command === 'commit_prepared_data_backup_restore' && preparedCount === 1;
  if (settingsCommit) await observeDeviceSettingsFailure('restore-lock', { restore_token: values?.restoreToken });
  if (observedCommit) {
    equal(getCurrentEventName(), null, '実Data commit前のDB接続解除'); equal(getCurrentSessionTimestamp(), null, '実Data commit前の作業sessionなし');
    await observeDataRenameFailure(preparedCount === 1 ? 'before-commit' : 'retry-before-commit', { restore_token: values?.restoreToken });
  }
  let result: T;
  try {
    if (paths.headless_picker && (command === 'plugin:dialog|save' || command === 'plugin:dialog|open')) {
      assert(!pendingFixturePicker, '専用pickerの二重呼出しです。');
      result = await new Promise<string | null>(resolve => { pendingFixturePicker = { command, resolve }; }) as T;
    } else result = await realInvoke<T>(command, args, options);
  }
  catch (error) {
    // 実commandの拒否理由を保存し、例外と本体の回復手順は変更しない。
    if (command === 'prepare_data_backup_restore') pickerFailures.push({ command, source_path: values?.sourcePath as string, error: error instanceof Error ? error.message : String(error) });
    if (paths.verify_storage_failure && (command === 'get_device_settings' || settingsCommit)) deviceSettingsFailures.push({ command, error: error instanceof Error ? error.message : String(error) });
    if (settingsCommit) await observeDeviceSettingsFailure('restore-rejected');
    if (observedCommit) {
      const message = error instanceof Error ? error.message : String(error);
      dataCommitFailures.push({ command, restore_token: values?.restoreToken as string, error: message });
      await observeDataRenameFailure(preparedCount === 1 ? 'after-commit' : 'retry-after-commit', { restore_token: values?.restoreToken, outcome: 'rejected', error: message });
    }
    throw error;
  }
  if ((paths.verify_data_rename_failure || paths.verify_storage_failure) && command === 'prepare_data_backup_restore') {
    preparedCount += 1; const prepared = result as { restore_token: string };
    if (paths.verify_data_rename_failure) await observeDataRenameFailure(preparedCount === 1 ? 'prepared' : 'retry-prepared', { restore_token: prepared.restore_token, source_path: values?.sourcePath });
  }
  if (observedCommit) await observeDataRenameFailure(preparedCount === 1 ? 'after-commit' : 'retry-after-commit', { restore_token: values?.restoreToken, outcome: 'fulfilled' });
  if (paths.verify_data_rename_failure && command === 'cancel_prepared_data_backup_restore') await observeDataRenameFailure('cancel-after-failure', { restore_token: values?.restoreToken });
  if (command === 'plugin:dialog|save' || command === 'plugin:dialog|open') {
    pickerResults.push({ command, path: result });
    if (command === 'plugin:dialog|save') equal(result, result === null ? null : paths.backup_path, '実pickerが返した専用保存先');
    else assert(result === null || typeof result === 'string' && restorePaths.includes(result), '実pickerが返した選択先が専用fixtureではありません。');
  }
  return result;
}
