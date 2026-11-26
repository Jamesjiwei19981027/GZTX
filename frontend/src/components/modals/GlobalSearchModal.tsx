import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Task, Project, Language } from '../../types';
import { searchKnowledge, KnowledgeChunk } from '../../api/knowledge';
import { getProjectKnowledgeSpace } from '../../api/projectKnowledge';
import { listTasks } from '../../api/backend';
import { mapTask } from '../../api/mappers';

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  tasks: Task[];
  projects: Project[];
  lang: Language;
  onSelectTask: (task: Task) => void;
  onSelectProject: (project: Project) => void;
  onSelectKnowledge?: (project: Project, chunk: KnowledgeChunk) => void;
}

type ResultItem =
  | { type: 'task'; task: Task }
  | { type: 'project'; project: Project }
  | { type: 'knowledge'; chunk: KnowledgeChunk; project: Project };

const MAX_TASKS = 12;
const MAX_KNOWLEDGE = 6;
const SEARCH_CONCURRENCY = 4;

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  onClose,
  tasks,
  projects,
  lang,
  onSelectTask,
  onSelectProject, onSelectKnowledge,
}) => {
  const zh = lang === 'zh';
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [knowledgeItems, setKnowledgeItems] = useState<
    { chunk: KnowledgeChunk; project: Project }[]
  >([]);
  const [searchingKnowledge, setSearchingKnowledge] = useState(false);
  const [serverTasks, setServerTasks] = useState<Task[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      setKnowledgeItems([]);
      setServerTasks([]);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [isOpen]);

  const q = query.trim().toLowerCase();

  // 任务服务端检索：防抖 300ms；失败静默（只展示本地结果）；cancelled 防止旧请求覆盖新结果
  useEffect(() => {
    if (!isOpen || !q) {
      setServerTasks([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const page = await listTasks({ search: query.trim(), page: 1, page_size: 20 });
        if (cancelled) return;
        setServerTasks((page.items || []).map((t) => mapTask(t)));
      } catch {
        if (!cancelled) setServerTasks([]);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, q, query]);

  // 本地过滤优先展示在前，服务端结果按任务 id 去重后补在后面，总数限 MAX_TASKS
  const taskResults = useMemo(() => {
    if (!q) return [];
    const local = tasks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.description && t.description.toLowerCase().includes(q)) ||
        (t.tag && t.tag.toLowerCase().includes(q)),
    );
    const seen = new Set(local.map((t) => t.id));
    const merged = [...local];
    for (const t of serverTasks) {
      if (!seen.has(t.id)) {
        seen.add(t.id);
        merged.push(t);
      }
    }
    return merged.slice(0, MAX_TASKS);
  }, [tasks, serverTasks, q]);

  const projectResults = useMemo(() => {
    if (!q) return [];
    return projects
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.description && p.description.toLowerCase().includes(q)),
      );
  }, [projects, q]);

  // 知识检索：防抖 300ms，「全部项目」时并发查前几个项目后按分数合并
  useEffect(() => {
    if (!isOpen || !q) {
      setKnowledgeItems([]);
      return;
    }
    const targets = projects
      .filter((p) => Number.isFinite(Number(p.id)) && Number(p.id) > 0)
      ;
    if (targets.length === 0) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearchingKnowledge(true);
      try {
        const matches: { chunk: KnowledgeChunk; project: Project }[] = [];
        for (let start = 0; start < targets.length && !cancelled; start += SEARCH_CONCURRENCY) {
          await Promise.all(targets.slice(start, start + SEARCH_CONCURRENCY).map(async project => {
            const id = Number(project.id);
            const [chunks, catalog] = await Promise.allSettled([
              searchKnowledge(id, query.trim(), 5), getProjectKnowledgeSpace(id),
            ]);
            if (catalog.status === 'fulfilled') {
              for (const page of catalog.value.pages || []) {
                if (![page.title, page.body_text].some(value => value.toLowerCase().includes(q))) continue;
                matches.push({ project, chunk: { chunk_id: page.id, source_type: 'knowledge_page', source_id: page.id,
                  chunk_text: page.title, score: 1 } });
              }
            }
            if (chunks.status === 'fulfilled') matches.push(...chunks.value.map(chunk => ({chunk, project})));
          }));
        }
        if (cancelled) return;
        const merged = matches.sort((a, b) => (b.chunk.score ?? 0) - (a.chunk.score ?? 0)).slice(0, MAX_KNOWLEDGE);
        setKnowledgeItems(merged);
      } finally {
        if (!cancelled) setSearchingKnowledge(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, q, query, projects]);

  const results: ResultItem[] = useMemo(
    () => [
      ...taskResults.map((task) => ({ type: 'task' as const, task })),
      ...projectResults.map((project) => ({ type: 'project' as const, project })),
      ...knowledgeItems.map(({ chunk, project }) => ({
        type: 'knowledge' as const,
        chunk,
        project,
      })),
    ],
    [taskResults, projectResults, knowledgeItems],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [q, results.length]);

  const handleSelect = (item: ResultItem) => {
    onClose();
    if (item.type === 'task') onSelectTask(item.task);
    else if (item.type === 'project') onSelectProject(item.project);
    else onSelectKnowledge?.(item.project, item.chunk);
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => Math.min(i + 1, results.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === 'Enter' && results[activeIndex]) {
        e.preventDefault();
        handleSelect(results[activeIndex]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, results, activeIndex, onClose]);

  if (!isOpen) return null;

  const sectionLabel = (type: ResultItem['type']) =>
    type === 'task'
      ? zh ? '任务' : 'Tasks'
      : type === 'project'
        ? zh ? '项目' : 'Projects'
        : zh ? '知识' : 'Knowledge';

  let lastType: ResultItem['type'] | null = null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[12vh] bg-black/40 "
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl mx-4 rounded-[var(--radius-ink-panel)] bg-surface-container-lowest dark:bg-[#1d2021] shadow-sm dark:shadow-none border border-outline-variant/40 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-outline-variant/40">
          <span className="material-symbols-outlined text-inherit">search</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={zh ? '搜索任务 / 项目 / 知识…' : 'Search tasks / projects / knowledge…'}
            className="flex-1 bg-transparent outline-none text-on-surface placeholder:text-on-surface-variant/60"
          />
          <kbd className="text-xs px-2 py-1 rounded border border-outline-variant/60 text-on-surface-variant">
            Esc
          </kbd>
        </div>

        <div className="max-h-[50vh] overflow-y-auto py-1">
          {!q && (
            <div className="px-4 py-8 text-center text-sm text-on-surface-variant">
              {zh
                ? '输入关键词，Enter 打开，↑↓ 选择'
                : 'Type to search. Enter to open, ↑↓ to navigate.'}
            </div>
          )}
          {q && results.length === 0 && !searchingKnowledge && (
            <div className="px-4 py-8 text-center text-sm text-on-surface-variant">
              {zh ? '没有匹配结果' : 'No results'}
            </div>
          )}
          {results.map((item, idx) => {
            const showHeader = item.type !== lastType;
            lastType = item.type;
            const isActive = idx === activeIndex;
            return (
              <React.Fragment
                key={
                  item.type === 'task'
                    ? `t_${item.task.id}`
                    : item.type === 'project'
                      ? `p_${item.project.id}`
                      : `k_${item.chunk.chunk_id}`
                }
              >
                {showHeader && (
                  <div className="px-4 pt-2 pb-1 text-xs font-medium   text-on-surface-variant/70 tabular-nums">
                    {sectionLabel(item.type)}
                  </div>
                )}
                <button
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleSelect(item)}
                  className={`w-full flex items-start gap-3 px-4 py-2 text-left ${
                    isActive ? 'bg-primary/10' : ''
                  }`}
                >
                  <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-inherit mt-1">
                    {item.type === 'task' ? 'task_alt' : item.type === 'project' ? 'hub' : 'description'}
                  </span>
                  <span className="flex-1 min-w-0">
                    {item.type === 'task' && (
                      <>
                        <span className={`block text-sm font-medium truncate ${item.task.status === 'Done' ? 'ink-done' : 'text-on-surface'}`}>{item.task.title}</span>
                        {item.task.description && (
                          <span className="block text-xs text-on-surface-variant truncate">
                            {item.task.description}
                          </span>
                        )}
                      </>
                    )}
                    {item.type === 'project' && (
                      <span className="block text-sm text-on-surface truncate">{item.project.name}</span>
                    )}
                    {item.type === 'knowledge' && (
                      <>
                        <span className="block text-xs text-on-surface-variant truncate">
                          {item.project.name}
                        </span>
                        <span className="block text-sm text-on-surface line-clamp-2">
                          {item.chunk.chunk_text}
                        </span>
                      </>
                    )}
                  </span>
                </button>
              </React.Fragment>
            );
          })}
          {searchingKnowledge && (
            <div className="px-4 py-2 text-xs text-on-surface-variant">
              {zh ? '正在检索知识库…' : 'Searching knowledge…'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
