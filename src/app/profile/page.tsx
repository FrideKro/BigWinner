'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '@/components/AppShell';
import { PlayerAvatar } from '@/components/PlayerAvatar';
import { AvatarImagePicker } from '@/components/AvatarImagePicker';
import { AvatarThemePicker } from '@/components/AvatarThemePicker';
import { PasswordInput } from '@/components/PasswordInput';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { CopyFallbackModal } from '@/components/CopyFallbackModal';
import { BottomSheet } from '@/components/BottomSheet';
import { PwaInstallBanner } from '@/components/PwaInstallBanner';
import { validatePassword } from '@/lib/profileValidation';
import { apiMutate } from '@/lib/apiClient';
import { ROLE_BADGE_LABELS, ROLE_LABELS, type UserRole } from '@/lib/roles';
import { useCopyText } from '@/lib/useCopyText';
import { haptic } from '@/lib/haptics';
import { ChevronRight, EyeOff, KeyRound, Plus, LogOut, Settings, Users } from 'lucide-react';

interface ManagedUser {
  id: number;
  username: string;
  nickname: string;
  role: UserRole;
  avatarColor: string;
  isActive: boolean;
  deviceCount?: number;
  createdAt?: string;
}

interface ConfirmState {
  title: string;
  message: string;
  confirmText: string;
  danger?: boolean;
  action: () => Promise<void>;
}

