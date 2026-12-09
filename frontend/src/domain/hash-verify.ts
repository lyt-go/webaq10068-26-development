// 资源哈希核验：打开资源路径只读字节，逐条核对登记摘要；历史失败保持独立可查。
import { appendLog } from '@/data/verify-store'
import type { ActionResult, EntryRow } from '@/data/types'
import { type VerifyOutcome, actualDigests, fetchResource, parseSri } from './verify'

type Updater = (
  moduleKey: string,
  recordId: number,
  patch: Record<string, string | boolean>,
) => EntryRow | null

export async function verifyHashRow(row: EntryRow, updateRow: Updater): Promise<ActionResult> {
  const recordId = Number(row.id)
  const path = String(row['资源路径'] || '').trim()
  let outcome: VerifyOutcome
  try {
    const { bytes, byteLength } = await fetchResource(path)
    const parsed = parseSri(String(row['哈希数值'] || ''))
    if (!parsed) throw new Error('哈希数值应为 sha256- 或 sha384- 开头的 Base64 摘要')
    const actual = await actualDigests(bytes, [parsed.algorithm])
    const matched = parsed.digest === actual[parsed.algorithm]
    outcome = {
      ok: matched,
      message: matched ? '实际资源与登记摘要一致' : '实际资源与登记摘要不一致，该声明封存待复查',
      path,
      byteLength,
      actual,
      result: matched ? '通过' : '待复查',
      checks: [
        {
          来源: 'hash' as const,
          记录模块: 'hash',
          记录编号: recordId,
          算法: parsed.algorithm,
          登记摘要: parsed.digest,
          实际摘要: actual[parsed.algorithm],
          资源路径: path,
          匹配: matched,
        },
      ],
    }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '资源打开失败' }
  }

  const target = outcome.ok ? '已确认' : '待复查'
  updateRow('hash', recordId, {
    status: target,
    pending: !outcome.ok,
    abnormal: !outcome.ok,
    核验结果: outcome.result,
    核验时刻: new Date().toISOString(),
  })
  appendLog({
    时刻: new Date().toISOString(),
    模块: 'hash',
    记录编号: recordId,
    动作: row.status === '待复查' ? '补办确认' : '验证哈希',
    资源路径: outcome.path,
    字节数: outcome.byteLength,
    声明检查: outcome.checks,
    结果: outcome.result,
    说明: outcome.message,
  })
  return { ok: outcome.ok, message: outcome.message }
}

// 纠偏入口：把待复查声明改登记到真正吻合的那份同名文件（或修正摘要），随后补办确认。
export function correctHashPath(
  row: EntryRow,
  newPath: string,
  updateRow: Updater,
): ActionResult {
  if (row.status !== '待复查') {
    return { ok: false, message: '只有待复查的历史声明可以更正登记' }
  }
  const path = newPath.trim()
  if (!path.startsWith('/')) return { ok: false, message: '资源路径应为 / 开头的自有静态路径' }
  updateRow('hash', Number(row.id), { 资源路径: path, 核验结果: '', 核验时刻: '' })
  return { ok: true, message: `资源路径已更正为 ${path}，请执行补办确认重新核验` }
}
