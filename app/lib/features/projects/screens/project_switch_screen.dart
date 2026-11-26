/// 项目切换（含“全部项目”个人总览说明）
///
/// 网页真源：`frontend/src/mobile/features/projects/MobileProjectScreens.tsx`
/// 中的 `MobileProjectSwitchScreen`（07）。
library;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:worktodo_app/core/auth/auth_provider.dart';
import 'package:worktodo_app/core/models/company.dart';
import 'package:worktodo_app/core/models/project.dart';
import 'package:worktodo_app/design/design.dart';

import '../widgets/project_widgets.dart';

class ProjectSwitchScreen extends StatefulWidget {
  const ProjectSwitchScreen({super.key});

  @override
  State<ProjectSwitchScreen> createState() => _ProjectSwitchScreenState();
}

/// 项目数超过该值时显示搜索框，便于在上百个项目中快速定位。
const int projectSearchThreshold = 8;

class _ProjectSwitchScreenState extends State<ProjectSwitchScreen> {
  bool _refreshing = false;
  String _query = '';

  Future<void> _refresh() async {
    if (_refreshing) return;
    setState(() => _refreshing = true);
    final auth = context.authStateRead;
    final companiesOk = await auth.refreshCompanies();
    final ok = companiesOk && await auth.refreshProjects();
    if (!mounted) return;
    setState(() => _refreshing = false);
    if (!ok && auth.errorMessage != null) {
      showAppToast(
        context,
        auth.errorMessage!,
        type: ToastType.error,
      );
    }
  }

  void _selectProject(Project project) {
    final auth = context.authStateRead;
    // 先关闭当前路由，避免 AuthState 刷新路由匹配后再 pop 旧页面。
    if (context.canPop()) {
      context.pop();
    }
    auth.selectProject(project);
    showAppToast(context, '已切换到「${project.name}」', type: ToastType.success);
  }

  Future<void> _selectCompany() async {
    final auth = context.authStateRead;
    await showAppActionSheet(
      context: context,
      title: '切换公司',
      actions: [
        for (final company in auth.companies)
          AppActionSheetItem(
            label: company.name,
            onPressed: () async {
              final ok = await auth.selectCompany(company);
              if (!mounted) return;
              showAppToast(
                  context,
                  ok
                      ? '已切换到「${company.name}」'
                      : auth.errorMessage ?? '切换失败，请重试',
                  type: ok ? ToastType.success : ToastType.error);
            },
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.authState;
    final company = auth.currentCompany;
    final projects = auth.projects;
    final current = auth.currentProject;

    return AppScaffold(
      title: '切换工作区与项目',
      actions: [
        if (auth.companies.isNotEmpty)
          IconButton(
            tooltip: '切换公司',
            onPressed: _refreshing ? null : _selectCompany,
            icon: const AppIcon('team', size: 18),
          ),
        if (_refreshing)
          const Padding(
            padding: EdgeInsets.symmetric(horizontal: 12),
            child: Center(child: AppLoading(size: 18)),
          )
        else
          GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: _refresh,
            child: const Padding(
              padding: EdgeInsets.symmetric(horizontal: 12),
              child: AppIcon('refresh', size: 18),
            ),
          ),
      ],
      body: _buildBody(context, company, projects, current),
    );
  }

  Widget _buildBody(
    BuildContext context,
    Company? company,
    List<Project> projects,
    Project? current,
  ) {
    if (company == null) {
      return AppEmptyState(
        title: '尚未加入任何公司',
        description: '创建或加入公司工作区后，才能新建协同项目',
        icon: const AppIcon('folder', size: 18, color: AppColors.textTertiary),
        actionLabel: '创建新企业/团队公司',
        onAction: () => context.push('/projects/company/create'),
      );
    }

    if (projects.isEmpty) {
      return AppEmptyState(
        title: '当前工作区暂无项目',
        description: '新建项目后即可邀请同事一起推进任务',
        icon: const AppIcon('folder', size: 18, color: AppColors.textTertiary),
        actionLabel: '新建项目',
        onAction: () => context.pushNamed('project-create'),
      );
    }

    final keyword = _query.toLowerCase();
    final filtered = keyword.isEmpty
        ? projects
        : projects
            .where((p) => p.name.toLowerCase().contains(keyword))
            .toList();

    return ListView(
      padding:
          const EdgeInsets.only(top: AppSpacing.md, bottom: AppSpacing.xxl),
      children: [
        AppListSection(
          header: '全局视图',
          footer: '在全部项目中查看个人待办、日程与知识。查看人轴时请选择具体项目。',
          children: [
            AppListTile(
              leading: const AppIcon(
                'work',
                size: 18,
              ),
              title: '全部项目',
              subtitle: '个人跨项目待办与日历总览',
              showChevron: false,
              trailing: context.authState.allProjectsSelected
                  ? const AppIcon(
                      'check',
                    )
                  : const ProjectChip(label: '工作台'),
              onTap: () {
                context.authStateRead.selectAllProjects();
                context.goNamed('work-root');
              },
            ),
          ],
        ),
        if (projects.length > projectSearchThreshold)
          Padding(
            padding: const EdgeInsets.fromLTRB(
                AppSpacing.lg, AppSpacing.md, AppSpacing.lg, 0),
            child: AppTextField(
              placeholder: '搜索项目名称',
              prefix: const AppIcon('search', size: 18),
              textInputAction: TextInputAction.search,
              onChanged: (value) => setState(() => _query = value.trim()),
            ),
          ),
        AppListSection(
          header: '具体协同项目',
          footer:
              filtered.isEmpty ? '没有名称包含「$_query」的项目' : '当前企业：${company.name}',
          children: [
            for (final project in filtered)
              AppListTile(
                leading: _ProjectColorDot(color: project.color),
                title: project.name,
                subtitle: project.description ?? '项目协同工作区',
                showChevron: false,
                trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                  if (current?.id == project.id) const AppIcon('check', size: 18),
                  TextButton(
                    onPressed: () => context.push('/projects/${project.id}'),
                    child: const Text('详情'),
                  ),
                ]),
                onTap: () => _selectProject(project),
              ),
          ],
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: AppSpacing.lg),
          child: Column(
            children: [
              AppButton(
                label: '新建项目',
                variant: AppButtonVariant.secondary,
                isFullWidth: true,
                icon: const AppIcon('plus', size: 18),
                onPressed: () => context.pushNamed('project-create'),
              ),
              const SizedBox(height: AppSpacing.md),
              AppButton(
                label: '创建新企业/团队公司',
                variant: AppButtonVariant.secondary,
                size: AppButtonSize.sm,
                isFullWidth: true,
                icon: const AppIcon('folder', size: 18),
                onPressed: () => context.push('/projects/company/create'),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _ProjectColorDot extends StatelessWidget {
  const _ProjectColorDot({this.color});

  final String? color;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 12,
      height: 12,
      decoration: BoxDecoration(
        color: parseProjectColor(color),
        shape: BoxShape.circle,
      ),
    );
  }
}

/// 解析后端项目颜色（`#RRGGBB`），非法值回退品牌主色
Color parseProjectColor(String? value) {
  if (value == null) return AppColors.primary;
  var hex = value.trim().replaceFirst('#', '');
  if (hex.length == 3) {
    hex = hex.split('').map((char) => '$char$char').join();
  }
  if (hex.length != 6) return AppColors.primary;
  final parsed = int.tryParse(hex, radix: 16);
  if (parsed == null) return AppColors.primary;
  return Color(0xFF000000 | parsed);
}
