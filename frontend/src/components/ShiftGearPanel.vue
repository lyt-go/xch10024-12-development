<template>
  <section class="sg-panel" data-testid="shift-gear-panel" aria-label="班次交接器材归还核对">
    <header class="sg-head">
      <div>
        <h3 class="sg-title">班次交接 · 随行器材归还核对</h3>
        <p class="sg-sub">
          从班次交接列表直接为关联器材发出归还请求；确认交接、接替班次开始不会关闭器材归还——
          仍在外的 T8 会一直列在这里，并可跳回随行器材页沿原请求办理。
        </p>
      </div>
    </header>

    <div v-if="feedback" class="sg-feedback" :class="feedback.ok ? 'ok' : 'err'" data-testid="shift-gear-feedback" role="status">
      {{ feedback.text }}
    </div>

    <article
      v-for="handover in data.handovers"
      :key="handover.id"
      class="sg-handover"
      :data-testid="`shift-handover-${handover.id}`"
      :data-status="handover.status"
    >
      <div class="sg-handover-head">
        <div>
          <strong class="sg-handover-id">{{ handover.id }}</strong>
          <span class="sg-tag" :class="handover.status === '已确认' ? 'tag-ok' : 'tag-warn'" data-testid="shift-handover-status">
            {{ handover.status }}<template v-if="handover.status === '已确认'"> · 接替班次已开始</template>
          </span>
        </div>
        <button
          class="btn"
          type="button"
          :data-testid="`shift-confirm-handover-${handover.id}`"
          @click="confirmHandover(handover.id)"
        >
          {{ handover.status === '已确认' ? '已确认交接（再次确认）' : '确认班次交接' }}
        </button>
      </div>
      <dl class="sg-meta">
        <div><dt>出发人员</dt><dd data-testid="shift-from-person">{{ handover.fromPerson }}</dd></div>
        <div><dt>接替人员</dt><dd data-testid="shift-to-person">{{ handover.toPerson }}</dd></div>
        <div><dt>交接地点</dt><dd>{{ handover.handoverPoint }}</dd></div>
        <div><dt>班组</dt><dd>{{ handover.team ?? '—' }}</dd></div>
      </dl>

      <div class="sg-gear-links">
        <div v-for="serial in handover.serials" :key="serial" class="sg-gear-link" :data-testid="`shift-gear-link-${serial}`">
          <div class="sg-gear-info">
            <span class="sg-serial">{{ serial }}</span>
            <span class="sg-state" :data-state="stateOf(serial).state" :data-testid="`shift-gear-state-${serial}`">
              {{ stateOf(serial).text }}
            </span>
            <span class="sg-owner" v-if="ownershipOfSerial(serial).handler">
              归还归属：{{ ownershipOfSerial(serial).handler }}（{{ ownershipOfSerial(serial).handlerRole ?? '—' }}）
            </span>
          </div>
          <div class="sg-gear-actions">
            <button
              v-if="!openReturnOf(serial)"
              class="btn primary"
              type="button"
              :data-testid="`shift-return-${serial}`"
              @click="requestReturnFromShift(handover, serial)"
            >
              {{ handover.fromPerson }} 发出归还请求（{{ serial }}）
            </button>
            <span v-else class="sg-existing-return" :data-testid="`shift-existing-return-${serial}`">
              已有归还请求 {{ openReturnOf(serial)!.id }}（{{ openReturnOf(serial)!.status }}），沿原请求办理
            </span>
            <RouterLink class="link sg-goto" :to="`/gear?serial=${encodeURIComponent(serial)}`" :data-testid="`shift-goto-gear-${serial}`">
              去随行器材页核对 / 办理 →
            </RouterLink>
          </div>
        </div>
        <p v-if="!handover.serials.length" class="sg-empty">该班次交接暂未关联器材编号。</p>
      </div>

      <!-- 交接点上的转借核对：乙可在班次交接页直接确认转借，冲突规则与随行器材页一致 -->
      <div v-if="transfersOf(handover).length" class="sg-transfers" data-testid="shift-transfer-list">
        <h5>交接点转借核对</h5>
        <div
          v-for="tr in transfersOf(handover)"
          :key="tr.id"
          class="sg-transfer"
          :data-testid="`shift-transfer-${tr.id}`"
          :data-status="tr.status"
        >
          <div class="sg-transfer-line">
            <strong>{{ tr.id }}</strong>
            <span class="sg-tag" :class="tr.status === '已生效' ? 'tag-ok' : tr.status === '未生效' ? 'tag-danger' : 'tag-warn'">{{ tr.status }}</span>
            <span>{{ tr.fromPerson }} → {{ tr.toPerson }} · 「{{ tr.handoverPoint }}」</span>
          </div>
          <p v-if="tr.ineffectiveReason" class="sg-reason">{{ tr.ineffectiveReason }}</p>
          <button
            v-if="tr.status === '申请中'"
            class="btn primary sg-confirm-transfer"
            type="button"
            :data-testid="`shift-confirm-transfer-${tr.id}`"
            @click="confirmTransferFromShift(tr.id)"
          >
            确认转借（{{ tr.toPerson }} 到交接点）
          </button>
        </div>
      </div>
    </article>

    <section class="sg-outstanding" data-testid="shift-outstanding">
      <h4>仍在外 / 未闭环器材（接替班次开始后依然保留）</h4>
      <table class="sg-table">
        <thead>
          <tr>
            <th>器材编号</th>
            <th>当前状态</th>
            <th>归还归属</th>
            <th>归还请求</th>
            <th>办理入口</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in outstanding" :key="item.serial" :data-testid="`shift-outstanding-row-${item.serial}`">
            <td><strong>{{ item.serial }}</strong></td>
            <td><span class="sg-state" :data-state="item.state">{{ item.text }}</span></td>
            <td>{{ item.owner }}<span v-if="item.role">（{{ item.role }}）</span></td>
            <td>{{ item.returnId ? `${item.returnId} · ${item.returnStatus}` : '—' }}</td>
            <td>
              <RouterLink class="link" :to="`/gear?serial=${encodeURIComponent(item.serial)}`" :data-testid="`shift-outstanding-goto-${item.serial}`">
                到随行器材页办理归还
              </RouterLink>
            </td>
          </tr>
          <tr v-if="!outstanding.length">
            <td colspan="5" class="sg-empty">当前没有仍在外的关联器材。</td>
          </tr>
        </tbody>
      </table>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import { gearFlowApi } from '@/api/gear-flow-service'
