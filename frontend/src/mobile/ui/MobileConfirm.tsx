import React from 'react';
import { AppIcon } from './AppIcon';

export interface MobileConfirmProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  destructive?: boolean;
  loading?: boolean;
}

export const MobileConfirm: React.FC<MobileConfirmProps> = ({
  isOpen,
  title,
  message,
  confirmLabel = '确认',
  cancelLabel = '取消',
  onConfirm,
  onCancel,
  destructive = false,
  loading = false,
}) => {
  if (!isOpen) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-desc"
      className="fixed inset-0 z-[60] flex items-center justify-center p-6 select-none"
    >
      {/* 遮罩 */}
      <div
        className="fixed inset-0 bg-black/38 dark:bg-black/65 backdrop-blur-[2px] transition-opacity"
        onClick={loading ? undefined : onCancel}
        aria-hidden="true"
      />

      {/* 对话框主体（经典 Apple iOS 毛玻璃 Alert 样式） */}
      <div className="relative z-10 w-full max-w-[290px] bg-white/92 dark:bg-[#2c2c2e]/94 backdrop-blur-2xl rounded-[14px] shadow-[0_18px_48px_rgba(0,0,0,0.22)] overflow-hidden flex flex-col items-center text-center animate-in fade-in zoom-in-95 duration-150">
        <div className="px-5 pt-5 pb-4">
          <h3
            id="confirm-title"
            className="text-[17px] font-semibold text-on-surface mb-1.5 leading-snug"
          >
            {title}
          </h3>
          <p
            id="confirm-desc"
            className="text-[13px] text-on-surface-variant leading-relaxed"
          >
            {message}
          </p>
        </div>

        <div className="w-full grid grid-cols-2 border-t border-outline-variant">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="min-h-[44px] font-normal text-[16px] text-primary border-r border-outline-variant active:bg-black/[0.06] dark:active:bg-white/[0.08] transition-colors cursor-pointer disabled:opacity-50"
          >
            {cancelLabel}
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`min-h-[44px] font-semibold text-[16px] flex items-center justify-center gap-1.5 cursor-pointer active:bg-black/[0.06] dark:active:bg-white/[0.08] transition-colors ${
              destructive ? 'text-error' : 'text-primary'
            } disabled:opacity-50`}
          >
            {loading ? (
              <span className="inline-block h-4 w-4 rounded-full border-2 border-current/30 border-t-current animate-spin" />
            ) : null}
            <span>{confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
