'use client';

import React from 'react';
import { haptic } from '@/lib/haptics';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ComponentType<{ size?: number; className?: string }>;
}

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  ariaLabel?: string;
  className?: string;
}

/**
 * 滑动胶囊分段切换器：白色悬浮滑块平滑位移动效 + 轻触觉反馈
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  ariaLabel,
  className = '',
}: SegmentedControlProps<T>) {
  const activeIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value),
  );
  const count = Math.max(1, options.length);

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`relative grid p-1 rounded-2xl bg-slate-200/75 border border-slate-200/60 ${className}`}
      style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
    >
      {/* 滑动白色胶囊指示器 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1 bottom-1 left-1 rounded-xl bg-white shadow-sm ring-1 ring-slate-900/5 transition-transform duration-200 ease-out"
        style={{
          width: `calc((100% - 0.5rem) / ${count})`,
          transform: `translateX(${activeIndex * 100}%)`,
        }}
      />

      {options.map((opt) => {
        const selected = opt.value === value;
        const Icon = opt.icon;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={selected}
            onClick={() => {
              if (!selected) {
                haptic('light');
                onChange(opt.value);
              }
            }}
            className={`relative z-10 flex items-center justify-center gap-1.5 rounded-xl font-medium transition-colors duration-150 cursor-pointer ${
              size === 'sm' ? 'min-h-9 text-sm py-1' : 'min-h-10 text-sm py-1.5'
            } ${selected ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'}`}
          >
            {Icon && (
              <Icon
                size={15}
                className={selected ? 'text-amber-600 shrink-0' : 'text-slate-500 shrink-0'}
              />
            )}
            <span className="truncate">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
