'use client';

import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import { useFocusTrap } from '@/lib/useFocusTrap';
import { haptic } from '@/lib/haptics';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  titleId: string;
  headerExtra?: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
  hideCloseButton?: boolean;
  closeLabel?: string;
  /** 是否允许通过点击遮罩、按 Escape 或下滑把手关闭，默认 true */
  dismissible?: boolean;
  trapActive?: boolean;
  disableEscape?: boolean;
  bodyClassName?: string;
  zIndexClass?: string;
  children: React.ReactNode;
}

const DISMISS_DISTANCE = 88;
const DISMISS_VELOCITY = 0.55;
const EXIT_DURATION_MS = 180;

/**
 * 统一底部抽屉（移动端贴底弹出 + 顶部把手下滑关闭；桌面端居中圆角弹窗）
 */
export function BottomSheet({
  open,
  onClose,
  title,
  titleId,
  headerExtra,
  footer,
  maxWidthClass = 'max-w-lg md:max-w-xl',
  hideCloseButton = false,
  closeLabel = '关闭弹窗',
  dismissible = true,
  trapActive = true,
  disableEscape = false,
  bodyClassName = 'px-5 py-4 space-y-5',
  zIndexClass = 'z-50',
  children,
}: BottomSheetProps) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  const sheetRef = useRef<HTMLDivElement>(null);
  const dragStartYRef = useRef<number | null>(null);
  const dragStartTimeRef = useRef<number>(0);
  const dragOffsetRef = useRef<number>(0);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(
    () => () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    },
    [],
  );

  useBodyScrollLock(open);
  useFocusTrap(open && trapActive, sheetRef);

  // 控制挂载与退场过渡：初始 open=false 时保持 null；open true->false 时播放退场动画
  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      if (sheetRef.current) {
        sheetRef.current.style.transition = '';
        sheetRef.current.style.transform = '';
      }
      return;
    }

    if (!rendered) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setRendered(false);
      setClosing(false);
      return;
    }

    setClosing(true);
    const timer = setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, EXIT_DURATION_MS);
    return () => clearTimeout(timer);
  }, [open, rendered]);

  useEffect(() => {
    if (!open || !dismissible || disableEscape) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, dismissible, disableEscape]);

  function resetSheetTransform(animated: boolean) {
    const el = sheetRef.current;
    if (!el) return;
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    el.style.transition = animated ? 'transform 0.2s cubic-bezier(0.32, 0.72, 0, 1)' : '';
    el.style.transform = '';
    if (animated) {
      resetTimerRef.current = setTimeout(() => {
        if (sheetRef.current) sheetRef.current.style.transition = '';
        resetTimerRef.current = null;
      }, 210);
    }
  }

  function handleHandlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!dismissible) return;
    // 桌面端宽屏鼠标点击标题栏选字时不启动抽屉拖拽
    if (
      e.pointerType === 'mouse' &&
      (e.button !== 0 || (typeof window !== 'undefined' && window.innerWidth >= 768))
    ) {
      return;
    }
    // 点击关闭按钮或交互元素时不启动拖拽
    if ((e.target as HTMLElement)?.closest('button, a, input, select, textarea')) return;
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    dragStartYRef.current = e.clientY;
    dragStartTimeRef.current = Date.now();
    dragOffsetRef.current = 0;
    if (sheetRef.current) sheetRef.current.style.transition = 'none';
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function handleHandlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (dragStartYRef.current === null) return;
    const rawDelta = e.clientY - dragStartYRef.current;
    const offset = rawDelta > 0 ? rawDelta : rawDelta * 0.12;
    dragOffsetRef.current = offset;
    if (sheetRef.current) {
      sheetRef.current.style.transform = `translateY(${offset}px)`;
    }
  }

  function finishDrag() {
    if (dragStartYRef.current === null) return;
    const delta = dragOffsetRef.current;
    const elapsed = Math.max(1, Date.now() - dragStartTimeRef.current);
    const velocity = delta / elapsed;

    dragStartYRef.current = null;
    dragOffsetRef.current = 0;

    if (delta > DISMISS_DISTANCE || (delta > 36 && velocity > DISMISS_VELOCITY)) {
      haptic('light');
      // 先平滑复位位移，避免父组件拦截 onClose（如弹出未保存确认框）时抽屉停在半空
      resetSheetTransform(true);
      onCloseRef.current();
    } else {
      resetSheetTransform(true);
    }
  }

  if (!rendered) return null;

  return (
    <div className={`fixed inset-0 ${zIndexClass} flex items-end md:items-center justify-center`}>
      <div
        className={`absolute inset-0 bg-slate-950/50 backdrop-blur-[2px] transition-opacity duration-200 ${
          closing ? 'opacity-0' : 'opacity-100 animate-fade-in'
        }`}
        onClick={dismissible ? onClose : undefined}
      />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`relative w-full ${maxWidthClass} bg-[#fdfcfa] rounded-t-[28px] md:rounded-3xl max-h-[92dvh] md:max-h-[88dvh] flex flex-col shadow-2xl border border-slate-200/70 outline-none ${
          closing ? 'animate-sheet-down md:opacity-0' : 'animate-sheet-up md:animate-pop-in'
        }`}
      >
        {/* 顶部拖拽把手与标题栏 */}
        <div
          className={`shrink-0 border-b border-slate-100/90 ${
            dismissible
              ? 'md:cursor-default cursor-grab active:cursor-grabbing touch-none select-none'
              : ''
          }`}
          onPointerDown={handleHandlePointerDown}
          onPointerMove={handleHandlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
        >
          {dismissible && (
            <div className="mx-auto mt-2.5 mb-0.5 h-1.5 w-10 rounded-full bg-slate-300/90 md:hidden" />
          )}
          <div
            className={`flex items-center justify-between gap-2 px-5 pb-3 ${
              dismissible ? 'pt-2.5 md:pt-4' : 'pt-4'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <h2
                id={titleId}
                className="text-lg font-medium text-slate-900 tracking-tight truncate"
              >
                {title}
              </h2>
              {headerExtra}
            </div>
            {!hideCloseButton && (
              <button
                type="button"
                onClick={onClose}
                aria-label={closeLabel}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-100/80 hover:bg-slate-200/80 text-slate-500 transition active:scale-95 cursor-pointer"
              >
                <X size={20} />
              </button>
            )}
          </div>
        </div>

        {/* 内容滚动区 */}
        <div className={`flex-1 overflow-y-auto overscroll-contain ${bodyClassName}`}>
          {children}
        </div>

        {/* 底部操作栏 */}
        {footer && (
          <div className="shrink-0 border-t border-slate-100 bg-white/95 backdrop-blur px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] rounded-b-none md:rounded-b-3xl">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
