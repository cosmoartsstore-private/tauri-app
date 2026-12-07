import { createTauriViteConfig } from '../vite.base.ts';

export default createTauriViteConfig({
  appName: 'stargazer',
  appDir: import.meta.dirname,
  port: 1422,
  hmrPort: 1432,
});
