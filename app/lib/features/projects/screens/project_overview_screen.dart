/// 项目概览
///
/// 网页真源：`MobileProjectScreens.tsx` 中的 `MobileProjectOverviewScreen`（09）。
library;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:worktodo_app/core/auth/auth_provider.dart';
import 'package:worktodo_app/core/time/time_utils.dart';
import 'package:worktodo_app/design/design.dart';

import '../data/projects_repository.dart';
import '../models/project_models.dart';
import '../widgets/project_error_view.dart';
import '../widgets/project_widgets.dart';
import '../widgets/project_onboarding.dart';
import 'project_settings_screen.dart';

class ProjectOverviewScreen extends StatefulWidget {
  const ProjectOverviewScreen({super.key, required this.projectId});

  final int projectId;

  @override
  State<ProjectOverviewScreen> createState() => _ProjectOverviewScreenState();
}

class _ProjectOverviewScreenState extends State<ProjectOverviewScreen> {
  bool _loading = true;
  Object? _error;

  ProjectDetail? _project;
  List<ProjectMember> _members = const [];
  ProjectPermissions? _permissions;
  Object? _permissionsError;

  bool _tasksLoading = true;
  Object? _tasksError;
  List<ProjectTask> _tasks = const [];

  /// 任务是否撞到分页安全上限（撞到就必须在界面上说明「仅显示前 N 条」）
  bool _tasksTruncated = false;
  int? _tasksTotal;

  int _loadSeq = 0;
  final _overviewScroll = ScrollController();

