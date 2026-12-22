import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig(({ mode }) => {
  const live = loadEnv(mode, process.cwd()).VITE_SUPABASE_URL
  return { plugins: [react()], resolve: { alias: live ? [{ find: /^\.\/demo$/, replacement: fileURLToPath(new URL('./src/demo.stub.js', import.meta.url)) }] : [] } }
})
