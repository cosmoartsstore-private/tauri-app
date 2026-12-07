import { invoke } from '@tauri-apps/api/core';
import { getCurrentEventConnectionGeneration, getCurrentEventName, getCurrentSessionTimestamp } from '@/lib/db/database';
import { loadApplicants } from '@/lib/db/repositories/applicantRepository';
import { getEventMeta } from '@/lib/db/repositories/eventRepository';
import { readBrowserStorageItemResult } from '@/lib/deviceSettingsStorage';
import type { DataBackupDeviceSettings } from '@/lib/tauri';
import { assert, createNativeUiProbe, equal, findButton, probeSelectSql, setField, textExists, visible } from './browser-dom';
import { beginPickerBoundary, completeFixturePicker, dataCommitFailures, dataRestoreObservations, deviceSettingsFailures, deviceSettingsObservations, observeDataRenameFailure, observeDeviceSettingsFailure, type PickerResult, pickerFailures, pickerResults } from './picker-boundary';

interface UiInputs { event_name: string; other_event_name: string; restored_event_name: string; backup_path: string; restore_path: string; invalid_restore_paths: string[]; native_picker: boolean; verify_consumers: boolean; verify_storage_failure: boolean; verify_storage_read_failure: boolean; verify_storage_rollback_failure: boolean; verify_storage_record_quota_failure: boolean; verify_data_rename_failure: boolean; device_settings: { backup: DataBackupDeviceSettings; restore: DataBackupDeviceSettings } | null }
const stageKey = 'stargazer-native-ui-reload';
const deviceKeys = ['stargazer_theme_id', 'stargazer_theme_customization', 'stargazer_import_column_mappings', 'stargazer_applicant_display_columns', 'stargazer:lastLocation'] as const;
const unrelatedKey = 'stargazer-native-unrelated-setting';
let deviceSettings: Record<string, unknown> = {};
const { checks, finish, waitFor, click, clickWhere, check, progress } = createNativeUiProbe();
function readDeviceSettings(): DataBackupDeviceSettings {
  return Object.fromEntries(deviceKeys.map(key => { const result = readBrowserStorageItemResult(key); assert(result.ok, '本体が利用する端末設定を読み取れません。'); return [key, result.value]; })) as unknown as DataBackupDeviceSettings;
}