  @override
  void dispose() {
    _overviewScroll.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _loadAll());
  }

  @override
  void didUpdateWidget(ProjectOverviewScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.projectId == widget.projectId) return;
    // go_router 复用同一个页面状态（如 /projects/11 → /projects/12），
    // 必须清掉上一个项目的展示数据并按新 ID 重新加载，否则会出现
    // 「看到 11 的标题/任务/权限，操作却指向 12」的串项目。
    setState(() {
      _project = null;
      _members = const [];
      _permissions = null;
      _permissionsError = null;
      _tasks = const [];
      _tasksError = null;
      _tasksTruncated = false;
      _tasksTotal = null;
      _tasksLoading = true;
      _loading = true;
      _error = null;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _loadAll();
    });
  }

  ProjectsRepository get _repo => ProjectsRepository(context.authStateRead.api);

  Future<void> _loadAll() async {
    final seq = ++_loadSeq;
    final projectId = widget.projectId;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final repository = _repo;
      final detail = await repository.fetchProject(projectId);
      if (!mounted || seq != _loadSeq) return;
      final members = await repository.fetchMembers(projectId);
      if (!mounted || seq != _loadSeq) return;
      setState(() {
        _project = detail;
        _members = members;
        _loading = false;
      });
      await _loadPermissions(seq);
      await _loadTasks(seq);
    } catch (error) {
      if (!mounted || seq != _loadSeq) return;
      setState(() {
        _loading = false;
        _error = error;
      });
    }
  }

  Future<void> _loadPermissions(int seq) async {
    try {
      final permissions = await _repo.fetchPermissions(widget.projectId);
      if (!mounted || seq != _loadSeq) return;
      setState(() {
        _permissions = permissions;
        _permissionsError = null;
      });
    } catch (error) {
      if (!mounted || seq != _loadSeq) return;
      setState(() {
        _permissions = null;
        _permissionsError = error;
      });
    }
  }

  Future<void> _loadTasks(int seq) async {
    if (!mounted || seq != _loadSeq) return;
    setState(() {
      _tasksLoading = true;
      _tasksError = null;
    });
    try {
      final tasks = await _repo.fetchProjectTasks(widget.projectId);
      if (!mounted || seq != _loadSeq) return;
      setState(() {
        _tasks = tasks.tasks;
        _tasksTruncated = tasks.truncated;
        _tasksTotal = tasks.total;
        _tasksLoading = false;
      });
    } catch (error) {
      if (!mounted || seq != _loadSeq) return;
      setState(() {
        _tasksLoading = false;
        _tasksError = error;
      });
    }
  }

  Future<bool> _selectProject() async {
    final project = _project;
    if (project == null) return false;
    final auth = context.authStateRead;
    final companyId = project.companyId;
    if (companyId != null && auth.currentCompany?.id != companyId) {
      final companies = auth.companies.where((item) => item.id == companyId);
      if (companies.isEmpty || !await auth.selectCompany(companies.first)) {
        if (mounted) {
          showAppToast(context, '请先切换到项目所属企业。', type: ToastType.warning);
        }
        return false;
      }
    }
    if (!mounted || widget.projectId != project.id) return false;
    if (auth.currentProject?.id == project.id) return true;
    if (!auth.projects.any((item) => item.id == project.id)) {
      await auth.refreshProjects();
    }
    if (!mounted || widget.projectId != project.id) return false;
    final matches = auth.projects.where((item) => item.id == project.id);
    if (matches.isEmpty) {
      if (mounted) {
        showAppToast(context, '项目列表尚未同步，请刷新后重试。', type: ToastType.warning);
      }
      return false;
    }
    auth.selectProject(matches.first);
    return true;
  }

  Future<void> _open(String path) async {
    final projectId = widget.projectId;
    if (!await _selectProject() || !mounted) return;
    await context.push(path);
    if (mounted && widget.projectId == projectId) await _loadAll();
  }

  Future<void> _openSettings() async {
    final projectId = widget.projectId;
    if (!await _selectProject() || !mounted) return;
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => ProjectSettingsScreen(projectId: projectId),
    ));
    if (mounted && widget.projectId == projectId) await _loadAll();
  }

  Future<void> _openProjectScoped(String routeName) async {
    if (!await _selectProject() || !mounted) return;
    final projectId = widget.projectId;
    await context.pushNamed(routeName);
    if (mounted && widget.projectId == projectId) await _loadAll();
  }

  @override
  Widget build(BuildContext context) {
    // 从邀请注册/外部链接直接进入时没有上一页，返回统一回到工作台
    final canPop = Navigator.of(context).canPop();
    return PopScope(
      canPop: canPop,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) context.go('/work');
      },
      child: AppScaffold(
        title: _project?.name ?? '项目概览',
        leading: canPop
            ? null
            : Semantics(
                button: true,
                label: '返回工作台',
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => context.go('/work'),
                  child: const Padding(
                    padding: EdgeInsets.symmetric(horizontal: 12),
                    child: AppIcon('back', size: 18),
                  ),
                ),
              ),
        body: _buildBody(),
      ),
    );
  }

  void _showOverviewTop() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _overviewScroll.hasClients) {
        _overviewScroll.jumpTo(_overviewScroll.position.minScrollExtent);
      }
    });
  }

  Widget _buildBody() {
    if (_loading) {
      return const Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            AppLoading(size: 26),
            SizedBox(height: AppSpacing.md),
            Text(
              '正在载入项目详情…',
              style: TextStyle(fontSize: 14, color: AppColors.textSecondary),
            ),
          ],
        ),
      );
    }

    if (_error != null) {
      return ProjectErrorView(
        error: _error!,
        onRetry: _loadAll,
        onBack: () => Navigator.of(context).maybePop(),
      );
    }

    final project = _project;
    if (project == null) {
      return AppEmptyState(
        title: '无法载入项目',
        description: '项目不存在或无权限访问',
        actionLabel: '返回',
        onAction: () => Navigator.of(context).maybePop(),
      );
    }

    final canInvite = _permissions?.canInviteMembers ?? false;

    final auth = context.authStateRead;
    return Column(children: [
      SizedBox(
          height: 54,
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md),
            child: Row(children: [
              TextButton.icon(
                  onPressed: project.isArchived
                      ? null
                      : () => _open(
                          '/work/task-edit?projectId=${widget.projectId}'),
                  icon: const Icon(Icons.add, size: 18),
                  label: const Text('新建待办')),
              TextButton(
                  onPressed: canInvite
                      ? () => _open('/projects/${widget.projectId}/invite')
                      : null,
                  child: const Text('邀请成员')),
              TextButton(
                  onPressed: () => _open(
                      '/axis?projectId=${widget.projectId}&overview=true'),
                  child: const Text('去搭人轴')),
              TextButton(
                  onPressed: _openSettings,
                  child: const Text('项目设置')),
            ]),
          )),
      Expanded(
          child: ListView(
        controller: _overviewScroll,
        padding: const EdgeInsets.fromLTRB(
          AppSpacing.lg,
          AppSpacing.lg,
          AppSpacing.lg,
          AppSpacing.xxxl,
        ),
        children: [
          if (_permissionsError != null) ...[
            InfoBanner(
              message:
                  '权限信息加载失败（${projectErrorMessage(_permissionsError!)}），管理入口暂不可用',
              tone: InfoBannerTone.warning,
              icon: 'alert',
            ),
            const SizedBox(height: AppSpacing.md),
          ],
          ProjectOnboarding(
            key: ValueKey('guide-${widget.projectId}-$_loadSeq'),
            api: auth.api,
            projectId: widget.projectId,
            companyId: project.companyId,
            userId: auth.currentUser?.id,
            hasTask:
                _tasksLoading || _tasksError != null ? null : _tasks.isNotEmpty,
            hasTeammate: _members.where((item) => item.isActive).length > 1,
            canInvite: canInvite,
            isAdmin: auth.companies.any((company) =>
                company.id == project.companyId && company.isSuperAdmin),
            onOpen: _open,
            onSkipped: _showOverviewTop,
          ),
          const SizedBox(height: AppSpacing.lg),
          _buildProjectCard(project),
          const SizedBox(height: AppSpacing.lg),
          _buildTasksSection(),
          const SizedBox(height: AppSpacing.lg),
          _buildKanbanSection(),
          const SizedBox(height: AppSpacing.lg),
          _buildNavigationSection(),
        ],
      ))
    ]);
  }

  Widget _buildProjectCard(ProjectDetail project) {
    // 后端 member_count 只统计未退出成员；接口缺失时按成员列表中的现任成员兜底
    final activeMembers = _members.where((member) => member.isActive).length;
    final memberCount = project.memberCount ?? activeMembers;
    return SectionCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              ProjectAvatar(text: project.name, size: 48),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      project.name,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                    const SizedBox(height: AppSpacing.xs),
                    Wrap(
                      spacing: AppSpacing.sm,
                      runSpacing: AppSpacing.xs,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        ProjectChip(
                          label: project.statusLabel,
                          tone: project.isArchived
                              ? ProjectChipTone.neutral
                              : ProjectChipTone.success,
                        ),
                        Text(
                          '成员 $memberCount 人',
                          style: const TextStyle(
                            fontSize: 12,
                            color: AppColors.textTertiary,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (project.finalOwnerName != null) ...[
            const SizedBox(height: AppSpacing.md),
            Divider(
              height: 1,
              color: isDarkMode(context)
                  ? AppColors.darkBorder
                  : AppColors.borderLight,
            ),
            const SizedBox(height: AppSpacing.md),
            Row(
              children: [
                const Expanded(
                  child: Text(
                    '项目终责负责人',
                    style: TextStyle(
                      fontSize: 12,
                      color: AppColors.textSecondary,
                    ),
                  ),
                ),
                Text(
                  project.finalOwnerName!,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                    color: isDarkMode(context)
                        ? AppColors.darkTextPrimary
                        : AppColors.textPrimary,
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildTasksSection() {
    final isDark = isDarkMode(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  '项目任务待办 · ${_tasks.length}',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                    color: isDark
                        ? AppColors.darkTextPrimary
                        : AppColors.textPrimary,
                  ),
                ),
              ),
              InlineTextButton(
                label: '管理任务',
                onPressed: () => _openProjectScoped('work-tasks'),
              ),
            ],
          ),
        ),
        const SizedBox(height: AppSpacing.sm),
        if (_tasksTruncated) ...[
          Padding(
            padding: const EdgeInsets.only(left: 4, bottom: AppSpacing.sm),
            child: _buildTruncatedNotice(what: '任务'),
          ),
        ],
        _buildTaskBody(),
      ],
    );
  }

  /// 撞到分页安全上限时的显式提示：不能把「前 N 条」当成全部任务展示
  Widget _buildTruncatedNotice({required String what}) {
    final total = _tasksTotal;
    final totalText = total == null ? '' : '（共 $total 条）';
    return Text(
      '仅显示前 ${_tasks.length} 条$what$totalText，完整数据请到任务列表查看',
      style: const TextStyle(fontSize: 12, color: AppColors.warning),
    );
  }

  Widget _buildTaskBody() {
    final isDark = isDarkMode(context);
    if (_tasksLoading) {
      return Container(
        padding: const EdgeInsets.all(AppSpacing.lg),
        decoration: BoxDecoration(
          color: isDark ? AppColors.darkSurface : Colors.white,
          borderRadius: BorderRadius.circular(AppSpacing.radiusLg),
          border: Border.all(
            color: isDark ? AppColors.darkBorder : AppColors.border,
            width: 0.5,
          ),
        ),
        child: const Text(
          '正在加载全部项目任务…',
          style: TextStyle(fontSize: 13, color: AppColors.textSecondary),
        ),
      );
    }
    if (_tasksError != null) {
      return Container(
        padding: const EdgeInsets.all(AppSpacing.lg),
        decoration: BoxDecoration(
          color: isDark ? AppColors.darkSurface : Colors.white,
          borderRadius: BorderRadius.circular(AppSpacing.radiusLg),
          border: Border.all(
            color: AppColors.danger.withValues(alpha: 0.35),
            width: 0.5,
          ),
        ),
        child: InkWell(
          onTap: () => _loadTasks(_loadSeq),
          child: Text(
            '${projectErrorMessage(_tasksError!)}，点击重试',
            style: const TextStyle(fontSize: 13, color: AppColors.danger),
          ),
        ),
      );
    }
    if (_tasks.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(AppSpacing.lg),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: isDark ? AppColors.darkSurface : Colors.white,
          borderRadius: BorderRadius.circular(AppSpacing.radiusLg),
          border: Border.all(
            color: isDark ? AppColors.darkBorder : AppColors.border,
            width: 0.5,
          ),
        ),
        child: const Text(
          '当前项目暂无任务',
          style: TextStyle(fontSize: 13, color: AppColors.textSecondary),
        ),
      );
    }
    return Column(
      children: [
        for (var index = 0; index < _tasks.length; index++) ...[
          if (index > 0) const SizedBox(height: 10),
          _TaskRow(
            task: _tasks[index],
            onTap: () => context.pushNamed('work-task-detail',
                pathParameters: {'id': '${_tasks[index].id}'}),
          ),
        ],
      ],
    );
  }

  Widget _buildKanbanSection() {
    const columns = [
      (ProjectTask.statusTodo, '待办'),
      (ProjectTask.statusInProgress, '进行中'),
      (ProjectTask.statusDone, '已完成'),
    ];
    return SectionCard(
      title: '任务看板',
      trailing: InlineTextButton(
        label: '管理看板',
        onPressed: () => _openProjectScoped('work-kanban'),
      ),
      child: _tasksLoading
          ? const Text(
              '正在加载看板…',
              style: TextStyle(fontSize: 13, color: AppColors.textSecondary),
            )
          : _tasksError != null
              ? InkWell(
                  onTap: () => _loadTasks(_loadSeq),
                  child: Text(
                    '${projectErrorMessage(_tasksError!)}，点击重试',
                    style: const TextStyle(
                      fontSize: 13,
                      color: AppColors.danger,
                    ),
                  ),
                )
              : Column(
                  children: [
                    for (final column in columns) ...[
                      _buildKanbanColumn(column.$1, column.$2),
                      if (column != columns.last)
                        const SizedBox(height: AppSpacing.md),
                    ],
                    if (_tasksTruncated) ...[
                      const SizedBox(height: AppSpacing.sm),
                      _buildTruncatedNotice(what: '任务'),
                    ],
                  ],
                ),
    );
  }

  Widget _buildKanbanColumn(int status, String label) {
    final isDark = isDarkMode(context);
    final items =
        _tasks.where((task) => task.status == status).toList(growable: false);
    final dotColor = switch (status) {
      ProjectTask.statusDone =>
        isDark ? AppColors.darkSuccess : AppColors.success,
      ProjectTask.statusInProgress =>
        isDark ? AppColors.darkWarning : AppColors.warning,
      _ => isDark ? AppColors.darkPrimary : AppColors.primary,
    };
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: isDark ? AppColors.darkSurfaceVariant : AppColors.background,
        borderRadius: BorderRadius.circular(AppSpacing.radiusLg),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 8,
                height: 8,
                decoration: BoxDecoration(
                  color: dotColor,
                  shape: BoxShape.circle,
                ),
              ),
              const SizedBox(width: 6),
              Text(
                '$label · ${items.length}',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: isDark
                      ? AppColors.darkTextSecondary
                      : AppColors.textSecondary,
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          if (items.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: AppSpacing.xs),
              child: Text(
                '暂无任务',
                style: TextStyle(fontSize: 12, color: AppColors.textTertiary),
              ),
            )
          else
            for (var i = 0; i < items.length; i++) ...[
              if (i > 0) const SizedBox(height: 8),
              Material(
                color: isDark ? AppColors.darkSurface : Colors.white,
                borderRadius: BorderRadius.circular(11),
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  onTap: () => context.pushNamed('work-task-detail',
                      pathParameters: {'id': '${items[i].id}'}),
                  child: Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 10,
                    ),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(11),
                      border: Border.all(
                        color: isDark ? AppColors.darkBorder : AppColors.border,
                        width: 0.5,
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          items[i].title,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: completedTitleStyle(
                            isDark: isDark,
                            completed: items[i].isDone,
                            base: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w500,
                              color: isDark
                                  ? AppColors.darkTextPrimary
                                  : AppColors.textPrimary,
                            ),
                          ),
                        ),
                        if (items[i].assigneeSummary.isNotEmpty ||
                            apiDateToLocalKey(items[i].dueDate).isNotEmpty) ...[
                          const SizedBox(height: 4),
                          Text(
                            apiDateToLocalKey(items[i].dueDate).isEmpty
                                ? items[i].assigneeSummary
                                : '${items[i].assigneeSummary} · ${apiDateToLocalKey(items[i].dueDate)}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 11,
                              color: isDark
                                  ? AppColors.darkTextTertiary
                                  : AppColors.textTertiary,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ],
        ],
      ),
    );
  }

  Widget _buildNavigationSection() {
    return AppListSection(
      header: '协同导航',
      margin: EdgeInsets.zero,
      children: [
        AppListTile(
          leading: const AppIcon(
            'work',
            size: 18,
          ),
          title: '任务待办',
          subtitle: '查看与分配当前项目的全部事项',
          onTap: () => _openProjectScoped('work-tasks'),
        ),
        AppListTile(
          leading: const AppIcon('kanban', size: 18, color: AppColors.warning),
          title: '任务看板',
          subtitle: '按状态轻触流转事项进度',
          onTap: () => _openProjectScoped('work-kanban'),
        ),
        AppListTile(
          leading: const AppIcon(
            'axis',
            size: 18,
          ),
          title: '人轴责任链',
          subtitle: '直属领导、下属人员责任拓扑与汇报关系',
          onTap: () => _openProjectScoped('axis-root'),
        ),
        AppListTile(
          leading: const AppIcon(
            'file',
            size: 18,
          ),
          title: '项目知识空间',
          subtitle: '共享知识、授权总结与个人知识沉淀',
          onTap: () => _openProjectScoped('knowledge-root'),
        ),
      ],
    );
  }
}

