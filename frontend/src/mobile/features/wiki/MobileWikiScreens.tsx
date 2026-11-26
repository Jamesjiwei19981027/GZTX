import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { UserProfile, Project } from '../../../types';
import {
  getProjectWiki,
  updateWikiDraft, deleteWikiDraft,
  generateWikiDraft,
  publishWikiDraft,
  ProjectWikiCatalog,
  WikiPage,
  WikiFact,
} from '../../../api/projectWiki';
import { searchKnowledge, KnowledgeChunk } from '../../../api/knowledge';
import { AppIcon } from '../../ui/AppIcon';
import { MobileTopBar } from '../../ui/MobileTopBar';
import { MobileField, MobileInput, MobileTextarea } from '../../ui/MobileField';
import { MobileEmptyState, MobileLoadingState } from '../../ui/MobileState';
import { MobileSheet } from '../../ui/MobileSheet';

// ==========================================
// Props 与类型定义
// ==========================================

export type WikiTab = 'published' | 'drafts' | 'search';

export interface MobileWikiScreensProps {
  projectId: number | string;
  projectName?: string;
  currentUser: UserProfile;
  initialTab?: WikiTab;
  onBack?: () => void;
  onOpenEvidencePackage?: (packageId: number) => void;
}

// ==========================================
// 主入口容器：MobileWikiScreens
// ==========================================