/** 復元した色・色相・方向・強度を実editorで読み、切替後も復元設定へ戻せることを確認する。 */
async function verifyRestoredThemeControls(expected: DataBackupDeviceSettings) {
  await click('テーマを変更する'); const dialog = await waitFor('復元テーマの設定画面', () => document.querySelector<HTMLElement>('[role="dialog"]') ?? undefined);
  assert(dialog.textContent?.includes('テーマカラー'), '本体のテーマ設定画面ではありません。');
  function range(label: string) {
    const labels = Array.from(dialog.querySelectorAll<HTMLLabelElement>('label')).filter(item => Array.from(item.querySelectorAll('span')).some(span => span.textContent?.trim() === label));
    assert(labels.length === 1, 'テーマのrange labelが一意ではありません。'); const element = document.getElementById(labels[0].htmlFor);
    assert(element instanceof HTMLInputElement && element.type === 'range' && visible(element), 'テーマのrange入力を読めません。'); return element;
  }
  equal(findButton('チェック', dialog)?.getAttribute('aria-pressed'), 'true', '復元themeの選択状態');
  const hue = range('色相').value; equal(hue, '123', '復元した色相');
  await click('デフォルト', dialog); await waitFor('復元したdark themeの編集表示', () => findButton('デフォルト', dialog)?.getAttribute('aria-pressed') === 'true' ? true : undefined);
  const accent = dialog.querySelector<HTMLInputElement>('input[aria-label="アクセントカラー"]')?.value;
  const colors = Array.from(dialog.querySelectorAll<HTMLInputElement>('input[type="text"]')).map(input => input.value);
  const direction = range('方向').value; const intensity = range('強度').value;
  equal(accent, '#aabbcc', '復元したアクセント'); equal(colors, ['#112233', '#445566', '#778899'], '復元した3色と順序'); equal(direction, '210', '復元した方向'); equal(intensity, '35', '復元した強度');
  await click('チェック', dialog); await waitFor('復元したskyblue themeへ戻る', () => findButton('チェック', dialog)?.getAttribute('aria-pressed') === 'true' && document.body.dataset.theme === 'skyblue' ? true : undefined);
  await clickWhere('テーマ設定を閉じる', () => {
    const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).filter(button => button.textContent?.trim() === '閉じる');
    assert(buttons.length === 1, 'テーマ設定footerの閉じる操作が一意ではありません。'); return buttons[0];
  });
  await waitFor('テーマ設定画面の除去', () => !document.querySelector('[role="dialog"]') ? true : undefined);
  await waitFor('テーマ切替後の端末保存完了', () => JSON.stringify(readDeviceSettings()) === JSON.stringify(expected) ? true : undefined);
  equal(readDeviceSettings(), expected, 'テーマ切替後の復元5設定'); deviceSettings.theme_controls = { hue, accent, colors, direction, intensity };
}
/** 復元したmappingを実File読込へ適用し、ヘッダーの順序差と再選択を確認する。 */
async function verifyRestoredImportConsumers(expected: DataBackupDeviceSettings) {
  await click('応募管理', document.querySelector('nav') ?? document);
  await clickWhere('応募データを新規で取り込む', () => {
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('main button')).filter(button => Array.from(button.querySelectorAll('span')).some(span => span.textContent?.trim() === '応募データを新規で取り込む'));
    assert(buttons.length <= 1, '新規取込の本体cardが一意ではありません。'); return buttons[0];
  });
  const exactResponse = await fetch('/owned-input/restored-exact.tsv'); assert(exactResponse.ok, '専用実fileの取得に失敗しました。');
  const exactTsv = await exactResponse.arrayBuffer();
  async function selectTsv(name: string, content: ArrayBuffer) {
    const picker = await waitFor('本体のTSV input', () => document.querySelector<HTMLInputElement>('main input[type="file"]') ?? undefined);
    equal(picker.accept, '.tsv,text/tab-separated-values', '本体のTSV選択形式');
    // OSのfile選択操作はこの段階の対象外。File.text・parser・本体callbackと保存を実行する。
    const selected = new DataTransfer(); selected.items.add(new File([content], name, { type: 'text/tab-separated-values' }));
    picker.files = selected.files; picker.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor('選択したTSVのpreview', () => textExists(name) && textExists('2件を取り込めます') ? true : undefined);
  }
  function mappingValues() {
    return Array.from(document.querySelectorAll<HTMLButtonElement>('main [role="combobox"]')).filter(visible).map(button => ({ label: button.getAttribute('aria-label'), value: button.textContent?.trim() }));
  }
  const expectedMapping = [{ label: 'ユーザー名', value: '1：氏名' }, { label: 'X ID', value: '2：x_id' }, { label: 'VRChat URL', value: '6：URL' }, { label: '希望キャスト', value: '3：希望A' }];
  await selectTsv('復元設定① 日本語.tsv', exactTsv);
  equal(mappingValues(), expectedMapping, '復元した列mappingの本体control'); equal(findButton('順位なし（カンマ区切り）')?.getAttribute('aria-pressed'), 'true', '復元した希望形式');
  assert(textExists('復元後アリス') && textExists('復元後ボブ') && textExists('@restored_alice') && textExists('@restored_bob'), '復元mappingで本人情報をpreviewできません。');
  const reorderedResponse = await fetch('/owned-input/restored-reordered.tsv'); assert(reorderedResponse.ok, '列順違いの専用実fileを取得できません。');
  const mismatchTsv = await reorderedResponse.arrayBuffer();
  await selectTsv('復元設定② 順序違い.tsv', mismatchTsv);
  equal(mappingValues(), [{ label: 'ユーザー名', value: '未使用' }, { label: 'X ID', value: '2：x_id' }, { label: 'VRChat URL', value: '未使用' },
    { label: '第1希望', value: '未使用' }, { label: '第2希望', value: '未使用' }, { label: '第3希望', value: '未使用' }], '列順が違うTSVへ復元mappingを適用しない');
  equal(findButton('順位あり（列ごと）')?.getAttribute('aria-pressed'), 'true', '列順不一致での自動判定');
  equal(readDeviceSettings(), expected, 'previewと再選択後の復元5設定保持'); equal(getCurrentSessionTimestamp(), null, 'previewだけではsessionを作成しない');
  await selectTsv('復元設定③ 再選択.tsv', exactTsv); equal(mappingValues(), expectedMapping, '同じヘッダーへ戻した復元mapping');
  deviceSettings.mapping_controls = expectedMapping; deviceSettings.mapping_mismatch_verified = true;
}

/** 実取込後の保存値と、任意表示列の順序・値・取消し後の設定保持を照合する。 */
async function verifyRestoredApplicantDisplay(expected: DataBackupDeviceSettings) {
  await click('2件を取り込む'); await waitFor('復元mappingによる応募一覧', () => findButton('表示項目を変更') && textExists('復元後アリス') && textExists('復元後ボブ') ? true : undefined);
  const applicants = await loadApplicants();
  const stored = applicants.map(user => ({ name: user.name, xId: user.x_id, vrcUrl: user.vrc_url, casts: user.casts, castIds: user.cast_ids, mode: user.preference_mode, guaranteed: user.is_guaranteed, extra: user.raw_extra }));
  equal(stored, [
    { name: '復元後アリス', xId: 'restored_alice', vrcUrl: 'https://vrchat.com/home/user/usr_restored_a', casts: ['Alpha', 'Beta'], castIds: [1, 2], mode: 'flat', guaranteed: false,
      extra: [{ key: '追加情報 日本語', value: '日本語\n一行目' }, { key: '引用"符\n次行', value: '引用"保持"' }] },
    { name: '復元後ボブ', xId: 'restored_bob', vrcUrl: 'https://vrchat.com/home/user/usr_restored_b', casts: ['Beta'], castIds: [2], mode: 'flat', guaranteed: false,
      extra: [{ key: '追加情報 日本語', value: '補足' }, { key: '引用"符\n次行', value: '二行目' }] },
  ], '実SQLからの本人情報・希望ID・追加列');
  const table = await waitFor('応募一覧の本体table', () => Array.from(document.querySelectorAll<HTMLTableElement>('main table')).find(item => item.querySelector('tbody')?.textContent?.includes('restored_alice')));
  const headers = Array.from(table.querySelectorAll('thead th')).map(cell => cell.textContent?.trim());
  equal(headers.slice(-4), ['VRChat URL', '追加情報 日本語', '引用"符\n次行', ''], '復元した任意表示列の本体順序');
  const rows = Array.from(table.querySelectorAll('tbody tr')).map(row => Array.from(row.querySelectorAll('td')).slice(-4, -1).map(cell => cell.textContent?.trim()));
  equal(rows, [['https://vrchat.com/home/user/usr_restored_a', '日本語\n一行目', '引用"保持"'], ['https://vrchat.com/home/user/usr_restored_b', '補足', '二行目']], '復元した表示列の本人ごとの値');
  await click('表示項目を変更'); const dialog = await waitFor('復元した表示項目の選択画面', () => document.querySelector<HTMLElement>('[role="dialog"]') ?? undefined);
  assert(dialog.textContent?.includes('表に表示する項目'), '表示項目の本体dialogではありません。');
  const selection = Array.from(dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).map(input => ({ id: input.value, checked: input.checked, label: input.closest('label')?.querySelector('span')?.textContent }));
  equal(selection, [{ id: 'vrc_url', checked: true, label: 'VRChat URL' }, { id: 'raw_extra:0', checked: true, label: '追加情報 日本語' }, { id: 'raw_extra:1', checked: true, label: '引用"符\n次行' }], '復元した表示項目の選択');
  await click('選択を解除', dialog); equal(Array.from(dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).map(input => input.checked), [false, false, false], '表示設定draftの解除');
  await click('閉じる', dialog); await waitFor('表示項目取消し後のdialog除去', () => !document.querySelector('[role="dialog"]') ? true : undefined);
  equal(readDeviceSettings(), expected, '取込と表示設定取消し後の復元5設定保持'); equal(await loadApplicants(), applicants, '表示設定取消し後の応募者保存保持');
  const timestamp = getCurrentSessionTimestamp(); assert(timestamp, '実取込からsessionが作成されていません。');
  deviceSettings.consumer_session = timestamp; deviceSettings.consumer_storage = readDeviceSettings(); deviceSettings.consumer_applicants = stored;
  deviceSettings.display_controls = selection; deviceSettings.display_headers = headers.slice(-4); deviceSettings.display_rows = rows; deviceSettings.display_cancel_preserved = true;
}

