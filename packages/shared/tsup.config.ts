import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'enums/index': 'src/enums/index.ts',
    'schemas/index': 'src/schemas/index.ts',
    'constants/index': 'src/constants/index.ts',
    'money/index': 'src/money/index.ts',
    'dates/index': 'src/dates/index.ts',
  },
  format: ['esm'],
  target: 'es2017',
  dts: true,
  clean: true,
  sourcemap: true,
  splitting: true,
  treeshake: true,
});
