import { useEffect, useState } from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  GitBranch,
  Upload,
  ScanLine,
  Bell,
  Activity,
  Database,
  ArrowUpRight,
  ShieldCheck,
} from 'lucide-react';
import type { Alert, Activity as ActivityType, BackendOverviewSummary } from '../types';
import { fetchOverviewSummary } from '../services/api';
import { useAuth } from '../context/AuthContext';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(' ');
}

interface StatCardProps {
  title: string;
  value: string;
  subtitle: string;
  valueClass: string;
  trend?: string;
  index: number;
}

function StatCard({ title, value, subtitle, valueClass, trend, index }: StatCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.1, duration: 0.4, ease: 'easeOut' }}
      className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 flex flex-col gap-3 shadow-sm"
    >
      <span className="text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        {title}
      </span>
      <div className="flex items-end justify-between">
        <span className={cn('text-3xl font-bold', valueClass)}>{value}</span>
        {trend && (
          <span className="flex items-center gap-0.5 text-xs text-emerald-500 font-medium">
            <ArrowUpRight className="w-3.5 h-3.5" />
            {trend}
          </span>
        )}
      </div>
      <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate">{subtitle}</span>
    </motion.div>
  );
}

function SeverityBadge({ severity }: { severity: Alert['severity'] }) {
  const map: Record<Alert['severity'], string> = {
    info: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
    warning: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
    error: 'bg-red-500/10 text-red-500 border-red-500/20',
    critical: 'bg-rose-500/15 text-rose-500 border-rose-500/30',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border capitalize',
        map[severity] || map.info,
      )}
    >
      {severity}
    </span>
  );
}

function ActivityIcon({ type }: { type: ActivityType['type'] }) {
  const map: Record<ActivityType['type'], React.ReactNode> = {
    upload: <Upload className="w-4 h-4 text-indigo-500" />,
    scan: <ScanLine className="w-4 h-4 text-emerald-500" />,
    alert: <AlertTriangle className="w-4 h-4 text-amber-500" />,
    pipeline: <GitBranch className="w-4 h-4 text-blue-500" />,
    report: <Bell className="w-4 h-4 text-purple-500" />,
  };
  return (
    <div className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center flex-shrink-0">
      {map[type] ?? <Activity className="w-4 h-4 text-zinc-400" />}
    </div>
  );
}

// ─── Main Page ─────────────────────────────────────────────────────────────────