import {
  deriveStock,
  ownershipOf,
  type GearFlowData,
  type OpOutcome,
  type ShiftHandover,
} from '@/domain/gear-flow'

const data = ref<GearFlowData>(gearFlowApi.state())
const feedback = ref<{ ok: boolean; text: string } | null>(null)

function reload() {
  data.value = gearFlowApi.state()
}

function showOutcome(outcome: OpOutcome) {
  feedback.value = { ok: outcome.ok, text: outcome.message }
  reload()
}

function stateOf(serial: string) {
  return deriveStock(data.value, serial)
}

function ownershipOfSerial(serial: string) {
  return ownershipOf(data.value, serial)
}

function openReturnOf(serial: string) {
  return ownershipOf(data.value, serial).openReturn
}

function transfersOf(handover: ShiftHandover) {
  return data.value.transfers.filter((tr) => handover.serials.includes(tr.serial))
}

function confirmTransferFromShift(transferId: string) {
  showOutcome(gearFlowApi.confirmTransfer({ transferId }))
}

function requestReturnFromShift(handover: ShiftHandover, serial: string) {
  showOutcome(
    gearFlowApi.requestReturn({
      serial,
      requester: handover.fromPerson,
      source: 'shift',
      shiftRef: handover.id,
      handoverPoint: handover.handoverPoint,
    }),
  )
}

function confirmHandover(handoverId: string) {
  showOutcome(gearFlowApi.confirmHandover({ handoverId }))
}

const outstanding = computed(() => {
  const serials = Array.from(new Set(data.value.handovers.flatMap((h) => h.serials)))
  return serials
    .map((serial) => {
      const derived = deriveStock(data.value, serial)
      const owner = ownershipOf(data.value, serial)
      return {
        serial,
        state: derived.state,
        text: derived.text,
        owner: owner.handler ?? '—',
        role: owner.handlerRole,
        returnId: owner.openReturn?.id ?? owner.lastReturn?.id ?? '',
        returnStatus: owner.openReturn?.status ?? owner.lastReturn?.status ?? '',
      }
    })
    .filter((item) => item.state !== 'in-stock')
})
</script>

