import { defineConfig, type Plugin } from 'vitest/config'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/** Tells the service worker which files open the app offline: the start page and what it loads at once. The demo's database and the PDF and Excel tools are left out. */
const appShell = (): Plugin => ({
  name: 'app-shell', apply: 'build', enforce: 'post',
  generateBundle: { order: 'post', handler(_o, bundle) {
    const sw = bundle['sw.js'], html = bundle['index.html']; if (sw?.type !== 'chunk' || html?.type !== 'asset') return
    const files = new Set<string>(), walk = (f: string) => { const c = bundle[f]; if (!c || files.has(f)) return; files.add(f); if (c.type === 'chunk') { c.imports.forEach(walk); c.viteMetadata?.importedCss.forEach(walk) } }
    for (const [f, c] of Object.entries(bundle)) if (String(html.source).includes('/' + f) || c.type === 'asset' && /latin-wght.*\.woff2$/.test(f) && !/-ext-/.test(f)) walk(f)
    const extra = ['icon.svg', 'icon-192.png', 'manifest.webmanifest'], hash = createHash('sha256').update(String(html.source)).update([...files].sort().join()); extra.forEach(f => hash.update(readFileSync('public/' + f)))
    sw.code = sw.code.replace('__SHELL__', JSON.stringify({ version: hash.digest('hex').slice(0, 12), files: ['/index.html', ...extra.map(f => '/' + f), ...[...files].map(f => '/' + f)] }))
  } },
})
export default defineConfig({
  plugins: [react(), tailwindcss(), appShell()],
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  build: { rollupOptions: { input: { main: 'index.html', sw: 'src/sw.ts' }, output: { entryFileNames: c => c.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js' } } },
  // Each test starts its own database or does slow encryption on purpose, so a busy computer needs more than the usual five seconds.
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
})
