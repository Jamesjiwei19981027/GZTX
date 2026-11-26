import React, { useState } from 'react'
import { KnowledgeDialog } from './KnowledgeDialog'
import { AutoGrowingTextarea } from './AutoGrowingTextarea'
import type { Project } from '../types'
import { createPersonalKnowledgeEntry } from '../api/personalKnowledge'

type PrivateNote = { id: string; title: string; body_text: string }
function loadNotes(key: string): PrivateNote[] {
  const data = JSON.parse(localStorage.getItem(key) || '[]')
  if (!Array.isArray(data)) throw new Error('笔记存储格式异常')
  return data
}
export function UnscopedNotes({ userId, projects }: { userId: string; projects: Project[] }) {
  const key = 'personal-notes:' + userId;
  const [notes, setNotes] = useState<PrivateNote[]>(() => { try { return loadNotes(key) } catch { return [] } })
  const [note, setNote] = useState<PrivateNote | null>(null)
  const [scope, setScope] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [notice, setNotice] = useState('')
  function edit(value: PrivateNote) { setNote(value); setScope(''); setError(''); setDirty(false) }
  async function save() {
    if (!note || busy || (!note.title.trim() && !note.body_text.trim())) return
    setBusy(true); setError('')
    try {
      const record = { ...note, title: note.title.trim() || note.body_text.trim().slice(0, 40) }
      if (scope) await createPersonalKnowledgeEntry(Number(scope), { title: record.title, body_text: record.body_text, tags: [] })
      else {
        const next = [record, ...loadNotes(key).filter(item => item.id !== record.id)]
        localStorage.setItem(key, JSON.stringify(next)); setNotes(next)
      }
      setNotice(scope ? '已存入所选项目的个人知识。' : '已保存到此设备的个人笔记。'); setNote(null)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败，请重试。') }
    finally { setBusy(false) }
  }
  return <div className="pk-workspace">
    <div className="pk-section-heading"><h2>我的个人笔记</h2><button className="pk-primary" onClick={() => edit({ id: crypto.randomUUID(), title: '', body_text: '' })}>记录个人笔记</button></div>
    <p className="pk-help">未归属项目的笔记保存在当前设备。选择归属项目可同步到项目内的个人知识。</p>
    {notice && <p role="status">{notice}</p>}
    <ul>{notes.map(item => <li key={item.id}><button onClick={() => edit(item)}>{item.title}</button></li>)}</ul>
    {note && <KnowledgeDialog title="个人笔记" dirty={dirty} onClose={() => { if (!busy) setNote(null) }}>
      <form className="pk-editor" onSubmit={e => { e.preventDefault(); void save() }}>
        <label>标题<input value={note.title} onChange={e => { setDirty(true); setNote({ ...note, title: e.target.value }) }}/></label>
        <label>正文<AutoGrowingTextarea value={note.body_text} onChange={e => { setDirty(true); setNote({ ...note, body_text: e.target.value }) }}/></label>
        <label>归属<select value={scope} onChange={e => setScope(e.target.value)}><option value="">个人笔记 · 此设备</option>{projects.filter(p => Number(p.id) > 0).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        {error && <p role="alert">{error}</p>}<button className="pk-primary" disabled={busy || !(note.body_text.trim() || note.title.trim())}>保存笔记</button>
      </form>
    </KnowledgeDialog>}
  </div>
}
