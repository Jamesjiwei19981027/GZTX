import { apiRequest } from './client'

export interface AgentDefinition {
  id: number
  name: string
  kind: 'user_created' | 'member_reporting' | 'project_reporting' | 'leadership_reporting' | string
  scene: string
  owner_user_id?: number | null
  system_prompt?: string
}

export interface AgentChatBody {
  company_id: number
  project_id?: number | null
  agent_definition_id?: number | null
  session_id?: number
  context_note_id?: number
  channel?: string
  message: string
  /** 已上传文件（evidence_files）的 id，随这条记录一起保存 */
  file_ids?: number[]
}

export interface AgentChatResponse {
  session_id: number
  reply: string
  channel: string
  tool_submit_evidence_allowed: boolean
}

export type AgentHistoryMessage = {
  id: number; role: 'assistant' | 'user'; content: string; created_at?: string; metadata?: { error?: boolean; ai_status?: string }
}
export async function getAgentMessages(sessionId: number, signal?: AbortSignal) {
  const history = await apiRequest<{ items?: AgentHistoryMessage[]; messages?: AgentHistoryMessage[] } | AgentHistoryMessage[]>(
    '/agents/sessions/' + sessionId + '/messages', { signal })
  const rows = Array.isArray(history) ? history : history.items ?? history.messages ?? []
  return rows.filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
}
export function agentSessionKey(company: number, project: string | number, user: string, note?: number) {
  return ['agent-session', company, project, user, note ?? 'general'].join(':')
}
export function readAgentSession(key: string): number | undefined {
  try { const id = Number(sessionStorage.getItem(key)); return Number.isSafeInteger(id) && id > 0 ? id : undefined }
  catch { return undefined }
}
export function saveAgentSession(key: string, sessionId?: number) {
  try { if (sessionId) sessionStorage.setItem(key, String(sessionId)); else sessionStorage.removeItem(key) } catch { /* 无存储时保留本次对话。 */ }
}
export async function listAgents(companyId: number) {
  return apiRequest<{ items: AgentDefinition[] }>(`/agents?company_id=${companyId}`)
}

export async function agentChat(body: AgentChatBody) {
  return apiRequest<AgentChatResponse>('/agents/chat', {
    method: 'POST',
    body: JSON.stringify({
      channel: 'web',
      ...body,
    }),
  })
}

export async function createAgent(body: { company_id: number; name: string; scene?: string; system_prompt?: string }) {
  return apiRequest<AgentDefinition>('/agents', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export async function updateAgent(agentId: number, body: { name?: string; scene?: string; system_prompt?: string }) {
  return apiRequest<AgentDefinition>(`/agents/${agentId}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export async function deleteAgent(agentId: number) {
  return apiRequest<{ id: number; deleted: boolean }>(`/agents/${agentId}`, {
    method: 'DELETE',
  })
}