<style scoped>
.sg-panel {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 18px;
  margin: 18px 0 22px;
  box-shadow: 0 6px 22px rgb(23 60 50 / 6%);
}
.sg-title { margin: 0; font-size: 19px; color: #173c32; }
.sg-sub { margin: 6px 0 0; font-size: 13px; color: var(--muted); line-height: 1.7; max-width: 820px; }
.sg-feedback { border-radius: 10px; padding: 10px 14px; font-size: 13px; line-height: 1.7; margin: 12px 0; border: 1px solid; }
.sg-feedback.ok { background: #eaf5ee; border-color: #b7dcc4; color: #1c5e3a; }
.sg-feedback.err { background: #fdecea; border-color: #f3c2bd; color: #b42318; }
.sg-handover { border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; margin: 12px 0; background: #fbfdfb; }
.sg-handover[data-status='已确认'] { border-color: #a9d3b8; background: #f6fbf8; }
.sg-handover-head { display: flex; justify-content: space-between; gap: 12px; align-items: center; flex-wrap: wrap; }
.sg-handover-id { font-family: 'IBM Plex Mono', monospace; font-size: 15px; color: #173c32; margin-right: 10px; }
.sg-tag { font-size: 12px; border-radius: 999px; padding: 3px 10px; }
.tag-ok { background: #dcf2e4; color: #1c6b41; }
.tag-warn { background: #fbecc9; color: #8a5a12; }
.sg-meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 8px 18px; margin: 10px 0; }
.sg-meta dt { font-size: 12px; color: var(--muted); }
.sg-meta dd { margin: 2px 0 0; font-size: 14px; font-weight: 600; }
.sg-gear-links { display: flex; flex-direction: column; gap: 8px; }
.sg-gear-link { border: 1px dashed #b9ccc2; border-radius: 10px; padding: 10px 12px; background: #fff; }
.sg-gear-info { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.sg-serial { font: 700 17px 'IBM Plex Mono', monospace; color: #173c32; }
.sg-state { font-size: 12px; border-radius: 999px; padding: 3px 10px; background: #e7ece8; color: #50665e; }
.sg-state[data-state='in-stock'] { background: #dcf2e4; color: #1c6b41; }
.sg-state[data-state='return-pending'],
.sg-state[data-state='counter-received'] { background: #fbecc9; color: #8a5a12; }
.sg-state[data-state='recheck-needed'] { background: #fbe0dc; color: #a5281b; }
.sg-owner { font-size: 12.5px; color: #344e40; }
.sg-gear-actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 8px; }
.sg-existing-return { font-size: 13px; color: #8a5a12; font-weight: 600; }
.sg-goto { font-size: 13px; }
.sg-outstanding { margin-top: 16px; }
.sg-outstanding h4 { margin: 0 0 10px; font-size: 15px; color: #173c32; }
.sg-table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
.sg-table th, .sg-table td { border-bottom: 1px solid var(--border); padding: 9px 10px; font-size: 13px; text-align: left; }
.sg-table th { background: #e6ede7; color: #344e40; white-space: nowrap; }
.sg-empty { color: var(--muted); font-size: 13px; }
.sg-transfers { margin-top: 10px; border-top: 1px dashed var(--border); padding-top: 10px; }
.sg-transfers h5 { margin: 0 0 8px; font-size: 13px; color: #344e40; }
.sg-transfer { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; background: #fff; font-size: 13px; }
.sg-transfer[data-status='未生效'] { border-color: #e3b3ad; background: #fdf6f5; }
.sg-transfer-line { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.sg-transfer-line strong { font-family: 'IBM Plex Mono', monospace; font-size: 12.5px; color: #173c32; }
.sg-reason { color: #a5281b; background: #fdecea; border-radius: 6px; padding: 6px 8px; font-size: 12px; margin: 6px 0 0; line-height: 1.6; }
.sg-confirm-transfer { margin-top: 8px; font-size: 13px; min-height: 36px; }
@media (max-width: 720px) {
  .sg-panel { padding: 12px; }
  .sg-table { display: block; overflow-x: auto; white-space: nowrap; }
}
</style>
