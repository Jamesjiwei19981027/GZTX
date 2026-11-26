import React, { useCallback, useEffect, useRef, useState } from 'react';
import { WorkContactsPage } from '../WorkContactsPage';
import { MessageItem, Language, UserProfile, TeamMember, Task, MessageAttachment } from '../../types';
import {
  likeChannelMessage,
  listChannelMessages,
  listChannels,
  listPresence,
  postChannelMessage,
  postChannelMessageWithAttachments,
  listDirectConversations,
  listDirectMessages,
  postDirectMessage,
  uploadChannelFile,
  uploadConversationFile,
  downloadCollabFile,
  listChannelFiles,
  listConversationFiles,
  listPinnedLinks,
  createPinnedLink,
  listUserActivity,
  getCallConfig,
  createCallSession,
  endCallSession,
  uploadCallRecording,
  transcribeCallSession,
  summarizeCallSession,
  createChannelSummary,
  createConversationSummary,
} from '../../api/shell';
import type { CallConfig, CollabFile, DirectConversation, CommunicationSummary } from '../../api/shell';
import { getToken } from '../../api/client';
import { hasMoreOlderMessages, replaceLatestPage } from '../../utils/messagePaging';

interface MessagesViewProps {
  user: UserProfile;
  lang: Language;
  companyId?: number | null;
  projectId?: string;
  members?: TeamMember[];
  tasks?: Task[];
  onSelectTask?: (task: Task) => void;
  onCreateCompany?: () => void;
}

