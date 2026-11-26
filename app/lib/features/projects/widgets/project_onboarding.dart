import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../core/api/api_client.dart';
import '../../../core/errors/app_error.dart';
import '../../../design/design.dart';
import '../../evidence/models/evidence_models.dart' show evidenceStatusLabel;
import '../../me/data/me_models.dart' show MeIntegration;
import 'project_widgets.dart';

const _enterpriseServices = [
  ('企业邮件', '/me/admin/notify-channels', 'smtp'),
  ('AI 模型', '/me/admin/llm', 'llm'),
  ('钉钉等组织同步', '/me/admin/org-sso', 'org'),
  ('推送设置', '/me/admin/push-certs', 'push'),
];

class ProjectOnboarding extends StatefulWidget {
  const ProjectOnboarding({
    super.key,
    required this.api,
    required this.projectId,
    required this.companyId,
    required this.userId,
    required this.hasTask,
    required this.hasTeammate,
    required this.canInvite,
    required this.isAdmin,
    required this.onOpen,
    required this.onSkipped,
  });

  final ApiClient api;
  final int projectId;
  final int? companyId;
  final int? userId;
  final bool? hasTask;
  final bool hasTeammate;
  final bool canInvite;
  final bool isAdmin;
  final Future<void> Function(String path) onOpen;
  final VoidCallback onSkipped;

  @override
  State<ProjectOnboarding> createState() => _ProjectOnboardingState();
}

class _ProjectOnboardingState extends State<ProjectOnboarding> {
  bool? _collapsed;
  bool get _isCollapsed =>
      _collapsed ?? (widget.hasTask == true && widget.hasTeammate);
  bool _skipped = false;
  bool _preferenceChanged = false;
  Map<String, bool?> _facts = {};
  String? _error;
  int _epoch = 0;

  int get id => widget.projectId;
  String get _preference =>
      'projectGuide.${widget.userId}.${widget.companyId}.$id';
  @override
  void initState() {
    super.initState();
    _restore();
    _refresh();
  }

  Future<void> _restore() async {
    final prefs = await SharedPreferences.getInstance();
    if (!mounted || _preferenceChanged) return;
    setState(() {
      _skipped = prefs.getBool('$_preference.skipped') ?? false;
      _collapsed = prefs.getBool('$_preference.collapsed');
    });
  }

  Future<void> _toggle({bool? skipped, bool? collapsed}) async {
    final key = _preference;
    _preferenceChanged = true;
    setState(() {
      _skipped = skipped ?? _skipped;
      _collapsed = collapsed ?? _collapsed;
    });
    if (skipped == true) widget.onSkipped();
    final prefs = await SharedPreferences.getInstance();
    if (skipped != null) await prefs.setBool('$key.skipped', skipped);
    if (collapsed != null) await prefs.setBool('$key.collapsed', collapsed);
  }

  Future<dynamic> _optional(String path, {Map<String, String>? query}) async {
    try {
      return await widget.api.get(path, query: query);
    } catch (_) {
      return null;
    }
  }

  Iterable<Map>? _items(dynamic value, String key) {
    final list = value is Map ? value[key] : value;
    return list is List ? list.whereType<Map>() : null;
  }

  Iterable<Map> _activeNodes(Iterable<Map> nodes) sync* {
    for (final node in nodes) {
      if (node['is_deleted'] == true) continue;
      yield node;
      yield* _activeNodes(_items(node, 'children') ?? const []);
    }
  }

  bool? _hasAxisDelegation(dynamic tree) {
    final roots = _items(tree, 'nodes');
    if (roots == null) return null;
    var people = 0;
    for (final node in _activeNodes(roots)) {
      if (node['node_type_key'] == 'person') {
        if (++people > 1) return true;
      } else if (node['node_type_key'] != null) {
        return true;
      }
    }
    return false;
  }

