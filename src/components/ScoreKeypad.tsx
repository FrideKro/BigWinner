'use client';

import React from 'react';
import { ChevronDown, Delete, Plus, Minus, Wand2, Check } from 'lucide-react';
import { haptic } from '@/lib/haptics';

const MAX_SCORE_AMOUNT = 2147483647;

interface ScoreKeypadProps {
  targetLabel: string;
  isRoomFee: boolean;
  sign: 1 | -1;
  rawValue: number | null;
  balance: number;
  allFilled: boolean;
  onSignChange: (sign: 1 | -1) => void;
  onValueChange: (val: number | null) => void;
  onQuickBalance: () => void;
  onNext: () => void;
  onCollapse: () => void;
}

/**
 * 牌桌专属内置数字键盘：抑制移动端系统软键盘遮挡，支持快速连录、正负切换与一键配平
 */
export function ScoreKeypad({
  targetLabel,
  isRoomFee,
  sign,
  rawValue,
  balance,
  allFilled,
  onSignChange,
  onValueChange,
  onQuickBalance,
  onNext,
  onCollapse,
}: ScoreKeypadProps) {
  const digits = rawValue === null || rawValue === undefined ? '' : String(rawValue);
  const isBalanced = balance === 0;

  function appendDigits(token: string) {
    const base = digits === '0' ? '' : digits;
    const nextStr = base + token;
    if (nextStr === '' || /^0+$/.test(nextStr)) {
      haptic('light');
      onValueChange(0);
      return;
    }
    const parsed = parseInt(nextStr, 10);
    if (!Number.isFinite(parsed) || parsed > MAX_SCORE_AMOUNT) {
      haptic('warning');
      return;
    }
    haptic('light');
    onValueChange(parsed);
  }

  function handleBackspace() {
    haptic('light');
    if (digits.length <= 1) {
      onValueChange(null);
      return;
    }
    const nextStr = digits.slice(0, -1);
    onValueChange(parseInt(nextStr, 10));
  }

  function handleClear() {
    haptic('light');
    onValueChange(isRoomFee ? 0 : null);
  }

  const displayAmount =
    rawValue === null || rawValue === undefined
      ? '待填'
      : isRoomFee
        ? `+${rawValue}`
        : rawValue === 0
          ? '0'
          : sign > 0
            ? `+${rawValue}`
            : `-${rawValue}`;

  const previewColor =
    rawValue === null || rawValue === undefined
      ? 'text-slate-400'
      : isRoomFee
        ? 'text-amber-600'
        : rawValue === 0
          ? 'text-slate-500'
          : sign > 0
            ? 'text-red-600'
            : 'text-emerald-600';

  const keyBtnClass =
    'flex min-h-11 items-center justify-center rounded-xl bg-white border border-slate-200/80 text-lg font-bold text-slate-900 shadow-sm active:scale-95 active:bg-slate-100 transition cursor-pointer tabular-nums';

  return (
    <div
      role="region"
      aria-label="数字输入键盘"
      className="rounded-2xl bg-[#f3f1ec] border border-slate-200/80 p-2 space-y-1.5 animate-pop-in"
    >
      {/* 顶部当前录入对象与实时差额栏 */}
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-medium text-slate-700 truncate">{targetLabel}</span>
          <span
            className={`text-base tabular-nums whitespace-nowrap ${
              rawValue === null || rawValue === undefined ? 'font-normal' : 'font-black'
            } ${previewColor}`}
          >
            {displayAmount}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isBalanced && allFilled ? (
            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-xs font-medium">
              <Check size={12} />
              已配平
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-medium">
              差{' '}
              <span className="font-bold tabular-nums">
                {balance > 0 ? `+${balance}` : balance}
              </span>
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              haptic('light');
              onCollapse();
            }}
            aria-label="收起数字键盘"
            className="inline-flex min-h-9 items-center gap-0.5 px-2.5 rounded-lg bg-white/80 border border-slate-200/80 text-xs font-medium text-slate-600 active:scale-95 transition cursor-pointer"
          >
            <ChevronDown size={14} />
            <span>收起</span>
          </button>
        </div>
      </div>

      {/* 赢/输方向切换 + 一键配平快捷条 */}
      <div className="flex items-center gap-2">
        {isRoomFee ? (
          <div className="flex-1 flex min-h-11 items-center justify-center rounded-xl bg-amber-50 border border-amber-200/80 text-sm font-medium text-amber-800">
            房费恒为正（+）
          </div>
        ) : (
          <div className="flex-1 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                haptic('light');
                onSignChange(1);
              }}
              aria-pressed={sign === 1}
              className={`flex min-h-11 items-center justify-center gap-1 rounded-xl border text-sm font-medium transition active:scale-95 cursor-pointer ${
                sign === 1
                  ? 'bg-red-600 border-red-600 text-white shadow-sm'
                  : 'bg-white border-slate-200 text-red-600'
              }`}
            >
              <Plus size={15} />
              <span>赢</span>
            </button>
            <button
              type="button"
              onClick={() => {
                haptic('light');
                onSignChange(-1);
              }}
              aria-pressed={sign === -1}
              className={`flex min-h-11 items-center justify-center gap-1 rounded-xl border text-sm font-medium transition active:scale-95 cursor-pointer ${
                sign === -1
                  ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                  : 'bg-white border-slate-200 text-emerald-600'
              }`}
            >
              <Minus size={15} />
              <span>输</span>
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            haptic('success');
            onQuickBalance();
          }}
          className="shrink-0 flex min-h-11 items-center justify-center gap-1.5 px-3.5 rounded-xl bg-slate-900 text-amber-300 text-sm font-medium shadow-sm active:scale-95 transition cursor-pointer"
        >
          <Wand2 size={14} />
          <span>{isRoomFee ? '反算房费' : '配平此人'}</span>
        </button>
      </div>

      {/* 4×4 数字按键矩阵 */}
      <div className="grid grid-cols-4 gap-1.5">
        <button type="button" onClick={() => appendDigits('1')} className={keyBtnClass}>
          1
        </button>
        <button type="button" onClick={() => appendDigits('2')} className={keyBtnClass}>
          2
        </button>
        <button type="button" onClick={() => appendDigits('3')} className={keyBtnClass}>
          3
        </button>
        <button
          type="button"
          onClick={handleBackspace}
          aria-label="退格"
          className="flex min-h-11 items-center justify-center rounded-xl bg-slate-200/80 border border-slate-300/60 text-slate-700 active:scale-95 active:bg-slate-300/70 transition cursor-pointer"
        >
          <Delete size={19} />
        </button>

        <button type="button" onClick={() => appendDigits('4')} className={keyBtnClass}>
          4
        </button>
        <button type="button" onClick={() => appendDigits('5')} className={keyBtnClass}>
          5
        </button>
        <button type="button" onClick={() => appendDigits('6')} className={keyBtnClass}>
          6
        </button>
        <button
          type="button"
          onClick={handleClear}
          aria-label="清空当前金额"
          className="flex min-h-11 items-center justify-center rounded-xl bg-slate-200/80 border border-slate-300/60 text-sm font-medium text-slate-700 active:scale-95 active:bg-slate-300/70 transition cursor-pointer"
        >
          清空
        </button>

        <button type="button" onClick={() => appendDigits('7')} className={keyBtnClass}>
          7
        </button>
        <button type="button" onClick={() => appendDigits('8')} className={keyBtnClass}>
          8
        </button>
        <button type="button" onClick={() => appendDigits('9')} className={keyBtnClass}>
          9
        </button>
        <button
          type="button"
          onClick={() => {
            haptic('light');
            onNext();
          }}
          className="flex min-h-11 items-center justify-center rounded-xl bg-amber-100 border border-amber-300/70 text-sm font-medium text-amber-900 active:scale-95 active:bg-amber-200/70 transition cursor-pointer"
        >
          下一位
        </button>

        <button type="button" onClick={() => appendDigits('00')} className={keyBtnClass}>
          00
        </button>
        <button type="button" onClick={() => appendDigits('0')} className={keyBtnClass}>
          0
        </button>
        <button
          type="button"
          onClick={() => {
            haptic(isBalanced && allFilled ? 'success' : 'light');
            onCollapse();
          }}
          className={`col-span-2 flex min-h-11 items-center justify-center gap-1 rounded-xl text-sm font-medium active:scale-95 transition cursor-pointer ${
            isBalanced && allFilled
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-slate-900 text-white shadow-sm'
          }`}
        >
          {isBalanced && allFilled && <Check size={15} />}
          <span>{isBalanced && allFilled ? '配平完成' : '完成'}</span>
        </button>
      </div>
    </div>
  );
}
