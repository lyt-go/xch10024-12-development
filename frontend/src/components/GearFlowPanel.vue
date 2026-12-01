<template>
  <section class="gf-panel" data-testid="gear-flow-panel" aria-label="器材转借与归还">
    <header class="gf-head">
      <div>
        <h3 class="gf-title">器材转借与归还 · 柜台核对</h3>
        <p class="gf-sub">
          按器材编号核对编号与校准，串联「原领用 → 转借 → 归还 → 最后归还结果」。
          柜台接收实物前，归还申请不会让器材变成可领；一笔归还只开一张归还凭据。
        </p>
      </div>
      <div class="gf-head-actions">
        <button class="btn ghost" type="button" data-testid="gear-load-conflict" @click="loadConflictScene">
          载入 T8 冲突现场
        </button>
        <button class="btn ghost" type="button" data-testid="gear-reset-scenario" @click="resetScene">
          重置 T8 剧情
        </button>
      </div>
    </header>

    <form class="gf-search" @submit.prevent="searchSerial">
      <input
        v-model="serialInput"
        class="gf-search-input"
        data-testid="gear-serial-search"
        placeholder="输入器材编号查询，例如 T8"
        aria-label="器材编号查询"
      />
      <button class="btn primary" type="submit" data-testid="gear-trace-btn">按编号核对关联记录</button>
      <div class="gf-chips" aria-label="器材列表">
        <button
          v-for="item in data.assets"
          :key="item.serial"
          type="button"
          class="gf-chip"
          :class="{ active: item.serial === activeSerial }"
          :data-testid="`gear-chip-${item.serial}`"
          @click="pickSerial(item.serial)"
        >
          {{ item.serial }} · {{ item.stateText.split('（')[0] }}
        </button>
      </div>
    </form>

    <div v-if="feedback" class="gf-feedback" :class="feedback.ok ? 'ok' : 'err'" data-testid="gear-feedback" role="status">
      {{ feedback.text }}
    </div>

    <div v-if="trace" class="gf-detail" :data-testid="`gear-detail-${activeSerial}`">
      <!-- 器材状态卡 -->
      <article class="gf-asset-card" :data-state="asset?.stockState ?? 'unknown'" data-testid="gear-asset-card">
        <div class="gf-asset-head">
          <div class="gf-serial-wrap">
            <span class="gf-serial" data-testid="gear-serial">{{ activeSerial }}</span>
            <span class="gf-badge" :class="badgeClass" data-testid="gear-stock-badge">{{ asset?.stateText ?? '未登记' }}</span>
          </div>
          <div class="gf-asset-actions">
            <button class="btn" type="button" data-testid="gear-action-register" @click="openModal('register')">
              登记 / 核对器材
            </button>
            <button class="btn primary" type="button" data-testid="gear-action-loan" @click="openLoanModal">
              领用器材 · 开领用凭据
            </button>
            <button class="btn" type="button" data-testid="gear-action-transfer-request" @click="openTransferModal">
              发起转借申请
            </button>
            <button class="btn" type="button" data-testid="gear-action-return-request" @click="openReturnModal">
              发出归还请求
            </button>
            <button
              v-if="asset?.stockState === 'recheck-needed'"
              class="btn primary gf-recheck-btn"
              type="button"
              data-testid="gear-action-recheck"
              @click="openRecheckModal"
            >
              重新核对电量 / 校准
            </button>
          </div>
        </div>
        <dl class="gf-meta">
          <div><dt>器材编号</dt><dd data-testid="gear-meta-serial">{{ asset?.serial ?? activeSerial }}</dd></div>
          <div><dt>校准时刻</dt><dd data-testid="gear-meta-calibrated">{{ asset?.calibratedAt || '—' }}</dd></div>
          <div><dt>电量记录</dt><dd data-testid="gear-meta-battery">{{ batteryText }}</dd></div>
          <div><dt>当前责任人</dt><dd data-testid="gear-meta-holder">{{ asset?.holder ?? '在库 / 柜台' }}</dd></div>
          <div><dt>所属班组</dt><dd>{{ asset?.team ?? '—' }}</dd></div>
        </dl>
        <p v-if="issueBlockReason" class="gf-block" data-testid="gear-issue-block">⚠ {{ issueBlockReason }}</p>
      </article>

      <!-- 归还归属说明：由谁完成 + 未办结转借给哪里继续核对 -->
      <article class="gf-ownership" data-testid="gear-ownership">
        <h4>同一次核对 · T8 的归还归属</h4>
        <p class="gf-ownership-headline" data-testid="gear-ownership-headline">{{ ownership.headline }}</p>
        <ul class="gf-ownership-facts">
          <li>
            原领用：
            <strong data-testid="gear-origin-loan">
              {{ originLoan ? `${originLoan.person}（凭据 ${originLoan.receiptNo}，${formatTime(originLoan.issuedAt)}）` : '暂无领用记录' }}
            </strong>
          </li>
          <li>
            当前归还请求：
            <strong data-testid="gear-current-return">
              {{ ownership.lastReturn ? `${ownership.lastReturn.id} · ${ownership.lastReturn.status} · 办理人 ${ownership.lastReturn.handler}（${ownership.lastReturn.handlerRole}）` : '暂无归还请求' }}
            </strong>
          </li>
          <li v-if="ownership.completedBy">
            最后归还完成人：
            <strong class="gf-ok-text" data-testid="gear-completed-by">
              {{ ownership.completedBy }} · 归还凭据 {{ ownership.receiptNo }}
            </strong>
          </li>
          <li v-if="ownership.effectiveTransfer">
            已生效转借：
            <strong data-testid="gear-effective-transfer">
              {{ ownership.effectiveTransfer.id }}（{{ ownership.effectiveTransfer.fromPerson }} → {{ ownership.effectiveTransfer.toPerson }}，交接点「{{ ownership.effectiveTransfer.handoverPoint }}」）
            </strong>
          </li>
          <li v-if="ownership.continueCheck" class="gf-continue">
            <span data-testid="gear-continue-check-text">{{ ownership.continueCheck.text }}</span>
            <button
              class="link"
              type="button"
              :data-testid="`continue-check-${ownership.unfinishedTransfer?.id}`"
              @click="focusTransfer(ownership.continueCheck.transferId)"
            >
              前往转借记录继续核对 →
            </button>
          </li>
        </ul>
      </article>

      <div class="gf-records-grid">
        <!-- 领用记录 -->
        <section class="gf-record-col" data-testid="gear-loan-list">
          <h4>原领用 / 领用凭据（{{ trace.loans.length }}）</h4>
          <p v-if="!trace.loans.length" class="gf-empty">暂无领用记录</p>
          <article v-for="loan in trace.loans" :key="loan.id" class="gf-record" :data-testid="`loan-record-${loan.id}`">
            <div class="gf-record-top">
              <strong>{{ loan.id }}</strong>
              <span class="gf-tag" :class="loan.status === '已归还' ? 'tag-ok' : 'tag-warn'">{{ loan.status }}</span>
            </div>
            <p>{{ loan.person }} 领用 · 凭据 <b>{{ loan.receiptNo }}</b></p>
            <p class="gf-muted">{{ formatTime(loan.issuedAt) }}{{ loan.handoverPoint ? ` · 交接点「${loan.handoverPoint}」` : '' }}</p>
            <p v-if="loan.returnId" class="gf-muted">已随归还 {{ loan.returnId }} 关闭</p>
          </article>
        </section>

        <!-- 转借记录 -->
        <section class="gf-record-col" data-testid="gear-transfer-list">
          <h4>转借记录（{{ trace.transfers.length }}）</h4>
          <p v-if="!trace.transfers.length" class="gf-empty">暂无转借申请，可发起临时转借</p>
          <article
            v-for="transfer in trace.transfers"
            :id="`transfer-${transfer.id}`"
            :key="transfer.id"
            class="gf-record"
            :class="{ 'gf-flash': highlightTransfer === transfer.id }"
            :data-testid="`transfer-record-${transfer.id}`"
            :data-status="transfer.status"
          >
            <div class="gf-record-top">
              <strong>{{ transfer.id }}</strong>
              <span class="gf-tag" :class="transferTagClass(transfer.status)">{{ transfer.status }}</span>
            </div>
            <p>{{ transfer.fromPerson }} → {{ transfer.toPerson }} · 交接点「{{ transfer.handoverPoint }}」</p>
            <p class="gf-muted">申请于 {{ formatTime(transfer.requestedAt) }}</p>
            <p v-if="transfer.confirmedAt" class="gf-muted">确认于 {{ formatTime(transfer.confirmedAt) }}（办理：{{ transfer.actor }}）</p>
            <p v-if="transfer.ineffectiveReason" class="gf-reason" data-testid="transfer-ineffective-reason">{{ transfer.ineffectiveReason }}</p>
            <div v-if="transfer.status === '申请中'" class="gf-row-actions">
              <button
                class="btn primary"
                type="button"
                :data-testid="`confirm-transfer-${transfer.id}`"
                @click="confirmTransfer(transfer)"
              >
                确认转借（{{ transfer.toPerson }} 到交接点）
              </button>
            </div>
          </article>
        </section>

        <!-- 归还记录 -->
        <section class="gf-record-col gf-return-col" data-testid="gear-return-list">
          <h4>归还请求 / 柜台接办 / 办结凭据（{{ trace.returns.length }}）</h4>
          <p v-if="!trace.returns.length" class="gf-empty">暂无归还请求；甲可从班次交接列表页或本页发出</p>
          <article v-for="ret in trace.returns" :key="ret.id" class="gf-record gf-return-record" :data-testid="`return-record-${ret.id}`" :data-status="ret.status">
            <div class="gf-record-top">
              <strong>{{ ret.id }}</strong>
              <span class="gf-tag" :class="returnTagClass(ret.status)">{{ ret.status }}</span>
            </div>
            <p>
              申请人 <b>{{ ret.requester }}</b> · 当前办理人 <b :data-testid="`return-handler-${ret.id}`">{{ ret.handler }}（{{ ret.handlerRole }}）</b>
            </p>
            <p class="gf-muted">
              来源：{{ ret.source === 'shift' ? '班次交接列表页' : '随行器材页' }}
              <template v-if="ret.shiftRef"> · 班次交接 {{ ret.shiftRef }}</template>
              <template v-if="ret.handoverPoint"> · 交接点「{{ ret.handoverPoint }}」</template>
            </p>
            <p class="gf-muted">登记于 {{ formatTime(ret.createdAt) }}</p>
            <p v-if="ret.receivedAt" class="gf-muted">
              柜台 {{ ret.acceptedBy }} 实际接收：{{ formatTime(ret.receivedAt) }} · 电量 {{ batteryLabel(ret.batteryBars) }}
            </p>

            <!-- 待接件：柜台接收 -->
            <div v-if="ret.status === '待接件'" class="gf-row-actions">
              <button class="btn primary" type="button" :data-testid="`receive-return-${ret.id}`" @click="openReceiveModal(ret)">
                柜台接收实物并核对电量
              </button>
              <button
                v-if="canTakeover(ret)"
                class="btn"
                type="button"
                :data-testid="`takeover-return-${ret.id}`"
                @click="takeoverReturn(ret)"
              >
                {{ ownership.effectiveTransfer?.toPerson }} 接手这笔归还
              </button>
            </div>

            <!-- 已接办：沿原请求办结，归属人分别可办 -->
            <div v-else-if="ret.status === '已接办'" class="gf-row-actions gf-complete-actions">
              <button
                v-for="actorOption in completeActors(ret)"
                :key="actorOption.actor"
                class="btn"
                :class="{ primary: actorOption.actor === ret.handler }"
                type="button"
                :data-testid="`complete-return-${ret.id}`"
                :data-actor="actorOption.actor"
                @click="completeReturn(ret, actorOption.actor)"
              >
                {{ actorOption.label }}办结
              </button>
              <button
                v-if="canTakeover(ret)"
                class="btn ghost"
                type="button"
                :data-testid="`takeover-return-${ret.id}`"
                @click="takeoverReturn(ret)"
              >
                {{ ownership.effectiveTransfer?.toPerson }} 先接手
              </button>
            </div>

            <!-- 已办结：唯一归还凭据 -->
            <div v-else-if="ret.status === '已办结'" class="gf-receipt" data-testid="return-receipt">
              <p class="gf-receipt-title">归还凭据 {{ ret.receiptNo }}</p>
              <p>器材编号：{{ ret.serial }} ｜ 完成人：<b data-testid="return-completed-by">{{ ret.completedBy }}</b> ｜ 办结时间：{{ formatTime(ret.completedAt) }}</p>
              <p class="gf-muted">沿原请求 {{ ret.id }} 办理；本笔归还仅此一张凭据，不会向两人重复开具。</p>
              <p v-if="ret.recheckRequired" class="gf-reason">回库时{{ batteryLabel(ret.batteryBars) }}，已转重新核对；合格前不可再次领用。</p>
            </div>

            <!-- 处理日志 -->
            <details class="gf-events">
              <summary>处理记录（{{ ret.events.length }}）</summary>
              <ul>
                <li v-for="(ev, idx) in ret.events" :key="idx">
                  <span class="gf-muted">{{ formatTime(ev.at) }} · {{ ev.type }}{{ ev.actor ? ` · ${ev.actor}` : '' }}</span>
                  <span>{{ ev.detail }}</span>
                </li>
              </ul>
            </details>
          </article>
        </section>

        <!-- 重新核对记录 -->
        <section class="gf-record-col" data-testid="gear-recheck-list">
          <h4>重新核对记录（{{ trace.rechecks.length }}）</h4>
          <p v-if="!trace.rechecks.length" class="gf-empty">电量一格回库后，在此重新核对合格</p>
          <article v-for="rc in trace.rechecks" :key="rc.id" class="gf-record" :data-testid="`recheck-record-${rc.id}`">
            <div class="gf-record-top">
              <strong>{{ rc.id }}</strong>
              <span class="gf-tag" :class="rc.result === '合格' ? 'tag-ok' : 'tag-danger'">{{ rc.result }}</span>
            </div>
            <p>{{ rc.checker }} · {{ batteryLabel(rc.batteryBars) }} · 校准{{ rc.calibrationOk ? '合格' : '不合格' }}</p>
            <p class="gf-muted">{{ formatTime(rc.checkedAt) }}</p>
            <p v-if="rc.note" class="gf-muted">{{ rc.note }}</p>
          </article>
        </section>
      </div>

      <!-- 编号关联时间线 -->
      <section class="gf-timeline-wrap" data-testid="gear-trace-timeline">
        <h4>用器材编号查到的完整关联：原领用 · 转借 · 最后归还结果</h4>
        <ol class="gf-timeline">
          <li
            v-for="(node, idx) in trace.timeline"
            :key="idx"
            class="gf-timeline-node"
            :class="`tone-${node.tone ?? 'muted'}`"
            :data-testid="`trace-node-${node.kind}`"
          >
            <span class="gf-timeline-dot"></span>
            <div class="gf-timeline-body">
              <p class="gf-timeline-label">{{ node.label }}</p>
              <p class="gf-timeline-detail">{{ node.detail }}</p>
              <p class="gf-muted">{{ formatTime(node.at) }}{{ node.actor ? ` · ${node.actor}` : '' }}{{ node.refId ? ` · ${node.refId}` : '' }}</p>
            </div>
          </li>
        </ol>
        <p v-if="!trace.timeline.length" class="gf-empty">该编号还没有关联记录。</p>
      </section>
    </div>

    <div v-else class="gf-empty gf-not-found" data-testid="gear-not-found">
      未找到器材 {{ activeSerial }} 的关联记录，可先「登记 / 核对器材」。
    </div>

    <!-- 通用表单弹窗 -->
    <div v-if="modal" class="modal-backdrop" data-testid="gear-modal-backdrop" @click.self="closeModal">
      <form class="modal gf-modal" @submit.prevent="submitModal">
        <h3>{{ modalTitle }}</h3>
        <template v-if="modal === 'register'">
          <label class="create-field"><span>器材编号</span><input v-model="form.serial" data-testid="gf-form-serial" required /></label>
          <label class="create-field"><span>校准时刻</span><input v-model="form.calibratedAt" data-testid="gf-form-calibrated" placeholder="例如 2026-11-25 10:20" /></label>
          <label class="create-field"><span>电量格数</span>
            <select v-model="form.bars" data-testid="gf-form-battery">
              <option v-for="n in 5" :key="n" :value="String(n)">{{ n }} 格{{ n === 1 ? '（只剩一格）' : '' }}</option>
            </select>
          </label>
          <label class="create-field"><span>校准核对</span>
            <select v-model="form.calibrationOk" data-testid="gf-form-calibration">
              <option value="合格">合格</option>
              <option value="不合格">不合格</option>
            </select>
          </label>
        </template>

        <template v-else-if="modal === 'loan'">
          <label class="create-field"><span>器材编号</span><input v-model="form.serial" data-testid="gf-form-loan-serial" required /></label>
          <label class="create-field"><span>领用人员（领用人 / 下一班负责人）</span><input v-model="form.person" data-testid="gf-form-loan-person" required placeholder="例如 甲 / 丙" /></label>
          <label class="create-field"><span>班组</span><input v-model="form.team" data-testid="gf-form-loan-team" placeholder="例如 勘探一班" /></label>
        </template>

        <template v-else-if="modal === 'transfer'">
          <label class="create-field"><span>器材编号</span><input v-model="form.serial" data-testid="gf-form-transfer-serial" required /></label>
          <label class="create-field"><span>转借人（原持有人）</span><input v-model="form.from" data-testid="gf-form-transfer-from" required /></label>
          <label class="create-field"><span>接收人（转借对象）</span><input v-model="form.to" data-testid="gf-form-transfer-to" required placeholder="例如 乙" /></label>
          <label class="create-field"><span>交接地点（交接点）</span><input v-model="form.point" data-testid="gf-form-transfer-point" required placeholder="例如 北坡交接点" /></label>
          <p class="gf-form-hint">提交后生成「转借申请」；乙到交接点后在转借记录上点「确认转借」。</p>
        </template>

        <template v-else-if="modal === 'return'">
          <label class="create-field"><span>器材编号</span><input v-model="form.serial" data-testid="gf-form-return-serial" required /></label>
          <label class="create-field"><span>归还申请人</span><input v-model="form.requester" data-testid="gf-form-return-requester" required placeholder="通常为原领用人 甲" /></label>
          <p class="gf-form-hint">也可以在「班次交接」列表页从对应班次直接发出归还请求；同一笔归还沿原请求办理，不重复开单。</p>
        </template>

        <template v-else-if="modal === 'receive'">
          <p class="gf-form-hint">归还请求 {{ targetId }}：柜台实际收下 {{ form.serial }} 实物，并核对回库电量。</p>
          <label class="create-field"><span>柜台办理人</span><input v-model="form.agent" data-testid="gf-form-receive-agent" /></label>
          <label class="create-field"><span>回库电量（格）</span>
            <select v-model="form.bars" data-testid="gf-form-receive-battery">
              <option v-for="n in 5" :key="n" :value="String(n)">{{ n }} 格{{ n === 1 ? '（只剩一格：归还可成功，但需重新核对）' : '' }}</option>
            </select>
          </label>
          <label class="create-field"><span>校准情况核对</span>
            <select v-model="form.calibrationOk" data-testid="gf-form-receive-calibration">
              <option value="合格">合格</option>
              <option value="不合格">不合格</option>
            </select>
          </label>
        </template>

        <template v-else-if="modal === 'recheck'">
          <p class="gf-form-hint">对 {{ activeSerial }} 重新核对电量与校准；结论合格后才可以给另一班开具领用凭据。</p>
          <label class="create-field"><span>核对人</span><input v-model="form.checker" data-testid="gf-form-recheck-checker" /></label>
          <label class="create-field"><span>核对后电量（格）</span>
            <select v-model="form.bars" data-testid="gf-form-recheck-battery">
              <option v-for="n in 5" :key="n" :value="String(n)">{{ n }} 格</option>
            </select>
          </label>
          <label class="create-field"><span>校准核对</span>
            <select v-model="form.calibrationOk" data-testid="gf-form-recheck-calibration">
              <option value="合格">合格</option>
              <option value="不合格">不合格</option>
            </select>
          </label>
          <label class="create-field"><span>核对结论</span>
            <select v-model="form.result" data-testid="gf-form-recheck-result">
              <option value="合格">合格（可再次领用）</option>
              <option value="不合格">不合格（仍不可领用）</option>
            </select>
          </label>
          <label class="create-field"><span>备注</span><input v-model="form.note" data-testid="gf-form-recheck-note" placeholder="例如：已充电 / 已重新校准" /></label>
        </template>

        <div class="page-actions">
          <button class="btn" type="button" data-testid="gf-modal-cancel" @click="closeModal">取消</button>
          <button class="btn primary" type="submit" data-testid="gf-modal-submit">确认提交</button>
        </div>
      </form>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { gearFlowApi } from '@/api/gear-flow-service'
