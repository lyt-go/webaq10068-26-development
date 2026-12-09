import { MODULES } from './modules'
import type { EntryRow } from './types'

// 自有发布资料：两份同名不同版本的普通文本样例，只在核验时只读字节，不执行。
export const CURRENT_PATH = '/release/relnote.txt'
export const ARCHIVE_PATH = '/release/archive/relnote.txt'
export const CURRENT_SHA256 = 'sha256-4SHHnR2XwFwgM9DPXSzCpaz14pZ1yMxZZbZ2W2W4Gtc='
export const CURRENT_SHA384 = 'sha384-FWUKXxYGAJhSFjydUa1Xp675dT5KkgIEhG97MFbbVvtF7rP2opc4DRFVpTCirmTK'
export const ARCHIVE_SHA256 = 'sha256-GW1yyARPaNgg5MxTzEWS1h+k2XTHQn0xm78oQ4EFeUo='
export const ARCHIVE_SHA384 = 'sha384-lRIuB8cn7Kx3Eb2E/mT8NrYUPz11zdpAyWkm9xfa77YkZzncESt/FO5k03eSqoKr'

const STATUSES = ['草稿', '待确认', '已确认', '已撤回']

// 每个模块 23 条原登记，18 个模块共 414 条；另加脚本标签 2 条、资源哈希 4 条核验登记，合计 420 条。
const GENERIC_PER_MODULE = 23

function genericRow(moduleKey: string, fields: string[], index: number): EntryRow {
  const status = STATUSES[index % STATUSES.length]
  const row: EntryRow = {
    id: index + 1,
    status,
    pending: status === '草稿' || status === '待确认',
    abnormal: status === '已撤回',
  }
  for (const field of fields) {
    if (field === '核验结果' || field === '核验时刻' || field === '发布状态') {
      row[field] = ''
    } else if (field === '登记日期') {
      row[field] = '2026-09-01'
    } else {
      row[field] = `${field}样例${index + 1}`
    }
  }
  void moduleKey
  return row
}

function focusRow(
  id: number,
  fields: string[],
  values: Record<string, string>,
  status = '待确认',
): EntryRow {
  const row: EntryRow = { id, status, pending: status !== '已确认', abnormal: false }
  for (const field of fields) row[field] = values[field] ?? ''
  return row
}

function buildSeed(): Record<string, EntryRow[]> {
  const seed: Record<string, EntryRow[]> = {}
  for (const meta of MODULES) {
    seed[meta.key] = Array.from({ length: GENERIC_PER_MODULE }, (_, index) =>
      genericRow(meta.key, meta.fields, index),
    )
  }

  const scriptFields = MODULES.find((item) => item.key === 'script')!.fields
  seed.script.push(
    focusRow(24, scriptFields, {
      标签来源: CURRENT_PATH,
      脚本摘要: '现行发布稿 relnote.txt',
      哈希校验: CURRENT_SHA384,
      核验结果: '',
      核验时刻: '',
      发布状态: '未领取',
      稿件标识: 'SCPT-2026',
      经手编辑: '值班人',
      登记日期: '2026-12-09',
      备注: '自有发布资料·现行版，确认前须核验实际资源',
    }),
    focusRow(25, scriptFields, {
      标签来源: ARCHIVE_PATH,
      脚本摘要: '同名另一版本 relnote.txt（档案）',
      哈希校验: ARCHIVE_SHA384,
      核验结果: '',
      核验时刻: '',
      发布状态: '未领取',
      稿件标识: 'SCPT-2027',
      经手编辑: '值班人',
      登记日期: '2026-12-09',
      备注: '同名另一版本，独立记录与独立核验',
    }),
  )

  const hashFields = MODULES.find((item) => item.key === 'hash')!.fields
  seed.hash.push(
    focusRow(24, hashFields, {
      资源路径: CURRENT_PATH,
      算法名称: 'sha384',
      哈希数值: CURRENT_SHA384,
      核验结果: '',
      核验时刻: '',
      稿件标识: 'HASH-2026',
      经手编辑: '值班人',
      登记日期: '2026-12-09',
      备注: '现行发布要求 SHA-384 登记',
    }),
    focusRow(25, hashFields, {
      资源路径: CURRENT_PATH,
      算法名称: 'sha256',
      哈希数值: CURRENT_SHA256,
      核验结果: '',
      核验时刻: '',
      稿件标识: 'HASH-2025',
      经手编辑: '前任值班',
      登记日期: '2026-09-01',
      备注: '旧任务留下的 SHA-256 历史声明',
    }),
    focusRow(26, hashFields, {
      资源路径: ARCHIVE_PATH,
      算法名称: 'sha256',
      哈希数值: ARCHIVE_SHA256,
      核验结果: '',
      核验时刻: '',
      稿件标识: 'HASH-2025-A',
      经手编辑: '前任值班',
      登记日期: '2026-09-01',
      备注: '同名档案版本的历史声明，与现行记录独立',
    }),
    focusRow(27, hashFields, {
      资源路径: ARCHIVE_PATH,
      算法名称: 'sha384',
      哈希数值: ARCHIVE_SHA384,
      核验结果: '',
      核验时刻: '',
      稿件标识: 'HASH-2026-A',
      经手编辑: '值班人',
      登记日期: '2026-12-09',
      备注: '同名档案版本的 SHA-384 登记，与现行记录独立',
    }),
  )

  return seed
}

// 示例数据：首次打开时播种，之后浏览器里的改动优先，重置才会回到这份。
export const SEED_ROWS: Record<string, EntryRow[]> = buildSeed()
