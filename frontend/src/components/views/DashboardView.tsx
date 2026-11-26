import React from 'react';
import { Task, Activity, Language, UserProfile, Project } from '../../types';
import { WorkbenchOverview } from '../WorkbenchOverview';
import { WorkAssistantEntry } from '../WorkAssistantEntry';
import { TaskTrendCard } from '../TaskTrendCard';
import type { TaskWorkspaceScope } from '../../utils/taskWorkspace';
import { getT } from '../../i18n';

interface DashboardViewProps {
  user: UserProfile;
  tasks: Task[];
  activities: Activity[];
  onSelectTask: (task: Task) => void;
  onOpenNewTask: () => void;
  onNavigateToTasks: () => void;
  onNavigateToKanban?: (scope?: TaskWorkspaceScope) => void;
  onEditScheduledTask?: (task: Task) => void;
  onOpenNewTaskWithDate?: (date: string) => void;
  onNavigateToPeopleAxis?: () => void;
  onNavigateToAssistant?: (action: 'progress' | 'reports') => void;
  lang: Language;
  projects?: Project[];
  currentProject?: Project;
  onOpenCalendar?: () => void;
  onOpenProject?: (project: Project) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  tasks,
  activities,
  onSelectTask,
  onOpenNewTask,
  onNavigateToTasks,
  onNavigateToKanban,
  onEditScheduledTask,
  onOpenNewTaskWithDate,
  onNavigateToPeopleAxis,
  onNavigateToAssistant,
  lang,
  projects = [], currentProject, onOpenCalendar, onOpenProject,
}) => {
  const t = getT(lang);

  const relativeDue = (value: string, time?: string) => {
    const due = new Date(`${value}T${time || '23:59'}:00`);
    if (Number.isNaN(due.getTime())) return value;
    const hours = Math.round((due.getTime() - Date.now()) / 3600000);
    if (hours < 0) return lang === 'zh' ? `已逾期 ${Math.abs(hours)} 小时` : `${Math.abs(hours)}h overdue`;
    if (hours < 24) return lang === 'zh' ? `${hours || 1} 小时后` : `in ${hours || 1}h`;
    const days = Math.round(hours / 24);
    return lang === 'zh' ? `${days} 天后` : `in ${days}d`;
  };

  // Dynamic calculations based on real tasks list
  const totalCount = tasks.length;
  const completedCount = tasks.filter((t) => t.status === 'Done').length;
  const inProgressCount = tasks.filter((t) => t.status === 'In Progress').length;
  const urgentCount = tasks.filter((t) => t.priority === 'High' && t.status !== 'Done').length;

  const completionPercentage = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  // Open tasks sorted by deadline, with undated tasks still available for follow-up.
  const upcomingTasks = tasks
    .filter((t) => t.status !== 'Done')
    .sort((a, b) => `${a.dueDate || '9999-12-31'}T${a.dueTime || '23:59'}`.localeCompare(`${b.dueDate || '9999-12-31'}T${b.dueTime || '23:59'}`))
    .slice(0, 5);

  // 今日聚焦：今天到期 + 逾期；今天全部完成时给正反馈
  const todayLocal = (() => {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mm}-${dd}`;
  })();
  const todayTasks = tasks.filter((t) => t.dueDate === todayLocal);
  const todayOpenCount = todayTasks.filter((t) => t.status !== 'Done').length;
  const overdueCount = tasks.filter(
    (t) => t.status !== 'Done' && t.dueDate && t.dueDate < todayLocal,
  ).length;
  const todayAllDone = todayTasks.length > 0 && todayOpenCount === 0;

  return (
    <div className="max-w-[1200px] mx-auto w-full pb-20 md:pb-8 animate-in fade-in duration-300">
        {/* Upcoming Deadlines (7 cols) */}
        <section aria-label={lang === 'zh' ? '重点待办与跟进' : 'Priority tasks and follow-ups'} className="mb-4 bg-surface-container-lowest dark:bg-surface-container p-6 rounded-xl border border-surface-variant dark:border-outline-variant shadow-sm dark:shadow-none">
          <div className="flex justify-between items-center mb-5">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-inherit">alarm</span>
              <h3 className="font-medium text-lg text-on-surface dark:text-on-surface tabular-nums">
                {lang === 'zh' ? '重点待办与跟进' : 'Priority tasks and follow-ups'}
              </h3>
            </div>
            <button
              onClick={onNavigateToTasks}
              className="text-primary dark:text-primary font-medium text-sm hover:underline flex items-center gap-1 tabular-nums"
            >
              <span>{t.viewAll}</span>
              <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
            </button>
          </div>

          <div className="space-y-2.5">
            {upcomingTasks.length === 0 ? (
              <div className="text-center py-8 text-on-surface-variant text-sm rounded-[14px] bg-surface dark:bg-surface-container-high/40">
                {lang === 'zh' ? '暂无待办截止任务' : 'No upcoming deadlines'}
              </div>
            ) : (
              upcomingTasks.map((task) => {
                const indicatorColor = task.priority === 'High'
                  ? 'bg-[#ff3b30] dark:bg-[#ff453a]'
                  : task.priority === 'Medium'
                    ? 'bg-[#ff9500] dark:bg-[#ff9f0a]'
                    : 'bg-[#007aff] dark:bg-[#0a84ff]';
                const statusBadge = task.status === 'In Progress'
                  ? { label: lang === 'zh' ? '进行中' : 'In Progress', cls: 'bg-[#ff9500]/12 text-[#c26a00] dark:bg-[#ff9f0a]/18 dark:text-[#ff9f0a]' }
                  : { label: lang === 'zh' ? '待办' : 'To Do', cls: 'bg-[#007aff]/10 text-[#007aff] dark:bg-[#0a84ff]/18 dark:text-[#64d2ff]' };

                return (
                  <div
                    key={task.id}
                    onClick={() => onSelectTask(task)}
                    className="flex items-center justify-between gap-4 p-4 rounded-[14px] bg-[#f9f9fb] dark:bg-[#2c2c2e]/75 border border-black/[0.06] dark:border-white/[0.08] shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:bg-white dark:hover:bg-[#2c2c2e] hover:border-primary/35 hover:shadow-[0_4px_14px_rgba(0,0,0,0.06)] transition-all cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5 overflow-hidden">
                      <span aria-hidden="true" className={`w-1 h-10 rounded-full ${indicatorColor} flex-shrink-0`}></span>
                      <div className="overflow-hidden">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-semibold text-sm md:text-[15px] text-on-surface dark:text-on-surface truncate group-hover:text-primary transition-ink-colors tabular-nums">
                            {task.title}
                          </h4>
                          {task.priority === 'High' ? (
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#ff3b30]/12 text-[#ff3b30] dark:bg-[#ff453a]/20 dark:text-[#ff6961] tabular-nums">
                              {lang === 'zh' ? '高优先' : 'High'}
                            </span>
                          ) : null}
                          <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full tabular-nums ${statusBadge.cls}`}>
                            {statusBadge.label}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 text-xs text-on-surface-variant mt-1.5">
                          <span className={`flex items-center gap-1 font-medium ${task.dueDate && new Date(`${task.dueDate}T${task.dueTime || '23:59'}:00`).getTime() < Date.now() ? 'text-error' : 'text-on-surface-variant'}`}>
                            <span className="material-symbols-outlined text-[15px]">schedule</span>
                            {task.dueDate ? <>{relativeDue(task.dueDate, task.dueTime)} · {task.dueDate} {task.dueTime ? `• ${task.dueTime}` : ''}</> : lang === 'zh' ? '未设置截止时间' : 'No deadline'}
                          </span>
                          <span className="opacity-40">·</span>
                          <span className="truncate px-1.5 py-0.5 rounded-md bg-black/[0.04] dark:bg-white/[0.07] text-[11px]">{lang === 'zh' ? '项目:' : 'Project:'} {task.category}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      {(task.assignees?.length ? task.assignees : task.assignee ? [task.assignee] : []).slice(0, 3).map((member) => (
                        member.avatar ? <img key={member.id} src={member.avatar} alt={member.name} title={member.name} className="w-7 h-7 rounded-full object-cover border border-black/[0.08] hidden sm:block" /> : <span key={member.id} title={member.name} className="w-7 h-7 rounded-full bg-primary/12 text-primary text-xs font-semibold flex items-center justify-center hidden sm:flex tabular-nums">{member.name.slice(0, 1)}</span>
                      ))}
                      {(task.assignees?.length || 0) > 3 && <span className="text-xs font-medium text-on-surface-variant tabular-nums">+{(task.assignees?.length || 0) - 3}</span>}
                      <span className="p-1.5 rounded-full text-outline group-hover:text-primary group-hover:bg-primary/8 transition-colors">
                        <span className="material-symbols-outlined text-[18px]">chevron_right</span>
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

      {onNavigateToAssistant && <div className="mb-4"><WorkAssistantEntry onOpen={onNavigateToAssistant} lang={lang} /></div>}
      {/* 今日聚焦：今天到期 + 逾期数量，点击跳我的任务 */}
      <section
        data-testid="today-focus"
        onClick={() => onNavigateToKanban ? onNavigateToKanban('pending') : onNavigateToTasks()}
        className={`mb-6 p-5 rounded-xl border shadow-sm dark:shadow-none transition-ink-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          todayAllDone
            ? 'bg-secondary-container/40 border-secondary/30'
            : overdueCount > 0
              ? 'bg-error-container/30 border-error/30'
              : 'bg-surface-container-lowest dark:bg-surface-container border-surface-variant dark:border-outline-variant'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`material-symbols-outlined text-[18px] shrink-0 ${
              todayAllDone ? 'text-inherit' : overdueCount > 0 ? 'text-inherit' : 'text-inherit'
            }`}
            style={todayAllDone ? { fontVariationSettings: "'FILL' 1" } : undefined}
          >
            {todayAllDone ? 'check_circle' : 'calendar_today'}
          </span>
          <div className="min-w-0">
            <h3 className="font-medium text-base text-on-surface dark:text-on-surface tabular-nums">
              {lang === 'zh' ? '今日聚焦' : "Today's Focus"}
            </h3>
            <p className="text-sm text-on-surface-variant mt-1">
              {todayAllDone
                ? lang === 'zh'
                  ? `今天的 ${todayTasks.length} 件事全部完成`
                  : `All ${todayTasks.length} tasks for today are done. Nice work!`
                : lang === 'zh'
                  ? `今天还有 ${todayOpenCount} 件事到期${overdueCount > 0 ? `，另有 ${overdueCount} 件已逾期待处理` : ''}。`
                  : `${todayOpenCount} due today${overdueCount > 0 ? `, ${overdueCount} overdue` : ''}.`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-4 shrink-0">
          <button type="button" onClick={event => { event.stopPropagation(); onNavigateToKanban ? onNavigateToKanban('pending') : onNavigateToTasks(); }} className="text-center min-h-[44px]"><p className="text-2xl font-medium text-primary tabular-nums">{totalCount-completedCount}</p><p className="text-xs font-normal text-on-surface-variant tabular-nums">{lang === 'zh' ? '待办事项' : 'Pending'}</p></button>
          <button type="button" className="text-center min-h-[44px]" onClick={event => { event.stopPropagation(); onNavigateToKanban ? onNavigateToKanban('today') : onNavigateToTasks(); }}>
            <p className="text-2xl font-medium text-on-surface dark:text-on-surface tabular-nums">{todayOpenCount}</p>
            <p className="text-xs   text-on-surface-variant font-normal tabular-nums">
              {lang === 'zh' ? '今天到期' : 'Due today'}
            </p>
          </button>
          <button type="button" className="text-center min-h-[44px]" onClick={event => { event.stopPropagation(); onNavigateToKanban ? onNavigateToKanban('overdue') : onNavigateToTasks(); }}>
            <p className={`text-2xl font-medium ${overdueCount > 0 ? 'text-error' : 'text-on-surface dark:text-on-surface'}`}>
              {overdueCount}
            </p>
            <p className="text-xs   text-on-surface-variant font-normal tabular-nums">
              {lang === 'zh' ? '已逾期' : 'Overdue'}
            </p>
          </button>
          <span className="material-symbols-outlined text-inherit">arrow_forward</span>
        </div>
      </section>

      <div className="mb-4"><TaskTrendCard projectId={currentProject?.id} tasks={tasks} /></div>
      {currentProject && <div className="mb-6"><WorkbenchOverview tasks={tasks} projects={projects} currentProject={currentProject}
        onSelectTask={onSelectTask} onEditScheduledTask={onEditScheduledTask} onOpenNewTaskWithDate={onOpenNewTaskWithDate}
        onOpenCalendar={onOpenCalendar} onOpenProject={onOpenProject} /></div>}
      <div className="mb-6 flex justify-end">
          <button
            onClick={onOpenNewTask}
            aria-label={t.newTask}
            className="flex items-center gap-2 px-4 py-2 bg-primary text-on-primary rounded-lg font-medium text-sm shadow-sm dark:shadow-none hover:opacity-90 transition-ink-colors active:scale-95 tabular-nums"
          >
            <span className="material-symbols-outlined text-[18px]">add</span>
            <span>{t.newTask}</span>
          </button>
      </div>
      {/* Bottom Bento Layer: Deadlines & Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Recent Activity & Tip Banner (5 cols) */}
        <section className="lg:col-span-12 bg-surface-container-lowest dark:bg-surface-container p-6 rounded-xl border border-surface-variant dark:border-outline-variant shadow-sm dark:shadow-none flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 mb-5">
              <span className="material-symbols-outlined text-inherit">history</span>
              <h3 className="font-medium text-lg text-on-surface dark:text-on-surface tabular-nums">
                {t.recentActivity}
              </h3>
            </div>

            {/* Activity Timeline */}
            <div className="space-y-5 relative before:absolute before:left-3 before:top-2 before:bottom-2 before:w-[2px] before:bg-surface-variant dark:before:bg-outline-variant">
              {activities.map((act) => (
                <div key={act.id} className="flex gap-3 relative">
                  <div className={`w-6 h-6 rounded-full ${act.colorClass} flex items-center justify-center z-10 shadow-sm dark:shadow-none ring-4 ring-surface dark:ring-surface-container-lowest`}>
                    <span className="material-symbols-outlined text-[18px]" style={{ fontVariationSettings: "'FILL' 1" }}>
                      {act.icon}
                    </span>
                  </div>
                  <div className="text-xs">
                    <p className="text-on-surface dark:text-on-surface">
                      <span className="font-medium tabular-nums">{act.titleText}</span> {act.targetText}
                    </p>
                    <p className="text-on-surface-variant mt-1">{act.timestamp}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

</section>
      </div>
    </div>
  );
};
