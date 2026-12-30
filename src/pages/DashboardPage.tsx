import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  BarChart,
  Bar,
  Cell,
  ReferenceLine,
  ComposedChart,
  Area,
  Line,
  PieChart,
  Pie,
  RadialBarChart,
  RadialBar,
  PolarAngleAxis,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  AlertTriangle,
  ArrowUpRight,
  Download,
  Upload,
  TrendingUp,
  RotateCcw,
  Wallet,
  CalendarClock,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { dashboardService } from '@/src/services';
import { useAppStore, getPresetRange } from '@/src/stores/appStore';
import { downloadAuthedFile } from '@/src/lib/api';
import { Button, Card, EmptyState, Skeleton, StatusText } from '@/src/components/ui/Primitives';
import { cn, formatDateDDMMMYYYY, formatINR, formatKwh, formatPct } from '@/src/utils/format';

const NAVY = '#0B1628';
const NAVY_LIGHT = '#273B59';
const EMERALD = '#059669';
const EMERALD_BRIGHT = '#10B981';
const AMBER = '#D97706';
const SLATE = '#64748B';

const DONUT_COLORS = [NAVY, EMERALD, AMBER, '#334155', EMERALD_BRIGHT];

type HeroMetric = 'cost' | 'kwh';
type HeroView = 'bar' | 'trend';
type BillFilter = 'all' | 'approved' | 'review';
type RightTab = 'insights' | 'due';

function shortMonthLabel(raw: string): string {
  if (!raw) return '';
  const parts = raw.split('-');
  if (parts.length < 2) return raw;
  const idx = Number(parts[1]) - 1;
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return names[idx] || raw;
}