export const MobileWikiScreens: React.FC<MobileWikiScreensProps> = ({
  projectId,
  projectName = '当前项目',
  currentUser,
  initialTab = 'published',
  onBack,
  onOpenEvidencePackage,
}) => {
  const pid = Number(projectId);

  const [activeTab, setActiveTab] = useState<WikiTab>(initialTab);
  const [catalog, setCatalog] = useState<ProjectWikiCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 草稿编辑状态
  const [editingDraft, setEditingDraft] = useState<WikiPage | null>(null);
  const [selectedFact, setSelectedFact] = useState<WikiFact | null>(null);

  // 提示信息
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  }, []);

  // 加载 Wiki 目录数据
  const loadWiki = useCallback(async () => {
    if (!pid) return;
    setLoading(true);
    setError(null);
    try {
      const data = await getProjectWiki(pid);
      setCatalog(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '加载项目知识 失败');
    } finally {
      setLoading(false);
    }
  }, [pid]);

  useEffect(() => {
    loadWiki();
  }, [loadWiki]);

  // 「全部项目」汇总等非具体项目时 pid 无效，loadWiki 不会发请求，不能一直停在加载态
  if (!pid) {
    return (
      <div className="flex flex-col flex-1 h-full w-full bg-surface dark:bg-surface">
        <MobileTopBar title="项目知识" showBack={Boolean(onBack)} onBack={onBack} backLabel="返回" />
        <MobileEmptyState iconName="folder" title="请先选择具体项目" description="项目知识按项目隔离，全部项目汇总下无法查看。" />
      </div>
    );
  }

  if (loading) {
    return <MobileLoadingState message="正在加载项目资料…" fullScreen />;
  }

  return (
    <div className="flex flex-col flex-1 h-full w-full bg-surface dark:bg-surface select-none overflow-hidden relative">
      <MobileTopBar
        title="项目知识"
        showBack={Boolean(onBack)}
        onBack={onBack}
        backLabel="返回"
      />

      {/* 选项卡栏 (Chips Selector - 设计 ID 32) */}
      <div className="flex items-center gap-2 px-4 py-2 bg-surface-container-lowest dark:bg-surface-container-lowest border-b border-outline-variant/80 dark:border-outline-variant shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab('published')}
          className={`px-4 py-2 rounded-lg text-xs font-medium cursor-pointer transition-ink-colors ${
            activeTab === 'published'
              ? 'bg-surface-container dark:bg-surface-container text-primary dark:text-primary font-medium'
              : 'bg-surface-container dark:bg-surface-container-lowest text-on-surface-variant dark:text-outline'
          }`}
        >
          已发布
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('drafts')}
          className={`px-4 py-2 rounded-lg text-xs font-medium cursor-pointer transition-ink-colors ${
            activeTab === 'drafts'
              ? 'bg-surface-container dark:bg-surface-container text-primary dark:text-primary font-medium'
              : 'bg-surface-container dark:bg-surface-container-lowest text-on-surface-variant dark:text-outline'
          }`}
        >
          草稿 ({catalog?.drafts.length || 0})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('search')}
          className={`px-4 py-2 rounded-lg text-xs font-medium cursor-pointer transition-ink-colors ${
            activeTab === 'search'
              ? 'bg-surface-container dark:bg-surface-container text-primary dark:text-primary font-medium'
              : 'bg-surface-container dark:bg-surface-container-lowest text-on-surface-variant dark:text-outline'
          }`}
        >
          资料搜索
        </button>
      </div>

      {/* 视图内容区 */}
      <div className="flex-1 overflow-hidden">
        {editingDraft ? (
          /* ========================================================= */
          /* 设计 ID 33：知识草稿编辑与发布                           */
          /* ========================================================= */
          <WikiDraftEditorScreen
            draft={editingDraft}
            projectId={pid}
            canPublish={Boolean(catalog?.can_publish)}
            onBack={() => setEditingDraft(null)}
            onPublished={async () => {
              setEditingDraft(null);
              showToast('知识草稿已正式发布');
              setActiveTab('published');
              await loadWiki();
            }}
            onSavedDraft={async () => {
              setEditingDraft(null);
              showToast('草稿列表已更新');
              await loadWiki();
            }}
            onOpenEvidencePackage={onOpenEvidencePackage}
          />
        ) : activeTab === 'published' ? (
          /* ========================================================= */
          /* 设计 ID 32：项目知识 (已发布视图)                       */
          /* ========================================================= */
          <WikiPublishedScreen
            catalog={catalog}
            projectId={pid}
            projectName={projectName}
            onOpenDrafts={() => setActiveTab('drafts')}
            onOpenEvidencePackage={onOpenEvidencePackage}
            onSelectFact={(fact) => setSelectedFact(fact)}
            onGenerateDraftSuccess={async (draftId) => {
              showToast('知识新草稿生成成功');
              await loadWiki();
              setActiveTab('drafts');
            }}
          />
        ) : activeTab === 'drafts' ? (
          /* ========================================================= */
          /* 草稿列表视图                                             */
          /* ========================================================= */
          <WikiDraftsListScreen
            drafts={catalog?.drafts || []}
            canPublish={Boolean(catalog?.can_publish)}
            onSelectDraft={(d) => setEditingDraft(d)}
          />
        ) : (
          /* ========================================================= */
          /* 设计 ID 34：项目知识搜索                                 */
          /* ========================================================= */
          <WikiSearchScreen
            projectId={pid}
            projectName={projectName}
            onOpenEvidencePackage={onOpenEvidencePackage}
          />
        )}
      </div>

      {/* ========================================================= */}
      {/* 底部 Sheet：来源证据引用追溯 (设计 ID 88)                */}
      {/* ========================================================= */}
      <MobileSheet
        isOpen={Boolean(selectedFact)}
        onClose={() => setSelectedFact(null)}
        title="证据来源追溯"
      >
        {selectedFact && (
          <div className="p-4 space-y-4">
            <div className="p-4 bg-surface-container-lowest dark:bg-surface-container rounded-xl border border-primary dark:border-primary text-xs space-y-2">
              <span className="text-xs  font-medium text-primary dark:text-primary block tabular-nums">
                原文引述 (第 {selectedFact.line_start}—{selectedFact.line_end} 行)
              </span>
              <p className="text-on-surface dark:text-outline  font-serif leading-relaxed">
                “{selectedFact.quote || selectedFact.text}”
              </p>
            </div>

            <div className="p-3 bg-surface-container-lowest dark:bg-surface-container border border-outline-variant/80 dark:border-outline-variant rounded-xl space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-outline">来源文件</span>
                <span className="font-medium text-on-surface dark:text-outline tabular-nums">
                  {selectedFact.source_name || '材料证据'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-outline">证据包编号</span>
                <span className="font-medium text-primary tabular-nums">
                  #{selectedFact.package_id}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                const pkgId = selectedFact.package_id;
                setSelectedFact(null);
                onOpenEvidencePackage?.(pkgId);
              }}
              className="w-full min-h-[48px] rounded-lg bg-primary text-on-primary font-medium text-sm flex items-center justify-center gap-2 active:bg-primary/90 cursor-pointer shadow-sm dark:shadow-none tabular-nums"
            >
              <AppIcon name="file" size={18} />
              <span>查看原始证据包</span>
            </button>
          </div>
        )}
      </MobileSheet>

      {/* 轻提示 Toast */}
      {toastMessage && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 bg-surface-container-lowest/90 text-on-surface text-xs px-4 py-2 rounded-md shadow-sm dark:shadow-none  animate-fade-in pointer-events-none">
          {toastMessage}
        </div>
      )}
    </div>
  );
};

