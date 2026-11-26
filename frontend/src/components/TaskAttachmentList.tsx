import React, { useEffect, useState } from 'react'
import type { Task } from '../types'
import { listTaskAttachments, type BackendAttachment } from '../api/backend'
import { apiBlob } from '../api/client'

export function TaskAttachmentList({ task }: { task: Task }) {
  const [files, setFiles] = useState<BackendAttachment[]>(task.savedAttachments ?? [])
  const [error, setError] = useState('')
  const [revision, retry] = useState(0)
  const [loading,setLoading] = useState(true)
  useEffect(() => {
    let active = true
    setError('')
    setLoading(true)
    setFiles(task.savedAttachments ?? [])
    listTaskAttachments(Number(task.id)).then(items => {
      if (active) setFiles(items)
    }).catch(err => { if (active) setError(err instanceof Error ? err.message : '任务附件读取失败') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [task.id, task.savedAttachments, revision])

  async function download(file: BackendAttachment) {
    try {
      const blob = await apiBlob(`/attachments/${file.id}/download`)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = file.original_name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) { setError(err instanceof Error ? err.message : '附件下载失败') }
  }
  return <section className="space-y-2"><h3 className="font-medium text-sm">任务附件</h3>
    {error && <p role="alert" className="text-error text-xs">{error} <button onClick={() => retry(v => v + 1)}>重新读取</button></p>}
    {files.map(file => <button type="button" key={file.id} className="block text-primary text-sm" onClick={() => void download(file)}>{file.original_name} · 下载</button>)}
    {loading && !files.length && <p className="text-xs text-on-surface-variant">正在读取附件…</p>}
    {!loading && !error && !files.length && <p className="text-xs text-on-surface-variant">暂无附件</p>}
  </section>
}
