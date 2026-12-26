'use client';

import React, { useEffect, useRef } from 'react';
import { BottomSheet } from './BottomSheet';

interface CopyFallbackModalProps {
  text: string | null;
  onClose: () => void;
}

// 微信/HTTP 环境下自动复制可能失败，兜底展示可长按选择的文本
export function CopyFallbackModal({ text, onClose }: CopyFallbackModalProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const open = text !== null;

  useEffect(() => {
    if (text === null) return;
    textareaRef.current?.focus();
    textareaRef.current?.select();
  }, [text]);

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="复制战报"
      titleId="copy-fallback-title"
      closeLabel="关闭"
      zIndexClass="z-[70]"
      maxWidthClass="max-w-md"
      bodyClassName="px-5 py-4 space-y-3"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 w-full rounded-2xl bg-slate-900 text-sm font-medium text-white active:scale-[0.98] transition cursor-pointer"
        >
          关闭
        </button>
      }
    >
      <p className="text-sm text-slate-600">自动复制失败，请长按下方文本选择复制：</p>
      <textarea
        ref={textareaRef}
        readOnly
        value={text ?? ''}
        rows={9}
        className="w-full resize-none rounded-2xl border border-slate-200 bg-slate-50 p-3 text-base text-slate-700 focus:outline-none focus:ring-2 focus:ring-amber-400"
      />
    </BottomSheet>
  );
}