// ==========================================
// 1. 设计 ID 32：已发布 Wiki (WikiPublishedScreen)
// ==========================================

interface WikiPublishedScreenProps {
  catalog: ProjectWikiCatalog | null;
  projectId: number;
  projectName: string;
  onOpenDrafts: () => void;
  onOpenEvidencePackage?: (packageId: number) => void;
  onSelectFact: (fact: WikiFact) => void;
  onGenerateDraftSuccess: (draftId: number) => void;
}

const WikiPublishedScreen: React.FC<WikiPublishedScreenProps> = ({
  catalog,
  projectId,
  projectName,
  onOpenDrafts,
  onOpenEvidencePackage,
  onSelectFact,
  onGenerateDraftSuccess,
}) => {
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const mainPage = catalog?.pages[0];

  // 生成 知识草稿
  const handleGenerateDraft = async () => {
    const materials = catalog?.materials || [];
    const validMaterial = materials.find((m) => m.can_generate) || materials[0];
    if (!validMaterial) {
      setGenError('暂无可用于整理知识 的有效证据包材料');
      return;
    }

    setGenerating(true);
    setGenError(null);
    try {
      const res = await generateWikiDraft(projectId, validMaterial.id);
      onGenerateDraftSuccess(res.id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '生成 知识草稿失败';
      setGenError(msg);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4 mobile-scroll-container">
      {genError && (
        <div className="p-3 bg-surface-container-lowest dark:bg-surface-container text-[#a86412] rounded-xl text-xs flex items-center gap-2 border border-outline-variant">
          <AppIcon name="alert" size={18} className="shrink-0" />
          <span>{genError}</span>
        </div>
      )}

      {/* 标题与版本：只显示接口真实返回的内容，没有就不显示 */}
      <div>
        <h1 className="text-xl font-medium text-on-surface dark:text-on-surface leading-tight tabular-nums">
          {mainPage?.title || projectName}
        </h1>
        <p className="text-xs text-outline mt-1">
          项目知识{mainPage?.meta?.revision ? ` · v${mainPage.meta.revision}` : ''}
        </p>
      </div>

      {/* 项目目标 */}
      {mainPage?.body_text && (
        <section className="space-y-2">
          <h2 className="text-xs font-medium text-outline   tabular-nums">
            项目目标
          </h2>
          <p className="p-4 bg-surface-container-lowest dark:bg-surface-container-lowest border border-outline-variant/80 dark:border-outline-variant rounded-xl text-xs text-on-surface dark:text-outline leading-relaxed shadow-sm dark:shadow-none">
            {mainPage.body_text}
          </p>
        </section>
      )}

      {/* 参考材料（取自真实证据包材料） */}
      {(catalog?.materials || []).length > 0 && (
        <section className="space-y-2">
          <h2 className="text-xs font-medium text-outline   tabular-nums">
            参考材料与证据
          </h2>
          <div className="bg-surface-container-lowest dark:bg-surface-container border border-outline-variant/80 dark:border-outline-variant rounded-xl divide-y divide-outline-variant dark:divide-outline-variant overflow-hidden shadow-sm dark:shadow-none">
            {(catalog?.materials || []).map((m) => (
              <div
                key={m.id}
                onClick={() => onOpenEvidencePackage?.(m.id)}
                className="p-4 flex items-center justify-between cursor-pointer active:bg-surface"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AppIcon name="file" size={18} className="text-inherit shrink-0" />
                  <strong className="text-xs font-medium text-on-surface dark:text-on-surface truncate block tabular-nums">
                    {m.title}
                  </strong>
                </div>
                <AppIcon name="chevron-right" size={18} className="text-inherit" />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 底部生成草稿操作 */}
      <div className="pt-2 pb-6 space-y-2">
        <button
          type="button"
          onClick={handleGenerateDraft}
          disabled={generating}
          className="w-full min-h-[48px] rounded-lg bg-primary text-on-primary font-medium text-sm flex items-center justify-center gap-2 active:bg-primary/90 disabled:opacity-50 cursor-pointer shadow-sm dark:shadow-none tabular-nums"
        >
          <AppIcon name="ai" size={18} className={generating ? 'animate-spin' : ''} />
          <span>{generating ? '正在依据材料生成草稿…' : '生成 知识草稿'}</span>
        </button>
      </div>
    </div>
  );
};

// ==========================================
// 2. 设计 ID 33：知识草稿与发布 (WikiDraftEditorScreen)
// ==========================================

interface WikiDraftEditorScreenProps {
  draft: WikiPage;
  projectId: number;
  canPublish: boolean;
  onBack: () => void;
  onPublished: () => void;
  onSavedDraft: () => void;
  onOpenEvidencePackage?: (packageId: number) => void;
}

const WikiDraftEditorScreen: React.FC<WikiDraftEditorScreenProps> = ({
  draft,
  projectId,
  canPublish,
  onBack,
  onPublished,
  onSavedDraft,
  onOpenEvidencePackage,
}) => {
  const [title, setTitle] = useState(draft.title || '');
  const [bodyText, setBodyText] = useState(
    draft.body_text ||
      '',
  );
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const facts = draft.meta?.facts || [];

  const handleSave = async (remove = false) => {
    if (publishing || (!remove && !title.trim()) || (remove && !window.confirm('删除这份知识草稿？'))) return;
    setPublishing(true); setError(null);
    try {
      if (remove) await deleteWikiDraft(projectId, draft.id);
      else await updateWikiDraft(projectId, draft.id, title, bodyText);
      onSavedDraft();
    } catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败，请重试'); }
    finally { setPublishing(false); }
  };
  const handlePublish = async () => {
    if (!canPublish) {
      setError('仅有项目知识 管理权限的人员可以发布正式版本');
      return;
    }
    setPublishing(true);
    setError(null);
    try {
      if (title !== draft.title || bodyText !== (draft.body_text || '')) await updateWikiDraft(projectId, draft.id, title, bodyText);
      await publishWikiDraft(projectId, draft.id);
      onPublished();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '发布草稿失败');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4 mobile-scroll-container">
      {/* 状态徽标 */}
      <span className="inline-flex items-center px-2 py-1 rounded-md text-xs font-medium bg-surface-container text-[#a86412] dark:bg-surface-container dark:text-[#d9a35b] tabular-nums">
        草稿 · 尚未发布
      </span>

      <h1 className="text-xl font-medium text-on-surface dark:text-on-surface tabular-nums">
        项目知识 更新草稿
      </h1>

      {error && (
        <div className="p-3 bg-error-container text-error rounded-xl text-xs flex items-center gap-2 border border-outline-variant">
          <AppIcon name="alert" size={18} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 标题字段 */}
      <MobileField label="标题" required>
        <MobileInput value={title} onChange={(e) => setTitle(e.target.value)} />
      </MobileField>

      {/* 正文字段 */}
      <MobileField label="正文" required>
        <MobileTextarea
          value={bodyText}
          onChange={(e) => setBodyText(e.target.value)}
          className="min-h-[120px]"
        />
      </MobileField>

      {/* 引用来源追溯 (设计 ID 88) */}
      <section className="space-y-2">
        <h2 className="text-xs font-medium text-outline   tabular-nums">
          引用来源
        </h2>
        {facts.length > 0 ? (
          <div className="bg-surface-container-lowest dark:bg-surface-container border border-outline-variant/80 dark:border-outline-variant rounded-xl divide-y divide-outline-variant dark:divide-outline-variant overflow-hidden shadow-sm dark:shadow-none">
            {facts.map((fact, idx) => (
              <div
                key={idx}
                onClick={() => {
                  if (fact.package_id && onOpenEvidencePackage) {
                    onOpenEvidencePackage(fact.package_id);
                  }
                }}
                className={`p-4 flex items-center justify-between ${
                  fact.package_id ? 'cursor-pointer active:bg-surface dark:active:bg-surface-container-lowest/50' : ''
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AppIcon name="file" size={18} className="text-inherit shrink-0" />
                  <div className="min-w-0">
                    <strong className="text-xs font-medium text-on-surface dark:text-on-surface truncate block tabular-nums">
                      {fact.source_name || fact.text || `引用材料 #${fact.package_id || idx + 1}`}
                    </strong>
                    {fact.quote && (
                      <span className="text-xs text-outline truncate block">
                        {fact.quote}
                      </span>
                    )}
                  </div>
                </div>
                {fact.package_id ? (
                  <AppIcon name="chevron-right" size={18} className="text-inherit" />
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <div className="p-4 bg-surface-container-lowest dark:bg-surface-container border border-outline-variant/80 dark:border-outline-variant rounded-xl text-center text-xs text-outline">
            暂无引用来源
          </div>
        )}
      </section>

      {/* 警示说明 */}
      <div className="p-3 bg-surface-container-lowest dark:bg-surface-container rounded-xl text-xs text-[#a86412] dark:text-[#d9a35b] flex items-center gap-2 border border-outline-variant dark:border-[#d9a35b]/50">
        <AppIcon name="warning" size={18} className="shrink-0" />
        <span>发布后项目成员可见；请先核实 AI 生成的结论与引用。</span>
      </div>

      {/* 操作按钮 */}
      <div className="pt-2 pb-6 space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={publishing || !title.trim()} onClick={() => void handleSave()}
            className="min-h-[48px] rounded-lg border border-outline-variant dark:border-outline-variant bg-surface-container-lowest dark:bg-surface-container-lowest text-on-surface dark:text-outline font-medium text-xs flex items-center justify-center active:bg-surface cursor-pointer tabular-nums"
          >
            保存草稿
          </button>
          <button
            type="button"
            onClick={handlePublish}
            disabled={publishing}
            className="min-h-[48px] rounded-lg bg-primary text-on-primary font-medium text-xs flex items-center justify-center active:bg-primary/90 disabled:opacity-50 cursor-pointer shadow-sm dark:shadow-none tabular-nums"
          >
            {publishing ? '正在发布…' : '确认发布'}
          </button>
        </div>

        <button
          type="button"
          onClick={onBack}
          className="w-full min-h-[40px] text-outline text-xs font-medium flex items-center justify-center active:opacity-60 cursor-pointer tabular-nums"
        >
          返回草稿列表
        </button>
        <button disabled={publishing} onClick={() => void handleSave(true)}>删除草稿</button>
      </div>
    </div>
  );
};

// ==========================================
// 3. 草稿列表 (WikiDraftsListScreen)
// ==========================================

interface WikiDraftsListScreenProps {
  drafts: WikiPage[];
  canPublish: boolean;
  onSelectDraft: (d: WikiPage) => void;
}

const WikiDraftsListScreen: React.FC<WikiDraftsListScreenProps> = ({
  drafts,
  canPublish,
  onSelectDraft,
}) => {
  if (drafts.length === 0) {
    return (
      <div className="p-8">
        <MobileEmptyState
          iconName="file"
          title="暂无草稿"
          description="可在已发布页面点击生成 知识草稿"
        />
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-4 space-y-3 mobile-scroll-container">
      <div className="bg-surface-container-lowest dark:bg-surface-container border border-outline-variant/80 dark:border-outline-variant rounded-xl divide-y divide-outline-variant dark:divide-outline-variant overflow-hidden shadow-sm dark:shadow-none">
        {drafts.map((d) => (
          <div
            key={d.id}
            onClick={() => onSelectDraft(d)}
            className="p-4 flex items-center justify-between cursor-pointer active:bg-surface"
          >
            <div>
              <strong className="text-xs font-medium text-on-surface dark:text-on-surface block tabular-nums">
                {d.title || `草稿 #${d.id}`}
              </strong>
              <span className="text-xs text-outline mt-1 block">
                草稿 · 点击查看并编辑
              </span>
            </div>
            <AppIcon name="chevron-right" size={18} className="text-inherit" />
          </div>
        ))}
      </div>
    </div>
  );
};

// ==========================================
// 4. 设计 ID 34：项目知识搜索 (WikiSearchScreen)
// ==========================================

interface WikiSearchScreenProps {
  projectId: number;
  projectName: string;
  onOpenEvidencePackage?: (packageId: number) => void;
}

const WikiSearchScreen: React.FC<WikiSearchScreenProps> = ({
  projectId,
  projectName,
  onOpenEvidencePackage,
}) => {
  const [query, setQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'task' | 'evidence' | 'wiki'>('all');
  const [results, setResults] = useState<KnowledgeChunk[]>([]);
  const [searching, setSearching] = useState(false);

  const executeSearch = useCallback(async () => {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const items = await searchKnowledge(projectId, query.trim());
      setResults(items);
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  }, [projectId, query]);

  useEffect(() => {
    executeSearch();
  }, [executeSearch]);

  const filteredResults =
    filterType === 'all'
      ? results
      : results.filter((chunk) => chunk.source_type === filterType);

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4 mobile-scroll-container">
      {/* 搜索框 */}
      <MobileInput
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="搜索项目知识、任务与材料…"
        clearable
        onClear={() => setQuery('')}
        leading={<AppIcon name="search" size={18} />}
      />

      {/* 过滤器 Chips */}
      <div className="flex items-center gap-2">
        {(['all', 'task', 'evidence', 'wiki'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setFilterType(t)}
            className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
              filterType === t
                ? 'bg-surface-container dark:bg-surface-container text-primary dark:text-primary font-medium'
                : 'bg-surface-container-lowest dark:bg-surface-container-lowest border border-outline-variant dark:border-outline-variant text-on-surface-variant dark:text-outline'
            }`}
          >
            {t === 'all' ? '全部' : t === 'task' ? '任务' : t === 'evidence' ? '材料' : '知识'}
          </button>
        ))}
      </div>

      <p className="text-xs text-outline">
        仅搜索“{projectName}”授权范围内的资料与知识库
      </p>

      {/* 搜索结果列表 */}
      <div className="space-y-2">
        {filteredResults.length > 0 ? (
          filteredResults.map((chunk) => {
            const typeLabel =
              chunk.source_type === 'evidence'
                ? '材料'
                : chunk.source_type === 'task'
                ? '任务'
                : '知识';
            const titleLabel =
              chunk.source_type === 'evidence'
                ? `材料 #${chunk.source_id}`
                : chunk.source_type === 'task'
                ? `任务 #${chunk.source_id}`
                : `知识条目 #${chunk.source_id}`;
            return (
              <div
                key={chunk.chunk_id}
                onClick={() => onOpenEvidencePackage?.(chunk.source_id)}
                className="p-4   border-b border-outline-variant/80 dark:border-outline-variant   space-y-2 cursor-pointer active:scale-[0.99] transition-transform"
              >
                <div className="flex items-center justify-between">
                  <strong className="text-xs font-medium text-on-surface dark:text-on-surface tabular-nums">
                    {titleLabel}
                  </strong>
                  <span className="px-2 py-1 rounded text-xs font-medium bg-surface-container text-on-surface-variant dark:bg-surface-container-lowest dark:text-outline tabular-nums">
                    {typeLabel}
                  </span>
                </div>
                {chunk.chunk_text && (
                  <p className="text-xs text-on-surface-variant dark:text-outline leading-relaxed line-clamp-3">
                    {chunk.chunk_text}
                  </p>
                )}
              </div>
            );
          })
        ) : (
          <div className="p-8 bg-surface-container-lowest dark:bg-surface-container border border-outline-variant/80 dark:border-outline-variant rounded-xl text-center text-xs text-outline">
            {searching ? '正在搜索…' : query.trim() ? '未找到相关内容' : '暂无搜索结果'}
          </div>
        )}
      </div>

      <div className="p-3 bg-surface-container-lowest dark:bg-surface-container rounded-xl text-xs text-primary dark:text-primary flex items-center gap-2 border border-primary dark:border-primary">
        <AppIcon name="info" size={18} className="shrink-0" />
        <span>结果保留来源与项目范围，点击回到原始内容。</span>
      </div>
    </div>
  );
};
