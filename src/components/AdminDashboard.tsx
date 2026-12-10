import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trophy,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiFetch, useGameStore } from '../store/gameStore.ts';
import { CommanderAvatar } from './GameArt.tsx';

type AdminTab = 'users' | 'withdrawals' | 'leaderboard' | 'settings';

interface TransactionRecord {
  id: string;
  kind: string;
  currency: string;
  amount: number;
  status: string;
  txHash: string | null;
  memo: string | null;
  createdAt: number;
}

interface AdminUserRow {
  id: string;
  telegramId: string;
  username: string;
  avatarId: string;
  power: number;
  trophies: number;
  spcBalance: number;
  tonBalance: number;
  crystals: number;
  walletAddress: string | null;
  isWalletVerified: boolean;
  banned: boolean;
  isBanned: boolean;
  shadowBanned: boolean;
  referrerId: string | null;
  totalReferrals: number;
  transactionHistory: TransactionRecord[];
}

interface AdminWithdrawalRow {
  id: string;
  userId: string;
  telegramId: string;
  username?: string;
  toAddress: string;
  amountSpc: number;
  feeSpc: number;
  netSpc: number;
  status: 'PENDING' | 'APPROVED' | 'SENT' | 'CONFIRMED' | 'REJECTED';
  txHash?: string;
  createdAt: number;
  updatedAt: number;
}

interface LeaderboardRow {
  rank: number;
  id: string;
  telegramId: string;
  username: string;
  avatarId: string;
  spcBalance: number;
  tonBalance: number;
  trophies: number;
  power: number;
  isWalletVerified: boolean;
}

function formatDateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '-';
  }
}

