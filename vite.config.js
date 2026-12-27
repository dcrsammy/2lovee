import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig(({ mode }) => {
  const live = loadEnv(mode, process.cwd()).VITE_DEMO !== '1'
  return {
    plugins: [react()],
    resolve: { alias: live ? [{ find: /^\.\/demo$/, replacement: fileURLToPath(new URL('./src/demo.stub.js', import.meta.url)) }] : [] },
    // `npx wrangler dev` runs the API on port 8787; the dev server passes /api calls to it
    server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
  }
})
