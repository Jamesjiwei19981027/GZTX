import 'package:flutter/material.dart';

/// 统一渲染为 Apple Cupertino (iOS) 风格，Android 与 iOS 保持一致的苹果设计样式。
bool isCupertinoPlatform(BuildContext context) {
  return true;
}

/// 判断当前是否处于深色模式
bool isDarkMode(BuildContext context) {
  return Theme.of(context).brightness == Brightness.dark;
}
