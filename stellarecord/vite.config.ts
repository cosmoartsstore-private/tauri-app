import { createTauriViteConfig } from '../vite.base.ts';

export default createTauriViteConfig({
  appName: 'stellarecord',
  appDir: import.meta.dirname,
  port: 1420,
  hmrPort: 1430,
});
