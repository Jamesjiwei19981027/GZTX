import React, { useState, useEffect } from 'react';
import { getMyPermissions } from '../../../api/shell';
import { parseApiDateTime } from '../../../utils/datetime';
import { Project, UserProfile } from '../../../types';
import { AppIcon } from '../../ui/AppIcon';
import { MobileTopBar } from '../../ui/MobileTopBar';
import { MobileEmptyState, MobileLoadingState, MobileErrorState } from '../../ui/MobileState';
import { useMobileNavigation } from '../../navigation/MobileNavigationProvider';
import {
  listReportInbox,
  markReportRead,
  listReportAgentBindings,
  AgentReport,
} from '../../../api/reports';

export interface ManagerReportInboxProps {
  user: UserProfile;
  currentProject: Project;
  projectMembers: Array<{ id: string | number; name: string; avatar?: string; role?: string }>;
}

export const ManagerReportInbox: React.FC<ManagerReportInboxProps> = ({
  user,
  currentProject,
  projectMembers,
}) => {
  const { goBack, push } = useMobileNavigation();

  const isAllProjects = !currentProject.id || currentProject.id === 'all';
  const numericProjectId = !isAllProjects && Number(currentProject.id) > 0 ? Number(currentProject.id) : null;

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inboxReports, setInboxReports] = useState<AgentReport[]>([]);
  const [activeTab, setActiveTab] = useState<'direct' | 'all_tree'>('direct');
  const [filterChip, setFilterChip] = useState<'unread' | 'all' | 'need_evidence'>('unread');
  const [isManager, setIsManager] = useState<boolean | null>(null);

  // 初始化权限检查与加载
  useEffect(() => {
    let cancelled = false;
    setInboxReports([]);
    setIsManager(null);
    if (!numericProjectId) return;

    setLoading(true);
    setError(null);

    Promise.all([
      listReportInbox(),
      getMyPermissions(numericProjectId).catch(() => null),
      listReportAgentBindings(numericProjectId).catch(() => ({ items: [] as any[] })),
    ])
      .then(([inboxRes, permissions, bindingsRes]) => {
        if (cancelled) return;

        // 判定是否是当前项目的管理者或有下属汇报
        const hasProjectBinding = (bindingsRes.items || []).some(
          (b: any) => b.role === 'project' && String(b.user_id) === String(user.id),
        );
        const projectBindings = new Set(bindingsRes.items.map(binding => binding.id));
        const scopedInbox = inboxRes.items.filter(report => report.project_id != null
          ? report.project_id === numericProjectId : projectBindings.has(report.binding_id));
        const hasInboxItems = scopedInbox.length > 0;
        const managerRole =
          hasProjectBinding || hasInboxItems || Boolean(permissions?.is_pm || permissions?.is_superadmin);

        setIsManager(managerRole);
        setInboxReports(scopedInbox);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '加载收件箱失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [numericProjectId, user.id, user.role]);

  // 标为已读并查看
  const handleOpenReport = async (report: AgentReport) => {
    if (!report.read && !report.read_at) {
      try {
        await markReportRead(report.id);
        setInboxReports((prev) =>
          prev.map((r) =>
            r.id === report.id
              ? { ...r, read: true, read_at: new Date().toISOString() }
              : r,
          ),
        );
      } catch (err) {
        console.warn('markReportRead error', err);
      }
    }

    push({
      screen: 'ai-report-detail',
      title: '汇报详情与版本',
      params: { reportId: String(report.id), fromManager: '1' },
    });
  };

  // 过滤报告列表
  const selectedInbox = activeTab === 'direct'
    ? inboxReports.filter(report => String(report.parent_user_id) === String(user.id))
    : inboxReports;
  const filteredList = selectedInbox.filter((r) => {
    // 依项目过滤（如果是单项目收件箱）
    if (numericProjectId && r.project_id && Number(r.project_id) !== numericProjectId) {
      return false;
    }
    const isUnread = !r.read && !r.read_at;
    if (filterChip === 'unread') return isUnread;
    if (filterChip === 'need_evidence') {
      const payload = r.payload_json || {};
      const conflicts = payload.conflicts ?? payload.conflict;
      return Array.isArray(conflicts) && conflicts.length > 0;
    }
    return true;
  });

  const unreadCount = selectedInbox.filter((r) => !r.read && !r.read_at).length;
  const totalCount = selectedInbox.length;

  // 普通成员越权防御
  if (isManager === false) {
    return (
      <div className="flex flex-col h-full bg-surface dark:bg-surface-container-lowest select-none">
        <MobileTopBar title="下属汇报收件箱" showBack onBack={goBack} />
        <div className="flex-1 p-6 flex flex-col items-center justify-center">
          <MobileEmptyState
            iconName="lock"
            title="无权访问管理者收件箱"
            description="根据人轴责任原则，下属汇报仅限项目管理者或直属领导查阅。普通项目成员不可越权查看。"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-surface dark:bg-surface-container-lowest select-none">
      <MobileTopBar
        title="下属汇报收件箱"
        showBack
        onBack={goBack}
        backLabel="返回"
      />

      {loading && <MobileLoadingState message="加载下属汇报列表…" />}
      {error && <MobileErrorState message={error} />}

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* 直属下属 vs 全部下属 Tab */}
        <div className="flex border-b border-outline-variant dark:border-outline-variant">
          <button
            type="button"
            onClick={() => setActiveTab('direct')}
            className={`flex-1 py-2 text-center text-sm font-medium cursor-pointer border-b-2 transition-ink-colors ${
              activeTab === 'direct'
                ? 'border-primary text-primary dark:text-primary'
                : 'border-transparent text-on-surface-variant hover:text-on-surface'
            }`}
          >
            直属下属
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('all_tree')}
            className={`flex-1 py-2 text-center text-sm font-medium cursor-pointer border-b-2 transition-ink-colors ${
              activeTab === 'all_tree'
                ? 'border-primary text-primary dark:text-primary'
                : 'border-transparent text-on-surface-variant hover:text-on-surface'
            }`}
          >
            全部下属
          </button>
        </div>

        {/* 筛选 Chips */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFilterChip('unread')}
            className={`px-3 py-2 rounded-lg text-xs font-medium cursor-pointer transition-ink-colors ${
              filterChip === 'unread'
                ? 'bg-primary text-on-primary shadow-sm dark:shadow-none'
                : 'bg-surface-container-lowest dark:bg-surface-container-lowest text-on-surface-variant dark:text-outline border border-outline-variant dark:border-outline-variant'
            }`}
          >
            未读 {unreadCount}
          </button>
          <button
            type="button"
            onClick={() => setFilterChip('all')}
            className={`px-3 py-2 rounded-lg text-xs font-medium cursor-pointer transition-ink-colors ${
              filterChip === 'all'
                ? 'bg-primary text-on-primary shadow-sm dark:shadow-none'
                : 'bg-surface-container-lowest dark:bg-surface-container-lowest text-on-surface-variant dark:text-outline border border-outline-variant dark:border-outline-variant'
            }`}
          >
            全部 ({totalCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterChip('need_evidence')}
            className={`px-3 py-2 rounded-lg text-xs font-medium cursor-pointer transition-ink-colors ${
              filterChip === 'need_evidence'
                ? 'bg-primary text-on-primary shadow-sm dark:shadow-none'
                : 'bg-surface-container-lowest dark:bg-surface-container-lowest text-on-surface-variant dark:text-outline border border-outline-variant dark:border-outline-variant'
            }`}
          >
            待补资料
          </button>
        </div>

        {/* 列表主体 */}
        {filteredList.length === 0 ? (
          <MobileEmptyState
            iconName="inbox"
            title="暂无待阅汇报"
            description={
              filterChip === 'unread'
                ? '所有下属提交的汇报均已阅读完成'
                : '当前筛选条件下暂无下属汇报记录'
            }
          />
        ) : (
          <div className="bg-surface-container-lowest dark:bg-surface-container rounded-xl border border-outline-variant/80 dark:border-outline-variant overflow-hidden divide-y divide-outline-variant dark:divide-outline-variant">
            {filteredList.map((r) => {
              const isUnread = !r.read && !r.read_at;
              const author = projectMembers.find((m) => String(m.id) === String(r.author_user_id));
              const authorName = author?.name || `成员 (${r.author_user_id})`;
              const authorRole = author?.role || '项目成员';

              return (
                <div
                  key={r.id}
                  onClick={() => void handleOpenReport(r)}
                  className="p-4 flex items-center gap-3 hover:bg-surface dark:hover:bg-surface-container-lowest/50 cursor-pointer active:bg-surface-container transition-ink-colors"
                >
                  <div className="w-10 h-10 rounded-full bg-surface-container dark:bg-surface-container text-primary dark:text-primary font-medium flex items-center justify-center shrink-0 tabular-nums">
                    {authorName.slice(0, 1)}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <strong className="text-sm font-medium text-on-surface dark:text-outline truncate tabular-nums">
                        {authorName} · {authorRole}
                      </strong>
                    </div>
                    <p className="text-xs text-on-surface-variant dark:text-outline truncate mt-1">
                      {r.summary_text.slice(0, 26) || '提交了工作汇报'}
                    </p>
                    <span className="text-xs text-outline block mt-1">
                      {r.submitted_at
                        ? parseApiDateTime(r.submitted_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
                        : '今天'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`px-2 py-1 rounded text-xs font-medium ${
                        isUnread
                          ? 'bg-surface-container text-primary dark:bg-surface-container dark:text-primary'
                          : 'bg-surface-container text-outline dark:bg-surface-container-lowest'
                      }`}
                    >
                      {isUnread ? '未读' : '已读'}
                    </span>
                    <AppIcon name="chevron-right" size={18} className="text-inherit" />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 汇报覆盖统计 */}
        <section className="space-y-2">
          <h3 className="text-xs font-medium text-on-surface-variant   px-1 tabular-nums">
            当前汇报覆盖
          </h3>
          <div className="grid grid-cols-3 gap-2 bg-[#edf4ff] dark:bg-surface-container-lowest/60 p-4 rounded-xl border border-primary dark:border-primary text-center">
            <div>
              <b className="text-xl font-medium text-primary dark:text-primary block tabular-nums">
                {projectMembers.length > 0 ? projectMembers.length : 1}
              </b>
              <span className="text-xs text-on-surface-variant">应汇报</span>
            </div>
            <div className="border-x border-primary dark:border-outline-variant">
              <b className="text-xl font-medium text-primary dark:text-primary block tabular-nums">
                {totalCount}
              </b>
              <span className="text-xs text-on-surface-variant">已提交</span>
            </div>
            <div>
              <b className="text-xl font-medium text-[#a86412] block tabular-nums">
                {Math.max(0, (projectMembers.length || 1) - totalCount)}
              </b>
              <span className="text-xs text-on-surface-variant">待补充</span>
            </div>
          </div>
        </section>

        {/* 规范提示 */}
        <div className="p-3 bg-surface-container-lowest dark:bg-surface-container border border-primary dark:border-primary rounded-xl flex items-start gap-2">
          <AppIcon name="info" size={18} className="text-inherit shrink-0 mt-1" />
          <p className="text-xs text-primary dark:text-primary leading-relaxed">
            你与项目智能体会同时收到汇报提醒，已读状态会通过服务端同步到其他设备。
          </p>
        </div>

        {/* 汇总项目汇报按钮 */}
        <button
          type="button"
          onClick={() => push({ screen: 'ai-project-aggregate', title: '项目汇总与发布' })}
          className="w-full min-h-[48px] rounded-lg bg-primary text-on-primary text-sm font-medium flex items-center justify-center gap-2 hover:bg-primary/90 active:bg-primary/90 shadow-sm dark:shadow-none cursor-pointer transition-ink-colors tabular-nums"
        >
          <AppIcon name="ai" size={18} />
          <span>汇总项目汇报</span>
        </button>
      </div>
    </div>
  );
};
