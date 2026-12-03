import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['utils/**/*.test.ts', 'services/**/*.test.ts', 'components/**/*.test.{ts,tsx}', 'server/**/*.test.ts', 'brand/**/*.test.ts', 'theme/**/*.test.ts'],
    environment: 'node',
  },
});
