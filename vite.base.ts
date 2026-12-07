import path from 'node:path';
import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

export interface TauriViteOptions {
  appName: string;
  appDir: string;
  port: number;
  hmrPort?: number;
}

export function createTauriViteConfig(options: TauriViteOptions) {
  const host = process.env.TAURI_DEV_HOST || false;
  return defineConfig({
    cacheDir: path.resolve(options.appDir, `../node_modules/.vite-${options.appName}`),
    clearScreen: false,
    plugins: [react()],
    resolve: {
      alias: {
        '@': path.resolve(options.appDir, 'src'),
      },
    },
    optimizeDeps: {
      entries: ['index.html'],
    },
    css: {
      modules: {
        localsConvention: 'dashesOnly',
      },
    },
    server: {
      port: options.port,
      strictPort: true,
      host,
      ...(host && options.hmrPort !== undefined
        ? { hmr: { protocol: 'ws', host, port: options.hmrPort } }
        : {}),
      watch: {
        ignored: ['**/.AgentWorkSpace/**', '**/src-tauri/**', '**/target/**'],
      },
    },
    test: {
      exclude: [...configDefaults.exclude, '.AgentWorkSpace/**', 'src-tauri/**', 'target/**'],
      // Windows で画面テストの worker 初期化が停止するため、実行方式と同時数を固定する。
      pool: 'threads',
      maxWorkers: 2,
      // coverage を伴う画面操作が Windows で既定の 5 秒を超えるため、操作列の実行時間を確保する。
      testTimeout: 15000,
      coverage: {
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/**/*.d.ts', 'src/**/*.test.{ts,tsx}', 'src/testing/**'],
      },
    },
  });
}
