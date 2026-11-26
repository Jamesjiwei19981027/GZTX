import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/errors/app_error.dart';
import '../../../design/design.dart';
import '../data/reports_api.dart';
import '../models/report_capabilities.dart';
import '../models/report_models.dart';
import '../widgets/report_ui.dart';
import 'report_scope.dart';

/// 直属领导汇报收件箱（路由 `ai-inbox` / `/reports/inbox`）。
///
/// 对齐网页版 `ManagerReportInbox.tsx`：直属下属 / 全部下属切换、
/// 未读 / 全部 / 待补资料筛选、打开即标记已读、覆盖统计与汇总入口。
class ReportInboxScreen extends StatefulWidget {
  const ReportInboxScreen({
    super.key,
    this.api,
    this.userId,
    this.projectId,
    this.projectName,
    this.projects,
    this.onSelectProject,
  });

  final ReportsApi? api;
  final int? userId;
  final int? projectId;
  final String? projectName;
  final List<ProjectOption>? projects;
  final ValueChanged<ProjectOption>? onSelectProject;

  @override
  State<ReportInboxScreen> createState() => _ReportInboxScreenState();
}

class _ReportInboxScreenState extends State<ReportInboxScreen> {
  ReportsApi? _api;
  int _projectId = 0;
  int _userId = 0;
  int _version = 0;
  bool _disposed = false;
  bool _synced = false;

