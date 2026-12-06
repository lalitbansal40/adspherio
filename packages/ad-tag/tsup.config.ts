import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { tag: 'src/index.ts' },
  format: ['iife'],
  target: 'es2017',
  platform: 'browser',
  minify: true,
  clean: true,
  sourcemap: false,
  outExtension: () => ({ js: '.js' }),
});
