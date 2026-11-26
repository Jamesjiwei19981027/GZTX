import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import 'package:provider/provider.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/time/time_utils.dart';
import '../../../design/design.dart';
import '../data/axis_api.dart';
import '../data/axis_models.dart';
import '../widgets/axis_common.dart';

/// 节点进度与进度记录（axis-progress）。
///
/// 数据来自 `GET /nodes/{id}` 与 `GET /nodes/{id}/progress`；
/// 进度本身由正式进度账本维护，本页只读，不直接写 `progress_json`。
class AxisProgressScreen extends StatefulWidget {
  const AxisProgressScreen({
    super.key,
    required this.nodeId,
    this.projectId,
    this.api,
  });

  final int nodeId;

  /// 节点所属项目 ID；由详情页带进来，材料提交链接必须继续传下去。
  final int? projectId;
  final AxisApi? api;

  @override
  State<AxisProgressScreen> createState() => _AxisProgressScreenState();
}

class _AxisProgressScreenState extends State<AxisProgressScreen> {
  AxisApi? _api;
  bool _loading = true;
  Object? _error;
  String _title = '';
  AxisProgressSnapshot? _snapshot;
  int _epoch = 0;
  int? _nodeProjectId;
  bool _openingEvidence = false;
  bool _canUpdate = false;
  bool _saving = false;
  String _nodeType = '';
  String _template = '';

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_api != null) return;
    _api = widget.api ?? AxisApi(context.read<AuthState>().api);
    _load();
  }

  @override
  void didUpdateWidget(covariant AxisProgressScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.nodeId == widget.nodeId &&
        oldWidget.projectId == widget.projectId) {
      return;
    }
    // 同一路由换节点 ID 时 State 会被复用：作废旧请求，按新 ID 重新加载。
    _epoch++;
    setState(() {
      _title = '';
      _snapshot = null;
      _error = null;
      _loading = true;
    });
    _load();
  }

  @override
  void dispose() {
    _epoch++;
    super.dispose();
  }

  Future<void> _load() async {
    final epoch = ++_epoch;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final api = _api!;
      final node = await api.fetchNode(widget.nodeId);
      final progress = await api.fetchProgress(widget.nodeId);
      final type = node['node_type_key']?.toString() ?? '';
      var projectId = widget.projectId ?? (node['project_id'] as num?)?.toInt();
      var canUpdate = false;
      try {
        projectId ??= await api.findProjectIdForNode(widget.nodeId);
        if (projectId != null && type != 'person') {
          final permissions = await api.fetchPermissions(projectId);
          canUpdate = permissions.nodePermissions['${widget.nodeId}']
                  ?['can_submit_evidence'] ??
              (permissions.isPm ||
                  permissions.isSuperAdmin ||
                  permissions.canSubmitEvidence &&
                      permissions.ownedNodeIds.contains(widget.nodeId));
        }
      } catch (_) {
        // 缺少权限快照仍可阅读已经取得的进度记录。
      }
      if (!mounted || epoch != _epoch) return;
      setState(() {
        _title = (node['title'] ?? '').toString();
        _nodeProjectId = projectId;
        _nodeType = type;
        final details = node['progress_json'];
        _template = (node['behavior_template'] ?? (details is Map ? details['template'] : null) ?? type).toString();
        _canUpdate = canUpdate;
        _snapshot = progress;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || epoch != _epoch) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  Future<void> _openEvidence() async {
    if (_openingEvidence) return;
    final nodeId = widget.nodeId;
    final epoch = _epoch;
    setState(() => _openingEvidence = true);
    try {
      final projectId = widget.projectId ??
          _nodeProjectId ??
          await _api!.findProjectIdForNode(nodeId);
      if (!mounted || epoch != _epoch) return;
      if (projectId == null || projectId <= 0) {
        throw StateError('无法确定节点所属项目，请从人轴责任详情重新打开');
      }
      await context.pushNamed('axis-evidence-submit', queryParameters: {
        if (_nodeType != 'person') 'nodeId': '$nodeId',
        'projectId': '$projectId',
      });
      if (mounted && epoch == _epoch) await _load();
    } catch (error) {
      if (!mounted || epoch != _epoch) return;
      showAppToast(context, axisErrorMessage(error), type: ToastType.error);
    } finally {
      if (mounted) setState(() => _openingEvidence = false);
    }
  }

  Future<void> _updateProgress() async {
    if (!_canUpdate || _saving || _snapshot == null) return;
    final nodeId = widget.nodeId;
    final epoch = _epoch;
    final milestone = _template == 'milestone';
    final statuses = milestone
        ? const {'not_reached': '未达成', 'at_risk': '有风险', 'reached': '已达成'}
        : const {
            'not_started': '未开始',
            'in_progress': '进行中',
            'blocked': '受阻',
            'done': '已完成'
          };
    var status = statuses.containsKey(_snapshot!.status)
        ? _snapshot!.status
        : statuses.keys.first;
    var percent = _snapshot!.percent.clamp(0, 100);
    var summary = '';
    final result = await showDialog<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
            builder: (ctx, refresh) => AlertDialog(
                  title: const Text('更新节点进度'),
                  content: SingleChildScrollView(
                      child: Column(mainAxisSize: MainAxisSize.min, children: [
                    DropdownButton<String>(
                        isExpanded: true,
                        value: status,
                        items: [
                          for (final item in statuses.entries)
                            DropdownMenuItem(
                                value: item.key, child: Text(item.value)),
                        ],
                        onChanged: (value) => refresh(() {
                              status = value!;
                              if (status == 'not_started') percent = 0;
                              if (status == 'done') percent = 100;
                              if ((status == 'in_progress' ||
                                      status == 'blocked') &&
                                  percent == 100) {
                                percent = 99;
                              }
                            })),
                    if (!milestone) ...[
                      Text('完成 $percent%'),
                      Slider(
                          value: percent.toDouble(),
                          min: 0,
                          max: 100,
                          divisions: 100,
                          label: '$percent%',
                          onChanged: (value) => refresh(() {
                                percent = value.round();
                                if (percent == 100) {
                                  status = 'done';
                                } else if (status == 'done' ||
                                    status == 'not_started') {
                                  status = percent == 0
                                      ? 'not_started'
                                      : 'in_progress';
                                }
                              })),
                    ],
                    TextField(
                        maxLines: 2,
                        decoration:
                            const InputDecoration(labelText: '进展说明（选填）'),
                        onChanged: (value) => summary = value.trim()),
                    const Text('提交后按项目的审核规则更新进度。'),
                  ])),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(ctx),
                        child: const Text('取消')),
                    FilledButton(
                        onPressed: () => Navigator.pop(ctx, true),
                        child: const Text('提交进展')),
                  ],
                )));
    if (result != true || !mounted || epoch != _epoch) return;
    setState(() => _saving = true);
    try {
      final submitted = await _api!.submitProgress(nodeId,
          status: status,
          percent: milestone ? null : percent,
          summary: summary.isNotEmpty
              ? summary
              : '${statuses[status]}${milestone ? '' : '，完成 $percent%'}');
      if (!mounted || epoch != _epoch) return;
      showAppToast(
          context,
          switch (submitted) {
            'adopted' => '进展已采纳',
            'rejected' => '进展未通过审核，请补充说明或材料',
            _ => '进展已提交，等待审核',
          },
          type:
              submitted == 'rejected' ? ToastType.warning : ToastType.success);
      await _load();
    } catch (error) {
      if (mounted && epoch == _epoch) {
        showAppToast(context, axisErrorMessage(error), type: ToastType.error);
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final isDark = isDarkMode(context);
    final snapshot = _snapshot;
    return AppScaffold(
      title: '进度与记录',
      body: _loading
          ? const Center(child: AppLoading())
          : _error != null
              ? AppErrorState(
                  title: '无法加载进度',
                  message: axisErrorMessage(_error!),
                  onRetry: _load,
                )
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(
                    padding: const EdgeInsets.all(AppSpacing.lg),
                    children: [
                      AxisCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    _title.isEmpty ? '节点进度' : _title,
                                    style: const TextStyle(
                                      fontSize: 16,
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                ),
                                Text(
                                  '${snapshot?.percent ?? 0}%',
                                  style: const TextStyle(
                                    fontSize: 20,
                                    fontWeight: FontWeight.w500,
                                    color: AppColors.primary,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: AppSpacing.sm),
                            ClipRRect(
                              borderRadius: BorderRadius.circular(4),
                              child: LinearProgressIndicator(
                                value: (snapshot?.percent ?? 0) / 100,
                                minHeight: 8,
                                color: AppColors.primary,
                                backgroundColor: AppColors.primaryLight,
                              ),
                            ),
                            const SizedBox(height: AppSpacing.sm),
                            Text(
                              snapshot?.statusLabel ?? '未开始',
                              style: TextStyle(
                                fontSize: 12,
                                color: AppColors.textSecondaryOf(isDark),
                              ),
                            ),
                          ],
                        ),
                      ),
                      if (_canUpdate &&
                          (_template == 'work_item' ||
                              _template == 'milestone'))
                        AppButton(
                            label: '更新节点进度',
                            isFullWidth: true,
                            onPressed: _saving ? null : _updateProgress),
                      const AxisSectionTitle('进度记录'),
                      AxisCard(
                        child: (snapshot?.records.isEmpty ?? true)
                            ? Padding(
                                padding: const EdgeInsets.all(AppSpacing.lg),
                                child: Text(
                                  '暂无进度记录。上传材料、评审确认或正式进度录入后，'
                                  '这里会按时间倒序显示',
                                  style: TextStyle(
                                    fontSize: 12,
                                    height: 1.5,
                                    color: AppColors.textSecondaryOf(isDark),
                                  ),
                                ),
                              )
                            : Column(
                                children: [
                                  for (var i = 0;
                                      i < snapshot!.records.length;
                                      i++)
                                    _RecordRow(
                                      record: snapshot.records[i],
                                      isLast: i == snapshot.records.length - 1,
                                    ),
                                ],
                              ),
                      ),
                      const SizedBox(height: AppSpacing.lg),
                      const AxisInfoBanner(
                        text: '可补充验收材料，采纳后会同步到进度记录。',
                      ),
                      const SizedBox(height: AppSpacing.md),
                      AppButton(
                        label: '提交材料',
                        isFullWidth: true,
                        onPressed: _openingEvidence ? null : _openEvidence,
                      ),
                    ],
                  ),
                ),
    );
  }
}

class _RecordRow extends StatelessWidget {
  const _RecordRow({required this.record, required this.isLast});

  final AxisProgressRecord record;
  final bool isLast;

  @override
  Widget build(BuildContext context) {
    final isDark = isDarkMode(context);
    final when =
        record.createdAt == null ? '' : formatRelativeDate(record.createdAt);
    return Padding(
      padding: EdgeInsets.only(bottom: isLast ? 0 : AppSpacing.md),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Column(
            children: [
              Container(
                width: 10,
                height: 10,
                decoration: const BoxDecoration(
                  color: AppColors.primary,
                  shape: BoxShape.circle,
                ),
              ),
              if (!isLast)
                Container(
                  width: 2,
                  height: 42,
                  color: AppColors.primary.withValues(alpha: 0.25),
                ),
            ],
          ),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${record.eventLabel}'
                  '${record.percent == null ? '' : ' · ${record.percent}%'}'
                  '${when.isEmpty ? '' : ' · $when'}',
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                  ),
                ),
                if (record.reason != null &&
                    record.reason!.trim().isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(
                    record.reason!,
                    style: TextStyle(
                      fontSize: 12,
                      height: 1.5,
                      color: AppColors.textSecondaryOf(isDark),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