async function pickerReady(label: string, action: string) {
  // 本体はbusy中の領域をinertにするため、操作せずdisabledと領域の遮断を直接観測する。
  await waitFor('実pickerの呼出し中表示', () => {
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('#root main button')).filter(button => button.textContent?.trim() === action);
    assert(buttons.length === 1, 'pickerの本体操作が一意ではありません。');
    return buttons[0].disabled && buttons[0].closest('[inert]') ? true : undefined;
  });
  progress('native-picker-ready', label);
  completeFixturePicker(label);
}
/** 取消しでData・端末設定・接続先を変更せず、同じ操作を再開できることを照合する。 */
async function cancelPicker(input: UiInputs, action: string, label: string) {
  const events = await invoke('list_events'); const meta = await invoke('get_event_meta_read_only', { eventName: input.event_name });
  const settings = Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b));
  await click(action); await pickerReady(label, action);
  await waitFor('実picker取消し後の操作復帰', () => findButton(action)?.disabled === false ? true : undefined);
  assert(!document.querySelector('[role="dialog"]') && findButton(input.event_name + '（現在開いているイベント）'), '取消し後に確認・完了通知または接続変更が残っています。');
  equal(await invoke('list_events'), events, 'picker取消し後のevent一覧'); equal(await invoke('get_event_meta_read_only', { eventName: input.event_name }), meta, 'picker取消し後の保存済みメモ');
  equal(Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b)), settings, 'picker取消し後の全端末設定');
}
async function openEventPage() {
  await click('イベント管理', document.querySelector('nav') ?? document);
  await waitFor('イベント管理表示', () => {
    const field = document.querySelector<HTMLInputElement>('#root main form input[aria-label="イベント名を入力"]');
    return field && visible(field) && !field.disabled && findButton('イベント管理')?.getAttribute('aria-current') === 'page' ? true : undefined;
  });
}

/** 本体の復元確認を開き、実pickerの選択とData置換の意思確認を通す。 */
async function openRestoreConfirmation(input: UiInputs, pickerLabel: string) {
  await click('バックアップから復元'); if (input.native_picker) await pickerReady(pickerLabel, 'バックアップから復元');
  const dialog = await waitFor('Data復元確認', () => document.querySelector<HTMLElement>('[role="dialog"]') ?? undefined);
  assert(dialog.textContent?.includes('Dataの復元'), 'Data置換の確認がありません。'); return dialog;
}

