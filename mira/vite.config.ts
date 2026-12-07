import { createTauriViteConfig } from '../vite.base.ts';

export default createTauriViteConfig({
  appName: 'mira',
  appDir: import.meta.dirname,
  port: 1421,
  hmrPort: 1431,
});
