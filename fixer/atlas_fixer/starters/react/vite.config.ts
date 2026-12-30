import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'out', modulePreload: false },
  test: { globals: true, environment: 'node', include: ['src/**/*.test.{ts,tsx}'] },
});
