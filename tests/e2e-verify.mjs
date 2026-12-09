// 端到端核验：Chromium 禁缓存打开 gzip 生产预览，验证脚本标签核验、两种规则与历史声明独立留痕。
// 运行：node tests/e2e-verify.mjs （需要全局 playwright，浏览器经 PLAYWRIGHT_BROWSERS_PATH 提供）
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { gzipSync } from 'node:zlib'

const require = createRequire('/usr/local/lib/node_modules/')
const { chromium } = require('playwright')

const DIST = '/workspace/frontend/dist'
const PORT = 4173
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

// 生产预览：静态文件以 gzip 响应，Cache-Control: no-store 对应禁缓存打开。
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain' }
const server = createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  let file = normalize(join(DIST, urlPath === '/' ? 'index.html' : urlPath))
  if (!file.startsWith(DIST) || !existsSync(file)) file = join(DIST, 'index.html')
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  const body = createReadStream(file)
  const raw = statSync(file)
  const acceptGzip = String(req.headers['accept-encoding'] || '').includes('gzip')
  res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream')
  res.setHeader('Cache-Control', 'no-store')
  if (acceptGzip && ['.js', '.css', '.html'].includes(extname(file))) {
    const chunks = []
    body.on('data', (c) => chunks.push(c))
    body.on('end', () => {
      const gz = gzipSync(Buffer.concat(chunks))
      res.setHeader('Content-Encoding', 'gzip')
      res.setHeader('Content-Length', gz.length)
      res.end(gz)
    })
  } else {
    res.setHeader('Content-Length', raw.size)
    body.pipe(res)
  }
})

