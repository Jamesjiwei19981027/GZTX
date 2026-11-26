import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worktodo_app/features/projects/widgets/project_onboarding.dart';
import 'support/projects_test_harness.dart';

void main() {
  testWidgets('企业引导按管理员的已保存配置展示四个真实入口', (tester) async {
    final harness = ProjectsTestHarness();
    final auth = await harness.bootstrap();
    harness.helper
        .whenGet('/projects/11/onboarding', {'is_company_admin': true});
    harness.helper.whenGet('/companies/1/smtp', {'configured': true});
    harness.helper
        .whenGet('/companies/1/llm', {'configured': true, 'enabled': true});
    harness.helper.whenGet('/companies/1/integrations', {
      'items': [
        {'provider': 'dingtalk', 'has_credentials': true},
      ]
    });
    harness.helper.whenGet('/push/status', {'enabled': true});
    final opened = <String>[];
    await harness.pumpScreen(
        tester,
        Scaffold(
            body: ListView(children: [
          ProjectOnboarding(
            api: auth.api,
            projectId: 11,
            companyId: 1,
            userId: 11,
            hasTask: false,
            hasTeammate: false,
            canInvite: true,
            isAdmin: false,
            onSkipped: () {},
            onOpen: (path) async => opened.add(path),
          ),
        ])));
    expect(find.text('玩转项目 6 步 · 1/6'), findsOneWidget);
    for (final entry in const {
      '企业邮件': '/me/admin/notify-channels',
      'AI 模型': '/me/admin/llm',
      '钉钉等组织同步': '/me/admin/org-sso',
      '推送设置': '/me/admin/push-certs',
    }.entries) {
      await tester.ensureVisible(find.text('6. 配置企业服务'));
      await tester.tap(find.text('6. 配置企业服务'));
      await tester.pumpAndSettle();
      expect(find.text('已配置'), findsNWidgets(3));
      expect(find.text('推送服务已启用'), findsOneWidget);
      await tester.tap(find.text(entry.key));
      await tester.pumpAndSettle();
      expect(opened.last, entry.value);
    }
  });

  testWidgets('非管理员看到说明且不读取管理配置', (tester) async {
    final harness = ProjectsTestHarness();
    final auth = await harness.bootstrap();
    harness.helper
        .whenGet('/projects/11/onboarding', {'is_company_admin': false});
    await harness.pumpScreen(
        tester,
        Scaffold(
            body: ListView(children: [
          ProjectOnboarding(
            api: auth.api,
            projectId: 11,
            companyId: 1,
            userId: 11,
            hasTask: false,
            hasTeammate: false,
            canInvite: false,
            isAdmin: true,
            onSkipped: () {},
            onOpen: (_) async {},
          ),
        ])));
    expect(find.text('由企业管理员完成'), findsOneWidget);
    expect(
        harness.helper.history.any((r) =>
            r.url.path.endsWith('/smtp') ||
            r.url.path.endsWith('/llm') ||
            r.url.path.endsWith('/integrations') ||
            r.url.path.endsWith('/push/status')),
        isFalse);
    expect(
        tester
            .widget<ListTile>(find.widgetWithText(ListTile, '6. 配置企业服务'))
            .onTap,
        isNull);
  });
}
