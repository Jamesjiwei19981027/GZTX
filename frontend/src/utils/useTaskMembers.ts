import { useEffect, useState } from 'react'
import { listProjectMembers } from '../api/backend'
import { mapMember } from '../api/mappers'
import type { TeamMember } from '../types'

export function useTaskMembers(projectId: string, currentId: string, currentMembers: TeamMember[], open: boolean) {
  const [result, setResult] = useState<{id: string; items: TeamMember[]; error?: string}>()
  useEffect(() => {
    if (!open || !Number(projectId) || projectId === currentId) return
    let active = true
    listProjectMembers(Number(projectId)).then(res => {
      if (active) setResult({ id: projectId, items: res.items.map(mapMember) })
    }).catch(err => {
      if (active) setResult({id: projectId, items: [], error: err instanceof Error ? err.message : '无法读取项目成员'})
    })
    return () => { active = false }
  }, [projectId, currentId, open])
  if (projectId === currentId) return {items: Number(projectId) > 0 ? currentMembers : []}
  return result?.id === projectId ? result : {items: []}
}
