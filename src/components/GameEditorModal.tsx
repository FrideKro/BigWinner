'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Wand2, Plus, Minus, X, Coins, Keyboard } from 'lucide-react';
import { PlayerAvatar } from './PlayerAvatar';
import { ConfirmDialog } from './ConfirmDialog';
import { BottomSheet } from './BottomSheet';
import { ScoreKeypad } from './ScoreKeypad';
import { toDatetimeLocalValue, toTodayDatetimeLocalValue, shanghaiInputToIso } from '@/lib/format';
import { MAX_GAME_NOTE_LENGTH } from '@/lib/profileValidation';
import { apiMutate } from '@/lib/apiClient';
import { haptic } from '@/lib/haptics';

export interface GameRecordInput {
  userId: number;
  nickname: string;
  avatarColor: string;
  amount: number | null; // null 表示未填
}

export interface GameEditorInitial {
  id?: number;
  playedAt: string;
  roomFee: number;
  note: string;
  records: Array<{ userId: number; amount: number }>;
}

export interface PlayerOption {
  id: number;
  nickname: string;
  avatarColor: string;
  isActive?: boolean;
  /** 临时玩家：照常参与记账，但不进总榜与成就（AppShell.PlayerListItem 兼容传入） */
  role?: string;
}

interface GameEditorModalProps {
  open: boolean;
  players: PlayerOption[];
  defaultRoomFee: number;
  initial?: GameEditorInitial | null;
  getAvatarImage?: (userId: number) => string | null;
  onClose: () => void;
  onSaved: () => void;
}

type ActiveField = { kind: 'player'; userId: number } | { kind: 'roomFee' } | null;

