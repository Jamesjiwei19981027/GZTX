import React, { useState, useEffect } from 'react';
import { listReportSummaries, type ReportSummary } from '../../../api/manage';
import { Project, UserProfile } from '../../../types';
import { AppIcon } from '../../ui/AppIcon';
import { MobileTopBar } from '../../ui/MobileTopBar';
import { MobileEmptyState, MobileLoadingState, MobileErrorState } from '../../ui/MobileState';
import { useMobileNavigation } from '../../navigation/MobileNavigationProvider';
import {
  aggregateLeadershipReport,
  getLatestLeadershipReport,
  LeadershipReport,
} from '../../../api/reports';

export interface LeadershipReportScreenProps {
  user: UserProfile;
  companyId: number | string | null;
  projects: Project[];
}

export const LeadershipReportScreen: React.FC<LeadershipReportScreenProps> = props => <LeadershipContent key={String(props.companyId) + ':' + props.user.id} {...props}/>;

const LeadershipContent: React.FC<LeadershipReportScreenProps> = ({
  user,
  companyId,
  projects,
}) => {
  const { goBack } = useMobileNavigation();
  const numCompanyId = Number(companyId) || null;

  // 状态
  const [loading, setLoading] = useState(false);
  const [aggregating, setAggregating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<LeadershipReport | null>(null);
  const [filterChip, setFilterChip] = useState<'all' | 'risk' | 'decision'>('all');
  const [isLeader, setIsLeader] = useState<boolean | null>(null);

  // 初始化加载组织总领导汇报
  useEffect(() => {
    let cancelled = false;
    if (!numCompanyId) return;

    setLoading(true);
    setError(null);

    getLatestLeadershipReport(numCompanyId)
      .then((res) => {
        if (cancelled) return;
        setIsLeader(true);
        setReport(res);
      })
      .catch((err) => {
        if (cancelled) return;
        const status = (err as {status?: number})?.status ?? (err as {code?: number})?.code;
        if (status === 403 || String(status).startsWith('403')) {
          setIsLeader(false);
        } else {
          setIsLeader(null);
          setError(err instanceof Error ? err.message : '加载总领导总览失败');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [numCompanyId]);

  // 触发生成跨项目摘要汇总
  const handleAggregate = async () => {
    if (!numCompanyId || aggregating) return;
    setAggregating(true);
    setError(null);

    try {
      const res = await aggregateLeadershipReport(numCompanyId);
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成总领导汇总失败');
    } finally {
      setAggregating(false);
    }
  };

  const [rows, setRows] = useState<{ id: number; name: string; summary: ReportSummary | null; failed?: boolean }[]>([]);
  const [loadingRows, setLoadingRows] = useState(false);
  const payload = report?.payload_json;
  useEffect(() => {
    let active = true;
    setRows([]);
    const ids = Array.isArray(payload?.project_ids) ? [...new Set<number>(payload.project_ids.map(Number).filter(id => Number.isSafeInteger(id) && id > 0))] : [];
    setLoadingRows(ids.length > 0);
    void Promise.all(ids.map(async (id, index) => {
      const name = projects.find(project => Number(project.id) === id)?.name ?? ('项目 #' + id);
      try {
        const summaries = await listReportSummaries(id);
        const envelopeId = Array.isArray(payload?.project_envelope_ids) ? Number(payload.project_envelope_ids[index]) : null;
        const summary = envelopeId ? summaries.items.find(item => item.id === envelopeId && item.status === 'published') : summaries.latest_published;
        return { id, name, summary: summary || null };
      } catch { return { id, name, summary: null, failed: true }; }
    })).then(items => { if (active) { setRows(items); setLoadingRows(false); } });
    return () => { active = false; };
  }, [payload, projects]);
  if (!numCompanyId || isLeader === false) return <div><MobileTopBar title="总领导项目总览" showBack onBack={goBack}/>
    <MobileEmptyState iconName="lock" title={!numCompanyId ? '请先选择公司' : '需要总领导权限'}/></div>;
  const count = (values: unknown) => Array.isArray(values) ? values.length : typeof values === 'number' ? values : null;
  const risks = (row: typeof rows[number]) => count(row.summary?.risk_count ?? row.summary?.risks ?? row.summary?.conflicts);
  const decisions = (row: typeof rows[number]) => count(row.summary?.decision_count ?? row.summary?.decisions);
  const filtered = rows.filter(row => filterChip === 'all' || (filterChip === 'risk' ? risks(row) : decisions(row)) > 0);
  const projectCount = count(payload?.project_count) ?? count(payload?.project_ids);
  return (
    <div className="flex flex-col h-full bg-surface dark:bg-surface-container-lowest select-none">
      <MobileTopBar
        title="总领导项目总览"
        showBack
        onBack={goBack}
        backLabel="返回"
      />

      {loading && <MobileLoadingState message="加载总领导项目总览…" />}
      {error && <MobileErrorState message={error} />}

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* 顶部过滤 Chips */}
        <div className="flex items-center gap-2">
          {(['all', 'risk', 'decision'] as const).map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => setFilterChip(chip)}
              className={`px-3 py-2 rounded-lg text-xs font-medium cursor-pointer transition-ink-colors ${
                filterChip === chip
                  ? 'bg-primary text-on-primary shadow-sm dark:shadow-none'
                  : 'bg-surface-container-lowest dark:bg-surface-container-lowest text-on-surface-variant dark:text-outline border border-outline-variant dark:border-outline-variant'
              }`}
            >
              {chip === 'all' ? '全部项目' : chip === 'risk' ? '风险优先' : '待决策'}
            </button>
          ))}
        </div>

        {/* 统计横幅 */}
        <div className="grid grid-cols-3 gap-2 bg-[#edf4ff] dark:bg-surface-container-lowest/60 p-4 rounded-xl border border-primary dark:border-primary text-center">
          <div>
            <b className="text-xl font-medium text-primary dark:text-primary block tabular-nums">
              {projectCount ?? '—'}
            </b>
            <span className="text-xs text-on-surface-variant">项目</span>
          </div>
          <div className="border-x border-primary dark:border-outline-variant">
            <b className="text-xl font-medium text-[#a86412] block tabular-nums">
              {count(payload?.risk_project_count) ?? (rows.length && rows.every(row => risks(row) !== null) ? rows.filter(row => risks(row) > 0).length : '—')}
            </b>
            <span className="text-xs text-on-surface-variant">需关注</span>
          </div>
          <div>
            <b className="text-xl font-medium text-on-surface-variant block tabular-nums">{count(payload?.decision_count) ?? (rows.length && rows.every(row => decisions(row) !== null) ? rows.reduce((n,row) => n + decisions(row), 0) : '—')}</b>
            <span className="text-xs text-on-surface-variant">待决策</span>
          </div>
        </div>

        {/* 最新跨项目总结卡片 */}
        {report && (
          <section className="space-y-2">
            <h3 className="text-xs font-medium text-on-surface-variant   px-1 tabular-nums">
              组织总汇报摘要
            </h3>
            <div className="p-4 bg-surface-container-lowest dark:bg-surface-container rounded-xl border border-outline-variant/80 dark:border-outline-variant shadow-sm dark:shadow-none text-sm text-on-surface dark:text-outline leading-relaxed whitespace-pre-wrap">
              {report.summary_text}
            </div>
          </section>
        )}

        {/* 项目卡片列表（项目摘要封装） */}
        <section className="space-y-3">
          <h3 className="text-xs font-medium text-on-surface-variant   px-1 tabular-nums">
            已发布的项目摘要
          </h3>

          {loadingRows && <p role="status">正在读取已发布项目摘要…</p>}
          {!loadingRows && !filtered.length && <p className="text-sm text-outline">{filterChip === 'all' ? '暂无可展示的项目摘要。' : '当前摘要没有记录此类项目。'}</p>}
          {filtered.map(row => <article key={row.id} className="border-b border-outline-variant p-4 space-y-2">
            <h3 className="font-medium">{row.name}</h3>
            <p className="whitespace-pre-wrap text-sm">{row.summary?.summary_text || (row.failed ? '该项目摘要读取失败。' : '本次汇总没有可查看的已发布原件。')}</p>
            {row.summary && <small>依据 {row.summary.report_count} 份汇报 · {row.summary.source_count} 条来源</small>}
          </article>)}
        </section>

        {/* 权限与隔离规范提示 */}
        <div className="p-3 bg-surface-container-lowest dark:bg-surface-container border border-primary dark:border-primary rounded-xl flex items-start gap-2">
          <AppIcon name="info" size={18} className="text-inherit shrink-0 mt-1" />
          <p className="text-xs text-primary dark:text-primary leading-relaxed">
            总领导 AI 接收项目摘要封装，不合并各项目原始上下文。
          </p>
        </div>

        {/* 汇总全部项目按钮 */}
        <button
          type="button"
          disabled={aggregating || loading || isLeader !== true}
          onClick={() => void handleAggregate()}
          className="w-full min-h-[48px] rounded-lg bg-primary text-on-primary text-sm font-medium flex items-center justify-center gap-2 hover:bg-primary/90 active:bg-primary/90 disabled:opacity-50 shadow-sm dark:shadow-none cursor-pointer transition-ink-colors tabular-nums"
        >
          {aggregating ? (
            <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
          ) : (
            <AppIcon name="ai" size={18} />
          )}
          <span>{aggregating ? '正在汇总项目摘要…' : '汇总项目摘要'}</span>
        </button>
      </div>
    </div>
  );
};
