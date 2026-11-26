import React, { useEffect, useState } from 'react'
import { KnowledgeDialog } from './KnowledgeDialog'
import type { PersonalKnowledgeEntry } from '../api/personalKnowledge'
import { EvidenceOriginal } from './EvidenceOriginals'
import { getEvidencePackage, type BackendEvidencePackage } from '../api/backend'
import { getReportDetail } from '../api/reports'
import { getAgentMessages } from '../api/agents'
import { getProjectKnowledgeSummary } from '../api/projectKnowledge'

export type KnowledgeSource = Pick<PersonalKnowledgeEntry, 'source_type' | 'source_id' | 'source_ref'>
export function KnowledgeSourceDialog({ source, projectId, onClose }: { source: KnowledgeSource; projectId: number; onClose: () => void }) {
  const [result, setResult] = useState<{ text?: string; files?: BackendEvidencePackage['files'] } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      const id = Number(source.source_id)
      if (source.source_type === 'evidence_package') {
        const pkg = await getEvidencePackage(Number(source.source_ref.package_id || id))
        if (pkg.project_id !== projectId) throw new Error('材料不属于当前项目。')
        return { text: pkg.summary_text || '原件没有文字说明。', files: pkg.files || [] }
      }
      if (source.source_type === 'evidence_file') {
        const fileId = Number(source.source_ref.file_id || id)
        if (source.source_ref.package_id) {
          const pkg = await getEvidencePackage(Number(source.source_ref.package_id))
          if (pkg.project_id !== projectId) throw new Error('材料不属于当前项目。')
          const file = pkg.files?.find(item => item.file_id === fileId)
          if (file) return { files: [file] }
        }
        return { files: [{ file_id: fileId, original_name: String(source.source_ref.file_name || '原始文件') }] }
      }
      if (source.source_type === 'agent_report') {
        const r = await getReportDetail(Number(source.source_ref.report_id || id))
        if (r.project_id && r.project_id !== projectId) throw new Error('汇报不属于当前项目。')
        return { text: r.summary_text || '汇报暂无正文。' }
      }
      if (source.source_type === 'agent_message') {
        const messages = await getAgentMessages(Number(source.source_ref.session_id), controller.signal)
        const msg = messages.find(m => m.id === Number(source.source_ref.message_id || id))
        if (!msg) throw new Error('在原会话中找不到这条消息。')
        return { text: msg.content }
      }
      return { text: (await getProjectKnowledgeSummary(projectId, id, controller.signal)).body_text }
    }
    void read().then(r => { if (!controller.signal.aborted) setResult(r) }).catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => { controller.abort() }
  }, [source, projectId])
  return <KnowledgeDialog title="原始来源" onClose={onClose}>{error ? <p role="alert">{error}</p> : result ? <>{result.text && <p className="whitespace-pre-wrap">{result.text}</p>}{result.files?.map(file => <EvidenceOriginal key={file.file_id} file={file}/>)}</> : <p role="status">正在读取原件…</p>}</KnowledgeDialog>
}
