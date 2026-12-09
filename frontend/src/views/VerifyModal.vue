<template>
  <div class="modal-backdrop" :data-testid="`verify-modal-${row.id}`">
    <div class="modal verify-modal">
      <h3>核验{{ meta.entity }} #{{ row.id }}</h3>

      <section class="verify-block">
        <h4>实际资源</h4>
        <p class="verify-path">
          <a :href="String(row[pathField])" target="_blank" rel="noopener"
            :data-testid="`verify-resource-${row.id}`">{{ String(row[pathField]) }}</a>
          <span class="verify-hint">禁缓存打开 · 只读字节 · 不执行文件</span>
        </p>
        <div v-if="meta.verify?.rule_modes" class="rule-row">
          <span>生效规则：</span>
          <label>
            <input type="radio" value="recognize" v-model="mode"
              :data-testid="`rule-recognize-${row.id}`" @change="saveMode" />
            认可现行 SHA-384，历史不一致仅封存待复查
          </label>
          <label>
            <input type="radio" value="hold" v-model="mode"
              :data-testid="`rule-hold-${row.id}`" @change="saveMode" />
            暂停发布，历史声明纠偏后才开放
          </label>
        </div>
      </section>

      <section class="verify-block">
        <h4>声明比对</h4>
        <p v-if="!logs.length" class="verify-hint">尚未核验。执行动作时会打开实际资源并逐条比对登记摘要。</p>
        <article v-for="(log, logIndex) in [...logs].reverse()" :key="logIndex" class="verify-log"
          :data-testid="`verify-log-${row.id}-${logIndex}`" :data-result="log.结果">
          <header class="verify-log-head">
            <strong>{{ log.动作 }}</strong>
            <span class="verify-tag" :class="`tag-${log.结果}`">{{ log.结果 }}</span>
            <span v-if="log.规则模式" class="verify-hint">
              规则：{{ log.规则模式 === 'hold' ? '暂停' : '认可现行' }}
            </span>
            <span class="verify-hint">{{ formatTime(log.时刻) }} · {{ log.字节数 }} B</span>
          </header>
          <table class="data-table verify-table">
            <thead>
              <tr><th>来源</th><th>算法</th><th>登记摘要</th><th>实际摘要</th><th>结论</th></tr>
            </thead>
            <tbody>
              <tr v-for="(check, checkIndex) in log.声明检查" :key="checkIndex"
                :data-testid="`verify-check-${row.id}-${checkIndex}`" :data-match="String(check.匹配)">
                <td>{{ check.来源 === 'script' ? '脚本标签' : '资源哈希' }} #{{ check.记录编号 }}</td>
                <td>{{ check.算法 }}</td>
                <td class="digest">{{ check.登记摘要 }}</td>
                <td class="digest">{{ check.实际摘要 }}</td>
                <td :class="check.匹配 ? 'match-ok' : 'match-bad'">
                  {{ check.匹配 ? '一致' : '不一致·待复查' }}
                </td>
              </tr>
            </tbody>
          </table>
          <p class="verify-note">{{ log.说明 }}</p>
        </article>
      </section>

      <section v-if="meta.key === 'hash' && row.status === '待复查'" class="verify-block">
        <h4>历史声明纠偏</h4>
        <form class="correct-form" @submit.prevent="submitCorrect">
          <input v-model="correctPath" :data-testid="`correct-path-${row.id}`"
            placeholder="改登记到真正吻合的同名文件路径，如 /release/archive/relnote.txt" />
          <button class="btn" type="submit" :data-testid="`correct-submit-${row.id}`">更正登记</button>
        </form>
      </section>

      <footer class="modal-actions">
        <button class="btn" type="button" data-testid="verify-close" @click="$emit('close')">关闭</button>
        <button v-for="action in meta.actions.filter((item) => verifyActions.includes(item))"
          :key="action" class="btn primary" type="button" :disabled="running"
          :data-testid="`verify-action-${row.id}-${action}`" @click="submit(action)">
          {{ running ? '核验中…' : action }}
        </button>
      </footer>
      <p v-if="message" class="error-text" data-testid="verify-message">{{ message }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'

import { correctHashEntry, runVerifyAction } from '@/api/verify-actions'
import { getRule, logsOf, setRule } from '@/data/verify-store'
import type { EntryRow, ModuleMeta } from '@/data/types'

const props = defineProps<{ row: EntryRow; meta: ModuleMeta }>()
const emit = defineEmits<{ (event: 'close'): void; (event: 'changed'): void }>()

const pathField = props.meta.verify!.path_field
const verifyActions =
  props.meta.key === 'script'
    ? ['确认标签', '领取发布物']
    : ['验证哈希', '补办确认']
const mode = ref(getRule(Number(props.row.id)))
const correctPath = ref(String(props.row['资源路径'] ?? ''))
const running = ref(false)
const message = ref('')
const logs = ref(logsOf(props.meta.key, Number(props.row.id)))

function saveMode() {
  setRule(Number(props.row.id), mode.value)
}

function formatTime(value: string): string {
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

async function submit(action: string) {
  running.value = true
  message.value = ''
  try {
    const result = await runVerifyAction(props.meta.key, Number(props.row.id), action)
    message.value = result.message
    if (result.ok) emit('changed')
    logs.value = logsOf(props.meta.key, Number(props.row.id))
  } catch (error) {
    message.value = error instanceof Error ? error.message : '核验失败'
  } finally {
    running.value = false
  }
}

async function submitCorrect() {
  const result = await correctHashEntry(Number(props.row.id), correctPath.value)
  message.value = result.message
  if (result.ok) emit('changed')
}
</script>
