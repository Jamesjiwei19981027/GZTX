import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worktodo_app/features/axis/screens/axis_progress_screen.dart';

import 'axis_test_harness.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  Future<void> pumpProgress(
      WidgetTester tester, AxisTestHarness harness) async {
    tester.view.physicalSize = const Size(430, 1200);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(harness.wrap(AxisProgressScreen(
      nodeId: 102,
      api: harness.api,
    )));
    await tester.pumpAndSettle();
  }

  testWidgets('进度页显示百分比、状态与进度记录时间轴', (tester) async {
    final harness = await AxisTestHarness.create();
    await pumpProgress(tester, harness);

    expect(find.text('进度与记录'), findsOneWidget);
    expect(find.text('70%'), findsOneWidget);
    expect(find.text('进行中'), findsOneWidget);
    expect(find.textContaining('状态变更 · 70%'), findsOneWidget);
    expect(find.textContaining('进度更新 · 40%'), findsOneWidget);
    expect(find.textContaining('补齐员工端原型'), findsOneWidget);
  });

  testWidgets('有权限的事项可直接提交结构化进展，待审核时保留正式进度', (tester) async {
    final harness = await AxisTestHarness.create(isPm: true);
    harness.helper
        .whenGet('/nodes/201/progress', AxisTestHarness.progressPayload());
    harness.helper.whenPost(
        '/nodes/201/evidence', {'package_id': 8, 'status': 'pending'});
    await tester.pumpWidget(harness.wrap(AxisProgressScreen(
      nodeId: 201,
      projectId: AxisTestHarness.projectId,
      api: harness.api,
    )));
    await tester.pumpAndSettle();
    await tester.tap(find.text('更新节点进度'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '原型已送验');
    await tester.tap(find.text('提交进展'));
    await tester.pumpAndSettle();
    final request = harness.helper.history.lastWhere((r) => r.method == 'POST');
    expect(request.url.path, '/api/v1/nodes/201/evidence');
    expect(request.body['summary_text'], '原型已送验');
    expect(
        request.body['structured'], {'percent': 70, 'status': 'in_progress'});
    await tester.pump(const Duration(seconds: 3));
    expect(find.text('70%'), findsOneWidget);
  });

  testWidgets('进度接口失败时显示中文原因与重试', (tester) async {
    final harness = await AxisTestHarness.create();
    harness.helper.whenGet(
      '/nodes/102/progress',
      AxisTestHarness.errorBody(500, '进度服务暂不可用'),
      statusCode: 500,
    );
    await pumpProgress(tester, harness);

    expect(find.text('无法加载进度'), findsOneWidget);
    expect(find.text('进度服务暂不可用'), findsOneWidget);
    expect(find.text('重试'), findsOneWidget);
  });
}