  bool? _managerPermission;
  bool _loading = true;
  String? _error;
  bool _networkError = false;
  bool _forbidden = false;
  List<AgentReport> _reports = const [];
  List<AgentReport>? _projectReports;
  String? _scopeError;
  bool _loadingProjectReports = false;
  List<ReportMember> _members = const [];
  List<ReportAgentBinding> _bindings = const [];
  String _scope = 'direct'; // direct | all
  String _filter = 'unread'; // unread | all | need_evidence

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _sync();
  }

  @override
  void didUpdateWidget(covariant ReportInboxScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.projectId != widget.projectId ||
        oldWidget.api != widget.api ||
        oldWidget.userId != widget.userId) {
      _sync();
    }
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  void _sync() {
    final api = widget.api ?? ReportsApi(context.apiClient);
    final projectId = ReportScope.projectId(context, widget.projectId);
    final userId = ReportScope.userId(context, widget.userId);
    if (_synced &&
        api == _api &&
        projectId == _projectId &&
        userId == _userId) {
      return;
    }
    _synced = true;
    _api = api;
    _projectId = projectId;
    _userId = userId;
    _load();
  }

  Future<void> _load() async {
    final version = ++_version;
    final projectId = _projectId;
    if (projectId <= 0) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = null;
          _reports = const [];
        });
      }
      return;
    }
    setState(() {
      _loading = true;
      _scope = 'direct';
      _projectReports = null;
      _scopeError = null;
      _loadingProjectReports = false;
      _error = null;
      _networkError = false;
      _forbidden = false;
    });
    try {
      final results = await Future.wait<Object?>([
        _api!.listInbox(),
        _api!.listBindings(projectId),
        _api!.listProjectMembers(projectId),
        _api!.managerPermission(projectId, userId: _userId),
      ]);
      if (_disposed || version != _version) return;
      setState(() {
        _reports = (results[0] as List<AgentReport>)
            .where((report) => report.isInboxDelivery(projectId, _userId))
            .toList(growable: false);
        _bindings = results[1] as List<ReportAgentBinding>;
        _managerPermission = results[3] as bool?;
        _members = results[2] as List<ReportMember>;
        _loading = false;
      });
    } catch (cause) {
      if (_disposed || version != _version) return;
      setState(() {
        _loading = false;
        _error = reportErrorMessage(cause, fallback: '加载收件箱失败');
        _networkError = cause is NetworkException;
        _forbidden = cause is ApiException && cause.statusCode == 403;
      });
    }
  }

  bool get _isManager => ReportScope.canManageInbox(context,
      projectId: _projectId,
      userId: _userId,
      permission: _managerPermission,
      bindings: _bindings,
      members: _members,
      inbox: _reports);

  int get _unreadCount =>
      _scopedReports.where((report) => report.isUnread).length;

  ReportMember? _memberOf(int? userId) {
    for (final member in _members) {
      if (member.userId == userId) return member;
    }
    return null;
  }

  Future<void> _selectScope(String value) async {
    setState(() => _scope = value);
    if (value != 'all' || _projectReports != null || _loadingProjectReports) {
      return;
    }
    final version = _version;
    setState(() {
      _loadingProjectReports = true;
      _scopeError = null;
    });
    try {
      final results = await Future.wait<Object>([
        _api!.listProjectReports(_projectId),
        _api!.subordinateUsers(_projectId, _userId),
      ]);
      if (!mounted || version != _version) return;
      final items = results.first as List<AgentReport>;
      final subordinates = results.last as Set<int>;
      setState(() => _projectReports = items
          .where((r) =>
              r.projectId == _projectId &&
              r.isSubmitted &&
              subordinates.contains(r.authorUserId))
          .toList());
    } on ApiException catch (cause) {
      if (!mounted || version != _version) return;
      if (cause.statusCode == 404 || cause.statusCode == 403) {
        // The recipient's inbox is the only confirmed scope on older servers.
        setState(() => _projectReports = const []);
      } else {
        setState(() =>
            _scopeError = reportErrorMessage(cause, fallback: '未能读取全部下属汇报'));
      }
    } catch (cause) {
      if (mounted && version == _version) {
        setState(() =>
            _scopeError = reportErrorMessage(cause, fallback: '未能读取全部下属汇报'));
      }
    } finally {
      if (mounted && version == _version) {
        setState(() => _loadingProjectReports = false);
      }
    }
  }

  List<AgentReport> get _scopedReports {
    if (_scope == 'direct') {
      return _reports;
    }
    final rows = {
      for (final row in [...?_projectReports, ..._reports]) row.id: row
    }.values.toList();
    rows.sort((a, b) => b.id.compareTo(a.id));
    return rows;
  }

  List<AgentReport> get _visibleReports {
    final scoped = _scopedReports;
    switch (_filter) {
      case 'unread':
        return scoped
            .where((report) => report.isUnread)
            .toList(growable: false);
      case 'need_evidence':
        return scoped
            .where((report) => report.sourceCount == 0)
            .toList(growable: false);
      default:
        return scoped;
    }
  }

  Future<void> _open(AgentReport report) async {
    if (report.isUnread &&
        (report.parentUserId == _userId ||
            report.parentUserId == null &&
                _reports.any((item) => item.id == report.id))) {
      try {
        await _api!.markRead(report.id);
        if (!mounted) return;
        setState(() {
          _reports = [
            for (final item in _reports)
              if (item.id == report.id)
                item.copyWith(
                  read: true,
                  readAt: DateTime.now().toUtc().toIso8601String(),
                )
              else
                item,
          ];
        });
      } catch (cause) {
        if (!mounted) return;
        showAppToast(
          context,
          reportErrorMessage(cause, fallback: '标记已读失败，已打开汇报'),
          type: ToastType.warning,
        );
      }
    }
    if (!mounted) return;
    context.push(
      '/reports/detail?reportId=${report.id}&fromManager=1&projectId=$_projectId',
    );
  }

  @override
  Widget build(BuildContext context) {
    final projectId = ReportScope.projectId(context, widget.projectId);
    if (projectId <= 0) {
      return AppScaffold(
          title: '下属汇报收件箱',
          body: Column(children: [
            ReportProjectBar(
                projectName: '选择项目',
                projects: ReportScope.projectOptions(context, widget.projects),
                onSelect: widget.onSelectProject),
            const Expanded(
                child: AppEmptyState(
                    title: '请选择具体项目', description: '选择项目后即可查看下属汇报。'))
          ]));
    }

    return AppScaffold(
      title: '下属汇报收件箱',
      body: _buildBody(context, projectId),
    );
  }

  Widget _buildBody(BuildContext context, int projectId) {
    if (_loading) return const Center(child: AppLoading());
    if (_error != null) {
      return ReportErrorView(
        message: _error!,
        forbidden: _forbidden,
        network: _networkError,
        onRetry: _load,
      );
    }
    if (!_isManager) {
      return const AppEmptyState(
        title: '无权访问管理者收件箱',
        description: '根据人轴责任原则，下属汇报仅限项目管理者或直属领导查阅。普通项目成员不可越权查看。',
        icon: AppIcon('lock', size: 18, color: AppColors.warning),
      );
    }

    final visible = _visibleReports;
    final expected = _members.isEmpty ? 1 : _members.length;
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        AppSegmentedControl<String>(
          segments: const {'direct': '直属下属', 'all': '全部下属'},
          selectedValue: _scope,
          onValueChanged: _selectScope,
        ),
        const SizedBox(height: AppSpacing.md),
        if (_scope == 'all' && _projectReports == null) ...[
          if (_loadingProjectReports)
            const Center(child: AppLoading())
          else
            ReportErrorView(
                message: _scopeError ?? '未能读取全部下属汇报',
                onRetry: () => _selectScope('all')),
        ] else ...[
          AppSegmentedControl<String>(
            segments: {
              'unread': '未读 $_unreadCount',
              'all': '全部（${_scopedReports.length}）',
              'need_evidence': '待补资料',
            },
            selectedValue: _filter,
            onValueChanged: (value) => setState(() => _filter = value),
          ),
          const SizedBox(height: AppSpacing.lg),
          if (visible.isEmpty)
            AppEmptyState(
              title: _filter == 'unread' ? '暂无待阅汇报' : '当前筛选下暂无汇报',
              description: _filter == 'unread'
                  ? '所有下属提交的汇报均已阅读完成'
                  : '下属提交汇报后会出现在这里，可按未读或待补资料筛选',
              icon: const AppIcon('bell',
                  size: 18, color: AppColors.textTertiary),
            )
          else
            ReportCard(
              padding: EdgeInsets.zero,
              child: Column(
                children: [
                  for (var index = 0; index < visible.length; index++) ...[
                    if (index > 0)
                      Divider(
                        height: 1,
                        color: isDarkMode(context)
                            ? AppColors.darkBorder
                            : AppColors.borderLight,
                      ),
                    _reportRow(context, visible[index]),
                  ],
                ],
              ),
            ),
          const SizedBox(height: AppSpacing.lg),
          const ReportSectionTitle('当前汇报覆盖'),
          const SizedBox(height: AppSpacing.sm),
          ReportCard(
            child: Row(
              children: [
                _stat('$expected', '应汇报'),
                _stat('${_scopedReports.length}', '已提交'),
                _stat(
                    '${(expected - _scopedReports.length).clamp(0, expected)}',
                    '待补充',
                    warning: true),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.lg),
          const ReportInfoBanner(
            '你与项目智能体会同时收到汇报提醒，已读状态会通过服务端同步到其他设备',
          ),
          const SizedBox(height: AppSpacing.lg),
          AppButton(
            label: '汇总项目汇报',
            icon: const AppIcon('ai', size: 18, color: Colors.white),
            onPressed: () => context.push(
              '/reports/project/aggregate?projectId=$projectId',
            ),
          ),
          const SizedBox(height: AppSpacing.xl),
        ],
      ],
    );
  }

  Widget _reportRow(BuildContext context, AgentReport report) {
    final author = _memberOf(report.authorUserId);
    final name = author?.displayName ?? '项目成员';
    return InkWell(
      onTap: () => _open(report),
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.lg),
        child: Row(
          children: [
            CircleAvatar(
              radius: 20,
              backgroundColor: isDarkMode(context)
                  ? const Color(0xFF1E3355)
                  : const Color(0xFFDCE8FB),
              child: Text(
                name.characters.first,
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
                  Text(
                    '$name · ${author?.roleLabel ?? '项目成员'}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                        fontSize: 14, fontWeight: FontWeight.w500),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    report.summaryPreview,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                        fontSize: 12, color: AppColors.textSecondary),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    report.submittedAt == null
                        ? '提交时间未知'
                        : formatReportMonthDayTime(report.submittedAt),
                    style: const TextStyle(
                        fontSize: 12, color: AppColors.textTertiary),
                  ),
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.sm),
            ReportStatusChip(
              label: report.isUnread ? '未读' : '已读',
              tone: report.isUnread
                  ? ReportBannerTone.info
                  : ReportBannerTone.neutral,
            ),
            const SizedBox(width: AppSpacing.xs),
            const AppIcon('chevron-right',
                size: 18, color: AppColors.textTertiary),
          ],
        ),
      ),
    );
  }

  Widget _stat(String value, String label, {bool warning = false}) {
    return Expanded(
      child: Column(
        children: [
          Text(
            value,
            style: TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w500,
              color: warning ? AppColors.warning : AppColors.primary,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            label,
            style: const TextStyle(fontSize: 12, color: AppColors.textTertiary),
          ),
        ],
      ),
    );
  }
}
