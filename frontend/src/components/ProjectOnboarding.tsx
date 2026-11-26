import React, { useEffect, useState } from 'react';
import { ApiError, apiRequest } from '../api/client';
import { getProjectTree, listAllNodeEvidence, listProjectMembers, type BackendTreeNode } from '../api/backend';
import { listReportSummaries } from '../api/manage';
import { readAllProjectTasks } from '../utils/projectTasks';

const steps = [
  ['首条普通待办', 'has_task'], ['同事已加入', 'has_member'],
  ['建立终责根', 'has_root'], ['分配成员职责', 'has_responsibility'],
  ['审核首份材料', 'has_reviewed_evidence'], ['发布首份汇总', 'has_published_report'],
] as const;
type Fact = boolean | null;

async function loadFacts(id: number, signal: AbortSignal): Promise<Fact[]> {
  try {
    const result = await apiRequest<{ steps?: Record<string, boolean> } & Record<string, unknown>>(`/projects/${id}/onboarding`, { signal });
    const values = result.steps ?? result;
    if (!steps.some(([, key]) => typeof values[key] === 'boolean')) throw new Error('项目引导数据格式不匹配');
    return steps.map(([, key]) => typeof values[key] === 'boolean' ? values[key] as boolean : null);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404) throw error;
  }
  const [tasks, members, tree, summaries] = await Promise.allSettled([
    readAllProjectTasks(id, signal), listProjectMembers(id), getProjectTree(id), listReportSummaries(id),
  ]);
  signal.throwIfAborted();
  const nodes: BackendTreeNode[] = [];
  function visit(node: BackendTreeNode) { nodes.push(node); node.children?.forEach(visit); }
  if (tree.status === 'fulfilled') tree.value.nodes.forEach(visit);
  let reviewed: Fact = tree.status === 'fulfilled' ? false : null;
  for (const node of nodes) {
    signal.throwIfAborted();
    try {
      const items = await listAllNodeEvidence(node.id);
      if (items.some(item => ['approved', 'adopted', 'accepted', 'rejected'].includes(item.status ?? ''))) { reviewed = true; break; }
    } catch { reviewed = null; }
  }
  return [
    tasks.status === 'fulfilled' ? tasks.value.some(task => !task.readonlyProjection) : null,
    members.status === 'fulfilled' ? members.value.items.length > 1 : null,
    tree.status === 'fulfilled' ? nodes.some(node => node.node_type_key === 'person' && !node.parent_id && !!node.assignees?.length) : null,
    tree.status === 'fulfilled' ? nodes.some(node => node.node_type_key === 'person' && !!node.parent_id && !!node.assignees?.length) : null,
    reviewed, summaries.status === 'fulfilled' ? !!summaries.value.latest_published : null,
  ];
}

const instructions = [
  '在本项目保存一条可编辑的待办。',
  '邀请同事加入，成员名单会显示已接受的人。',
  '在人轴为项目设置终责负责人。',
  '在终责根下建立成员责任节点，绑定具体负责人。',
  '进入责任事项查看原件，采纳或退回成员提交的材料。',
  '在汇报中心生成项目汇总，经审核后发布。',
];
export function ProjectOnboarding({ projectId, userId, revision, actions }: {
  projectId: number; userId: string; revision: number; actions: Array<(() => void) | undefined>;
}) {
  const key = `project-guide:${userId}:${projectId}`;
  const [hidden, setHidden] = useState(() => localStorage.getItem(key) === 'later');
  const [expanded, setExpanded] = useState(true);
  const [facts, setFacts] = useState<Fact[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (hidden) return;
    const controller = new AbortController();
    setError(false);
    void loadFacts(projectId, controller.signal).then(items => {
      if (!controller.signal.aborted) setFacts(items);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [hidden, projectId, revision, attempt]);
  function toggle() {
    if (hidden) localStorage.removeItem(key); else localStorage.setItem(key, 'later');
    setHidden(!hidden);
  }
  if (hidden) return <button type="button" className="text-sm text-primary underline" onClick={toggle}>继续项目引导</button>;
  return <details open={expanded} onToggle={event => setExpanded(event.currentTarget.open)} className="rounded-xl border border-outline-variant p-3 bg-surface-container-lowest">
    <summary className="cursor-pointer font-medium">玩转项目 6 步 {facts && <span>{facts.filter(Boolean).length} / 6</span>}</summary>
    {error ? <button type="button" onClick={() => setAttempt(v => v + 1)}>引导载入失败，重试</button> :
      <ol className="my-3 grid gap-2 sm:grid-cols-3">{steps.map(([label], index) =>
        <li key={label} className="rounded-lg bg-surface-container-low p-2 text-sm"><span aria-label={facts?.[index] ? '已完成' : facts?.[index] === false ? '待完成' : '尚未确认'}>{facts?.[index] ? '✓' : facts?.[index] === false ? '○' : '…'}</span> {actions[index] && !facts?.[index]
          ? <button type="button" className="font-medium text-primary underline" onClick={actions[index]}>{label}</button> : label}
          <p className="mt-1 text-xs text-on-surface-variant">{instructions[index]}</p></li>)}</ol>}
    <button type="button" className="text-xs text-on-surface-variant underline" onClick={toggle}>暂时跳过</button>
  </details>;
}