export function AdminDashboard({
  standalone = false,
  onClose,
}: {
  standalone?: boolean;
  onClose?: () => void;
}) {
  const user = useGameStore((s) => s.user);
  const showToast = useGameStore((s) => s.showToast);

  const [tab, setTab] = useState<AdminTab>('users');
  const [search, setSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [modalSpc, setModalSpc] = useState('');
  const [modalTon, setModalTon] = useState('');
  const [referralPctInput, setReferralPctInput] = useState('5');
  const [broadcastMsg, setBroadcastMsg] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const enabled = Boolean(user?.isAdmin);

  const {
    data: overview,
    refetch: refetchOverview,
    error: overviewError,
  } = useQuery({
    queryKey: ['admin-overview', user?.telegramId],
    queryFn: () => apiFetch<any>('/api/admin/overview'),
    enabled,
  });

  const { data: usersData, refetch: refetchUsers } = useQuery({
    queryKey: ['admin-users', user?.telegramId],
    queryFn: () => apiFetch<{ users: AdminUserRow[] }>('/api/admin/users'),
    enabled,
  });

  const { data: leaderboardData, refetch: refetchLeaderboard } = useQuery({
    queryKey: ['admin-leaderboard', user?.telegramId],
    queryFn: () => apiFetch<{ leaderboard: LeaderboardRow[] }>('/api/admin/leaderboard'),
    enabled,
  });

  useEffect(() => {
    if (typeof overview?.referralPercentage === 'number') {
      setReferralPctInput(String(overview.referralPercentage));
    }
  }, [overview?.referralPercentage]);

  const allUsers: AdminUserRow[] = usersData?.users || overview?.users || [];
  const selectedUser = allUsers.find((u) => u.id === selectedUserId) || null;

  useEffect(() => {
    if (selectedUser) {
      setModalSpc(String(selectedUser.spcBalance));
      setModalTon(String(selectedUser.tonBalance ?? 0));
    }
  }, [selectedUser?.id, selectedUser?.spcBalance, selectedUser?.tonBalance]);

  const refreshAll = async () => {
    await Promise.all([
      refetchOverview(),
      refetchUsers(),
      refetchLeaderboard(),
    ]);
  };

  const adminPost = async (path: string, body: any, busy?: string) => {
    setActionError(null);
    if (busy) setBusyKey(busy);
    try {
      const res = await apiFetch<any>(path, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      await refreshAll();
      return res;
    } catch (e: any) {
      const msg = e?.message || 'Admin request failed';
      setActionError(msg);
      showToast(msg);
      return null;
    } finally {
      if (busy) setBusyKey(null);
    }
  };

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      showToast('Copied to clipboard');
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
    } catch {
      showToast(text);
    }
  };

  if (!user?.isAdmin) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#0B1117] p-6 text-center text-slate-100">
        <div className="max-w-sm rounded-xl border border-red-500/40 bg-[#131B24] p-6">
          <ShieldAlert className="mx-auto h-9 w-9 text-red-400" />
          <div className="mt-3 text-lg font-bold text-white">Access Restricted</div>
          <p className="mt-1.5 text-xs text-slate-400">
            Admin Console access is verified automatically via the configured{' '}
            <code className="text-cyan-300">ADMIN_TELEGRAM_ID</code>.
          </p>
        </div>
      </div>
    );
  }

  const q = search.trim().toLowerCase();
  const filteredUsers = allUsers.filter((u) => {
    if (!q) return true;
    return (
      u.telegramId.toLowerCase().includes(q) ||
      u.username.toLowerCase().includes(q) ||
      String(u.walletAddress || '').toLowerCase().includes(q) ||
      String(u.referrerId || '').toLowerCase().includes(q)
    );
  });

  const withdrawals: AdminWithdrawalRow[] = overview?.withdrawals || [];
  const leaderboard: LeaderboardRow[] =
    leaderboardData?.leaderboard || overview?.leaderboard || [];
  const treasuryAddress = String(overview?.treasuryAddress || '').trim();

  const shell = (
    <div
      className={`flex w-full flex-col overflow-hidden rounded-xl border border-slate-800 bg-[#0F161F] text-slate-100 shadow-2xl ${
        standalone ? 'h-[94vh] max-w-6xl' : 'max-h-[90vh] max-w-4xl'
      }`}
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-[#131C27] px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-wide text-white uppercase">
              Nova Bot Admin Console
            </h1>
            <div className="font-mono text-[11px] text-slate-400">
              Admin TG ID: <span className="text-cyan-300">{user.telegramId}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {overview && (
            <div className="hidden sm:flex items-center gap-4 text-xs font-medium text-slate-300 mr-2">
              <span>
                Players:{' '}
                <strong className="font-mono text-white tabular-nums">
                  {overview.totalUsers}
                </strong>
              </span>
              <span className="text-slate-600">·</span>
              <span>
                Pending WD:{' '}
                <strong className="font-mono text-amber-300 tabular-nums">
                  {overview.pendingWithdrawals}
                </strong>
              </span>
              <span className="text-slate-600">·</span>
              <span>
                Commission:{' '}
                <strong className="font-mono text-cyan-300 tabular-nums">
                  {overview.referralPercentage ?? 5}%
                </strong>
              </span>
            </div>
          )}

          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
            >
              <X className="h-3.5 w-3.5" />
              Close
            </button>
          ) : (
            <a
              href="/"
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Game
            </a>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-800 bg-[#111922] px-4 py-2 no-scrollbar">
        {[
          { id: 'users' as AdminTab, label: 'Users', icon: Users, count: allUsers.length },
          {
            id: 'withdrawals' as AdminTab,
            label: 'Withdrawals',
            icon: Wallet,
            count: withdrawals.length,
          },
          {
            id: 'leaderboard' as AdminTab,
            label: 'Leaderboard',
            icon: Trophy,
            count: leaderboard.length,
          },
          { id: 'settings' as AdminTab, label: 'Settings', icon: Settings },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                active
                  ? 'border border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border border-transparent text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
              {typeof item.count === 'number' && (
                <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                  ({item.count})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {actionError && (
          <div className="rounded-lg border border-red-500/40 bg-red-950/60 px-3 py-2 text-xs font-medium text-red-200">
            {actionError}
          </div>
        )}

        {overviewError ? (
          <div className="rounded-lg border border-red-500/40 bg-red-950/50 p-4 text-center text-xs text-red-200">
            {(overviewError as Error).message}
          </div>
        ) : !overview ? (
          <div className="py-12 text-center text-xs font-medium text-slate-400">
            Loading Admin Console...
          </div>
        ) : (
          <>
            {/* TAB A: USERS */}
            {tab === 'users' && (
              <div className="space-y-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter by TG ID, username, wallet address, referrer ID..."
                    className="w-full rounded-lg border border-slate-700 bg-[#151F2B] pl-8 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#121A24]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 bg-[#16202C] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        <th className="px-3 py-2.5">TG ID</th>
                        <th className="px-3 py-2.5">Username</th>
                        <th className="px-3 py-2.5 text-right">SPC Balance</th>
                        <th className="px-3 py-2.5 text-right">TON Balance</th>
                        <th className="px-3 py-2.5">Connected Wallet</th>
                        <th className="px-3 py-2.5 text-center">Verified</th>
                        <th className="px-3 py-2.5">Referrer ID</th>
                        <th className="px-3 py-2.5 text-right">Referrals</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredUsers.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-3 py-8 text-center text-slate-500">
                            No matching players found.
                          </td>
                        </tr>
                      ) : (
                        filteredUsers.map((u) => {
                          const isBanned = Boolean(u.isBanned || u.banned);
                          return (
                            <tr
                              key={u.id}
                              onClick={() => setSelectedUserId(u.id)}
                              className="cursor-pointer transition-colors hover:bg-slate-800/50"
                            >
                              <td className="px-3 py-2.5 font-mono text-slate-300 tabular-nums whitespace-nowrap">
                                {u.telegramId}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <div className="flex items-center gap-2">
                                  <CommanderAvatar avatarId={u.avatarId} size={24} />
                                  <span className="font-semibold text-white">{u.username}</span>
                                  {isBanned && (
                                    <span className="text-[10px] font-bold uppercase text-red-400">
                                      · Banned
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono font-semibold text-cyan-300 tabular-nums whitespace-nowrap">
                                {Number(u.spcBalance || 0).toFixed(4)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-200 tabular-nums whitespace-nowrap">
                                {Number(u.tonBalance || 0).toFixed(4)}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-[11px] text-slate-300 max-w-[200px] truncate">
                                {u.walletAddress || '—'}
                              </td>
                              <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                {u.isWalletVerified ? (
                                  <span title="Verified">✅</span>
                                ) : (
                                  <span title="Not Verified">❌</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                                {u.referrerId || '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-200 tabular-nums whitespace-nowrap">
                                {u.totalReferrals}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB B: WITHDRAWALS */}
            {tab === 'withdrawals' && (
              <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#121A24]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#16202C] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <th className="px-3 py-2.5">User ID</th>
                      <th className="px-3 py-2.5 text-right">Amount (SPC)</th>
                      <th className="px-3 py-2.5">Destination Wallet</th>
                      <th className="px-3 py-2.5">Date</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5">TxHash</th>
                      <th className="px-3 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {withdrawals.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                          No withdrawal requests yet.
                        </td>
                      </tr>
                    ) : (
                      withdrawals.map((w) => {
                        const actionable = w.status === 'PENDING' || w.status === 'APPROVED';
                        const statusColor =
                          w.status === 'CONFIRMED' || w.status === 'SENT'
                            ? 'text-emerald-400'
                            : w.status === 'REJECTED'
                              ? 'text-red-400'
                              : 'text-amber-300';
                        const displayStatus =
                          w.status === 'CONFIRMED'
                            ? 'Sent'
                            : w.status.charAt(0) + w.status.slice(1).toLowerCase();

                        return (
                          <tr key={w.id} className="hover:bg-slate-800/40">
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <div className="font-mono text-white tabular-nums">{w.telegramId}</div>
                              <div className="text-[11px] text-slate-400">
                                {w.username || w.userId} · #{w.id}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                              <div className="font-semibold text-cyan-300 tabular-nums">
                                {Number(w.amountSpc).toFixed(4)} SPC
                              </div>
                              <div className="text-[10px] text-slate-400 tabular-nums">
                                Net {Number(w.netSpc).toFixed(4)}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-slate-300 max-w-[180px] truncate">
                              {w.toAddress}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                              {formatDateTime(w.createdAt)}
                            </td>
                            <td className={`px-3 py-2.5 font-semibold whitespace-nowrap ${statusColor}`}>
                              {displayStatus}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400 max-w-[150px] truncate">
                              {w.txHash || '—'}
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              {actionable ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={busyKey === w.id}
                                    onClick={async () => {
                                      const res = await adminPost(
                                        `/api/admin/withdrawals/${w.id}/approve`,
                                        {},
                                        w.id
                                      );
                                      if (res) showToast(`Approved payout: ${res.payout?.txHash || 'Sent'}`);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                                  >
                                    <CheckCircle2 className="h-3 w-3" />
                                    {busyKey === w.id ? 'Sending...' : 'Approve'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyKey === w.id}
                                    onClick={async () => {
                                      const res = await adminPost(
                                        `/api/admin/withdrawals/${w.id}/reject`,
                                        {},
                                        w.id
                                      );
                                      if (res) showToast(`Rejected withdrawal #${w.id}`);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md bg-red-600/90 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                                  >
                                    <XCircle className="h-3 w-3" />
                                    Reject
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[11px] text-slate-500">Processed</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {/* TAB C: TOP 50 LEADERBOARD */}
            {tab === 'leaderboard' && (
              <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#121A24]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#16202C] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <th className="px-3 py-2.5 w-14">Rank</th>
                      <th className="px-3 py-2.5">Player</th>
                      <th className="px-3 py-2.5">TG ID</th>
                      <th className="px-3 py-2.5 text-right">SPC Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {leaderboard.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-8 text-center text-slate-500">
                          No players ranked yet.
                        </td>
                      </tr>
                    ) : (
                      leaderboard.map((row) => (
                        <tr key={row.telegramId} className="hover:bg-slate-800/40">
                          <td className="px-3 py-2.5 font-mono font-bold text-amber-300 tabular-nums">
                            #{row.rank}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-2.5">
                              <CommanderAvatar avatarId={row.avatarId} size={28} />
                              <span className="font-semibold text-white">{row.username}</span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-400 tabular-nums">
                            {row.telegramId}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-cyan-300 tabular-nums">
                            {Number(row.spcBalance).toFixed(4)} SPC
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {/* TAB D: SETTINGS */}
            {tab === 'settings' && (
              <div className="grid gap-4 md:grid-cols-2">
                {/* Treasury Wallet (.env) */}
                <div className="rounded-xl border border-slate-800 bg-[#121A24] p-4 space-y-3">
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                      Treasury Wallet (.env)
                    </h2>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Loaded dynamically from <code>TREASURY_WALLET_ADDRESS</code> in your server environment.
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-700 bg-[#0D141C] px-3 py-2.5">
                    <span className="font-mono text-xs text-cyan-300 break-all">
                      {treasuryAddress || 'Set TREASURY_WALLET_ADDRESS in .env'}
                    </span>
                    {treasuryAddress && (
                      <button
                        type="button"
                        onClick={() => handleCopy(treasuryAddress, 'treasury')}
                        className="shrink-0 rounded-md border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:text-white"
                        aria-label="Copy Treasury Wallet"
                      >
                        {copiedKey === 'treasury' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* Referral Commission */}
                <div className="rounded-xl border border-slate-800 bg-[#121A24] p-4 space-y-3">
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                      Referral Commission
                    </h2>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Commission awarded to referrers when verified recruits earn SPC.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type="number"
                        min={0}
                        max={50}
                        step={0.5}
                        value={referralPctInput}
                        onChange={(e) => setReferralPctInput(e.target.value)}
                        aria-label="Referral Commission Percentage"
                        className="w-full rounded-lg border border-slate-700 bg-[#0D141C] px-3 py-2 pr-8 font-mono text-xs font-semibold text-white focus:border-cyan-500 focus:outline-none"
                      />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-xs text-slate-400">
                        %
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={busyKey === 'ref_pct'}
                      onClick={async () => {
                        const val = Math.max(0, Math.min(50, Number(referralPctInput) || 0));
                        const res = await adminPost(
                          '/api/admin/settings',
                          { referralPercentage: val },
                          'ref_pct'
                        );
                        if (res) showToast(`Referral commission saved: ${val}%`);
                      }}
                      className="rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                    >
                      Save %
                    </button>
                  </div>
                </div>

                {/* System Toggles */}
                <div className="rounded-xl border border-slate-800 bg-[#121A24] p-4 space-y-3">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Economy &amp; Safety Controls
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        adminPost('/api/admin/settings', {
                          doubleMiningActive: !overview.doubleMiningActive,
                        })
                      }
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold text-white ${
                        overview.doubleMiningActive
                          ? 'bg-emerald-600 hover:bg-emerald-500'
                          : 'bg-slate-700 hover:bg-slate-600'
                      }`}
                    >
                      2x Mining: {overview.doubleMiningActive ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        adminPost('/api/admin/settings', {
                          killSwitchSpc: !overview.killSwitchSpc,
                        })
                      }
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold text-white ${
                        overview.killSwitchSpc
                          ? 'bg-red-600 hover:bg-red-500'
                          : 'bg-slate-700 hover:bg-slate-600'
                      }`}
                    >
                      SPC Kill-Switch: {overview.killSwitchSpc ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        adminPost('/api/admin/settings', {
                          maintenanceMode: !overview.maintenanceMode,
                        })
                      }
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold text-white ${
                        overview.maintenanceMode
                          ? 'bg-amber-600 hover:bg-amber-500'
                          : 'bg-slate-700 hover:bg-slate-600'
                      }`}
                    >
                      Maintenance: {overview.maintenanceMode ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>

                {/* Broadcast */}
                <div className="rounded-xl border border-slate-800 bg-[#121A24] p-4 space-y-3">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Player Broadcast
                  </h2>
                  <div className="flex gap-2">
                    <input
                      value={broadcastMsg}
                      onChange={(e) => setBroadcastMsg(e.target.value)}
                      placeholder="Announcement for all commanders..."
                      className="flex-1 rounded-lg border border-slate-700 bg-[#0D141C] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={busyKey === 'broadcast'}
                      onClick={async () => {
                        if (!broadcastMsg.trim()) return;
                        const res = await adminPost(
                          '/api/admin/broadcast',
                          { segment: 'ALL', message: broadcastMsg },
                          'broadcast'
                        );
                        if (res) {
                          setBroadcastMsg('');
                          showToast('Broadcast queued!');
                        }
                      }}
                      className="rounded-lg bg-slate-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-600"
                    >
                      Send
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* USER DETAIL MODAL */}
      {selectedUser && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setSelectedUserId(null)}
        >
          <div
            className="w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden rounded-xl border border-slate-700 bg-[#131C27] text-slate-100 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
              <div className="flex items-center gap-3 min-w-0">
                <CommanderAvatar avatarId={selectedUser.avatarId} size={40} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-white truncate">
                      {selectedUser.username}
                    </span>
                    <span>{selectedUser.isWalletVerified ? '✅' : '❌'}</span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-400">
                    TG ID: {selectedUser.telegramId} · Referrer: {selectedUser.referrerId || 'None'} ·{' '}
                    {selectedUser.totalReferrals} Referrals
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUserId(null)}
                className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:text-white"
                aria-label="Close User Modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Connected Wallet */}
              <div className="rounded-lg border border-slate-800 bg-[#0D141C] p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Connected Wallet Address
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-cyan-300 break-all">
                    {selectedUser.walletAddress || 'No wallet connected'}
                  </span>
                  {selectedUser.walletAddress && (
                    <button
                      type="button"
                      onClick={() => handleCopy(selectedUser.walletAddress!, 'user_wallet')}
                      className="shrink-0 rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:text-white"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Balance Controls & Ban Toggle */}
              <div className="rounded-lg border border-slate-800 bg-[#0D141C] p-3 space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Adjust Balances &amp; Status
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-xs">
                    <span className="font-medium text-slate-300">SPC Balance</span>
                    <input
                      type="number"
                      step="0.0001"
                      min={0}
                      value={modalSpc}
                      onChange={(e) => setModalSpc(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-[#151F2B] px-3 py-2 font-mono text-xs font-semibold text-cyan-300 focus:border-cyan-500 focus:outline-none"
                    />
                  </label>
                  <label className="block text-xs">
                    <span className="font-medium text-slate-300">TON Balance</span>
                    <input
                      type="number"
                      step="0.0001"
                      min={0}
                      value={modalTon}
                      onChange={(e) => setModalTon(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-[#151F2B] px-3 py-2 font-mono text-xs font-semibold text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyKey === `ban_${selectedUser.id}`}
                    onClick={async () => {
                      const nextBanned = !Boolean(selectedUser.isBanned || selectedUser.banned);
                      const res = await adminPost(
                        `/api/admin/users/${selectedUser.id}`,
                        { isBanned: nextBanned },
                        `ban_${selectedUser.id}`
                      );
                      if (res) {
                        showToast(
                          nextBanned
                            ? `Banned ${selectedUser.username}`
                            : `Unbanned ${selectedUser.username}`
                        );
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-white ${
                      selectedUser.isBanned || selectedUser.banned
                        ? 'bg-emerald-600 hover:bg-emerald-500'
                        : 'bg-red-600 hover:bg-red-500'
                    }`}
                  >
                    <Ban className="h-3.5 w-3.5" />
                    {selectedUser.isBanned || selectedUser.banned ? 'Unban User' : 'Ban User'}
                  </button>

                  <button
                    type="button"
                    disabled={busyKey === `save_${selectedUser.id}`}
                    onClick={async () => {
                      const res = await adminPost(
                        `/api/admin/users/${selectedUser.id}`,
                        {
                          spcBalance: Math.max(0, Number(modalSpc) || 0),
                          tonBalance: Math.max(0, Number(modalTon) || 0),
                        },
                        `save_${selectedUser.id}`
                      );
                      if (res) showToast(`Saved balances for ${selectedUser.username}`);
                    }}
                    className="rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                  >
                    {busyKey === `save_${selectedUser.id}` ? 'Saving...' : 'Save Balances'}
                  </button>
                </div>
              </div>

              {/* Transaction History */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Transaction History
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-800 bg-[#0D141C]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 bg-[#16202C] text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Type</th>
                        <th className="px-3 py-2">Asset</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">TxHash / Memo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {(selectedUser.transactionHistory || []).length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-3 py-5 text-center text-slate-500">
                            No transactions recorded for this player.
                          </td>
                        </tr>
                      ) : (
                        selectedUser.transactionHistory.map((tx) => (
                          <tr key={tx.id}>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                              {formatDateTime(tx.createdAt)}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                              {tx.kind.replace('_', ' ')}
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold text-cyan-300">
                              {tx.currency}
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${
                                tx.amount < 0 ? 'text-amber-300' : 'text-emerald-300'
                              }`}
                            >
                              {tx.amount > 0 ? '+' : ''}
                              {Number(tx.amount).toFixed(4)}
                            </td>
                            <td className="px-3 py-2 text-emerald-400">{tx.status}</td>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-400 max-w-[160px] truncate">
                              {tx.txHash || tx.memo || '—'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (standalone) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#090D12] p-2 sm:p-4">
        {shell}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2 sm:p-4 backdrop-blur-sm">
      {shell}
    </div>
  );
}
