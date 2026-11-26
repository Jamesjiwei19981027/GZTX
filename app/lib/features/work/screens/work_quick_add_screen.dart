/// 快速添加任务（work-quick-add）。
///
/// 对应网页 `MobileQuickAddSheet`：只填标题即可创建，归属采用
/// `normalizeTaskScope` 的结果（个人 / 当前项目）。
library;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/auth/auth_state.dart';
import '../../../design/design.dart';
import '../../me/data/me_api.dart';
import '../data/work_api.dart';
import '../data/work_models.dart';
import '../data/work_scope.dart';
import '../widgets/work_widgets.dart';

class WorkQuickAddScreen extends StatefulWidget {
  const WorkQuickAddScreen({
    super.key,
    this.initialDate,
    this.api,
    this.authState,
  });

  final String? initialDate;
  final WorkApi? api;
  final AuthState? authState;

  @override
  State<WorkQuickAddScreen> createState() => _WorkQuickAddScreenState();
}

class _WorkQuickAddScreenState extends State<WorkQuickAddScreen> {
  final _controller = TextEditingController();
  bool _busy = false;
  String? _error;

  WorkApi get _api => widget.api ?? WorkApi(context.read<AuthState>().api);

  TaskScope get _scope {
    final auth = widget.authState ?? _tryReadAuth();
    return TaskScope.normalizeOrPersonal(auth?.currentProject?.id.toString());
  }

  AuthState? _tryReadAuth() {
    try {
      return context.read<AuthState>();
    } catch (_) {
      return null;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy) return;
    final input = _controller.text.trim();
    final tagPattern = RegExp(r'(?:^|\s)[#＃]([^\s#＃]+)');
    final tagNames =
        tagPattern.allMatches(input).map((m) => m.group(1)!).toSet();
    final withoutTags = input.replaceAll(tagPattern, ' ').trim();
    final datePattern =
        RegExp(r'(今天|明天|后天|\d{4}-\d{2}-\d{2})(?:\s*(\d{1,2}:\d{2}))?');
    final match = datePattern.firstMatch(withoutTags);
    final day = switch (match?.group(1)) {
      '今天' => TaskTime.todayKey(),
      '明天' => TaskTime.shiftDay(TaskTime.todayKey(), 1),
      '后天' => TaskTime.shiftDay(TaskTime.todayKey(), 2),
      final other => other ?? widget.initialDate,
    };
    final time = match?.group(2);
    if (day != null &&
            (TaskTime.parseLocalDay(day) == null ||
                TaskTime.localDateKey(TaskTime.parseLocalDay(day)!) != day) ||
        time != null &&
            (int.parse(time.split(':').first) > 23 ||
                int.parse(time.split(':').last) > 59)) {
      setState(() => _error = '请检查截止日期和时刻');
      return;
    }
    final title = (match == null
            ? withoutTags
            : withoutTags.replaceRange(match.start, match.end, ' '))
        .trim();
    if (title.isEmpty) {
      setState(() => _error = '请输入待办内容');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final scope = _scope;
    final auth = widget.authState ?? _tryReadAuth();
    try {
      int priority = 1;
      if (auth != null) {
        try {
          priority =
              (await MeApi(auth.api).fetchUiPrefs()).taskDefaultPriority ?? 1;
        } catch (_) {
          // 默认值服务暂不可用时沿用普通任务的中优先级。
        }
      }
      final tagIds = <int>[];
      if (tagNames.isNotEmpty) {
        final tags = await _api.listTags();
        for (final name in tagNames) {
          final known = tags.where((tag) => tag.name == name).firstOrNull;
          tagIds.add((known ?? await _api.createTag(name)).id);
        }
      }
      await _api.createTask({
        'title': title,
        'project_id': scope.projectId,
        'origin': scope.origin,
        'linked_readonly': false,
        'priority': priority.clamp(0, 2),
        if (tagIds.isNotEmpty) 'tag_ids': tagIds,
        if (day != null) 'due_date': TaskTime.toApiDueDate(day, time),
      });
      if (!mounted) return;
      showAppToast(context, '任务已创建', type: ToastType.success);
      context.pop(true);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = describeError(error).message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = widget.authState ?? _tryReadAuth();
    return AppScaffold(
      title: '快速添加任务',
      body: ListView(
        padding: const EdgeInsets.all(AppSpacing.lg),
        children: [
          Text(
            _scope.isPersonal
                ? '归属：个人待办事项'
                : '归属：${auth?.currentProject?.name ?? '所属项目'}',
            style: const TextStyle(fontSize: 12, color: AppColors.primary),
          ),
          if (widget.initialDate != null)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                '日期：${widget.initialDate}',
                style: const TextStyle(
                    fontSize: 12, color: AppColors.textSecondary),
              ),
            ),
          const SizedBox(height: AppSpacing.md),
          if (_error != null)
            Container(
              margin: const EdgeInsets.only(bottom: AppSpacing.md),
              padding: const EdgeInsets.all(AppSpacing.md),
              decoration: BoxDecoration(
                color: AppColors.dangerContainerOf(isDarkMode(context)),
                borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
              ),
              child: Text(
                _error!,
                style: TextStyle(
                    fontSize: 12,
                    color: AppColors.onDangerContainerOf(isDarkMode(context))),
              ),
            ),
          AppTextField(
            controller: _controller,
            placeholder: '例如：明天 15:00 提交周报 #汇报',
            prefix: const AppIcon('plus', size: 18),
            autofocus: true,
            onSubmitted: (_) => _submit(),
          ),
          const SizedBox(height: AppSpacing.lg),
          AppButton(
            label: _busy ? '正在创建…' : '立即添加',
            isFullWidth: true,
            size: AppButtonSize.lg,
            isLoading: _busy,
            onPressed: _busy ? null : _submit,
          ),
        ],
      ),
    );
  }
}
