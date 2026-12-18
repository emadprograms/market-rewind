/// <reference types="vitest" />
import { defineConfig } from 'vite'
import { configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './tests/setup.ts',
    include: ['tests/**/*.test.{ts,tsx}'],
    // configDefaults.exclude covers node_modules at any depth and .git; agent worktrees are
    // full copies of the repo, so their tests must not be collected here.
    exclude: [...configDefaults.exclude, 'dist', '.idea', '.cache', '**/*.spec.ts', '.arena-worktree/**', '.claude/**'],
    fileParallelism: false,
  },
})
