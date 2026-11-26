import { useProjectTaskList } from '../../../utils/projectTasks';
import React, { useEffect, useState, useMemo } from 'react';
import { WorkbenchOverview } from '../../../components/WorkbenchOverview';
import { WorkAssistantEntry } from '../../../components/WorkAssistantEntry';
import { TaskTrendCard } from '../../../components/TaskTrendCard';
import type { TaskWorkspaceScope } from '../../../utils/taskWorkspace';
import {
  emptyTrash,
  listMyCompanies,
  listTrashTasks,
  purgeTrashTask,
  restoreTask,
  type BackendTask,
} from '../../../api/backend';
import { ApiError } from '../../../api/client';
import { getMyPermissions } from '../../../api/shell';
import { mapTask } from '../../../api/mappers';
import { Task, Project, Activity, UserProfile, Language, Status } from '../../../types';
import { AppIcon } from '../../ui/AppIcon';
import { MobileInput } from '../../ui/MobileField';
import { MobileListGroup, MobileListItem } from '../../ui/MobileList';
import { MobileEmptyState, MobileLoadingState } from '../../ui/MobileState';
import { MobileConfirm } from '../../ui/MobileConfirm';

// -------------------------------------------------------------
// 05 & 06 移动端工作台 (员工工作台 / 管理者工作台模式)
// -------------------------------------------------------------
export interface MobileWorkbenchProps {
  companyId?: number | null;
  user: UserProfile;
  tasks: Task[];
  projects: Project[];
  currentProject: Project;
  activities: Activity[];
  onSelectTask: (task: Task) => void;
  onOpenNewTask: () => void;
  onOpenQuickAdd: () => void;
  onOpenSearch: () => void;
  onNavigateToTasks: () => void;
  onNavigateToKanban: (scope?: TaskWorkspaceScope) => void;
  onNavigateToCalendar: () => void;
  onNavigateToStatistics: () => void;
  onNavigateToTrash: () => void;
  onNavigateToAxis?: () => void;
  onNavigateToAssistant?: (action: 'progress' | 'reports') => void;
  onOpenProject?: (project: Project) => void;
  onOpenProjects?: () => void;
  onToggleTaskCompletion?: (task: Task) => void;
  onEditScheduledTask?: (task: Task) => void;
  onOpenNewTaskWithDate?: (date: string) => void;
  lang?: Language;
}

