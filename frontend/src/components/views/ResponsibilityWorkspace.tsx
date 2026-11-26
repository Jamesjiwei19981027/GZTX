import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, BookOpen, Check, ChevronDown, ChevronRight, FileText, GitBranch, LocateFixed, MoreHorizontal, Pencil, Plus, RefreshCw, Settings, ShieldCheck, Users, X } from 'lucide-react'
import type { AxisEvidence, Language, PeopleAxisNode, Project } from '../../types'
import { EVIDENCE_STATUS_LABEL, mapEvidenceStatus } from '../../api/mappers'
import { PackageOriginals, reviewConflict, loadReviewConflict, EvidenceConflictDialog } from '../EvidenceOriginals'
import { reviewEvidencePackage } from '../../api/backend'
import { PeopleAxisFlowCanvas, responsibilityLevelLabel, type PeopleAxisFlowCanvasProps, type PersonNodeData } from './PeopleAxisFlowCanvas'
import { averagePeopleAxisProgress, type AxisOrderMode } from './peopleAxisUtils'
import { responsibilityScope } from './peopleAxisFlowLayout'
import { AxisAvatar, AxisMatter, AxisProgress, AxisOriginBadge } from './ResponsibilityParts'
import './responsibility.css'
import { CardFields } from '../../features/personCards/CardFields'
import { CARD_PALETTE } from '../../features/personCards/model'

/** Modal surface shared by the phone detail sheet and canvas settings. */
export function AxisDialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ref.current?.focus()
    const keydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRef.current(); return }
      if (e.key !== 'Tab') return
      const elements = [...(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input, select, textarea, [tabindex="0"]') || [])].filter(el => el.getClientRects().length)
      const first = elements[0], last = elements.at(-1)
      if (!first) { e.preventDefault(); return }
      if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last?.focus() }
      else if (!e.shiftKey && (document.activeElement === last || document.activeElement === ref.current)) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', keydown, true)
    return () => {
      document.body.style.overflow = overflow
      document.removeEventListener('keydown', keydown, true)
      if (previous?.isConnected) previous.focus()
    }
  }, [])
  return createPortal(<div className="axis-theme axis-sheet-layer">
    <div className="axis-sheet-backdrop" onClick={onClose} />
    <div className="axis-sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
      <div className="axis-sheet-handle" />
      <button className="axis-icon-button axis-sheet-close" aria-label="关闭" onClick={onClose}><X size={18} /></button>
      {children}
    </div>
  </div>, document.body)
}

export type AxisProjectSummary = { id: string; name: string; nodes: PeopleAxisNode[]; myRole: string; ownedNodeIds: string[] }
type Props = {
  onDisplaySettings?: () => void
  lang: Language
  projectId?: string
  projects?: Project[]
  projectName: string
  projectSummaries: AxisProjectSummary[]
  currentUserId: number | null
  scope: 'mine' | 'project'
  onScopeChange: (scope: 'mine' | 'project') => void
  roleLabel: string
  isProjectPM: boolean
  hasResponsibilities: boolean
  onSelectProject?: (project: Project) => void
  nodes: PeopleAxisNode[]
  selectedId: string | null
  onSelect: (id: string | null) => void
  expanded: Record<string, boolean>
  onToggleExpand: (id: string) => void
  progress: number
  syncing: boolean
  error: string | null
  finalOwner: { name: string; avatar: string }
  canAdd: boolean
  onAdd: () => void
  canvas: PeopleAxisFlowCanvasProps
  onOrientation: (orientation: 'horizontal' | 'vertical') => void
  edgeStyle: 'curve' | 'straight'
  onEdgeStyle: (style: 'curve' | 'straight') => void
  extraRoots?: string[]
  onAddEvidence: (itemId: string) => void
  onAudit: () => void
  onOpenWiki?: () => void
  auditing: boolean
  onReload: () => void
  /** 只重拉人轴（不重置项目元数据和面板），用于材料审查后原地刷新；缺省回退 onReload */
  onReloadAxis?: () => void
  onDelegate?: () => void
  onSeed: () => void
  seeding: boolean
  isProject: boolean
  /** 「项目全貌」下属折叠：更多菜单里的两项，以及从详情里跳到某人时的定位 */
  onPullAll?: () => void
  onResetFold?: () => void
  onLocate?: (id: string) => void
  /** 树序 / 时间序：同级负责人按树序（默认）或按最早事项日期排列 */
  orderMode?: AxisOrderMode
  onOrderMode?: (mode: AxisOrderMode) => void
  /** 打开「项目设置」（改名 / 换负责人 / 归档 / 汇报策略） */
  onOpenProjectSettings?: () => void
  /** 事项（工作项 / 里程碑 / 范围）编辑与删除；由页面弹出对应对话框 */
  onEditMatter?: (nodeId: string, itemId: string) => void
  onDeleteMatter?: (nodeId: string, itemId: string) => void
}

