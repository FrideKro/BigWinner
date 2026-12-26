export type HapticStyle = 'light' | 'medium' | 'success' | 'warning';

const HAPTIC_PATTERNS: Record<HapticStyle, number | number[]> = {
  light: 8,
  medium: 14,
  success: [10, 28, 12],
  warning: [16, 36, 16],
};

/** 轻量触觉反馈（尊重减弱动态效果设置，安全兼容无 Vibration API 环境） */
export function haptic(style: HapticStyle = 'light'): void {
  if (typeof window === 'undefined') return;
  try {
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    navigator?.vibrate?.(HAPTIC_PATTERNS[style]);
  } catch {
    /* 忽略不支持或被浏览器拦截的震动调用 */
  }
}
