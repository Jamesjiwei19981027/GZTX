import React from 'react';
import { AppIcon } from './AppIcon';

export interface MobileTopBarProps {
  title?: string;
  subtitle?: string;
  onBack?: () => void;
  backLabel?: string;
  showBack?: boolean;
  rightAction?: React.ReactNode;
  className?: string;
}

export const MobileTopBar: React.FC<MobileTopBarProps> = ({
  title,
  subtitle,
  onBack,
  backLabel = '返回',
  showBack = Boolean(onBack),
  rightAction,
  className = '',
}) => {
  return (
    <header
      aria-label={title ? `页面标题：${title}` : undefined}
      className={`sticky top-0 z-30 w-full bg-white/85 dark:bg-[#1c1c1e]/88 backdrop-blur-xl backdrop-saturate-180 border-b border-outline-variant select-none ${className}`}
    >
      <div className="flex items-center justify-between min-h-[48px] px-2.5 gap-2 relative">
        {/* 左侧：iOS 蓝色返回按钮（无返回且无右侧多动作时自动平衡） */}
        {(showBack && onBack) ? (
          <div className="flex items-center shrink-0 z-10">
            <button
              type="button"
              onClick={onBack}
              aria-label={backLabel}
              className="mobile-touch-target flex items-center gap-0.5 text-primary font-normal text-[16px] -ml-1 active:opacity-55 cursor-pointer"
            >
              <AppIcon name="chevron-left" size={24} className="stroke-[2.4]" />
              <span className="truncate max-w-[80px]">{backLabel}</span>
            </button>
          </div>
        ) : !rightAction ? (
          <div className="w-10 shrink-0" />
        ) : null}

        {/* 标题：左侧有返回或无右侧动作时居中，窄屏右侧动作较多时左对齐避免重叠 */}
        {title && (
          <div
            className={`flex-1 min-w-0 flex flex-col justify-center ${
              showBack || !rightAction ? 'items-center text-center' : 'items-start text-left pl-1.5'
            }`}
          >
            <h1 className="text-[17px] font-semibold tracking-[-0.01em] text-on-surface truncate max-w-full leading-tight">
              {title}
            </h1>
            {subtitle && (
              <span className="text-[11px] text-on-surface-variant truncate max-w-full">
                {subtitle}
              </span>
            )}
          </div>
        )}

        {/* 右侧：动作按钮插槽 */}
        {rightAction ? (
          <div className="flex items-center justify-end shrink-0 gap-0.5 z-10">
            {rightAction}
          </div>
        ) : (
          <div className="w-10 shrink-0" />
        )}
      </div>
    </header>
  );
};
