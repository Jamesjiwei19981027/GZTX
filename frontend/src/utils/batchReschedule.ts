import type { BatchTaskResult } from '../api/backend'

export function batchOutcome(ids: string[], result: BatchTaskResult, count: number | undefined) {
  const explicit = result.successful_task_ids ?? result.success_task_ids ?? result.success_ids
    ?? result.successful_ids ?? result.applied_ids ?? result.updated_ids ?? result.completed_ids ?? result.deleted_ids
    ?? result.updated_task_ids ?? result.completed_task_ids ?? result.deleted_task_ids
  const skipped = new Set((result.skipped_task_ids ?? []).map(String))
  const candidates = [...new Set(ids)].filter(id => !skipped.has(id))
  // 旧接口仅有计数。如果有缺项，不能从选择顺序猜成功的是哪条。
  const applied = explicit ? candidates.filter(id => explicit.includes(Number(id)))
    : count === candidates.length ? candidates : []
  const unknown = !explicit && count !== candidates.length
  const reasons = result.skipped_reasons ?? result.skipped ?? {}
  const labels = Array.isArray(reasons) ? reasons.map(item => item.reason) : Object.values(reasons)
  const detail = [...new Set(labels)].map(label => ({
    readonly: '人轴投影只读', linked_readonly: '人轴投影只读', forbidden: '无操作权限',
    not_found: '任务不存在或不可访问', already_completed: '已经完成', permission_denied: '无操作权限',
  }[label] || label)).join('、')
  const skippedCount = Math.max(0, ids.length - (explicit ? applied.length : count ?? 0))
  const reason = detail || (result.skipped_readonly && result.skipped_readonly === skippedCount ? '人轴投影只读' : '权限不足、任务状态已改变或不可访问')
  return { applied, unknown, skippedCount, count: explicit ? applied.length : count ?? 0, reason }
}

export function summarizeBatchReschedule(taskIds: string[], res: BatchTaskResult, dueDate: string) {
  const outcome = batchOutcome(taskIds, res, res.updated_count)
  const skipped = outcome.skippedCount
  const message = skipped && outcome.reason === '人轴投影只读'
    ? `已顺延 ${outcome.count} 条任务至 ${dueDate}，${skipped} 条只读任务未顺延`
    : `已顺延 ${outcome.count} 个任务至 ${dueDate}` + (skipped ? `，跳过 ${skipped} 条（${outcome.reason}）` : '')
  return { ...outcome, message }
}