/** 不正な復元入力を実commandで拒否し、通知を閉じて同じAppから次の選択へ進む。 */
async function verifyRejectedRestore(input: UiInputs, index: number, label: string, detail: string) {
  assert(input.native_picker && input.device_settings && input.invalid_restore_paths.length === 2, '復元拒否の専用入力がありません。');
  const events = await invoke('list_events'); const meta = await invoke('get_event_meta_read_only', { eventName: input.event_name });
  const settings = Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b)); const failureCount = pickerFailures.length;
  const dialog = await openRestoreConfirmation(input, label); await click('復元する', dialog);
  const message = `バックアップを復元できませんでした。${detail}`;
  await waitFor('不正な復元入力の本体通知', () => textExists(message) ? true : undefined);
  equal(pickerFailures.length, failureCount + 1, '実復元commandの拒否回数');
  const failure = pickerFailures.at(-1);
  equal(failure, { command: 'prepare_data_backup_restore', source_path: input.invalid_restore_paths[index], error: detail }, '実SDKの拒否理由と専用選択先');
  equal(await invoke('list_events'), events, '復元拒否後の実Data一覧'); equal(await invoke('get_event_meta_read_only', { eventName: input.event_name }), meta, '復元拒否後の保存済みメモ');
  equal(getCurrentEventName(), input.event_name, '復元拒否後のDB接続保持'); equal(getCurrentSessionTimestamp(), null, '復元拒否後の作業sessionなし');
  equal(readDeviceSettings(), input.device_settings.backup, '復元拒否後の全5設定'); equal(Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b)), settings, '復元拒否後の対象外を含む全storage保持');
  equal(document.body.dataset.theme, 'dark', '復元拒否後のtheme保持'); assert(!findButton('再読み込み'), '復元拒否を完了通知で扱っています。');
  await click('閉じる'); await waitFor('復元拒否通知の除去と操作復帰', () => !document.querySelector('[role="dialog"]') && findButton('バックアップから復元')?.disabled === false ? true : undefined);
  assert(findButton(input.event_name + '（現在開いているイベント）') && textExists('画面から保存したメモ\n引用符"保持"'), '復元拒否後に元イベントの表示を保持していません。');
  const previous = Array.isArray(deviceSettings.invalid_backups) ? deviceSettings.invalid_backups : [];
  deviceSettings.invalid_backups = [...previous, { message, sdk_failure: failure, events, meta, current_event: getCurrentEventName(), current_session: getCurrentSessionTimestamp(), settings: readDeviceSettings(), all_storage: settings, theme: document.body.dataset.theme, notice_closed: true }];
}

/** 実Data renameだけを拒否し、旧Dataへの実DB再接続と同じAppからの操作復帰を照合する。 */
async function verifyDataRenameFailure(input: UiInputs) {
  assert(input.native_picker && input.device_settings && input.verify_data_rename_failure, 'Data rename故障の専用入力がありません。');
  const events = await invoke('list_events'); const meta = await invoke('get_event_meta_read_only', { eventName: input.event_name });
  const storage = Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b)); const priorGeneration = getCurrentEventConnectionGeneration();
  const shared = { target: 'shared' as const, eventName: input.event_name };
  const oldRows = await probeSelectSql<{ value: string }>(shared, "SELECT value FROM meta WHERE key='notes'");
  equal(oldRows, [{ value: '画面から保存したメモ\n引用符"保持"' }], 'Data故障前の実SQLiteと保存済みメモ');
  const confirmation = await openRestoreConfirmation(input, 'restore-select'); await click('復元する', confirmation);
  await waitFor('Data rename故障の本体通知', () => dataCommitFailures.length === 1 && findButton('閉じる') ? true : undefined);
  const before = dataRestoreObservations.find(observation => observation.stage === 'before-commit');
  assert(before && typeof before.expected_error === 'string', '実rename前の独立したOS故障期待値がありません。');
  equal(before.windows_sharing_error, 32, '専用Data directoryのDELETE共有違反'); equal(before.handle_active, true, '実commit時のData handle保持');
  const message = `バックアップを復元できませんでした。${before.expected_error}`;
  assert(textExists(message), 'Data rename拒否の通知全文が一致しません。');
  equal(dataCommitFailures[0], { command: 'commit_prepared_data_backup_restore', restore_token: before.pending_token, error: before.expected_error }, '実SDKによるData commitの拒否');
  equal(await invoke('list_events'), events, 'Data commit拒否後の旧イベント一覧'); equal(await invoke('get_event_meta_read_only', { eventName: input.event_name }), meta, 'Data commit拒否後の旧メモ');
  equal(getCurrentEventName(), input.event_name, 'Data commit拒否後の旧DB再接続'); equal(getCurrentSessionTimestamp(), null, 'Data commit拒否後の作業sessionなし');
  assert(getCurrentEventConnectionGeneration() > priorGeneration, 'Data commit拒否後に閉じた旧接続世代のまま保持しています。');
  equal(await getEventMeta(), { notes: '画面から保存したメモ\n引用符"保持"', photo_data_url: null }, 'Data commit拒否後に開き直した実IPC接続');
  const rows = await probeSelectSql<{ value: string }>(shared, "SELECT value FROM meta WHERE key='notes'"); equal(rows, oldRows, 'Data commit拒否後に開き直した実SQLite状態');
  equal(readDeviceSettings(), input.device_settings.backup, 'Data置換前故障の全5設定保持'); equal(localStorage.getItem(unrelatedKey), '復元対象外の日本語と"引用符"', 'Data置換前故障の対象外設定保持');
  equal(document.body.dataset.theme, 'dark', 'Data置換前故障のtheme保持'); assert(!findButton('再読み込み'), 'Data置換前の拒否を完了通知として扱っています。');
  const recovered = await observeDataRenameFailure('ui-recovered'); equal(recovered.pending_token, null, 'Data commit拒否後のpending token消費');
  equal(recovered.staging_names, [], 'Data commit拒否後の準備済みstage解除'); equal(recovered.previous_names, [], 'Data退避前故障の退避Dataなし');
  await click('閉じる'); await waitFor('Data commit拒否通知の解除と同じ画面の復帰', () => !document.querySelector('[role="dialog"]') && findButton('バックアップから復元')?.disabled === false ? true : undefined);
  assert(findButton(input.event_name + '（現在開いているイベント）') && textExists('画面から保存したメモ\n引用符"保持"'), 'Data故障後に旧イベントとメモ表示へ戻れません。');
  deviceSettings.data_rename_failure = { message, sdk_failure: dataCommitFailures[0], events, meta, current_event: getCurrentEventName(), current_session: getCurrentSessionTimestamp(),
    settings: readDeviceSettings(), all_storage: storage, sql_rows: rows, old_db_reopened: true, notice_closed: true, actual_filesystem_fault: true, synthetic_storage_fault: false };
}

