/// 新建项目 / 新建公司
///
/// 网页真源：`MobileProjectScreens.tsx` 中的 `MobileWorkspaceCreateScreen`（08/80），
/// 同一页面承载 `project-create` 与 `company-create` 两个屏幕标识。
library;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:worktodo_app/core/auth/auth_provider.dart';
import 'package:worktodo_app/core/models/company.dart';
import 'package:worktodo_app/design/design.dart';

import '../data/projects_repository.dart';
import 'project_overview_screen.dart';
import '../widgets/project_error_view.dart';
import '../widgets/project_widgets.dart';

enum WorkspaceCreateMode { project, company }

class ProjectCreateScreen extends StatefulWidget {
  const ProjectCreateScreen({
    super.key,
    this.initialMode = WorkspaceCreateMode.project,
  });

  final WorkspaceCreateMode initialMode;

  @override
  State<ProjectCreateScreen> createState() => _ProjectCreateScreenState();
}

class _ProjectCreateScreenState extends State<ProjectCreateScreen> {
  late WorkspaceCreateMode _mode = widget.initialMode;

  final _projectName = TextEditingController();
  final _companyName = TextEditingController();
  final _companySlug = TextEditingController();

  String _policyPreset = 'enterprise_strict';
  String? _error;
  String? _nameError;
  bool _busy = false;

  /// 已创建但尚未成功切换到的公司（切换失败时保留，用于重试，避免重复创建）
  Company? _createdCompany;

  @override
  void initState() {
    super.initState();
    for (final controller in [_projectName, _companyName, _companySlug]) {
      controller.addListener(_onTextChanged);
    }
  }

  @override
  void dispose() {
    for (final controller in [_projectName, _companyName, _companySlug]) {
      controller.removeListener(_onTextChanged);
      controller.dispose();
    }
    super.dispose();
  }

  void _onTextChanged() {
    if (!mounted) return;
    setState(() {
      _nameError = null;
      _error = null;
    });
  }

  bool get _isDirty =>
      _projectName.text.trim().isNotEmpty ||
      _companyName.text.trim().isNotEmpty ||
      _companySlug.text.trim().isNotEmpty;

  void _switchMode(WorkspaceCreateMode mode) {
    if (mode == _mode) return;
    setState(() {
      _mode = mode;
      _error = null;
      _nameError = null;
    });
  }

  /// 对齐网页 `cleanSlug`：小写化并剔除 `a-z0-9_-` 之外的字符
  String _cleanSlug(String raw) {
    return raw
        .trim()
        .toLowerCase()
        .replaceAll(RegExp('[^a-z0-9_-]'), '')
        .trim();
  }

