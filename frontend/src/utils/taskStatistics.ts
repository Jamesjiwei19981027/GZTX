import { useEffect, useMemo, useState } from 'react'
import { getTaskStats, getTaskTrend, type TaskStatsPeriod } from '../api/shell'
import { formatDateLocal } from '../components/views/calendarUtils'
import { parseApiDateTime, toApiDueDate } from './datetime'
import { useProjectTaskList } from './projectTasks'
import type { Task } from '../types'

export function summarizeTaskPeriod(tasks: Task[], period: TaskStatsPeriod, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (period === 'week') start.setDate(start.getDate() - (start.getDay() + 6) % 7)
  else if (period === 'month') start.setDate(1)
  else start.setMonth(Math.floor(start.getMonth() / 3) * 3, 1)
  const days = new Map<string, {date:string; created:number; completed:number}>()
  for (const day = new Date(start); day <= now; day.setDate(day.getDate() + 1)) {
    const date = formatDateLocal(day)
    days.set(date, {date, created:0, completed:0})
  }
  const stats = {total:0, pending:0, in_progress:0, completed:0, overdue:0}
  const periodTasks: Task[] = []
  let missingCreated = 0
  let missingCompleted = 0
  for (const task of tasks) {
    const created = parseApiDateTime(task.createdAt)
    if (!Number.isFinite(created.getTime())) {missingCreated++; continue}
    if (created < start || created > now) continue
    periodTasks.push(task)
    days.get(formatDateLocal(created))!.created++
    stats.total++
    if (task.status === 'Done') {
      stats.completed++
      const completed = parseApiDateTime(task.completedAt)
      if (Number.isFinite(completed.getTime())) {
        const day = days.get(formatDateLocal(completed))
        if (day && completed <= now) day.completed++
      } else missingCompleted++
    } else {
      if (task.status === 'In Progress') stats.in_progress++
      else stats.pending++
      const due = toApiDueDate(task.dueDate,task.dueTime)
      if (due && Date.parse(due) < now.getTime()) stats.overdue++
    }
  }
  const notes = [
    missingCreated ? `${missingCreated} 项缺少创建日期，暂未计入周期统计。` : '',
    missingCompleted ? `${missingCompleted} 项已完成但缺少完成时间，已计入完成数，暂未列入每日完成趋势。` : '',
  ].filter(Boolean).join(' ')
  return { stats, trend:{period,series:[...days.values()]}, periodTasks, notes }
}

type Totals = Pick<ReturnType<typeof summarizeTaskPeriod>, 'stats' | 'trend'>

export function useTaskStatistics(
  projectId: string | undefined,
  tasks: Task[],
  period: TaskStatsPeriod,
  mode: 'server' | 'project_tasks' = 'server',
) {
  const projectKey = Number(projectId) > 0 ? String(projectId) : ''
  const useProjectClient = mode === 'project_tasks' && Boolean(projectKey)
  const project = useProjectTaskList(useProjectClient ? projectKey : '', tasks)
  const [attempt, setAttempt] = useState(0)
  const [server, setServer] = useState<{ key: string; result?: Totals; error?: string }>()
  const key = `${projectKey || 'all'}:${period}:${attempt}`
  useEffect(() => {
    if (useProjectClient) return
    let active = true
    setServer({ key })
    Promise.all([getTaskStats(period, projectKey || undefined), getTaskTrend(period, projectKey || undefined)]).then(([stats, trend]) => {
      if (active) setServer({ key, result: { stats, trend } })
    }).catch(err => {
      if (active) setServer({ key, error: err instanceof Error ? err.message : '读取统计失败' })
    })
    return () => { active = false }
  }, [key, useProjectClient, projectKey, tasks, period])
  const scoped = useMemo(() => {
    if (!useProjectClient) return summarizeTaskPeriod(tasks, period)
    if (!project.tasks) return undefined
    return summarizeTaskPeriod(project.tasks.filter(task => task.projectId === projectKey), period)
  }, [useProjectClient, projectKey, tasks, project.tasks, period])
  const serverResult = !useProjectClient && server?.key === key ? server : undefined
  const result = useProjectClient ? scoped : serverResult?.result
  const error = useProjectClient ? project.error : serverResult?.error
  return {
    result,
    error,
    loading: !result && !error,
    periodTasks: scoped?.periodTasks ?? [],
    notes: useProjectClient ? scoped?.notes : undefined,
    retry: useProjectClient ? project.retry : () => setAttempt(n => n + 1),
  }
}
