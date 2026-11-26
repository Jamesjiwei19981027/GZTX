/// 我的任务列表（work-tasks）。
///
/// 对应网页 `mobile/features/tasks/MobileTaskScreens.tsx` 的 `MobileMyTasksScreen`
/// 与 `components/TaskWorkspaceToolbar.tsx`：视图切换、范围切换、搜索与筛选、
/// 批量完成 / 顺延 / 删除、逐项勾选完成。
library;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/auth/auth_state.dart';
import '../../../design/design.dart';
import '../data/work_api.dart';
import '../data/work_models.dart';
import '../data/work_scope.dart';
import '../widgets/work_widgets.dart';

class WorkTasksScreen extends StatefulWidget {
  const WorkTasksScreen({
    super.key,
    this.api,
    this.authState,
    this.initialScope = TaskWorkspaceScope.all,
  });

  final WorkApi? api;
  final AuthState? authState;
  final TaskWorkspaceScope initialScope;

  @override
  State<WorkTasksScreen> createState() => _WorkTasksScreenState();
}

class _WorkTasksScreenState extends State<WorkTasksScreen> {
  AuthState? _auth;
  bool _bootstrapped = false;

  List<WorkTask> _tasks = const [];
  bool _loading = true;
  Object? _error;

  late TaskWorkspaceScope _scope = widget.initialScope;
  TaskStatusFilter _status = TaskStatusFilter.all;
  TaskPriorityFilter _priority = TaskPriorityFilter.all;
  final TextEditingController _searchController = TextEditingController();
  String _search = '';

  bool _batchMode = false;
  final Set<int> _selected = {};
  bool _busy = false;