class _TaskRow extends StatelessWidget {
  const _TaskRow({required this.task, required this.onTap});

  final ProjectTask task;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final isDark = isDarkMode(context);
    final dueLabel = apiDateToLocalKey(task.dueDate);
    final subtitle = dueLabel.isEmpty
        ? task.assigneeSummary
        : '${task.assigneeSummary} · $dueLabel';
    final (accent, badgeFg, badgeBg) = switch (task.status) {
      ProjectTask.statusDone => (
          isDark ? AppColors.darkSuccess : AppColors.success,
          isDark ? AppColors.darkSuccess : const Color(0xFF248A3D),
          (isDark ? AppColors.darkSuccess : AppColors.success)
              .withValues(alpha: isDark ? 0.2 : 0.12),
        ),
      ProjectTask.statusInProgress => (
          isDark ? AppColors.darkWarning : AppColors.warning,
          isDark ? AppColors.darkWarning : const Color(0xFFC26A00),
          (isDark ? AppColors.darkWarning : AppColors.warning)
              .withValues(alpha: isDark ? 0.2 : 0.14),
        ),
      _ => (
          isDark ? AppColors.darkPrimary : AppColors.primary,
          isDark ? AppColors.darkPrimary : AppColors.primary,
          (isDark ? AppColors.darkPrimary : AppColors.primary)
              .withValues(alpha: isDark ? 0.2 : 0.10),
        ),
    };

