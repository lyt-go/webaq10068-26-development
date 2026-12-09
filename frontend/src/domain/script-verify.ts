// 脚本标签核验：从标签来源打开实际资源，比对标签哈希与资源哈希登记。
import { getRule, appendLog } from '@/data/verify-store'
import type { ActionResult, EntryRow } from '@/data/types'
import {
  type ClaimCheck,
  type RuleMode,
  type VerifyOutcome,
  actualDigests,
  fetchResource,
  parseSri,
} from './verify'

type Updater = (
  moduleKey: string,
  recordId: number,
  patch: Record<string, string | boolean>,
) => EntryRow | null
type HashFinder = (path: string) => EntryRow[]

function stampPatch(result: string, publish?: string): Record<string, string> {
  const patch: Record<string, string> = {
    核验结果: result,
    核验时刻: new Date().toISOString(),
  }
  if (publish !== undefined) patch.发布状态 = publish
  return patch
}

async function evaluate(
  row: EntryRow,
  findHashRows: HashFinder,
): Promise<{ outcome: VerifyOutcome; hashRows: EntryRow[]; mode: RuleMode }> {
  const path = String(row['标签来源'] || '').trim()
  if (!path) throw new Error('标签来源为空，无法打开实际资源')
  const { bytes, byteLength } = await fetchResource(path)

  const tagClaim = parseSri(String(row['哈希校验'] || ''))
  const hashRows = findHashRows(path)
  const claims: { row?: EntryRow; parsed: NonNullable<ReturnType<typeof parseSri>>; source: 'script' | 'hash' }[] = []
  if (tagClaim) claims.push({ parsed: tagClaim, source: 'script' })
  for (const hashRow of hashRows) {
    const parsed = parseSri(String(hashRow['哈希数值'] || ''))
    if (parsed) claims.push({ row: hashRow, parsed, source: 'hash' })
  }
  if (!claims.length) throw new Error('没有可识别的 sha256/sha384 登记摘要')

  const actual = await actualDigests(bytes, claims.map((item) => item.parsed.algorithm))
  const checks: ClaimCheck[] = claims.map((item) => ({
    来源: item.source,
    记录模块: item.source === 'script' ? 'script' : 'hash',
    记录编号: item.source === 'script' ? Number(row.id) : Number(item.row!.id),
    算法: item.parsed.algorithm,
    登记摘要: item.parsed.digest,
    实际摘要: actual[item.parsed.algorithm] ?? '',
    资源路径: path,
    匹配: item.parsed.digest === actual[item.parsed.algorithm],
  }))

  const tagCheck = checks.find((item) => item.来源 === 'script')
  const currentBad = checks.some((item) => item.算法 === 'sha384' && !item.匹配)
  const historicalBad = checks.some((item) => item.算法 === 'sha256' && !item.匹配)
  const failed = !tagCheck?.匹配 || currentBad
  const result = failed ? '失败' : historicalBad ? '待复查' : '通过'
  const ok = !failed
  const message = failed
    ? '现行 SHA-384 核验未通过，发布物不可用'
    : historicalBad
      ? '现行 SHA-384 核验通过；历史 SHA-256 声明不一致，已封存待复查'
      : '实际资源与登记摘要全部一致，发布物可用'
  return {
    outcome: { ok, message, path, byteLength, actual, checks, result },
    hashRows,
    mode: getRule(Number(row.id)),
  }
}