export default function ProfilePage() {
  const {
    user,
    players,
    defaultRoomFee,
    hideSite,
    setHideSite,
    logout,
    refreshUser,
    showToast,
    getAvatarImage,
  } = useApp();

  // 管理员设置：默认房费
  const [feeInput, setFeeInput] = useState(defaultRoomFee);
  const [feeSaving, setFeeSaving] = useState(false);
  const [feeErr, setFeeErr] = useState('');

  // 管理员设置：隐藏站点
  const [hideSiteSaving, setHideSiteSaving] = useState(false);
  const [hideSiteErr, setHideSiteErr] = useState('');

  const { copy, fallback, clearFallback } = useCopyText();

  // 新增玩家弹窗
  const [showAddUser, setShowAddUser] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newNickname, setNewNickname] = useState('');
  const [newInitPassword, setNewInitPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('PLAYER');
  const [newColor, setNewColor] = useState('red');
  const [addSaving, setAddSaving] = useState(false);
  const [addErr, setAddErr] = useState('');

  // 编辑玩家弹窗
  const [editingUser, setEditingUser] = useState<ManagedUser | null>(null);
  const [editUsername, setEditUsername] = useState('');
  const [editNickname, setEditNickname] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editColor, setEditColor] = useState('red');
  const [editAvatarImage, setEditAvatarImage] = useState<string | null | undefined>(undefined);
  const [editRole, setEditRole] = useState<UserRole>('PLAYER');
  const [editIsActive, setEditIsActive] = useState(true);
  const [editSaving, setEditSaving] = useState(false);
  const [editErr, setEditErr] = useState('');

  // 玩家筛选胶囊（数量 >= 5 时显示）
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'PLAYER' | 'TEMP_PLAYER' | 'HIDDEN'>('ALL');
  // 退出登录二次确认（防止移动端单手误触）
  const [confirmLogout, setConfirmLogout] = useState(false);

  // 通用确认弹层
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  // 重置密码结果：随机密码仅在重置响应中出现一次，弹层展示给管理员复制
  const [resetResult, setResetResult] = useState<{ nickname: string; password: string } | null>(
    null,
  );

  // 玩家列表直接复用 AppShell 的 bootstrap 数据，不再单独请求
  const managedUsers = useMemo<ManagedUser[]>(() => {
    return players
      .filter((p) => p.username && p.role)
      .map((p) => ({
        id: p.id,
        username: p.username as string,
        nickname: p.nickname,
        role: p.role as UserRole,
        avatarColor: p.avatarColor,
        isActive: p.isActive,
        deviceCount: p.deviceCount ?? 0,
        createdAt: p.createdAt ?? '',
      }));
  }, [players]);

  const filteredManagedUsers = useMemo(() => {
    if (roleFilter === 'ALL') return managedUsers;
    if (roleFilter === 'HIDDEN') return managedUsers.filter((u) => !u.isActive);
    return managedUsers.filter((u) => u.isActive && u.role === roleFilter);
  }, [managedUsers, roleFilter]);

  useEffect(() => {
    setFeeInput(defaultRoomFee);
  }, [defaultRoomFee]);

  // 保存默认房费
  async function handleSaveFee() {
    setFeeErr('');
    if (!Number.isInteger(feeInput) || feeInput < 0) {
      setFeeErr('默认房费必须为非负整数');
      return;
    }
    setFeeSaving(true);
    try {
      await apiMutate('/api/settings', 'PUT', { defaultRoomFee: feeInput });
      showToast('默认房费已更新');
      await refreshUser();
    } catch (err) {
      setFeeErr(err instanceof Error ? err.message : '保存失败');
    } finally {
      setFeeSaving(false);
    }
  }

  // 切换隐藏站点
  async function handleToggleHideSite() {
    if (hideSiteSaving) return;
    const nextValue = !hideSite;
    setHideSiteErr('');
    setHideSiteSaving(true);
    try {
      const res = await apiMutate<{ hideSite: boolean }>('/api/settings', 'PUT', {
        hideSite: nextValue,
      });
      setHideSite(res.hideSite);
      showToast(res.hideSite ? '已开启隐藏站点' : '已关闭隐藏站点');
    } catch (err) {
      setHideSiteErr(err instanceof Error ? err.message : '保存失败');
    } finally {
      setHideSiteSaving(false);
    }
  }

  function handleResetPassword(u: ManagedUser) {
    setConfirmState({
      title: `重置【${u.nickname}】的密码？`,
      message: '将为其生成新的随机密码，并下线其他已登录设备。',
      confirmText: '重置密码',
      danger: true,
      action: async () => {
        const res = await apiMutate<{ newPassword?: string }>(`/api/users/${u.id}`, 'PATCH', {
          resetPassword: true,
        });
        setEditingUser(null);
        setEditPassword('');
        // 随机密码只在此响应中出现一次，立即弹出复制弹层
        if (res.newPassword) {
          setResetResult({ nickname: u.nickname, password: res.newPassword });
        }
        await refreshUser();
      },
    });
  }

  async function runConfirm() {
    if (!confirmState) return;
    const action = confirmState.action;
    setConfirmBusy(true);
    try {
      await action();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败');
    } finally {
      setConfirmBusy(false);
      setConfirmState(null);
    }
  }

  // 打开编辑玩家弹窗
  function handleStartEdit(u: ManagedUser) {
    setEditingUser(u);
    setEditUsername(u.username);
    setEditNickname(u.nickname);
    setEditPassword('');
    setEditColor(u.avatarColor || 'red');
    setEditAvatarImage(undefined);
    setEditRole(u.role);
    setEditIsActive(u.isActive);
    setEditErr('');
  }

  function handleCloseEdit() {
    if (editSaving) return;
    setEditingUser(null);
    setEditPassword('');
    setEditErr('');
  }

  // 保存玩家资料
  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingUser) return;
    setEditErr('');

    if (!editNickname.trim()) {
      setEditErr('显示昵称不能为空');
      return;
    }
    if (editRole === 'ADMIN') {
      if (!editUsername.trim()) {
        setEditErr('管理员账号必须填写登录用户名');
        return;
      }
      if (editPassword) {
        const passwordError = validatePassword(editPassword, '新密码');
        if (passwordError) {
          setEditErr(passwordError);
          return;
        }
      }
    }

    setEditSaving(true);
    try {
      const payload: Record<string, string | boolean | null> = {
        nickname: editNickname.trim(),
        avatarColor: editColor,
        role: editRole,
        isActive: editIsActive,
      };
      if (editRole === 'ADMIN') {
        payload.username = editUsername.trim();
        if (editPassword) {
          payload.password = editPassword;
        }
      }
      if (editAvatarImage !== undefined) {
        payload.avatarImage = editAvatarImage;
      }
      await apiMutate(`/api/users/${editingUser.id}`, 'PATCH', payload);
      setEditingUser(null);
      setEditPassword('');
      showToast('玩家资料已更新');
      await refreshUser();
    } catch (err) {
      setEditErr(err instanceof Error ? err.message : '保存失败');
    } finally {
      setEditSaving(false);
    }
  }

  // 创建新玩家
  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setAddErr('');
    if (!newNickname.trim()) {
      setAddErr('请填写显示昵称');
      return;
    }
    if (newRole === 'ADMIN') {
      if (!newUsername.trim()) {
        setAddErr('管理员账号必须填写登录用户名');
        return;
      }
      if (newInitPassword) {
        const passwordError = validatePassword(newInitPassword, '初始密码');
        if (passwordError) {
          setAddErr(passwordError);
          return;
        }
      }
    }
    setAddSaving(true);
    try {
      await apiMutate('/api/users', 'POST', {
        ...(newRole === 'ADMIN' ? { username: newUsername.trim(), password: newInitPassword } : {}),
        nickname: newNickname.trim(),
        role: newRole,
        avatarColor: newColor,
      });
      setShowAddUser(false);
      setNewUsername('');
      setNewNickname('');
      setNewInitPassword('');
      setNewRole('PLAYER');
      showToast('玩家已创建');
      await refreshUser();
    } catch (err) {
      setAddErr(err instanceof Error ? err.message : '创建失败');
    } finally {
      setAddSaving(false);
    }
  }

  return (
    <div className="space-y-4 px-4 pt-4 pb-16">
      {/* 头部黑金身份名片 */}
      <div className="relative overflow-hidden rounded-[28px] bg-gradient-to-br from-[#0b101d] via-[#151c2e] to-[#2c1d0e] p-5 text-white shadow-gold-glow ring-1 ring-inset ring-amber-400/25 flex items-center justify-between gap-3">
        <div className="pointer-events-none absolute -top-8 -right-8 h-36 w-36 rounded-full bg-amber-500/20 blur-3xl" />
        <div className="relative flex items-center gap-3 min-w-0">
          <div className="p-0.5 rounded-full bg-gradient-to-br from-amber-200 via-amber-400 to-amber-600 shrink-0">
            <PlayerAvatar
              nickname={user?.nickname || '我'}
              color={user?.avatarColor}
              size="lg"
              src={user ? getAvatarImage(user.id) : null}
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <h1 className="text-base font-medium text-amber-50 truncate">{user?.nickname}</h1>
              <span className="shrink-0 px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/30 text-amber-200 text-xs font-medium">
                {user ? ROLE_LABELS[user.role] : '玩家'}
              </span>
            </div>
            <p className="text-xs text-slate-300/80 mt-0.5 truncate">账号：{user?.username}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            haptic('light');
            setConfirmLogout(true);
          }}
          aria-label="退出登录"
          className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 border border-white/15 text-slate-200 hover:bg-rose-500/20 hover:text-rose-200 active:scale-95 transition cursor-pointer"
        >
          <LogOut size={17} />
        </button>
      </div>

      {/* PWA 添加到主屏幕状态与引导卡片 */}
      <PwaInstallBanner variant="card" />

      <div className="space-y-4">
        {/* 默认房费配置 */}
        <div className="rounded-3xl bg-white border border-slate-200/70 p-5 shadow-card space-y-3">
          <h3 className="text-sm font-medium text-slate-800 flex items-center gap-1.5">
            <Settings size={15} className="text-amber-500" />
            <span>默认每场房费设置</span>
          </h3>
          <div className="flex items-center gap-2">
            <div className="flex-1 relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 text-sm">
                +
              </span>
              <input
                type="number"
                min={0}
                max={2147483647}
                step={1}
                inputMode="numeric"
                value={feeInput}
                onChange={(e) => setFeeInput(parseInt(e.target.value || '0', 10))}
                aria-label="默认每场房费"
                className="w-full pl-7 pr-3 py-2 min-h-11 rounded-2xl border border-slate-200 text-base bg-slate-50 focus:outline-none focus:ring-2 focus:ring-amber-400 font-semibold tabular-nums"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                haptic('light');
                void handleSaveFee();
              }}
              disabled={feeSaving}
              className="shrink-0 min-h-11 px-5 rounded-2xl bg-slate-900 text-amber-200 text-sm font-medium active:scale-95 transition disabled:opacity-50 cursor-pointer"
            >
              {feeSaving ? '保存中' : '更新'}
            </button>
          </div>
          {feeErr && (
            <span role="alert" className="text-sm text-rose-600 block">
              {feeErr}
            </span>
          )}
        </div>

        {/* 隐藏站点设置 */}
        <div className="rounded-3xl bg-white border border-slate-200/70 p-5 shadow-card space-y-2.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <EyeOff size={15} className="text-amber-500 shrink-0" />
                <h3 className="text-sm font-medium text-slate-800">隐藏站点</h3>
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                    hideSite ? 'bg-slate-900 text-amber-300' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {hideSite ? '已开启' : '未开启'}
                </span>
              </div>
              <p className="text-sm text-slate-500 leading-relaxed">
                开启后对未登录访客隐藏站点标题、图标与清单，未登录仅显示极简登录页；管理员登录与已分享战报不受影响
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={hideSite}
              aria-label="隐藏站点"
              disabled={hideSiteSaving}
              onClick={() => {
                haptic('light');
                void handleToggleHideSite();
              }}
              className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full p-1 transition active:scale-95 disabled:opacity-50 cursor-pointer ${
                hideSite ? 'bg-slate-900' : 'bg-slate-200'
              }`}
            >
              <span
                className={`inline-block h-6 w-6 rounded-full bg-white shadow-sm transition-transform ${
                  hideSite ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          {hideSiteErr && (
            <span role="alert" className="text-sm text-rose-600 block">
              {hideSiteErr}
            </span>
          )}
        </div>

        {/* 玩家管理 */}
        <div className="rounded-3xl bg-white border border-slate-200/70 p-5 shadow-card space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-slate-800 flex items-center gap-1.5 min-w-0">
              <Users size={15} className="text-amber-500 shrink-0" />
              <span className="truncate">
                玩家管理（<span className="tabular-nums">{managedUsers.length}</span>）
              </span>
            </h3>
            <button
              type="button"
              onClick={() => {
                haptic('light');
                setShowAddUser(true);
              }}
              className="flex shrink-0 items-center gap-1 min-h-10 px-3.5 rounded-full bg-slate-900 text-amber-200 text-sm font-medium shadow-sm active:scale-95 transition cursor-pointer"
            >
              <Plus size={14} />
              <span>新增玩家</span>
            </button>
          </div>

          {managedUsers.length >= 5 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
              {(
                [
                  { key: 'ALL', label: '全部' },
                  { key: 'PLAYER', label: '玩家' },
                  { key: 'TEMP_PLAYER', label: '临时' },
                  { key: 'HIDDEN', label: '已隐藏' },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={roleFilter === item.key}
                  onClick={() => {
                    haptic('light');
                    setRoleFilter(item.key);
                  }}
                  className={`shrink-0 min-h-9 px-3 rounded-full text-xs font-medium border transition cursor-pointer ${
                    roleFilter === item.key
                      ? 'bg-slate-900 border-slate-900 text-amber-200'
                      : 'bg-slate-50 border-slate-200/80 text-slate-600'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}

          <div className="space-y-2.5">
            {filteredManagedUsers.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 py-6 text-center text-sm text-slate-400">
                当前分类暂无玩家
              </div>
            ) : (
              filteredManagedUsers.map((u) => {
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      haptic('light');
                      handleStartEdit(u);
                    }}
                    className="flex w-full items-center justify-between gap-2 p-3 rounded-2xl bg-[#faf9f6] border border-slate-200/60 hover:border-slate-300 active:scale-[0.985] transition text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <PlayerAvatar
                        nickname={u.nickname}
                        color={u.avatarColor}
                        size="sm"
                        src={getAvatarImage(u.id)}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-medium text-slate-800 truncate">
                            {u.nickname}
                          </span>
                          {user?.id === u.id && (
                            <span className="shrink-0 px-1.5 py-0.5 rounded-full bg-slate-900 text-amber-300 text-xs font-medium">
                              我
                            </span>
                          )}
                          {u.role !== 'PLAYER' && ROLE_BADGE_LABELS[u.role] && (
                            <span
                              title={ROLE_LABELS[u.role]}
                              className={`shrink-0 px-1.5 py-0.5 rounded text-xs font-medium ${
                                u.role === 'ADMIN'
                                  ? 'bg-amber-500/20 text-amber-800'
                                  : 'bg-slate-200/80 text-slate-600'
                              }`}
                            >
                              {ROLE_BADGE_LABELS[u.role]}
                            </span>
                          )}
                          {!u.isActive && (
                            <span className="shrink-0 px-1.5 py-0.5 rounded bg-slate-200 text-slate-500 text-xs">
                              已隐藏
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 truncate">
                          {u.role === 'ADMIN'
                            ? `账号：${u.username} · 已登录设备 ${u.deviceCount ?? 0} 台`
                            : u.role === 'TEMP_PLAYER'
                              ? '临时玩家 · 不进排行榜'
                              : '普通玩家'}
                        </div>
                      </div>
                    </div>
                    <ChevronRight size={16} className="shrink-0 text-slate-400" />
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* 编辑玩家底部抽屉 */}
      <BottomSheet
        open={Boolean(editingUser)}
        onClose={handleCloseEdit}
        titleId="edit-user-title"
        maxWidthClass="max-w-sm md:max-w-md"
        dismissible={!editSaving}
        trapActive={!confirmState}
        disableEscape={editSaving || Boolean(confirmState)}
        title={
          editingUser ? (
            <span className="flex items-center gap-2 min-w-0">
              <PlayerAvatar
                nickname={editNickname || editingUser.nickname}
                color={editColor}
                size="sm"
                src={
                  editAvatarImage === undefined ? getAvatarImage(editingUser.id) : editAvatarImage
                }
              />
              <span className="truncate">编辑玩家 · {editingUser.nickname}</span>
            </span>
          ) : null
        }
        bodyClassName="px-5 py-4 space-y-3"
      >
        {editingUser && (
          <form onSubmit={handleSaveEdit} className="space-y-3">
            {editRole === 'ADMIN' && (
              <>
                <div>
                  <label htmlFor="edit-username" className="text-sm text-slate-500 mb-1 block">
                    登录用户名
                  </label>
                  <input
                    id="edit-username"
                    type="text"
                    value={editUsername}
                    onChange={(e) => setEditUsername(e.target.value)}
                    autoComplete="off"
                    className="w-full px-3 py-2.5 min-h-11 rounded-2xl border border-slate-200 text-base bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="edit-password" className="text-sm text-slate-500">
                      修改密码（不改请留空）
                    </label>
                    {editingUser.role === 'ADMIN' && (
                      <button
                        type="button"
                        onClick={() => handleResetPassword(editingUser)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-800 cursor-pointer"
                      >
                        <KeyRound size={12} />
                        随机重置
                      </button>
                    )}
                  </div>
                  <PasswordInput
                    id="edit-password"
                    value={editPassword}
                    onChange={setEditPassword}
                    placeholder="新密码（至少 4 位，不改请留空）"
                    autoComplete="new-password"
                    className="w-full px-3 py-2.5 min-h-11 rounded-2xl border border-slate-200 text-base bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              </>
            )}

            <div>
              <label htmlFor="edit-nickname" className="text-sm text-slate-500 mb-1 block">
                显示昵称
              </label>
              <input
                id="edit-nickname"
                type="text"
                value={editNickname}
                onChange={(e) => setEditNickname(e.target.value)}
                autoComplete="nickname"
                className="w-full px-3 py-2.5 min-h-11 rounded-2xl border border-slate-200 text-base bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>

            <div>
              <span className="text-sm text-slate-500 mb-1.5 block">头像图片</span>
              <AvatarImagePicker
                current={getAvatarImage(editingUser.id)}
                value={editAvatarImage}
                onChange={setEditAvatarImage}
                disabled={editSaving}
              />
            </div>

            <div>
              <span className="text-sm text-slate-500 mb-1.5 block">头像配色</span>
              <AvatarThemePicker value={editColor} onChange={setEditColor} />
            </div>

            <div>
              <span className="text-sm text-slate-500 mb-1 block">角色权限</span>
              <div className="grid grid-cols-3 gap-2 text-sm">
                {(['PLAYER', 'TEMP_PLAYER', 'ADMIN'] as UserRole[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setEditRole(r)}
                    aria-pressed={editRole === r}
                    className={`min-h-10 py-1.5 rounded-xl border transition active:scale-95 cursor-pointer ${
                      editRole === r
                        ? r === 'ADMIN'
                          ? 'bg-amber-500 text-slate-950 font-medium'
                          : 'bg-slate-900 text-white font-medium'
                        : 'bg-white text-slate-600'
                    }`}
                  >
                    {ROLE_LABELS[r]}
                  </button>
                ))}
              </div>
              {editRole === 'TEMP_PLAYER' && (
                <p className="text-xs text-slate-500 mt-1">
                  临时玩家照常参与记账与流水，但不进总榜与成就
                </p>
              )}
              {editRole === 'ADMIN' && editingUser.role !== 'ADMIN' && (
                <p className="text-xs text-amber-700 mt-1">
                  升级为管理员后，可在上方设置登录密码后保存
                </p>
              )}
            </div>

            <div>
              <span className="text-sm text-slate-500 mb-1 block">账号状态</span>
              <div className="flex gap-2 text-sm">
                <button
                  type="button"
                  onClick={() => setEditIsActive(true)}
                  aria-pressed={editIsActive}
                  className={`flex-1 min-h-10 py-1.5 rounded-xl border transition active:scale-95 cursor-pointer ${
                    editIsActive ? 'bg-slate-900 text-white font-medium' : 'bg-white text-slate-600'
                  }`}
                >
                  正常显示
                </button>
                <button
                  type="button"
                  onClick={() => setEditIsActive(false)}
                  aria-pressed={!editIsActive}
                  className={`flex-1 min-h-10 py-1.5 rounded-xl border transition active:scale-95 cursor-pointer ${
                    !editIsActive
                      ? 'bg-slate-900 text-white font-medium'
                      : 'bg-white text-slate-600'
                  }`}
                >
                  从选人隐藏
                </button>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                隐藏后不出现在记账与看板的选人列表，历史战绩保留
              </p>
            </div>

            {editErr && (
              <div role="alert" className="text-sm text-rose-600 bg-rose-50 px-3 py-2 rounded-xl">
                {editErr}
              </div>
            )}

            <div className="flex gap-2 pt-2 pb-[env(safe-area-inset-bottom)]">
              <button
                type="button"
                onClick={handleCloseEdit}
                disabled={editSaving}
                className="flex-1 min-h-11 rounded-2xl bg-slate-100 text-slate-600 text-sm font-medium disabled:opacity-50 cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={editSaving}
                className="flex-1 min-h-11 rounded-2xl bg-gradient-to-r from-amber-500 to-red-600 text-white text-sm font-medium disabled:opacity-50 cursor-pointer"
              >
                {editSaving ? '保存中…' : '保存修改'}
              </button>
            </div>
          </form>
        )}
      </BottomSheet>

      {/* 新增玩家底部抽屉 */}
      <BottomSheet
        open={showAddUser}
        onClose={() => !addSaving && setShowAddUser(false)}
        title="新增玩家"
        titleId="add-user-title"
        maxWidthClass="max-w-sm md:max-w-md"
        dismissible={!addSaving}
        disableEscape={addSaving}
        bodyClassName="px-5 py-4 space-y-3"
      >
        <form onSubmit={handleCreateUser} className="space-y-3">
          <div>
            <label htmlFor="add-nickname" className="text-sm text-slate-500 mb-1 block">
              显示昵称
            </label>
            <input
              id="add-nickname"
              type="text"
              value={newNickname}
              onChange={(e) => setNewNickname(e.target.value)}
              placeholder="如：老张"
              autoComplete="nickname"
              className="w-full px-3 py-2.5 min-h-11 rounded-2xl border border-slate-200 text-base bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
          </div>

          <div>
            <span className="text-sm text-slate-500 mb-1.5 block">头像配色</span>
            <AvatarThemePicker value={newColor} onChange={setNewColor} />
          </div>

          <div>
            <span className="text-sm text-slate-500 mb-1 block">角色权限</span>
            <div className="grid grid-cols-3 gap-2 text-sm">
              {(['PLAYER', 'TEMP_PLAYER', 'ADMIN'] as UserRole[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setNewRole(r)}
                  aria-pressed={newRole === r}
                  className={`min-h-10 py-1.5 rounded-xl border transition active:scale-95 cursor-pointer ${
                    newRole === r
                      ? r === 'ADMIN'
                        ? 'bg-amber-500 text-slate-950 font-medium'
                        : 'bg-slate-900 text-white font-medium'
                      : 'bg-white text-slate-600'
                  }`}
                >
                  {ROLE_LABELS[r]}
                </button>
              ))}
            </div>
            {newRole === 'TEMP_PLAYER' && (
              <p className="text-xs text-slate-500 mt-1">
                临时玩家照常参与记账与流水，但不进总榜与成就
              </p>
            )}
          </div>

          {newRole === 'ADMIN' && (
            <>
              <div>
                <label htmlFor="add-username" className="text-sm text-slate-500 mb-1 block">
                  登录用户名
                </label>
                <input
                  id="add-username"
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="如：laozhang"
                  autoComplete="off"
                  className="w-full px-3 py-2.5 min-h-11 rounded-2xl border border-slate-200 text-base bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>

              <div>
                <label htmlFor="add-password" className="text-sm text-slate-500 mb-1 block">
                  初始密码（可留空）
                </label>
                <PasswordInput
                  id="add-password"
                  value={newInitPassword}
                  onChange={setNewInitPassword}
                  autoComplete="new-password"
                  placeholder="留空可在创建后通过「重置密码」生成"
                  className="w-full px-3 py-2.5 min-h-11 rounded-2xl border border-slate-200 text-base bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>
            </>
          )}

          {addErr && (
            <div role="alert" className="text-sm text-rose-600 bg-rose-50 px-3 py-2 rounded-xl">
              {addErr}
            </div>
          )}

          <div className="flex gap-2 pt-2 pb-[env(safe-area-inset-bottom)]">
            <button
              type="button"
              onClick={() => setShowAddUser(false)}
              className="flex-1 min-h-11 rounded-2xl bg-slate-100 text-slate-600 text-sm font-medium cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={addSaving}
              className="flex-1 min-h-11 rounded-2xl bg-gradient-to-r from-amber-500 to-red-600 text-white text-sm font-medium disabled:opacity-50 cursor-pointer"
            >
              {addSaving ? '创建中…' : '确认新增'}
            </button>
          </div>
        </form>
      </BottomSheet>

      {/* 重置密码结果抽屉：随机密码仅展示一次，关闭后不可再查看 */}
      <BottomSheet
        open={Boolean(resetResult)}
        onClose={() => setResetResult(null)}
        title={resetResult ? `已重置【${resetResult.nickname}】的密码` : ''}
        titleId="reset-password-title"
        maxWidthClass="max-w-sm md:max-w-md"
        hideCloseButton
        dismissible={false}
        bodyClassName="px-5 py-4 space-y-4"
        footer={
          resetResult ? (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  if (await copy(resetResult.password)) {
                    haptic('success');
                    showToast('密码已复制');
                  }
                }}
                className="flex-1 min-h-11 rounded-2xl bg-slate-900 text-white text-sm font-medium cursor-pointer"
              >
                复制密码
              </button>
              <button
                type="button"
                onClick={() => setResetResult(null)}
                className="flex-1 min-h-11 rounded-2xl bg-slate-100 text-slate-600 text-sm font-medium cursor-pointer"
              >
                我已复制，关闭
              </button>
            </div>
          ) : undefined
        }
      >
        {resetResult && (
          <>
            <p className="text-sm text-slate-600">
              请立即复制并转告玩家。关闭后无法再次查看，只能重新重置。
            </p>
            <div className="px-3 py-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-center">
              <span className="text-lg font-medium tracking-widest tabular-nums break-all select-all">
                {resetResult.password}
              </span>
            </div>
          </>
        )}
      </BottomSheet>

      <ConfirmDialog
        open={confirmLogout}
        title="确认退出当前管理员账号？"
        message="退出后需要重新输入账号和密码登录。"
        confirmText="退出登录"
        danger
        onConfirm={() => {
          setConfirmLogout(false);
          void logout();
        }}
        onCancel={() => setConfirmLogout(false)}
      />

      <ConfirmDialog
        open={confirmState !== null}
        title={confirmState?.title || ''}
        message={confirmState?.message || ''}
        confirmText={confirmState?.confirmText}
        danger={confirmState?.danger}
        busy={confirmBusy}
        onConfirm={runConfirm}
        onCancel={() => !confirmBusy && setConfirmState(null)}
      />

      <CopyFallbackModal text={fallback} onClose={clearFallback} />
    </div>
  );
}
