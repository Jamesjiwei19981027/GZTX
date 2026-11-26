import { useEffect, useRef, useState } from 'react'
import { apiBlob, ApiError } from '../api/client'
import { getEvidencePackage, getTreeNode, type BackendEvidencePackage } from '../api/backend'

type FileInfo = NonNullable<BackendEvidencePackage['files']>[number]

export function EvidenceOriginal({ file }: { file: FileInfo; key?: number }) {
  const [preview, setPreview] = useState<{ url: string; mime: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url) }, [preview])
  async function open(download: boolean) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true); setError('')
    try {
      const blob = await apiBlob(file.download_url || `/evidence/files/${file.file_id}/download`, { signal: controller.signal })
      if (controller.signal.aborted) return
      const mime = (blob.type === 'application/octet-stream' || !blob.type ? file.mime_type || '' : blob.type).split(';')[0].toLowerCase()
      const safeImage = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime)
      if (!download && !safeImage && mime !== 'application/pdf' && !mime.startsWith('text/plain')) {
        setError('此格式请下载后查看'); return
      }
      const previewType = mime === 'text/plain' ? (blob.type.includes('charset=') ? blob.type : 'text/plain;charset=utf-8') : mime
      const url = URL.createObjectURL(download ? blob : new Blob([blob], { type: previewType }))
      if (!download) { setPreview({ url, mime }); return }
      const link = document.createElement('a')
      link.href = url; link.download = file.original_name
      document.body.appendChild(link); link.click(); link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '打开附件失败')
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return <div className="space-y-2 py-2 text-sm">
    <strong className="break-all">{file.original_name}</strong>
    <div className="flex items-center gap-3">
      <button type="button" disabled={busy} onClick={() => void open(false)}>预览原件</button>
      <button type="button" disabled={busy} onClick={() => void open(true)}>下载原件</button>
      {preview && <button type="button" onClick={() => setPreview(null)}>关闭预览</button>}
    </div>
    {preview && (preview.mime.startsWith('image/') ? <img className="max-h-96 max-w-full object-contain" alt={file.original_name} src={preview.url} />
      : <iframe title={file.original_name} sandbox={preview.mime === 'application/pdf' ? undefined : ''} src={preview.url} className="w-full h-80" />)}
    {error && <p role="alert" className="text-error">{error}</p>}
  </div>
}

export function PackageOriginals({ packageId }: { packageId: number }) {
  const [files, setFiles] = useState<FileInfo[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function load() {
    setBusy(true); setError('')
    try { setFiles((await getEvidencePackage(packageId)).files || []) }
    catch (err) { setError(err instanceof Error ? err.message : '读取附件失败') }
    finally { setBusy(false) }
  }
  return <div>{files === null
    ? <button type="button" disabled={busy} onClick={() => void load()}>{busy ? '正在读取附件…' : '查看附件原件'}</button>
    : files.length ? files.map(file => <EvidenceOriginal key={file.file_id} file={file} />) : <small>未附原件</small>}
    {error && <small role="alert">{error}</small>}
  </div>
}

function progressText(value: unknown): string {
  if (typeof value === 'number') return value + '%'
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>
    const states: Record<string, string> = { done: '已完成', completed: '已完成', in_progress: '进行中', todo: '待处理', blocked: '受阻' }
    return [typeof row.percent === 'number' ? row.percent + '%' : undefined, typeof row.status === 'string' ? states[row.status] || row.status : undefined].filter(Boolean).join(' · ') || '服务端未提供'
  }
  return '服务端未提供'
}

export function reviewConflict(err: unknown) {
  if (!(err instanceof ApiError) || err.status !== 409) return null
  const payload = (err.details && typeof err.details === 'object' ? err.details : {}) as Record<string, unknown>
  const detail = payload.data && typeof payload.data === 'object' ? payload.data as Record<string, unknown> : payload
  const current = detail.current_progress ?? detail.new_progress ?? detail.current_percent
  const proposed = detail.proposed_progress ?? detail.progress_after ?? detail.evidence_progress ?? detail.old_progress ?? detail.proposed_percent
  // 旧接口用 40901 表示材料已处理。重新采纳不能解决这个状态冲突。
  if (err.code === 40901 && current === undefined && proposed === undefined) return null
  return { message: err.message, current: progressText(current), proposed: progressText(proposed) }
}

export async function loadReviewConflict(err: unknown, packageId: number, knownPackage?: BackendEvidencePackage) {
  const diff = reviewConflict(err)
  if (!diff || (diff.current !== '服务端未提供' && diff.proposed !== '服务端未提供')) return diff
  try {
    const pkg = knownPackage ?? await getEvidencePackage(packageId)
    if (diff.proposed === '服务端未提供') diff.proposed = progressText(pkg.judge_result?.progress_after)
    if (diff.current === '服务端未提供') diff.current = progressText((await getTreeNode(pkg.node_id)).progress_json)
  } catch { /* 权限或旧服务限制时保留审核接口提供的冲突说明。 */ }
  return diff
}

export function EvidenceConflictDialog({ conflict, busy, onCancel, onForce }: {
  conflict: NonNullable<ReturnType<typeof reviewConflict>>; busy: boolean; onCancel: () => void; onForce: () => void
}) {
  return <div role="alertdialog" aria-modal="true" aria-label="材料进度冲突" className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/50">
    <div className="bg-surface text-on-surface rounded-xl p-5 space-y-3 max-w-md">
      <h2>材料进度冲突</h2><p>{conflict.message}</p>
      <p>事项当前进度　{conflict.current}</p><p>采纳材料后进度　{conflict.proposed}</p>
      <div className="flex gap-3"><button type="button" disabled={busy} onClick={onCancel}>保留当前进度</button>
      <button type="button" disabled={busy} onClick={onForce}>强制覆盖</button></div>
    </div>
  </div>
}