    return Container(
      decoration: BoxDecoration(
        color: isDark ? AppColors.darkSurface : Colors.white,
        borderRadius: BorderRadius.circular(AppSpacing.radiusLg),
        border: Border.all(
          color: isDark ? AppColors.darkBorder : AppColors.border,
          width: 0.5,
        ),
        boxShadow: isDark
            ? null
            : const [
                BoxShadow(
                  color: Color(0x0A000000),
                  blurRadius: 6,
                  offset: Offset(0, 1),
                ),
              ],
      ),
      child: Material(
        color: Colors.transparent,
        borderRadius: BorderRadius.circular(AppSpacing.radiusLg),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            child: IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Container(
                    width: 4,
                    decoration: BoxDecoration(
                      color: accent,
                      borderRadius: BorderRadius.circular(99),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(
                              child: Text(
                                task.title,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: completedTitleStyle(
                                  isDark: isDark,
                                  completed: task.isDone,
                                  base: TextStyle(
                                    fontSize: 15,
                                    fontWeight: FontWeight.w600,
                                    color: isDark
                                        ? AppColors.darkTextPrimary
                                        : AppColors.textPrimary,
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(width: AppSpacing.sm),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 3,
                              ),
                              decoration: BoxDecoration(
                                color: badgeBg,
                                borderRadius: BorderRadius.circular(99),
                              ),
                              child: Text(
                                task.statusLabel,
                                style: TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w600,
                                  color: badgeFg,
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        Row(
                          children: [
                            AppIcon(
                              task.isDone ? 'check-circle' : 'work',
                              size: 13,
                              color: isDark
                                  ? AppColors.darkTextTertiary
                                  : AppColors.textTertiary,
                            ),
                            const SizedBox(width: 5),
                            Expanded(
                              child: Text(
                                subtitle,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 12,
                                  color: isDark
                                      ? AppColors.darkTextSecondary
                                      : AppColors.textSecondary,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
