import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../core/models/project.dart';
import '../../../design/design.dart';
import '../data/knowledge_repository.dart';
import '../data/voice_input.dart';
import '../models/knowledge_models.dart';
import '../widgets/entry_editor_sheet.dart';

typedef _Note = ({Project? project, PersonalKnowledgeEntry entry});

/// 汇集当前企业内本人可访问的笔记。未指定项目的个人记录保存在此账号的本机空间。
class AllPersonalKnowledgeView extends StatefulWidget {
  const AllPersonalKnowledgeView(
      {super.key,
      required this.repository,
      required this.userId,
      required this.companyId,
      required this.projects,
      required this.recorder,
      required this.transcriber});
  final KnowledgeRepository repository;
  final int userId;
  final int companyId;
  final List<Project> projects;
  final VoiceRecorder recorder;
  final VoiceTranscriber transcriber;

  @override
  State<AllPersonalKnowledgeView> createState() =>
      _AllPersonalKnowledgeViewState();
}

class _AllPersonalKnowledgeViewState extends State<AllPersonalKnowledgeView> {
  String get _key => 'personal_notes_${widget.userId}_${widget.companyId}';
  final _search = TextEditingController();
  List<_Note> _notes = [];
  List<String> _unavailable = [];
  bool _loading = true;
  int _revision = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  List<Map<String, dynamic>> _local(SharedPreferences prefs) =>
      (jsonDecode(prefs.getString(_key) ?? '[]') as List)
          .cast<Map<String, dynamic>>();

  Future<void> _load() async {
    final revision = ++_revision;
    final notes = <_Note>[];
    final missed = <String>[];
    try {
      final prefs = await SharedPreferences.getInstance();
      for (final row in _local(prefs)) {
        notes.add((project: null, entry: PersonalKnowledgeEntry.fromJson(row)));
      }
    } catch (_) {
      missed.add('本机笔记');
    }
    if (!mounted || revision != _revision) return;
    await Future.wait(widget.projects.map((project) async {
      try {
        final space = await widget.repository.loadPersonalSpace(project.id);
        notes.addAll(
            space.entries.map((entry) => (project: project, entry: entry)));
      } catch (_) {
        missed.add(project.name);
      }
    }));
    notes.sort(
        (a, b) => (b.entry.updatedAt ?? '').compareTo(a.entry.updatedAt ?? ''));
    if (mounted && revision == _revision) {
      setState(() {
        _notes = notes;
        _unavailable = missed;
        _loading = false;
      });
    }
  }

  Future<void> _edit([_Note? note]) async {
    final id = note?.entry.id;
    final project = note?.project;
    try {
      await showAppBottomSheet<void>(
          context: context,
          builder: (_) => EntryEditorSheet(
                entry: note?.entry,
                companyId: widget.companyId,
                projectId: project?.id ?? 0,
                recorder: widget.recorder,
                transcriber: widget.transcriber,
                onAsk: project == null || id == null
                    ? null
                    : () => context.pushNamed('knowledge-chat',
                            queryParameters: {
                              'noteId': '$id',
                              'projectId': '${project.id}'
                            }),
                onSubmit: (title, body, tags) async {
                  try {
                    if (project != null && id != null) {
                      await widget.repository.updateEntry(project.id, id,
                          title: title, bodyText: body, tags: tags);
                    } else {
                      final prefs = await SharedPreferences.getInstance();
                      final rows = _local(prefs)
                        ..removeWhere((r) => r['id'] == id);
                      rows.add({
                        'id': id ?? DateTime.now().microsecondsSinceEpoch,
                        'title': title,
                        'body_text': body,
                        'tags': tags,
                        'updated_at': DateTime.now().toUtc().toIso8601String()
                      });
                      if (!await prefs.setString(_key, jsonEncode(rows))) {
                        return false;
                      }
                    }
                    return true;
                  } catch (_) {
                    return false;
                  }
                },
                onDelete: id == null
                    ? null
                    : () async {
                        try {
                          if (project != null) {
                            await widget.repository.deleteEntry(project.id, id);
                          } else {
                            final prefs = await SharedPreferences.getInstance();
                            final rows = _local(prefs)
                              ..removeWhere((r) => r['id'] == id);
                            return prefs.setString(_key, jsonEncode(rows));
                          }
                          return true;
                        } catch (_) {
                          return false;
                        }
                      },
              ));
    } finally {
      if (mounted) await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final query = _search.text.trim().toLowerCase();
    final visible = _notes.where((n) => [
          n.entry.title,
          n.entry.bodyText,
          ...n.entry.tags
        ].join(' ').toLowerCase().contains(query));
    return RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          AppButton(
              label: '记一条',
              onPressed: widget.userId > 0 ? () => _edit() : null),
          const SizedBox(height: 6),
          const Text('在这里新建的个人笔记保存在本机。各项目中的笔记也会汇集于此。'),
          const SizedBox(height: 12),
          AppTextField(
              controller: _search,
              label: '搜索我的知识',
              onChanged: (_) => setState(() {})),
          if (_loading) const LinearProgressIndicator(),
          if (_unavailable.isNotEmpty)
            ListTile(
                title: Text('部分笔记读取失败：${_unavailable.join('、')}'),
                trailing:
                    TextButton(onPressed: _load, child: const Text('重试'))),
          if (!_loading && visible.isEmpty)
            ListTile(title: Text(query.isEmpty ? '记下第一条工作积累' : '没有找到匹配的笔记')),
          for (final n in visible)
            ListTile(
                title: Text(n.entry.title),
                subtitle: Text(n.project?.name ?? '本机笔记'),
                onTap: () => _edit(n)),
        ]));
  }
}
