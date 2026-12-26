'use client';

import React from 'react';

export function Toast({ message }: { message: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed left-1/2 z-[80] -translate-x-1/2 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] flex items-center gap-2 w-max max-w-[calc(100vw-2rem)] rounded-full bg-slate-900/95 border border-amber-400/25 px-4 py-2.5 text-center text-sm font-medium text-white shadow-float backdrop-blur-md animate-pop-in"
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
