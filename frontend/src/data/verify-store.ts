// 核验记录与核验规则的本地持久化（与业务登记分开存放，互不覆盖）。
import type { VerifyLog, RuleMode } from '@/domain/verify'

const LOG_KEY = 'script-guard-desk:verify-log'
const RULE_KEY = 'script-guard-desk:verify-rule'

function read<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined' || !window.localStorage) return fallback
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(key, JSON.stringify(value))
  }
}

export function loadLogs(): VerifyLog[] {
  return read<VerifyLog[]>(LOG_KEY, [])
}

export function appendLog(entry: VerifyLog): VerifyLog[] {
  const logs = loadLogs()
  const next = [...logs, entry]
  write(LOG_KEY, next)
  return next
}

export function logsOf(moduleKey: string, recordId: number): VerifyLog[] {
  return loadLogs().filter((log) => log.模块 === moduleKey && log.记录编号 === recordId)
}

export function lastLog(moduleKey: string, recordId: number): VerifyLog | undefined {
  const hits = logsOf(moduleKey, recordId)
  return hits[hits.length - 1]
}

// 默认规则：认可现行 SHA-384 核验，历史声明不一致只封存待复查，不挡当前发布。
export function getRule(recordId: number): RuleMode {
  return read<Record<string, RuleMode>>(RULE_KEY, {})[String(recordId)] ?? 'recognize'
}

export function setRule(recordId: number, mode: RuleMode): void {
  const map = read<Record<string, RuleMode>>(RULE_KEY, {})
  map[String(recordId)] = mode
  write(RULE_KEY, map)
}
