'use client';

import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X, CheckCircle2 } from 'lucide-react';
import { haptic } from '@/lib/haptics';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'bw_pwa_install_dismissed';

interface PwaInstallBannerProps {
  variant?: 'compact' | 'card';
}

export function PwaInstallBanner({ variant = 'compact' }: PwaInstallBannerProps) {
  const [mounted, setMounted] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isWeChat, setIsWeChat] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    setMounted(true);

    const standalone =
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches) ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setIsStandalone(standalone);

    const ua = navigator.userAgent || '';
    setIsWeChat(/MicroMessenger/i.test(ua));
    setIsIOS(/iPhone|iPad|iPod/i.test(ua));
    setIsMobile(/Android|iPhone|iPad|iPod|Mobile/i.test(ua));

    try {
      setDismissed(localStorage.getItem(DISMISS_KEY) === '1');
    } catch {
      setDismissed(false);
    }

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setIsStandalone(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  if (!mounted) return null;

  async function handleInstall() {
    if (!deferredPrompt) return;
    haptic('medium');
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsStandalone(true);
    }
    setDeferredPrompt(null);
  }

  function handleDismiss() {
    haptic('light');
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* ignore */
    }
  }

  const tipText = isWeChat
    ? '点右上角 ··· 在浏览器打开，可添加到主屏幕全屏使用'
    : isIOS
      ? '点底部 分享 → 添加到主屏幕，享全屏体验'
      : '将本应用添加到桌面主屏，随时全屏秒开记账';

  if (variant === 'card') {
    return (
      <div className="rounded-3xl bg-white border border-slate-200/70 p-5 shadow-card space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Smartphone size={16} className="text-amber-600 shrink-0" />
            <h3 className="text-sm font-medium text-slate-900 truncate">添加到主屏幕（PWA）</h3>
          </div>
          {isStandalone && (
            <span className="inline-flex shrink-0 items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-medium border border-emerald-200/70">
              <CheckCircle2 size={12} />
              已全屏运行
            </span>
          )}
        </div>
        {isStandalone ? (
          <p className="text-sm text-slate-500 leading-relaxed">
            当前已以独立应用全屏运行，支持桌面长按图标快捷「记一局」与下拉刷新。
          </p>
        ) : (
          <div className="space-y-2.5">
            <p className="text-sm text-slate-500 leading-relaxed">{tipText}</p>
            {deferredPrompt && (
              <button
                type="button"
                onClick={() => void handleInstall()}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 w-full rounded-2xl bg-slate-900 text-amber-200 text-sm font-medium shadow-sm active:scale-[0.98] transition cursor-pointer"
              >
                <Download size={15} />
                <span>立即安装到桌面</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  // compact 模式：已独立运行、已关闭、或非移动端且无可安装提示时不占位
  if (isStandalone || dismissed || (!isMobile && !deferredPrompt)) return null;

  return (
    <div className="flex items-center gap-2.5 rounded-2xl bg-white/95 border border-amber-200/80 px-3 py-2.5 shadow-card animate-pop-in">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600 border border-amber-200/70">
        <Smartphone size={17} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-slate-900 truncate">添加到主屏幕体验更佳</div>
        <div className="text-xs text-slate-500 truncate mt-0.5">{tipText}</div>
      </div>
      {deferredPrompt && (
        <button
          type="button"
          onClick={() => void handleInstall()}
          className="shrink-0 min-h-10 px-3.5 rounded-xl bg-slate-900 text-amber-200 text-sm font-medium active:scale-95 transition cursor-pointer"
        >
          安装
        </button>
      )}
      <button
        type="button"
        onClick={handleDismiss}
        aria-label="关闭添加到主屏幕提示"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition cursor-pointer"
      >
        <X size={16} />
      </button>
    </div>
  );
}