await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${PORT}`

const browser = await chromium.launch({ args: ['--disk-cache-size=1', '--disable-cache'] })

async function freshPage() {
  const context = await browser.newContext({
    bypassCSP: false,
    // 禁缓存：每个上下文都不使用磁盘/内存缓存。
    serviceWorkers: 'block',
  })
  await context.setOffline(false)
  const page = await context.newPage()
  await page.route('**/*', async (route) => {
    const headers = { ...route.request().headers(), 'cache-control': 'no-cache', pragma: 'no-cache' }
    await route.continue({ headers })
  })
  return { context, page }
}

async function openVerify(page, id) {
  await page.goto(`${base}/script`, { waitUntil: 'networkidle' })
  await page.locator(`[data-testid="row-${id}"]`).waitFor()
  await page.locator(`[data-testid="open-verify-${id}"]`).click()
  await page.locator(`[data-testid="verify-modal-${id}"]`).waitFor()
}

async function rowText(page, module, id) {
  await page.goto(`${base}/${module}`, { waitUntil: 'networkidle' })
  return page.locator(`[data-testid="row-${id}"]`).innerText()
}

async function logs(page) {
  return page.evaluate(() =>
    JSON.parse(window.localStorage.getItem('script-guard-desk:verify-log') || '[]'),
  )
}

// ---- 场景一：两个真实摘要都一致（认可现行规则） ----
{
  console.log('场景一：双摘要均与当前文件一致，认可现行 SHA-384')
  const { context, page } = await freshPage()
  await openVerify(page, 24)
  await page.check(`[data-testid="rule-recognize-24"]`)
  await page.locator(`[data-testid="verify-action-24-确认标签"]`).click()
  await page.waitForFunction(
    () => (JSON.parse(localStorage.getItem('script-guard-desk:verify-log') || '[]')).length > 0,
  )
  const msg = await page.locator('[data-testid="verify-message"]').innerText()
  check('确认通过且提示发布物可用', /通过/.test(msg), msg)

  const scriptRow = await rowText(page, 'script', 24)
  check('脚本标签 #24 已确认', /已确认/.test(scriptRow), scriptRow)
  check('脚本标签 #24 可领取', /可领取/.test(scriptRow), scriptRow)

  // 历史与现行声明都一致时，资源哈希记录不应被封存。
  const hash25 = await rowText(page, 'hash', 25)
  check('一致的历史 SHA-256 不被标待复查', !/待复查/.test(hash25), hash25)

  // 接班人按原编号领取。
  await openVerify(page, 24)
  await page.locator(`[data-testid="verify-action-24-领取发布物"]`).click()
  await page.waitForFunction(
    () => (JSON.parse(localStorage.getItem('script-guard-desk:verify-log') || '[]')).some((l) => l.动作 === '领取发布物'),
  )
  const claimMsg = await page.locator('[data-testid="verify-message"]').innerText()
  check('领取成功且复核 SHA-384 相同', /已领取/.test(claimMsg), claimMsg)
  const after = await rowText(page, 'script', 24)
  check('领取后发布状态为已领取', /已领取/.test(after), after)

  const log = await logs(page)
  check('日志记录两次核验（确认+领取）', log.length === 2, `len=${log.length}`)
  check('规则模式在日志可查为 recognize', log[0].规则模式 === 'recognize')
  await context.close()
}

// ---- 场景二：新 SHA-384 真、旧 SHA-256 来自另一份同名文件（认可现行） ----
{
  console.log('场景二：历史 SHA-256 不一致，认可现行并封存待复查')
  const { context, page } = await freshPage()
  // 把 #25 历史声明改成档案版本摘要（模拟来自另一份同名文件）。
  await page.goto(`${base}/hash`, { waitUntil: 'networkidle' })
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('script-guard-desk:entries'))
    raw.hash.find((r) => r.id === 25).哈希数值 =
      'sha256-GW1yyARPaNgg5MxTzEWS1h+k2XTHQn0xm78oQ4EFeUo='
    localStorage.setItem('script-guard-desk:entries', JSON.stringify(raw))
  })

  await openVerify(page, 24)
  await page.check(`[data-testid="rule-recognize-24"]`)
  await page.locator(`[data-testid="verify-action-24-确认标签"]`).click()
  await page.waitForFunction(
    () => (JSON.parse(localStorage.getItem('script-guard-desk:verify-log') || '[]')).length > 0,
  )
  const msg = await page.locator('[data-testid="verify-message"]').innerText()
  check('确认通过但提示历史声明待复查', /通过/.test(msg) && /待复查/.test(msg), msg)

  const scriptRow = await rowText(page, 'script', 24)
  check('现行核验通过仍可领取', /已确认/.test(scriptRow) && /可领取/.test(scriptRow), scriptRow)

  const hash25 = await rowText(page, 'hash', 25)
  check('不一致历史声明 #25 封存待复查', /待复查/.test(hash25), hash25)

  const log = await logs(page)
  const bad = log[0].声明检查.find((c) => c.算法 === 'sha256')
  check('日志显示旧声明匹配=false', bad && bad.匹配 === false)
  check('日志不把旧声明显示为曾经匹配', log.every((l) => l.声明检查.filter((c) => !c.匹配).every((c) => c.匹配 === false)))
  // 不得拿同名另一版本（#26 档案）代为确认。
  const hash26 = await rowText(page, 'hash', 26)
  check('同名档案记录 #26 保持独立未被改动', !/待复查/.test(hash26) && /待确认|草稿/.test(hash26), hash26)
  await context.close()
}

// ---- 场景三：暂停规则，历史不一致时不可领取，纠偏补办后才开放 ----
{
  console.log('场景三：暂停规则阻断发布，资源哈希纠偏补办后恢复')
  const { context, page } = await freshPage()
  await page.goto(`${base}/hash`, { waitUntil: 'networkidle' })
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('script-guard-desk:entries'))
    raw.hash.find((r) => r.id === 25).哈希数值 =
      'sha256-GW1yyARPaNgg5MxTzEWS1h+k2XTHQn0xm78oQ4EFeUo='
    localStorage.setItem('script-guard-desk:entries', JSON.stringify(raw))
  })

  await openVerify(page, 24)
  await page.check(`[data-testid="rule-hold-24"]`)
  await page.locator(`[data-testid="verify-action-24-确认标签"]`).click()
  await page.waitForFunction(
    () => (JSON.parse(localStorage.getItem('script-guard-desk:verify-log') || '[]')).length > 0,
  )
  const msg = await page.locator('[data-testid="verify-message"]').innerText()
  check('暂停规则提示发布已暂停', /暂停/.test(msg), msg)
  const scriptRow = await rowText(page, 'script', 24)
  check('脚本标签 #24 状态为已暂停', /已暂停/.test(scriptRow), scriptRow)
  check('暂停时拿不到可发布结果', !/可领取|已领取/.test(scriptRow), scriptRow)

  // 在原标签按原编号尝试领取，应被拒绝。
  await openVerify(page, 24)
  await page.locator(`[data-testid="verify-action-24-领取发布物"]`).click()
  const claimMsg = await page.locator('[data-testid="verify-message"]').innerText()
  check('暂停态领取被拒绝', /暂停/.test(claimMsg), claimMsg)

  // 到资源哈希核对并纠偏：历史声明本就属于档案同名文件，改登记路径后补办确认。
  await page.goto(`${base}/hash`, { waitUntil: 'networkidle' })
  await page.locator(`[data-testid="open-verify-25"]`).click()
  await page.locator(`[data-testid="correct-path-25"]`).fill('/release/archive/relnote.txt')
  await page.locator(`[data-testid="correct-submit-25"]`).click()
  const correctMsg = await page.locator('[data-testid="verify-message"]').innerText()
  check('历史声明可更正登记路径', /更正/.test(correctMsg), correctMsg)
  await page.locator(`[data-testid="verify-action-25-补办确认"]`).click()
  await page.waitForFunction(
    () => (JSON.parse(localStorage.getItem('script-guard-desk:verify-log') || '[]')).some((l) => l.动作 === '补办确认'),
  )
  const fixed = await rowText(page, 'hash', 25)
  check('补办确认后历史声明已确认', /已确认/.test(fixed), fixed)

  // 回到脚本标签重新确认并领取。
  await openVerify(page, 24)
  await page.locator(`[data-testid="verify-action-24-确认标签"]`).click()
  await page.waitForTimeout(300)
  const recover = await rowText(page, 'script', 24)
  check('纠偏后脚本标签恢复可领取', /已确认/.test(recover) && /可领取/.test(recover), recover)
  await openVerify(page, 24)
  await page.locator(`[data-testid="verify-action-24-领取发布物"]`).click()
  await page.waitForFunction(
    () => (JSON.parse(localStorage.getItem('script-guard-desk:verify-log') || '[]')).filter((l) => l.动作 === '领取发布物').length > 0,
  )
  const finalMsg = await page.locator('[data-testid="verify-message"]').innerText()
  check('恢复后领取成功', /已领取/.test(finalMsg), finalMsg)
  await context.close()
}

// ---- 场景四：资源哈希页直接核验 + 同名档案版本独立 ----
{
  console.log('场景四：资源哈希页核验两种声明，档案版本记录独立')
  const { context, page } = await freshPage()
  await page.goto(`${base}/hash`, { waitUntil: 'networkidle' })
  await page.locator(`[data-testid="open-verify-24"]`).click()
  await page.locator(`[data-testid="verify-action-24-验证哈希"]`).click()
  await page.waitForFunction(
    () => (JSON.parse(localStorage.getItem('script-guard-desk:verify-log') || '[]')).length > 0,
  )
  const m1 = await page.locator('[data-testid="verify-message"]').innerText()
  check('现行 SHA-384 资源哈希核验通过', /一致/.test(m1), m1)
  const h24 = await rowText(page, 'hash', 24)
  check('资源哈希 #24 已确认', /已确认/.test(h24), h24)

  // 档案版本用它自己的真实 SHA-384（#27）核验，独立通过。
  await page.goto(`${base}/hash`, { waitUntil: 'networkidle' })
  await page.locator(`[data-testid="open-verify-27"]`).click()
  await page.locator(`[data-testid="verify-action-27-验证哈希"]`).click()
  await page.waitForFunction(
    () => (JSON.parse(localStorage.getItem('script-guard-desk:verify-log') || '[]')).length > 1,
  )
  const h27 = await rowText(page, 'hash', 27)
  check('同名档案版本 #27 独立核验通过', /已确认/.test(h27), h27)
  const log = await logs(page)
  check('两条资源路径各自留痕不串用', new Set(log.map((l) => l.资源路径)).size === 2)
  await context.close()
}

// ---- 场景五：真实发布页采用文件与哈希可查 ----
{
  console.log('场景五：真实发布页文件与资源哈希登记一致')
  const { context, page } = await freshPage()
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/release/relnote.txt')),
    page.goto(`${base}/release/relnote.txt`, { waitUntil: 'networkidle' }),
  ])
  check('发布页实际文件以 no-store 禁缓存返回', resp.headers()['cache-control'] === 'no-store')
  const body = await page.evaluate(() => document.body.innerText)
  check('发布页采用现行版内容', /current=true/.test(body), body)

  await page.goto(`${base}/hash`, { waitUntil: 'networkidle' })
  const h24 = await page.locator(`[data-testid="row-24"]`).innerText()
  const h25 = await page.locator(`[data-testid="row-25"]`).innerText()
  check('资源哈希可查回 SHA-384 现行声明', /sha384-FWUK/.test(h24), h24)
  check('资源哈希可查回 SHA-256 历史声明', /sha256-4SHH/.test(h25), h25)
  await context.close()
}

await browser.close()
server.close()

console.log(`\n结果：${passed} 通过，${failures.length} 失败`)
if (failures.length) {
  console.error(failures.join('\n'))
  process.exit(1)
}