export function GameEditorModal({
  open,
  players,
  defaultRoomFee,
  initial,
  getAvatarImage,
  onClose,
  onSaved,
}: GameEditorModalProps) {
  const [modalPlayers, setModalPlayers] = useState<PlayerOption[]>(players);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  // rawAmounts 存非负数值，null 为未填
  const [rawAmounts, setRawAmounts] = useState<Record<number, number | null>>({});
  // signs 单独存正负号：1 为赢，-1 为输
  const [signs, setSigns] = useState<Record<number, 1 | -1>>({});
  const [roomFee, setRoomFee] = useState<number>(defaultRoomFee);
  const [roomFeeStr, setRoomFeeStr] = useState<string>(String(defaultRoomFee));
  const [playedAt, setPlayedAt] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>('');
  const [dirty, setDirty] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [activeField, setActiveField] = useState<ActiveField>(null);

  const prevOpenRef = useRef(false);
  const prevInitialIdRef = useRef<number | undefined>(undefined);
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const roomFeeRowRef = useRef<HTMLDivElement>(null);

  const isEdit = Boolean(initial?.id);

  // 同步外部传入的 players（AppShell 刷新后自动更新，弹窗不再自己发请求）
  useEffect(() => {
    if (players && players.length > 0) {
      setModalPlayers(players);
    }
  }, [players]);

  // 初始化表单（仅在打开弹窗或切换编辑场次时重置，避免被后台拉取玩家覆盖用户输入）
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const initialChanged = initial?.id !== prevInitialIdRef.current;
    prevOpenRef.current = open;
    prevInitialIdRef.current = initial?.id;

    if (!open) return;
    if (!justOpened && !initialChanged) return;

    setError('');
    setSaving(false);
    setDirty(false);
    setConfirmClose(false);
    setActiveField(null);

    if (initial) {
      const ids = initial.records.map((r) => r.userId);
      setSelectedIds(ids);

      const rMap: Record<number, number | null> = {};
      const sMap: Record<number, 1 | -1> = {};

      initial.records.forEach((r) => {
        rMap[r.userId] = Math.abs(r.amount);
        sMap[r.userId] = r.amount < 0 ? -1 : 1;
      });

      setRawAmounts(rMap);
      setSigns(sMap);
      setRoomFee(initial.roomFee);
      setRoomFeeStr(String(initial.roomFee));

      const d = new Date(initial.playedAt);
      setPlayedAt(Number.isNaN(d.getTime()) ? toDatetimeLocalValue() : toDatetimeLocalValue(d));
      setNote(initial.note || '');
    } else {
      // 新建：默认选择活跃玩家的前 4 名
      const pool = modalPlayers.length > 0 ? modalPlayers : players;
      const activePlayers = pool.filter((p) => p.isActive !== false);
      const first4 = activePlayers.slice(0, 4).map((p) => p.id);

      setSelectedIds(first4);
      const rMap: Record<number, number | null> = {};
      const sMap: Record<number, 1 | -1> = {};
      first4.forEach((id) => {
        rMap[id] = null;
        sMap[id] = 1;
      });
      setRawAmounts(rMap);
      setSigns(sMap);
      setRoomFee(defaultRoomFee);
      setRoomFeeStr(String(defaultRoomFee));
      // 新建默认今日 14:00（上海时间），贴合傍晚开局习惯
      setPlayedAt(toTodayDatetimeLocalValue(14));
      setNote('');
    }
    // 故意不依赖 players/modalPlayers：仅在打开弹窗或切换编辑场次时重置表单
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial, defaultRoomFee]);

  // 键盘激活某行时将其平滑滚动进可视区，避免被底部数字键盘遮挡
  useEffect(() => {
    if (!activeField) return;
    if (activeField.kind === 'roomFee') {
      roomFeeRowRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    const rowEl = rowRefs.current.get(activeField.userId);
    rowEl?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [activeField]);

  // 计算每位玩家的带符号最终金额
  const signedAmounts = useMemo(() => {
    const map: Record<number, number | null> = {};
    for (const id of selectedIds) {
      const val = rawAmounts[id];
      if (val === null || val === undefined) {
        map[id] = null;
      } else {
        const s = signs[id] ?? 1;
        map[id] = s * val;
      }
    }
    return map;
  }, [selectedIds, rawAmounts, signs]);

  // 当前最高正分（用于皇冠预览）
  const maxPositiveScore = useMemo(() => {
    const values = selectedIds
      .map((id) => signedAmounts[id])
      .filter((v): v is number => v !== null && v !== undefined && v > 0);
    return values.length > 0 ? Math.max(...values) : 0;
  }, [selectedIds, signedAmounts]);

  const playerSum = useMemo(() => {
    return selectedIds.reduce((acc, id) => acc + (signedAmounts[id] ?? 0), 0);
  }, [selectedIds, signedAmounts]);

  const balance = playerSum + roomFee; // 应为 0
  const isBalanced = balance === 0;

  const allFilled = useMemo(
    () =>
      selectedIds.length >= 2 &&
      selectedIds.every((id) => rawAmounts[id] !== null && rawAmounts[id] !== undefined) &&
      roomFee >= 0,
    [selectedIds, rawAmounts, roomFee],
  );

  const requestClose = useCallback(() => {
    if (saving) return;
    if (dirty) {
      setConfirmClose(true);
      return;
    }
    onClose();
  }, [saving, dirty, onClose]);

  function togglePlayer(id: number) {
    haptic('light');
    setDirty(true);
    if (selectedIds.includes(id)) {
      setSelectedIds(selectedIds.filter((x) => x !== id));
      setRawAmounts((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      if (activeField?.kind === 'player' && activeField.userId === id) {
        setActiveField(null);
      }
    } else {
      setSelectedIds([...selectedIds, id]);
      setRawAmounts((prev) => ({ ...prev, [id]: null }));
      setSigns((prev) => ({ ...prev, [id]: 1 }));
    }
  }

  function setRawAmount(id: number, val: number | null) {
    setDirty(true);
    setRawAmounts((prev) => ({ ...prev, [id]: val }));
  }

  function setPlayerSign(id: number, sign: 1 | -1) {
    setDirty(true);
    setSigns((prev) => ({ ...prev, [id]: sign }));
  }

  // 一键配平指定玩家：该玩家 = -(其他人总和 + 房费)
  function balancePlayer(id: number) {
    const othersSum = selectedIds
      .filter((x) => x !== id)
      .reduce((acc, x) => acc + (signedAmounts[x] ?? 0), 0);
    const target = -(othersSum + roomFee);

    setPlayerSign(id, target < 0 ? -1 : 1);
    setRawAmount(id, Math.abs(target));
  }

  // 一键反算房费：房费 = -(所有玩家总和)
  function balanceRoomFee() {
    const fee = -playerSum;
    if (fee < 0) {
      haptic('warning');
      setError('玩家合计为赢，房费不能为负——请检查各玩家输赢方向');
      return;
    }
    setError('');
    setDirty(true);
    setRoomFee(fee);
    setRoomFeeStr(String(fee));
  }

  function handleRoomFeeInput(str: string) {
    const cleaned = str.replace(/[^0-9]/g, '');
    setDirty(true);
    setRoomFeeStr(cleaned);
    setRoomFee(cleaned === '' ? 0 : parseInt(cleaned, 10));
  }

  function handleRoomFeeValueChange(val: number | null) {
    const next = val === null ? 0 : val;
    setDirty(true);
    setRoomFee(next);
    setRoomFeeStr(val === null ? '' : String(next));
  }

  function handleNextField() {
    if (selectedIds.length === 0) return;
    if (!activeField || activeField.kind === 'roomFee') {
      setActiveField({ kind: 'player', userId: selectedIds[0] });
      return;
    }
    const idx = selectedIds.indexOf(activeField.userId);
    const nextIdx = (idx + 1) % selectedIds.length;
    setActiveField({ kind: 'player', userId: selectedIds[nextIdx] });
  }

  async function handleSave() {
    setError('');
    if (!playedAt) {
      setError('请选择开局时间');
      return;
    }
    const playedAtIso = shanghaiInputToIso(playedAt);
    if (!playedAtIso) {
      setError('开局时间格式无效');
      return;
    }
    if (selectedIds.length < 2) {
      setError('每场至少需要 2 名玩家');
      return;
    }
    if (!allFilled) {
      setError('请填写所有已选玩家的输赢金额');
      return;
    }
    if (!isBalanced) {
      setError(`未配平：玩家合计 ${playerSum} + 房费 ${roomFee} = ${balance}，需为 0`);
      return;
    }

    const payload = {
      playedAt: playedAtIso,
      roomFee,
      note,
      records: selectedIds.map((id) => ({
        userId: id,
        amount: signedAmounts[id] as number,
      })),
    };

    setSaving(true);
    try {
      await apiMutate(
        isEdit ? `/api/games/${initial!.id}` : '/api/games',
        isEdit ? 'PUT' : 'POST',
        payload,
      );
      haptic('success');
      onSaved();
    } catch (err) {
      haptic('warning');
      setError(err instanceof Error ? err.message : '保存失败');
      setSaving(false);
    }
  }

  // 本场玩家映射，若玩家已被隐藏但本场包含他，也能正常显示
  const playerMap = new Map(modalPlayers.map((p) => [p.id, p]));
  const selectedPlayers = selectedIds.map(
    (id) =>
      playerMap.get(id) || {
        id,
        nickname: `玩家 #${id}`,
        avatarColor: 'slate',
        isActive: false,
      },
  );

  // 未选玩家候选（仅显示启用中的玩家）
  const availablePlayers = modalPlayers.filter(
    (p) => p.isActive !== false && !selectedIds.includes(p.id),
  );

  const activePlayer =
    activeField?.kind === 'player'
      ? (selectedPlayers.find((p) => p.id === activeField.userId) ?? null)
      : null;

  const footerContent = (
    <div className={activeField ? 'space-y-1.5' : 'space-y-2.5'}>
      {error && (
        <div
          role="alert"
          className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2"
        >
          {error}
        </div>
      )}

      {/* 内置定制牌桌数字键盘 */}
      {activeField && (activeField.kind === 'roomFee' || activePlayer) && (
        <ScoreKeypad
          targetLabel={activeField.kind === 'roomFee' ? '本场房费' : activePlayer!.nickname}
          isRoomFee={activeField.kind === 'roomFee'}
          sign={activeField.kind === 'roomFee' ? 1 : (signs[activePlayer!.id] ?? 1)}
          rawValue={
            activeField.kind === 'roomFee'
              ? roomFeeStr === ''
                ? null
                : roomFee
              : (rawAmounts[activePlayer!.id] ?? null)
          }
          balance={balance}
          allFilled={allFilled}
          onSignChange={(nextSign) => {
            if (activeField.kind === 'player') {
              setPlayerSign(activeField.userId, nextSign);
            }
          }}
          onValueChange={(nextVal) => {
            if (activeField.kind === 'roomFee') {
              handleRoomFeeValueChange(nextVal);
            } else {
              setRawAmount(activeField.userId, nextVal);
            }
          }}
          onQuickBalance={() => {
            if (activeField.kind === 'roomFee') {
              balanceRoomFee();
            } else {
              balancePlayer(activeField.userId);
            }
          }}
          onNext={handleNextField}
          onCollapse={() => setActiveField(null)}
        />
      )}

      {/* 配平状态条（键盘展开时紧凑显示，始终保持完整配平摘要可见） */}
      <div
        aria-live="polite"
        className={`flex flex-col items-start gap-0.5 px-3.5 rounded-2xl text-sm font-medium xs:flex-row xs:items-center xs:justify-between ${
          activeField ? 'py-1.5' : 'py-2.5'
        } ${
          isBalanced && allFilled
            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
            : 'bg-slate-100 text-slate-600'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          {isBalanced && allFilled ? (
            <>
              <Check size={16} className="shrink-0" />
              <span>账目已配平 ✓</span>
            </>
          ) : (
            <>
              <Wand2 size={16} className="shrink-0" />
              <span className="truncate">
                {selectedIds.length < 2
                  ? '请至少选择 2 名玩家'
                  : allFilled
                    ? `还差 ${balance > 0 ? `+${balance}` : balance} 待配平`
                    : '请填完所有玩家金额'}
              </span>
            </>
          )}
        </span>
        <span className="shrink-0 text-xs font-normal whitespace-nowrap tabular-nums">
          玩家合计 {playerSum > 0 ? `+${playerSum}` : playerSum} ＋ 房费 +{roomFee}
        </span>
      </div>

      <button
        type="button"
        onClick={handleSave}
        disabled={saving || !isBalanced || !allFilled}
        className={`w-full min-h-12 rounded-2xl text-base font-medium transition cursor-pointer ${
          isBalanced && allFilled && !saving
            ? 'bg-gradient-to-r from-amber-500 via-red-600 to-rose-600 text-white shadow-gold-glow active:scale-[0.99]'
            : 'bg-slate-200 text-slate-500 cursor-not-allowed'
        }`}
      >
        {saving ? '保存中…' : isEdit ? '保存修改' : '确认记账'}
      </button>
    </div>
  );

  return (
    <>
      <BottomSheet
        open={open}
        onClose={requestClose}
        title={isEdit ? '编辑场次战绩' : '记一局'}
        titleId="game-editor-title"
        closeLabel="关闭记账弹窗"
        dismissible={!saving}
        maxWidthClass="max-w-lg md:max-w-2xl"
        trapActive={!confirmClose}
        disableEscape={confirmClose}
        bodyClassName="px-5 py-4 space-y-5"
        footer={footerContent}
      >
        {/* 时间与备注 */}
        <div className="grid grid-cols-1 xs:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="game-played-at"
              className="text-sm font-medium text-slate-600 mb-1 block"
            >
              开局时间
            </label>
            <input
              id="game-played-at"
              type="datetime-local"
              value={playedAt}
              onFocus={() => setActiveField(null)}
              onChange={(e) => {
                setDirty(true);
                setPlayedAt(e.target.value);
              }}
              className="w-full px-3 py-2.5 rounded-2xl border border-slate-200 text-base bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
          </div>
          <div>
            <label htmlFor="game-note" className="text-sm font-medium text-slate-600 mb-1 block">
              备注
            </label>
            <input
              id="game-note"
              type="text"
              value={note}
              maxLength={MAX_GAME_NOTE_LENGTH}
              onFocus={() => setActiveField(null)}
              onChange={(e) => {
                setDirty(true);
                setNote(e.target.value);
              }}
              placeholder="如：茶楼 / 常规局"
              className="w-full px-3 py-2.5 rounded-2xl border border-slate-200 text-base bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
          </div>
        </div>

        {/* 选人区：已上桌与候选池分层，降低误删风险 */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium text-slate-600">
              本场玩家（已选 {selectedIds.length} 人）
            </label>
            <span className="text-xs text-slate-500">至少 2 人</span>
          </div>

          <div className="flex flex-wrap gap-2">
            {selectedPlayers.map((p) => {
              const filled = rawAmounts[p.id] !== null && rawAmounts[p.id] !== undefined;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => togglePlayer(p.id)}
                  aria-pressed
                  aria-label={`移除 ${p.nickname}${p.role === 'TEMP_PLAYER' ? '（临时玩家）' : ''}`}
                  className="flex items-center gap-1.5 pl-1 pr-2.5 py-1 min-h-10 rounded-full bg-slate-900 text-white text-sm font-medium shadow-sm active:scale-95 transition cursor-pointer"
                >
                  <PlayerAvatar
                    nickname={p.nickname}
                    color={p.avatarColor}
                    size="sm"
                    src={getAvatarImage?.(p.id) ?? null}
                  />
                  <span>{p.nickname}</span>
                  {p.role === 'TEMP_PLAYER' && (
                    <span className="px-1 rounded bg-white/20 text-xs leading-4">临</span>
                  )}
                  {filled && (
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                  )}
                  <X size={13} className="text-slate-400" />
                </button>
              );
            })}
          </div>

          {availablePlayers.length > 0 && (
            <div className="pt-2.5 border-t border-dashed border-slate-200/90 space-y-1.5">
              <span className="text-xs text-slate-400 block">点此加入同桌玩家</span>
              <div className="flex flex-wrap gap-2">
                {availablePlayers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => togglePlayer(p.id)}
                    aria-pressed={false}
                    aria-label={`加入 ${p.nickname}${p.role === 'TEMP_PLAYER' ? '（临时玩家）' : ''}`}
                    className="flex items-center gap-1.5 pl-1 pr-2.5 py-1 min-h-10 rounded-full bg-white text-slate-700 text-sm font-medium border border-slate-200 hover:border-amber-300 active:scale-95 transition cursor-pointer"
                  >
                    <PlayerAvatar
                      nickname={p.nickname}
                      color={p.avatarColor}
                      size="sm"
                      src={getAvatarImage?.(p.id) ?? null}
                    />
                    <span>{p.nickname}</span>
                    {p.role === 'TEMP_PLAYER' && (
                      <span className="px-1 rounded bg-slate-100 text-slate-500 text-xs leading-4">
                        临
                      </span>
                    )}
                    <Plus size={13} className="text-slate-400" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 房费 */}
        <div
          ref={roomFeeRowRef}
          className={`p-3 rounded-2xl border transition ${
            activeField?.kind === 'roomFee'
              ? 'bg-amber-50/90 border-amber-400 ring-2 ring-amber-200/80'
              : 'bg-amber-50/50 border-amber-200/60'
          }`}
        >
          <label
            htmlFor="game-room-fee"
            className="text-sm font-medium text-amber-800 mb-2 flex items-center gap-1.5"
          >
            <Coins size={15} className="text-amber-600" />
            <span>本场房费（固定赢家）</span>
          </label>
          <div className="flex items-center gap-2">
            <div className="flex-1 relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-amber-600 text-sm font-medium">
                +
              </span>
              <input
                id="game-room-fee"
                type="text"
                inputMode="none"
                value={roomFeeStr}
                onFocus={() => setActiveField({ kind: 'roomFee' })}
                onClick={() => setActiveField({ kind: 'roomFee' })}
                onChange={(e) => handleRoomFeeInput(e.target.value)}
                placeholder="0"
                aria-label="本场房费"
                className="w-full pl-7 pr-3 py-2 min-h-11 rounded-xl border border-amber-200/90 text-base bg-white focus:outline-none focus:ring-2 focus:ring-amber-400 font-semibold text-amber-700 tabular-nums"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                haptic('success');
                balanceRoomFee();
              }}
              className="shrink-0 min-h-11 px-3.5 rounded-xl bg-white border border-amber-200 text-amber-800 text-sm font-medium flex items-center gap-1.5 active:scale-95 transition cursor-pointer"
            >
              <Wand2 size={14} />
              <span>反算房费</span>
            </button>
          </div>
        </div>

        {/* 各玩家输赢 */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-slate-600">各玩家本场输赢</span>
            <span className="inline-flex items-center gap-1 text-xs text-slate-400">
              <Keyboard size={13} />
              点金额唤起专属键盘
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5">
            {selectedPlayers.map((p) => {
              const currentSign = signs[p.id] ?? 1;
              const rawVal = rawAmounts[p.id];
              const isFilled = rawVal !== null && rawVal !== undefined;
              const signedVal = signedAmounts[p.id];
              const isBigWinner =
                isFilled && maxPositiveScore > 0 && signedVal === maxPositiveScore;
              const isActive = activeField?.kind === 'player' && activeField.userId === p.id;

              return (
                <div
                  key={p.id}
                  ref={(el) => {
                    if (el) {
                      rowRefs.current.set(p.id, el);
                    } else {
                      rowRefs.current.delete(p.id);
                    }
                  }}
                  className={`flex flex-wrap items-center gap-2.5 p-2.5 rounded-2xl border transition ${
                    isActive
                      ? 'bg-white border-amber-400 ring-2 ring-amber-200/80 shadow-card'
                      : isBigWinner
                        ? 'bg-amber-50/70 border-amber-300/90 ring-1 ring-amber-200/70'
                        : 'bg-white border-slate-200/70'
                  }`}
                >
                  <PlayerAvatar
                    nickname={p.nickname}
                    color={p.avatarColor}
                    size="md"
                    isBigWinner={isBigWinner}
                    src={getAvatarImage?.(p.id) ?? null}
                  />
                  <div className="flex-1 min-w-[68px]">
                    <div className="text-base font-medium text-slate-900 truncate flex items-center gap-1">
                      <span className="truncate">{p.nickname}</span>
                    </div>
                    {isBigWinner && (
                      <span className="text-xs text-amber-600 font-medium">👑 大赢家</span>
                    )}
                  </div>

                  {/* 正负号 / 金额 / 配平：触控区域均达到 44px */}
                  <div className="ml-auto flex items-center gap-1.5">
                    <div className="flex rounded-xl overflow-hidden border border-slate-200 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          haptic('light');
                          setPlayerSign(p.id, 1);
                        }}
                        aria-label={`${p.nickname} 本场为赢`}
                        aria-pressed={currentSign === 1}
                        className={`flex min-h-11 min-w-10 items-center justify-center transition cursor-pointer ${
                          currentSign === 1
                            ? 'bg-red-600 text-white'
                            : 'bg-white text-slate-500 hover:text-red-500'
                        }`}
                      >
                        <Plus size={15} strokeWidth={2.5} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          haptic('light');
                          setPlayerSign(p.id, -1);
                        }}
                        aria-label={`${p.nickname} 本场为输`}
                        aria-pressed={currentSign === -1}
                        className={`flex min-h-11 min-w-10 items-center justify-center transition cursor-pointer ${
                          currentSign === -1
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white text-slate-500 hover:text-emerald-500'
                        }`}
                      >
                        <Minus size={15} strokeWidth={2.5} />
                      </button>
                    </div>

                    {/* 绝对值金额输入：inputMode="none" 阻止手机弹出系统键盘 */}
                    <input
                      type="text"
                      inputMode="none"
                      value={rawVal === null || rawVal === undefined ? '' : String(rawVal)}
                      onFocus={() => setActiveField({ kind: 'player', userId: p.id })}
                      onClick={() => setActiveField({ kind: 'player', userId: p.id })}
                      onChange={(e) => {
                        const cleaned = e.target.value.replace(/[^0-9]/g, '');
                        if (cleaned === '') {
                          setRawAmount(p.id, null);
                        } else {
                          setRawAmount(p.id, parseInt(cleaned, 10));
                        }
                      }}
                      placeholder="金额"
                      aria-label={`${p.nickname} 本场金额`}
                      className={`w-[76px] min-h-11 px-2 py-1.5 rounded-xl border text-right text-base font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-400 ${
                        !isFilled
                          ? 'border-slate-200 bg-slate-50 text-slate-700'
                          : currentSign === 1
                            ? 'border-red-200 bg-red-50 text-red-600'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-600'
                      }`}
                    />

                    {/* 配平此玩家 */}
                    <button
                      type="button"
                      onClick={() => {
                        haptic('success');
                        balancePlayer(p.id);
                      }}
                      title="按其他人+房费自动配平"
                      aria-label={`配平 ${p.nickname}`}
                      className="shrink-0 flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-slate-900 text-amber-300 active:scale-95 transition cursor-pointer"
                    >
                      <Wand2 size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={confirmClose}
        title="放弃本次录入？"
        message="已填写的时间、玩家与金额不会保存。"
        confirmText="放弃"
        danger
        onConfirm={() => {
          setConfirmClose(false);
          setActiveField(null);
          onClose();
        }}
        onCancel={() => setConfirmClose(false)}
      />
    </>
  );
}
