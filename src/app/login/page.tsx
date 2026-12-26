'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '@/components/AppShell';
import { PasswordInput } from '@/components/PasswordInput';
import { invalidateApiCache } from '@/lib/apiClient';
import { Lock, User } from 'lucide-react';

export default function LoginPage() {
  const router = useRouter();
  const { refreshUser } = useApp();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);

  // 会话失效由全局 401 处理写入 sessionStorage，登录页给出一次提示
  useEffect(() => {
    try {
      if (sessionStorage.getItem('bw_session_expired')) {
        setExpired(true);
        sessionStorage.removeItem('bw_session_expired');
      }
    } catch {
      /* ignore */
    }
  }, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('请输入用户名和密码');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || '登录失败');
        setLoading(false);
        return;
      }
      invalidateApiCache();
      const loggedIn = await refreshUser();
      if (!loggedIn) {
        setError('登录成功，但加载用户信息失败，请重试');
        setLoading(false);
        return;
      }
      router.replace('/');
    } catch {
      setError('网络连接错误，请稍后重试');
      setLoading(false);
    }
  }

  return (
    <div className="relative min-h-dvh overflow-y-auto bg-slate-950 text-white flex items-center justify-center px-6 py-8 short:py-4 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      {/* 极简暗夜微光氛围背景（不含任何站点名与业务信息） */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 h-72 w-72 rounded-full bg-amber-500/10 blur-3xl"
      />
      <div className="relative w-full max-w-sm bg-slate-900/75 backdrop-blur-xl border border-white/10 rounded-3xl p-6 short:p-4 shadow-2xl animate-pop-in">
        {expired && (
          <div
            role="status"
            className="mb-4 text-sm text-amber-200 bg-amber-950/40 border border-amber-800/60 rounded-2xl px-3.5 py-2.5"
          >
            登录已失效，请重新登录
          </div>
        )}

        <h1 className="text-lg font-medium text-slate-100 text-center mb-5 short:mb-3">登录</h1>

        <form onSubmit={handleLogin} className="space-y-4 short:space-y-2.5">
          <div>
            <label
              htmlFor="login-username"
              className="text-sm font-medium text-slate-400 block mb-1.5"
            >
              用户名
            </label>
            <div className="relative">
              <User
                size={18}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 z-10"
              />
              <input
                id="login-username"
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="用户名"
                className="w-full pl-11 pr-4 py-3 bg-slate-800/80 border border-white/10 rounded-2xl text-base text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="text-sm font-medium text-slate-400 block mb-1.5"
            >
              密码
            </label>
            <div className="relative">
              <Lock
                size={18}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 z-10"
              />
              <PasswordInput
                id="login-password"
                value={password}
                onChange={setPassword}
                placeholder="密码"
                autoComplete="current-password"
                dark
                className="w-full pl-11 py-3 bg-slate-800/80 border border-white/10 rounded-2xl text-base text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="text-sm text-rose-400 bg-rose-950/40 border border-rose-800/60 rounded-2xl px-3.5 py-2.5"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full mt-2 min-h-12 rounded-2xl bg-white hover:bg-slate-100 font-medium text-slate-950 text-base flex items-center justify-center shadow-lg active:scale-[0.98] disabled:opacity-50 transition cursor-pointer"
          >
            <span>{loading ? '登录中…' : '登录'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
