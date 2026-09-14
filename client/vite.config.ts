/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  test: {
    // jsdom for localStorage, which the session helpers in api.ts use.
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
  },
})
