import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: ['src/**/*.spec.ts', 'test/**/*.e2e.ts'],
    environment: 'node',
    fileParallelism: false,
    globalSetup: ['test/global-setup.ts'],
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
  // SWC so Nest decorators get emitDecoratorMetadata (esbuild can't).
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
