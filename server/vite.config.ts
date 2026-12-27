import { defineConfig } from 'vite'
export default defineConfig({ publicDir: false, ssr: { noExternal: true, target: 'webworker' }, build: { ssr: 'server/main.ts', outDir: 'supabase/functions/send-reminders', emptyOutDir: false, target: 'es2023', minify: false, rollupOptions: { output: { entryFileNames: 'index.js', codeSplitting: false } } } })
