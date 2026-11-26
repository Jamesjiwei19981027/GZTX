import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/errors/app_error.dart';
import '../../../design/design.dart';
import '../data/reports_api.dart';
import '../models/report_capabilities.dart';
import '../models/report_models.dart';
import '../services/report_draft_store.dart';
import '../widgets/report_ui.dart';
import 'report_scope.dart';

/// 写汇报（路由 `ai-report-create` / `/reports/create`）。
///
/// 对齐网页版 `MyReportEditor.tsx`：
/// - 两个自增高输入框（已完成 / 进行中·风险），输入越多框越高；
/// - 内容实时写入本地隔离草稿，断网也不丢；
/// - 提交前校验“直属领导不能是自己”；
/// - AI 生成期间显示进行中，离开页面后再次进入可从服务端草稿恢复结果。
class ReportEditorScreen extends StatefulWidget {
  const ReportEditorScreen({
    super.key,
    this.api,
    this.userId,
    this.companyId,
    this.projectId,
    this.projectName,
    this.projects,
    this.onSelectProject,
    this.draftStore,
    this.initialDraftReportId,
    this.periodLabel,
    this.now,
    this.initialSupplement,
  });

  final ReportsApi? api;
  final int? userId;
  final int? companyId;
  final int? projectId;
  final String? projectName;
  final List<ProjectOption>? projects;
  final ValueChanged<ProjectOption>? onSelectProject;
  final ReportDraftStore? draftStore;
  final int? initialDraftReportId;
  final String? periodLabel;
  final DateTime? now;
  final String? initialSupplement;

  @override
  State<ReportEditorScreen> createState() => _ReportEditorScreenState();
}

class _ReportEditorScreenState extends State<ReportEditorScreen> {
  final TextEditingController _completed = TextEditingController();
  final TextEditingController _inProgress = TextEditingController();

  ReportsApi? _api;
  ReportDraftStore? _store;
  Timer? _saveTimer;
  int _projectId = 0;
  int _userId = 0;
  bool _hydrating = true;
  bool _initialising = true;
  bool _generating = false;
  bool _submitting = false;
  String? _error;
  String? _info;
  String? _loadWarning;
  int _version = 0;
  bool _disposed = false;
  bool _submitted = false;
  final _appliedSupplements = <(int, int, int?, String)>{};
  int? _lastInitialDraftId;
  String? _lastSupplement;

  int? _draftReportId;
  AgentReport? _returnedReport;
  int? _myBindingId;
  int? _parentUserId;
  List<ReportSource> _sources = const [];
  List<ReportTaskSnapshot> _taskSnapshots = const [];
  List<ReportEvidenceSnapshot> _evidenceSnapshots = const [];
  List<ReportMember> _members = const [];

  @override
  void initState() {
    super.initState();
    _completed.addListener(_onTextChanged);
    _inProgress.addListener(_onTextChanged);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _sync();
  }

