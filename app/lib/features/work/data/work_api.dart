/// T02 工作 Tab 接口封装。
///
/// 路径与查询参数严格对齐后端 `app/api/v1/tasks.py`、`shell.py` 与
/// `projects.py`；所有时间字段收发均为 UTC ISO 串。
library;

import 'package:clock/clock.dart';
import '../../../core/api/api_client.dart';
import 'work_models.dart';

class WorkApi {
  WorkApi(this._client);

  final ApiClient _client;

  /// 时间轴统计用的本地时区偏移（分钟，东八区为 480）。
  static int get timezoneOffsetMinutes => clock.now().timeZoneOffset.inMinutes;

  Future<WorkTaskPage> listTasks({
    int page = 1,
    int pageSize = 100,
    String? search,
  }) async {
    final data = await _client.get('/tasks', query: {
      'page': '$page',
      'page_size': '$pageSize',
      if (search != null && search.trim().isNotEmpty) 'search': search.trim(),
    });
    return WorkTaskPage.fromJson(_asMap(data));
  }

  /// 循环拉取所有分页，直到获取完整任务集。
  Future<List<WorkTask>> listAllTasks({
    String? search,
    int pageSize = 100,
  }) async {
    final all = <WorkTask>[];
    var page = 1;
    while (true) {
      final res =
          await listTasks(page: page, pageSize: pageSize, search: search);
      all.addAll(res.items);
      if (all.length >= res.total ||
          res.items.isEmpty ||
          page >= res.totalPages) {
        break;
      }
      page++;
    }
    return all;
  }

  Future<WorkTask> getTask(int id) async {
    final data = await _client.get('/tasks/$id');
    return WorkTask.fromJson(_asMap(data));
  }

  Future<WorkTask> createTask(Map<String, dynamic> body) async {
    final data = await _client.post('/tasks', body: body);
    return WorkTask.fromJson(_asMap(data));
  }

  Future<WorkTask> updateTask(int id, Map<String, dynamic> body) async {
    final data = await _client.put('/tasks/$id', body: body);
    return WorkTask.fromJson(_asMap(data));
  }

  /// 重复任务完成后，服务可能同时返回下一次任务。
  Future<WorkTask?> completeTask(int id) async {
    final data = await _client.patch('/tasks/$id/complete', body: const <String, dynamic>{});
    final next = _asMap(data)['next_instance'];
    return next is Map && next['id'] is num ? WorkTask.fromJson(_asMap(next)) : null;
  }

  Future<void> uncompleteTask(int id) async {
    await _client
        .patch('/tasks/$id/uncomplete', body: const <String, dynamic>{});
  }

  Future<void> deleteTask(int id) async {
    await _client.delete('/tasks/$id');
  }

  Future<WorkTaskPage> listTrash({int page = 1, int pageSize = 50}) async {
    final data = await _client.get('/tasks/trash', query: {
      'page': '$page',
      'page_size': '$pageSize',
    });
    return WorkTaskPage.fromJson(_asMap(data));
  }

  Future<WorkTask> restoreTask(int id) async {
    final data = await _client
        .post('/tasks/$id/restore', body: const <String, dynamic>{});
    return WorkTask.fromJson(_asMap(data));
  }

  Future<void> purgeTrash({int? taskId}) async {
    await _client
        .delete(taskId == null ? '/tasks/trash' : '/tasks/trash/$taskId');
  }

  Future<BatchTaskResult> batchComplete(List<int> ids) async {
    final data =
        await _client.patch('/tasks/batch/complete', body: {'task_ids': ids});
    return BatchTaskResult.fromJson(_asMap(data), 'completed');
  }

  Future<BatchTaskResult> batchReschedule(List<int> ids, String dueDate) async {
    final data = await _client.patch('/tasks/batch/reschedule', body: {
      'task_ids': ids,
      'due_date': dueDate,
      'tz_offset_minutes': timezoneOffsetMinutes,
    });
    return BatchTaskResult.fromJson(_asMap(data), 'updated');
  }

  Future<BatchTaskResult> batchDelete(List<int> ids) async {
    final data = await _client.delete('/tasks/batch', body: {'task_ids': ids});
    return BatchTaskResult.fromJson(_asMap(data), 'deleted');
  }

