import type { EntryRow } from '@/data/types'
import { listRows } from '@/data/local-store'
import { MODULES, moduleMeta } from '@/data/modules'

// 各模块共用的草稿/待确认/已确认/已撤回状态机。
const STATUS_ORDER = ['草稿', '待确认', '已确认', '已撤回']

type DomainApi = {
  validate(values: Record<string, string>): string[]
  actionTarget(action: string): string | undefined
  domainSnapshot(rows: EntryRow[]): unknown
  detectAnomalies?(rows: EntryRow[]): { rowId: number; message: string }[]
}

function requiredOnly(meta: (typeof MODULES)[number]) {
  return (values: Record<string, string>) =>
    meta.fields.slice(0, 3).filter((field) => !values[field]?.trim())
}

function snapshot(meta: (typeof MODULES)[number], rows: EntryRow[]) {
  return {
    module: meta.key,
    entity: meta.entity,
    artifact: `${meta.entity}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

// 默认领域：只校验前三个必填字段、按 modules.ts 的动作表流转。
function defaultDomain(key: string): DomainApi {
  const meta = moduleMeta(key)
  return {
    validate: requiredOnly(meta),
    actionTarget: (action) => meta.actionTargets[action],
    domainSnapshot: (rows) => snapshot(meta, rows),
  }
}

const HASH_ALGORITHMS = ['sha256', 'sha384', 'sha512', 'md5']

// 脚本标签：保留标签来源与哈希校验格式的领域校验。
const scriptDomain: DomainApi = {
  validate(values) {
    const meta = moduleMeta('script')
    const missing = requiredOnly(meta)(values)
    const warnings: string[] = []
    const source = (values['标签来源'] || '').trim()
    if (
      source &&
      !/^https?:\/\//.test(source) &&
      !source.startsWith('/') &&
      !source.startsWith('self') &&
      !source.startsWith('unsafe-inline') &&
      !source.startsWith('nonce-')
    ) {
      warnings.push('标签来源应为URL、/path、self、unsafe-inline或nonce-xxx')
    }
    const hash = (values['哈希校验'] || '').trim()
    const parts = hash.split('-')
    if (hash && parts.length >= 2) {
      const algo = parts[0].toLowerCase()
      if (HASH_ALGORITHMS.includes(algo)) {
        if (!/^[A-Za-z0-9+/=]+$/.test(parts.slice(1).join('-'))) {
          warnings.push('哈希值包含非Base64字符')
        }
      } else if (!hash.startsWith('nonce-') && hash.startsWith('sha')) {
        warnings.push(`哈希算法应为${HASH_ALGORITHMS.join(',')}`)
      }
    }
    const docId = (values['稿件标识'] || '').trim()
    if (docId && !/^SCPT-\d{4}$/.test(docId)) {
      warnings.push('稿件标识格式应为SCPT-XXXX')
    }
    if (docId && listRows('script').some((row) => row['稿件标识'] === docId)) {
      warnings.push(`稿件标识 ${docId} 已被使用`)
    }
    return missing.length ? missing : warnings
  },
  actionTarget: (action) => moduleMeta('script').actionTargets[action],
  domainSnapshot: (rows) => snapshot(moduleMeta('script'), rows),
  detectAnomalies(rows) {
    return rows
      .filter((row) => String(row['标签来源']).trim() === 'unsafe-inline')
      .map((row) => ({ rowId: Number(row.id), message: '脚本使用unsafe-inline，存在XSS风险' }))
  },
}

const DOMAINS: Record<string, DomainApi> = { script: scriptDomain }

export function domainFor(key: string): DomainApi {
  return DOMAINS[key] ?? defaultDomain(key)
}