/** 実設定DBの共有違反でbackupを確定せず、解除後に同じ画面で選び直せる。 */
async function verifyBackupStorageReadFailure(input: UiInputs) {
  assert(input.device_settings && input.native_picker && input.verify_storage_read_failure, '取得故障の専用入力がありません。');
  const events = await invoke('list_events'); const meta = await invoke('get_event_meta_read_only', { eventName: input.event_name });
  const allStorage = Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b));
  await observeDeviceSettingsFailure('backup-lock');
  let message = '';
  try {
    await click('バックアップを保存'); await pickerReady('backup-read-failure-select', 'バックアップを保存');
    await waitFor('backup設定取得故障の本体通知', () => {
      const failure = deviceSettingsFailures.find(item => item.command === 'get_device_settings');
      if (!failure) return undefined;
      assert(failure.error.startsWith('保存済み端末設定を開けませんでした:'), '実設定DBの読取り拒否ではありません。');
      message = 'バックアップを作成できませんでした。' + failure.error;
      return textExists(message) ? true : undefined;
    });
  } finally { await observeDeviceSettingsFailure('backup-release'); }
  equal(await invoke('list_events'), events, 'backup取得故障後の実Data一覧');
  equal(await invoke('get_event_meta_read_only', { eventName: input.event_name }), meta, 'backup取得故障後の保存済みメモ');
  equal(getCurrentEventName(), input.event_name, 'backup取得故障後の実DB接続保持'); equal(getCurrentSessionTimestamp(), null, 'backup取得故障後の作業sessionなし');
  equal(readDeviceSettings(), input.device_settings.backup, 'backup取得故障後の全5設定'); equal(Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b)), allStorage, 'backup取得故障後の全storage保持');
  assert(!textExists('バックアップを保存しました。'), '設定取得故障を成功通知で扱っています。');
  await click('閉じる'); await waitFor('backup取得故障後の操作復帰', () => !document.querySelector('[role="dialog"]') && findButton('バックアップを保存')?.disabled === false ? true : undefined);
  deviceSettings.backup_read_failure = { message, events, meta, settings: readDeviceSettings(), all_storage: allStorage, current_event: getCurrentEventName(), current_session: getCurrentSessionTimestamp(), actual_filesystem_fault: true, notice_closed: true };
}

/** 専用originの一つの値だけを増やし、実WebViewのquota拒否まで残容量を使う。 */
function fillOwnedStorageQuota(key: string): number {
  let size = 0; let step = 65536;
  while (step >= 1) {
    try { localStorage.setItem(key, 'x'.repeat(size + step)); size += step; }
    catch (error) { assert(error instanceof DOMException && error.name === 'QuotaExceededError', '実quota以外の理由で保存を拒否しています。'); step = Math.floor(step / 2); }
  }
  assert(size > 0, '専用originの実quotaを使う前に拒否されました。'); return size;
}

/** 取得・書込みの故障後も旧Dataと旧設定を使い続けられることを、実接続と画面で照合する。 */
async function verifyRestoreStorageFailure(input: UiInputs) {
  assert(input.device_settings && input.native_picker, '保存故障の検証には全5設定と実pickerが必要です。');
  const expected = input.device_settings; const allStorage = Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b));
  const dialog = await openRestoreConfirmation(input, 'restore-select');
  const originalSetItem = Storage.prototype.setItem; let browserWriteAttempts = 0;
  if (input.verify_storage_rollback_failure) Storage.prototype.setItem = function(key: string, value: string) {
    if (this === localStorage && (deviceKeys as readonly string[]).includes(key)) { browserWriteAttempts++; throw new DOMException('旧保存先への書込み拒否', 'QuotaExceededError'); }
    return originalSetItem.call(this, key, value);
  };
  let message = '';
  try {
    await click('復元する', dialog);
    await waitFor('実設定DBの保存拒否通知', () => {
      const failure = deviceSettingsFailures.find(item => item.command === 'commit_prepared_data_backup_restore');
      if (!failure) return undefined;
      assert(failure.error.startsWith('端末設定を保存用に開けませんでした:'), '実設定DBの書込み拒否ではありません。');
      message = 'バックアップを復元できませんでした。' + failure.error;
      return textExists(message) ? true : undefined;
    });
  } finally { Storage.prototype.setItem = originalSetItem; await observeDeviceSettingsFailure('restore-release'); }
  equal(browserWriteAttempts, 0, '失敗後の設定保持は旧保存先への巻戻し書込みを必要としない');
  equal(readDeviceSettings(), expected.backup, '故障後も本体が使う旧設定5種');
  equal(await invoke('get_device_settings'), expected.backup, '故障後の永続設定5種');
  equal(Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b)), allStorage, '故障後の対象外を含む全storage保持');
  equal(getCurrentEventName(), input.event_name, '故障後の実DB接続'); equal(getCurrentSessionTimestamp(), null, '故障後の作業sessionなし');
  const events = await invoke('list_events'); const meta = await invoke<{ notes: string }>('get_event_meta_read_only', { eventName: input.event_name });
  equal(events, [input.other_event_name, input.event_name].sort(), '設定故障後の旧Data一覧');
  equal(meta.notes, '画面から保存したメモ\n引用符"保持"', '設定故障後に保持する旧DBのメモ');
  const notice = document.querySelector<HTMLElement>('[role="dialog"]');
  assert(notice && findButton('閉じる', notice)?.disabled === false && !findButton('再読み込み', notice), '故障段階と次の操作案内が一致しません。');
  assert(!textExists('Dataと端末設定を復元しました。復元した内容を反映するため、アプリを再読み込みしてください。'), '設定故障を成功通知で扱っています。');
  const sqlRows = await probeSelectSql<{ value: string }>({ target: 'shared', eventName: input.event_name }, "SELECT value FROM meta WHERE key='notes'");
  equal(sqlRows, [{ value: '画面から保存したメモ\n引用符"保持"' }], '保存故障後も利用できる旧SQLite接続');
  deviceSettings.storage_failure = { message, settings: readDeviceSettings(), events, data_notes: meta.notes, sql_rows: sqlRows, current_event: getCurrentEventName(), current_session: getCurrentSessionTimestamp(), all_storage_before: allStorage, all_storage: Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b)), browser_write_attempts: browserWriteAttempts, actual_filesystem_fault: true, production_result_replaced: false };
  deviceSettings.settings_fault_observations = deviceSettingsObservations;
}