  Future<List<TaskCategory>> listCategories() async {
    final data = await _client.get('/categories');
    return _asList(data)
        .map((e) => TaskCategory.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  Future<TaskTag> createTag(String name) async {
    final data = await _client.post('/tags', body: {'name': name});
    return TaskTag.fromJson(_asMap(data));
  }

  Future<List<TaskTag>> listTags() async {
    final data = await _client.get('/tags');
    return _asList(data)
        .map((e) => TaskTag.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  Future<List<ScheduleChange>> scheduleHistory(int taskId) async {
    final data = await _client.get('/tasks/$taskId/schedule-history');
    final items = _asMap(data)['items'];
    if (items is! List) return const [];
    return items
        .whereType<Map>()
        .map((e) => ScheduleChange.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  Future<TaskExtractDraft> extractFromChat({
    required String chatText,
    int? companyId,
    int? projectId,
  }) async {
    final data = await _client.post('/tasks/extract-from-chat', body: {
      'chat_text': chatText,
      if (companyId != null) 'company_id': companyId,
      if (projectId != null) 'project_id': projectId,
    });
    final draft = _asMap(data)['draft'];
    return TaskExtractDraft.fromJson(_asMap(draft));
  }

  Future<TaskStatsSummary> stats(String period, {int? projectId}) async {
    final data = await _client.get('/tasks/stats',
        query: _statsQuery(period, projectId));
    return TaskStatsSummary.fromJson(_asMap(data));
  }

  Future<TaskTrend> trend(String period, {int? projectId}) async {
    final data = await _client.get('/tasks/stats/trend',
        query: _statsQuery(period, projectId));
    return TaskTrend.fromJson(_asMap(data));
  }

  Map<String, String> _statsQuery(String period, int? projectId) => {
        'period': period,
        'timezone_offset': '$timezoneOffsetMinutes',
        if (projectId != null && projectId > 0) 'project_id': '$projectId',
      };

  Future<List<ProjectMember>> projectMembers(int projectId) async {
    final data = await _client.get('/projects/$projectId/members');
    final items = _asMap(data)['items'];
    if (items is! List) return const [];
    return items
        .whereType<Map>()
        .map((e) => ProjectMember.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  /// 项目人树（仅取事项与里程碑做进度汇总）。
  Future<ProjectProgressSummary> projectProgress({
    required int projectId,
    required String projectName,
  }) async {
    final data = await _client
        .get('/projects/$projectId/tree', query: {'format': 'nested'});
    final nodes = _asMap(data)['nodes'];
    return ProjectProgressSummary.fromTree(
      projectId: projectId,
      projectName: projectName,
      nodes: nodes is List ? nodes : const [],
    );
  }
}

Map<String, dynamic> _asMap(dynamic value) {
  if (value is Map<String, dynamic>) return value;
  if (value is Map) return Map<String, dynamic>.from(value);
  return <String, dynamic>{};
}

List<dynamic> _asList(dynamic value) {
  if (value is List) return value;
  if (value is Map) {
    final items = value['items'];
    if (items is List) return items;
  }
  return const [];
}

/// 缺少成功编号表示旧服务只返回计数，需要重新读取任务列表。
class BatchTaskResult {
  const BatchTaskResult({
    required this.count,
    this.successIds,
    this.skippedIds = const {},
    this.skippedReadonly = 0,
  });

  final int count;
  final Set<int>? successIds;
  final Set<int> skippedIds;
  final int skippedReadonly;

  factory BatchTaskResult.fromJson(Map<String, dynamic> data, String action) {
    Set<int>? readIds(dynamic value) => value is List
        ? value.whereType<num>().map((id) => id.toInt()).toSet()
        : null;
    final skipped = readIds(data['skipped_task_ids']) ?? {};
    final succeeded = readIds(data['${action}_ids'])?.difference(skipped);
    return BatchTaskResult(
      count:
          succeeded?.length ?? (data['${action}_count'] as num?)?.toInt() ?? 0,
      successIds: succeeded,
      skippedIds: skipped,
      skippedReadonly: (data['skipped_readonly'] as num?)?.toInt() ?? 0,
    );
  }
}
