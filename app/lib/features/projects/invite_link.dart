/// 邀请链接与深链接地址构造
///
/// 网页真源：`frontend/src/utils/invite.ts`
/// - 网页分享链接：`{origin}/?invite={token}`（大小写不敏感，token 需 URL 编码）
/// - 原生 App 内部路由：`/projects/invite/accept?token={token}`
///
/// 正式域名与 iOS Universal Links / 安卓 App Links 的系统级注册由 T10 统一配置，
/// 这里只提供链接构造与路由地址，便于 T10 在链接入口处直接复用。
library;

/// 邀请链接基地址，可用 `--dart-define=INVITE_LINK_BASE=https://...` 覆盖
const String kInviteLinkBase = String.fromEnvironment(
  'INVITE_LINK_BASE',
  defaultValue: 'worktodo://invite/',
);

/// 分享给同事的邀请链接（接受方点开后进入网页版或原生深链接）
String buildInviteLink(String token) {
  if (Uri.parse(kInviteLinkBase).scheme == 'worktodo') {
    return Uri(scheme: 'worktodo', host: 'invite', pathSegments: [token])
        .toString();
  }
  final base =
      kInviteLinkBase.endsWith('/') ? kInviteLinkBase : '$kInviteLinkBase/';
  return Uri.parse(base).replace(
    queryParameters: {'invite': token},
  ).toString();
}

/// 原生 App 内接受邀请的页面地址
String inviteAcceptLocation(String token) {
  return Uri(
    path: '/projects/invite/accept',
    queryParameters: {'token': token},
  ).toString();
}

final RegExp _inviteTokenPattern = RegExp(r'^[A-Za-z0-9_-]{16,256}$');
bool isValidInviteToken(String token) => _inviteTokenPattern.hasMatch(token);

/// 从手动输入中识别裸邀请凭证、网页邀请与原生深链接。
String? parseInviteInput(String input) {
  final value = input.trim();
  if (isValidInviteToken(value)) return value;
  final uri = Uri.tryParse(value);
  if (uri == null) return null;
  if (uri.scheme == 'worktodo' && uri.host == 'invite' &&
      uri.pathSegments.length == 1 && isValidInviteToken(uri.pathSegments.single)) {
    return uri.pathSegments.single;
  }
  if ((uri.scheme == 'https' || uri.scheme == 'http') && uri.host.isNotEmpty) {
    return readInviteTokenFromQuery(uri.queryParameters) ??
        readInviteTokenFromQuery(Uri.tryParse(uri.fragment)?.queryParameters ?? const {});
  }
  return null;
}

/// 从深链接查询参数中取出邀请令牌（`?invite=` 或 `?token=`）
String? readInviteTokenFromQuery(Map<String, String> query) {
  for (final key in const ['token', 'invite']) {
    final value = query.entries.where((entry) => entry.key.toLowerCase() == key).firstOrNull?.value.trim();
    if (value != null && value.isNotEmpty && isValidInviteToken(value)) {
      return value;
    }
  }
  return null;
}

/// 待消费的邀请令牌暂存器（供 worktodo:// 等外部链接进入后在未登录注册流程使用）
class PendingInviteHolder {
  PendingInviteHolder._();
  static String? _token;
  static String? get token => _token;
  static void set(String? val) {
    if (val != null && isValidInviteToken(val)) {
      _token = val;
    } else if (val == null) {
      _token = null;
    }
  }
  static void clear() {
    _token = null;
  }
}