import {
  batteryLabel,
  formatDateTime,
  type GearFlowData,
  type OpOutcome,
  type OwnershipInfo,
  type ReturnRecord,
  type TraceResult,
  type TransferRecord,
} from '@/domain/gear-flow'

type ModalKind = 'register' | 'loan' | 'transfer' | 'return' | 'receive' | 'recheck'

const route = useRoute()
const router = useRouter()

const data = ref<GearFlowData>(gearFlowApi.state())
const serialInput = ref(String(route.query.serial ?? 'T8'))
const activeSerial = ref(String(route.query.serial ?? 'T8'))
const feedback = ref<{ ok: boolean; text: string; code?: string } | null>(null)
const modal = ref<ModalKind | null>(null)
const targetId = ref('')
const form = ref<Record<string, string>>({})
const highlightTransfer = ref('')

function formatTime(value?: string | null): string {
  return formatDateTime(value)
}

function transferTagClass(status: TransferRecord['status']): string {
  if (status === '已生效') return 'tag-ok'
  if (status === '未生效' || status === '已取消') return 'tag-danger'
  return 'tag-warn'
}

function returnTagClass(status: ReturnRecord['status']): string {
  if (status === '已办结') return 'tag-ok'
  if (status === '已接办') return 'tag-warn'
  return 'tag-warn'
}