export async function confirmScript(
  row: EntryRow,
  updateRow: Updater,
  findHashRows: HashFinder,
): Promise<ActionResult> {
  const recordId = Number(row.id)
  let evaluation: Awaited<ReturnType<typeof evaluate>>
  try {
    evaluation = await evaluate(row, findHashRows)
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '资源打开失败' }
  }
  const { outcome, mode, hashRows } = evaluation

  // 规则模式：recognize（默认）认可现行 SHA-384 结果；hold 暂停发布直到历史声明纠偏。
  const holdRelease = !outcome.ok || (mode === 'hold' && outcome.result === '待复查')
  const target = holdRelease ? (outcome.ok ? '已暂停' : '待确认') : '已确认'
  const publish = outcome.ok ? (holdRelease ? '已暂停' : '可领取') : '不可用'
  updateRow('script', recordId, {
    status: target,
    pending: target !== '已确认',
    ...stampPatch(outcome.result, publish),
  })

  // 不一致的历史声明只能封存待复查；它不会被显示为曾经匹配，也不拿同名另一版本代为确认。
  for (const check of outcome.checks) {
    if (!check.匹配) {
      const targetRow = hashRows.find((item) => Number(item.id) === check.记录编号)
      if (targetRow && targetRow.status !== '待复查') {
        updateRow('hash', check.记录编号, {
          status: '待复查',
          pending: true,
          abnormal: true,
          ...stampPatch('待复查'),
        })
      }
    }
  }

  appendLog({
    时刻: new Date().toISOString(),
    模块: 'script',
    记录编号: recordId,
    动作: '确认标签',
    资源路径: outcome.path,
    字节数: outcome.byteLength,
    声明检查: outcome.checks,
    规则模式: mode,
    结果: holdRelease ? (outcome.ok ? '待复查' : '失败') : outcome.result,
    说明: holdRelease
      ? mode === 'hold' && outcome.ok
        ? '暂停规则生效：历史 SHA-256 声明纠偏前不开放发布'
        : outcome.message
      : outcome.message,
  })

  return holdRelease
    ? {
        ok: false,
        message:
          mode === 'hold' && outcome.ok
            ? `发布已暂停（规则：暂停）。${outcome.message}`
            : `确认未通过。${outcome.message}`,
      }
    : { ok: true, message: `确认标签通过：${outcome.message}` }
}

// 接班人按原编号领取可发布结果：领取的发布文件必须就是本次核验过 SHA-384 的那份内容。
export async function claimScript(
  row: EntryRow,
  findHashRows: HashFinder,
): Promise<ActionResult & { path?: string; sha384?: string }> {
  const recordId = Number(row.id)
  if (row.status === '已暂停') {
    return {
      ok: false,
      message: '该笔发布处于暂停状态：请先到资源哈希核对历史声明并补办确认',
    }
  }
  if (row.status !== '已确认' || row['发布状态'] !== '可领取') {
    return { ok: false, message: '当前没有可领取的发布结果，请先完成确认标签核验' }
  }
  const path = String(row['标签来源'] || '').trim()
  let bytes: Uint8Array
  let byteLength = 0
  try {
    const resource = await fetchResource(path)
    bytes = resource.bytes
    byteLength = resource.byteLength
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '资源打开失败' }
  }
  const actual = await actualDigests(bytes, ['sha384'])
  const tag = parseSri(String(row['哈希校验'] || ''))
  const same = tag?.algorithm === 'sha384' && tag.digest === actual.sha384
  if (!same) {
    appendLog({
      时刻: new Date().toISOString(),
      模块: 'script',
      记录编号: recordId,
      动作: '领取发布物',
      资源路径: path,
      字节数: byteLength,
      声明检查: [
        {
          来源: 'script',
          记录模块: 'script',
          记录编号: recordId,
          算法: 'sha384',
          登记摘要: tag?.digest ?? '',
          实际摘要: actual.sha384,
          资源路径: path,
          匹配: false,
        },
      ],
      结果: '失败',
      说明: '领取时复核发现实际文件与本次核验的 SHA-384 不一致，拒绝发放',
    })
    return { ok: false, message: '领取复核失败：实际文件与本次核验的 SHA-384 内容不同' }
  }
  appendLog({
    时刻: new Date().toISOString(),
    模块: 'script',
    记录编号: recordId,
    动作: '领取发布物',
    资源路径: path,
    字节数: byteLength,
    声明检查: [
      {
        来源: 'script',
        记录模块: 'script',
        记录编号: recordId,
        算法: 'sha384',
        登记摘要: tag!.digest,
        实际摘要: actual.sha384,
        资源路径: path,
        匹配: true,
      },
    ],
    结果: '通过',
    说明: '领取复核通过，取得的发布文件与本次核验的 SHA-384 实际内容相同',
  })
  return { ok: true, message: `已领取发布文件：${path}`, path, sha384: actual.sha384 }
}