/** created_at 是 UTC，按本地时区渲染成 MM-DD HH:mm */
function formatMessageTime(iso: string | undefined, lang: Language): string {
  if (!iso) return lang === 'zh' ? '刚刚' : 'Just now';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(5, 16).replace('T', ' ');
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type CallSignal = {
  type?: 'joined' | 'peer_joined' | 'peer_left' | 'offer' | 'answer' | 'ice' | 'error';
  conversation_id?: number;
  user_id?: number;
  participants?: number[];
  from_user_id?: number;
  to_user_id?: number;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  ice_servers?: RTCIceServer[];
  message?: string;
};

export const MessagesView: React.FC<MessagesViewProps> = props => <CompanyMessages key={String(props.companyId)} {...props} />;

const CompanyMessages: React.FC<MessagesViewProps> = ({
  user,
  lang,
  companyId,
  projectId,
  members = [],
  tasks = [],
  onSelectTask,
  onCreateCompany,
}) => {
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [channelMap, setChannelMap] = useState<Record<string, number>>({});
  const [activeChannel, setActiveChannel] = useState<'general' | 'project' | 'direct'>('general');
  const [searchQuery, setSearchQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [presence, setPresence] = useState<Record<string, string>>({});
  const [conversations, setConversations] = useState<DirectConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<number | null>(null);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [rightTab, setRightTab] = useState<'files' | 'tasks' | 'about'>('tasks');
  const [files, setFiles] = useState<CollabFile[]>([]);
  const [pinnedLinks, setPinnedLinks] = useState<{ id: number; title: string; url: string }[]>([]);
  type Draft = { text: string; url: string; files: File[]; error?: string };
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const draftKey = JSON.stringify([companyId, activeChannel, activeChannel === 'direct' ? activeConversationId : activeChannel === 'project' ? projectId : 'general']);
  const currentDraftKey = useRef(draftKey);
  currentDraftKey.current = draftKey;
  const draft = drafts[draftKey] ?? { text: '', url: '', files: [] };
  const { text: inputText, url: attachmentUrl, files: selectedFiles } = draft;
  const changeDraft = (change: Partial<Draft>) => setDrafts(previous => ({
    ...previous, [draftKey]: { ...draft, ...previous[draftKey], error: undefined, ...change },
  }));
  const [pinForm, setPinForm] = useState(false);
  const [pinTitle, setPinTitle] = useState('');
  const [pinUrl, setPinUrl] = useState('');
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [activityItems, setActivityItems] = useState<{ id: number; type: string; title: string; created_at?: string }[]>([]);
  const [communicationSummary, setCommunicationSummary] = useState<CommunicationSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [callMode, setCallMode] = useState<'idle' | 'voice' | 'video'>('idle');
  const [callSessionId, setCallSessionId] = useState<number | null>(null);
  const [callSummary, setCallSummary] = useState<CommunicationSummary | null>(null);
  const [callConfig, setCallConfig] = useState<CallConfig | null>(null);
  const [callParticipants, setCallParticipants] = useState<number[]>([]);
  const [remoteConnected, setRemoteConnected] = useState(false);
  const callSocketRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionsRef = useRef<Map<number, RTCPeerConnection>>(new Map());
  const pendingCandidatesRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map());
  const localMediaRef = useRef<HTMLVideoElement | null>(null);
  const remoteMediaRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** 单调递增的 load 序号，用来丢弃过期请求的结果 */
  const loadSeqRef = useRef(0);
  // 消息超过 100 条：向前翻页加载更早的（页码 1 = 最新一页）
  const olderPageRef = useRef(1);
  const [canLoadOlder, setCanLoadOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const channels = [
    { id: 'general' as const, labelZh: '# 公司频道', labelEn: '# general', icon: 'tag' },
    { id: 'project' as const, labelZh: '# 当前项目频道', labelEn: '# project', icon: 'tag' },
    { id: 'direct' as const, labelZh: '@ 私信与提及', labelEn: '@ direct', icon: 'alternate_email' },
  ];

  const mapAttachments = (items?: unknown[]): MessageAttachment[] =>
    (items || []).map((raw) => {
      const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      return {
      fileId: typeof item.file_id === 'number' ? item.file_id : undefined,
      originalName: String(item.original_name || item.name || 'shared file'),
      name: String(item.name || item.original_name || 'shared file'),
      mimeType: typeof item.mime_type === 'string' ? item.mime_type : undefined,
      sizeBytes: typeof item.size_bytes === 'number' ? item.size_bytes : typeof item.size === 'number' ? item.size : undefined,
      downloadUrl: typeof item.download_url === 'string' ? item.download_url : undefined,
      url: typeof item.url === 'string' ? item.url : undefined,
      };
    });

  const load = useCallback(async (refresh = false) => {
    if (!companyId) {
      setMessages([]);
      setChannelMap({});
      setError(lang === 'zh' ? '请先创建或加入公司后使用团队消息' : 'Create or join a company to use team messages');
      return;
    }
    // 请求竞态：切频道/切会话会连发多次 load，慢的那次回来会把新频道的消息覆盖成旧数据。
    // 只有最后一次发起的请求允许落 state。
    const requestId = loadSeqRef.current + 1;
    loadSeqRef.current = requestId;
    const isStale = () => loadSeqRef.current !== requestId;

    if (!refresh) setLoading(true);
    setError(null);
    setLoadFailed(false);
    if (!refresh) { olderPageRef.current = 1; setCanLoadOlder(false); }
    try {
      if (activeChannel === 'direct') {
        const conversationRes = await listDirectConversations(companyId);
        if (isStale()) return;
        const availableConversations = conversationRes.items || [];
        setConversations(availableConversations);
        // 切换企业时由下方 effect 清空旧会话 ID；这里保留当前选中的会话
        // （刚新建的会话可能尚未出现在列表里，不能因此丢掉收件人）。
        const conversationId = activeConversationId || availableConversations[0]?.id || null;
        setActiveConversationId(conversationId);
        if (!conversationId) { setMessages([]); return; }
        const msgRes = await listDirectMessages(conversationId);
        if (isStale()) return;
        if (!refresh) setCanLoadOlder(hasMoreOlderMessages((msgRes.items || []).length));
        const latestMessages: MessageItem[] = (msgRes.items || []).map((m) => ({
          id: String(m.id),
          senderName: m.sender_name,
          senderAvatar: m.sender_avatar || user.avatar,
          content: m.body,
          timestamp: formatMessageTime(m.created_at, lang),
          channel: 'direct' as const,
          likes: 0,
          repliesCount: 0,
          attachments: mapAttachments(m.attachments),
        }));
        setMessages(previous => refresh ? replaceLatestPage(previous, latestMessages) : latestMessages);
        return;
      }
      const pid = projectId && projectId !== 'all' ? Number(projectId) : undefined;
      const chRes = await listChannels(companyId, Number.isFinite(pid) ? pid : undefined);
      if (isStale()) return;
      const map: Record<string, number> = {};
      for (const c of chRes.items || []) map[c.key] = c.id;
      setChannelMap(map);
      const chId = map[activeChannel];
      if (!chId) {
        setMessages([]);
        return;
      }
      const msgRes = await listChannelMessages(chId);
      if (isStale()) return;
      setCanLoadOlder(hasMoreOlderMessages((msgRes.items || []).length));
      setMessages(
        (msgRes.items || []).map((m) => ({
          id: String(m.id),
          senderName: m.sender_name,
          senderAvatar: m.sender_avatar || user.avatar,
          content: m.body,
          timestamp: formatMessageTime(m.created_at, lang),
          channel: activeChannel,
          likes: m.likes || 0,
           repliesCount: 0,
           attachments: mapAttachments(m.attachments),
        })),
      );
    } catch (e) {
      if (isStale()) return;
      setError('消息加载失败，请重试');
      setLoadFailed(true);
      if (!refresh) setMessages([]);
    } finally {
      if (!isStale() && !refresh) setLoading(false);
    }
  }, [companyId, projectId, activeChannel, activeConversationId, lang, user.avatar]);

  const loadOlderMessages = async () => {
    if (loadingOlder || !canLoadOlder) return;
    setLoadingOlder(true);
    try {
      const page = olderPageRef.current + 1;
      const isDirect = activeChannel === 'direct';
      const scopeId = isDirect ? activeConversationId : channelMap[activeChannel];
      if (!scopeId) return;
      const res = isDirect ? await listDirectMessages(scopeId, page) : await listChannelMessages(scopeId, page);
      const older: MessageItem[] = (res.items || []).map((m) => ({
        id: String(m.id),
        senderName: m.sender_name,
        senderAvatar: m.sender_avatar || user.avatar,
        content: m.body,
        timestamp: formatMessageTime(m.created_at, lang),
        channel: activeChannel,
        likes: 'likes' in m ? Number((m as { likes?: number }).likes || 0) : 0,
        repliesCount: 0,
        attachments: mapAttachments(m.attachments),
      }));
      olderPageRef.current = page;
      setCanLoadOlder(hasMoreOlderMessages((res.items || []).length));
      setMessages((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...older.filter((x) => !seen.has(x.id)), ...prev];
      });
    } catch {
      setError('加载更早消息失败，请重试');
    } finally {
      setLoadingOlder(false);
    }
  };

  const summarizeCurrentConversation = async () => {
    const scopeId = activeChannel === 'direct' ? activeConversationId : channelMap[activeChannel];
    if (!scopeId) {
      setError(lang === 'zh' ? '当前没有可总结的频道或会话' : 'No channel or conversation to summarize');
      return;
    }
    setSummaryLoading(true);
    try {
      const result = activeChannel === 'direct'
        ? await createConversationSummary(scopeId)
        : await createChannelSummary(scopeId);
      setCommunicationSummary(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '聊天总结失败');
    } finally {
      setSummaryLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  // 切换企业后旧企业的私信会话 ID 失效，清空后由 load 选最新会话。
  const prevCompanyRef = useRef(companyId);
  useEffect(() => {
    if (prevCompanyRef.current === companyId) return;
    prevCompanyRef.current = companyId;
    setActiveConversationId(null);
  }, [companyId]);

  useEffect(() => {
    if (activeChannel !== 'direct' || !companyId || newChatOpen) return;
    const refresh = () => { if (document.visibilityState === 'visible') void load(true); };
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [activeChannel, companyId, newChatOpen, load]);

  useEffect(() => {
    if (!companyId) {
      setPresence({});
      return;
    }
    let cancelled = false;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void listPresence(companyId)
        .then((res) => {
          if (cancelled) return;
          setPresence(Object.fromEntries((res.items || []).map((item) => [String(item.user_id), item.status])));
        })
        .catch(() => {
          if (!cancelled) setPresence({});
        });
    };
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [companyId]);

  useEffect(() => {
    const channelId = channelMap[activeChannel];
    if (activeChannel === 'direct') {
      if (!activeConversationId) {
        setFiles([]);
        return;
      }
      void listConversationFiles(activeConversationId).then((res) => setFiles(res.items || [])).catch(() => setFiles([]));
      setPinnedLinks([]);
      return;
    }
    if (!channelId) return;
    void Promise.all([listChannelFiles(channelId), listPinnedLinks(channelId)]).then(([fileRes, linkRes]) => {
      setFiles(fileRes.items || []);
      setPinnedLinks(linkRes.items || []);
    }).catch(() => undefined);
  }, [channelMap, activeChannel, activeConversationId]);

  useEffect(() => {
    if (rightTab !== 'about' || !companyId) return;
    void listUserActivity(30)
      .then((res) => setActivityItems(res.items || []))
      .catch(() => setActivityItems([]));
  }, [rightTab, companyId]);

  useEffect(() => {
    if (!companyId) {
      setCallConfig(null);
      return;
    }
    void getCallConfig(companyId).then((config) => setCallConfig(config)).catch(() => setCallConfig({ configured: false, message: '企业通话服务尚未配置' }));
  }, [companyId]);

  const filteredMessages = messages.filter((msg) => {
    if (!companyId && msg.channel !== activeChannel) return false;
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return msg.content.toLowerCase().includes(q) || msg.senderName.toLowerCase().includes(q);
  });

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() && selectedFiles.length === 0 && !attachmentUrl.trim()) return;
    const text = inputText.trim();
    if (uploadingFiles) return;

    if (!companyId || (activeChannel !== 'direct' && !channelMap[activeChannel])) {
      setError(lang === 'zh' ? '当前没有可用的公司频道' : 'No company channel is available');
      return;
    }

    setUploadingFiles(true);
    try {
      const attachments = attachmentUrl.trim() ? [{ url: attachmentUrl.trim(), name: attachmentUrl.trim().split('/').pop() || 'link' }] : [];
      if (activeChannel === 'direct') {
        const conversationId = activeConversationId;
        if (!conversationId) {

          setNewChatOpen(true);
          throw new Error(lang === 'zh' ? '请先选择工作联系人' : 'Choose a work contact first');
        } else {
          const fileIds = await Promise.all(selectedFiles.map((file) => uploadConversationFile(conversationId as number, file).then((item) => item.id)));
          await postDirectMessage(conversationId as number, text, attachments, fileIds);
        }
      } else {
        const channelId = channelMap[activeChannel];
        const fileIds = await Promise.all(selectedFiles.map((file) => uploadChannelFile(channelId, file).then((item) => item.id)));
        if (attachments.length || fileIds.length) await postChannelMessageWithAttachments(channelId, text, attachments, fileIds);
        else await postChannelMessage(channelId, text);
      }
      setDrafts(previous => {
        if (previous[draftKey] !== draft) return previous;
        const next = { ...previous }; delete next[draftKey]; return next;
      });
      if (currentDraftKey.current !== draftKey) { setUploadingFiles(false); return; }
      if (fileInputRef.current) fileInputRef.current.value = '';
      setShowEmojiPicker(false);
      await load();
      setUploadingFiles(false);
    } catch (err) {
      setUploadingFiles(false);
      setDrafts(previous => ({ ...previous, [draftKey]: {
        ...(previous[draftKey] ?? draft), error: err instanceof Error ? err.message : '发送失败，请重试',
      } }));
    }
  };

  const handleLike = async (id: string) => {
    if (!companyId) {
      setError(lang === 'zh' ? '请先加入公司后点赞' : 'Join a company before liking messages');
      return;
    }
    try {
      const res = await likeChannelMessage(Number(id));
      setMessages((prev) =>
        prev.map((m) => (m.id === id ? { ...m, likes: res.likes } : m)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '点赞失败');
    }
  };

  const sendCallSignal = (payload: Record<string, unknown>) => {
    const socket = callSocketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
  };

  const closePeerConnection = (remoteUserId: number) => {
    const peer = peerConnectionsRef.current.get(remoteUserId);
    peer?.close();
    peerConnectionsRef.current.delete(remoteUserId);
    pendingCandidatesRef.current.delete(remoteUserId);
    setRemoteConnected(peerConnectionsRef.current.size > 0);
  };

  const flushPendingCandidates = async (remoteUserId: number, peer: RTCPeerConnection) => {
    const pending = pendingCandidatesRef.current.get(remoteUserId) || [];
    if (!peer.remoteDescription || pending.length === 0) return;
    pendingCandidatesRef.current.delete(remoteUserId);
    for (const candidate of pending) await peer.addIceCandidate(candidate);
  };

  const ensurePeerConnection = (remoteUserId: number, initiator: boolean, iceServers?: RTCIceServer[]) => {
    const existing = peerConnectionsRef.current.get(remoteUserId);
    if (existing) return existing;
    const peer = new RTCPeerConnection({ iceServers: iceServers || callConfig?.ice_servers || [] });
    const localStream = mediaStreamRef.current;
    localStream?.getTracks().forEach((track) => peer.addTrack(track, localStream));
    peer.onicecandidate = (event) => {
      if (event.candidate) {
        sendCallSignal({ type: 'ice', candidate: event.candidate.toJSON(), to_user_id: remoteUserId });
      }
    };
    peer.ontrack = (event) => {
      const stream = event.streams[0];
      if (!stream) return;
      if (remoteMediaRef.current) remoteMediaRef.current.srcObject = stream;
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = stream;
        void remoteAudioRef.current.play().catch(() => undefined);
      }
      setRemoteConnected(true);
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'failed' || peer.connectionState === 'closed') closePeerConnection(remoteUserId);
    };
    peerConnectionsRef.current.set(remoteUserId, peer);
    if (initiator) {
      void (async () => {
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        if (peer.localDescription) {
          sendCallSignal({ type: 'offer', sdp: peer.localDescription, to_user_id: remoteUserId });
        }
      })().catch(() => setError(lang === 'zh' ? '鍒涘缓閫氳瘽 offer 澶辫触' : 'Unable to create a call offer'));
    }
    return peer;
  };

  const handleCallSignal = async (payload: CallSignal) => {
    if (payload.type === 'joined') {
      setCallParticipants(payload.participants || []);
      if (payload.ice_servers) {
        setCallConfig((previous) => ({
          configured: previous?.configured ?? payload.ice_servers!.length > 0,
          ice_servers: payload.ice_servers!,
          message: previous?.message || (payload.ice_servers!.length ? '通话服务可用' : '企业通话服务尚未配置'),
        }));
      }
      const localUserId = Number(payload.user_id ?? user.id);
      for (const participantId of payload.participants || []) {
        if (participantId !== localUserId) ensurePeerConnection(participantId, true, payload.ice_servers);
      }
      return;
    }
    if (payload.type === 'peer_joined' && payload.from_user_id) {
      setCallParticipants((previous) => Array.from(new Set([...previous, payload.from_user_id!])));
      return;
    }
    if (payload.type === 'peer_left' && payload.from_user_id) {
      closePeerConnection(payload.from_user_id);
      setCallParticipants((previous) => previous.filter((id) => id !== payload.from_user_id));
      return;
    }
    if (payload.type === 'error') {
      setError(payload.message || (lang === 'zh' ? '閫氳瘽淇″彿閿欒' : 'Call signaling error'));
      return;
    }
    const remoteUserId = Number(payload.from_user_id);
    if (!Number.isFinite(remoteUserId)) return;
    if (payload.type === 'offer' && payload.sdp) {
      const peer = ensurePeerConnection(remoteUserId, false, payload.ice_servers);
      await peer.setRemoteDescription(payload.sdp);
      await flushPendingCandidates(remoteUserId, peer);
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      if (peer.localDescription) sendCallSignal({ type: 'answer', sdp: peer.localDescription, to_user_id: remoteUserId });
      return;
    }
    if (payload.type === 'answer' && payload.sdp) {
      const peer = ensurePeerConnection(remoteUserId, false, payload.ice_servers);
      await peer.setRemoteDescription(payload.sdp);
      await flushPendingCandidates(remoteUserId, peer);
      return;
    }
    if (payload.type === 'ice' && payload.candidate) {
      const peer = ensurePeerConnection(remoteUserId, false, payload.ice_servers);
      if (peer.remoteDescription) await peer.addIceCandidate(payload.candidate);
      else pendingCandidatesRef.current.set(remoteUserId, [...(pendingCandidatesRef.current.get(remoteUserId) || []), payload.candidate]);
    }
  };

  const finishCallRecording = async (sessionId: number | null) => {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (!recorder || !sessionId || recorder.state === 'inactive') return;
    const blob = await new Promise<Blob | null>((resolve) => {
      recorder.onstop = () => resolve(recorderChunksRef.current.length ? new Blob(recorderChunksRef.current, { type: recorder.mimeType || 'audio/webm' }) : null);
      recorder.stop();
    });
    recorderChunksRef.current = [];
    if (!blob || blob.size === 0) return;
    const mime = blob.type || 'audio/webm';
    const extension = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
    try {
      await uploadCallRecording(sessionId, new File([blob], `call-${sessionId}.${extension}`, { type: mime }));
      const transcription = await transcribeCallSession(sessionId);
      if (transcription.transcription_status === 'completed') {
        setCallSummary(await summarizeCallSession(sessionId));
      } else if (transcription.transcription_status === 'unavailable') {
        setError(lang === 'zh' ? '通话已保存，但当前未配置真实语音转写服务' : 'Call saved, but live transcription is not configured');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '通话记录处理失败');
    }
  };

  const endCall = async () => {
    const sessionId = callSessionId;
    const socket = callSocketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'leave' }));
    socket?.close();
    callSocketRef.current = null;
    peerConnectionsRef.current.forEach((peer) => peer.close());
    peerConnectionsRef.current.clear();
    pendingCandidatesRef.current.clear();
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
    await finishCallRecording(sessionId);
    if (sessionId) {
      await endCallSession(sessionId).catch(() => undefined);
      setCallSessionId(null);
    }
    if (localMediaRef.current) localMediaRef.current.srcObject = null;
    if (remoteMediaRef.current) remoteMediaRef.current.srcObject = null;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    setRemoteConnected(false);
    setCallParticipants([]);
    setCallMode('idle');
  };

  const startCall = async (mode: 'voice' | 'video') => {
    if (!activeConversationId) {
      setError(lang === 'zh' ? '请先打开一个私信会话再发起通话' : 'Open a direct conversation before calling');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(lang === 'zh' ? '当前浏览器不支持媒体权限' : 'Media permissions are unavailable in this browser');
      return;
    }
    if (typeof RTCPeerConnection === 'undefined') {
      setError(lang === 'zh' ? '当前浏览器不支持 WebRTC' : 'WebRTC is unavailable in this browser');
      return;
    }
    try {
      await endCall();
      const session = await createCallSession({ conversation_id: activeConversationId, call_type: mode === 'voice' ? 'audio' : 'video', project_id: projectId && projectId !== 'all' ? Number(projectId) : undefined });
      setCallSessionId(session.id);
      mediaStreamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true, video: mode === 'video' });
      if (typeof MediaRecorder !== 'undefined' && mediaStreamRef.current) {
        const recorder = new MediaRecorder(mediaStreamRef.current);
        recorder.ondataavailable = (event) => { if (event.data.size > 0) recorderChunksRef.current.push(event.data); };
        recorder.start();
        recorderRef.current = recorder;
      }
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = getToken();
      const socket = new WebSocket(`${protocol}//${window.location.host}/api/v1/calls/ws/${activeConversationId}`);
      callSocketRef.current = socket;
      // 令牌走首帧而非 query：URL 会进反代日志与 Referer
      socket.onopen = () => socket.send(JSON.stringify({ type: 'auth', token: token || '' }));
      socket.onmessage = (event) => {
        try {
          void handleCallSignal(JSON.parse(event.data) as CallSignal).catch(() => setError(lang === 'zh' ? '处理通话信令失败' : 'Unable to process call signaling'));
        } catch {
          setError(lang === 'zh' ? '通话信令格式无效' : 'Invalid call signaling payload');
        }
      };
      socket.onclose = () => {
        if (callSocketRef.current !== socket) return;
        callSocketRef.current = null;
        peerConnectionsRef.current.forEach((peer) => peer.close());
        peerConnectionsRef.current.clear();
        pendingCandidatesRef.current.clear();
        setRemoteConnected(false);
        setCallParticipants([]);
        setCallMode('idle');
      };
      socket.onerror = () => setError(lang === 'zh' ? '通话信令连接失败' : 'Call signaling connection failed');
      setCallMode(mode);
      if (localMediaRef.current) localMediaRef.current.srcObject = mediaStreamRef.current;
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'zh' ? '未获得麦克风/摄像头权限' : 'Microphone/camera permission was denied'));
      await endCall();
    }
  };

  const handleDownload = async (attachment: MessageAttachment | CollabFile) => {
    try {
      let fileId: number | undefined;
      let filename = 'shared-file';
      let externalUrl: string | undefined;
      if ('originalName' in attachment) {
        fileId = attachment.fileId;
        filename = attachment.originalName || attachment.name || filename;
        externalUrl = attachment.url;
      } else {
        const collabFile = attachment as CollabFile;
        fileId = collabFile.id;
        filename = collabFile.original_name;
      }
      if (!fileId) {
        if (externalUrl) window.open(externalUrl, '_blank', 'noopener,noreferrer');
        return;
      }
      const blob = await downloadCollabFile(fileId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'file download failed');
    }
  };

  const appendEmoji = (emoji: string) => {
    changeDraft({text: inputText + emoji});
    setShowEmojiPicker(false);
  };

  if (newChatOpen) return <WorkContactsPage companyId={companyId || null} onBack={() => setNewChatOpen(false)}
    onCreated={(id,title)=>{
      setConversations(old => old.some(c=>c.id===id) ? old : [...old,{id,title,company_id:companyId!,kind:'direct',members:[]}]);
      setActiveConversationId(id); setActiveChannel('direct'); setNewChatOpen(false);
    }} />;

  return (
    <div className="space-y-6 animate-in pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-surface-container-lowest dark:bg-surface-container p-6 rounded-xl border border-outline-variant/30 shadow-sm dark:shadow-none">
        <div>
          <h1 className="text-2xl font-medium  text-on-surface flex items-center gap-2 tabular-nums">
            <span className="material-symbols-outlined text-inherit text-[18px]">forum</span>
            {lang === 'zh' ? '消息中心' : 'Messages'}
          </h1>
          {!companyId && (
            <p className="text-sm text-on-surface-variant mt-1">
              {lang === 'zh'
                ? '未绑定公司，请先创建或加入公司后使用团队消息'
                : 'Join or create a company to use team messages'}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {onCreateCompany && !companyId && (
            <button
              type="button"
              onClick={onCreateCompany}
              className="px-4 py-2 rounded-lg bg-primary text-on-primary text-sm font-medium cursor-pointer tabular-nums"
            >
              {lang === 'zh' ? '创建公司' : 'Create company'}
            </button>
          )}
          <button type="button" onClick={() => void startCall('voice')} className="px-2 py-2 rounded-lg border border-outline-variant text-xs font-medium text-on-surface-variant hover:text-primary tabular-nums" title="Voice call"><span className="material-symbols-outlined text-[18px]">call</span></button>
          <button type="button" onClick={() => void startCall('video')} className="px-2 py-2 rounded-lg border border-outline-variant text-xs font-medium text-on-surface-variant hover:text-primary tabular-nums" title="Video call"><span className="material-symbols-outlined text-[18px]">videocam</span></button>
          <button type="button" onClick={() => void summarizeCurrentConversation()} disabled={summaryLoading} className="px-2 py-2 rounded-lg border border-primary/30 text-xs font-medium text-primary hover:bg-primary/5 disabled:opacity-50 tabular-nums" title="AI 总结聊天记录"><span className="material-symbols-outlined text-[18px]">description</span></button>
        </div>
      </div>

      {callMode !== 'idle' && <div className="flex flex-wrap items-center gap-3 px-4 py-3 rounded-xl border border-primary/30 bg-primary/5 text-xs">
        <div className="flex items-center gap-2 w-full">
          <span className="font-medium text-primary tabular-nums">{callMode === 'video' ? 'Video call' : 'Voice call'} · {callParticipants.length} participant(s)</span>
          {remoteConnected && <span className="text-[#2f7d4f]">Connected</span>}
          {!remoteConnected && <span className="text-on-surface-variant">Waiting for peer…</span>}
          {!callConfig?.configured && <span className="text-[#a86412]">企业通话服务尚未配置，请联系管理员。</span>}
          {callConfig?.configured && <span className="text-on-surface-variant">通话服务可用</span>}
          <button type="button" onClick={endCall} className="ml-auto px-3 py-2 rounded-lg bg-error text-on-error font-medium tabular-nums">结束通话</button>
        </div>
        <div className="flex gap-2 w-full">
          <video ref={localMediaRef} autoPlay muted playsInline className={callMode === 'video' ? 'w-32 h-20 rounded-lg bg-black object-cover' : 'hidden'} aria-label="Local video preview" />
          <video ref={remoteMediaRef} autoPlay playsInline className={callMode === 'video' ? 'flex-1 min-w-48 h-32 rounded-lg bg-black object-cover' : 'hidden'} aria-label="Remote video" />
          <audio ref={remoteAudioRef} autoPlay className={callMode === 'voice' ? 'w-full' : 'hidden'} aria-label="Remote audio" />
        </div>
      </div>}

      {error && (
        <div className="px-4 py-2 rounded-xl bg-surface-container-lowest dark:bg-surface-container text-[#a86412] text-sm border border-outline-variant flex items-center justify-between gap-3">
          <span>{error}</span>
          {loadFailed && (
            <button type="button" onClick={() => void load()} className="px-3 py-1 rounded-lg bg-surface-container font-medium cursor-pointer tabular-nums">重试</button>
          )}
        </div>
      )}

      {communicationSummary && (
        <section className="px-4 py-3 rounded-xl bg-primary/5 border border-primary/20 text-sm space-y-1">
          <div className="font-medium text-primary tabular-nums">AI 聊天总结 · {communicationSummary.source_count} 条来源</div>
          <button className="float-right text-xs" onClick={() => setCommunicationSummary(null)}>关闭总结</button>
          <p className="whitespace-pre-wrap text-on-surface">{communicationSummary.summary_text}</p>
          <div className="text-xs text-on-surface-variant">生成方式：{communicationSummary.provider}</div>
        </section>
      )}
      {callSummary && (
        <section className="px-4 py-3 rounded-xl bg-surface-container-lowest dark:bg-surface-container border border-outline-variant text-sm space-y-1">
          <div className="font-medium text-[#2f7d4f] tabular-nums">AI 通话总结 · {callSummary.source_count} 条转写来源</div>
          <p className="whitespace-pre-wrap text-[#2f7d4f]">{callSummary.summary_text}</p>
          <div className="text-xs text-[#2f7d4f]">生成方式：{callSummary.provider}</div>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-h-[600px]">
        <div className="lg:col-span-3 bg-surface-container-lowest dark:bg-surface-container p-5 rounded-xl border border-outline-variant/30 shadow-sm dark:shadow-none">
          <div className="relative mb-4">
            <span className="material-symbols-outlined absolute left-3 top-2.5 text-inherit text-[18px]">
              search
            </span>
            <input
              type="text"
              placeholder={lang === 'zh' ? '搜索聊天内容...' : 'Search...'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-surface-container border border-outline-variant/40 focus:outline-none focus:ring-2 focus:ring-primary/40 text-on-surface"
            />
          </div>
          <div className="space-y-1">
            {channels.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => setActiveChannel(ch.id)}
                className={`w-full text-left px-3 py-2 rounded-lg text-sm font-medium transition-ink-colors cursor-pointer ${
                  activeChannel === ch.id
                    ? 'bg-primary text-on-primary'
                    : 'text-on-surface-variant hover:bg-surface-container'
                }`}
              >
                {lang === 'zh' ? ch.labelZh : ch.labelEn}
              </button>
            ))}
            {activeChannel === 'direct' && (
              <div className="mt-3 pt-3 border-t border-outline-variant/30 space-y-1">
                <button type="button" onClick={() => setNewChatOpen(true)} className="w-full px-3 py-2 rounded-lg text-primary text-left text-sm font-medium tabular-nums">{lang === 'zh' ? '新建私聊' : 'New private chat'}</button>
                {conversations.map((conversation) => (
                  <button key={conversation.id} type="button" data-testid={`direct-conversation-${conversation.id}`} onClick={() => setActiveConversationId(conversation.id)} className={`w-full text-left px-3 py-2 rounded-lg text-xs ${activeConversationId === conversation.id ? 'bg-primary/10 text-primary font-medium' : 'text-on-surface-variant hover:bg-surface-container'}`}>
                    {conversation.title || conversation.members.map((member) => member.name).join(', ') || (lang === 'zh' ? '私信会话' : 'Direct conversation')}
                    {conversation.last_message && <span className="block truncate text-on-surface-variant mt-1">{conversation.last_message.body}</span>}
                  </button>
                ))}
                {!conversations.length && <p className="text-xs text-on-surface-variant px-3">{lang === 'zh' ? '暂无私信会话，请选择工作联系人。' : 'Choose a work contact to start a chat.'}</p>}
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-6 bg-surface-container-lowest dark:bg-surface-container rounded-xl border border-outline-variant/30 shadow-sm dark:shadow-none flex flex-col">
          <div className="flex-1 overflow-y-auto p-5 space-y-4 max-h-[520px]">
            {canLoadOlder && (
              <div className="text-center">
                <button
                  type="button"
                  data-testid="messages-load-older"
                  disabled={loadingOlder}
                  onClick={() => void loadOlderMessages()}
                  className="px-4 py-2 rounded-lg bg-surface-container text-xs font-medium text-primary cursor-pointer disabled:opacity-50 tabular-nums"
                >
                  {loadingOlder ? '正在加载…' : '加载更早的消息'}
                </button>
              </div>
            )}
            {filteredMessages.length === 0 && (
              <p className="text-sm text-on-surface-variant text-center py-12">
                {lang === 'zh' ? '暂无消息，发送第一条吧' : 'No messages yet'}
              </p>
            )}
            {filteredMessages.map((msg) => (
              <div key={msg.id} className="flex gap-3">
                {msg.senderAvatar ? (
                  <img
                    src={msg.senderAvatar}
                    alt=""
                    className="w-10 h-10 rounded-full object-cover bg-surface-container"
                  />
                ) : (
                  <span className="w-10 h-10 rounded-full bg-primary/10 text-primary text-xs font-medium flex items-center justify-center tabular-nums">
                    {msg.senderName ? msg.senderName.slice(0, 1) : '?'}
                  </span>
                )}
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className="text-sm font-medium text-on-surface tabular-nums">{msg.senderName}</span>
                    <span className="text-xs text-on-surface-variant">{msg.timestamp}</span>
                  </div>
                   <p className="text-sm text-on-surface mt-1 whitespace-pre-wrap">{msg.content}</p>
                   {msg.attachments?.length ? (
                     <div className="mt-2 space-y-2">
                       {msg.attachments.map((attachment, index) => (
                         <button key={`${attachment.fileId || attachment.url || attachment.name}-${index}`} type="button" onClick={() => void handleDownload(attachment)} className="flex items-center gap-2 max-w-full px-2 py-2 rounded-lg bg-surface-container text-left hover:bg-primary/10">
                           <span className="material-symbols-outlined text-inherit text-[18px]">description</span>
                           <span className="text-xs font-medium truncate tabular-nums">{attachment.originalName || attachment.name || 'shared file'}</span>
                           {attachment.sizeBytes ? <span className="text-xs text-on-surface-variant">{Math.ceil(attachment.sizeBytes / 1024)} KB</span> : null}
                         </button>
                       ))}
                     </div>
                   ) : null}
                   <button
                    type="button"
                    onClick={() => void handleLike(msg.id)}
                    className="mt-2 text-xs font-medium text-on-surface-variant hover:text-primary cursor-pointer tabular-nums"
                  >
                    ♥ {msg.likes || 0}
                  </button>
                </div>
              </div>
            ))}
          </div>
          <form onSubmit={(e) => void handleSendMessage(e)} className="p-4 border-t border-outline-variant/30 flex gap-2">
            <input
              value={inputText}
              onChange={(e) => changeDraft({ text: e.target.value })}
              placeholder={lang === 'zh' ? '输入消息…' : 'Type a message…'}
               className="flex-1 px-4 py-2 rounded-lg bg-surface-container border border-outline-variant/40 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
             />
             {draft.error && <span role="alert" className="text-error text-xs">{draft.error}，可再次发送</span>}
             <input key={draftKey} ref={fileInputRef} type="file" multiple className="hidden" onChange={(event) => changeDraft({ files: Array.from(event.target.files || []) })} />
             <div className="relative">
               <button type="button" onClick={() => setShowEmojiPicker((value) => !value)} className="px-2 py-2 rounded-lg border border-outline-variant text-on-surface-variant" title={lang === 'zh' ? '表情' : 'Emoji'}>😊</button>
               {showEmojiPicker && <div className="absolute bottom-12 right-0 z-20 p-2 rounded-xl bg-surface-container-lowest dark:bg-surface-container border border-outline-variant shadow-sm dark:shadow-none flex gap-1">{['😀', '👍', '🎉', '✅', '🙏', '🔥'].map((emoji) => <button key={emoji} type="button" onClick={() => appendEmoji(emoji)} className="p-2 hover:bg-surface-container rounded">{emoji}</button>)}</div>}
             </div>
             <button type="button" onClick={() => fileInputRef.current?.click()} className="px-2 py-2 rounded-lg border border-outline-variant text-on-surface-variant" title={lang === 'zh' ? '上传文件' : 'Upload file'}><span className="material-symbols-outlined text-[18px]">attach_file</span></button>
            <input value={attachmentUrl} onChange={(e) => changeDraft({ url: e.target.value })} placeholder={lang === 'zh' ? '附件链接（可选）' : 'Attachment URL'} className="w-28 px-2 py-2 rounded-lg bg-surface-container border border-outline-variant/40 text-xs" />
             {selectedFiles.length > 0 && <span className="absolute -mt-10 ml-2 max-w-[220px] truncate text-xs text-on-surface-variant">{selectedFiles.map((file) => file.name).join(', ')}</span>}
             <button
               type="submit"
               disabled={uploadingFiles || (!inputText.trim() && selectedFiles.length === 0 && !attachmentUrl.trim())}
               className="px-5 py-2 rounded-lg bg-primary text-on-primary text-sm font-medium cursor-pointer disabled:opacity-50 tabular-nums"
             >
              {lang === 'zh' ? '发送' : 'Send'}
            </button>
          </form>
        </div>
        <aside className="lg:col-span-3 bg-surface-container-lowest p-5 rounded-xl border border-outline-variant/30 shadow-sm dark:shadow-none space-y-5">
          <div>
            <h2 className="text-sm font-medium text-on-surface tabular-nums">{lang === 'zh' ? '频道成员' : 'Members'}</h2>
            <p className="text-xs text-on-surface-variant mt-1">{members.length} {lang === 'zh' ? '位成员' : 'members'}</p>
          </div>
          <div className="space-y-2">
            {members.slice(0, 8).map((member) => (
              <div key={member.id} className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${presence[member.id] === 'online' ? 'bg-secondary' : presence[member.id] === 'busy' ? 'bg-[#a86412]' : 'bg-outline-variant'}`} />
                {member.avatar ? (
                  <img src={member.avatar} alt="" className="w-7 h-7 rounded-full bg-surface-container object-cover" />
                ) : (
                  <span className="w-7 h-7 rounded-full bg-primary/10 text-primary text-xs font-medium flex items-center justify-center tabular-nums">
                    {member.name.slice(0, 1)}
                  </span>
                )}
                <span className="text-xs font-medium truncate tabular-nums">{member.name}</span>
              </div>
            ))}
            {!members.length && <p className="text-xs text-on-surface-variant">{lang === 'zh' ? '暂无成员数据' : 'No member data'}</p>}
          </div>
          <div className="pt-4 border-t border-outline-variant/30">
            <div className="flex gap-1 mb-3">{(['files', 'tasks', 'about'] as const).map((tab) => <button key={tab} type="button" onClick={() => setRightTab(tab)} className={`px-2 py-1 rounded-lg text-xs font-medium ${rightTab === tab ? 'bg-primary text-on-primary' : 'bg-surface-container text-on-surface-variant'}`}>{tab === 'files' ? (lang === 'zh' ? '文件' : 'Files') : tab === 'tasks' ? (lang === 'zh' ? '任务' : 'Tasks') : (lang === 'zh' ? '关于' : 'About')}</button>)}</div>
            {pinForm && <form className="space-y-2" onSubmit={async event => {
              event.preventDefault();
              const channel = channelMap[activeChannel];
              if (!channel || !pinTitle.trim() || !/^https?:\/\//i.test(pinUrl)) return;
              try {
                const link = await createPinnedLink(channel, { title: pinTitle.trim(), url: pinUrl.trim() });
                if (currentDraftKey.current === draftKey) setPinnedLinks(previous => [link, ...previous]);
                setPinForm(false); setPinTitle(''); setPinUrl('');
              } catch (err) { setError(err instanceof Error ? err.message : '保存失败'); }
            }}>
              <input required placeholder="链接标题" value={pinTitle} onChange={e => setPinTitle(e.target.value)} />
              <input required type="url" placeholder="网页地址" value={pinUrl} onChange={e => setPinUrl(e.target.value)} />
              <button type="submit">保存链接</button> <button type="button" onClick={() => setPinForm(false)}>取消</button>
            </form>}
            {rightTab === 'files' && <div className="space-y-2">{files.length ? files.map((file, index) => <button key={`${file.message_id || file.id}-${index}`} type="button" onClick={() => void handleDownload(file)} className="w-full text-left block p-2 rounded-lg bg-surface-container text-xs text-primary truncate">{file.original_name || 'shared file'}</button>) : <p className="text-xs text-on-surface-variant">{lang === 'zh' ? '暂无最近分享文件' : 'No shared files yet'}</p>}{pinnedLinks.map((link) => <a key={link.id} href={link.url} target="_blank" rel="noreferrer" className="block p-2 rounded-lg bg-primary/5 text-xs text-primary truncate">📌 {link.title}</a>)}{channelMap[activeChannel] && <button type="button" onClick={() => setPinForm(true)} className="text-xs text-primary">+ 固定链接</button>}</div>}
            {rightTab === 'tasks' && <>
            <h2 className="text-sm font-medium text-on-surface tabular-nums">{lang === 'zh' ? '项目任务' : 'Project tasks'}</h2>
            <div className="space-y-2 mt-3">
              {tasks.slice(0, 5).map((task) => (
                <button key={task.id} type="button" onClick={() => onSelectTask?.(task)} className="w-full text-left p-2 rounded-lg hover:bg-surface-container text-xs">
                  <span className={`font-medium line-clamp-2 ${task.status === 'Done' ? 'ink-done' : ''}`}>{task.title}</span>
                  <span className="text-on-surface-variant">{task.status}</span>
                </button>
              ))}
              {!tasks.length && <p className="text-xs text-on-surface-variant">{lang === 'zh' ? '暂无关联任务' : 'No linked tasks'}</p>}
            </div>
            </>}
            {rightTab === 'about' && <div className="space-y-2">{activityItems.length ? activityItems.slice(0, 8).map((item) => <div key={item.id} className="relative pl-4 py-2 rounded-lg bg-surface-container text-xs"><span className="absolute left-1.5 top-3 w-1.5 h-1.5 rounded-full bg-primary" /><p className="font-normal text-on-surface tabular-nums">{item.title || item.type}</p><p className="text-xs text-on-surface-variant mt-1">{item.created_at ? item.created_at.slice(5, 16).replace('T', ' ') : ''}</p></div>) : <p className="text-xs text-on-surface-variant">{lang === 'zh' ? '暂无活动记录' : 'No activity yet'}</p>}</div>}
          </div>
        </aside>
      </div>
    </div>
  );
};