/** 材料行：状态、驳回原因；负责人（后端 can_review）可采纳/驳回 */
const EvidenceRow: React.FC<{ ev: AxisEvidence & { item: string }; onReloaded: () => void }> = ({ ev: source, onReloaded }) => {
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState<ReturnType<typeof reviewConflict>>(null)
  const [reviewed, setReviewed] = useState<{ source: typeof source; value: typeof source } | null>(null)
  const ev = reviewed?.source.id === source.id && reviewed.source.status === source.status ? reviewed.value : source
  let href: string | undefined
  try { const url = new URL(ev.url); if (['https:', 'http:'].includes(url.protocol)) href = url.href } catch { /* no external link */ }
  const review = async (decision: 'adopted' | 'rejected', force = false) => {
    const id = Number(ev.id)
    if (!Number.isFinite(id)) return
    setBusy(true); setError('')
    try {
      const result = await reviewEvidencePackage(id, { decision, ...(force && { force_overwrite: true }), reason: decision === 'rejected' ? reason.trim() || undefined : undefined })
      setReviewed({ source, value: { ...source, status: mapEvidenceStatus(result.status), canReview: result.can_review,
        rejectReason: result.reject_reason || undefined } })
      setConflict(null); setRejecting(false); setReason('')
      onReloaded()
    } catch (e) {
      const diff = decision === 'adopted' ? await loadReviewConflict(e, id) : null
      if (diff) setConflict(diff)
      else { setConflict(null); setError(e instanceof Error ? e.message : '操作失败，请重试') }
    } finally { setBusy(false) }
  }
  const canReview = ev.canReview === true && ev.status === 'awaiting_review'
  return <div className="axis-evidence-row" data-testid={`axis-evidence-${ev.id}`}><FileText size={18} />
    <div>{href ? <a href={href} target="_blank" rel="noopener noreferrer">{ev.title}</a> : <strong>{ev.title}</strong>}
      <small>{ev.item} · {ev.timestamp}</small>
      <PackageOriginals packageId={Number(ev.id)} />
      {conflict && <EvidenceConflictDialog conflict={conflict} busy={busy} onCancel={() => setConflict(null)} onForce={() => void review('adopted', true)} />}
      {ev.status === 'rejected' && ev.rejectReason && <small className="axis-reject-reason" data-testid="axis-reject-reason">驳回原因：{ev.rejectReason}</small>}
      {canReview && !rejecting && <span className="axis-evidence-actions">
        <button type="button" data-testid={`axis-evidence-adopt-${ev.id}`} className="axis-secondary-button" disabled={busy} onClick={() => void review('adopted')}>采纳</button>
        <button type="button" data-testid={`axis-evidence-reject-${ev.id}`} className="axis-secondary-button" disabled={busy} onClick={() => setRejecting(true)}>驳回</button>
      </span>}
      {canReview && rejecting && <span className="axis-evidence-actions">
        <input value={reason} maxLength={200} placeholder="驳回原因（选填）" onChange={e => setReason(e.target.value)} aria-label="驳回原因" />
        <button type="button" className="axis-secondary-button" disabled={busy} onClick={() => void review('rejected')}>确认驳回</button>
        <button type="button" className="axis-text-button" disabled={busy} onClick={() => setRejecting(false)}>取消</button>
      </span>}
      {error && <small role="alert" style={{ color: 'var(--error, #b3261e)' }}>{error}</small>}
    </div>
    <span className={`axis-status${ev.status === 'verified' ? ' is-done' : ev.status === 'rejected' ? ' is-risk' : ev.status === 'awaiting_review' ? ' is-active' : ''}`}>{EVIDENCE_STATUS_LABEL[ev.status] || ev.status}</span>
  </div>
}

