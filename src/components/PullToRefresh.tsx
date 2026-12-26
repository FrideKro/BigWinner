'use client';

import React, { useRef, useState } from 'react';
import { ArrowDown, RefreshCw } from 'lucide-react';
import { haptic } from '@/lib/haptics';

interface PullToRefreshProps {
  onRefresh: () => Promise<unknown> | void;
  disabled?: boolean;
  children: React.ReactNode;
}

const THRESHOLD = 54;
const MAX_PULL = 84;
const HOLD_HEIGHT = 48;

function hasScrolledAncestor(target: EventTarget | null): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node.scrollTop > 0) return true;
    node = node.parentElement;
  }
  return false;
}

/**
 * 移动端（PWA 独立模式）下拉刷新手势容器
 * 横向滑动与向上滚动时自动让步；拖拽跟手期间无动画延迟
 */
export function PullToRefresh({ onRefresh, disabled = false, children }: PullToRefreshProps) {
  const [pullHeight, setPullHeight] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const crossedRef = useRef(false);
  const pullHeightRef = useRef(0);

  function resetTracking() {
    startXRef.current = null;
    startYRef.current = null;
    crossedRef.current = false;
    setDragging(false);
  }

  function handleTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (disabled || refreshing || e.touches.length !== 1) return;
    if (typeof window !== 'undefined' && window.scrollY > 0) return;
    if (typeof document !== 'undefined' && document.body.style.overflow === 'hidden') return;
    if (hasScrolledAncestor(e.target)) return;

    startXRef.current = e.touches[0].clientX;
    startYRef.current = e.touches[0].clientY;
    crossedRef.current = false;
  }

  function handleTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    if (startXRef.current === null || startYRef.current === null || refreshing) return;
    const dx = e.touches[0].clientX - startXRef.current;
    const dy = e.touches[0].clientY - startYRef.current;

    // 向上滚动页面或横向拖动明显时立即放弃本轮跟踪，防止滚动中途回滑误触发
    if (
      dy < -6 ||
      (typeof window !== 'undefined' && window.scrollY > 0) ||
      (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8)
    ) {
      resetTracking();
      if (pullHeightRef.current > 0) {
        pullHeightRef.current = 0;
        setPullHeight(0);
      }
      return;
    }

    if (dy <= 6) {
      if (pullHeightRef.current > 0) {
        pullHeightRef.current = 0;
        setPullHeight(0);
      }
      return;
    }

    if (!dragging) setDragging(true);
    const damped = Math.min(MAX_PULL, (dy - 6) * 0.42);
    pullHeightRef.current = damped;
    setPullHeight(damped);

    if (damped >= THRESHOLD && !crossedRef.current) {
      crossedRef.current = true;
      haptic('light');
    } else if (damped < THRESHOLD && crossedRef.current) {
      crossedRef.current = false;
    }
  }

  async function handleTouchEnd() {
    if (startYRef.current === null || refreshing) return;
    const reached = pullHeightRef.current >= THRESHOLD;
    resetTracking();

    if (!reached) {
      pullHeightRef.current = 0;
      setPullHeight(0);
      return;
    }

    setRefreshing(true);
    pullHeightRef.current = HOLD_HEIGHT;
    setPullHeight(HOLD_HEIGHT);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
      pullHeightRef.current = 0;
      setPullHeight(0);
    }
  }

  const ready = pullHeight >= THRESHOLD;
  const visible = pullHeight > 8 || refreshing;

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={() => void handleTouchEnd()}
      onTouchCancel={() => {
        resetTracking();
        if (!refreshing) {
          pullHeightRef.current = 0;
          setPullHeight(0);
        }
      }}
      className="relative"
    >
      {/* 顶部黑金刷新指示胶囊：拖拽跟手期间关闭 height 过渡以消除延迟 */}
      <div
        aria-live="polite"
        className={`flex items-center justify-center overflow-hidden ${
          dragging ? '' : 'transition-[height] duration-200 ease-out'
        }`}
        style={{ height: `${pullHeight}px` }}
      >
        {visible && (
          <div className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-slate-900 text-amber-300 text-xs font-medium shadow-float">
            {refreshing ? (
              <>
                <RefreshCw size={13} className="animate-spin text-amber-400" />
                <span>刷新中…</span>
              </>
            ) : (
              <>
                <ArrowDown
                  size={13}
                  className={`transition-transform duration-150 ${
                    ready ? 'rotate-180 text-amber-400' : 'text-amber-200/80'
                  }`}
                />
                <span>{ready ? '松开立即刷新' : '下拉刷新'}</span>
              </>
            )}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
