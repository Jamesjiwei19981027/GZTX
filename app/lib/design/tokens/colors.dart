import 'package:flutter/material.dart';

/// Apple HIG 设计规范色彩系统（Android、iOS 与 Web 三端统一苹果风格）
class AppColors {
  AppColors._();

  // Apple System Blue 主色与辅助色（与 Web Apple HIG 对齐）
  static const Color primary = Color(0xFF007AFF);
  static const Color primaryHover = Color(0xFF0066D6);
  static const Color primaryLight = Color(0xFFE5F1FF);
  static const Color onPrimary = Colors.white;

  // Apple System Green
  static const Color success = Color(0xFF34C759);
  static const Color successLight = Color(0xFFE5F8EA);

  // Apple System Orange
  static const Color warning = Color(0xFFFF9500);
  static const Color warningLight = Color(0xFFFFF2DF);

  // Apple System Red
  static const Color danger = Color(0xFFFF3B30);
  static const Color dangerLight = Color(0xFFFFE5E5);

  // Apple System Light 中性色（浅灰分组底 + 纯白浮卡 + 极细半透明分隔线）
  static const Color background = Color(0xFFF2F2F7);
  static const Color surface = Colors.white;
  static const Color surfaceVariant = Color(0xFFE5E5EA);
  static const Color border = Color(0x1F3C3C43);
  static const Color borderStrong = Color(0x2E3C3C43);
  static const Color borderLight = Color(0x123C3C43);

  static const Color textPrimary = Color(0xFF1D1D1F);
  static const Color textSecondary = Color(0xFF6E6E73);
  static const Color textTertiary = Color(0xFF8E8E93);
  static const Color textDisabled = Color(0xFFC7C7CC);

  // Apple System Dark 中性色（纯黑深底 + 炭黑分组卡 + Apple 暗蓝）
  static const Color darkDeepest = Color(0xFF000000);
  static const Color darkBackground = Color(0xFF000000);
  static const Color darkSurface = Color(0xFF1C1C1E);
  static const Color darkSurfaceVariant = Color(0xFF2C2C2E);
  static const Color darkBorder = Color(0x47545458);

  static const Color darkTextPrimary = Color(0xFFF5F5F7);
  static const Color darkTextSecondary = Color(0xFF98989D);
  static const Color darkTextTertiary = Color(0xFF8E8E93);
  static const Color darkPrimary = Color(0xFF0A84FF);
  static const Color darkOnPrimary = Colors.white;
  static const Color darkPrimaryLight = Color(0xFF1A2F4D);
  static const Color darkSuccess = Color(0xFF30D158);
  static const Color darkWarning = Color(0xFFFF9F0A);
  static const Color darkDanger = Color(0xFFFF453A);

  // 提示条底色 / 文字色（错误提示、范围说明等）。浅色值直接用会在深色模式下出现刺眼的浅色块。
  static const Color infoContainer = primaryLight;
  static const Color darkInfoContainer = Color(0xFF1A2F4D);
  static const Color darkOnInfoContainer = darkPrimary;
  static const Color darkDangerContainer = Color(0xFF3D1A1A);

  static Color dangerContainerOf(bool isDark) =>
      isDark ? darkDangerContainer : dangerLight;
  static Color onDangerContainerOf(bool isDark) =>
      isDark ? dangerLight : danger;
  static Color infoContainerOf(bool isDark) =>
      isDark ? darkInfoContainer : infoContainer;
  static Color onInfoContainerOf(bool isDark) =>
      isDark ? darkOnInfoContainer : primary;

  static Color textSecondaryOf(bool isDark) =>
      isDark ? darkTextSecondary : textSecondary;
  static Color textTertiaryOf(bool isDark) =>
      isDark ? darkTextTertiary : textTertiary;
}