export default function OverviewPage() {
  const { user, activeOrg } = useAuth();
  const [hour, setHour] = useState(() => new Date().getHours());
  const [backendSummary, setBackendSummary] = useState<BackendOverviewSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const id = setInterval(() => setHour(new Date().getHours()), 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setIsLoading(true);
    fetchOverviewSummary()
      .then((data) => setBackendSummary(data))
      .catch((err) => console.error('[Overview] Error loading summary:', err))
      .finally(() => setIsLoading(false));
  }, [activeOrg?.id]);

  const greeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  // Obtain user display name strictly from authenticated profile (no hardcoded identities)
  const displayName = user?.full_name
    ? user.full_name.split(' ')[0]
    : (user?.email ? user.email.split('@')[0] : 'Workspace Member');

  const hasDatasets = (backendSummary?.total_datasets ?? 0) > 0;
  const hasPipelines = (backendSummary?.pipeline_summary?.total ?? 0) > 0;

  const statCards: StatCardProps[] = [
    {
      title: 'Overall Quality Score',
      value: hasDatasets
        ? `${Math.round(backendSummary!.average_quality_score)}/100`
        : (isLoading ? '...' : '0/100'),
      subtitle: hasDatasets
        ? `Across ${backendSummary!.total_datasets} profiled dataset${backendSummary!.total_datasets === 1 ? '' : 's'}`
        : 'No datasets monitored yet',
      valueClass: hasDatasets
        ? (backendSummary!.average_quality_score >= 80 ? 'text-emerald-500' : 'text-amber-500')
        : 'text-zinc-400',
      index: 0,
    },
    {
      title: 'Datasets Monitored',
      value: `${backendSummary?.total_datasets ?? 0}`,
      subtitle: hasDatasets
        ? `${backendSummary!.total_records_monitored.toLocaleString()} total rows monitored`
        : 'Ready for data ingestion',
      valueClass: 'text-indigo-500',
      index: 1,
    },
    {
      title: 'Active Anomalies',
      value: `${backendSummary?.total_anomalies ?? 0}`,
      subtitle: (backendSummary?.critical_anomalies ?? 0) > 0
        ? `${backendSummary!.critical_anomalies} critical outlier${backendSummary!.critical_anomalies === 1 ? '' : 's'} detected`
        : 'Zero critical issues detected',
      valueClass: (backendSummary?.total_anomalies ?? 0) > 0 ? 'text-amber-500' : 'text-emerald-500',
      index: 2,
    },
    {
      title: 'Pipeline Health',
      value: hasPipelines
        ? `${Math.round(backendSummary!.pipeline_health_score)}%`
        : '100%',
      subtitle: hasPipelines
        ? `${backendSummary!.pipeline_summary.active} active · ${backendSummary!.pipeline_summary.degraded + backendSummary!.pipeline_summary.error} attention needed`
        : 'No streaming pipelines configured',
      valueClass: hasPipelines && backendSummary!.pipeline_health_score < 75 ? 'text-amber-500' : 'text-blue-500',
      index: 3,
    },
  ];

  const activities = backendSummary?.recent_activities || [];
  const alerts = backendSummary?.recent_alerts || [];
  const trendData = backendSummary?.quality_trend || [];

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 p-6 space-y-6">
      {/* Header */}
      <motion.div
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
      >
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100">
          {greeting}, {displayName} 👋
        </h1>
        <p className="text-zinc-500 dark:text-zinc-400 mt-1 text-sm">
          Real-time observability and data health summary for{' '}
          <span className="font-semibold text-zinc-700 dark:text-zinc-300">
            {activeOrg?.name || 'your workspace'}
          </span>
          .
        </p>
      </motion.div>

      {/* Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((card) => (
          <StatCard key={card.title} {...card} />
        ))}
      </div>

      {/* Main Grid: Quality Chart (2/3) + Activity (1/3) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Quality Trend Chart */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2, duration: 0.4 }}
          className="lg:col-span-2 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 flex flex-col gap-4 shadow-sm"
        >
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Quality Score Trajectory
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Historical health performance across genuine ingested dataset contracts
            </p>
          </div>

          <div className="h-64 w-full flex items-center justify-center">
            {trendData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={trendData}
                  margin={{ top: 8, right: 8, left: -20, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="scoreGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#6366f1" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#6366f1" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="#3f3f46"
                    opacity={0.3}
                  />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: '#71717a', fontSize: 11 }}
                    axisLine={{ stroke: '#3f3f46', opacity: 0.4 }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tick={{ fill: '#71717a', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => `${v}`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#18181b',
                      borderColor: '#27272a',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#f4f4f5',
                    }}
                    formatter={(val: any) => [`${val}%`, 'Quality Score']}
                  />
                  <Area
                    type="monotone"
                    dataKey="score"
                    stroke="#6366f1"
                    strokeWidth={2}
                    fill="url(#scoreGrad)"
                    dot={{ r: 3, fill: '#6366f1' }}
                    activeDot={{ r: 5, fill: '#818cf8' }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex flex-col items-center justify-center text-center p-6 space-y-2">
                <div className="w-10 h-10 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-400">
                  <Database size={18} />
                </div>
                <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                  No Quality Score Trajectory Yet
                </p>
                <p className="text-xs text-zinc-500 max-w-sm">
                  Upload CSV, JSON, or Excel datasets via the Datasets tab to generate continuous quality trend analysis.
                </p>
              </div>
            )}
          </div>
        </motion.div>

        {/* Recent Activity */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3, duration: 0.4 }}
          className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 flex flex-col gap-4 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Recent Activity
            </h2>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              Live Audit Log
            </span>
          </div>

          <div className="space-y-3 divide-y divide-zinc-100 dark:divide-zinc-800/80">
            {activities.length > 0 ? (
              activities.map((act) => (
                <div key={act.id} className="pt-3 first:pt-0 flex items-start gap-3">
                  <ActivityIcon type={act.type} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200 truncate">
                      {act.title}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                      {act.description}
                    </p>
                    <div className="flex items-center justify-between mt-1 text-[11px] text-zinc-400 dark:text-zinc-500">
                      <span>{act.timestamp}</span>
                      {act.user && <span className="font-mono truncate max-w-[120px]">{act.user}</span>}
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="py-8 text-center text-xs text-zinc-500">
                No recent activity logged in this workspace. Ingest datasets or launch a streaming pipeline to start audit events.
              </div>
            )}
          </div>
        </motion.div>
      </div>

      {/* Recent Alerts */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.35, duration: 0.4 }}
        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-4 shadow-sm"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Active Alerts & Diagnostics
            </h2>
            {alerts.length > 0 && (
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            )}
          </div>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Automated System Telemetry
          </span>
        </div>

        <div className="space-y-2">
          {alerts.length > 0 ? (
            alerts.map((alert) => (
              <div
                key={alert.id}
                className="flex items-center justify-between p-3 rounded-lg bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/80 dark:border-zinc-800 gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <SeverityBadge severity={alert.severity} />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200 truncate">
                      {alert.title}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                      {alert.description}
                    </p>
                  </div>
                </div>
                <span className="text-xs text-zinc-400 dark:text-zinc-500 whitespace-nowrap flex-shrink-0">
                  {alert.timestamp}
                </span>
              </div>
            ))
          ) : (
            <div className="p-4 rounded-lg bg-emerald-500/5 border border-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center gap-2 text-xs">
              <ShieldCheck size={16} />
              All systems nominal. Zero unresolved telemetry alerts or critical data anomalies detected.
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