/** 復元成功後のData・全設定・対象外設定を、実commandと保存値で照合する。 */
async function verifyRestoreThroughUi(input: UiInputs, pickerLabel: string) {
  const dialog = await openRestoreConfirmation(input, pickerLabel);
  const quotaKey = 'stargazer-native-quota-filler';
  const quotaCharacters = input.verify_storage_record_quota_failure ? fillOwnedStorageQuota(quotaKey) : null;
  await click('復元する', dialog);
  await waitFor('実Data置換の完了通知', () => textExists('Dataと端末設定を復元しました。復元した内容を反映するため、アプリを再読み込みしてください。') ? true : undefined);
  equal(await invoke('list_events'), [input.restored_event_name], '再読込前の復元Data一覧');
  if (input.verify_storage_record_quota_failure) {
    assert(quotaCharacters !== null && quotaCharacters > 0, '実WebViewの容量拒否を再現していません。');
    assert(input.device_settings, '復元設定のfixtureがありません。');
    equal(await invoke('get_device_settings'), input.device_settings.restore, '旧保存先の容量不足でも永続設定5種を復元する');
    deviceSettings.browser_quota = { actual_quota_exhausted: true, quota_fill_characters: quotaCharacters, native_restore_completed: true };
    localStorage.removeItem(quotaKey);
  }
  if (input.device_settings) {
    deviceSettings.restored = readDeviceSettings(); equal(deviceSettings.restored, input.device_settings.restore, '画面から復元した5設定');
    equal(localStorage.getItem(unrelatedKey), '復元対象外の日本語と"引用符"', '画面復元後の対象外設定');
  } else {
    equal(readDeviceSettings().stargazer_theme_id, 'dark', '復元した端末設定');
    equal(readDeviceSettings()['stargazer:lastLocation'], JSON.stringify({ eventName: input.restored_event_name }), '復元した最終イベント');
    equal([readDeviceSettings().stargazer_theme_customization, readDeviceSettings().stargazer_import_column_mappings, readDeviceSettings().stargazer_applicant_display_columns], [null, null, null], '復元元で未設定の端末設定');
  }
}

