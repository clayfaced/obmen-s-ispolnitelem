import { defaultServerConditions } from 'vite';
import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.js';

export default mergeConfig(
  viteConfig,
  defineConfig({
    // Проверки в окружении node тоже берут пакет контрактов из исходников.
    ssr: { resolve: { conditions: ['@obmen/source', ...defaultServerConditions] } },
    test: { name: 'web' },
  }),
);
