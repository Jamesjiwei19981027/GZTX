import { useEffect, useState } from 'react';
import type { Task } from '../types';
import { listProjectTasks } from '../api/backend';
import { mapTask } from '../api/mappers';

export async function readAllProjectTasks(projectId: number, signal?: AbortSignal) {
  const tasks: Task[] = [];
  for (let page = 1; ; page++) {
    signal?.throwIfAborted();
    const response = await listProjectTasks(projectId, { page, page_size: 200 }, signal);
    tasks.push(...response.items.map(task => mapTask(task, String(projectId))));
    if (!response.items.length || tasks.length >= response.total) return tasks;
  }
}

export function useProjectTaskList(projectIds: string, revision: Task[]) {
  const [data, setData] = useState<{ key: string; tasks?: Task[]; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!projectIds) return;
    const controller = new AbortController();
    setData({ key: projectIds });
    void (async () => {
      const tasks: Task[] = [];
      for (const id of projectIds.split(',')) tasks.push(...await readAllProjectTasks(Number(id), controller.signal));
      if (!controller.signal.aborted) setData({ key: projectIds, tasks });
    })().catch(error => {
      if (!controller.signal.aborted) setData({ key: projectIds, error: error instanceof Error ? error.message : '项目任务读取失败' });
    });
    return () => controller.abort();
  }, [projectIds, revision, attempt]);
  return { ...(data?.key === projectIds ? data : undefined), retry: () => setAttempt(value => value + 1) };
}
