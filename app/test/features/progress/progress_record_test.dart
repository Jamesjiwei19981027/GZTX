import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:worktodo_app/core/auth/auth_state.dart';
import 'package:worktodo_app/design/design.dart';
import 'package:worktodo_app/features/progress/progress_record_screen.dart';

import '../../helpers/mock_api_client.dart';

void main() {
  testWidgets('进展可同时分流，部分失败只重试未保存项', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final helper = MockApiClientHelper();
    helper.whenGet('/users/me', {'id': 11, 'username': '同事'});
    helper.whenGet('/companies/mine', {
      'items': [
        {'id': 3, 'name': '公司'}
      ]
    });
    helper.whenGet('/projects', {
      'items': [
        {'id': 7, 'company_id': 3, 'name': '客户交付'}
      ]
    });
    final auth = AuthState(apiClient: helper.buildClient());
    await auth.bootstrap();
    final router = GoRouter(initialLocation: '/work/progress-record', routes: [
      GoRoute(
          path: '/work',
          builder: (context, state) => const Scaffold(body: Text('工作首页')),
          routes: [
            GoRoute(
                path: 'progress-record',
                builder: (context, state) => const ProgressRecordScreen(projectId: 7)),
          ]),
    ]);
    await tester.pumpWidget(ChangeNotifierProvider<AuthState>.value(
        value: auth, child: MaterialApp.router(routerConfig: router)));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(EditableText), '验收通过\n\n保留原段落');
    await tester.tap(find.text('个人知识'));
    await tester.pump();
    const draft = '/projects/7/agent-reports/note-draft';
    const notes = '/projects/7/personal-knowledge/entries';
    helper.whenPost(draft, {'id': 31});
    helper.whenPost(notes, {'code': 500, 'message': '暂时无法保存'}, statusCode: 500);
    await tester.ensureVisible(find.text('保存进展'));
    await tester.tap(find.text('保存进展'));
    await tester.pumpAndSettle();
    expect(find.text('已保存'), findsOneWidget);
    expect(find.textContaining('暂时无法保存'), findsOneWidget);
    helper.whenPost(notes, {'id': 22});
    await tester.tap(find.text('重试未保存项'));
    await tester.pumpAndSettle();
    expect(find.text('工作首页'), findsOneWidget);
    final drafts = helper.history.where((r) => r.url.path.endsWith(draft));
    final entries = helper.history.where((r) => r.url.path.endsWith(notes));
    expect(drafts.length, 1);
    expect(entries.length, 2);
    expect(entries.last.body['body_text'], '验收通过\n\n保留原段落');
    resetToastForTesting();
    await tester.pumpWidget(const SizedBox.shrink());
    router.dispose();
  });
}
