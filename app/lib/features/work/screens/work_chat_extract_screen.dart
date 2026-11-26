/// 从聊天文本提取任务（work-chat-extract）。
///
/// 对应网页 `MobileTaskExtractChatSheet`：AI 生成草稿后由用户确认入库。
/// 模型不可用或网络异常时保留原文并给出明确原因，绝不伪造成功。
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

class WorkChatExtractScreen extends StatefulWidget {
  const WorkChatExtractScreen({
    super.key,
    this.api,
    this.authState,
    this.initialText,
  });

  final WorkApi? api;
  final AuthState? authState;
  final String? initialText;

  @override
  State<WorkChatExtractScreen> createState() => _WorkChatExtractScreenState();
}

class _WorkChatExtractScreenState extends State<WorkChatExtractScreen> {
  late final TextEditingController _controller =
      TextEditingController(text: widget.initialText ?? '');
  TaskExtractDraft? _draft;
  final _draftTitle = TextEditingController();
  final _draftDescription = TextEditingController();
  int _priority = 1;
  int _status = 0;
  String? _dueIso;

  bool _extracting = false;
  bool _creating = false;
  String? _error;

  WorkApi get _api => widget.api ?? WorkApi(context.read<AuthState>().api);

  AuthState? get _auth => widget.authState ?? _tryReadAuth();

  AuthState? _tryReadAuth() {
    try {
      return context.read<AuthState>();
    } catch (_) {
      return null;
    }
  }

  TaskScope get _scope =>
      TaskScope.normalizeOrPersonal(_auth?.currentProject?.id.toString());

  @override
  void initState() {
    super.initState();
    _controller.addListener(_onTextChanged);
  }

  void _onTextChanged() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _controller.removeListener(_onTextChanged);
    _controller.dispose();
    _draftTitle.dispose();
    _draftDescription.dispose();
    super.dispose();
  }

  Future<void> _extract() async {
    final text = _controller.text.trim();
    if (text.isEmpty) return;
    setState(() {
      _extracting = true;
      _error = null;
      _draft = null;
    });
    try {
      final draft = await _api.extractFromChat(
        chatText: text,
        companyId: _auth?.currentCompany?.id,
        projectId: _scope.projectId,
      );
      if (!mounted) return;
      setState(() {
        _draft = draft;
        _draftTitle.text = draft.title;
        _draftDescription.text = draft.description ?? '';
        _priority = draft.priority.clamp(0, 2);
        _status = draft.status.clamp(0, 2);
        _dueIso = draft.dueDateIso;
        _extracting = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _extracting = false;
        // 关键：保留原始聊天文本，只提示原因。
        _error = '提取失败：${describeError(error).message}，已保留原始聊天文本';
      });
    }
  }

  Future<void> _editDate() async {
    final initial =
        DateTime.tryParse(_dueIso ?? '')?.toLocal() ?? DateTime.now();
    final date = await showAppDateTimePicker(
        context: context,
        initialDateTime: initial,
        firstDate: DateTime(initial.year - 5),
        lastDate: DateTime(initial.year + 10));
    if (mounted && date != null) {
      setState(() => _dueIso = date.toUtc().toIso8601String());
    }
  }

  Future<void> _create() async {
    final draft = _draft;
    if (draft == null || _creating) return;
    if (_draftTitle.text.trim().isEmpty) {
      setState(() => _error = '请输入任务标题');
      return;
    }
    setState(() {
      _creating = true;
      _error = null;
    });
    try {
      await _api.createTask({
        'title': _draftTitle.text.trim(),
        'description': _draftDescription.text.trim(),
        'priority': _priority,
        'status': _status,
        'due_date': _dueIso,
        'project_id': _scope.projectId,
        'origin': _scope.origin,
        'linked_readonly': false,
        if (draft.sourceChannel != null) 'source_channel': draft.sourceChannel,
        if (draft.sourceTitle != null) 'source_title': draft.sourceTitle,
      });
      if (!mounted) return;
      showAppToast(context, '已从聊天记录创建任务', type: ToastType.success);
      context.pop(true);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _creating = false;
        _error = '创建失败：${describeError(error).message}';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final isDark = isDarkMode(context);
    return AppScaffold(
      title: '从聊天提取任务',
      body: ListView(
        padding: const EdgeInsets.fromLTRB(
          AppSpacing.lg,
          AppSpacing.md,
          AppSpacing.lg,
          AppSpacing.xxxl,
        ),
        children: [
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
                  height: 1.5,
                  color: AppColors.onDangerContainerOf(isDarkMode(context)),
                ),
              ),
            ),
          Text(
            '粘贴聊天消息或会议结论，AI 将解析任务标题、优先级与截止日期草稿',
            style: TextStyle(
              fontSize: 12,
              height: 1.5,
              color: isDark
                  ? AppColors.darkTextSecondary
                  : AppColors.textSecondary,
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          AppTextField(
            controller: _controller,
            placeholder: '例如：「请张工在周五前将项目测试报告整理并同步到人轴上」',
            minLines: 5,
            maxLines: 10,
            onChanged: (_) => setState(() {}),
          ),
          const SizedBox(height: AppSpacing.md),
          AppButton(
            label: _extracting ? '智能解析中…' : '开始智能提取任务',
            isFullWidth: true,
            isLoading: _extracting,
            icon: const AppIcon('ai', size: 18, color: Colors.white),
            onPressed: _extracting || _controller.text.trim().isEmpty
                ? null
                : _extract,
          ),
          if (_draft != null) ...[
            const SizedBox(height: AppSpacing.lg),
            WorkSection(
              title: '已生成任务草稿',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  AppTextField(label: '任务标题', controller: _draftTitle),
                  AppTextField(
                      label: '任务描述',
                      controller: _draftDescription,
                      minLines: 2,
                      maxLines: 5),
                  DropdownButton<int>(
                    value: _priority,
                    isExpanded: true,
                    onChanged: _creating
                        ? null
                        : (v) => setState(() => _priority = v!),
                    items: [
                      for (final entry
                          in const {0: '低优先级', 1: '中优先级', 2: '高优先级'}.entries)
                        DropdownMenuItem(
                            value: entry.key, child: Text(entry.value))
                    ],
                  ),
                  DropdownButton<int>(
                    value: _status,
                    isExpanded: true,
                    onChanged:
                        _creating ? null : (v) => setState(() => _status = v!),
                    items: [
                      for (final entry
                          in const {0: '待办', 1: '进行中', 2: '已完成'}.entries)
                        DropdownMenuItem(
                            value: entry.key, child: Text(entry.value))
                    ],
                  ),
                  Wrap(children: [
                    TextButton(
                        onPressed: _creating ? null : _editDate,
                        child: Text(_dueIso == null
                            ? '设置截止时间'
                            : '截止时间 ${TaskTime.fromApiDueDate(_dueIso).date} ${TaskTime.fromApiDueDate(_dueIso).time ?? ''}')),
                    if (_dueIso != null)
                      TextButton(
                          onPressed: _creating
                              ? null
                              : () => setState(() => _dueIso = null),
                          child: const Text('清除')),
                  ]),
                  const SizedBox(height: AppSpacing.md),
                  Wrap(
                    spacing: AppSpacing.sm,
                    runSpacing: AppSpacing.sm,
                    children: [
                      AppButton(
                        label: _creating ? '正在创建…' : '确认创建任务',
                        isLoading: _creating,
                        onPressed: _creating ? null : _create,
                      ),
                      AppButton(
                        label: '放弃草稿',
                        variant: AppButtonVariant.secondary,
                        onPressed: _creating
                            ? null
                            : () => setState(() => _draft = null),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}
