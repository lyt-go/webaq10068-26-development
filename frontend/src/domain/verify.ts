// 自有发布资料核验：从脚本标签打开实际资源，只读字节计算摘要，与登记值逐一比对。
// 不执行文件内容，只用 fetch 取字节后交给 Web Crypto 做 SHA-256 / SHA-384 摘要。

export type RuleMode = 'recognize' | 'hold'

export type ClaimCheck = {
  来源: 'script' | 'hash'
  记录模块: string
  记录编号: number
  算法: string
  登记摘要: string
  实际摘要: string
  资源路径: string
  匹配: boolean
}

export type VerifyLog = {
  时刻: string
  模块: 'script' | 'hash'
  记录编号: number
  动作: string
  资源路径: string
  字节数: number
  声明检查: ClaimCheck[]
  规则模式?: RuleMode
  结果: '通过' | '待复查' | '失败'
  说明: string
}

export type VerifyOutcome = {
  ok: boolean
  message: string
  path: string
  byteLength: number
  actual: Record<string, string>
  checks: ClaimCheck[]
  result: VerifyLog['结果']
}

const SUPPORTED = new Set(['sha256', 'sha384', 'sha512'])

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

async function digest(algorithm: string, data: Uint8Array): Promise<string> {
  const name = algorithm === 'sha256' ? 'SHA-256' : algorithm === 'sha384' ? 'SHA-384' : 'SHA-512'
  return toBase64(await crypto.subtle.digest(name, data as unknown as BufferSource))
}

// 禁缓存打开实际资源：cache: 'no-store' 保证读到的是线上当前字节，而不是浏览器旧副本。
export async function fetchResource(path: string): Promise<{ bytes: Uint8Array; byteLength: number }> {
  const response = await fetch(path, { cache: 'no-store', credentials: 'omit', redirect: 'follow' })
  if (!response.ok) {
    throw new Error(`资源 ${path} 打开失败：HTTP ${response.status}`)
  }
  const buffer = await response.arrayBuffer()
  return { bytes: new Uint8Array(buffer), byteLength: buffer.byteLength }
}

// 解析 sha256-xxxx / sha384-xxxx 形式的登记摘要。
export function parseSri(value: string): { algorithm: string; digest: string } | null {
  const text = value.trim()
  const cut = text.indexOf('-')
  if (cut <= 0) return null
  const algorithm = text.slice(0, cut).toLowerCase()
  if (!SUPPORTED.has(algorithm)) return null
  return { algorithm, digest: text.slice(cut + 1).trim() }
}

// 对同一份实际字节，计算所有相关算法的真实摘要。
export async function actualDigests(
  bytes: Uint8Array,
  algorithms: string[],
): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  for (const algorithm of new Set(algorithms.map((item) => item.toLowerCase()))) {
    if (SUPPORTED.has(algorithm)) {
      result[algorithm] = await digest(algorithm, bytes)
    }
  }
  return result
}
