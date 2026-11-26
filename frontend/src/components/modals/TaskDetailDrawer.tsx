import React, { useEffect, useState } from 'react'
import type { Task, Language, TeamMember, Status, Priority } from '../../types'
import { getProjectTree, type BackendTreeNode } from '../../api/backend'
import { getT } from '../../i18n'
import { TaskScheduleHistory } from '../TaskScheduleHistory'
import { TaskAttachmentList } from '../TaskAttachmentList'
import { buildTaskReminders, reminderChoices, reminderSelection } from '../../utils/taskReminders'
import { useTaskMembers } from '../../utils/useTaskMembers'

interface TaskDetailDrawerProps {
  key?: string
  task: Task | null
  onClose: () => void
  onUpdateTask: (updatedTask: Task) => void | Promise<boolean | void>
  onDeleteTask: (taskId: string) => void
  onNavigateToNode?: (projectId: string, nodeId: string) => void
  members?: TeamMember[]
  memberProjectId?: string
  currentUserId?: string
  lang: Language
}

export function TaskDetailDrawer(props: TaskDetailDrawerProps) {
  return props.task ? <TaskEditor key={props.task.id} {...props} task={props.task} /> : null
}

function TaskEditor({task, onClose, onUpdateTask, onDeleteTask, onNavigateToNode, members: currentMembers = [], memberProjectId = '', lang}: TaskDetailDrawerProps & {task: Task}) {
  const t = getT(lang)
  const [draft, setDraft] = useState(task)
  const [dirty,setDirty] = useState(false)
  const [saved,setSaved] = useState(false)
  const [reminder, setReminder] = useState(() => reminderSelection(task.reminders, task.dueDate, task.dueTime))
  const [newItem, setNewItem] = useState('')
  const [nodes, setNodes] = useState<BackendTreeNode[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const members = useTaskMembers(task.projectId, memberProjectId, currentMembers, true)
  const readonly = Boolean(task.readonlyProjection)
  const field = 'block w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm'
  useEffect(() => {
    if (dirty || busy) return
    setDraft(task)
    setReminder(reminderSelection(task.reminders, task.dueDate, task.dueTime))
  }, [task, dirty, busy])
  const patch = (value: Partial<Task>) => {setDirty(true); setSaved(false); setDraft(prev => ({...prev, ...value}))}
  const close = () => {
    if (!busy && (!dirty && !newItem || readonly || window.confirm('离开任务详情并放弃未保存的修改？'))) onClose()
  }
  useEffect(() => {
    function key(event: KeyboardEvent) { if (event.key === 'Escape') close() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useEffect(() => {
    if (!Number(task.projectId) || readonly) return
    const request = new AbortController()
    getProjectTree(Number(task.projectId), request.signal).then(tree => {
      const walk = (rows: BackendTreeNode[]): BackendTreeNode[] =>
        rows.flatMap(row => [...(row.node_type_key !== 'person' ? [row] : []), ...walk(row.children ?? [])])
      setNodes(walk(tree.nodes))
    }).catch(err => { if (!request.signal.aborted) setError(err instanceof Error ? err.message : '无法读取人轴节点') })
    return () => request.abort()
  }, [task.projectId, readonly])

  const save = async () => {
    if (busy || readonly || !draft.title.trim()) return
    setBusy(true)
    setError('')
    try {
      const remindersUnchanged = reminder === reminderSelection(task.reminders, task.dueDate, task.dueTime)
        && draft.dueDate === task.dueDate && draft.dueTime === task.dueTime
      const result = await onUpdateTask({...draft, title: draft.title.trim(),
        subtasks: newItem.trim() ? [...draft.subtasks, {id: crypto.randomUUID(), title: newItem.trim(), completed: false}] : draft.subtasks,
        reminders: remindersUnchanged ? undefined : buildTaskReminders(reminder, draft.dueDate, draft.dueTime, task.reminders)})
      if (result !== false) {setDirty(false); setNewItem(""); setSaved(true)}
      else setError('保存失败，修改仍保留在此页')
    } catch (err) { setError(err instanceof Error ? err.message : '保存失败') }
    finally { setBusy(false) }
  }
  return <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onMouseDown={e => {if (e.target === e.currentTarget) close()}}>
    <aside role="dialog" aria-modal="true" aria-label="任务详情" className="flex h-full w-full max-w-lg flex-col bg-surface text-on-surface shadow-lg">
      <header className="flex items-center justify-between border-b border-outline-variant px-6 py-4">
        <h2 className="text-lg font-medium">任务详情 ID: #{task.id}</h2>
        <button aria-label="关闭任务详情" onClick={close}>关闭</button>
      </header>
      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        {readonly && <div className="rounded-lg bg-surface-container p-3 text-sm">人轴投影 · 只读
          {task.linkedNodeId && <button className="ml-2 text-primary" onClick={() => onNavigateToNode?.(task.projectId, task.linkedNodeId!)}>前往责任节点</button>}
        </div>}
        {saved && <p role="status" className="text-sm text-primary">修改已保存</p>}
        {error && <p role="alert" className="text-sm text-error">{error}</p>}
        <fieldset disabled={readonly || busy} className="space-y-4">
          <label className="block text-sm">{t.taskTitleLabel}<input className={field} value={draft.title} onChange={e => patch({title:e.target.value})}/></label>
          <label className="block text-sm">{t.descriptionLabel}<textarea className={field} rows={3} value={draft.description || ''} onChange={e => patch({description:e.target.value})}/></label>
          <div className="grid grid-cols-2 gap-3">
            <label>任务状态<select className={field} value={draft.status} onChange={e => patch({status:e.target.value as Status})}><option value="To Do">{t.toDo}</option><option value="In Progress">{t.inProgress}</option><option value="Done">{t.done}</option></select></label>
            <label>优先级<select className={field} value={draft.priority} onChange={e => patch({priority:e.target.value as Priority})}><option value="High">高</option><option value="Medium">中</option><option value="Low">低</option></select></label>
            <label>截止日期<input className={field} type="date" value={draft.dueDate} onChange={e => patch({dueDate:e.target.value})}/></label>
            <label>截止时刻<input className={field} type="time" value={draft.dueTime || ''} onChange={e => patch({dueTime:e.target.value})}/></label>
          </div>
          <label className="block">提醒时间<select className={field} value={reminder} onChange={e => {setReminder(e.target.value); patch({})}}>
            {reminder === 'keep' && <option value="keep">保留现有提醒</option>}
            {reminderChoices.map(([key,label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          {task.projectId && !readonly && <label className="block">关联人轴事项<select className={field} value={draft.linkedNodeId || ''} onChange={e => patch({linkedNodeId:e.target.value || undefined})}>
            <option value="">未关联</option>
            {draft.linkedNodeId && !nodes.some(n => String(n.id) === draft.linkedNodeId) && <option value={draft.linkedNodeId}>当前关联事项 #{draft.linkedNodeId}</option>}
            {nodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
          </select></label>}
          {members.error && <p className="text-error">{members.error}</p>}
          <div><h3 className="font-medium text-sm">执行人员</h3>
            {readonly ? task.assignees?.map(m => m.name).join('、') : members.items.map(m => <label key={m.id} className="mr-3 inline-flex items-center gap-1">
              <input type="checkbox" checked={draft.assigneeUserIds?.includes(m.id) ?? false} onChange={e => patch({assigneeUserIds:e.target.checked ? [...(draft.assigneeUserIds ?? []), m.id] : draft.assigneeUserIds?.filter(id => id !== m.id)})}/>{m.name}
            </label>)}
          </div>
          <div className="space-y-2"><h3 className="text-sm font-medium">{t.subtasks}</h3>
            {draft.subtasks.map(st => <div key={st.id} className="flex items-center gap-2">
              <input type="checkbox" aria-label={st.title} checked={st.completed} onChange={() => patch({subtasks:draft.subtasks.map(i => i.id === st.id ? {...i,completed:!i.completed} : i)})}/>
              <input className={field} aria-label="清单项名称" value={st.title} onChange={e => patch({subtasks:draft.subtasks.map(i => i.id === st.id ? {...i,title:e.target.value} : i)})}/>
              {!readonly && <button className="shrink-0 text-error" onClick={() => patch({subtasks:draft.subtasks.filter(i => i.id !== st.id)})}>删除项</button>}
            </div>)}
            {!readonly && <div className="flex gap-2"><input className={field} value={newItem} placeholder="新清单项" onChange={e => {setNewItem(e.target.value); setSaved(false)}}/>
              <button className="shrink-0 text-primary" disabled={!newItem.trim()} onClick={() => {patch({subtasks:[...draft.subtasks,{id:crypto.randomUUID(), title:newItem.trim(), completed:false}]}); setNewItem('')}}>添加</button>
            </div>}
          </div>
        </fieldset>
        {task.sourceChannel && <p>来源 · {task.sourceTitle || task.sourceChannel} {task.sourceUrl && <a className="text-primary" href={task.sourceUrl} target="_blank" rel="noreferrer">查看原文</a>}</p>}
        <TaskScheduleHistory taskId={task.id} revision={`${task.dueDate}:${task.dueTime}`}/>
        <TaskAttachmentList task={task}/>
      </div>
      {!readonly && <footer className="flex justify-between border-t border-outline-variant p-4">
        <button disabled={busy} data-testid="task-delete" className="text-error" onClick={() => onDeleteTask(task.id)}>删除任务</button>
        <button disabled={busy || !draft.title.trim() || draft.subtasks.some(item => !item.title.trim()) || !!draft.dueTime && !draft.dueDate} className="rounded-lg bg-primary px-4 py-2 text-on-primary disabled:opacity-50" onClick={save}>{busy ? '正在保存…' : '保存修改'}</button>
      </footer>}
    </aside>
  </div>
}