function CustomTrendTooltip({
  active,
  payload,
  label,
  metric,
  avgValue,
}: {
  active?: boolean;
  payload?: any[];
  label?: string;
  metric: HeroMetric;
  avgValue: number;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  const isForecast = Boolean(row.isForecast);
  const value = metric === 'cost' ? row.cost_inr : row.actual_kwh;
  const deltaVsAvg = avgValue > 0 && value != null ? ((value - avgValue) / avgValue) * 100 : null;
  const rate = row.actual_kwh > 0 && row.cost_inr > 0 ? row.cost_inr / row.actual_kwh : null;

  return (
    <div className="rounded-xl border border-white/10 bg-[#0B1628] px-3.5 py-2.5 text-xs text-white shadow-xl">
      <p className="font-semibold text-white">
        {formatDateDDMMMYYYY(String(label || row.month))}
        {isForecast ? ' · Forecast' : ''}
      </p>
      <div className="mt-1.5 space-y-1 tabular-nums">
        {row.cost_inr != null && (
          <div className="flex items-center justify-between gap-5">
            <span className="text-slate-300">Expense</span>
            <span className="font-semibold text-white">{formatINR(row.cost_inr)}</span>
          </div>
        )}
        {row.actual_kwh != null && (
          <div className="flex items-center justify-between gap-5">
            <span className="text-slate-300">Usage</span>
            <span className="font-semibold text-[#10B981]">{formatKwh(row.actual_kwh)}</span>
          </div>
        )}
        {rate != null && (
          <div className="flex items-center justify-between gap-5">
            <span className="text-slate-300">Avg rate</span>
            <span className="text-slate-100">₹{rate.toFixed(2)}/kWh</span>
          </div>
        )}
        {deltaVsAvg != null && !isForecast && (
          <div className="flex items-center justify-between gap-5 border-t border-white/10 pt-1">
            <span className="text-slate-300">vs Average</span>
            <span className={deltaVsAvg >= 10 ? 'font-semibold text-[#FBBF24]' : deltaVsAvg <= 0 ? 'font-semibold text-[#10B981]' : 'text-slate-100'}>
              {formatPct(Number(deltaVsAvg.toFixed(1)))}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function DashboardPage() {
  const { user, businessId, branchId, datePreset, setBranchId } = useAppStore();
  const navigate = useNavigate();
  const range = getPresetRange(datePreset);

  const [heroMetric, setHeroMetric] = useState<HeroMetric>('cost');
  const [heroView, setHeroView] = useState<HeroView>('bar');
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [billFilter, setBillFilter] = useState<BillFilter>('all');
  const [rightTab, setRightTab] = useState<RightTab>('insights');

  const { data: summary, isLoading: loadingSummary } = useQuery({
    queryKey: ['dashboard-summary', businessId, branchId, datePreset],
    queryFn: () => dashboardService.getSummary({ business_id: businessId, branch_id: branchId || undefined, ...range }),
    enabled: Boolean(businessId),
  });

  const { data: consumptionData } = useQuery({
    queryKey: ['dashboard-consumption', businessId, branchId],
    queryFn: () => dashboardService.getConsumption({ business_id: businessId, branch_id: branchId || undefined }),
    enabled: Boolean(businessId),
  });

  const { data: expenseData } = useQuery({
    queryKey: ['dashboard-expenses', businessId, branchId],
    queryFn: () => dashboardService.getExpenses({ business_id: businessId, branch_id: branchId || undefined }),
    enabled: Boolean(businessId),
  });

  const { data: insightsData } = useQuery({
    queryKey: ['dashboard-insights', businessId],
    queryFn: () => dashboardService.getInsights({ business_id: businessId }),
    enabled: Boolean(businessId),
  });

  const { data: recentBills = [] } = useQuery({
    queryKey: ['dashboard-recent-bills', businessId, branchId],
    queryFn: () => dashboardService.getRecentBills({ business_id: businessId, branch_id: branchId || undefined }),
    enabled: Boolean(businessId),
  });

  const historical = useMemo(() => {
    const raw: Array<{ month: string; actual_kwh: number; cost_inr: number }> = consumptionData?.historical || [];
    const maxCount = datePreset === '6m' ? 6 : 12;
    return raw.slice(-maxCount);
  }, [consumptionData, datePreset]);

  const metricStats = useMemo(() => {
    if (historical.length === 0) {
      return {
        avg: 0,
        total: 0,
        peak: null as any,
        low: null as any,
        momPct: 0,
        prevVal: 0,
        lastVal: 0,
        series: [] as Array<any>,
        elevatedMonths: [] as Array<any>,
      };
    }
    const getValue = (item: { actual_kwh: number; cost_inr: number }) =>
      heroMetric === 'cost' ? item.cost_inr : item.actual_kwh;

    const total = historical.reduce((s, m) => s + getValue(m), 0);
    const avg = total / historical.length;

    let peak = historical[0];
    let low = historical[0];
    for (const m of historical) {
      if (getValue(m) > getValue(peak)) peak = m;
      if (getValue(m) < getValue(low)) low = m;
    }

    const last = historical[historical.length - 1];
    const prev = historical.length >= 2 ? historical[historical.length - 2] : last;
    const prevVal = getValue(prev);
    const lastVal = getValue(last);
    const momPct = prevVal > 0 ? ((lastVal - prevVal) / prevVal) * 100 : 0;

    // Highlight months >= 8% above average (or top peak if variance is tight)
    const threshold = avg * 1.08;
    const series = historical.map((m, idx) => {
      const val = getValue(m);
      const isElevated = val >= threshold || m.month === peak.month;
      const pVal = idx > 0 ? getValue(historical[idx - 1]) : val;
      return {
        ...m,
        value: val,
        label: shortMonthLabel(m.month),
        isElevated,
        vsAvgPct: avg > 0 ? ((val - avg) / avg) * 100 : 0,
        momPct: pVal > 0 ? ((val - pVal) / pVal) * 100 : 0,
      };
    });

    const elevatedMonths = series.filter((s) => s.isElevated);
    return { avg, total, peak, low, momPct, prevVal, lastVal, series, elevatedMonths };
  }, [historical, heroMetric]);

  const activePoint = useMemo(() => {
    if (!selectedMonth) return null;
    return metricStats.series.find((s) => s.month === selectedMonth) || null;
  }, [selectedMonth, metricStats.series]);

  const combinedTrend = useMemo(() => {
    const histPart = metricStats.series.map((s) => ({
      month: s.month,
      label: s.label,
      actual: heroMetric === 'cost' ? s.cost_inr : s.actual_kwh,
      cost_inr: s.cost_inr,
      actual_kwh: s.actual_kwh,
      forecast: null as number | null,
      isForecast: false,
    }));
    const fcPart = (consumptionData?.forecast || []).map((f: any) => ({
      month: f.month,
      label: shortMonthLabel(f.month),
      actual: null as number | null,
      forecast: heroMetric === 'cost' ? f.estimated_cost_inr : f.predicted_kwh,
      cost_inr: f.estimated_cost_inr,
      actual_kwh: f.predicted_kwh,
      isForecast: true,
    }));
    return [...histPart, ...fcPart];
  }, [metricStats.series, consumptionData, heroMetric]);

  const forecastSeries = useMemo(() => {
    const hist = (consumptionData?.historical || []).slice(-8).map((h: any) => ({
      month: h.month,
      actual: h.actual_kwh,
      predicted: null as number | null,
      band: null as [number, number] | null,
    }));
    const fc = (consumptionData?.forecast || []).map((f: any) => ({
      month: f.month,
      actual: null as number | null,
      predicted: f.predicted_kwh,
      band: [f.lower_kwh, f.upper_kwh] as [number, number],
    }));
    return [...hist, ...fc];
  }, [consumptionData]);

  const costBreakdownTotal = useMemo(
    () => (expenseData?.cost_breakdown || []).reduce((s: number, item: any) => s + Number(item.value || 0), 0),
    [expenseData]
  );

  const filteredBills = useMemo(() => {
    if (billFilter === 'approved') return recentBills.filter((b) => b.approval_status === 'approved');
    if (billFilter === 'review') return recentBills.filter((b) => b.approval_status !== 'approved');
    return recentBills;
  }, [recentBills, billFilter]);

  const handleDownloadPdf = async () => {
    try {
      await downloadAuthedFile(
        `/reports/pdf?business_id=${businessId}${branchId ? `&branch_id=${branchId}` : ''}`,
        'wattwise-energy-report.pdf'
      );
      toast.success('PDF report downloaded.');
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  if (loadingSummary || !summary) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
        <Skeleton className="h-96 w-full" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Skeleton className="h-64 w-full lg:col-span-2" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  const fmtHero = (v: number) => (heroMetric === 'cost' ? formatINR(v, true) : formatKwh(v));
  const fmtHeroAxis = (v: number) =>
    heroMetric === 'cost' ? `₹${(v / 100000).toFixed(v >= 100000 ? 1 : 2)}L` : `${(v / 1000).toFixed(0)}k`;

  const utilPct = summary.budget_utilization_pct;
  const budgetAccentClass =
    utilPct > 100 ? 'text-[#DC2626] dark:text-red-400' : utilPct >= 80 ? 'text-[#C2410C] dark:text-amber-400' : 'text-[#059669] dark:text-[#10B981]';
  const budgetBarColor = utilPct > 100 ? '#DC2626' : utilPct >= 80 ? AMBER : EMERALD;

  const avgMonthlySpend = historical.length > 0 ? historical.reduce((s, m) => s + m.cost_inr, 0) / historical.length : 0;
  const periodLabel =
    historical.length >= 2
      ? `${shortMonthLabel(historical[0].month)} – ${shortMonthLabel(historical[historical.length - 1].month)}`
      : 'Latest period';

  const peakVal = metricStats.peak ? (heroMetric === 'cost' ? metricStats.peak.cost_inr : metricStats.peak.actual_kwh) : 0;
  const lowVal = metricStats.low ? (heroMetric === 'cost' ? metricStats.low.cost_inr : metricStats.low.actual_kwh) : 0;
  const peakVsAvg = metricStats.avg > 0 ? ((peakVal - metricStats.avg) / metricStats.avg) * 100 : 0;
  const lowVsAvg = metricStats.avg > 0 ? ((lowVal - metricStats.avg) / metricStats.avg) * 100 : 0;

  return (
    <div className="space-y-6">
      {/* Compact Page Intro & Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#0B1628] dark:text-white">
            Energy Overview
          </h2>
          <p className="mt-0.5 text-sm text-[#64748B] dark:text-slate-400">
            Welcome back, {user?.full_name.split(' ')[0]} · {summary.business_name}
            {branchId ? ' · Filtered by selected branch' : ' · All active locations'}
            {summary.is_synthetic_demo ? ' · Demo workspace' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {branchId && (
            <Button variant="ghost" size="sm" onClick={() => setBranchId('')}>
              <RotateCcw className="h-3.5 w-3.5" />
              All Branches
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={handleDownloadPdf}>
            <Download className="h-3.5 w-3.5" />
            Export PDF
          </Button>
          <Button variant="emerald" size="sm" onClick={() => navigate('/upload')}>
            <Upload className="h-3.5 w-3.5" />
            Upload Bill
          </Button>
        </div>
      </div>

      {/* 4 Color-Coded Executive KPI Cards (matches reference structure) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="transition-colors hover:border-[#0B1628]/30 dark:hover:border-slate-600">
          <button onClick={() => navigate('/analytics')} className="w-full text-left cursor-pointer">
            <p className="text-xs font-medium text-[#64748B] dark:text-slate-400">Total Electricity Spend</p>
            <p className="mt-2 text-[28px] font-bold leading-tight tracking-tight tabular-nums text-[#0B1628] dark:text-white">
              {formatINR(summary.total_cost_inr, true)}
            </p>
            <p className="mt-2 text-xs tabular-nums text-[#64748B] dark:text-slate-400">
              Avg {formatINR(avgMonthlySpend, true)}/mo ·{' '}
              <span className={summary.cost_change_pct > 0 ? 'font-semibold text-[#C2410C] dark:text-amber-400' : 'font-semibold text-[#059669] dark:text-[#10B981]'}>
                {formatPct(summary.cost_change_pct)}
              </span>{' '}
              vs prior
            </p>
          </button>
        </Card>

        <Card className="transition-colors hover:border-[#059669]/40">
          <button onClick={() => navigate('/analytics')} className="w-full text-left cursor-pointer">
            <p className="text-xs font-medium text-[#64748B] dark:text-slate-400">Total Consumption</p>
            <p className="mt-2 text-[28px] font-bold leading-tight tracking-tight tabular-nums text-[#059669] dark:text-[#10B981]">
              {formatKwh(summary.total_consumption_kwh)}
            </p>
            <p className="mt-2 text-xs tabular-nums text-[#64748B] dark:text-slate-400">
              {summary.bills_approved} approved bills ·{' '}
              <span className={summary.consumption_change_pct > 0 ? 'font-semibold text-[#C2410C] dark:text-amber-400' : 'font-semibold text-[#059669] dark:text-[#10B981]'}>
                {formatPct(summary.consumption_change_pct)}
              </span>
            </p>
          </button>
        </Card>

        <Card className="transition-colors hover:border-[#D97706]/40">
          <button onClick={() => navigate('/budget')} className="w-full text-left cursor-pointer">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#64748B] dark:text-slate-400">Monthly Budget Status</p>
              <span className={cn('text-xs font-semibold tabular-nums', budgetAccentClass)}>
                {utilPct}% used
              </span>
            </div>
            <p className={cn('mt-2 text-[28px] font-bold leading-tight tracking-tight tabular-nums', budgetAccentClass)}>
              {formatINR(Math.abs(summary.remaining_budget_inr), true)}
            </p>
            <p className="mt-2 text-xs tabular-nums text-[#64748B] dark:text-slate-400">
              {summary.remaining_budget_inr >= 0 ? 'Remaining' : 'Over budget'} of {formatINR(summary.monthly_budget_inr, true)} cap
            </p>
          </button>
        </Card>

        <Card className="transition-colors hover:border-[#0B1628]/30 dark:hover:border-slate-600">
          <button onClick={() => navigate('/forecast')} className="w-full text-left cursor-pointer">
            <p className="text-xs font-medium text-[#64748B] dark:text-slate-400">Predicted Next Month</p>
            {summary.predicted_next_month ? (
              <>
                <p className="mt-2 text-[28px] font-bold leading-tight tracking-tight tabular-nums text-[#0B1628] dark:text-white">
                  {formatINR(summary.predicted_next_month.amount_inr, true)}
                </p>
                <p className="mt-2 text-xs tabular-nums text-[#64748B] dark:text-slate-400 truncate">
                  {formatKwh(summary.predicted_next_month.kwh)} · {summary.predicted_next_month.model_name}
                </p>
              </>
            ) : (
              <>
                <p className="mt-2 text-xl font-bold text-[#64748B]">Not trained</p>
                <p className="mt-2 text-xs text-[#059669]">Run ML forecast model</p>
              </>
            )}
          </button>
        </Card>
      </div>

      {/* Hero Interactive Monthly Trend Chart (Navy + Amber Highlights + Emerald Avg Line) */}
      <Card className="p-6">
        <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h3 className="text-lg font-bold tracking-tight text-[#0B1628] dark:text-white">
              {heroMetric === 'cost' ? 'Monthly Electricity Expense Trend (₹)' : 'Monthly Electricity Consumption Trend (kWh)'}
            </h3>
            <p className="mt-0.5 text-xs tabular-nums text-[#64748B] dark:text-slate-400">
              {periodLabel} · Total {fmtHero(metricStats.total)} · Average {fmtHero(metricStats.avg)}/month
              {activePoint ? ` · Inspecting ${formatDateDDMMMYYYY(activePoint.month)}` : ' · Click any bar to inspect'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Legend matching reference */}
            {heroView === 'bar' && (
              <div className="hidden sm:flex items-center gap-4 text-xs text-[#475569] dark:text-slate-300 mr-2">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-[3px] bg-[#0B1628] dark:bg-slate-300" />
                  Regular months
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-[3px] bg-[#D97706]" />
                  Peak / elevated
                </span>
              </div>
            )}

            {/* Metric toggle */}
            <div className="inline-flex rounded-lg bg-[#F1F5F9] p-0.5 dark:bg-[#0B1628]">
              <button
                type="button"
                onClick={() => setHeroMetric('cost')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                  heroMetric === 'cost'
                    ? 'bg-white text-[#0B1628] shadow-xs dark:bg-[#1A2B45] dark:text-white'
                    : 'text-[#64748B] hover:text-[#0B1628] dark:text-slate-400'
                )}
              >
                Cost (₹)
              </button>
              <button
                type="button"
                onClick={() => setHeroMetric('kwh')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                  heroMetric === 'kwh'
                    ? 'bg-white text-[#0B1628] shadow-xs dark:bg-[#1A2B45] dark:text-white'
                    : 'text-[#64748B] hover:text-[#0B1628] dark:text-slate-400'
                )}
              >
                Usage (kWh)
              </button>
            </div>

            {/* Chart view toggle */}
            <div className="inline-flex rounded-lg bg-[#F1F5F9] p-0.5 dark:bg-[#0B1628]">
              <button
                type="button"
                onClick={() => setHeroView('bar')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                  heroView === 'bar'
                    ? 'bg-white text-[#0B1628] shadow-xs dark:bg-[#1A2B45] dark:text-white'
                    : 'text-[#64748B] hover:text-[#0B1628] dark:text-slate-400'
                )}
              >
                Bars
              </button>
              <button
                type="button"
                onClick={() => setHeroView('trend')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                  heroView === 'trend'
                    ? 'bg-white text-[#0B1628] shadow-xs dark:bg-[#1A2B45] dark:text-white'
                    : 'text-[#64748B] hover:text-[#0B1628] dark:text-slate-400'
                )}
              >
                Forecast
              </button>
            </div>
          </div>
        </div>

        <div className="h-[300px] w-full">
          {heroView === 'bar' ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={metricStats.series}
                margin={{ top: 14, right: 16, left: 0, bottom: 4 }}
                onClick={(state: any) => {
                  const clickedMonth = state?.activePayload?.[0]?.payload?.month;
                  if (clickedMonth) {
                    setSelectedMonth((prev) => (prev === clickedMonth ? null : clickedMonth));
                  }
                }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" strokeOpacity={0.8} />
                <XAxis
                  dataKey="label"
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                  tick={{ fontSize: 12, fill: SLATE }}
                  dy={6}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 12, fill: SLATE }}
                  tickFormatter={fmtHeroAxis}
                  width={56}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(11, 22, 40, 0.04)' }}
                  content={<CustomTrendTooltip metric={heroMetric} avgValue={metricStats.avg} />}
                />
                {metricStats.avg > 0 && (
                  <ReferenceLine
                    y={metricStats.avg}
                    stroke={EMERALD}
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    label={{
                      value: `Avg ${fmtHero(metricStats.avg)}`,
                      position: 'insideTopRight',
                      fill: EMERALD,
                      fontSize: 11,
                      fontWeight: 600,
                    }}
                  />
                )}
                <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={44} className="cursor-pointer">
                  {metricStats.series.map((entry) => {
                    const isSelected = selectedMonth === entry.month;
                    const dimmed = Boolean(selectedMonth) && !isSelected;
                    const baseFill = isSelected ? EMERALD : entry.isElevated ? AMBER : NAVY;
                    return (
                      <Cell
                        key={entry.month}
                        fill={baseFill}
                        fillOpacity={dimmed ? 0.35 : 1}
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={combinedTrend} margin={{ top: 14, right: 16, left: 0, bottom: 4 }}>
                <defs>
                  <linearGradient id="navyAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={NAVY} stopOpacity={0.14} />
                    <stop offset="95%" stopColor={NAVY} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" strokeOpacity={0.8} />
                <XAxis dataKey="label" axisLine={{ stroke: '#CBD5E1' }} tickLine={false} tick={{ fontSize: 12, fill: SLATE }} dy={6} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: SLATE }} tickFormatter={fmtHeroAxis} width={56} />
                <Tooltip content={<CustomTrendTooltip metric={heroMetric} avgValue={metricStats.avg} />} />
                {metricStats.avg > 0 && (
                  <ReferenceLine y={metricStats.avg} stroke={EMERALD} strokeDasharray="4 4" strokeWidth={1.5} />
                )}
                <Area type="monotone" dataKey="actual" stroke={NAVY} strokeWidth={2.5} fill="url(#navyAreaGrad)" dot={{ r: 3, fill: NAVY }} />
                <Line type="monotone" dataKey="forecast" stroke={EMERALD} strokeWidth={2.5} strokeDasharray="6 4" dot={{ r: 4, fill: EMERALD }} />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </Card>

      {/* Peak Spend & Variance Analysis Card (structured like reference callout + 4 mini stats) */}
      <Card className="p-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[#D97706] shrink-0" />
                <h3 className="text-sm font-bold text-[#0B1628] dark:text-white">
                  {activePoint
                    ? `${formatDateDDMMMYYYY(activePoint.month)} Variance Breakdown`
                    : heroMetric === 'cost'
                    ? 'Peak Spend & Surge Analysis'
                    : 'Peak Demand Analysis'}
                </h3>
              </div>
              {activePoint && (
                <button
                  onClick={() => setSelectedMonth(null)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#059669] hover:underline cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" /> Reset
                </button>
              )}
            </div>

            {activePoint ? (
              <p className="text-xs leading-relaxed text-[#475569] dark:text-slate-300">
                {heroMetric === 'cost' ? 'Electricity spend' : 'Consumption'} reached{' '}
                <span className="font-semibold text-[#0B1628] dark:text-white">{fmtHero(activePoint.value)}</span> in{' '}
                {formatDateDDMMMYYYY(activePoint.month)}, which is{' '}
                <span className={activePoint.vsAvgPct >= 8 ? 'font-semibold text-[#C2410C]' : 'font-semibold text-[#059669]'}>
                  {formatPct(Number(activePoint.vsAvgPct.toFixed(1)))}
                </span>{' '}
                compared to the period average of {fmtHero(metricStats.avg)}.
                {activePoint.actual_kwh > 0
                  ? ` Effective tariff rate averaged ₹${(activePoint.cost_inr / activePoint.actual_kwh).toFixed(2)}/kWh.`
                  : ''}
              </p>
            ) : (
              <p className="text-xs leading-relaxed text-[#475569] dark:text-slate-300">
                {metricStats.elevatedMonths.length > 0 ? (
                  <>
                    {metricStats.elevatedMonths.length} peak{' '}
                    {metricStats.elevatedMonths.length === 1 ? 'month' : 'months'} exceeded the period baseline by 8% or more, peaking in{' '}
                    <span className="font-semibold text-[#0B1628] dark:text-white">
                      {metricStats.peak ? formatDateDDMMMYYYY(metricStats.peak.month) : '—'}
                    </span>{' '}
                    ({fmtHero(peakVal)}). Reviewing high-tariff cooling loads can capture immediate monthly savings.
                  </>
                ) : (
                  'Monthly consumption remained well balanced around the average baseline across the selected window.'
                )}
              </p>
            )}

            <p className="text-[11px] text-[#64748B] dark:text-slate-400">
              {summary.active_anomalies > 0
                ? `${summary.active_anomalies} active anomalies (${summary.anomaly_breakdown.critical || 0} critical) are flagged for review.`
                : 'No open anomaly alerts detected for this scope.'}
            </p>
          </div>

          <div className="lg:col-span-7 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#1E2B3D] dark:bg-[#0B1628]/60">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                {activePoint ? 'MoM Change' : 'Latest MoM'}
              </p>
              <p
                className={cn(
                  'mt-1 text-lg font-bold tabular-nums',
                  (activePoint ? activePoint.momPct : metricStats.momPct) > 0
                    ? 'text-[#C2410C] dark:text-amber-400'
                    : 'text-[#059669] dark:text-[#10B981]'
                )}
              >
                {formatPct(Number((activePoint ? activePoint.momPct : metricStats.momPct).toFixed(1)))}
              </p>
              <p className="mt-0.5 text-[11px] tabular-nums text-[#64748B] dark:text-slate-400">
                vs prior month
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#1E2B3D] dark:bg-[#0B1628]/60">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                {activePoint ? 'vs Average' : 'Peak vs Avg'}
              </p>
              <p
                className={cn(
                  'mt-1 text-lg font-bold tabular-nums',
                  (activePoint ? activePoint.vsAvgPct : peakVsAvg) > 0
                    ? 'text-[#C2410C] dark:text-amber-400'
                    : 'text-[#059669] dark:text-[#10B981]'
                )}
              >
                {formatPct(Number((activePoint ? activePoint.vsAvgPct : peakVsAvg).toFixed(1)))}
              </p>
              <p className="mt-0.5 text-[11px] tabular-nums text-[#64748B] dark:text-slate-400 truncate">
                Avg {fmtHero(metricStats.avg)}
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#1E2B3D] dark:bg-[#0B1628]/60">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">Lowest Month</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-[#059669] dark:text-[#10B981]">
                {formatPct(Number(lowVsAvg.toFixed(1)))}
              </p>
              <p className="mt-0.5 text-[11px] tabular-nums text-[#64748B] dark:text-slate-400 truncate">
                {metricStats.low ? `${shortMonthLabel(metricStats.low.month)} · ${fmtHero(lowVal)}` : '—'}
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#1E2B3D] dark:bg-[#0B1628]/60">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                Peak ({metricStats.peak ? shortMonthLabel(metricStats.peak.month) : '—'})
              </p>
              <p className="mt-1 text-lg font-bold tabular-nums text-[#0B1628] dark:text-white">
                {fmtHero(peakVal)}
              </p>
              <p className="mt-0.5 text-[11px] tabular-nums text-[#64748B] dark:text-slate-400">
                {formatPct(Number(peakVsAvg.toFixed(1)))} vs avg
              </p>
            </div>
          </div>
        </div>
      </Card>

      {/* Forecast Confidence & Budget Utilization Row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[#0B1628] dark:text-white">Actual vs ML Forecast (kWh)</h3>
              <p className="text-xs text-[#64748B]">Walk-forward validated prediction with confidence band</p>
            </div>
            <button
              onClick={() => navigate('/forecast')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#059669] hover:underline cursor-pointer"
            >
              Open Forecast <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={forecastSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" strokeOpacity={0.7} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: SLATE }} tickFormatter={shortMonthLabel} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: SLATE }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} axisLine={false} tickLine={false} width={46} />
                <Tooltip
                  formatter={(val: any, name: any) =>
                    Array.isArray(val)
                      ? [`${formatKwh(val[0])} – ${formatKwh(val[1])}`, '90% Range']
                      : [formatKwh(Number(val)), String(name)]
                  }
                  labelFormatter={(l) => formatDateDDMMMYYYY(String(l))}
                />
                <Area type="monotone" dataKey="band" name="90% Range" stroke="none" fill={EMERALD_BRIGHT} fillOpacity={0.14} />
                <Line type="monotone" dataKey="actual" name="Actual kWh" stroke={NAVY} strokeWidth={2.5} dot={{ r: 2.5, fill: NAVY }} />
                <Line type="monotone" dataKey="predicted" name="Predicted kWh" stroke={EMERALD} strokeWidth={2.5} strokeDasharray="5 4" dot={{ r: 3.5, fill: EMERALD }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="flex flex-col">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[#0B1628] dark:text-white">Budget Utilisation</h3>
              <p className="text-xs text-[#64748B]">{formatDateDDMMMYYYY(summary.latest_month)}</p>
            </div>
            <Wallet className="h-4 w-4 text-[#059669]" />
          </div>

          <div className="h-44 flex items-center justify-center my-1">
            <ResponsiveContainer width="100%" height="100%">
              <RadialBarChart
                innerRadius="72%"
                outerRadius="96%"
                data={[{ name: 'Used', value: Math.min(100, utilPct) }]}
                startAngle={90}
                endAngle={-270}
              >
                <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
                <RadialBar dataKey="value" cornerRadius={10} fill={budgetBarColor} background={{ fill: '#E2E8F0' }} />
                <text x="50%" y="48%" textAnchor="middle" dominantBaseline="middle" className="fill-[#0B1628] dark:fill-white text-2xl font-bold tabular-nums">
                  {utilPct}%
                </text>
                <text x="50%" y="61%" textAnchor="middle" dominantBaseline="middle" className="fill-[#64748B] text-[11px]">
                  of {formatINR(summary.monthly_budget_inr, true)}
                </text>
              </RadialBarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-auto grid grid-cols-2 gap-2 border-t border-[#E2E8F0] pt-3 text-xs dark:border-[#1E2B3D]">
            <button onClick={() => navigate('/anomalies')} className="text-left hover:text-[#C2410C] cursor-pointer">
              <p className="text-[#64748B] dark:text-slate-400">Open anomalies</p>
              <p className="text-sm font-bold tabular-nums text-[#C2410C] dark:text-amber-400">{summary.active_anomalies}</p>
            </button>
            <button onClick={() => navigate('/quality-check')} className="text-left hover:text-[#059669] cursor-pointer">
              <p className="text-[#64748B] dark:text-slate-400">Awaiting review</p>
              <p className="text-sm font-bold tabular-nums text-[#0B1628] dark:text-white">{summary.bills_awaiting_review}</p>
            </button>
          </div>
        </Card>
      </div>

      {/* Interactive Branch Ranking & Cost Component Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[#0B1628] dark:text-white">Branch Consumption Ranking</h3>
              <p className="text-xs text-[#64748B]">Click a branch bar to filter the dashboard</p>
            </div>
            {branchId && (
              <button onClick={() => setBranchId('')} className="text-xs font-medium text-[#059669] hover:underline cursor-pointer">
                Show all
              </button>
            )}
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={expenseData?.branch_consumption || []}
                layout="vertical"
                margin={{ left: 8, right: 20, top: 0, bottom: 0 }}
                onClick={(state: any) => {
                  const id = state?.activePayload?.[0]?.payload?.id;
                  if (id) setBranchId(branchId === id ? '' : id);
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" strokeOpacity={0.6} horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11, fill: SLATE }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 11, fill: SLATE }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(val: any) => [formatKwh(Number(val)), 'Cumulative usage']} />
                <Bar dataKey="total_kwh" radius={[0, 6, 6, 0]} maxBarSize={26} className="cursor-pointer">
                  {(expenseData?.branch_consumption || []).map((entry: any, i: number) => {
                    const isActive = branchId === entry.id;
                    const fill = isActive ? EMERALD : i === 0 ? AMBER : i === 1 ? NAVY : NAVY_LIGHT;
                    return <Cell key={entry.id || i} fill={fill} fillOpacity={branchId && !isActive ? 0.35 : 1} />;
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <div className="mb-4">
            <h3 className="text-sm font-bold text-[#0B1628] dark:text-white">Electricity Cost Breakdown</h3>
            <p className="text-xs text-[#64748B]">Charge components across approved utility bills</p>
          </div>
          {(expenseData?.cost_breakdown || []).length > 0 ? (
            <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-2">
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={expenseData.cost_breakdown}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={52}
                      outerRadius={80}
                      paddingAngle={2}
                      stroke="none"
                    >
                      {expenseData.cost_breakdown.map((_: any, i: number) => (
                        <Cell key={i} fill={DONUT_COLORS[i % DONUT_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(val: any) => formatINR(Number(val))} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2.5 text-xs">
                {expenseData.cost_breakdown.map((item: any, i: number) => {
                  const pct = costBreakdownTotal > 0 ? (Number(item.value) / costBreakdownTotal) * 100 : 0;
                  return (
                    <div key={item.name} className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                          style={{ backgroundColor: DONUT_COLORS[i % DONUT_COLORS.length] }}
                        />
                        <span className="truncate text-[#334155] dark:text-slate-300">{item.name}</span>
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-[#0B1628] dark:text-white">
                        {pct.toFixed(1)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <EmptyState title="No approved charge breakdown" description="Approve uploaded bills to view component distribution." />
          )}
        </Card>
      </div>

      {/* Actionable Recent Bills & Tabbed Insights / Due Dates */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2 overflow-hidden">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-bold text-[#0B1628] dark:text-white">Recent Electricity Bills</h3>
              <p className="text-xs text-[#64748B]">Click any row to open the full extraction review</p>
            </div>
            <div className="flex items-center gap-3">
              <div className="inline-flex rounded-lg bg-[#F1F5F9] p-0.5 dark:bg-[#0B1628]">
                {(['all', 'approved', 'review'] as BillFilter[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setBillFilter(key)}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors cursor-pointer',
                      billFilter === key
                        ? 'bg-white text-[#0B1628] shadow-xs dark:bg-[#1A2B45] dark:text-white'
                        : 'text-[#64748B] hover:text-[#0B1628] dark:text-slate-400'
                    )}
                  >
                    {key}
                  </button>
                ))}
              </div>
              <button onClick={() => navigate('/bills')} className="text-xs font-semibold text-[#059669] hover:underline whitespace-nowrap cursor-pointer">
                View all
              </button>
            </div>
          </div>
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-xs text-[#64748B] dark:border-[#1E2B3D]">
                  <th className="py-2 pr-3 font-medium">Bill ID</th>
                  <th className="py-2 pr-3 font-medium">Branch</th>
                  <th className="py-2 pr-3 font-medium">Month</th>
                  <th className="py-2 pr-3 text-right font-medium">Units</th>
                  <th className="py-2 pr-3 text-right font-medium">Amount</th>
                  <th className="py-2 font-medium">Validation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E2B3D]">
                {filteredBills.map((b) => (
                  <tr
                    key={b.id}
                    onClick={() => navigate(`/bills/${b.id}`)}
                    className="cursor-pointer hover:bg-[#F5F7FA] dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-2.5 pr-3 font-mono text-xs font-semibold text-[#0B1628] dark:text-white">{b.bill_code}</td>
                    <td className="py-2.5 pr-3 text-xs text-[#334155] dark:text-slate-200">{b.branch_name}</td>
                    <td className="py-2.5 pr-3 text-xs text-[#64748B]">{formatDateDDMMMYYYY(b.billing_month)}</td>
                    <td className="py-2.5 pr-3 text-right text-xs tabular-nums">{formatKwh(b.units_consumed_kwh)}</td>
                    <td className="py-2.5 pr-3 text-right text-xs font-semibold tabular-nums text-[#0B1628] dark:text-white">
                      {formatINR(b.total_payable_amount)}
                    </td>
                    <td className="py-2.5"><StatusText status={b.validation_status} /></td>
                  </tr>
                ))}
                {filteredBills.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-xs text-[#64748B]">
                      No bills match the selected filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="flex flex-col">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-[#F1F5F9] p-0.5 dark:bg-[#0B1628]">
              <button
                type="button"
                onClick={() => setRightTab('insights')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                  rightTab === 'insights'
                    ? 'bg-white text-[#0B1628] shadow-xs dark:bg-[#1A2B45] dark:text-white'
                    : 'text-[#64748B] hover:text-[#0B1628] dark:text-slate-400'
                )}
              >
                <Sparkles className="h-3 w-3" /> Insights
              </button>
              <button
                type="button"
                onClick={() => setRightTab('due')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                  rightTab === 'due'
                    ? 'bg-white text-[#0B1628] shadow-xs dark:bg-[#1A2B45] dark:text-white'
                    : 'text-[#64748B] hover:text-[#0B1628] dark:text-slate-400'
                )}
              >
                <CalendarClock className="h-3 w-3" /> Due Dates
              </button>
            </div>
            <button onClick={() => navigate('/assistant')} className="text-xs font-semibold text-[#059669] hover:underline cursor-pointer">
              Ask AI
            </button>
          </div>

          {rightTab === 'insights' ? (
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#1E2B3D]">
              {(insightsData?.insights || []).map((ins: any) => (
                <div key={ins.id} className="py-3 first:pt-1 last:pb-0 space-y-1.5">
                  <p className="text-xs font-bold text-[#0B1628] dark:text-slate-100">{ins.title}</p>
                  <p className="text-xs text-[#64748B] dark:text-slate-400 leading-relaxed">{ins.detail}</p>
                  <button
                    onClick={() => navigate(ins.action_path)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#059669] hover:underline cursor-pointer"
                  >
                    {ins.action_label} <ArrowUpRight className="h-3 w-3" />
                  </button>
                </div>
              ))}
              {(insightsData?.insights || []).length === 0 && (
                <p className="py-8 text-center text-xs text-[#64748B]">All energy metrics look healthy.</p>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#1E2B3D]">
              {(insightsData?.upcoming_due_dates || []).map((d: any) => (
                <div key={d.id} className="py-2.5 first:pt-1 last:pb-0 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#0B1628] dark:text-white truncate">{d.branch_name}</p>
                    <p className="text-[11px] text-[#64748B]">
                      {d.bill_code} · Due {formatDateDDMMMYYYY(d.due_date)}
                    </p>
                  </div>
                  <span className="text-xs font-bold tabular-nums text-[#C2410C] dark:text-amber-400 whitespace-nowrap">
                    {formatINR(d.total_payable_amount)}
                  </span>
                </div>
              ))}
              {(insightsData?.upcoming_due_dates || []).length === 0 && (
                <p className="py-8 text-center text-xs text-[#64748B]">All bills are paid.</p>
              )}
            </div>
          )}

          <div className="mt-auto pt-4 border-t border-[#E2E8F0] dark:border-[#1E2B3D] grid grid-cols-2 gap-2">
            <Button variant="secondary" size="sm" onClick={() => navigate('/forecast')}>
              <TrendingUp className="h-3.5 w-3.5 text-[#059669]" /> Forecast
            </Button>
            <Button variant="primary" size="sm" onClick={() => navigate('/budget')}>
              <Wallet className="h-3.5 w-3.5 text-[#10B981]" /> Budget
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