  Future<Map<String, bool?>> _legacyFacts() async {
    final results = await Future.wait([
      _optional('/projects/$id/tree', query: {'format': 'nested'}),
      _optional('/projects/$id/llm-wiki'),
      _optional('/projects/$id/agent-reports'),
      _optional('/projects/$id/personal-knowledge'),
      _optional('/projects/$id/knowledge-space'),
    ]);
    final wikiPages = _items(results[1], 'pages')?.isNotEmpty;
    final wikiDrafts = _items(results[1], 'drafts')?.isNotEmpty;
    final notes = _items(results[3], 'entries')?.isNotEmpty;
    final projectPages = _items(results[4], 'pages')?.isNotEmpty;
    final knowledge = [wikiPages, wikiDrafts, notes, projectPages];
    return {
      'has_axis_delegation': _hasAxisDelegation(results[0]),
      'has_adopted_evidence':
          _items(results[1], 'materials')?.any((m) => m['status'] == 'adopted'),
      'has_published_report': _items(results[2], 'items')?.any((m) =>
          const {'submitted', 'aggregated', 'published'}.contains(m['status'])),
      'has_knowledge': knowledge.contains(true)
          ? true
          : knowledge.contains(null)
              ? null
              : false,
    };
  }

  Future<Map<String, bool?>> _serviceFacts(int companyId) async {
    final responses = await Future.wait([
      _optional('/companies/$companyId/smtp'),
      _optional('/companies/$companyId/llm'),
      _optional('/companies/$companyId/integrations'),
      _optional('/push/status'),
    ]);
    final smtp = responses[0];
    final llm = responses[1];
    final integrations = _items(responses[2], 'items');
    final push = responses[3];
    return {
      'smtp': smtp is Map && smtp['configured'] is bool
          ? smtp['configured'] as bool
          : null,
      'llm': llm is Map && llm['configured'] is bool && llm['enabled'] is bool
          ? llm['configured'] == true && llm['enabled'] == true
          : null,
      'org': integrations
          ?.map((row) => MeIntegration.fromJson(row.cast<String, dynamic>()))
          .any((item) => item.supportsOrgSync && item.isConfigured),
      'push': push is Map && push['enabled'] is bool
          ? push['enabled'] as bool
          : null,
    };
  }

  Future<void> _openServices() async {
    final path = await showAppBottomSheet<String>(
      context: context,
      title: '配置企业服务',
      builder: (ctx) => Material(
          type: MaterialType.transparency,
          child: ListView(
            shrinkWrap: true,
            children: [
              for (final service in _enterpriseServices)
                ListTile(
                  title: Text(service.$1),
                  subtitle: Text(switch (_facts[service.$3]) {
                    true => service.$3 == 'push' ? '推送服务已启用' : '已配置',
                    false => '尚未启用或配置',
                    null => '配置状态待确认',
                  }),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.pop(ctx, service.$2),
                ),
            ],
          )),
    );
    if (path != null && mounted) await widget.onOpen(path);
  }

  Future<void> _refresh() async {
    final epoch = ++_epoch;
    final facts = <String, bool?>{};
    String? error;
    try {
      final data = await widget.api.get('/projects/$id/onboarding');
      if (data is! Map) throw const FormatException();
      for (final entry in data.entries) {
        if (entry.value is bool) {
          facts[entry.key.toString()] = entry.value as bool;
        }
      }
    } on ApiException catch (e) {
      if (e.statusCode == 404) {
        facts.addAll(await _legacyFacts());
      } else {
        error = '进度暂未同步';
      }
    } catch (_) {
      error = '进度暂未同步';
    }
    final canConfigureCompany = facts['is_company_admin'] ?? widget.isAdmin;
    if (canConfigureCompany && widget.companyId != null) {
      final services = await _serviceFacts(widget.companyId!);
      facts.addAll(services);
      facts['enterprise'] = services.containsValue(false)
          ? false
          : services.containsValue(null)
              ? null
              : true;
    }
    if (!mounted || epoch != _epoch) return;
    setState(() {
      _facts = facts;
      _error = error;
    });
  }

  Future<void> _openMaterials() async {
    final catalog = _optional('/projects/$id/llm-wiki');
    final path = await showAppBottomSheet<String>(
      context: context,
      title: '材料提交与审核',
      builder: (ctx) => ListView(shrinkWrap: true, children: [
        ListTile(
            leading: const Icon(Icons.add),
            title: const Text('提交新材料'),
            onTap: () => Navigator.pop(ctx, '/evidence/submit?projectId=$id')),
        FutureBuilder<dynamic>(
            future: catalog,
            builder: (ctx, snapshot) {
              if (snapshot.connectionState == ConnectionState.done &&
                  !snapshot.hasData) {
                return const ListTile(title: Text('已有材料暂时无法加载，请稍后重试'));
              }
              if (!snapshot.hasData) return const Center(child: AppLoading());
              final materials = _items(snapshot.data, 'materials') ?? const [];
              return Column(children: [
                if (materials.isEmpty)
                  const ListTile(title: Text('项目暂无可查看的材料')),
                for (final material in materials.where((m) => m['id'] is num))
                  ListTile(
                      title: Text(_materialTitle(material)),
                      subtitle: Text(
                          evidenceStatusLabel(material['status'] as String?)),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () => Navigator.pop(ctx,
                          '/evidence/package/${material['id']}?projectId=$id')),
              ]);
            }),
      ]),
    );
    if (path != null && mounted) await widget.onOpen(path);
  }