function todayText(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function reload() {
  data.value = gearFlowApi.state()
}

function showOutcome(outcome: OpOutcome) {
  feedback.value = { ok: outcome.ok, text: outcome.message, code: outcome.code }
  // 直接用本次流转后的状态刷新视图，保证同编号下记录列表也会重算。
  data.value = outcome.data
}

const trace = computed<TraceResult | null>(() => {
  // 显式依赖 data：任何动作后 showOutcome/reload 都会替换 data，
  // 而服务层缓存本身不是响应式的，必须靠 data 版本变化驱动追溯结果重算。
  void data.value
  if (!activeSerial.value) return null
  return gearFlowApi.trace(activeSerial.value)
})

const asset = computed(() => trace.value?.asset)
const EMPTY_OWNERSHIP: OwnershipInfo = { serial: 'T8', handler: null, headline: '' }
const ownership = computed<OwnershipInfo>(() => trace.value?.ownership ?? EMPTY_OWNERSHIP)
const originLoan = computed(() => trace.value?.loans[0])

const batteryText = computed(() => batteryLabel(asset.value?.batteryBars ?? null))

const badgeClass = computed(() => {
  switch (asset.value?.stockState) {
    case 'in-stock':
      return 'badge-ok'
    case 'recheck-needed':
      return 'badge-danger'
    case 'return-pending':
    case 'counter-received':
      return 'badge-warn'
    default:
      return 'badge-muted'
  }
})

const issueBlockReason = computed(() => {
  const result = trace.value
  if (!result?.asset) return ''
  const openReturn = result.returns.find((r) => r.status === '待接件' || r.status === '已接办')
  if (openReturn) {
    return openReturn.status === '待接件'
      ? `归还请求 ${openReturn.id} 尚待柜台接件，接收实物前 ${activeSerial.value} 在库存中仍为在外、不可领。`
      : `归还请求 ${openReturn.id} 已由柜台接办，办结并开具凭据前不可再次领用。`
  }
  if (result.asset.qualified === false) {
    return `T8 回库电量只剩一格 / 核对不合格，重新核对合格前不能给下一班开领用凭据。`
  }
  const activeLoan = result.loans.filter((l) => l.status === '已领用').slice(-1)[0]
  if (activeLoan) return `T8 仍由 ${activeLoan.person} 领用（凭据 ${activeLoan.receiptNo}），需先完成归还。`
  return ''
})

function pickSerial(serial: string) {
  serialInput.value = serial
  searchSerial()
}

function searchSerial() {
  const serial = serialInput.value.trim()
  if (!serial) return
  activeSerial.value = serial
  feedback.value = null
  void router.replace({ path: '/gear', query: { serial } })
}

watch(
  () => route.query.serial,
  (value) => {
    if (typeof value === 'string' && value && value !== activeSerial.value) {
      serialInput.value = value
      activeSerial.value = value
    }
  },
)

const modalTitle = computed(() => {
  switch (modal.value) {
    case 'register':
      return '登记 / 核对随行器材'
    case 'loan':
      return '领用器材并开具领用凭据'
    case 'transfer':
      return '发起临时转借申请'
    case 'return':
      return '发出器材归还请求'
    case 'receive':
      return '柜台接收实物 · 回库电量核对'
    case 'recheck':
      return '重新核对电量与校准'
    default:
      return ''
  }
})

function openModal(kind: ModalKind) {
  feedback.value = null
  if (kind === 'register') {
    form.value = { serial: activeSerial.value, calibratedAt: asset.value?.calibratedAt || todayText(), bars: String(asset.value?.batteryBars ?? 3), calibrationOk: '合格' }
  } else if (kind === 'loan') {
    form.value = { serial: activeSerial.value, person: '甲', team: asset.value?.team ?? '勘探一班' }
  } else if (kind === 'transfer') {
    const activeLoan = trace.value?.loans.filter((l) => l.status === '已领用').slice(-1)[0]
    form.value = {
      serial: activeSerial.value,
      from: asset.value?.holder ?? activeLoan?.person ?? '甲',
      to: '乙',
      point: trace.value?.handovers[0]?.handoverPoint ?? '北坡交接点',
      team: asset.value?.team ?? '勘探一班',
    }
  } else if (kind === 'return') {
    form.value = { serial: activeSerial.value, requester: ownership.value?.handler ?? asset.value?.holder ?? '甲' }
  }
  modal.value = kind
}

function openLoanModal() {
  openModal('loan')
}
function openTransferModal() {
  openModal('transfer')
}
function openReturnModal() {
  openModal('return')
}
function openRecheckModal() {
  form.value = { checker: '柜台核对员', bars: '4', calibrationOk: '合格', result: '合格', note: '' }
  modal.value = 'recheck'
}
function openReceiveModal(ret: ReturnRecord) {
  targetId.value = ret.id
  form.value = {
    serial: ret.serial,
    agent: '柜台',
    bars: String(ret.batteryBars ?? asset.value?.batteryBars ?? 3),
    calibrationOk: ret.calibrationOk === false ? '不合格' : '合格',
  }
  modal.value = 'receive'
}

function closeModal() {
  modal.value = null
  targetId.value = ''
}

function submitModal() {
  const f = form.value
  let outcome: OpOutcome | null = null
  switch (modal.value) {
    case 'register':
      outcome = gearFlowApi.registerAsset({
        serial: f.serial,
        calibratedAt: f.calibratedAt,
        batteryBars: Number(f.bars),
        calibrationOk: f.calibrationOk === '合格',
      })
      break
    case 'loan':
      outcome = gearFlowApi.issueLoan({ serial: f.serial, person: f.person, team: f.team })
      if (f.serial.trim() && f.serial.trim() !== activeSerial.value) {
        activeSerial.value = f.serial.trim()
        serialInput.value = f.serial.trim()
        void router.replace({ path: '/gear', query: { serial: f.serial.trim() } })
      }
      break
    case 'transfer':
      outcome = gearFlowApi.requestTransfer({
        serial: f.serial,
        fromPerson: f.from,
        toPerson: f.to,
        handoverPoint: f.point,
        team: f.team,
      })
      break
    case 'return':
      outcome = gearFlowApi.requestReturn({ serial: f.serial, requester: f.requester, source: 'gear' })
      break
    case 'receive':
      outcome = gearFlowApi.receiveReturn({
        returnId: targetId.value,
        counterAgent: f.agent,
        batteryBars: Number(f.bars),
        calibrationOk: f.calibrationOk === '合格',
      })
      break
    case 'recheck':
      outcome = gearFlowApi.recheckGear({
        serial: activeSerial.value,
        checker: f.checker,
        batteryBars: Number(f.bars),
        calibrationOk: f.calibrationOk === '合格',
        result: f.result === '不合格' ? '不合格' : '合格',
        note: f.note,
      })
      break
  }
  if (outcome) {
    showOutcome(outcome)
    // 无论成功还是业务拦截，都关闭弹窗；结果统一由页面反馈条与记录状态呈现，
    // 避免弹窗遮罩挡住后续操作（例如电量门禁拦截后去做重新核对）。
    closeModal()
  }
}

function confirmTransfer(transfer: TransferRecord) {
  showOutcome(gearFlowApi.confirmTransfer({ transferId: transfer.id }))
}

function canTakeover(ret: ReturnRecord): boolean {
  const effective = ownership.value?.effectiveTransfer
  return ret.status === '待接件' && !!effective && ret.handler !== effective.toPerson
}

function takeoverReturn(ret: ReturnRecord) {
  const actor = ownership.value?.effectiveTransfer?.toPerson ?? '乙'
  showOutcome(gearFlowApi.takeoverReturn({ returnId: ret.id, actor }))
}

interface ActorOption {
  actor: string
  label: string
}

function completeActors(ret: ReturnRecord): ActorOption[] {
  const options: ActorOption[] = []
  const push = (actor: string, label: string) => {
    if (actor && !options.some((o) => o.actor === actor)) options.push({ actor, label })
  }
  push(ret.requester, `${ret.requester}（原领用人）`)
  if (ret.handler !== ret.requester) push(ret.handler, `${ret.handler}（${ret.handlerRole}）`)
  const effective = ownership.value?.effectiveTransfer
  if (effective && effective.toPerson !== ret.requester) {
    push(effective.toPerson, `${effective.toPerson}（转借接收人）`)
  }
  return options
}

function completeReturn(ret: ReturnRecord, actor: string) {
  showOutcome(gearFlowApi.completeReturn({ returnId: ret.id, actor }))
}

function focusTransfer(transferId: string) {
  highlightTransfer.value = transferId
  const el = document.getElementById(`transfer-${transferId}`)
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  window.setTimeout(() => {
    if (highlightTransfer.value === transferId) highlightTransfer.value = ''
  }, 2400)
}

function loadConflictScene() {
  gearFlowApi.loadConflictScenario()
  serialInput.value = 'T8'
  activeSerial.value = 'T8'
  void router.replace({ path: '/gear', query: { serial: 'T8' } })
  reload()
  feedback.value = { ok: true, text: '已载入 T8 冲突现场：甲已领用 T8，转借申请 TR-T8-1 待确认，甲从班次交接页发出的归还 RT-T8-1 已登记、柜台尚未接收。可分别验证「柜台先接办→甲办结、转借未生效」与「先确认转借→乙接手办结」两条分支（重置剧情后重走）。' }
}

function resetScene() {
  gearFlowApi.reset()
  serialInput.value = 'T8'
  activeSerial.value = 'T8'
  void router.replace({ path: '/gear', query: { serial: 'T8' } })
  reload()
  feedback.value = { ok: true, text: '已重置为基础剧情：甲原领用 T8（凭据 LY-T8-001），班次交接 SH-T8-1（甲→乙，北坡交接点）已登记。可按「发起转借申请 → 班次页发出归还请求 → 确认转借」推进。' }
}
</script>

<style scoped>
.gf-panel {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 18px;
  margin: 18px 0 22px;
  box-shadow: 0 6px 22px rgb(23 60 50 / 6%);
}
.gf-head { display: flex; justify-content: space-between; gap: 14px; align-items: flex-start; flex-wrap: wrap; }
.gf-title { margin: 0; font-size: 19px; color: #173c32; }
.gf-sub { margin: 6px 0 0; font-size: 13px; color: var(--muted); line-height: 1.7; max-width: 760px; }
.gf-head-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.gf-search { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 16px 0 12px; }
.gf-search-input { flex: 1 1 260px; min-width: 220px; border: 1px solid #9eafa4; border-radius: 8px; padding: 10px 12px; font: inherit; }
.gf-chips { display: flex; gap: 6px; flex-wrap: wrap; flex-basis: 100%; }
.gf-chip { border: 1px solid var(--border); background: #f4f7f4; border-radius: 999px; padding: 4px 12px; font-size: 12px; cursor: pointer; color: #344e40; }
.gf-chip.active { background: #175849; border-color: #175849; color: #fff; font-weight: 700; }
.gf-feedback { border-radius: 10px; padding: 10px 14px; font-size: 13px; line-height: 1.7; margin: 10px 0; border: 1px solid; }
.gf-feedback.ok { background: #eaf5ee; border-color: #b7dcc4; color: #1c5e3a; }
.gf-feedback.err { background: #fdecea; border-color: #f3c2bd; color: #b42318; }
.gf-detail { display: flex; flex-direction: column; gap: 14px; }
.gf-asset-card { border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; background: linear-gradient(180deg, #fbfdfb, #f4f8f4); }
.gf-asset-card[data-state='recheck-needed'] { border-color: #e6b45c; background: #fffaf0; }
.gf-asset-card[data-state='return-pending'],
.gf-asset-card[data-state='counter-received'] { border-color: #d8b26a; background: #fffdf6; }
.gf-asset-card[data-state='in-stock'] { border-color: #a9d3b8; }
.gf-asset-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; flex-wrap: wrap; }
.gf-serial-wrap { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.gf-serial { font: 700 24px/1.2 'IBM Plex Mono', monospace; color: #173c32; letter-spacing: 0.02em; }
.gf-badge { font-size: 12px; border-radius: 999px; padding: 3px 10px; white-space: nowrap; }
.badge-ok { background: #dcf2e4; color: #1c6b41; }
.badge-warn { background: #fbecc9; color: #8a5a12; }
.badge-danger { background: #fbe0dc; color: #a5281b; }
.badge-muted { background: #e7ece8; color: #50665e; }
.gf-asset-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.gf-recheck-btn { border-color: #b45309; background: #b45309; }
.gf-meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px 18px; margin: 12px 0 0; }
.gf-meta div { min-width: 0; }
.gf-meta dt { font-size: 12px; color: var(--muted); }
.gf-meta dd { margin: 2px 0 0; font-size: 14px; font-weight: 600; color: #192e27; word-break: break-all; }
.gf-block { margin: 10px 0 0; font-size: 13px; color: #8a5a12; background: #fdf3e0; border: 1px dashed #d8b26a; border-radius: 8px; padding: 8px 10px; line-height: 1.6; }
.gf-ownership { border: 1px solid #cfe0d6; background: #f1f7f3; border-radius: 12px; padding: 14px 16px; }
.gf-ownership h4 { margin: 0 0 8px; font-size: 15px; color: #173c32; }
.gf-ownership-headline { margin: 0 0 8px; font-size: 14px; font-weight: 700; color: #1d4d3c; line-height: 1.7; }
.gf-ownership-facts { margin: 0; padding-left: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; font-size: 13px; line-height: 1.7; }
.gf-ownership-facts li { display: flex; gap: 6px; flex-wrap: wrap; }
.gf-ok-text { color: #1c6b41; }
.gf-continue { flex-direction: column; align-items: flex-start; gap: 4px; background: #fff; border: 1px dashed #9fc3ae; border-radius: 8px; padding: 8px 10px; }
.gf-records-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; align-items: start; }
.gf-record-col { background: #fafcfb; border: 1px solid var(--border); border-radius: 12px; padding: 12px; min-width: 0; }
.gf-record-col h4 { margin: 0 0 10px; font-size: 14px; color: #344e40; }
.gf-record { background: #fff; border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; margin-bottom: 10px; font-size: 13px; line-height: 1.65; }
.gf-record.gf-flash { outline: 3px solid #ab6e29; outline-offset: 2px; }
.gf-record[data-status='未生效'] { border-color: #e3b3ad; background: #fdf6f5; }
.gf-record[data-status='已办结'] { border-color: #a9d3b8; background: #f6fbf8; }
.gf-record-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 4px; }
.gf-record-top strong { font-family: 'IBM Plex Mono', monospace; font-size: 12.5px; color: #173c32; word-break: break-all; }
.gf-tag { font-size: 11.5px; border-radius: 999px; padding: 2px 9px; white-space: nowrap; background: #e7ece8; color: #50665e; }
.tag-ok { background: #dcf2e4; color: #1c6b41; }
.tag-warn { background: #fbecc9; color: #8a5a12; }
.tag-danger { background: #fbe0dc; color: #a5281b; }
.gf-muted { color: var(--muted); font-size: 12px; margin: 2px 0; }
.gf-reason { color: #a5281b; background: #fdecea; border-radius: 8px; padding: 6px 8px; font-size: 12px; margin: 6px 0 0; }
.gf-row-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.gf-complete-actions .btn { font-size: 12.5px; padding: 6px 10px; }
.gf-receipt { margin-top: 8px; border: 1.5px solid #2f8f5b; background: #f0f9f3; border-radius: 10px; padding: 10px 12px; }
.gf-receipt-title { font-weight: 800; color: #1c6b41; margin: 0 0 4px; letter-spacing: 0.02em; }
.gf-events { margin-top: 8px; font-size: 12px; }
.gf-events summary { cursor: pointer; color: var(--muted); }
.gf-events ul { margin: 6px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
.gf-events li { display: flex; flex-direction: column; }
.gf-timeline-wrap { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
.gf-timeline-wrap h4 { margin: 0 0 12px; font-size: 15px; color: #173c32; }
.gf-timeline { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0; }
.gf-timeline-node { position: relative; display: flex; gap: 12px; padding: 0 0 16px 4px; }
.gf-timeline-node::before { content: ''; position: absolute; left: 9px; top: 18px; bottom: -2px; width: 2px; background: #d5e0d9; }
.gf-timeline-node:last-child::before { display: none; }
.gf-timeline-dot { width: 12px; height: 12px; border-radius: 50%; margin-top: 4px; flex: 0 0 12px; background: #94a3b8; border: 2px solid #fff; box-shadow: 0 0 0 2px #cbd5e1; z-index: 1; }
.tone-ok .gf-timeline-dot { background: #22a06b; box-shadow: 0 0 0 2px #b7e0c8; }
.tone-warn .gf-timeline-dot { background: #d99a2b; box-shadow: 0 0 0 2px #f0d9a8; }
.tone-danger .gf-timeline-dot { background: #d2483a; box-shadow: 0 0 0 2px #f0c2bc; }
.gf-timeline-body { min-width: 0; }
.gf-timeline-label { margin: 0; font-weight: 700; font-size: 13.5px; color: #192e27; }
.gf-timeline-detail { margin: 2px 0; font-size: 13px; line-height: 1.65; color: #33473f; }
.gf-empty { color: var(--muted); font-size: 13px; margin: 6px 0; }
.gf-not-found { padding: 24px; text-align: center; }
.gf-modal { width: min(560px, 100%); }
.gf-form-hint { font-size: 12.5px; color: var(--muted); background: #f4f7f4; border-radius: 8px; padding: 8px 10px; line-height: 1.6; margin: 0 0 10px; }
select { width: 100%; box-sizing: border-box; border: 1px solid #9eafa4; border-radius: 6px; padding: 8px; font: inherit; background: #fff; }
@media (max-width: 720px) {
  .gf-panel { padding: 12px; }
  .gf-asset-actions .btn { flex: 1 1 auto; }
}
</style>
