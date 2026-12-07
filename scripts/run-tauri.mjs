// Tauri CLI 呼び出しラッパー。
// リリースバイナリへ開発環境の個人ユーザーパスやローカル配置パスが埋め込まれないよう、
// 実行時の環境変数から --remap-path-prefix を組み立てて CARGO_ENCODED_RUSTFLAGS へ付与する。

import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(SCRIPT_DIR, '..');
const TAURI_CLI_ENTRY = path.join(WORKSPACE_ROOT, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const SEP = '\x1f';

function collectExistingFlags(env) {
  if (env.CARGO_ENCODED_RUSTFLAGS) {
    return env.CARGO_ENCODED_RUSTFLAGS.split(SEP).filter(Boolean);
  }
  if (env.RUSTFLAGS) {
    return env.RUSTFLAGS.trim().split(/\s+/).filter(Boolean);
  }
  return [];
}

function addRemapEntries(flags, sourceDir, targetPrefix) {
  if (!sourceDir) {
    return;
  }
  const normalized = path.resolve(sourceDir);
  const candidates = [normalized];
  const posixStyle = normalized.replaceAll('\\', '/');
  if (posixStyle !== normalized) {
    candidates.push(posixStyle);
  }
  for (const from of candidates) {
    flags.push(`--remap-path-prefix=${from}=${targetPrefix}`);
  }
}

const env = { ...process.env };
const flags = collectExistingFlags(env);
const homeDir = os.homedir();
const cargoHome = env.CARGO_HOME || (homeDir ? path.join(homeDir, '.cargo') : '');

// rustc は後勝ちで remap するため、広いパス (HOME) を先に、狭いパス (CARGO_HOME) を後に積む。
addRemapEntries(flags, homeDir, '/user');
addRemapEntries(flags, cargoHome, '/cargo');
addRemapEntries(flags, WORKSPACE_ROOT, '/workspace');

env.CARGO_ENCODED_RUSTFLAGS = flags.join(SEP);
delete env.RUSTFLAGS;

const result = spawnSync(process.execPath, [TAURI_CLI_ENTRY, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env,
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}

process.exit(result.status ?? 1);