  String _materialTitle(Map material) {
    final title = material['title']?.toString().trim() ?? '';
    return title.isEmpty || RegExp(r'^材料\s*#\d+$').hasMatch(title)
        ? '项目材料'
        : title;
  }

  @override
  Widget build(BuildContext context) {
    if (_skipped) {
      return Align(
        alignment: Alignment.centerLeft,
        child: TextButton(
          onPressed: () => _toggle(skipped: false, collapsed: false),
          child: const Text('查看项目引导'),
        ),
      );
    }
    final admin = _facts['is_company_admin'] ?? widget.isAdmin;
    final report = _facts['has_published_report'];
    final knowledge = _facts['has_knowledge'];
    final steps = <(String, bool?, String?, String?)>[
      (
        '建第一条待办',
        _facts['has_task'] ?? widget.hasTask,
        '/work/task-edit?projectId=$id',
        null
      ),
      (
        '邀请第一位同事',
        _facts['has_teammate'] ?? widget.hasTeammate,
        widget.canInvite ? '/projects/$id/invite' : '/projects/$id/team',
        widget.canInvite ? null : '查看项目成员'
      ),
      (
        '人轴安排分工',
        _facts['has_axis_delegation'],
        '/axis?projectId=$id&overview=true',
        null
      ),
      (
        '交材料并完成审核',
        _facts['has_adopted_evidence'],
        '/evidence/submit?projectId=$id',
        null
      ),
      (
        '试一次周报与知识沉淀',
        report == true && knowledge == true
            ? true
            : report == null || knowledge == null
                ? null
                : false,
        report == true ? '/knowledge' : '/reports/create?projectId=$id',
        report == true ? '记录项目知识' : '写一份周报'
      ),
      (
        '配置企业服务',
        _facts['enterprise'],
        admin ? '/me/admin/notify-channels' : null,
        admin
            ? '已配置 ${_enterpriseServices.where((service) => _facts[service.$3] == true).length}/4 项服务'
            : '由企业管理员完成'
      ),
    ];
    final done = steps.where((step) => step.$2 == true).length;
    return SectionCard(
      child: Material(
        type: MaterialType.transparency,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          InkWell(
            onTap: () => _toggle(collapsed: !_isCollapsed),
            child: Row(children: [
              Expanded(
                  child: Text('玩转项目 6 步 · $done/6',
                      style: Theme.of(context).textTheme.titleMedium)),
              Icon(_isCollapsed ? Icons.expand_more : Icons.expand_less),
            ]),
          ),
          if (!_isCollapsed) ...[
            if (_error != null)
              TextButton(onPressed: _refresh, child: Text('$_error，点此重试')),
            for (var index = 0; index < steps.length; index++)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                leading: Icon(
                    steps[index].$2 == true
                        ? Icons.check_circle
                        : steps[index].$2 == null
                            ? Icons.more_horiz
                            : Icons.radio_button_unchecked,
                    size: 19,
                    color: steps[index].$2 == true ? AppColors.success : null),
                title: Text('${index + 1}. ${steps[index].$1}'),
                subtitle:
                    steps[index].$4 == null ? null : Text(steps[index].$4!),
                trailing: steps[index].$3 == null
                    ? null
                    : const Icon(Icons.chevron_right),
                onTap: steps[index].$3 == null
                    ? null
                    : index == 3
                        ? _openMaterials
                        : index == 5
                            ? _openServices
                            : () => widget.onOpen(steps[index].$3!),
              ),
            TextButton(
                onPressed: () => _toggle(skipped: true),
                child: const Text('跳过引导')),
          ],
        ]),
      ),
    );
  }
}
