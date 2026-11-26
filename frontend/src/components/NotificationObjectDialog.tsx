import React, { useEffect, useState } from 'react'
import type { UserProfile } from '../types'
import { getReportDetail, type AgentReport } from '../api/reports'
import type { NotificationTarget } from '../utils/notificationText'
import { MobileEvidenceScreens } from '../mobile/features/people-axis/MobileEvidenceScreens'
import { ReportReviewPanel } from './ReportReviewPanel'

export function NotificationObjectDialog({target, user, companyId, onClose}: {
  target: NotificationTarget; user: UserProfile; companyId: number | null; onClose: () => void
}) {
  const [report, setReport] = useState<AgentReport | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setReport(null); setError('')
    if (target.reportId) getReportDetail(target.reportId).then(row => {
      if (row.project_id && target.projectId && row.project_id !== target.projectId) throw new Error('汇报与通知项目不一致')
      if (active) setReport(row)
    }).catch(err => {if (active) setError(err instanceof Error ? err.message : '无法打开汇报')})
    return () => {active = false}
  }, [target])
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {if (e.key === 'Escape') onClose()}
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [onClose])
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={e => {if (e.target === e.currentTarget) onClose()}}>
    <section role="dialog" aria-modal="true" aria-label={target.reportId ? '汇报详情' : '材料详情'} className="w-full max-w-xl max-h-[90vh] overflow-auto rounded-xl border border-outline-variant bg-surface p-5 space-y-4">
      <header className="flex justify-between"><h2 className="font-medium">{target.reportId ? '汇报详情' : '材料详情'}</h2><button onClick={onClose}>关闭</button></header>
      {target.packageId ? <MobileEvidenceScreens mode="detail" projectId={target.projectId} nodeId={target.nodeId} packageId={target.packageId} companyId={companyId} currentUser={user} onBack={onClose}/> :
        error ? <p role="alert" className="text-error">{error}</p> : report ? <>
          <p className="whitespace-pre-wrap">{report.summary_text}</p>
          <ReportReviewPanel report={report} onSaved={setReport}/>
        </> : <p>正在读取汇报…</p>}
    </section>
  </div>
}