  @override
  void didUpdateWidget(covariant ReportEditorScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.projectId != widget.projectId ||
        oldWidget.api != widget.api ||
        oldWidget.userId != widget.userId ||
        oldWidget.initialDraftReportId != widget.initialDraftReportId ||
        oldWidget.initialSupplement != widget.initialSupplement) {
      _sync();
    }
  }

  void _sync() {
    final projectId = ReportScope.projectId(context, widget.projectId);
    final userId = ReportScope.userId(context, widget.userId);
    final api = widget.api ?? _api ?? ReportsApi(context.apiClient);
    final store = widget.draftStore ?? _store ?? ReportDraftStore();
    if (projectId == _projectId &&
        userId == _userId &&
        api == _api &&
        store == _store &&
        widget.initialDraftReportId == _lastInitialDraftId &&
        widget.initialSupplement == _lastSupplement &&
        !_initialising) {
      return;
    }

    // 切换前先用旧的用户/项目 ID 保存快照并取消待处理计时器
    final outgoingProjectId = _projectId;
    final outgoingUserId = _userId;
    final outgoingStore = _store;
    final outgoingDraftId = _draftReportId;
    final outgoingSummary = _combinedSummary;

    _saveTimer?.cancel();
    _saveTimer = null;

    if (!_submitted &&
        !_hydrating &&
        outgoingProjectId > 0 &&
        outgoingStore != null) {
      unawaited(outgoingStore.save(
        userId: outgoingUserId,
        projectId: outgoingProjectId,
        summary: outgoingSummary,
        completed: _completed.text,
        inProgress: _inProgress.text,
        draftReportId: outgoingDraftId,
      ));
    }

    // 先置 hydrating = true 避免清空输入框时触发新自动保存计时器
    _hydrating = true;
    _completed.clear();
    _inProgress.clear();

    _projectId = projectId;
    _userId = userId;
    _api = api;
    _store = store;
    _lastInitialDraftId = widget.initialDraftReportId;
    _lastSupplement = widget.initialSupplement;
    _generating = false;
    _submitting = false;
    _draftReportId = widget.initialDraftReportId;
    _returnedReport = null;
    _parentUserId = null;
    _myBindingId = null;
    _sources = const [];
    _taskSnapshots = const [];
    _evidenceSnapshots = const [];
    _members = const [];
    _error = null;
    _info = null;
    _loadWarning = null;
    _initialising = true;
    _initialise();
  }

  Future<void> _initialise() async {
    final version = ++_version;
    final projectId = _projectId;
    final userId = _userId;
    if (projectId <= 0) {
      if (mounted) setState(() => _initialising = false);
      return;
    }

    String? warning;
    List<ReportMember> members = const [];
    List<ReportAgentBinding> bindings = const [];
    try {
      final results = await Future.wait<Object?>([
        _api!.listBindings(projectId),
        _api!.listProjectMembers(projectId),
      ]);
      bindings = results[0] as List<ReportAgentBinding>;
      members = results[1] as List<ReportMember>;
    } catch (cause) {
      if (_disposed || version != _version) return;
      warning = reportErrorMessage(cause, fallback: '未能加载汇报接收人信息');
    }

    ReportDraft? local;
    try {
      local = await _store!.load(userId: userId, projectId: projectId);
    } catch (cause) {
      warning ??= reportErrorMessage(cause, fallback: '未能读取本地草稿');
    }

    // 按优先级确定目标汇报（显式 draftReportId > 本地草稿关联的 ID > 服务器上本项目的草稿）
    int? targetReportId = widget.initialDraftReportId ?? local?.draftReportId;
    AgentReport? matchedServerDraft;
    int? resolvedParentUserId;
    try {
      final mine = await _api!.listMyReports(projectId: projectId);
      final drafts = mine
          .where((report) =>
              report.status == 'draft' ||
              (targetReportId == report.id && report.requiresRevision))
          .toList()
        ..sort((a, b) => b.id.compareTo(a.id));
      final nonEmptyDrafts = drafts
          .where((report) => report.summaryText.trim().isNotEmpty)
          .toList();

      targetReportId ??=
          (nonEmptyDrafts.isNotEmpty ? nonEmptyDrafts.first.id : null);

      if (targetReportId != null) {
        for (final draft in drafts) {
          if (draft.id == targetReportId) {
            matchedServerDraft = draft;
            break;
          }
        }
      }
      if (matchedServerDraft == null && widget.initialDraftReportId != null) {
        final detail = await _api!.getReport(widget.initialDraftReportId!);
        if (detail.projectId == projectId &&
            detail.authorUserId == userId &&
            (detail.status == 'draft' || detail.requiresRevision)) {
          matchedServerDraft = detail;
        }
      }
      if (matchedServerDraft != null) {
        resolvedParentUserId = matchedServerDraft.parentUserId;
      }
    } catch (cause) {
      if (local == null) {
        warning ??= reportErrorMessage(cause, fallback: '未能加载已生成的汇报草稿');
      }
    }

    if (targetReportId != null &&
        matchedServerDraft != null &&
        matchedServerDraft.payloadJson.isEmpty) {
      try {
        final detail = await _api!.getReport(targetReportId);
        if (_disposed || version != _version) return;
        if (detail.projectId != projectId ||
            detail.authorUserId != userId ||
            (detail.status != 'draft' && !detail.requiresRevision)) {
          throw ApiException('该汇报不属于当前用户和项目');
        }
        final listed = matchedServerDraft;
        matchedServerDraft = AgentReport(
          id: listed.id,
          projectId: listed.projectId,
          bindingId: listed.bindingId,
          authorUserId: listed.authorUserId,
          parentUserId: listed.parentUserId,
          status: listed.status,
          summaryText: listed.summaryText,
          payloadJson: detail.payloadJson,
          sourceCount: listed.sourceCount,
          sources: listed.sources,
          read: listed.read,
          readAt: listed.readAt,
          createdAt: listed.createdAt,
          submittedAt: listed.submittedAt,
          review: detail.review ?? listed.review,
        );
        resolvedParentUserId = matchedServerDraft.parentUserId;
      } catch (cause) {
        if (_disposed || version != _version) return;
        warning ??= reportErrorMessage(cause, fallback: '未能读取草稿详情与快照');
      }
    }

    if (_disposed || version != _version) return;

    int? myBindingId;
    for (final binding in bindings) {
      if (binding.role == 'member' && binding.userId == userId) {
        myBindingId = binding.id;
        break;
      }
    }

    // 本地文字只在“未关联汇报”或“关联的就是目标汇报”时沿用，避免把别的汇报的文字提交到目标汇报上
    final localMatchesTarget = local != null &&
        (local.draftReportId == null || local.draftReportId == targetReportId);
    final baseText =
        (localMatchesTarget ? local.completed ?? local.summary : null) ??
            matchedServerDraft?.editableSections.completed ??
            '';
    final incomingSupplement = widget.initialSupplement?.trim() ?? '';
    final supplementKey =
        (userId, projectId, widget.initialDraftReportId, incomingSupplement);
    final supplement =
        _appliedSupplements.contains(supplementKey) ? '' : incomingSupplement;
    if (supplement.isNotEmpty) _appliedSupplements.add(supplementKey);
    final text = [baseText, if (supplement.isNotEmpty) '补充说明：$supplement']
        .where((part) => part.isNotEmpty)
        .join('\n\n');
    final completed = text;
    final inProgress = (localMatchesTarget ? local.inProgress : null) ??
        matchedServerDraft?.editableSections.inProgress ??
        '';

    setState(() {
      _members = members;
      _myBindingId = myBindingId;
      _parentUserId = resolvedParentUserId;
      _draftReportId = targetReportId;
      _returnedReport = matchedServerDraft?.requiresRevision == true
          ? matchedServerDraft
          : null;
      _sources = matchedServerDraft?.sources ?? const [];
      _taskSnapshots = matchedServerDraft?.taskSnapshots ?? const [];
      _evidenceSnapshots = matchedServerDraft?.evidenceSnapshots ?? const [];
      _loadWarning = warning;
      _completed.text = completed;
      _inProgress.text = inProgress;
      _initialising = false;
    });
    _hydrating = false;
    if (supplement.isNotEmpty) await _persistDraft();
  }

  void _onTextChanged() {
    if (_hydrating || _submitted) return;
    _saveTimer?.cancel();
    _saveTimer = Timer(const Duration(milliseconds: 300), _persistDraft);
  }

  Future<void> _persistDraft() async {
    if (_submitted || _projectId <= 0) return;
    final saved = await _store!.save(
      userId: _userId,
      projectId: _projectId,
      summary: _combinedSummary,
      completed: _completed.text,
      inProgress: _inProgress.text,
      draftReportId: _draftReportId,
    );
    if (!saved && mounted) {
      showAppToast(context, '草稿保存失败，请检查设备存储空间', type: ToastType.error);
    }
  }

  String get _combinedSummary {
    final completed = _completed.text.trim();
    final inProgress = _inProgress.text.trim();
    return [completed, inProgress]
        .where((part) => part.isNotEmpty)
        .join('\n\n');
  }

  SupervisorResolution get _supervisor => resolveDirectSupervisor(
        members: _members,
        currentUserId: _userId,
        parentUserId: _parentUserId,
      );

  String get _periodLabel =>
      widget.periodLabel ?? reportPeriodLabel(widget.now ?? DateTime.now());

  Future<void> _generate() async {
    if (_generating || _submitting) return;
    final projectId = _projectId;
    final version = _version;
    setState(() {
      _generating = true;
      _error = null;
      _info = null;
    });
    try {
      final draft = await _api!.generateDraft(projectId: projectId);
      if (!mounted || _projectId != projectId || _version != version) return;
      _hydrating = true;
      setState(() {
        _draftReportId = draft.id;
        _completed.text = draft.editableSections.completed;
        _inProgress.text = draft.editableSections.inProgress;
        _sources = draft.sources;
        _taskSnapshots = draft.taskSnapshots;
        _evidenceSnapshots = draft.evidenceSnapshots;
        _parentUserId = draft.parentUserId;
        _info = '已基于当前项目任务与资料生成最新事实汇报草稿';
      });
      _hydrating = false;
      await _persistDraft();
    } catch (cause) {
      if (!mounted || _projectId != projectId || _version != version) return;
      setState(() {
        _error = reportErrorMessage(cause, fallback: '生成草稿失败，请稍后重试');
      });
    } finally {
      if (mounted && _projectId == projectId && _version == version) {
        setState(() => _generating = false);
      }
    }
  }

  Future<void> _submit() async {
    if (_submitting || _generating) return;
    final projectId = _projectId;
    final version = _version;
    if (_parentUserId != null && _supervisor.isSelf) {
      setState(() => _error = '直属领导不能是自己。人轴责任链要求汇报流向明确的上级管理者。');
      return;
    }
    final completed = _completed.text.trim();
    final inProgress = _inProgress.text.trim();
    final summary = inProgress.isEmpty
        ? completed
        : [
            if (completed.isNotEmpty) '【已完成】\n$completed',
            '【进行中 / 风险】\n$inProgress',
          ].join('\n\n');
    if (summary.isEmpty) {
      setState(() => _error = '请填写已完成或进行中的工作事实内容后再提交');
      return;
    }

    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      AgentReport result;
      final draftId = _draftReportId;
      if (draftId != null) {
        final original = _returnedReport;
        final bindingId = original?.bindingId ?? _myBindingId;
        try {
          result = await _api!.submitDraft(
            draftId,
            summary: summary,
            sections: {'completed': completed, 'in_progress': inProgress},
          );
        } on ApiException catch (cause) {
          if (cause.statusCode != 409 ||
              cause.code != 40910 ||
              original == null ||
              !original.isSubmitted) {
            rethrow;
          }
          final latest = await _api!.getReport(draftId);
          if (!latest.isSubmitted ||
              !latest.requiresRevision ||
              latest.authorUserId != _userId ||
              latest.projectId != projectId ||
              latest.summaryText != original.summaryText ||
              latest.review?.reviewedAt != original.review?.reviewedAt) {
            rethrow;
          }
          result = latest;
        }
        if (!mounted || version != _version) return;
        if (original != null &&
            result.id == original.id &&
            (result.review?.decision == 'returned' ||
                result.summaryText.trim() != summary)) {
          if (bindingId == null) {
            throw ApiException('未能确认原汇报归属，修订内容已保存在本机。');
          }
          result = await _api!.submitReport(
            projectId: projectId,
            bindingId: bindingId,
            summary: summary,
            sources: original.sources,
            sections: {
              ...original.payloadJson,
              'revision_of_report_id': original.id,
              'completed': completed,
              'in_progress': inProgress
            }
              ..remove('review')
              ..remove('review_history'),
          );
        }
      } else if (_myBindingId != null) {
        result = await _api!.submitReport(
          projectId: projectId,
          bindingId: _myBindingId!,
          sections: {
            'completed': _completed.text,
            'in_progress': _inProgress.text
          },
          summary: summary,
          sources: _sources,
        );
      } else {
        final draft = await _api!.createManualDraft(projectId, summary);
        if (!mounted || _version != version) return;
        _draftReportId = draft.id;
        await _persistDraft();
        result = await _api!.submitDraft(draft.id, summary: summary, sections: {
          'completed': _completed.text,
          'in_progress': _inProgress.text
        });
      }
      if (!mounted || _projectId != projectId || _version != version) return;
      _submitted = true;
      _saveTimer?.cancel();
      _saveTimer = null;
      await _store!.clear(userId: _userId, projectId: projectId);
      if (!mounted) return;
      context.pushReplacement(
        '/reports/submitted/${result.id}?projectId=$projectId',
      );
    } catch (cause) {
      if (!mounted || _projectId != projectId || _version != version) return;
      setState(() {
        _error = reportErrorMessage(cause, fallback: '提交汇报失败，请检查网络或权限');
      });
    } finally {
      if (mounted && _projectId == projectId && _version == version) {
        setState(() => _submitting = false);
      }
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _saveTimer?.cancel();
    // 离开页面前把尚未落盘的编辑内容写入本地草稿（已提交时不得再次回写；空内容即删除本地草稿）
    if (!_submitted && !_hydrating && _projectId > 0 && _store != null) {
      unawaited(_store!.save(
        userId: _userId,
        projectId: _projectId,
        summary: _combinedSummary,
        completed: _completed.text,
        inProgress: _inProgress.text,
        draftReportId: _draftReportId,
      ));
    }
    _completed.dispose();
    _inProgress.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final projectId = ReportScope.projectId(context, widget.projectId);
    final projectName = ReportScope.projectName(context, widget.projectName);
    final projects = ReportScope.projectOptions(context, widget.projects);

    if (projectId <= 0) {
      return AppScaffold(
        title: '编辑我的 AI 汇报',
        body: Column(
          children: [
            ReportProjectBar(
              projectName: '未选择项目',
              projects: projects,
              onSelect: widget.onSelectProject,
            ),
            const Expanded(
              child: AppEmptyState(
                title: '请先在具体项目中编辑汇报',
                description: '选择项目后即可撰写汇报并提交给直属领导。',
                icon: AppIcon(
                  'folder',
                  size: 18,
                ),
              ),
            ),
          ],
        ),
      );
    }

    final supervisor = _supervisor;

    return AppScaffold(
      title: '编辑我的 AI 汇报',
      body: ReportKeyboardPadding(
        child: Column(
          children: [
            ReportProjectBar(
              projectName: projectName,
              projects: projects,
              onSelect: widget.onSelectProject,
            ),
            Expanded(
              child: _initialising
                  ? const Center(child: AppLoading())
                  : SingleChildScrollView(
                      padding: const EdgeInsets.all(AppSpacing.lg),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _draftHeader(context, projectName),
                          if (_loadWarning != null) ...[
                            const SizedBox(height: AppSpacing.md),
                            ReportInfoBanner(
                              _loadWarning!,
                              tone: ReportBannerTone.warning,
                            ),
                          ],
                          if (_error != null) ...[
                            const SizedBox(height: AppSpacing.md),
                            ReportInfoBanner(_error!,
                                tone: ReportBannerTone.error),
                          ],
                          if (_info != null) ...[
                            const SizedBox(height: AppSpacing.md),
                            ReportInfoBanner(_info!,
                                tone: ReportBannerTone.success),
                          ],
                          const SizedBox(height: AppSpacing.lg),
                          _label(context, '汇报周期'),
                          const SizedBox(height: AppSpacing.xs),
                          ReportCard(
                            child: Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    _periodLabel,
                                    style: const TextStyle(fontSize: 14),
                                  ),
                                ),
                                const AppIcon(
                                  'calendar',
                                  size: 18,
                                  color: AppColors.textTertiary,
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: AppSpacing.lg),
                          _label(context, '已完成'),
                          const SizedBox(height: AppSpacing.xs),
                          AppTextField(
                            key: const ValueKey('report-completed-field'),
                            controller: _completed,
                            minLines: 4,
                            maxLines: null,
                            keyboardType: TextInputType.multiline,
                            placeholder: '描述本周已落地的具体成果、任务完成情况及评审结果…',
                            clearButtonEnabled: false,
                          ),
                          const SizedBox(height: AppSpacing.lg),
                          _label(context, '进行中 / 风险'),
                          const SizedBox(height: AppSpacing.xs),
                          AppTextField(
                            key: const ValueKey('report-in-progress-field'),
                            controller: _inProgress,
                            minLines: 3,
                            maxLines: null,
                            keyboardType: TextInputType.multiline,
                            placeholder: '描述当前阻塞问题、待决策事项或依赖外部的事项…',
                            clearButtonEnabled: false,
                          ),
                          const SizedBox(height: AppSpacing.lg),
                          const ReportSectionTitle(
                            '来源依据',
                            trailing: Text(
                              '严格基于项目事实',
                              style: TextStyle(
                                  fontSize: 12, color: AppColors.textTertiary),
                            ),
                          ),
                          const SizedBox(height: AppSpacing.sm),
                          ReportSourcesList(
                            sources: _sources,
                            taskSnapshots: _taskSnapshots,
                            evidenceSnapshots: _evidenceSnapshots,
                          ),
                          const SizedBox(height: AppSpacing.lg),
                          const ReportSectionTitle('提交接收人'),
                          const SizedBox(height: AppSpacing.sm),
                          _supervisorCard(context, supervisor),
                          TextButton(
                            onPressed: () => context.pushNamed('axis-root'),
                            child: const Text('在人轴中查看和配置责任链'),
                          ),
                          if (_parentUserId != null && supervisor.isSelf)
                            const Padding(
                              padding: EdgeInsets.only(top: AppSpacing.sm),
                              child: Text(
                                '直属领导不能是自己。请在人轴画布或设置中指定您的直属上级后再提交。',
                                style: TextStyle(
                                  fontSize: 12,
                                  color: AppColors.danger,
                                ),
                              ),
                            ),
                          const SizedBox(height: AppSpacing.xl),
                        ],
                      ),
                    ),
            ),
            _bottomBar(context, supervisor),
          ],
        ),
      ),
    );
  }

  Widget _draftHeader(BuildContext context, String projectName) {
    return Row(
      children: [
        const ReportStatusChip(
          label: '草稿 · 仅自己可见',
          tone: ReportBannerTone.warning,
        ),
        const Spacer(),
        Flexible(
          child: Text(
            '项目：$projectName',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.right,
            style: const TextStyle(fontSize: 12, color: AppColors.textTertiary),
          ),
        ),
      ],
    );
  }

  Widget _label(BuildContext context, String text) {
    return Text(
      text,
      style: TextStyle(
        fontSize: 13,
        fontWeight: FontWeight.w500,
        color: isDarkMode(context)
            ? AppColors.darkTextPrimary
            : AppColors.textPrimary,
      ),
    );
  }

  Widget _supervisorCard(
      BuildContext context, SupervisorResolution supervisor) {
    final dark = isDarkMode(context);

    // 只有当本次编辑的就是某份服务器草稿、且该草稿带 parent_user_id 时，才显示该接收人
    if (_parentUserId == null) {
      return Container(
        padding: const EdgeInsets.all(AppSpacing.md),
        decoration: BoxDecoration(
          color: dark ? AppColors.darkSurface : AppColors.surface,
          borderRadius: BorderRadius.circular(AppSpacing.radiusLg),
          border: Border.all(
            color: dark ? AppColors.darkBorder : AppColors.border,
          ),
        ),
        child: Row(
          children: [
            CircleAvatar(
              radius: 20,
              backgroundColor:
                  dark ? const Color(0xFF1E293B) : const Color(0xFFE2E8F0),
              child: AppIcon(
                'user',
                size: 18,
                color: dark
                    ? AppColors.darkTextSecondary
                    : AppColors.textSecondary,
              ),
            ),
            const SizedBox(width: AppSpacing.md),
            const Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '提交时由系统按人轴确定直属接收人',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                  SizedBox(height: 4),
                  Text(
                    '以人轴最新责任链实时流转，无需手动选择',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style:
                        TextStyle(fontSize: 12, color: AppColors.textTertiary),
                  ),
                ],
              ),
            ),
            const AppIcon(
              'check-circle',
              size: 18,
              color: AppColors.textDisabled,
            ),
          ],
        ),
      );
    }

    final danger = supervisor.isSelf;
    return Container(
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: danger
            ? (dark ? const Color(0xFF3A1B1B) : const Color(0xFFFDF1F0))
            : (dark ? AppColors.darkSurface : AppColors.surface),
        borderRadius: BorderRadius.circular(AppSpacing.radiusLg),
        border: Border.all(
          color: danger
              ? (dark ? const Color(0xFF7A3B36) : const Color(0xFFF3C9C4))
              : (dark ? AppColors.darkBorder : AppColors.border),
        ),
      ),
      child: Row(
        children: [
          CircleAvatar(
            radius: 20,
            backgroundColor:
                dark ? const Color(0xFF1E3355) : const Color(0xFFDCE8FB),
            child: Text(
              supervisor.name.characters.isNotEmpty
                  ? supervisor.name.characters.first
                  : '领',
              style: const TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w500,
                color: AppColors.primary,
              ),
            ),
          ),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        supervisor.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ),
                    if (danger) ...[
                      const SizedBox(width: AppSpacing.xs),
                      const ReportStatusChip(
                        label: '非法上级',
                        tone: ReportBannerTone.error,
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 4),
                const Text(
                  '以草稿创建时的人轴关系为准，提交时系统会重新确认',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12, color: AppColors.textTertiary),
                ),
              ],
            ),
          ),
          AppIcon(
            'check-circle',
            size: 18,
            color:
                supervisor.isValid ? AppColors.success : AppColors.textDisabled,
          ),
        ],
      ),
    );
  }

  Widget _bottomBar(BuildContext context, SupervisorResolution supervisor) {
    final dark = isDarkMode(context);
    final isBlocked =
        (_parentUserId != null && supervisor.isSelf) || _generating;
    return Container(
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: dark ? AppColors.darkSurface : Colors.white,
        border: Border(
          top:
              BorderSide(color: dark ? AppColors.darkBorder : AppColors.border),
        ),
      ),
      child: Row(
        children: [
          Expanded(
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: AppButton(
                label: _generating ? '正在提取事实…' : '重新生成',
                variant: AppButtonVariant.secondary,
                isLoading: _generating,
                onPressed: _submitting ? null : _generate,
                icon: _generating
                    ? null
                    : const AppIcon(
                        'ai',
                        size: 18,
                      ),
              ),
            ),
          ),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: AppButton(
                label: _submitting ? '正在提交…' : '确认提交',
                isLoading: _submitting,
                onPressed: isBlocked ? null : _submit,
                icon: _submitting
                    ? null
                    : const AppIcon('send', size: 18, color: Colors.white),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