function NodeDetails({ node, data, nodes, lang, onSelect, onAddEvidence, onAction, onReloadEvidence, onEditMatter, onDeleteMatter }: {
  node: PeopleAxisNode; data?: PersonNodeData; nodes: PeopleAxisNode[]; lang: Language
  onSelect: (id: string) => void; onAddEvidence: (id: string) => void; onAction: () => void; onReloadEvidence: () => void
  onEditMatter?: (nodeId: string, itemId: string) => void; onDeleteMatter?: (nodeId: string, itemId: string) => void
}) {
  const [tab, setTab] = useState<'items' | 'evidence' | 'people'>('items')
  const [pendingOnly, setPendingOnly] = useState(false)
  useEffect(() => { setTab('items'); setPendingOnly(false) }, [node.id])
  const zh = lang === 'zh'
  const children = nodes.filter(n => n.parentId === node.id)
  const parent = nodes.find(n => n.id === node.parentId)
  const evidence = node.workItems.flatMap(item => item.evidences.map(ev => ({ ...ev, item: item.title })))
  const progress = averagePeopleAxisProgress([node])
  const act = (fn: () => void) => { onAction(); fn() }
  const firstSubmissionItem = node.workItems.find(item => data?.evidenceItemPermissions[item.id])
  return <div className="axis-detail-content">
    {node.canEditCardStyle && <button type="button" className="axis-secondary-button" onClick={() => data?.onEditCard?.(node.id)}>编辑卡片</button>}
    <div className="axis-detail-profile"><AxisAvatar person={node.person} /><div><h2>{node.person.name}</h2><p>{node.roleTitle}</p></div></div>
    {data && <div className="axis-rank-row"><span>{responsibilityLevelLabel(data.level, lang)}</span><AxisOriginBadge origin={node.nodeOrigin} lang={lang} />{data.isMine && <b>{zh ? '我负责' : 'My role'}</b>}</div>}
    {node.nodeOrigin === 'subordinate' && <p className="axis-muted">{zh ? `下辖挂载点 · ${parent?.person.name || '直属上级'}` : `Subordinate attachment · ${parent?.person.name || 'Parent'}`}</p>}
    {data && <div className="axis-node-permissions" data-testid="axis-node-permissions" aria-label={zh ? '当前权限' : 'Current permissions'}>
      <span className={data.canReadEvidence ? 'is-allowed' : ''}>{zh ? data.canReadEvidence ? '可查看材料' : '不可查看材料' : data.canReadEvidence ? 'Read evidence' : 'No evidence access'}</span>
      <span className={data.canSubmitEvidence ? 'is-allowed' : ''}>{zh ? data.canSubmitEvidence ? '可提交材料' : '不可提交材料' : data.canSubmitEvidence ? 'Submit evidence' : 'No submissions'}</span>
      <span className={data.canAddSubordinate ? 'is-allowed' : ''}>{zh ? data.canAddSubordinate ? '可新增下级' : '不可新增下级' : data.canAddSubordinate ? 'Add subordinates' : 'No new subordinates'}</span>
      <span className={data.canAddWorkItem ? 'is-allowed' : ''}>{zh ? data.canAddWorkItem ? '可新增事项' : '不可新增事项' : data.canAddWorkItem ? 'Add work items' : 'No new work items'}</span>
    </div>}
    {data?.canEdit && <div className="axis-person-management">
      {data.canAddSubordinate && <button className="axis-secondary-button" onClick={() => act(() => data.onAddChild(node.id))}><Plus size={18} />{zh ? '新增下级' : 'Add subordinate'}</button>}
      <button className="axis-secondary-button" onClick={() => act(() => data.onEditPerson(node.id))}><Pencil size={18} />{zh ? '编辑人员' : 'Edit person'}</button>
    </div>}
    {node.aiContext?.summary && <p className="axis-detail-description">{node.aiContext.summary}</p>}
    <div className="axis-detail-progress"><strong>{progress}%</strong><AxisProgress value={progress} /></div>
    <p className="axis-muted">{node.workItems.length} {zh ? '个事项' : 'items'} · {children.length} {zh ? '位下级' : 'subordinates'}</p>
    <div className="axis-segment axis-detail-tabs" role="tablist" aria-label={zh ? '节点内容' : 'Node content'}>
      {([['items', zh ? '事项' : 'Items'], ['evidence', zh ? '材料' : 'Evidence'], ['people', zh ? '协作' : 'People']] as const).map(([id, label]) =>
        <button key={id} role="tab" aria-selected={tab === id} disabled={id === 'evidence' && !data?.canReadEvidence} onClick={() => setTab(id)}>{label}</button>)}
    </div>
    <div className="axis-detail-tabpanel" role="tabpanel" aria-label={zh ? tab === 'items' ? '事项' : tab === 'evidence' ? '材料' : '协作' : tab}>
      {tab === 'items' && <div className="axis-detail-items">
        {node.workItems.map(item => <div className="axis-detail-item" id={'axis-detail-matter-' + item.id} key={item.id}>
          <AxisMatter item={item} lang={lang} />
          <div className="axis-item-meta"><span>{item.dueDate || (zh ? '未设截止日期' : 'No due date')} · {item.evidenceLoadError ? '材料读取失败' : `${item.evidences.length} ${zh ? '份材料' : 'files'}`}</span>
            {data?.evidenceItemPermissions[item.id] && <button onClick={() => act(() => onAddEvidence(item.id))}>{zh ? '提交材料' : 'Submit evidence'}</button>}
            {data?.canEdit && onEditMatter && <button data-testid={`axis-matter-edit-${item.id}`} onClick={() => act(() => onEditMatter(node.id, item.id))}>{zh ? '编辑' : 'Edit'}</button>}
            {data?.canEdit && onDeleteMatter && <button data-testid={`axis-matter-delete-${item.id}`} onClick={() => act(() => onDeleteMatter(node.id, item.id))}>{zh ? '删除' : 'Delete'}</button>}
          </div>
        </div>)}
        {!node.workItems.length && <p className="axis-empty-text">{zh ? '暂无事项，为这位负责人添加第一项工作。' : 'No work items yet.'}</p>}
      </div>}
      {tab === 'evidence' && <div className="axis-evidence-list">
        {firstSubmissionItem && <button className="axis-primary-button" onClick={() => act(() => onAddEvidence(firstSubmissionItem.id))}><Plus size={18} />{zh ? '提交材料' : 'Submit evidence'}</button>}
        <label><input type="checkbox" checked={pendingOnly} onChange={e => setPendingOnly(e.target.checked)} /> 仅看待审核材料</label>
        {pendingOnly && evidence.length > 0 && !evidence.some(ev => ev.status === 'awaiting_review') && <small>暂无待审核材料</small>}
        {evidence.filter(ev => !pendingOnly || ev.status === 'awaiting_review').map(ev => <EvidenceRow key={ev.id} ev={ev} onReloaded={onReloadEvidence} />)}
        {node.workItems.filter(item => item.evidenceLoadError).map(item => <p key={item.id} role="alert">{item.title} · 材料读取失败：{item.evidenceLoadError} <button type="button" onClick={onReloadEvidence}>重试</button></p>)}
        {!evidence.length && !node.workItems.some(item => item.evidenceLoadError) && <p className="axis-empty-text">{zh ? '暂无提交材料。可在事项下提交交付材料。' : 'No evidence submitted yet.'}</p>}
      </div>}
      {tab === 'people' && <div className="axis-people-list">
        {parent && <><h3>{zh ? '直属上级' : 'Parent owner'}</h3><PersonRow node={parent} onClick={() => onSelect(parent.id)} /></>}
        <h3>{zh ? '下级责任人' : 'Subordinate owners'}</h3>
        {children.map(child => <PersonRow key={child.id} node={child} onClick={() => onSelect(child.id)} />)}
        {!children.length && <p className="axis-empty-text">{zh ? '暂无下级责任人' : 'No subordinate owners'}</p>}
      </div>}
    </div>
    <div className="axis-detail-actions">
      {data?.canAddWorkItem ? <button className="axis-primary-button" onClick={() => act(() => data.onAddWorkItem(node.id))}><Plus size={18} />{zh ? '添加事项' : 'Add work item'}</button>
        : <span className="axis-read-only"><ShieldCheck size={18} />{zh ? data?.canEdit ? '不可新增事项' : '只读' : data?.canEdit ? 'No new work items' : 'Read-only'}</span>}
      {data?.canRelink && <button className="axis-text-button" onClick={() => act(() => data.onToggleLinking(node.id))}><GitBranch size={18} />{zh ? '管理责任关系' : 'Manage relationship'}</button>}
    </div>
  </div>
}

