import 'dart:io';
import 'package:file_picker/file_picker.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/auth/auth_state.dart';
import '../../../core/auth/project_label.dart';

import '../../../core/errors/app_error.dart';
import '../../../core/time/time_utils.dart';
import '../../../design/design.dart';
import '../data/evidence_api.dart';
import '../models/evidence_models.dart';
import '../widgets/evidence_widgets.dart';

/// 材料包详情（对齐 `MobileEvidencePackageDetailScreen`）
///
/// 网页版该页是硬编码演示数据；原生版改为真实读取 `/evidence/{package_id}`。
class EvidenceDetailScreen extends StatefulWidget {
  const EvidenceDetailScreen({
    super.key,
    required this.api,
    required this.packageId,
    this.currentUserId,
  });

  final EvidenceApi api;
  final int packageId;
  final int? currentUserId;

  @override
  State<EvidenceDetailScreen> createState() => _EvidenceDetailScreenState();
}

class _EvidenceDetailScreenState extends State<EvidenceDetailScreen> {
  EvidencePackage? _package;
  String? _nodeTitle;
  String? _submitterName;
  bool _downloading = false;
  bool _loading = true;
  String? _error;
  bool _forbidden = false;
  bool _reviewing = false;
  String? _reviewError;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
      _forbidden = false;
    });
    try {
      final package = await widget.api.getPackage(widget.packageId);
      if (!mounted) return;
      setState(() {
        _package = package;
        _loading = false;
      });
      final details = await Future.wait([
        widget.api.loadNodeTitle(package.nodeId),
        widget.api.submitterName(package)
      ]);
      if (!mounted) return;
      setState(() {
        _nodeTitle = details[0];
        _submitterName = details[1];
      });
    } on AuthException catch (error) {
      _fail(_displayMessage(error, '登录已失效，请重新登录'));
    } on NetworkException {
      _fail('网络连接异常，请检查网络后重试');
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _forbidden = error.statusCode == 403;
        _error = _displayMessage(error, '暂时无法查看材料，请稍后重试。');
      });
    } catch (error) {
      _fail('加载材料详情失败，请稍后重试');
    }
  }

  void _fail(String message) {
    if (!mounted) return;
    setState(() {
      _loading = false;
      _error = message;
    });
  }

  String _displayMessage(AppException error, String fallback) {
    final message = error.message.trim();
    if (!RegExp(r'[\u3400-\u9fff]').hasMatch(message) ||
        RegExp(r'[A-Za-z]{3,}|[A-Za-z]+_[A-Za-z]+|#\d+').hasMatch(message)) {
      return fallback;
    }
    return message;
  }

  Future<void> _showFileSheet(EvidenceFileRef file) async {
    if (_downloading) return;
    final action = await showAppBottomSheet<String>(
        context: context,
        title: file.name,
        builder: (sheetContext) =>
            Column(mainAxisSize: MainAxisSize.min, children: [
              _MetaRow(label: '文件信息', value: file.typeLabel),
              for (final action in ['打开预览', '分享文件', '保存文件'])
                ListTile(
                    title: Text(action),
                    onTap: () => Navigator.pop(sheetContext, action)),
            ]));
    if (action == null || !mounted) return;
    setState(() => _downloading = true);
    try {
      final bytes = await widget.api.download(file);
      if (!mounted) return;
      final cleanName =
          file.name.replaceAll(RegExp(r'[\\/:*?"<>|\x00-\x1f]'), '_');
      final name = cleanName.isEmpty || cleanName == '.' || cleanName == '..'
          ? '材料附件'
          : cleanName;
      if (action == '保存文件') {
        final result = await FilePicker.saveFile(fileName: name, bytes: bytes);
        if (result != null) {
          if (!Platform.isAndroid && !Platform.isIOS) {
            await File.fromUri(result).writeAsBytes(bytes, flush: true);
          }
          if (mounted) showAppToast(context, '附件已保存', type: ToastType.success);
        }
      } else {
        final temp = await getTemporaryDirectory();
        final directory = await temp.createTemp('evidence-');
        final cached = await File('${directory.path}/$name')
            .writeAsBytes(bytes, flush: true);
        if (!mounted) return;
        if (action == '打开预览') {
          final opened = await OpenFilex.open(cached.path);
          if (opened.type != ResultType.done) {
            throw ApiException('系统无法预览此格式，可选择保存或分享');
          }
        } else {
          final box = context.findRenderObject() as RenderBox?;
          await SharePlus.instance.share(ShareParams(
              files: [XFile(cached.path)],
              sharePositionOrigin: box == null
                  ? null
                  : box.localToGlobal(Offset.zero) & box.size));
        }
      }
    } on AppException catch (error) {
      if (mounted) {
        showAppToast(context, _displayMessage(error, '未能处理附件，请稍后重试。'),
            type: ToastType.error);
      }
    } catch (_) {
      if (mounted) showAppToast(context, '处理附件失败，请重试', type: ToastType.error);
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  Future<EvidencePackage?> _review(
      {required int packageId,
      required String decision,
      String? reason}) async {
    try {
      return await widget.api.reviewEvidence(
          packageId: packageId, decision: decision, reason: reason);
    } on ApiException catch (error) {
      if (error.statusCode != 409 || !mounted) rethrow;
      if (error.code == 40901 && error.message.contains('pending_review')) {
        throw ApiException('材料状态已改变，仅待负责人确认的材料可以审核。请刷新查看最新状态。',
            statusCode: 409);
      }
      final detail = error.detail;
      final diff = detail is Map ? detail['diff'] ?? detail : null;
      final current = diff is Map
          ? diff['current_progress'] ??
              diff['new_progress'] ??
              diff['current_percent']
          : null;
      final proposed = diff is Map
          ? diff['proposed_progress'] ??
              diff['evidence_progress'] ??
              diff['old_progress'] ??
              diff['proposed_percent']
          : null;
      String? describe(dynamic progress) {
        if (progress is num) return '$progress%';
        if (progress is String) {
          final value = num.tryParse(progress.replaceFirst('%', ''));
          if (value != null) return '$value%';
        }
        if (progress is Map) {
          final percent = progress['progress_percent'] ??
              progress['percent'] ??
              progress['percentage'];
          final phase = switch (progress['status']) {
            'done' || 'completed' || 'reached' => '已完成',
            'in_progress' => '进行中',
            'pending' || 'todo' => '未开始',
            'blocked' => '受阻',
            _ => ''
          };
          final value = [
            if (percent is num) '$percent%',
            if (phase.isNotEmpty) phase
          ].join(' · ');
          if (value.isNotEmpty) return value;
        }
        return null;
      }

      final confirmed = await showDialog<bool>(
          context: context,
          builder: (dialogContext) => AlertDialog(
                  title: const Text('节点进度已有变化'),
                  content: Text([
                    _displayMessage(error, '采纳这份材料会覆盖当前节点进度。'),
                    if (describe(current) case final value?) '当前进度 $value',
                    if (describe(proposed) case final value?) '材料进度 $value'
                  ].join('\n')),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(dialogContext, false),
                        child: const Text('保留当前进度')),
                    TextButton(
                        onPressed: () => Navigator.pop(dialogContext, true),
                        child: const Text('强制覆盖')),
                  ]));
      if (confirmed != true || !mounted) return null;
      return widget.api.reviewEvidence(
          packageId: packageId,
          decision: decision,
          reason: reason,
          forceOverwrite: true);
    }
  }

  Future<void> _handleAdopt() async {
    final package = _package;
    if (package == null || _reviewing) return;
    setState(() {
      _reviewing = true;
      _reviewError = null;
    });
    try {
      final updated = await _review(
        packageId: package.id,
        decision: 'adopted',
      );
      if (!mounted) return;
      setState(() {
        if (updated != null) _package = updated;
        _reviewing = false;
      });
      if (updated != null) {
        showAppToast(context, '已确认采纳', type: ToastType.success);
      }
    } on ApiException catch (error) {
      if (!mounted) return;
      final message = _displayMessage(error, '确认采纳失败，请稍后重试');
      setState(() {
        _reviewing = false;
        _reviewError = message;
      });
      showAppToast(context, message, type: ToastType.error);
    } catch (error) {
      if (!mounted) return;
      const msg = '确认采纳失败，请稍后重试';
      setState(() {
        _reviewing = false;
        _reviewError = msg;
      });
      showAppToast(context, msg, type: ToastType.error);
    }
  }

  Future<void> _handleRejectPrompt() async {
    final package = _package;
    if (package == null || _reviewing) return;
    setState(() => _reviewError = null);

    final isDark = isDarkMode(context);
    final reason = await showDialog<String?>(
      context: context,
      builder: (dialogContext) => _RejectReasonDialog(isDark: isDark),
    );

    if (reason == null) {
      return;
    }

    setState(() {
      _reviewing = true;
      _reviewError = null;
    });

    try {
      final updated = await _review(
        packageId: package.id,
        decision: 'rejected',
        reason: reason.isEmpty ? null : reason,
      );
      if (!mounted) return;
      setState(() {
        if (updated != null) _package = updated;
        _reviewing = false;
      });
      if (updated != null) {
        showAppToast(context, '已驳回材料', type: ToastType.success);
      }
    } on ApiException catch (error) {
      if (!mounted) return;
      final message = _displayMessage(error, '驳回失败，请稍后重试');
      setState(() {
        _reviewing = false;
        _reviewError = message;
      });
      showAppToast(context, message, type: ToastType.error);
    } catch (error) {
      if (!mounted) return;
      const msg = '驳回失败，请稍后重试';
      setState(() {
        _reviewing = false;
        _reviewError = msg;
      });
      showAppToast(context, msg, type: ToastType.error);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: '材料包详情',
      actions: [
        if (!_loading && _error == null)
          GestureDetector(
            onTap: _load,
            behavior: HitTestBehavior.opaque,
            child: const Padding(
              padding: EdgeInsets.symmetric(horizontal: AppSpacing.md),
              child: AppIcon(
                'refresh',
                size: 18,
              ),
            ),
          ),
      ],
      body: _buildBody(),
    );
  }

  Widget _buildBody() {
    if (_loading) {
      return const EvidenceLoadingState(message: '正在加载材料详情…');
    }
    if (_forbidden) {
      return const AppErrorState(isForbidden: true);
    }
    if (_error != null) {
      return AppErrorState(message: _error!, onRetry: _load);
    }
    final package = _package;
    if (package == null) {
      return AppErrorState(message: '材料不存在或已被删除', onRetry: _load);
    }
    return _buildContent(package);
  }

  Widget _buildContent(EvidencePackage package) {
    final isDark = isDarkMode(context);
    AuthState? auth;
    try {
      auth = context.read<AuthState>();
    } catch (_) {
      auth = null;
    }
    final submittedAt =
        formatDisplayDateTime(parseApiDateTime(package.submittedAt));
    final isMine = widget.currentUserId != null &&
        package.submitterUserId == widget.currentUserId;
    final submitterLabel = package.submitterName ??
        _submitterName ??
        (isMine ? auth?.currentUser?.displayName ?? '我' : '项目成员');

    return SingleChildScrollView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: AppSpacing.sm,
            runSpacing: AppSpacing.xs,
            children: [
              EvidenceStatusChip(
                label: package.statusLabel,
                tone: package.isRejected
                    ? EvidenceChipTone.danger
                    : EvidenceChipTone.success,
              ),
              EvidenceStatusChip(
                label: package.kindLabel,
                tone: EvidenceChipTone.primary,
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.md),
          Text(
            package.summaryText?.trim().isNotEmpty == true
                ? package.summaryText!.trim()
                : '（无提交说明）',
            style: TextStyle(
              fontSize: 18,
              height: 1.4,
              fontWeight: FontWeight.w500,
              color: isDark ? AppColors.darkTextPrimary : AppColors.textPrimary,
            ),
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(
            submittedAt.isEmpty
                ? '提报人 · $submitterLabel'
                : '$submitterLabel 提交于 $submittedAt',
            style: TextStyle(
              fontSize: 12,
              color:
                  isDark ? AppColors.darkTextTertiary : AppColors.textTertiary,
            ),
          ),
          if (package.precheckErrors.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.md),
            EvidenceBanner(
              message: '提交校验提示：${package.precheckErrors.join('；')}',
              type: EvidenceBannerType.danger,
              icon: 'alert',
            ),
          ],
          if (package.status == 'pending_review' &&
              package.suggestion != null) ...[
            const SizedBox(height: AppSpacing.md),
            const EvidenceSectionTitle('系统建议（仅供参考）'),
            EvidenceCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Text(
                        '系统建议：',
                        style: TextStyle(
                          fontSize: 13,
                          color: isDark
                              ? AppColors.darkTextSecondary
                              : AppColors.textSecondary,
                        ),
                      ),
                      Text(
                        package.suggestionLabel ?? package.suggestion!,
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w500,
                          color: package.suggestion == 'adopted'
                              ? AppColors.success
                              : AppColors.danger,
                        ),
                      ),
                      const SizedBox(width: AppSpacing.xs),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 4,
                        ),
                        decoration: BoxDecoration(
                          color: isDark
                              ? AppColors.darkSurfaceVariant
                              : const Color(0xFFF0F2F5),
                          borderRadius:
                              BorderRadius.circular(AppSpacing.radiusSm),
                        ),
                        child: Text(
                          '建议',
                          style: TextStyle(
                            fontSize: 12,
                            color: isDark
                                ? AppColors.darkTextTertiary
                                : AppColors.textTertiary,
                          ),
                        ),
                      ),
                    ],
                  ),
                  if (package.suggestionReason != null) ...[
                    const SizedBox(height: AppSpacing.xs),
                    Text(
                      '理由：${package.suggestionReason}',
                      style: TextStyle(
                        fontSize: 12,
                        height: 1.4,
                        color: isDark
                            ? AppColors.darkTextSecondary
                            : AppColors.textSecondary,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
          if (package.canReview) ...[
            const SizedBox(height: AppSpacing.md),
            Row(
              children: [
                Expanded(
                  child: AppButton(
                    label: _reviewing ? '处理中…' : '确认采纳',
                    variant: AppButtonVariant.primary,
                    isLoading: _reviewing,
                    onPressed: _reviewing ? null : _handleAdopt,
                  ),
                ),
                const SizedBox(width: AppSpacing.md),
                Expanded(
                  child: AppButton(
                    label: '驳回',
                    variant: AppButtonVariant.danger,
                    isLoading: _reviewing,
                    onPressed: _reviewing ? null : _handleRejectPrompt,
                  ),
                ),
              ],
            ),
            if (_reviewError != null) ...[
              const SizedBox(height: AppSpacing.sm),
              EvidenceBanner(
                message: _reviewError!,
                type: EvidenceBannerType.danger,
                icon: 'alert',
              ),
            ],
          ],
          const SizedBox(height: AppSpacing.lg),
          EvidenceSectionTitle('支撑文件（${package.files.length}）'),
          if (package.files.isEmpty)
            const EvidenceCard(
              child: Text(
                '本次材料没有附件，仅提交了文字说明',
                style: TextStyle(fontSize: 13, color: AppColors.textTertiary),
              ),
            )
          else
            EvidenceCard(
              padding: EdgeInsets.zero,
              child: Column(
                children: [
                  for (var index = 0;
                      index < package.files.length;
                      index++) ...[
                    if (index > 0) const EvidenceDivider(),
                    EvidenceFileTile(
                      name: package.files[index].name,
                      subtitle: package.files[index].typeLabel,
                      onTap: () => _showFileSheet(package.files[index]),
                    ),
                  ],
                ],
              ),
            ),
          const SizedBox(height: AppSpacing.lg),
          const EvidenceSectionTitle('关联信息'),
          EvidenceCard(
            padding: EdgeInsets.zero,
            child: Column(
              children: [
                _InfoRow(
                  label: '责任事项',
                  value: _nodeTitle ?? '关联事项',
                ),
                const EvidenceDivider(),
                _InfoRow(
                  label: '所属项目',
                  value: projectLabelFor(auth, package.projectId),
                ),
                const EvidenceDivider(),
                _InfoRow(label: '提报人', value: submitterLabel),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.lg),
          const EvidenceSectionTitle('材料信息'),
          EvidenceCard(
            padding: EdgeInsets.zero,
            child: Column(
              children: [
                _InfoRow(label: '材料类型', value: package.kindLabel),
                const EvidenceDivider(),
                _InfoRow(label: '当前状态', value: package.statusLabel),
                const EvidenceDivider(),
                _InfoRow(
                  label: '提交时间',
                  value: submittedAt.isEmpty ? '未记录' : submittedAt,
                ),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.lg),
          EvidenceBanner(
              message: switch (package.status) {
            'adopted' => '负责人已采纳这份材料。',
            'rejected' => '材料已退回，请核对审核意见后补交。',
            'superseded' => '此材料已有更新版本。',
            _ => '材料提交后进入待验收状态，请等待授权负责人确认',
          }),
          const SizedBox(height: AppSpacing.lg),
          AppButton(
            label: '刷新状态',
            variant: AppButtonVariant.secondary,
            isFullWidth: true,
            onPressed: _load,
          ),
          const SizedBox(height: AppSpacing.xxl),
        ],
      ),
    );
  }
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final isDark = isDarkMode(context);
    return Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.lg,
        vertical: AppSpacing.md,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: TextStyle(
              fontSize: 13,
              color:
                  isDark ? AppColors.darkTextTertiary : AppColors.textTertiary,
            ),
          ),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w500,
                color:
                    isDark ? AppColors.darkTextPrimary : AppColors.textPrimary,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _MetaRow extends StatelessWidget {
  const _MetaRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final isDark = isDarkMode(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.xs),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 64,
            child: Text(
              label,
              style: TextStyle(
                fontSize: 13,
                color: isDark
                    ? AppColors.darkTextTertiary
                    : AppColors.textTertiary,
              ),
            ),
          ),
          Expanded(
            child: Text(
              value,
              style: TextStyle(
                fontSize: 13,
                color:
                    isDark ? AppColors.darkTextPrimary : AppColors.textPrimary,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _RejectReasonDialog extends StatefulWidget {
  const _RejectReasonDialog({required this.isDark});

  final bool isDark;

  @override
  State<_RejectReasonDialog> createState() => _RejectReasonDialogState();
}

class _RejectReasonDialogState extends State<_RejectReasonDialog> {
  late final TextEditingController _controller;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      backgroundColor:
          widget.isDark ? AppColors.darkSurface : AppColors.surface,
      title: const Text(
        '驳回材料',
        style: TextStyle(fontSize: 16, fontWeight: FontWeight.w500),
      ),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            '填写驳回理由（可选）：',
            style: TextStyle(fontSize: 13, color: AppColors.textSecondary),
          ),
          const SizedBox(height: AppSpacing.sm),
          TextField(
            controller: _controller,
            maxLines: 3,
            minLines: 2,
            decoration: InputDecoration(
              hintText: '请输入驳回材料的具体原因…',
              hintStyle: const TextStyle(
                fontSize: 13,
                color: AppColors.textTertiary,
              ),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
                borderSide: const BorderSide(color: AppColors.border),
              ),
              contentPadding: const EdgeInsets.all(AppSpacing.sm),
            ),
            style: const TextStyle(fontSize: 13),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(null),
          child: const Text('取消'),
        ),
        AppButton(
          label: '确认驳回',
          variant: AppButtonVariant.danger,
          size: AppButtonSize.sm,
          onPressed: () => Navigator.of(context).pop(_controller.text.trim()),
        ),
      ],
    );
  }
}