  WorkApi get _api =>
      widget.api ??
      WorkApi((_auth ?? widget.authState ?? context.read<AuthState>()).api);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final auth = widget.authState ?? _tryReadAuth();
    if (_auth != auth) {
      _auth?.removeListener(_onAuthChanged);
      _auth = auth;
      _auth?.addListener(_onAuthChanged);
      _lastProjectId = _selectedProjectId;
    }
    if (_bootstrapped) return;
    _bootstrapped = true;
    _load();
  }

  AuthState? _tryReadAuth() {
    try {
      return context.read<AuthState>();
    } catch (_) {
      return null;
    }
  }

  int? _lastProjectId;

  void _onAuthChanged() {
    if (!mounted) return;
    final projectId = _selectedProjectId;
    setState(() {
      // 换项目后旧项目的勾选不可见，必须清空，否则批量操作会作用到隐藏的旧项目任务
      if (projectId != _lastProjectId) _selected.clear();
      _lastProjectId = projectId;
    });
  }

  @override
  void didUpdateWidget(covariant WorkTasksScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialScope != widget.initialScope) {
      setState(() {
        _scope = widget.initialScope;
        _selected.clear();
      });
    }
  }

  @override
  void dispose() {
    _auth?.removeListener(_onAuthChanged);
    _searchController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (!mounted) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final items = await _api.listAllTasks();
      if (!mounted) return;
      setState(() {
        _tasks = items;
        _loading = false;
        _selected.clear();
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error;
        _loading = false;
      });
    }
  }

  int? get _selectedProjectId =>
      (_auth ?? widget.authState)?.currentProject?.id;

  List<WorkTask> get _projectTasks =>
      filterTasksByProject(_tasks, _selectedProjectId);

  List<WorkTask> get _visibleTasks {
    final scoped = filterTaskWorkspace(_projectTasks, _scope);
    return filterTaskList(
      scoped,
      status: _status,
      priority: _priority,
      search: _search,
    );
  }

  final _updatingIds = <int>{};

  Future<void> _toggleTask(WorkTask task) async {
    if (_busy || _updatingIds.contains(task.id)) return;
    if (task.isAxisLocked) {
      showAppToast(context, '该事项由人轴责任节点同步，请在责任节点中更新进度',
          type: ToastType.warning);
      return;
    }
    _updatingIds.add(task.id);
    WorkTask? nextInstance;
    try {
      if (task.isDone) {
        await _api.uncompleteTask(task.id);
      } else {
        nextInstance = await _api.completeTask(task.id);
      }
      if (!mounted) return;
      setState(() => _tasks = [
            if (nextInstance != null &&
                !_tasks.any((item) => item.id == nextInstance!.id))
              nextInstance,
            for (final item in _tasks)
              item.id == task.id
                  ? item.copyWith(
                      status: task.isDone ? 0 : 2,
                      clearCompletedAt: task.isDone)
                  : item
          ]);
    } catch (error) {
      if (mounted) {
        showAppToast(context, describeError(error).message,
            type: ToastType.error);
      }
    } finally {
      _updatingIds.remove(task.id);
    }
  }

  Future<void> _applyBatch(
      String label,
      Future<BatchTaskResult> Function(List<int>) send,
      WorkTask? Function(WorkTask) apply) async {
    if (_busy || _selected.isEmpty) return;
    final selected = _selected.toSet();
    final readonly = _tasks
        .where((t) => t.isAxisLocked && selected.contains(t.id))
        .map((t) => t.id)
        .toSet();
    final editable = selected.difference(readonly);
    setState(() => _busy = true);
    try {
      final result = editable.isEmpty
          ? const BatchTaskResult(count: 0, successIds: {})
          : await send(editable.toList());
      if (!mounted) return;
      final succeeded = result.successIds
          ?.intersection(editable)
          .difference(result.skippedIds);
      if (succeeded == null) {
        final refreshed = await _api.listAllTasks();
        if (!mounted) return;
        setState(() => _tasks = refreshed);
      } else {
        setState(() => _tasks = [
              for (final task in _tasks)
                if (!succeeded.contains(task.id))
                  task
                else if (apply(task) case final updated?)
                  updated,
            ]);
      }
      final skippedReadonly = readonly.length + result.skippedReadonly;
      final skipped = selected.length - (succeeded?.length ?? result.count);
      setState(() {
        _batchMode = false;
        _selected.clear();
      });
      final notes = [
        if (skippedReadonly > 0) '$skippedReadonly 项只读责任链任务已跳过',
        if (skipped > skippedReadonly)
          '${skipped - skippedReadonly} 项无法批量$label，请进入任务核对',
      ];
      showAppToast(context,
          notes.isEmpty ? '已$label ${selected.length} 项任务' : notes.join('，'),
          type: notes.isEmpty ? ToastType.success : ToastType.warning);
    } catch (error) {
      if (mounted) {
        showAppToast(context, describeError(error).message,
            type: ToastType.error);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _batchComplete() =>
      _applyBatch('完成', _api.batchComplete, (task) => task.copyWith(status: 2));

  Future<void> _batchDelete() async {
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: '批量删除任务',
      message: '选中的 ${_selected.length} 项任务将移入回收站，30 天后自动清除，期间可恢复',
      confirmLabel: '移入回收站',
      isDestructive: true,
    );
    if (!confirmed || !mounted) return;
    await _applyBatch('删除', _api.batchDelete, (task) => null);
  }

  Future<void> _batchReschedule() async {
    final initial = TaskTime.parseLocalDay(TaskTime.todayKey())!;
    final picked = await showAppDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateTime(initial.year - 2),
      lastDate: DateTime(initial.year + 5),
    );
    if (picked == null || !mounted) return;
    final target = TaskTime.localDateKey(picked);
    await _applyBatch('顺延', (ids) => _api.batchReschedule(ids, target),
        (task) => task.copyWith(rescheduledDay: target));
  }

  void _toggleSelectAll() {
    final visible = _visibleTasks;
    setState(() {
      if (_selected.length == visible.length) {
        _selected.clear();
      } else {
        _selected
          ..clear()
          ..addAll(visible.map((task) => task.id));
      }
    });
  }

  Future<void> _openTask(WorkTask task) async {
    if (_batchMode) {
      setState(() {
        if (!_selected.remove(task.id)) _selected.add(task.id);
      });
      return;
    }
    await context
        .pushNamed('work-task-detail', pathParameters: {'id': '${task.id}'});
    if (!mounted) return;
    await _load();
  }

  Future<void> _createTask() async {
    await context.push('/work/task-edit');
    if (!mounted) return;
    await _load();
  }

  void _switchView(String view) {
    if (view == 'tasks') return;
    context.pushReplacement('/work/kanban?scope=${_scope.queryValue}');
  }

  @override
  Widget build(BuildContext context) {
    final visible = _visibleTasks;
    final count = filterTaskList(filterTaskWorkspace(_projectTasks, _scope),
            status: TaskStatusFilter.all, priority: _priority, search: _search)
        .length;
    final allSelected =
        visible.isNotEmpty && _selected.length == visible.length;

    return AppScaffold(
      title: '我的任务',
      actions: [
        Tooltip(
          message: '新建任务',
          excludeFromSemantics: true,
          child: Semantics(
            label: '新建任务',
            button: true,
            child: IconButton(
              onPressed: _createTask,
              icon: const AppIcon('plus', size: 18),
            ),
          ),
        ),
        TextButton(
          onPressed: () => setState(() {
            _batchMode = !_batchMode;
            _selected.clear();
          }),
          child: Text(_batchMode ? '退出批量' : '批量操作'),
        ),
      ],
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpacing.lg,
              AppSpacing.sm,
              AppSpacing.lg,
              0,
            ),
            child: Column(
              children: [
                AppSegmentedControl<String>(
                  segments: const {'kanban': '任务看板', 'tasks': '任务列表'},
                  selectedValue: 'tasks',
                  onValueChanged: _switchView,
                ),
                const SizedBox(height: AppSpacing.sm),
                Row(
                  children: [
                    Expanded(
                      child: DropdownButtonHideUnderline(
                        child: DropdownButton<TaskWorkspaceScope>(
                          value: _scope,
                          isExpanded: true,
                          items: TaskWorkspaceScope.values
                              .map(
                                (scope) => DropdownMenuItem(
                                  value: scope,
                                  child: Text(
                                    scope.label,
                                    style: const TextStyle(fontSize: 13),
                                  ),
                                ),
                              )
                              .toList(),
                          onChanged: (value) {
                            if (value == null) return;
                            setState(() {
                              _scope = value;
                              _selected.clear();
                            });
                          },
                        ),
                      ),
                    ),
                    TextButton.icon(
                      onPressed: () async {
                        await context.push('/work/trash');
                        if (!mounted) return;
                        await _load();
                      },
                      icon: const AppIcon('trash', size: 18),
                      label: const Text('回收站'),
                    ),
                  ],
                ),
                AppTextField(
                  controller: _searchController,
                  placeholder: '搜索事项标题…',
                  prefix: const AppIcon('search', size: 18),
                  onChanged: (value) => setState(() {
                    _search = value;
                    _selected.clear();
                  }),
                ),
                const SizedBox(height: AppSpacing.sm),
                Align(
                  alignment: Alignment.centerLeft,
                  child: Wrap(
                    spacing: AppSpacing.sm,
                    runSpacing: AppSpacing.sm,
                    children: [
                      for (final status in TaskStatusFilter.values)
                        WorkFilterChip(
                          label: status == TaskStatusFilter.all
                              ? '全部 ($count)'
                              : status.label,
                          selected: _status == status,
                          onTap: () => setState(() {
                            _status = status;
                            _selected.clear();
                          }),
                        ),
                    ],
                  ),
                ),
                const SizedBox(height: AppSpacing.sm),
                Align(
                  alignment: Alignment.centerLeft,
                  child: PopupMenuButton<TaskPriorityFilter>(
                    initialValue: _priority,
                    onSelected: (value) => setState(() {
                      _priority = value;
                      _selected.clear();
                    }),
                    itemBuilder: (context) => TaskPriorityFilter.values
                        .map(
                          (value) => PopupMenuItem(
                            value: value,
                            child: Text(value.label),
                          ),
                        )
                        .toList(),
                    child: Container(
                      constraints: const BoxConstraints(minHeight: 34),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 8,
                      ),
                      decoration: BoxDecoration(
                        borderRadius:
                            BorderRadius.circular(AppSpacing.radiusSm),
                        border: Border.all(color: AppColors.border),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const AppIcon('filter', size: 18),
                          const SizedBox(width: 4),
                          Text(
                            _priority.label,
                            style: const TextStyle(fontSize: 12),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          if (_batchMode)
            Container(
              width: double.infinity,
              margin: const EdgeInsets.fromLTRB(
                AppSpacing.lg,
                AppSpacing.sm,
                AppSpacing.lg,
                0,
              ),
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.md,
                vertical: AppSpacing.sm,
              ),
              decoration: BoxDecoration(
                color: AppColors.infoContainerOf(isDarkMode(context)),
                borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
              ),
              child: Wrap(
                spacing: AppSpacing.sm,
                runSpacing: AppSpacing.sm,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  TextButton(
                    onPressed: _toggleSelectAll,
                    child: Text(allSelected ? '取消全选' : '全选本页'),
                  ),
                  Text(
                    '已选 ${_selected.length} 项',
                    style: const TextStyle(fontSize: 12),
                  ),
                  AppButton(
                    label: '完成',
                    size: AppButtonSize.sm,
                    onPressed:
                        _busy || _selected.isEmpty ? null : _batchComplete,
                  ),
                  AppButton(
                    label: '顺延',
                    size: AppButtonSize.sm,
                    variant: AppButtonVariant.secondary,
                    onPressed:
                        _busy || _selected.isEmpty ? null : _batchReschedule,
                  ),
                  AppButton(
                    label: '删除',
                    size: AppButtonSize.sm,
                    variant: AppButtonVariant.danger,
                    onPressed: _busy || _selected.isEmpty ? null : _batchDelete,
                  ),
                ],
              ),
            ),
          const SizedBox(height: AppSpacing.sm),
          Expanded(
            child: RefreshIndicator(
              onRefresh: _load,
              child: WorkStateContainer(
                isLoading: _loading && _tasks.isEmpty,
                error: _error,
                onRetry: _load,
                loadingLabel: '正在载入任务…',
                child: visible.isEmpty
                    ? ListView(
                        children: [
                          AppEmptyState(
                            title: '暂无匹配事项',
                            description: '可调整筛选条件或新建待办',
                            icon: const AppIcon('work', size: 18),
                            actionLabel: '新建任务',
                            onAction: _createTask,
                          ),
                        ],
                      )
                    : ListView.separated(
                        padding: const EdgeInsets.fromLTRB(
                          AppSpacing.lg,
                          4,
                          AppSpacing.lg,
                          AppSpacing.xxxl,
                        ),
                        itemCount: visible.length,
                        separatorBuilder: (_, __) => const SizedBox(height: 10),
                        itemBuilder: (context, index) {
                          final task = visible[index];
                          final isDark = isDarkMode(context);
                          final isSelected = _selected.contains(task.id);
                          return Container(
                            decoration: BoxDecoration(
                              color: isSelected
                                  ? (isDark
                                      ? AppColors.darkPrimaryLight
                                      : AppColors.primaryLight)
                                  : (isDark
                                      ? AppColors.darkSurface
                                      : Colors.white),
                              borderRadius:
                                  BorderRadius.circular(AppSpacing.radiusLg),
                              border: Border.all(
                                color: isSelected
                                    ? (isDark
                                        ? AppColors.darkPrimary
                                        : AppColors.primary)
                                    : (isDark
                                        ? AppColors.darkBorder
                                        : AppColors.border),
                                width: isSelected ? 1 : 0.5,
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
                            child: ClipRRect(
                              borderRadius:
                                  BorderRadius.circular(AppSpacing.radiusLg),
                              child: WorkTaskTile(
                                task: task,
                                onTap: () => _openTask(task),
                                onToggle:
                                    _batchMode ? null : () => _toggleTask(task),
                                showChevron: !_batchMode,
                                subtitle: Row(
                                  children: [
                                    if (_batchMode)
                                      Padding(
                                        padding:
                                            const EdgeInsets.only(right: 8),
                                        child: Icon(
                                          isSelected
                                              ? Icons.check_box
                                              : Icons.check_box_outline_blank,
                                          size: 18,
                                          color: isSelected
                                              ? AppColors.primary
                                              : AppColors.textTertiary,
                                        ),
                                      ),
                                    Expanded(
                                      child: WorkTaskMeta(task: task),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          );
                        },
                      ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
