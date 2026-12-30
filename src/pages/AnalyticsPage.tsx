import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AreaChart, Area, BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { analyticsService } from '@/src/services/intelligence';
import { useAppStore, getPresetRange } from '@/src/stores/appStore';
import { downloadAuthedFile } from '@/src/lib/api';
import { Button, Card, Select } from '@/src/components/ui/Primitives';
import { formatDateDDMMMYYYY, formatINR, formatKwh } from '@/src/utils/format';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function AnalyticsPage() {
  const { businessId, branchId, datePreset } = useAppStore();
  const [provider, setProvider] = useState('');
  const range = getPresetRange(datePreset);

  const { data } = useQuery({
    queryKey: ['analytics', businessId, branchId, provider, datePreset],
    queryFn: () =>
      analyticsService.getConsumption({
        business_id: businessId,
        branch_id: branchId || undefined,
        provider: provider || undefined,
        ...range,
      }),
    enabled: Boolean(businessId),
  });

  const { data: branches = [] } = useQuery({
    queryKey: ['analytics-branches', businessId],
    queryFn: () => analyticsService.getBranches(businessId),
    enabled: Boolean(businessId),
  });

  const { data: seasonality } = useQuery({
    queryKey: ['analytics-seasonality', businessId, branchId],
    queryFn: () => analyticsService.getSeasonality({ business_id: businessId, branch_id: branchId || undefined }),
    enabled: Boolean(businessId),
  });

  const years = Array.from(
    new Set(
      (data?.yoy || []).flatMap((r: any) => Object.keys(r).filter((k) => k !== 'month_num'))
    )
  ).sort() as string[];

  const heatmapBranches = Array.from(new Set((seasonality?.heatmap || []).map((h: any) => h.branch_name))) as string[];
  const heatmapMax = Math.max(1, ...(seasonality?.heatmap || []).map((h: any) => h.kwh));

  const handleDownload = async (ext: 'csv' | 'pdf') => {
    try {
      await downloadAuthedFile(`/reports/${ext}?business_id=${businessId}${branchId ? `&branch_id=${branchId}` : ''}`, `wattwise-analytics.${ext}`);
      toast.success(`${ext.toUpperCase()} report downloaded.`);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Energy Analytics</h2>
          <p className="text-sm text-[#64748B] dark:text-slate-400">
            Consumption trends, effective unit rates, seasonality, and branch energy intensity.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={provider} onChange={(e) => setProvider(e.target.value)}>
            <option value="">All Providers</option>
            <option value="MSEDCL">MSEDCL</option>
            <option value="Tata Power">Tata Power</option>
            <option value="Adani Electricity">Adani Electricity</option>
            <option value="BEST">BEST</option>
          </Select>
          <Button variant="secondary" size="sm" onClick={() => handleDownload('csv')}>
            <Download className="h-3.5 w-3.5" /> CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={() => handleDownload('pdf')}>
            <Download className="h-3.5 w-3.5" /> PDF
          </Button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Total Consumption</p>
          <p className="mt-1 text-xl font-bold tabular-nums">{formatKwh(data?.summary?.total_kwh)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Avg Monthly Usage</p>
          <p className="mt-1 text-xl font-bold tabular-nums">{formatKwh(data?.summary?.avg_monthly_kwh)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Avg Monthly Bill</p>
          <p className="mt-1 text-xl font-bold tabular-nums">{formatINR(data?.summary?.avg_monthly_bill_inr)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Effective Cost / kWh</p>
          <p className="mt-1 text-xl font-bold tabular-nums">₹{data?.summary?.effective_cost_per_kwh ?? '—'}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Peak Month</p>
          <p className="mt-1 text-sm font-bold tabular-nums">{data?.summary?.highest_month ? formatDateDDMMMYYYY(data.summary.highest_month.month) : '—'}</p>
          <p className="text-xs text-[#64748B] tabular-nums">{data?.summary?.highest_month ? formatKwh(data.summary.highest_month.kwh) : ''}</p>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <h3 className="text-sm font-semibold mb-1">Monthly Consumption Trend</h3>
          <p className="text-xs text-[#64748B] mb-4">Billed energy usage across selected range (kWh)</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.series || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" strokeOpacity={0.6} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => formatDateDDMMMYYYY(v)} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
                <Tooltip formatter={(v: any) => formatKwh(Number(v))} />
                <Area type="monotone" dataKey="kwh" stroke="#059669" fill="#D1FAE5" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <h3 className="text-sm font-semibold mb-1">Effective Cost per kWh</h3>
          <p className="text-xs text-[#64748B] mb-4">Monthly blended electricity rate (₹/kWh)</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data?.series || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" strokeOpacity={0.6} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => formatDateDDMMMYYYY(v)} />
                <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => `₹${v}`} />
                <Tooltip formatter={(v: any) => [`₹${v}/kWh`, 'Rate']} />
                <Line type="monotone" dataKey="cost_per_kwh" stroke="#3B82F6" strokeWidth={2} dot={{ r: 2.5 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <h3 className="text-sm font-semibold mb-1">Year-over-Year Comparison</h3>
          <p className="text-xs text-[#64748B] mb-4">Monthly usage aligned across calendar years</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data?.yoy || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" strokeOpacity={0.6} />
                <XAxis dataKey="month_num" tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => MONTHS[Number(v) - 1] || v} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
                <Tooltip formatter={(v: any) => formatKwh(Number(v))} />
                <Legend />
                {years.map((yr, idx) => (
                  <Line key={yr} type="monotone" dataKey={yr} stroke={['#94A3B8', '#3B82F6', '#059669', '#065F46'][idx % 4]} strokeWidth={2} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <h3 className="text-sm font-semibold mb-1">Seasonal Consumption Profile</h3>
          <p className="text-xs text-[#64748B] mb-4">Average historical consumption by calendar month</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={seasonality?.seasonal || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" strokeOpacity={0.6} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
                <Tooltip formatter={(v: any) => formatKwh(Number(v))} />
                <Bar dataKey="avg_kwh" fill="#065F46" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* Heatmap */}
      <Card>
        <h3 className="text-sm font-semibold mb-1">Branch Consumption Heatmap (kWh)</h3>
        <p className="text-xs text-[#64748B] mb-4">Average monthly electricity intensity by branch and calendar month</p>
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-separate border-spacing-1">
            <thead>
              <tr>
                <th className="text-left font-medium text-[#64748B] pr-2">Branch</th>
                {MONTHS.map((m) => (
                  <th key={m} className="text-center font-medium text-[#64748B]">{m}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {heatmapBranches.map((br) => (
                <tr key={br}>
                  <td className="pr-3 py-1 font-medium whitespace-nowrap">{br}</td>
                  {MONTHS.map((_, i) => {
                    const mo = String(i + 1).padStart(2, '0');
                    const cell = (seasonality?.heatmap || []).find((h: any) => h.branch_name === br && h.mo === mo);
                    const ratio = cell ? cell.kwh / heatmapMax : 0;
                    return (
                      <td
                        key={mo}
                        title={cell ? `${br} (${MONTHS[i]}): ${formatKwh(cell.kwh)}` : 'No data'}
                        className="rounded px-1.5 py-2 text-center tabular-nums text-[10px]"
                        style={{
                          backgroundColor: cell ? `rgba(5, 150, 105, ${0.12 + ratio * 0.78})` : 'transparent',
                          color: ratio > 0.55 ? '#FFFFFF' : undefined,
                        }}
                      >
                        {cell ? `${(cell.kwh / 1000).toFixed(1)}k` : '—'}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Branch Efficiency Table */}
      <Card className="p-0 overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#1E293B]">
          <h3 className="text-sm font-semibold">Branch Energy Efficiency Summary</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#E2E8F0] bg-slate-50/60 text-xs text-[#64748B] dark:border-[#1E293B] dark:bg-slate-900/40">
              <tr>
                <th className="py-2.5 px-5 font-medium">Branch</th>
                <th className="py-2.5 px-3 font-medium">Provider</th>
                <th className="py-2.5 px-3 text-right font-medium">Avg kWh / mo</th>
                <th className="py-2.5 px-3 text-right font-medium">Total Spend</th>
                <th className="py-2.5 px-3 text-right font-medium">₹ / kWh</th>
                <th className="py-2.5 px-5 text-right font-medium">kWh / sq.ft</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
              {branches.map((b: any) => (
                <tr key={b.id}>
                  <td className="py-3 px-5 text-xs font-medium">{b.name}</td>
                  <td className="py-3 px-3 text-xs text-[#64748B]">{b.electricity_provider}</td>
                  <td className="py-3 px-3 text-right text-xs tabular-nums">{formatKwh(b.avg_monthly_kwh)}</td>
                  <td className="py-3 px-3 text-right text-xs tabular-nums font-medium">{formatINR(b.total_cost, true)}</td>
                  <td className="py-3 px-3 text-right text-xs tabular-nums">₹{b.cost_per_kwh}</td>
                  <td className="py-3 px-5 text-right text-xs tabular-nums">{b.kwh_per_sqft ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
