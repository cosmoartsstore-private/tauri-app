import { isStellaRecordAvailable, registerToStellaRecord, unregisterFromStellaRecord } from '@/lib/tauri';
import { assert, createNativeUiProbe } from './browser-dom';

const { check, finish } = createNativeUiProbe();
void check('actual-sdk-and-native-app-handle-registration', async () => {
  assert(await isStellaRecordAvailable(), '専用StellaRecord DBを利用できません。');
  await registerToStellaRecord();
  await unregisterFromStellaRecord();
  await registerToStellaRecord();
  await registerToStellaRecord();
}).then(() => finish(true)).catch(error => finish(false, error instanceof Error ? error.stack ?? error.message : String(error)));
