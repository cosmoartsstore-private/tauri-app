const path = require('node:path');
const fs = require('node:fs');

// 現行repository・Tauri SDK・型付きSQLite IPCを専用の検証用Browserへまとめる。
const output = path.resolve(process.argv[2]);
if (
  path.basename(output) !== 'browser-probe.js' ||
  !fs.statSync(path.dirname(output)).isDirectory()
)
  throw new Error('専用のprobe出力先が必要です。');
const mode = process.argv[3] ?? 'service';
if (
  ![
    'service',
    'ui',
    'ui-picker',
    'ui-picker-hidden',
    'workflow',
    'worker-lifetime',
    'management',
    'startup',
    'headless',
    'registration',
  ].includes(mode)
)
  throw new Error('未対応のprobeです。');
async function build() {
  const { build: viteBuild } = await import('vite');
  const root = path.resolve(__dirname, '../../..');
  let files;
  if (mode === 'service' || mode === 'startup' || mode === 'registration') {
    const entry =
      mode === 'startup'
        ? 'startup-probe.ts'
        : mode === 'registration'
          ? 'registration-probe.ts'
          : 'probe.ts';
    const result = await viteBuild({
      root,
      configFile: false,
      logLevel: 'warn',
      resolve: {
        alias: [{ find: '@', replacement: path.join(root, 'src') }],
      },
      build: {
        outDir: path.dirname(output),
        emptyOutDir: false,
        copyPublicDir: false,
        sourcemap: false,
        target: 'es2022',
        rolldownOptions: {
          input: path.join(__dirname, entry),
          output: {
            format: 'iife',
            codeSplitting: false,
            entryFileNames: 'browser-probe.js',
          },
        },
      },
    });
    files = (Array.isArray(result) ? result : [result]).flatMap((item) =>
      item.output.map((file) => file.fileName),
    );
  } else {
    // 本体のVite設定を使い、CSS Modules・dynamic import・Worker assetの変換も本体に合わせる。
    const aliases =
      mode === 'ui'
        ? [
            {
              find: '@tauri-apps/plugin-dialog',
              replacement: path.join(__dirname, 'picker-fixture.ts'),
            },
          ]
        : [];
    if (mode === 'ui-picker' || mode === 'ui-picker-hidden')
      aliases.push({
        find: '@tauri-apps/api/core',
        replacement: path.join(__dirname, 'picker-boundary.ts'),
      });
    // 検証用親から本体MatchingPageを解除し、ProviderとWorkerは通常の実装を使う。
    if (mode === 'worker-lifetime')
      aliases.push({
        find: '@/features/matching/components/MatchingPage',
        replacement: path.join(__dirname, 'matching-lifetime-fixture.tsx'),
      });
    const entry =
      mode === 'worker-lifetime'
        ? 'workflow'
        : mode === 'ui-picker' || mode === 'ui-picker-hidden'
          ? 'ui'
          : mode;
    const result = await viteBuild({
      root,
      configFile: path.join(root, 'vite.config.ts'),
      logLevel: 'warn',
      resolve: { alias: aliases },
      build: {
        outDir: path.dirname(output),
        assetsDir: 'probe-assets',
        emptyOutDir: false,
        copyPublicDir: false,
        sourcemap: false,
        rolldownOptions: {
          input: path.join(__dirname, `${entry}-probe.ts`),
          output: {
            entryFileNames: 'browser-probe.js',
            chunkFileNames: 'probe-assets/[name]-[hash].js',
            assetFileNames: 'probe-assets/[name]-[hash][extname]',
          },
        },
      },
    });
    files = (Array.isArray(result) ? result : [result]).flatMap((item) =>
      item.output.map((file) => file.fileName),
    );
  }
  const outside = files.filter(
    (file) => file !== 'browser-probe.js' && !file.startsWith('probe-assets/'),
  );
  if (outside.length) throw new Error(`probeの出力が専用領域の外です: ${JSON.stringify(outside)}`);
  fs.writeFileSync(
    path.join(path.dirname(output), 'browser-probe-assets.json'),
    JSON.stringify(files),
    'utf8',
  );
}
void build().catch((error) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