const PersonRow: React.FC<{ node: PeopleAxisNode; onClick: () => void }> = ({ node, onClick }) => {
  return <button className="axis-person-row" onClick={onClick}><AxisAvatar person={node.person} small /><span><strong>{node.person.name}</strong><small>{node.roleTitle}</small></span><ChevronRight size={18} /></button>
}

export function ResponsibilityWorkspace(p: Props) {
  const zh = p.lang === 'zh'
  const [mode, setMode] = useState<'chain' | 'overview'>('overview')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [focusToken, setFocusToken] = useState(0)
  const selected = p.nodes.find(n => n.id === p.selectedId)
  const selectedData = p.canvas.nodes.find(n => n.id === p.selectedId)?.data as PersonNodeData | undefined
  const allData = useMemo(() => new Map(p.canvas.nodes.filter(n => n.type === 'person' || n.type === 'foldedRow').map(n => [n.id, n.data as PersonNodeData])), [p.canvas.nodes])
  const summaryNodes = p.isProject ? p.nodes : p.projectSummaries.flatMap(project => project.nodes)
  const count = summaryNodes.reduce((sum, n) => sum + n.workItems.length, 0)
  useEffect(() => { setSettingsOpen(false) }, [p.projectId])
  useEffect(() => {
    if (p.canvas.linkingSourceNodeId) { setMode('overview') }
  }, [p.canvas.linkingSourceNodeId])
  const choose = (id: string) => {
    allData.get(id)?.onCardClick(id)
  }
  const detail = selected && <NodeDetails node={selected} data={selectedData} nodes={p.nodes} lang={p.lang}
    onSelect={id => { p.onSelect(id); if (mode === 'overview') p.onLocate?.(id) }} onAddEvidence={p.onAddEvidence} onAction={() => {}} onReloadEvidence={p.onReloadAxis ?? p.onReload}
    onEditMatter={p.onEditMatter} onDeleteMatter={p.onDeleteMatter} />
  const renderChain = () => {
    const sorted = [...p.nodes].sort((a, b) => a.orderOnAxis - b.orderOnAxis)
    const roots = sorted.filter(n => !n.parentId || !p.nodes.some(parent => parent.id === n.parentId))
    const seen = new Set<string>()
    const render = (node: PeopleAxisNode, depth = 0): React.ReactNode => {
      if (seen.has(node.id)) return null
      seen.add(node.id)
      const kids = sorted.filter(n => n.parentId === node.id)
      const expanded = p.expanded[node.id] !== false
      return <div className={`axis-chain-branch ${depth > 0 ? 'is-child' : ''}${node.nodeOrigin === 'subordinate' ? ' is-subordinate' : ''}`} key={node.id}>
        <article className={`axis-chain-card${node.nodeOrigin === 'subordinate' ? ' is-subordinate' : ''}`}>
          <button aria-label={`查看${node.person.name}的责任详情`} className="axis-chain-select" data-testid={`axis-chain-node-${node.id}`} data-node-origin={node.nodeOrigin || 'project'} onClick={() => choose(node.id)}>
            <div className="axis-rank-row"><span>{responsibilityLevelLabel(depth + 1, p.lang)}</span><AxisOriginBadge origin={node.nodeOrigin} lang={p.lang} />{allData.get(node.id)?.isMine ? <b>{zh ? '我负责' : 'My role'}</b> : allData.get(node.id)?.isScopeContext && <small>{zh ? '上级链路' : 'Reporting path'}</small>}</div>
            {node.cardConfig && <CardFields node={node} config={node.cardConfig} />}
            {!node.cardConfig && <div className="axis-person-heading"><AxisAvatar person={node.person} /><div className="axis-person-label"><strong>{node.person.name}</strong><span>{node.roleTitle}</span></div>
              {node.aiContext?.riskLevel === 'high' ? <span className="axis-status is-risk">{zh ? '需关注' : 'At risk'}</span> : <ChevronRight size={18} className="axis-muted-icon" />}
            </div>}
            {!node.cardConfig && <><AxisProgress value={averagePeopleAxisProgress([node])} label />
            {node.workItems[0] && <AxisMatter item={node.workItems[0]} lang={p.lang} />}
            <span className="axis-chain-count">{node.workItems.length} {zh ? '个事项' : 'items'}{kids.length > 0 ? ` · ${kids.length} ${zh ? '位下级' : 'subordinates'}` : ''}</span></>}
          </button>
          {node.canEditCardStyle && <button type="button" className="axis-text-button" onClick={() => allData.get(node.id)?.onEditCard?.(node.id)}>编辑卡片</button>}
          {allData.get(node.id)?.canEdit && <div className="axis-chain-management">
            {allData.get(node.id)?.canAddSubordinate && <button onClick={() => allData.get(node.id)?.onAddChild(node.id)}><Plus size={18} />{zh ? '新增下级' : 'Add subordinate'}</button>}
            <button onClick={() => allData.get(node.id)?.onEditPerson(node.id)}><Pencil size={18} />{zh ? '编辑人员' : 'Edit person'}</button>
            {allData.get(node.id)?.canRelink && <button onClick={() => allData.get(node.id)?.onToggleLinking(node.id)}><GitBranch size={18} />{zh ? '调整上级' : 'Change manager'}</button>}
          </div>}
          {kids.length > 0 && <button className="axis-chain-expand" aria-expanded={expanded} onClick={() => p.onToggleExpand(node.id)}>
            {expanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}{zh ? `${expanded ? '收起' : '展开'}下级` : 'Subordinates'}
          </button>}
        </article>
        {expanded && kids.map(child => render(child, depth + 1))}
      </div>
    }
    return <div className="axis-chain-scroll"><div className="axis-chain-list">
      {roots.length > 0 && <div className="axis-chain-final"><AxisAvatar person={p.finalOwner} small /><div><strong>{zh ? '终责' : 'Final owner'} · {p.finalOwner.name}</strong><span>{zh ? '项目终责 · 统筹各级负责人' : 'Project lead · accountable owner'}</span></div></div>}
      {roots.map(n => render(n))}
    </div></div>
  }
  return <section className="axis-theme axis-workspace" aria-label={zh ? '项目管理' : 'Project management'}>
    <header className="axis-workspace-header"><div><h1>{zh ? '人轴责任链' : 'Responsibility chain'}</h1><span className="axis-desktop-subtitle">{p.isProject ? p.projectName : (zh ? '每个项目独立分工，每份职责落实到人' : 'A separate responsibility chain for every project')}</span></div>
      <div className="axis-header-actions">
        <label className="axis-project-picker"><span className="sr-only">{zh ? '选择项目' : 'Select project'}</span>
          <select aria-label={zh ? '选择项目' : 'Select project'} value={p.projectId || 'all'} onChange={e => { const project = p.projects?.find(project => project.id === e.target.value); if (project) p.onSelectProject?.(project) }}>
            <option value="all">{zh ? '全部项目' : 'All projects'}</option>
            {p.projects?.filter(project => project.id !== 'all').map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
            {!p.projects?.some(project => project.id === p.projectId) && p.isProject && <option value={p.projectId}>{p.projectName}</option>}
          </select><ChevronDown size={18} />
        </label>
        {p.isProject && <button className="axis-icon-button" aria-label={zh ? '项目知识' : 'Project knowledge'} onClick={p.onOpenWiki}><BookOpen size={18} /></button>}
        {p.isProject && p.onOpenProjectSettings && <button className="axis-icon-button" data-testid="axis-project-settings" aria-label={zh ? '项目设置' : 'Project settings'} title={zh ? '项目设置' : 'Project settings'} onClick={p.onOpenProjectSettings}><Settings size={18} /></button>}
        {p.isProject && <button className="axis-icon-button" aria-label={zh ? '画布设置' : 'Canvas settings'} onClick={() => setSettingsOpen(true)}><MoreHorizontal size={18} /></button>}
        {p.canAdd && <button className="axis-primary-button" aria-label="添加责任人" onClick={p.onAdd}><Plus size={18} />{zh ? '添加成员' : 'Add person'}</button>}
      </div>
    </header>
    {p.isProject && <nav className="axis-quick-actions" aria-label={zh ? '人轴协作与检查' : 'Delegation and review'}>
      {p.onDelegate && <button className="axis-settings-row" onClick={p.onDelegate}><ShieldCheck size={18} />{zh ? '委托授权' : 'Manage delegations'}</button>}
      {p.onDisplaySettings && <button className="axis-settings-row" onClick={p.onDisplaySettings}>显示设置</button>}
      <button className="axis-settings-row" disabled={p.auditing} onClick={p.onAudit}><Check size={18} />{zh ? p.auditing ? '审计中…' : 'AI 审计' : 'AI responsibility audit'}</button>
    </nav>}
    <div className="axis-summary"><div className="axis-summary-progress"><strong>{p.isProject ? (zh ? p.scope === 'mine' ? '我的职责' : '项目全貌' : 'Responsibility') : (zh ? `${p.projectSummaries.length} 个项目` : `${p.projectSummaries.length} projects`)}</strong><AxisProgress value={p.isProject ? p.progress : averagePeopleAxisProgress(summaryNodes)} /><b>{p.isProject ? p.progress : averagePeopleAxisProgress(summaryNodes)}%</b></div>
      <span className="axis-summary-count"><Users size={18} />{summaryNodes.length} {zh ? '位负责人' : 'owners'}<span>·</span>{count} {zh ? '个事项' : 'items'}</span>
      <span className={`axis-sync ${p.syncing ? 'is-syncing' : ''}`} role="status"><i />{p.syncing ? (zh ? '同步中' : 'Syncing') : (zh ? '已同步' : 'Synced')}</span>
    </div>
    {p.error && <div className="axis-load-notice" role="status">{p.error}<button onClick={p.onReload}>{zh ? '重新加载' : 'Reload'}</button></div>}
    {p.isProject && <div className="axis-role-context"><div><span>{zh ? '我在此项目' : 'My role in this project'}</span><strong data-testid="axis-my-role">{p.roleLabel}</strong></div>
      <div className="axis-scope-switch" role="group" aria-label={zh ? '职责范围' : 'Responsibility scope'}>
        <button aria-pressed={p.scope === 'mine'} onClick={() => p.onScopeChange('mine')}>{zh ? '我的职责' : 'My responsibilities'}</button>
        <button aria-pressed={p.scope === 'project'} onClick={() => p.onScopeChange('project')}>{zh ? '项目全貌' : 'Whole project'}</button>
      </div>
    </div>}
    {!p.isProject ? <div className="axis-project-catalog" data-testid="axis-project-catalog">
      <p className="axis-catalog-intro">{zh ? '选择项目，查看你在该项目的岗位、责任范围与汇报关系。' : 'Choose a project to see your role, responsibilities and reporting path.'}</p>
      <div className="axis-project-grid">{p.projectSummaries.map(project => {
        const direct = responsibilityScope(project.nodes, project.ownedNodeIds.length ? new Set(project.ownedNodeIds) : null, p.currentUserId).direct
        const roles = [...new Set(project.nodes.filter(n => direct.has(n.id)).map(n => n.roleTitle))]
        const role = project.myRole === 'pm' ? (zh ? '项目 PM · 统筹项目' : 'Project PM') : roles.join(' / ') || (zh ? '项目成员 · 尚未分配职责' : 'Member · no assigned responsibility')
        return <button className="axis-project-card" key={project.id} data-testid={`axis-project-${project.id}`} onClick={() => p.onSelectProject?.(p.projects?.find(item => item.id === project.id) || { id: project.id, name: project.name, color: '#0058BE', description: '', active: true })}>
          <span className="axis-project-card-heading"><GitBranch size={18} /><strong>{project.name}</strong><ChevronRight size={18} /></span>
          <span className="axis-project-role">{zh ? '我的岗位' : 'My role'} · {role}</span>
          <AxisProgress value={averagePeopleAxisProgress(project.nodes)} label />
          <span className="axis-summary-count">{project.nodes.length} {zh ? '位负责人' : 'owners'} · {project.nodes.reduce((sum, n) => sum + n.workItems.length, 0)} {zh ? '个事项' : 'items'}</span>
          <span className="axis-project-enter">{zh ? '查看项目责任链' : 'Open responsibility chain'}<ArrowRight size={18} /></span>
        </button>
      })}</div>
      {!p.projectSummaries.length && <p className="axis-empty-text">{p.syncing ? (zh ? '正在加载项目…' : 'Loading projects…') : (zh ? '暂无可查看的项目。' : 'No visible projects.')}</p>}
    </div> : <div className="axis-workbench">
      <div className="axis-board">
        <div className="axis-view-toolbar"><div className="axis-segment axis-view-tabs" role="tablist" aria-label={zh ? '项目视图' : 'Project view'}>
          <button role="tab" aria-selected={mode === 'chain'} aria-controls="axis-view-panel" onClick={() => { p.canvas.onCancelLinking?.(); setMode('chain') }}>{zh ? '责任链' : 'Chain'}</button>
          <button role="tab" aria-selected={mode === 'overview'} aria-controls="axis-view-panel" onClick={() => { setMode('overview'); p.onSelect(null) }}>{zh ? '总览' : 'Overview'}</button>
        </div>
          {p.onOrderMode && <div className="axis-orientation" role="group" aria-label={zh ? '排列顺序' : 'Order'} data-testid="axis-order-mode">
            <button aria-pressed={(p.orderMode ?? 'tree') === 'tree'} title={zh ? '按责任关系的原有次序排列' : 'Original tree order'} onClick={() => p.onOrderMode?.('tree')}>{zh ? '树序' : 'Tree'}</button>
            <button aria-pressed={p.orderMode === 'time'} title={zh ? '同级负责人按最早事项日期从早到晚排列' : 'Order peers by earliest due date'} onClick={() => p.onOrderMode?.('time')}>{zh ? '时间序' : 'Time'}</button>
          </div>}
          {mode === 'overview' && <div className="flex items-center gap-2">
            <div className="axis-orientation" role="group" aria-label={zh ? '主轴方向' : 'Orientation'}>
              {(['vertical', 'horizontal'] as const).map(direction => <button key={direction} aria-pressed={p.canvas.orientation === direction} onClick={() => p.onOrientation(direction)}>
                {zh ? direction === 'vertical' ? '纵向' : '横向' : direction === 'vertical' ? 'Vertical' : 'Horizontal'}
              </button>)}
            </div>
            <div className="axis-orientation" role="group" aria-label={zh ? '连线样式' : 'Edge style'}>
              <button aria-pressed={p.edgeStyle !== 'straight'} onClick={() => p.onEdgeStyle('curve')}>
                {zh ? '曲线' : 'Curve'}
              </button>
              <button aria-pressed={p.edgeStyle === 'straight'} onClick={() => p.onEdgeStyle('straight')}>
                {zh ? '直线' : 'Straight'}
              </button>
            </div>
          </div>}
          {mode === 'overview' && !p.canvas.linkingSourceNodeId && (
            <span className="axis-toolbar-hint">
              {zh ? '拖到别人卡片上松手＝换上级（会先让你确认） · 拖到空白处＝挪位置' : 'Drop on a card = change manager (asks first) · Drag blank = move'}
            </span>
          )}
        </div>
        <div className="axis-view-panel" role="tabpanel" id="axis-view-panel" aria-label={zh ? mode === 'chain' ? '责任链' : '总览' : mode}>
          {p.nodes.length > 0 ? mode === 'chain' ? renderChain() : <div className="axis-overview" data-testid="axis-overview">
            {p.extraRoots && p.extraRoots.length > 0 && (
              <div className="axis-multi-root-notice" role="alert">
                {zh ? '该项目存在多个根节点，请联系管理员整理' : 'This project has multiple root nodes. Please ask an administrator to tidy it up.'}
              </div>
            )}
            <PeopleAxisFlowCanvas {...p.canvas} edgeStyle={p.edgeStyle} mobile={false} focusNodeId={p.selectedId} focusToken={focusToken} />
          </div> : <div className="axis-empty-state"><span className="axis-empty-icon"><GitBranch size={18} /></span>
            <h2>{p.syncing ? (zh ? '正在加载责任链…' : 'Loading…') : p.error ? (zh ? '暂时无法显示责任链' : 'Unable to load') : p.scope === 'mine' && !p.hasResponsibilities && !p.isProjectPM ? (zh ? '你在此项目尚未分配职责' : 'No assigned responsibilities') : (zh ? '从一位负责人开始' : 'Start with an owner')}</h2>
            <p>{zh ? p.scope === 'mine' && !p.hasResponsibilities && !p.isProjectPM ? '可切换项目全貌查看分工，或联系项目 PM 分配职责。' : '项目终责统筹，负责人逐级分工，事项落实到人。' : 'The project lead oversees a hierarchy of owners and their work.'}</p>
            {p.canAdd && !p.syncing && !(p.scope === 'mine' && !p.hasResponsibilities && !p.isProjectPM) && <><button className="axis-primary-button" onClick={p.onAdd}><Plus size={18} />{zh ? '先添加终责人' : 'Add final owner'}</button>
              <button className="axis-text-button" disabled={p.seeding} onClick={p.onSeed}>{p.seeding ? (zh ? '生成中…' : 'Creating…') : (zh ? '预览示例人轴' : 'Create a sample axis')}</button></>}
          </div>}
        </div>
      </div>
      {selected && <aside className="axis-inspector" data-testid="axis-inspector"><div className="axis-inspector-title"><h2>{zh ? '节点详情' : 'Node details'}</h2>
        {selected && <button className="axis-icon-button" aria-label="关闭详情" onClick={() => p.onSelect(null)}><X size={18} /></button>}</div>
        {detail || <div className="axis-inspector-empty"><Users size={18} /><p>{zh ? '选择一位负责人' : 'Select an owner'}</p><small>{zh ? '查看事项、材料与协作关系' : 'Explore work items, evidence and relationships'}</small></div>}
      </aside>}
    </div>}
    {settingsOpen && <AxisDialog title={zh ? '画布设置' : 'Canvas settings'} onClose={() => setSettingsOpen(false)}><div className="axis-settings"><h2>{zh ? '画布设置' : 'Canvas settings'}</h2>
      <p className="axis-muted">{zh ? '浏览方式随时切换，责任关系保持同步。' : 'Switch views while keeping the same responsibility data.'}</p>
      <button className="axis-settings-row" onClick={() => { p.canvas.onResetLayout(); setSettingsOpen(false) }}><RefreshCw size={18} />{zh ? '重置卡片布局' : 'Reset card layout'}</button>
      {p.onPullAll && <button className="axis-settings-row" data-testid="axis-pull-all" onClick={() => { p.onPullAll?.(); setSettingsOpen(false) }}><Users size={18} />{zh ? '全部拉到人轴' : 'Pull everyone to the axis'}</button>}
      {p.onResetFold && <button className="axis-settings-row" data-testid="axis-reset-fold" onClick={() => { p.onResetFold?.(); setSettingsOpen(false) }}><RefreshCw size={18} />{zh ? '恢复默认折叠' : 'Restore default folding'}</button>}
    </div></AxisDialog>}
  </section>
}
