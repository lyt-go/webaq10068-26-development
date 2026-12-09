// 核验动作编排：仅由核验弹窗按需加载，不进入首屏可搜索路径的 JS 预算。
import { listRows, updateRow } from '@/data/local-store'
import type { ActionResult, EntryRow } from '@/data/types'
import { claimScript, confirmScript } from '@/domain/script-verify'
import { correctHashPath, verifyHashRow } from '@/domain/hash-verify'

export const VERIFY_ACTIONS: Record<string, string[]> = {
  script: ['确认标签', '领取发布物'],
  hash: ['验证哈希', '补办确认'],
}

function findRow(key: string, id: number): EntryRow | undefined {
  return listRows(key).find((item) => Number(item.id) === id)
}

export async function runVerifyAction(
  key: string,
  id: number,
  action: string,
): Promise<ActionResult> {
  const row = findRow(key, id)
  if (!row) return { ok: false, message: `没有找到编号为 ${id} 的记录` }

  if (key === 'script' && action === '确认标签') {
    return confirmScript(row, updateRow, (path) =>
      listRows('hash').filter((item) => String(item['资源路径'] || '') === path),
    )
  }
  if (key === 'script' && action === '领取发布物') {
    const result = await claimScript(row, (path) =>
      listRows('hash').filter((item) => String(item['资源路径'] || '') === path),
    )
    if (result.ok) updateRow('script', id, { 发布状态: '已领取' })
    return result
  }
  if (key === 'hash' && (action === '验证哈希' || action === '补办确认')) {
    return verifyHashRow(row, updateRow)
  }
  return { ok: false, message: `记录没有登记「${action}」这个核验动作` }
}

// 待复查的历史声明纠偏：更正登记的资源路径，再由补办确认重新核验。
export async function correctHashEntry(id: number, newPath: string): Promise<ActionResult> {
  const row = findRow('hash', id)
  if (!row) return { ok: false, message: `没有找到编号为 ${id} 的资源哈希记录` }
  return correctHashPath(row, newPath, updateRow)
}