export const MobileWorkbenchScreen: React.FC<MobileWorkbenchProps> = ({
  user, companyId,
  tasks,
  projects,
  currentProject,
  activities,
  onSelectTask,
  onOpenNewTask,
  onOpenQuickAdd,
  onOpenSearch,
  onNavigateToTasks,
  onNavigateToKanban,
  onNavigateToCalendar,
  onNavigateToStatistics,
  onNavigateToTrash,
  onNavigateToAxis,
  onNavigateToAssistant,
  onOpenProject,
  onOpenProjects,
  onToggleTaskCompletion,
  onEditScheduledTask,
  onOpenNewTaskWithDate,
  lang = 'zh',
}) => {
  // 角色工作台模式切换：员工工作台 (05) vs 管理者工作台 (06)
  // 管理者口径以服务端为准：具体项目看 /my-permissions（项目 PM 或公司超管）；
  // 「全部项目」汇总没有单个项目，看公司身份（超管或组织负责人）。
  // 前端 UserProfile.role 只是展示用占位（mapUser 固定为「成员」），不能拿来判权。
  const [isManagerRole, setIsManagerRole] = useState(false);
  const [workbenchMode, setWorkbenchMode] = useState<'employee' | 'manager'>('employee');

  useEffect(() => {
    setIsManagerRole(false);
    setWorkbenchMode('employee');
    const projectId = Number(currentProject.id);
    let lookup: Promise<boolean>;
    if (Number.isInteger(projectId) && projectId > 0) {
      lookup = getMyPermissions(projectId).then((perms) => Boolean(perms.is_pm || perms.is_superadmin));
    } else if (currentProject.id === 'all') {
      lookup = listMyCompanies().then((res) =>
        (res.items || []).filter(c => companyId == null ? c.id === res.items[0]?.id : c.id === companyId)
          .some(c => Boolean(c.my_membership?.is_super_admin || c.my_membership?.is_org_leader)),
      );
    } else {
      return;
    }
    let cancelled = false;
    void lookup
      .then((manager) => {
        if (cancelled) return;
        setIsManagerRole(manager);
        setWorkbenchMode(manager ? 'manager' : 'employee');
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [currentProject.id, companyId]);

  const ids = currentProject.id === 'all' ? projects.filter(p => Number(p.id) > 0).map(p => p.id).join(',') : currentProject.id;
  const risk = useProjectTaskList(workbenchMode === 'manager' ? ids : '', tasks);
  const managerLoading = workbenchMode === 'manager' && !!ids && !risk.tasks;
  const visibleTasks = workbenchMode === 'manager' ? risk.tasks ?? [] : tasks;
  const todayStr = useMemo(() => { const day=new Date(); return `${day.getFullYear()}-${String(day.getMonth()+1).padStart(2,'0')}-${String(day.getDate()).padStart(2,'0')}`; }, []);

  // 任务分流统计（真实可见数据）
  const stats = useMemo(() => {
    const total = visibleTasks.length;
    const pending = visibleTasks.filter((t) => t.status === 'To Do');
    const inProgress = visibleTasks.filter((t) => t.status === 'In Progress');
    const done = visibleTasks.filter((t) => t.status === 'Done');
    const dueToday = visibleTasks.filter((t) => t.dueDate === todayStr && t.status !== 'Done');
    const overdue = visibleTasks.filter((t) => t.dueDate && t.dueDate < todayStr && t.status !== 'Done');
    const highPriority = visibleTasks.filter((t) => t.priority === 'High' && t.status !== 'Done');

    return {
      total,
      pending,
      inProgress,
      done,
      dueToday,
      overdue,
      highPriority,
    };
  }, [visibleTasks, todayStr]);

  return (
    <div className="flex-1 flex flex-col w-full h-full overflow-y-auto pb-16 bg-surface text-on-surface">
      {/* 顶部工作台头部 */}
      <div className="bg-surface-container-lowest px-5 pt-4 pb-3 border-b border-outline-variant shrink-0">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            {user.avatar ? (
              <img
                src={user.avatar}
                alt={user.name}
                className="w-10 h-10 rounded-full object-cover shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-primary-container text-primary font-medium text-sm flex items-center justify-center shrink-0">
                {user.name.slice(0, 1)}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-sm font-medium truncate text-on-surface">
                {user.name}
              </div>
              <button type="button" aria-label="项目列表" onClick={onOpenProjects}
                className="min-h-[44px] max-w-full flex items-center gap-1 text-[11px] text-on-surface-variant">
                <AppIcon name="folder" size={14} /><span className="truncate">{currentProject.name}</span><AppIcon name="chevron-right" size={14} />
              </button>
            </div>
          </div>


        </div>

        {/* 员工 (05) 与 管理者 (06) 视图切换 */}
        {isManagerRole && (
          <div className="flex p-0.5 bg-surface-container rounded-xl mt-3">
            <button
              type="button"
              onClick={() => setWorkbenchMode('employee')}
              className={`flex-1 min-h-[34px] rounded-lg text-xs font-medium transition-ink ${
                workbenchMode === 'employee'
                  ? 'bg-surface-container-lowest text-primary shadow-xs'
                  : 'text-on-surface-variant'
              }`}
            >
              员工待办视图
            </button>
            <button
              type="button"
              onClick={() => setWorkbenchMode('manager')}
              className={`flex-1 min-h-[34px] rounded-lg text-xs font-medium transition-ink ${
                workbenchMode === 'manager'
                  ? 'bg-surface-container-lowest text-primary shadow-xs'
                  : 'text-on-surface-variant'
              }`}
            >
              管理者全貌视图
            </button>
          </div>
        )}
      </div>

      <div className="p-4 space-y-4">
        <section aria-label="重点待办与跟进" className="space-y-4">
            {/* 聚焦：今日待办与紧急事项（Apple 独立任务卡片） */}
            <div className="space-y-2.5">
              <div className="px-1 flex items-center justify-between">
                <h2 className="text-[13px] font-medium text-on-surface-variant">重点待办与跟进</h2>
              </div>
              {tasks.filter((t) => t.status !== 'Done').length === 0 ? (
                <div className="p-5 text-center text-xs text-on-surface-variant rounded-[14px] bg-white dark:bg-[#1c1c1e] border border-black/[0.06] dark:border-white/[0.08]">
                  暂无待办事项
                </div>
              ) : (
                <div className="space-y-2.5">
                  {tasks
                    .filter((t) => t.status !== 'Done')
                    .sort((a, b) => `${a.dueDate || '9999-12-31'}T${a.dueTime || '23:59'}`.localeCompare(`${b.dueDate || '9999-12-31'}T${b.dueTime || '23:59'}`))
                    .slice(0, 5)
                    .map((task) => {
                      const barClass = task.priority === 'High'
                        ? 'bg-[#ff3b30] dark:bg-[#ff453a]'
                        : task.priority === 'Medium'
                          ? 'bg-[#ff9500] dark:bg-[#ff9f0a]'
                          : 'bg-[#007aff] dark:bg-[#0a84ff]';
                      return (
                        <div
                          key={task.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => onSelectTask(task)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onSelectTask(task);
                            }
                          }}
                          className="w-full p-3.5 rounded-[14px] bg-white dark:bg-[#1c1c1e] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_1px_3px_rgba(0,0,0,0.04)] active:scale-[0.99] transition-all flex items-center gap-2.5 text-left cursor-pointer"
                        >
                          <span aria-hidden="true" className={`w-1 self-stretch min-h-[34px] rounded-full shrink-0 ${barClass}`} />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleTaskCompletion?.(task);
                            }}
                            className="min-h-[44px] min-w-[40px] -my-2 flex items-center justify-center text-on-surface-variant hover:text-secondary shrink-0"
                            aria-label="完成任务"
                          >
                            <div className="w-5 h-5 rounded-full border-2 border-outline flex items-center justify-center" />
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="text-[15px] font-semibold text-on-surface leading-snug break-words">
                              {task.title}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 mt-1">
                              {task.dueDate && (
                                <span
                                  className={`text-[11px] tabular-nums ${
                                    task.dueDate < todayStr ? 'text-error font-medium' : 'text-on-surface-variant'
                                  }`}
                                >
                                  {task.dueDate === todayStr ? '今日到期' : task.dueDate}
                                </span>
                              )}
                              {task.priority === 'High' && (
                                <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-[#ff3b30]/12 text-[#ff3b30] dark:bg-[#ff453a]/20 dark:text-[#ff6961] font-medium">
                                  <span className="w-1.5 h-1.5 rounded-full bg-current" />高优
                                </span>
                              )}
                            </div>
                          </div>
                          <AppIcon name="chevron-right" size={16} className="text-outline/70 shrink-0" />
                        </div>
                      );
                    })}
                </div>
              )}
              {tasks.filter((t) => t.status !== 'Done').length > 5 && (
                <p className="px-1 text-xs text-outline">
                  {`显示前 5 项待办，共 ${tasks.filter((t) => t.status !== 'Done').length} 项`}
                </p>
              )}
            </div>
            <div className="space-y-2.5">
              <div className="px-1">
                <h2 className="text-[13px] font-medium text-on-surface-variant">已完成</h2>
              </div>
              {tasks.filter((t) => t.status === 'Done').length === 0 ? (
                <div className="p-4 text-center text-xs text-on-surface-variant rounded-[14px] bg-white dark:bg-[#1c1c1e] border border-black/[0.06] dark:border-white/[0.08]">
                  暂无已完成事项
                </div>
              ) : (
                <div className="space-y-2">
                  {tasks
                    .filter((t) => t.status === 'Done')
                    .map((task) => (
                      <div
                        key={`done-${task.id}`}
                        role="button"
                        tabIndex={0}
                        onClick={() => onSelectTask(task)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectTask(task);
                          }
                        }}
                        className="w-full p-3.5 rounded-[14px] bg-white/80 dark:bg-[#1c1c1e]/80 border border-black/[0.05] dark:border-white/[0.07] flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        <button
                          type="button"
                          data-testid={`workbench-uncomplete-${task.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleTaskCompletion?.(task);
                          }}
                          className="min-h-[44px] min-w-[40px] -my-2 flex items-center justify-center text-secondary shrink-0"
                          aria-label="标为未完成"
                        >
                          <div className="w-5 h-5 rounded-full border-2 border-[#34c759] bg-[#34c759] text-white flex items-center justify-center">
                            <AppIcon name="check" size={14} />
                          </div>
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="text-[15px] font-medium ink-done break-words">{task.title}</div>
                          <div className="text-[11px] text-on-surface-variant mt-0.5">已完成 · 点击圆圈可撤销</div>
                        </div>
                        <AppIcon name="chevron-right" size={16} className="text-outline/60 shrink-0" />
                      </div>
                    ))}
                </div>
              )}
              <p className="px-1 text-xs text-outline">已完成事项仍保留在工作台，可点圆圈撤销完成。</p>
            </div>
        </section>
        {onNavigateToAssistant && <WorkAssistantEntry onOpen={onNavigateToAssistant} lang={lang} />}
        <section aria-label="待办汇总" className="grid grid-cols-3 gap-2.5">
          {[{label:'待办事项',count:stats.pending.length+stats.inProgress.length,scope:'pending' as const},
            {label:'今日到期',count:stats.dueToday.length,scope:'today' as const},
            {label:'已逾期',count:stats.overdue.length,scope:'overdue' as const}].map(item=><button key={item.label} type="button" onClick={()=>onNavigateToKanban(item.scope)}
              className="min-h-[80px] rounded-2xl border border-outline-variant bg-surface-container-lowest flex flex-col justify-center items-center gap-1">
              <span className="text-[11px] text-on-surface-variant">{item.label}</span><span className="text-xl font-medium text-primary">{managerLoading ? '—' : item.count}</span>
            </button>)}
        </section>
        <TaskTrendCard projectId={currentProject.id} tasks={tasks} />
        <WorkbenchOverview tasks={tasks} projects={projects} currentProject={currentProject}
          onSelectTask={onSelectTask} onEditScheduledTask={onEditScheduledTask} onOpenNewTaskWithDate={onOpenNewTaskWithDate}
          onOpenCalendar={onNavigateToCalendar} onOpenProject={onOpenProject} />
        <button type="button" onClick={onOpenNewTask} className="min-h-[48px] w-full rounded-2xl bg-primary text-on-primary font-medium flex items-center justify-center gap-2">
          <AppIcon name="plus" size={18} /><span>新建任务</span>
        </button>
        {workbenchMode === 'manager' && (
          /* ---------------- 06: 管理者工作台主体 ---------------- */
          <>
            {/* 管理者风险指标 */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-3 bg-surface-container-lowest rounded-2xl border border-outline-variant shadow-xs flex flex-col items-center justify-center text-center">
                <span className="text-[11px] text-error">逾期风险</span>
                <span className="text-xl font-medium text-error mt-0.5">
                  {managerLoading ? '—' : stats.overdue.length}
                </span>
              </div>

              <div className="p-3 bg-surface-container-lowest rounded-2xl border border-outline-variant shadow-xs flex flex-col items-center justify-center text-center">
                <span className="text-[11px] text-secondary">高优先待办</span>
                <span className="text-xl font-medium text-secondary mt-0.5">
                  {managerLoading ? '—' : stats.highPriority.length}
                </span>
              </div>

              <div
                role="button"
                tabIndex={0}
                onClick={onNavigateToStatistics}
                className="p-3 bg-surface-container-lowest rounded-2xl border border-outline-variant shadow-xs flex flex-col items-center justify-center text-center cursor-pointer active:bg-surface-container"
              >
                <span className="text-[11px] text-primary">事项总数</span>
                <span className="text-xl font-medium text-primary mt-0.5">
                  {managerLoading ? '—' : stats.total}
                </span>
              </div>
            </div>

            {/* 人轴与团队直达 */}
            {onNavigateToAxis && (
              <div
                role="button"
                tabIndex={0}
                onClick={onNavigateToAxis}
                className="p-4 rounded-2xl bg-primary text-on-primary shadow-sm flex items-center justify-between cursor-pointer active:opacity-95"
              >
                <div>
                  <div className="text-sm font-bold">人轴责任拓扑</div>
                  <div className="text-xs text-on-primary/75 mt-0.5">
                    查看直属下属、责任节点与逐级汇报链条
                  </div>
                </div>
                <AppIcon name="arrow-right" size={20} className="text-white" />
              </div>
            )}

            {/* 风险待审事项列表 */}
            <MobileListGroup
              title="重点风险与逾期事项"
              footer="数据来自项目实时同步，管理者可进入人轴下达指示或重新分配。"
            >
              {managerLoading ? <div className="p-4 text-sm">{risk.error ? <button onClick={risk.retry}>{risk.error} · 重试</button> : '正在读取项目风险…'}</div> : stats.overdue.length === 0 ? (
                <div className="p-4 text-center text-xs text-on-surface-variant">
                  当前项目无逾期滞纳事项
                </div>
              ) : (
                stats.overdue.slice(0, 5).map((task) => (
                  <MobileListItem
                    key={task.id}
                    leading={
                      <div className="w-2.5 h-2.5 rounded-full bg-error shrink-0" />
                    }
                    title={task.title}
                    subtitle={`截止日期: ${task.dueDate} · 已逾期`}
                    trailing={
                      <span className="text-xs text-error font-medium">需介入</span>
                    }
                    onClick={() => onSelectTask(task)}
                  />
                ))
              )}
            </MobileListGroup>

            {/* 项目动态与活动流 */}
            <MobileListGroup title="最近团队动态">
              {activities.length === 0 ? (
                <div className="p-4 text-center text-xs text-on-surface-variant">暂无活动记录</div>
              ) : (
                activities.slice(0, 5).map((act) => (
                  <MobileListItem
                    key={act.id}
                    leading={
                    <div className="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant">
                        <AppIcon name="clock" size={16} />
                      </div>
                    }
                    title={act.titleText}
                    subtitle={act.targetText}
                    trailing={
                      <span className="text-[11px] text-on-surface-variant">
                        {act.timestamp.slice(11, 16) || '刚刚'}
                      </span>
                    }
                    showChevron={false}
                  />
                ))
              )}
            </MobileListGroup>
          </>
        )}
      </div>
    </div>
  );
};

// -------------------------------------------------------------
// 64 回收站 (软删除任务恢复与分页列表)
// -------------------------------------------------------------
export const MobileTrashScreen: React.FC<{
  onRestored?: (restored: BackendTask) => void;
  onBack?: () => void;
  lang?: Language;
}> = ({ onRestored, onBack, lang = 'zh' }) => {
  const [trashTasks, setTrashTasks] = useState<BackendTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [emptying, setEmptying] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<{ type: 'single'; task: BackendTask } | { type: 'all' } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const lastPage = Math.max(1, Math.ceil(total / 50));
  const fetchTrash = async (targetPage = page) => {
    setLoading(true);
    setError(null);
    try {
      const res = await listTrashTasks({ page: targetPage, page_size: 50 });
      setPage(targetPage);
      setTotal(res.total);
      setTrashTasks(res.items || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '加载回收站失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTrash();
  }, []);

  const handleRestore = async (id: number) => {
    setBusyId(id);
    setError(null);
    try {
      const restored = await restoreTask(id);
      await fetchTrash(Math.min(page, Math.max(1, Math.ceil((total - 1) / 50))));
      setSuccessMsg(`任务「${restored.title}」已成功恢复`);
      onRestored?.(restored);
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '恢复任务失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmPurge = async () => {
    const target = confirmTarget;
    setConfirmTarget(null);
    if (!target) return;
    setError(null);
    if (target.type === 'single') {
      setBusyId(target.task.id);
      try {
        await purgeTrashTask(target.task.id);
        await fetchTrash(Math.min(page, Math.max(1, Math.ceil((total - 1) / 50))));
        setSuccessMsg(`任务「${target.task.title}」已彻底删除`);
        setTimeout(() => setSuccessMsg(null), 3000);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : '彻底删除失败');
      } finally {
        setBusyId(null);
      }
      return;
    }
    setEmptying(true);
    try {
      const res = await emptyTrash();
      await fetchTrash(1);
      setSuccessMsg(`回收站已清空（${res.deleted_count} 条）`);
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '清空回收站失败');
    } finally {
      setEmptying(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-surface text-on-surface">
      <header className="h-14 px-4 bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between shrink-0">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[48px] min-w-[48px] flex items-center justify-center -ml-2 text-on-surface-variant"
            aria-label="返回"
          >
            <AppIcon name="back" size={20} />
          </button>
        )}
        <h1 className="text-base font-semibold">回收站</h1>
        {total > 0 ? (
          <button
            type="button"
            disabled={emptying || loading || busyId !== null}
            onClick={() => setConfirmTarget({ type: 'all' })}
            className="min-h-[40px] px-2 text-xs font-medium text-error disabled:opacity-40"
          >
            {emptying ? '清空中…' : '清空'}
          </button>
        ) : (
          <div className="w-10" />
        )}
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {error && (
          <div className="p-3.5 rounded-xl bg-error-container text-error text-xs flex items-center gap-2">
            <AppIcon name="alert" size={16} />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="p-3.5 rounded-xl bg-green-50 text-green-700 text-xs flex items-center gap-2">
            <AppIcon name="check-circle" size={16} />
            <span>{successMsg}</span>
          </div>
        )}

        {/* 提示文案：30 天软删保留 */}
        <div className="p-3 bg-primary-container text-primary rounded-xl text-xs flex items-start gap-2">
          <AppIcon name="info" size={16} className="shrink-0 mt-0.5" />
          <span>
            回收站中的任务将保留 30 天，期间可随时一键恢复到项目待办中；逾期将由系统自动永久清除。
          </span>
        </div>

        <nav aria-label="回收站分页" className="flex justify-between items-center text-sm">
          <button disabled={loading || busyId !== null || page <= 1} onClick={() => void fetchTrash(page - 1)}>上一页</button>
          <span>{page} / {lastPage} · 共 {total} 个</span>
          <button disabled={loading || busyId !== null || page >= lastPage} onClick={() => void fetchTrash(page + 1)}>下一页</button>
        </nav>
        {loading ? (
          <MobileLoadingState message="载入回收站事项…" />
        ) : trashTasks.length === 0 ? (
          <MobileEmptyState
            title="回收站空空如也"
            description="最近未有被删除的任务"
          />
        ) : (
          <MobileListGroup title={`已删除任务 (${trashTasks.length})`}>
            {trashTasks.map((task) => (
              <MobileListItem
                key={task.id}
                title={task.title}
                subtitle={
                  task.deleted_at
                    ? `删除时间: ${task.deleted_at.slice(0, 16).replace('T', ' ')}`
                    : '已移至回收站'
                }
                showChevron={false}
                trailing={
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyId !== null || emptying || loading}
                      onClick={() => handleRestore(task.id)}
                      className="min-h-[38px] px-3 rounded-xl bg-primary text-white text-xs font-semibold flex items-center gap-1 active:opacity-90 disabled:opacity-40"
                    >
                      <AppIcon name="undo" size={14} />
                      <span>{busyId === task.id ? '处理中…' : '恢复'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId !== null || emptying || loading}
                      onClick={() => setConfirmTarget({ type: 'single', task })}
                      className="min-h-[38px] px-2.5 rounded-xl border border-outline-variant text-error text-xs font-medium active:opacity-80 disabled:opacity-40"
                    >
                      彻底删除
                    </button>
                  </div>
                }
              />
            ))}
          </MobileListGroup>
        )}
      </div>

      <MobileConfirm
        isOpen={confirmTarget !== null}
        title={confirmTarget?.type === 'all' ? '清空回收站？' : '彻底删除任务？'}
        message={
          confirmTarget?.type === 'all'
            ? `确定永久删除回收站中的全部 ${total} 条任务吗？此操作不可恢复。`
            : `确定永久删除「${confirmTarget?.type === 'single' ? confirmTarget.task.title : ''}」吗？删除后将无法恢复。`
        }
        confirmLabel={confirmTarget?.type === 'all' ? '清空回收站' : '彻底删除'}
        destructive
        onConfirm={() => void handleConfirmPurge()}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
};

// -------------------------------------------------------------
// 65 全局搜索 (事项 / 项目 / 分类跨维度搜索)
// -------------------------------------------------------------
export const MobileGlobalSearchScreen: React.FC<{
  tasks: Task[];
  projects: Project[];
  onSelectTask: (task: Task) => void;
  onSelectProject: (proj: Project) => void;
  onClose?: () => void;
  lang?: Language;
}> = ({ tasks, projects, onSelectTask, onSelectProject, onClose, lang = 'zh' }) => {
  const [query, setQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'tasks' | 'projects'>('all');

  const filteredTasks = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.toLowerCase();
    return tasks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q) ||
        (t.tag || '').toLowerCase().includes(q),
    );
  }, [tasks, query]);

  const filteredProjects = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.toLowerCase();
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q),
    );
  }, [projects, query]);

  return (
    <div className="flex flex-col h-full bg-surface text-on-surface">
      <header className="h-14 px-4 bg-surface-container-lowest border-b border-outline-variant flex items-center gap-2 shrink-0">
        <h1 className="text-base font-medium shrink-0">搜索</h1>
        <div className="flex-1">
          <MobileInput
            placeholder="搜索任务标题、项目、标签…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            clearable
            onClear={() => setQuery('')}
            autoFocus
            leading={<AppIcon name="search" size={18} />}
          />
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-2 text-sm text-primary font-medium shrink-0"
          >
            取消
          </button>
        )}
      </header>

      {/* 搜索分类过滤栏 */}
      <div className="px-4 py-2 bg-surface-container-lowest border-b border-outline-variant flex gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setFilterType('all')}
          className={`min-h-[34px] px-3.5 rounded-full text-xs font-medium transition-colors ${
            filterType === 'all'
              ? 'bg-primary text-white'
              : 'bg-surface-container text-on-surface-variant'
          }`}
        >
          全部结果
        </button>
        <button
          type="button"
          onClick={() => setFilterType('tasks')}
          className={`min-h-[34px] px-3.5 rounded-full text-xs font-medium transition-colors ${
            filterType === 'tasks'
              ? 'bg-primary text-white'
              : 'bg-surface-container text-on-surface-variant'
          }`}
        >
          事项 ({filteredTasks.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterType('projects')}
          className={`min-h-[34px] px-3.5 rounded-full text-xs font-medium transition-colors ${
            filterType === 'projects'
              ? 'bg-primary text-white'
              : 'bg-surface-container text-on-surface-variant'
          }`}
        >
          项目 ({filteredProjects.length})
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {!query.trim() ? (
          <div className="py-16 text-center text-xs text-on-surface-variant">
            请输入关键词检索事项待办、项目或相关标签
          </div>
        ) : filteredTasks.length === 0 && filteredProjects.length === 0 ? (
          <MobileEmptyState
            title="无匹配结果"
            description={`未找到与「${query}」相关的任务或项目`}
          />
        ) : (
          <>
            {/* 项目结果 */}
            {(filterType === 'all' || filterType === 'projects') && filteredProjects.length > 0 && (
              <MobileListGroup title={`匹配项目 (${filteredProjects.length})`}>
                {filteredProjects.map((p) => (
                  <MobileListItem
                    key={p.id}
                    leading={<AppIcon name="folder" size={20} className="text-primary" />}
                    title={p.name}
                    subtitle={p.description || '项目工作区'}
                    onClick={() => {
                      onSelectProject(p);
                      onClose?.();
                    }}
                  />
                ))}
              </MobileListGroup>
            )}

            {/* 任务结果 */}
            {(filterType === 'all' || filterType === 'tasks') && filteredTasks.length > 0 && (
              <MobileListGroup title={`匹配事项 (${filteredTasks.length})`}>
                {filteredTasks.map((t) => (
                  <MobileListItem
                    key={t.id}
                    leading={
                      <div
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          t.status === 'Done'
                            ? 'bg-green-500'
                            : t.status === 'In Progress'
                              ? 'bg-primary'
                              : 'bg-on-surface-variant'
                        }`}
                      />
                    }
                    title={t.title}
                    subtitle={
                      <div className="flex items-center gap-2 mt-0.5">
                        {t.dueDate && <span className="text-[11px] text-on-surface-variant">{t.dueDate}</span>}
                        {t.tag && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-surface-container text-on-surface-variant">
                            {t.tag}
                          </span>
                        )}
                      </div>
                    }
                    trailing={
                      <span className="text-[11px] text-on-surface-variant">
                        {t.status === 'Done' ? '已完成' : t.status === 'In Progress' ? '进行中' : '待办'}
                      </span>
                    }
                    onClick={() => {
                      // 详情以浮层打开在搜索页之上，关闭后回到搜索结果并保留关键词
                      onSelectTask(t);
                    }}
                  />
                ))}
              </MobileListGroup>
            )}
          </>
        )}
      </div>
    </div>
  );
};