  Future<void> _submitProject() async {
    final name = _projectName.text.trim();
    if (_busy) return;
    if (name.isEmpty) {
      setState(() => _nameError = '请输入项目名称');
      return;
    }
    final company = context.authStateRead.currentCompany;
    if (company == null) {
      setState(() => _error = '未检测到有效企业所属，请先创建或加入公司');
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
      _nameError = null;
    });
    final auth = context.authStateRead;
    final userId = auth.currentUser?.id;
    final router = GoRouter.maybeOf(context);
    final navigator = Navigator.of(context);
    try {
      final created = await ProjectsRepository(auth.api)
          .createProject(name: name, companyId: company.id);
      if (!mounted) return;
      if (auth.currentUser?.id == userId && auth.currentCompany?.id == company.id) {
        await auth.refreshProjects();
      }
      if (!mounted) return;
      if (userId == null || !auth.selectCreatedProject(created, userId: userId, companyId: company.id)) {
        _projectName.clear();
        setState(() {
          _busy = false;
          _error = '项目已创建，请切回原工作区查看。';
        });
        return;
      }
      showAppToast(context, '项目「${created.name}」已创建', type: ToastType.success);
      if (router != null) {
        router.replace('/projects/${created.id}');
      } else {
        navigator.pushReplacement(MaterialPageRoute<void>(
          builder: (_) => ProjectOverviewScreen(projectId: created.id),
        ));
      }
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = projectErrorMessage(error);
      });
    }
  }

  Future<void> _submitCompany() async {
    final name = _companyName.text.trim();
    final customSlug = _companySlug.text.trim();
    final slug = customSlug.isEmpty
        ? 'team-${DateTime.now().microsecondsSinceEpoch.toRadixString(36)}'
        : _cleanSlug(customSlug);
    if (_busy) return;
    if (name.isEmpty) {
      setState(() => _nameError = '请输入公司名称');
      return;
    }
    if (slug.isEmpty) {
      setState(() => _error = '请输入有效的英文标识，或留空自动生成');
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
      _nameError = null;
    });
    final auth = context.authStateRead;
    try {
      final created = await ProjectsRepository(auth.api).createCompany(
        name: name,
        slug: slug,
        policyPreset: _policyPreset,
      );
      // 公司已经创建成功，后续只是切换工作区；失败不能当成创建失败让用户重试创建
      final activated = await _activateCompany(created);
      if (!mounted) return;
      if (activated) {
        setState(() {
          _busy = false;
          _createdCompany = null;
        });
        showAppToast(
          context,
          '公司「${created.name}」已创建',
          type: ToastType.success,
        );
        // 切换公司会刷新路由，maybePop 不再生效，直接回到工作台
        _backToWork();
      } else {
        setState(() {
          _busy = false;
          _createdCompany = created;
          _error = '公司「${created.name}」已创建，但切换失败：项目列表未能加载'
              '可点下方「重试切换」，无需重新创建公司';
        });
      }
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = projectErrorMessage(error);
      });
    }
  }

  /// 切换到新建公司；失败时 AuthState 已回滚到原公司，这里只返回结果。
  Future<bool> _activateCompany(Company company) async {
    final auth = context.authStateRead;
    if (auth.currentCompany?.id == company.id) return true;
    final switched = await auth.selectCompany(company);
    // 并发加载时 selectCompany 可能因序号被覆盖返回 false，但目标公司已成为当前公司
    return switched || auth.currentCompany?.id == company.id;
  }

  /// 切换失败后的恢复入口：只重试切换已创建的公司，不重复 POST /companies
  Future<void> _retrySwitch() async {
    final company = _createdCompany;
    if (company == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final activated = await _activateCompany(company);
    if (!mounted) return;
    if (activated) {
      setState(() {
        _busy = false;
        _createdCompany = null;
      });
      showAppToast(
        context,
        '已切换到公司「${company.name}」',
        type: ToastType.success,
      );
      // 切换公司会刷新路由，maybePop 不再生效，直接回到工作台
      _backToWork();
    } else {
      setState(() {
        _busy = false;
        _error = '仍无法切换到公司「${company.name}」，请检查网络后重试。公司已创建，无需重新创建。';
      });
    }
  }

  /// 切换公司会刷新路由，maybePop 不再生效：有路由时直接回工作台，否则按普通页面返回
  void _backToWork() {
    final router = GoRouter.maybeOf(context);
    if (router != null) {
      router.go('/work');
    } else {
      Navigator.of(context).maybePop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final isProject = _mode == WorkspaceCreateMode.project;
    return AppScaffold(
      title: isProject ? '新建项目' : '创建新公司',
      isDirty: _isDirty && !_busy,
      body: ListView(
        padding: const EdgeInsets.fromLTRB(
          AppSpacing.xl,
          AppSpacing.lg,
          AppSpacing.xl,
          AppSpacing.xxxl,
        ),
        children: [
          AppSegmentedControl<WorkspaceCreateMode>(
            segments: const {
              WorkspaceCreateMode.project: '新建项目',
              WorkspaceCreateMode.company: '创建公司',
            },
            selectedValue: _mode,
            onValueChanged: _switchMode,
          ),
          const SizedBox(height: AppSpacing.lg),
          if (_error != null) ...[
            InfoBanner(
              message: _error!,
              tone: InfoBannerTone.danger,
              icon: 'alert',
            ),
            const SizedBox(height: AppSpacing.md),
          ],
          if (_createdCompany != null) ...[
            // 公司已创建成功，只差切换到新工作区；入口常驻，避免用户重复创建
            AppButton(
              label: '重试切换到「${_createdCompany!.name}」',
              variant: AppButtonVariant.secondary,
              size: AppButtonSize.lg,
              isFullWidth: true,
              icon: const AppIcon('refresh', size: 18),
              onPressed: _busy ? null : _retrySwitch,
            ),
            const SizedBox(height: AppSpacing.md),
          ],
          if (isProject) ..._buildProjectForm() else ..._buildCompanyForm(),
        ],
      ),
    );
  }

  List<Widget> _buildProjectForm() {
    return [
      AppTextField(
        controller: _projectName,
        label: '项目名称',
        placeholder: '输入项目全名',
        prefix: const AppIcon('folder', size: 18),
        errorText: _nameError,
        textInputAction: TextInputAction.done,
        onSubmitted: (_) => _submitProject(),
      ),
      const SizedBox(height: AppSpacing.sm),
      const Text(
        '清晰易识别的项目名称，如「智能客服 2.0」',
        style: TextStyle(fontSize: 12, color: AppColors.textTertiary),
      ),
      const SizedBox(height: AppSpacing.xxl),
      AppButton(
        label: _busy ? '正在创建…' : '立即创建项目',
        size: AppButtonSize.lg,
        isFullWidth: true,
        isLoading: _busy,
        onPressed: _busy ? null : _submitProject,
      ),
    ];
  }

  List<Widget> _buildCompanyForm() {
    return [
      AppTextField(
        controller: _companyName,
        label: '公司 / 组织全称',
        placeholder: '例如「未来科技实业有限公司」',
        prefix: const AppIcon('team', size: 18),
        errorText: _nameError,
      ),
      const SizedBox(height: AppSpacing.lg),
      AppTextField(
        controller: _companySlug,
        label: '英文标识（选填）',
        placeholder: '留空将自动生成',
        prefix: const AppIcon('lock', size: 18),
      ),
      const SizedBox(height: AppSpacing.sm),
      const Text(
        '小写字母、数字与中划线，用于独立域名与数据隔离',
        style: TextStyle(fontSize: 12, color: AppColors.textTertiary),
      ),
      const SizedBox(height: AppSpacing.lg),
      _buildPolicyPicker(),
      const SizedBox(height: AppSpacing.xxl),
      AppButton(
        label: _busy ? '正在初始化公司…' : '确认创建公司',
        size: AppButtonSize.lg,
        isFullWidth: true,
        isLoading: _busy,
        onPressed: _busy || _createdCompany != null ? null : _submitCompany,
      ),
    ];
  }

  Widget _buildPolicyPicker() {
    final isDark = isDarkMode(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Padding(
          padding: EdgeInsets.only(left: 4, bottom: 8),
          child: Text(
            '安全策略预设',
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w500,
              color: AppColors.textSecondary,
            ),
          ),
        ),
        InkWell(
          onTap: _busy ? null : _pickPolicy,
          borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
          child: Container(
            padding: const EdgeInsets.symmetric(
              horizontal: AppSpacing.md,
              vertical: AppSpacing.md,
            ),
            decoration: BoxDecoration(
              color: isDark ? AppColors.darkSurfaceVariant : AppColors.surface,
              borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
              border: Border.all(
                color: isDark ? AppColors.darkBorder : AppColors.border,
              ),
            ),
            child: Row(
              children: [
                const AppIcon('shield', size: 18),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    _policyLabel(_policyPreset),
                    style: TextStyle(
                      fontSize: 14,
                      color: isDark
                          ? AppColors.darkTextPrimary
                          : AppColors.textPrimary,
                    ),
                  ),
                ),
                const AppIcon('chevron-down', size: 18),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Future<void> _pickPolicy() async {
    await showAppActionSheet(
      context: context,
      title: '安全策略预设',
      actions: [
        AppActionSheetItem(
          label: _policyLabel('enterprise_strict'),
          onPressed: () => setState(() => _policyPreset = 'enterprise_strict'),
        ),
        AppActionSheetItem(
          label: _policyLabel('startup_flexible'),
          onPressed: () => setState(() => _policyPreset = 'startup_flexible'),
        ),
      ],
      cancelLabel: '取消',
    );
  }

  String _policyLabel(String value) {
    return value == 'startup_flexible'
        ? '创业敏捷模式（灵活扁平协作）'
        : '企业合规严格模式（强制人轴与逐级汇报）';
  }
}
