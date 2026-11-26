import { getEvidencePackage } from '../api/backend'
import { getReportDetail } from '../api/reports'

/**
 * 站内通知：模板键 -> 中文标题，以及材料/汇报类通知的跳转目标。
 * 界面永远不展示原始模板键。
 */
export const NOTIFICATION_TITLES: Record<string, string> = {
  'evidence.awaiting_review': '材料待你确认',
  'evidence.pending_review': '材料待负责人确认',
  'evidence.adopted': '材料已采纳',
  'evidence.rejected': '材料被驳回',
  'review.awaiting_pm': '复核待你确认',
  'progress.auto_write_alert': '进度写入过于频繁',
  'auth.welcome': '欢迎加入',
  'task.reminder': '待办到期提醒',
  'agent.report.submitted': '收到新的汇报',
  'agent.report.reviewed': '汇报已核验',
  'project.report.aggregated': '项目汇报已汇总',
  'project.report.published': '项目汇报已发布',
  'report.submitted': '收到新的汇报',
  'report.aggregated': '项目汇报已汇总',
  progress_summary: '进度汇总',
};

export function notificationTitle(templateKey?: string | null): string {
  const key = (templateKey || '').trim();
  if (!key) return '系统通知';
  if (NOTIFICATION_TITLES[key]) return NOTIFICATION_TITLES[key];
  if (key.startsWith('evidence.')) return '材料通知';
  if (key.includes('report')) return '汇报通知';
  return '系统通知';
}

export type NotificationTarget = {
  view: 'people-axis' | 'reports' | 'tasks'
  projectId?: number
  nodeId?: number
  packageId?: number
  reportId?: number
  taskId?: number
}

export function notificationTarget(templateKey?: string | null, payload?: Record<string, unknown> | null): NotificationTarget | null {
  const key = (templateKey || '').trim()
  const positiveId = (id: unknown) => Number.isSafeInteger(Number(id)) && Number(id) > 0 ? Number(id) : undefined
  const projectId = positiveId(payload?.project_id)
  const nodeId = positiveId(payload?.node_id ?? payload?.project_node_id)
  const packageId = positiveId(payload?.package_id ?? payload?.evidence_package_id)
  const reportId = positiveId(payload?.report_id)
  const taskId = positiveId(payload?.task_id)
  if (packageId || key.startsWith('evidence.')) return {
    view: 'people-axis', projectId, ...(nodeId ? {nodeId} : {}), ...(packageId ? {packageId} : {}),
  }
  if (reportId || key.includes('report')) return {view: 'reports', projectId, ...(reportId ? {reportId} : {})}
  if (taskId) return {view: 'tasks', projectId, taskId}
  if (nodeId) return {view:'people-axis', projectId, nodeId}
  return null
}

/** 旧通知可能只留了对象 ID。从该对象恢复项目上下文，避免沿用别的项目。 */
export async function resolveNotificationScope(target: NotificationTarget): Promise<NotificationTarget> {
  if (target.projectId) return target
  if (target.packageId) {
    const evidence = await getEvidencePackage(target.packageId)
    return {...target, projectId: evidence.project_id, nodeId: evidence.node_id}
  }
  if (target.reportId) {
    const report = await getReportDetail(target.reportId)
    return {...target, projectId: report.project_id}
  }
  return target
}
