const path = require('node:path');
const fs = require('node:fs');

// 検証用の一時領域へ、現行FrontendとTauri SDKをまとめて出力する。
const outputArgument = process.argv.at(2);
if (!outputArgument) throw new Error('専用のprobe出力先が必要です。');
const output = path.resolve(outputArgument);
if (
  path.basename(output) !== 'browser-probe.js' ||
  !fs.statSync(path.dirname(output)).isDirectory()
) {
  throw new Error('専用のprobe出力先が必要です。');
}
const mode = process.argv.at(3) ?? 'service';
if (!['service', 'ui', 'ui-production', 'ui-picker', 'startup'].includes(mode)) {
  throw new Error('未対応のprobeです。');
}

async function build() {
  const { build: viteBuild } = await import('vite');
  const root = path.resolve(__dirname, '../../..');
  const entry =
    mode === 'startup'
      ? path.join(__dirname, 'startup-probe.ts')
      : path.join(__dirname, mode === 'service' ? 'probe.ts' : 'ui-probe.ts');

  const isSimple = mode === 'service' || mode === 'startup';
  const isProduction = mode === 'ui-production';
  const aliases = [
    { find: '@', replacement: path.join(root, 'src') },
    ...(mode === 'ui-picker'
      ? [
          {
            find: '@tauri-apps/api/core',
            replacement: path.join(__dirname, 'picker-boundary.ts'),
          },
        ]
      : []),
  ];

  const result = await viteBuild(
    isSimple
      ? {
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
              input: entry,
              output: {
                format: 'iife',
                codeSplitting: false,
                entryFileNames: 'browser-probe.js',
              },
            },
          },
        }
      : {
          root,
          configFile: path.join(root, 'vite.config.ts'),
          mode: isProduction ? 'production' : 'development',
          logLevel: 'warn',
          resolve: { alias: aliases },
          define: {
            'process.env.NODE_ENV': JSON.stringify(isProduction ? 'production' : 'development'),
          },
          build: {
            outDir: path.dirname(output),
            assetsDir: 'probe-assets',
            assetsInlineLimit: 0,
            cssCodeSplit: false,
            emptyOutDir: false,
            copyPublicDir: false,
            sourcemap: false,
            target: 'es2022',
            rolldownOptions: {
              input: entry,
              output: {
                format: 'iife',
                codeSplitting: false,
                entryFileNames: 'browser-probe.js',
                assetFileNames: (assetInfo) =>
                  assetInfo.names?.some((name) => name.endsWith('.css'))
                    ? 'browser-probe.css'
                    : 'probe-assets/[name]-[hash][extname]',
              },
            },
          },
        },
  );

  const files = (Array.isArray(result) ? result : [result]).flatMap((item) =>
    item.output.map((file) => file.fileName.replaceAll('\\', '/')),
  );
  for (const file of files) {
    const resolved = path.resolve(path.dirname(output), file);
    const relative = path.relative(path.dirname(output), resolved);
    if (path.isAbsolute(relative) || relative.startsWith('..')) {
      throw new Error('probeの出力が専用領域の外です。');
    }
  }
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
