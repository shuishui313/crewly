import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const [target] = process.argv.slice(2)
const dist = new URL('./dist/', import.meta.url)
let html = await readFile(new URL('index.html', dist), 'utf8')
const script = html.match(/<script\b[^>]+src="([^"]+)"[^>]*><\/script>/)
const style = html.match(/<link\b[^>]+href="([^"]+)"[^>]*>/)
if (!script || !style) throw new Error('Expected one script and one stylesheet')
const [js, css] = await Promise.all([readFile(new URL(script[1], dist), 'utf8'), readFile(new URL(style[1], dist), 'utf8')])
html = html.replace(script[0], () => `<script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script>`)
html = html.replace(style[0], () => `<style>${css}</style>`)
const license = await readFile(new URL('../web/public/geist-license.txt', import.meta.url), 'utf8')
html = html.replace(/<\/html>\s*$/, () => `<!--

${license}
-->
</html>`)
await writeFile(join(target, 'Crewly-preview.html'), html)
