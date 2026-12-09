// 首开网络资源计量：Chromium 禁缓存打开 gzip 生产预览，统计脚本标签页首次可搜索前实际传输的 JS 字节。
// 另核对 420 条原登记、两种摘要声明与原失败结果在资源哈希侧可独立查回。
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { gzipSync } from 'node:zlib'

const require = createRequire('/usr/local/lib/node_modules/')
const { chromium } = require('playwright')

const DIST = '/workspace/frontend/dist'
const PORT = 4174
const BUDGET = 47500
const failures = []
let passed = 0
function check(name, condition, detail = '') {
  if (condition) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failures.push(`${name} ${detail}`)
    console.error(`  ✗ ${name} ${detail}`)
  }
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain' }
const server = createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  let file = normalize(join(DIST, urlPath === '/' ? 'index.html' : urlPath))
  if (!file.startsWith(DIST) || !existsSync(file)) file = join(DIST, 'index.html')
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  const stream = createReadStream(file)
  res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream')
  res.setHeader('Cache-Control', 'no-store')
  if (String(req.headers['accept-encoding'] || '').includes('gzip') &&
      ['.js', '.css', '.html'].includes(extname(file))) {
    const chunks = []
    stream.on('data', (c) => chunks.push(c))
    stream.on('end', () => {
      const gz = gzipSync(Buffer.concat(chunks))
      res.setHeader('Content-Encoding', 'gzip')
      res.end(gz)
    })
  } else {
    stream.pipe(res)
  }
})
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${PORT}`

const browser = await chromium.launch({ args: ['--disk-cache-size=1', '--disable-cache'] })
const context = await browser.newContext({ serviceWorkers: 'block' })
const page = await context.newPage()

// 禁缓存：所有请求都强制走网络，不命中浏览器缓存。
await page.route('**/*', async (route) => {
  await route.continue({
    headers: { ...route.request().headers(), 'cache-control': 'no-cache', pragma: 'no-cache' },
  })
})

const transferred = []
let searchReady = false
page.on('response', (response) => {
  if (searchReady) return
  const url = response.url()
  if (!url.startsWith(base)) return
  if (response.request().resourceType() !== 'script') return
  // Playwright 的 body() 会自动解压；线上实际传输字节以 gzip 后的 Content-Length 为准。
  const wireBytes = Number(response.headers()['content-length'] ?? NaN)
  transferred.push({
    url: url.replace(base, ''),
    bytes: wireBytes,
    encoding: response.headers()['content-encoding'] || 'identity',
  })
})

// 直接打开脚本标签页，等到检索框可用（首次可以搜索），此后不再计入首开传输。
await page.goto(`${base}/script`, { waitUntil: 'commit' })
await page.locator('[data-testid="filter-标签来源"]').waitFor({ state: 'visible' })
searchReady = true

console.log('首次可搜索前传输的脚本资源：')
let jsBytes = 0
for (const item of transferred) {
  console.log(`  ${item.bytes} B  ${item.encoding}  ${item.url}`)
  jsBytes += item.bytes
}
check(`首开 JS 实际传输 ${jsBytes} B 不超过 ${BUDGET} B`, jsBytes <= BUDGET, `actual=${jsBytes}`)
check('脚本资源均以 gzip 传输', transferred.length > 0 && transferred.every((t) => t.encoding === 'gzip'))
check('所有统计项均有线传字节数', transferred.every((t) => Number.isFinite(t.bytes)))

// 420 条原登记核对。
const totals = await page.evaluate(() => {
  const raw = JSON.parse(localStorage.getItem('script-guard-desk:entries'))
  const perModule = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v.length]))
  return { perModule, total: Object.values(raw).reduce((a, b) => a + b.length, 0) }
})
console.log('  各模块登记数：', totals.perModule)
check('登记总量为 420 条', totals.total === 420, `actual=${totals.total}`)
check('脚本标签含 25 条（23 原登记+2 核验焦点）', totals.perModule.script === 25)
check('资源哈希含 27 条（23 原登记+4 核验焦点）', totals.perModule.hash === 27)

// 触发一次历史失败，再核对资源哈希侧两种声明与原失败结果都能查回且不被改写。
await page.evaluate(() => {
  const raw = JSON.parse(localStorage.getItem('script-guard-desk:entries'))
  raw.hash.find((r) => r.id === 25).哈希数值 =
    'sha256-GW1yyARPaNgg5MxTzEWS1h+k2XTHQn0xm78oQ4EFeUo='
  localStorage.setItem('script-guard-desk:entries', JSON.stringify(raw))
})
// 直接改 localStorage 后重新导航，让应用从持久层重新读取登记再核验。
await page.goto(`${base}/script`, { waitUntil: 'networkidle' })
await page.locator('[data-testid="open-verify-24"]').click()
await page.locator('[data-testid="verify-action-24-确认标签"]').click()
await page.waitForFunction(
  () => (JSON.parse(localStorage.getItem('script-guard-desk:verify-log') || '[]')).length > 0,
)
await page.locator('[data-testid="verify-close"]').click()

const history = await page.evaluate(() => {
  const entries = JSON.parse(localStorage.getItem('script-guard-desk:entries'))
  const logs = JSON.parse(localStorage.getItem('script-guard-desk:verify-log') || '[]')
  return {
    sha384Claim: entries.hash.find((r) => r.id === 24).哈希数值,
    sha256Claim: entries.hash.find((r) => r.id === 25).哈希数值,
    sha256Status: entries.hash.find((r) => r.id === 25).status,
    failureLog: logs.find((l) => l.声明检查.some((c) => c.算法 === 'sha256' && !c.匹配)),
    archiveIndependent: entries.hash.find((r) => r.id === 26).status,
  }
})
check('资源哈希可查回 SHA-384 现行声明', /^sha384-/.test(history.sha384Claim))
check('资源哈希可查回 SHA-256 历史声明', /^sha256-/.test(history.sha256Claim))
check('原失败结果保留为待复查而非曾经匹配', history.sha256Status === '待复查')
check('原失败核验日志仍可查回且标记不一致', !!history.failureLog &&
  history.failureLog.声明检查.some((c) => c.算法 === 'sha256' && c.匹配 === false))
check('同名另一版本记录保持独立', history.archiveIndependent !== '待复查')

await browser.close()
server.close()
console.log(`\n结果：${passed} 通过，${failures.length} 失败`)
if (failures.length) {
  console.error(failures.join('\n'))
  process.exit(1)
}