async function run() {
  const text = document.getElementById('probe-input')?.textContent; assert(text, '専用入力がありません。'); const input = JSON.parse(text) as UiInputs;
  const previous = sessionStorage.getItem(stageKey);
  if (input.native_picker) beginPickerBoundary({ ...input, settings_restore_fault_completed: previous !== null });
  if (previous === null && input.device_settings) {
    // 起動前の保存設定を実commandで所有Dataへ用意し、取得・保存・復元・reloadは本体へ委譲する。
    for (const key of deviceKeys) if (key !== 'stargazer:lastLocation') {
      const value = input.device_settings.backup[key]; assert(value !== null, '保存前の設定fixtureが未設定です。'); await invoke('set_device_setting', { key, value });
    }
    localStorage.setItem(unrelatedKey, '復元対象外の日本語と"引用符"');
  }
  await import('@/main');
  if (previous !== null) {
    const saved = JSON.parse(previous) as { checks: string[]; pickerResults: PickerResult[]; deviceSettings: Record<string, unknown>; afterStorageFailure?: boolean };
    checks.push(...saved.checks); pickerResults.push(...saved.pickerResults); deviceSettings = saved.deviceSettings; sessionStorage.removeItem(stageKey);
    if (saved.afterStorageFailure) {
      assert(input.verify_storage_failure && input.device_settings, '故障後の再読み込みに専用設定がありません。');
      await check('storage-failure-document-reload', async () => {
        equal((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type, 'reload', '設定故障後の実document再読込');
        {
          const expected = input.device_settings; assert(expected, '取得故障後の旧設定fixtureがありません。');
          await openEventPage();
          await waitFor('取得故障後も残る旧イベントの接続と表示', () => findButton(input.event_name + '（現在開いているイベント）') && textExists('画面から保存したメモ\n引用符"保持"') ? true : undefined);
          equal(getCurrentEventName(), input.event_name, '再読込後の旧イベント接続'); equal(getCurrentSessionTimestamp(), null, '再読込後の作業sessionなし');
          equal(await invoke('list_events'), [input.other_event_name, input.event_name].sort(), '取得故障後の再読込でも旧Dataを保持');
          equal(readDeviceSettings(), expected.backup, '再読込後の旧設定5種保持'); equal(document.body.dataset.theme, 'dark', '再読込後の旧theme保持');
          const rows = await probeSelectSql<{ value: string }>({ target: 'shared', eventName: input.event_name }, "SELECT value FROM meta WHERE key='notes'");
          equal(rows, [{ value: '画面から保存したメモ\n引用符"保持"' }], '再読込後も利用できる旧SQLiteのメモ');
          deviceSettings.failure_reloaded = readDeviceSettings(); deviceSettings.before_retry = readDeviceSettings(); deviceSettings.failure_reloaded_sql_rows = rows;
          equal(localStorage.getItem(unrelatedKey), '復元対象外の日本語と"引用符"', '取得故障後の対象外設定保持');
        }
      });
      await check('restore-retry-through-ui', () => verifyRestoreThroughUi(input, 'restore-retry-select'));
      sessionStorage.setItem(stageKey, JSON.stringify({ checks, pickerResults, deviceSettings })); await click('再読み込み'); return;
    }
    await check('actual-document-reload', async () => {
      equal((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type, 'reload', 'documentの実際の再読込');
      await waitFor('復元イベントの応募管理開始', () => textExists('開始する作業を選択してください。') ? true : undefined); await openEventPage();
      await waitFor('復元イベントの再接続', () => findButton(input.restored_event_name + '（現在開いているイベント）') ? true : undefined);
      await waitFor('復元したメモの表示', () => textExists('復元用のメモ') ? true : undefined);
      equal(document.body.dataset.theme, input.device_settings ? 'skyblue' : 'dark', '復元後にmainが適用したtheme');
      equal(await invoke('list_events'), [input.restored_event_name], '再読込後の実Data一覧');
      if (input.device_settings) {
        deviceSettings.reloaded = readDeviceSettings(); equal(deviceSettings.reloaded, input.device_settings.restore, '再読込後の復元5設定');
        deviceSettings.unrelated_storage = localStorage.getItem(unrelatedKey); equal(deviceSettings.unrelated_storage, '復元対象外の日本語と"引用符"', '再読込後の対象外設定');
      }
    });
    const deviceSettingsFixture = input.device_settings;
    if (deviceSettingsFixture) await check('restored-theme-controls-after-reload', () => verifyRestoredThemeControls(deviceSettingsFixture.restore));
    if (input.verify_consumers) {
      assert(deviceSettingsFixture, '復元設定の利用検証に5設定のfixtureがありません。');
      await check('restored-import-mapping-preview', () => verifyRestoredImportConsumers(deviceSettingsFixture.restore));
      await check('restored-import-commit-and-display-columns', () => verifyRestoredApplicantDisplay(deviceSettingsFixture.restore));
    }
    finish(true, '', { picker_results: pickerResults, device_settings: deviceSettings }); return;
  }
  await check('main-and-initial-render', async () => {
    await waitFor('未作成のイベント一覧', () => textExists('イベントはありません') ? true : undefined);
    assert(document.querySelector('#root main') && Array.from(document.styleSheets).some(sheet => sheet.href?.includes('/probe-assets/') && sheet.cssRules.length > 0), '本体のmain／CSSが描画されていません。');
    const logos = Array.from(document.querySelectorAll<HTMLImageElement>('img[alt="STARGAZER"]'));
    assert(logos.length > 0, '本体のlogoがありません。'); await Promise.all(logos.map(logo => logo.decode()));
    assert(logos.every(logo => logo.naturalWidth > 0 && logo.naturalHeight > 0), '本体のlogo assetを読めません。');
    assert(findButton('応募管理はイベントを開くと利用できます')?.disabled, 'イベント未選択時に応募管理が有効です。');
  });
  await check('event-create-and-switch', async () => {
    const add = document.querySelector<HTMLInputElement>('form input[aria-label="イベント名を入力"]'); assert(add, 'イベント作成欄がありません。');
    setField(add, input.event_name); await click('作成');
    await waitFor('初回作成後の応募管理開始', () => textExists('開始する作業を選択してください。') ? true : undefined); await openEventPage();
    await waitFor('作成したイベントの接続', () => findButton(input.event_name + '（現在開いているイベント）') ? true : undefined);
    equal(await invoke('list_events'), [input.event_name], '画面からの実event作成');
    const nextAdd = await waitFor('作成後の追加欄', () => { const field = document.querySelector<HTMLInputElement>('form input[aria-label="イベント名を入力"]'); return field && !field.disabled ? field : undefined; });
    setField(nextAdd, input.other_event_name); await click('作成');
    await waitFor('2件目の作成', () => findButton(input.other_event_name) ? true : undefined);
    await click('切り替える'); const dialog = await waitFor('切替確認', () => document.querySelector<HTMLElement>('[role="dialog"]') ?? undefined);
    assert(dialog.textContent?.includes('イベント切り替え'), 'イベント切替の確認がありません。'); await click('切り替える', dialog);
    await waitFor('2件目への接続', () => findButton(input.other_event_name + '（現在開いているイベント）') ? true : undefined);
    await click(input.event_name); await click('切り替える'); const back = await waitFor('元イベントの切替確認', () => document.querySelector<HTMLElement>('[role="dialog"]') ?? undefined);
    await click('切り替える', back); await waitFor('元イベントへの接続', () => findButton(input.event_name + '（現在開いているイベント）') ? true : undefined);
  });
  await check('notes-save-and-reopen', async () => {
    await click('メモ・説明');
    // 作成直後の参照をawait越しに保持せず、現在DOMが操作可能な時点で本体inputへ入力する。
    await waitFor('メモ入力', () => {
      const field = document.querySelector<HTMLTextAreaElement>('textarea'); if (!field || !visible(field) || field.disabled) return undefined;
      setField(field, '画面から保存したメモ\n引用符"保持"'); return true;
    });
    await click('ヘルプ', document.querySelector('nav') ?? document);
    await waitFor('メモ確定後のヘルプ表示', () => findButton('ヘルプ')?.getAttribute('aria-current') === 'page' ? true : undefined);
    await openEventPage(); await waitFor('再表示時のメモ', () => textExists('画面から保存したメモ\n引用符"保持"') ? true : undefined);
    const meta = await invoke<{ notes: string }>('get_event_meta_read_only', { eventName: input.event_name });
    equal(meta.notes, '画面から保存したメモ\n引用符"保持"', '実commandからの保存メモ');
  });
  const backupSettingsFixture = input.device_settings;
  if (backupSettingsFixture) await check('settings-storage-before-backup', async () => {
    deviceSettings.backup = readDeviceSettings(); equal(deviceSettings.backup, backupSettingsFixture.backup, '画面backup前の5設定');
  });
  if (input.native_picker) await check('native-backup-picker-cancel', () => cancelPicker(input, 'バックアップを保存', 'backup-cancel'));
  if (input.verify_storage_read_failure) await check('backup-settings-read-failure', () => verifyBackupStorageReadFailure(input));
  await check('backup-through-ui', async () => {
    await click('バックアップを保存'); if (input.native_picker) await pickerReady('backup-select', 'バックアップを保存');
    await waitFor('実backup完了通知', () => textExists('バックアップを保存しました。') ? true : undefined);
    await click('閉じる'); await waitFor('backup通知の除去', () => !document.querySelector('[role="dialog"]') ? true : undefined);
    if (input.device_settings) equal(readDeviceSettings(), input.device_settings.backup, '画面backup後の5設定保持');
  });
  if (input.native_picker) await check('native-restore-picker-cancel', () => cancelPicker(input, 'バックアップから復元', 'restore-cancel'));
  if (input.invalid_restore_paths.length > 0) {
    await check('restore-invalid-zip-rejected', () => verifyRejectedRestore(input, 0, 'restore-invalid-zip-select', '指定したファイルは有効なStargazerバックアップZIPではありません'));
    await check('restore-invalid-manifest-rejected', () => verifyRejectedRestore(input, 1, 'restore-invalid-manifest-select', 'バックアップのmanifestを読み取れませんでした'));
  }
  if (input.verify_storage_failure) {
    await check('restore-settings-storage-failure', () => verifyRestoreStorageFailure(input));
    sessionStorage.setItem(stageKey, JSON.stringify({ checks, pickerResults, deviceSettings, afterStorageFailure: true }));
    await click('閉じる'); await waitFor('旧データの画面への操作復帰', () => !document.querySelector('[role="dialog"]') && findButton('バックアップから復元')?.disabled === false ? true : undefined);
    window.location.reload();
    return;
  }
  if (input.verify_data_rename_failure) {
    await check('restore-data-rename-failure', () => verifyDataRenameFailure(input));
    await check('data-rename-fault-release', async () => {
      const released = await observeDataRenameFailure('release'); equal(released.handle_active, false, '専用Data handleの解除');
      assert(backupSettingsFixture, '共有違反解除後の設定fixtureがありません。');
      equal(readDeviceSettings(), backupSettingsFixture.backup, '共有違反解除後の全5設定'); equal(getCurrentEventName(), input.event_name, '共有違反解除後も旧DBへ接続');
    });
    await check('restore-data-rename-retry-through-ui', async () => {
      await verifyRestoreThroughUi(input, 'restore-retry-select'); equal(dataCommitFailures.length, 1, '共有違反解除後の実commit成功');
      const prepared = dataRestoreObservations.find(observation => observation.stage === 'prepared'); const retry = dataRestoreObservations.find(observation => observation.stage === 'retry-prepared');
      assert(prepared && retry && typeof retry.pending_token === 'string' && retry.pending_token !== prepared.pending_token, '同じZIPの再選択から新しいtokenで再準備していません。');
      const committed = dataRestoreObservations.find(observation => observation.stage === 'retry-after-commit'); assert(committed, '再試行の実Data commit観測がありません。');
      equal(committed.pending_token, null, '再試行成功後のpending解除'); equal(committed.staging_names, [], '再試行成功後のstage解除'); equal(committed.previous_names, [], '再試行成功後の旧退避Data解除');
      equal(getCurrentEventName(), null, '再試行成功後の旧DB接続解除'); equal(getCurrentSessionTimestamp(), null, '再試行成功後の作業sessionなし');
      deviceSettings.data_rename_observations = [...dataRestoreObservations]; deviceSettings.data_rename_retry_same_zip = true;
    });
  } else await check('restore-through-ui', () => verifyRestoreThroughUi(input, 'restore-select'));
  // 完了通知の本体callbackからreloadし、新documentのnavigation種別と再接続・描画を照合する。
  sessionStorage.setItem(stageKey, JSON.stringify({ checks, pickerResults, deviceSettings })); await click('再読み込み');
}

void run().catch(error => finish(false, error instanceof Error ? error.stack ?? error.message : String(error), { picker_results: pickerResults, device_settings: deviceSettings }));
