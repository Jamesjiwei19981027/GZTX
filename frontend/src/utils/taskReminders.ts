import type { TaskReminder } from '../api/backend'
import { parseApiDateTime, toApiDueDate } from './datetime'

export const reminderChoices = [
  ['none', '不提醒'], ['0', '到期时'], ['15', '提前 15 分钟'], ['60', '提前 1 小时'], ['1440', '提前 1 天'],
] as const

export function reminderSelection(reminders?: TaskReminder[], date?: string, time?: string): string {
  if (reminders === undefined) return 'keep'
  if (!reminders.length) return 'none'
  const due = toApiDueDate(date, time)
  if (!due || reminders.length > 1) return 'keep'
  const minutes = String((Date.parse(due) - parseApiDateTime(reminders[0].remind_at).getTime()) / 60000)
  return reminderChoices.some(([value]) => value === minutes) ? minutes : 'keep'
}

export function buildTaskReminders(value: string, date?: string, time?: string, current?: TaskReminder[]): TaskReminder[] | undefined {
  if (value === 'keep') return undefined
  if (value === 'none') return []
  const due = toApiDueDate(date, time)
  if (!due) throw new Error('请先选择截止日期，再设置提醒')
  const remindAt = new Date(Date.parse(due) - Number(value) * 60000)
  return [{ remind_at: remindAt.toISOString(), remind_type: current?.[0]?.remind_type ?? 0, notify_channels: current?.[0]?.notify_channels ?? 'web_popup' }]
}
