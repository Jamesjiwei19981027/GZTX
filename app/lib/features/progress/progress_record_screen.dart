import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/auth/auth_provider.dart';
import '../../core/errors/app_error.dart';
import '../../core/media/native_voice_recorder.dart';
import '../../core/media/system_media.dart';
import '../../design/design.dart';
import '../axis/data/axis_api.dart';
import '../evidence/data/evidence_api.dart';
import '../evidence/models/evidence_models.dart';
import '../knowledge/data/voice_input.dart';
import '../reports/services/report_draft_store.dart';

enum _Target {
  report('汇报草稿'),
  evidence('证据材料'),
  knowledge('个人知识');

  const _Target(this.label);
  final String label;
}

class ProgressRecordScreen extends StatefulWidget {
  const ProgressRecordScreen({super.key, this.projectId});
  final int? projectId;
  @override
  State<ProgressRecordScreen> createState() => _ProgressRecordScreenState();
}

class _ProgressRecordScreenState extends State<ProgressRecordScreen> {
  final _body = TextEditingController();
  final _recorder = NativeKnowledgeRecorder();
  late final ApiVoiceTranscriber _transcriber;
  final _targets = {_Target.report};
  final _saved = <_Target>{};
  final _attachments = <UploadedEvidenceFile>[];
  Map<int, String> _nodes = {};
  int? _project;
  int? _node;
  bool _initialized = false;
  bool _busy = false;
  bool _nodesLoading = false;
  String? _error;
  String? _nodeError;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_initialized) return;
    _initialized = true;
    final auth = context.authStateRead;
    _transcriber = ApiVoiceTranscriber(api: auth.api);
    final requested = widget.projectId ?? auth.currentProject?.id;
    if (auth.projects.any((p) => p.id == requested)) _project = requested;
  }

  @override
  void dispose() {
    _body.dispose();
    _transcriber.dispose();
    unawaited(_recorder.dispose());
    super.dispose();
  }

  Future<void> _loadNodes() async {
    final pid = _project;
    if (pid == null) return;
    setState(() {
      _nodeError = null;
      _nodesLoading = true;
    });
    try {
      final tree = await AxisApi(context.apiClient).fetchProjectTree(pid);
      final options = <int, String>{};
      void visit(List nodes) {
        for (final n in nodes.whereType<Map>()) {
          final id = int.tryParse(n['id'].toString());
          if (id != null && n['node_type_key'] != 'person') {
            options[id] = n['title']?.toString() ?? '未命名事项';
          }
          if (n['children'] is List) visit(n['children']);
        }
      }

      visit(tree);
      if (mounted && pid == _project) setState(() => _nodes = options);
    } catch (_) {
      if (mounted && pid == _project) setState(() => _nodeError = '事项读取失败，请重试');
    } finally {
      if (mounted && pid == _project) setState(() => _nodesLoading = false);
    }
  }

  Future<void> _pickFile() async {
    if (_busy || _project == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final auth = context.authStateRead;
    try {
      final picked = await SystemMedia.pickFile();
      if (picked == null || !mounted) return;
      final uploaded = await EvidenceApi(auth.api).uploadFile(
          companyId: auth.currentCompany!.id,
          projectId: _project!,
          file: PickedAttachment(
              name: picked.name,
              bytes: picked.bytes,
              mimeType: picked.mimeType));
      if (mounted) setState(() => _attachments.add(uploaded));
    } catch (_) {
      if (mounted) setState(() => _error = '未能添加附件，请检查连接后重试');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _voice() async {
    if (_busy || _project == null) return;
    final company = context.authStateRead.currentCompany?.id ?? 0;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (_recorder.isRecording) {
        final recording = await _recorder.stop();
        if (recording == null || !mounted) return;
        final text = await _transcriber.transcribe(
            recording: recording, companyId: company, projectId: _project!);
        if (mounted) {
          _body.text =
              [_body.text.trim(), text].where((s) => s.isNotEmpty).join('\n');
        }
      } else {
        await _recorder.start();
      }
    } on VoiceInputException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = '语音转写失败，可重试或直接输入');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _submit() async {
    final auth = context.authStateRead;
    final pid = _project;
    final uid = auth.currentUser?.id;
    if (_busy || uid == null || pid == null || _targets.isEmpty) return;
    final ids = _attachments.map((f) => f.fileId).toList();
    final text = _body.text.trim().isEmpty
        ? _attachments.map((f) => f.name).join('、')
        : _body.text.trim();
    if (text.isEmpty ||
        (_targets.contains(_Target.evidence) && !_nodes.containsKey(_node))) {
      setState(() => _error = text.isEmpty ? '请写下进展或添加附件' : '请选择材料所属事项');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final errors = <String>[];
    for (final target in _targets.difference(_saved)) {
      if (!mounted) return;
      try {
        switch (target) {
          case _Target.report:
            try {
              await auth.api.post('/projects/$pid/agent-reports/note-draft',
                  body: {'text': text, 'file_ids': ids});
            } on ApiException catch (e) {
              if (e.statusCode != 404 || ids.isNotEmpty) rethrow;
              if (!await ReportDraftStore()
                  .appendProgress(userId: uid, projectId: pid, text: text)) {
                throw StateError('草稿保存失败');
              }
            }
          case _Target.evidence:
            await EvidenceApi(auth.api).submitEvidence(
                nodeId: _node!,
                summary: text,
                evidenceKind: inferEvidenceKind(
                    _attachments.map((f) => f.toRef()).toList()),
                fileIds: ids);
          case _Target.knowledge:
            final title = text.split('\n').first;
            await auth.api
                .post('/projects/$pid/personal-knowledge/entries', body: {
              'title': String.fromCharCodes(title.runes.take(60)),
              'body_text': text,
              'tags': [],
              'file_ids': ids
            });
        }
        _saved.add(target);
      } catch (e) {
        errors.add(
            '${target.label}：${e is AppException ? e.message : '保存失败，请重试'}');
      }
    }
    if (!mounted) return;
    setState(() {
      _busy = false;
      _error = errors.isEmpty ? null : errors.join('\n');
    });
    if (errors.isEmpty) {
      showAppToast(context, '已保存到${_saved.map((s) => s.label).join('、')}');
      if (context.canPop()) {
        context.pop(true);
      } else {
        context.go('/work');
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.authState;
    final editing = !_busy && _saved.isEmpty;
    return AppScaffold(
        title: '记录进展',
        body: ListView(padding: const EdgeInsets.all(16), children: [
          DropdownButtonFormField<int>(
              initialValue: _project,
              isExpanded: true,
              decoration: const InputDecoration(labelText: '归属项目'),
              items: [
                for (final p in auth.projects)
                  DropdownMenuItem(value: p.id, child: Text(p.name))
              ],
              onChanged:
                  !editing || _recorder.isRecording || _attachments.isNotEmpty
                      ? null
                      : (pid) {
                          setState(() {
                            _project = pid;
                            _node = null;
                            _nodes = {};
                            _nodeError = null;
                            _nodesLoading = false;
                          });
                          if (_targets.contains(_Target.evidence)) _loadNodes();
                        }),
          const SizedBox(height: 16),
          AppTextField(
              controller: _body,
              label: '本次进展',
              placeholder: '写下完成了什么、遇到什么问题',
              minLines: 3,
              maxLines: 8,
              enabled: editing),
          Wrap(children: [
            TextButton.icon(
                onPressed: editing && _project != null ? _voice : null,
                icon: const Icon(Icons.mic_outlined),
                label: Text(_recorder.isRecording ? '结束并转文字' : '语音输入')),
            TextButton.icon(
                onPressed: editing &&
                        _project != null &&
                        !_recorder.isRecording &&
                        _attachments.length < 20
                    ? _pickFile
                    : null,
                icon: const Icon(Icons.attach_file),
                label: const Text('添加附件')),
          ]),
          for (final file in _attachments)
            ListTile(
                title: Text(file.name),
                trailing: IconButton(
                    tooltip: '移除附件',
                    onPressed: editing
                        ? () => setState(() => _attachments.remove(file))
                        : null,
                    icon: const Icon(Icons.close))),
          const Text('保存到', style: TextStyle(fontWeight: FontWeight.bold)),
          for (final t in _Target.values)
            CheckboxListTile(
                title: Text(t.label),
                subtitle: _saved.contains(t) ? const Text('已保存') : null,
                value: _targets.contains(t),
                onChanged: !editing
                    ? null
                    : (v) {
                        setState(() {
                          if (v == true) {
                            _targets.add(t);
                          } else {
                            _targets.remove(t);
                          }
                        });
                        if (v == true && t == _Target.evidence) _loadNodes();
                      }),
          if (_targets.contains(_Target.evidence)) ...[
            if (_nodesLoading) const LinearProgressIndicator(),
            if (_nodeError != null)
              TextButton(onPressed: _loadNodes, child: Text(_nodeError!)),
            DropdownButtonFormField<int>(
                key: ValueKey(_project),
                initialValue: _node,
                isExpanded: true,
                decoration: const InputDecoration(labelText: '材料所属事项'),
                items: _nodes.entries
                    .map((e) =>
                        DropdownMenuItem(value: e.key, child: Text(e.value)))
                    .toList(),
                onChanged: editing ? (id) => setState(() => _node = id) : null),
            if (_project != null &&
                _nodes.isEmpty &&
                !_nodesLoading &&
                _nodeError == null)
              const Text('请先在人轴中创建事项'),
          ],
          if (_error != null)
            Text(_error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error)),
          const SizedBox(height: 20),
          AppButton(
              label: _saved.isEmpty ? '保存进展' : '重试未保存项',
              isLoading: _busy,
              onPressed: !_busy &&
                      !_recorder.isRecording &&
                      _targets.isNotEmpty &&
                      _project != null
                  ? _submit
                  : null),
        ]));
  }
}
