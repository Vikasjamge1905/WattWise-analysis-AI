import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { toast } from 'sonner';
import { Sliders, Plus } from 'lucide-react';
import { budgetService } from '@/src/services/intelligence';
import { orgService } from '@/src/services';
import { useAppStore } from '@/src/stores/appStore';
import { Button, Card, Input, Select, StatusText } from '@/src/components/ui/Primitives';
import { formatDateDDMMMYYYY, formatINR, formatKwh } from '@/src/utils/format';

export function BudgetPlannerPage() {
  const { businessId, branchId, user } = useAppStore();
  const qc = useQueryClient();
  const canEdit = user?.role === 'admin' || user?.role === 'energy_manager';

  const { data: summary } = useQuery({
    queryKey: ['budget-summary', businessId, branchId],
    queryFn: () => budgetService.getSummary({ business_id: businessId, branch_id: branchId || undefined }),
    enabled: Boolean(businessId),
  });

  const { data: branches = [] } = useQuery({
    queryKey: ['branches', businessId],
    queryFn: () => orgService.getBranches(businessId),
    enabled: Boolean(businessId),
  });

  // What-If Simulator State
  const [reductionPct, setReductionPct] = useState(10);
  const [tariffOverride, setTariffOverride] = useState('');
  const [simBudget, setSimBudget] = useState(0);
  const [opDays, setOpDays] = useState(30);
  const [simResult, setSimResult] = useState<any>(null);

  // Add Budget form
  const [newBranchId, setNewBranchId] = useState('');
  const [newAmount, setNewAmount] = useState('');

  useEffect(() => {
    if (summary?.total_allocated_budget && simBudget === 0) {
      setSimBudget(summary.total_allocated_budget);
    }
  }, [summary, simBudget]);

  useEffect(() => {
    if (!businessId || simBudget <= 0) return;
    const t = setTimeout(async () => {
      try {
        const res = await budgetService.simulate({
          business_id: businessId,
          branch_id: branchId || null,
          reduction_pct: reductionPct,
          tariff_rate_override: tariffOverride ? Number(tariffOverride) : null,
          monthly_budget: simBudget,
          operational_days: opDays,
        });
        setSimResult(res);
      } catch {
        // ignore transient errors
      }
    }, 200);
    return () => clearTimeout(t);
  }, [businessId, branchId, reductionPct, tariffOverride, simBudget, opDays]);

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchId || !newAmount) return;
    try {
      await budgetService.create({
        business_id: businessId,
        branch_id: newBranchId,
        period_type: 'monthly',
        period_label: summary?.month || '2026-11',
        allocated_amount: Number(newAmount),
      });
      toast.success('Branch monthly budget updated.');
      setNewAmount('');
      qc.invalidateQueries({ queryKey: ['budget-summary'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Budget Planner & What-If Simulator</h2>
        <p className="text-sm text-[#64748B] dark:text-slate-400">
          Set branch electricity budgets, monitor overrun thresholds, and simulate conservation scenarios.
        </p>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Allocated Budget</p>
          <p className="mt-1 text-xl font-bold tabular-nums">{formatINR(summary?.total_allocated_budget, true)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Actual Expense</p>
          <p className="mt-1 text-xl font-bold tabular-nums">{formatINR(summary?.actual_cost, true)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Remaining</p>
          <p className={`mt-1 text-xl font-bold tabular-nums ${(summary?.remaining_budget ?? 0) < 0 ? 'text-[#EF4444]' : 'text-[#059669]'}`}>
            {formatINR(summary?.remaining_budget, true)}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Forecasted Next</p>
          <p className="mt-1 text-xl font-bold tabular-nums">{formatINR(summary?.forecasted_cost, true)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Expected Overrun</p>
          <p className={`mt-1 text-xl font-bold tabular-nums ${(summary?.expected_overrun ?? 0) > 0 ? 'text-[#EF4444]' : ''}`}>
            {formatINR(summary?.expected_overrun)}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Utilisation</p>
          <p className="mt-1 text-xl font-bold tabular-nums">{summary?.utilization_pct ?? 0}%</p>
        </Card>
      </div>

      {/* Charts + What-If Simulator */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <h3 className="text-sm font-semibold mb-1">Monthly Budget vs Actual Electricity Expense</h3>
          <p className="text-xs text-[#64748B] mb-4">Green below 80% · Amber 80–100% · Red above 100%</p>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary?.monthly_vs_budget || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" strokeOpacity={0.6} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => formatDateDDMMMYYYY(v)} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => `₹${(v / 100000).toFixed(1)}L`} />
                <Tooltip formatter={(v: any) => formatINR(Number(v))} />
                <Legend />
                <Bar dataKey="budget" name="Budget" fill="#CBD5E1" radius={[4, 4, 0, 0]} />
                <Bar dataKey="actual_cost" name="Actual Expense" fill="#065F46" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* What-If Simulator */}
        <Card>
          <div className="flex items-center gap-2 mb-3">
            <Sliders className="h-4 w-4 text-[#059669]" />
            <h3 className="text-sm font-semibold">What-If Simulator</h3>
          </div>
          <p className="text-[11px] text-[#64748B] mb-4">
            Hypothetical scenario — separate from ML predictions.
          </p>

          <div className="space-y-4">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span>Consumption Reduction</span>
                <span className="font-semibold tabular-nums">{reductionPct}%</span>
              </div>
              <input
                type="range"
                min={-20}
                max={40}
                value={reductionPct}
                onChange={(e) => setReductionPct(Number(e.target.value))}
                className="w-full accent-[#059669]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span>Operational Days / Month</span>
                <span className="font-semibold tabular-nums">{opDays} days</span>
              </div>
              <input
                type="range"
                min={15}
                max={31}
                value={opDays}
                onChange={(e) => setOpDays(Number(e.target.value))}
                className="w-full accent-[#059669]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#64748B] mb-1">Monthly Budget (₹)</label>
                <Input type="number" value={simBudget} onChange={(e) => setSimBudget(Number(e.target.value))} />
              </div>
              <div>
                <label className="block text-[11px] text-[#64748B] mb-1">Tariff Override (₹/kWh)</label>
                <Input type="number" step="0.1" placeholder="Auto" value={tariffOverride} onChange={(e) => setTariffOverride(e.target.value)} />
              </div>
            </div>

            {simResult && (
              <div className="border-t border-[#E2E8F0] pt-3 space-y-2 text-xs dark:border-[#1E293B]">
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Simulated Usage</span>
                  <span className="font-semibold tabular-nums">{formatKwh(simResult.estimated_consumption_kwh)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Monthly Cost</span>
                  <span className="font-semibold tabular-nums">{formatINR(simResult.estimated_monthly_cost_inr)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Monthly Savings</span>
                  <span className={`font-semibold tabular-nums ${simResult.estimated_monthly_savings_inr >= 0 ? 'text-[#059669]' : 'text-[#EF4444]'}`}>
                    {formatINR(simResult.estimated_monthly_savings_inr)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Annual Savings</span>
                  <span className="font-bold tabular-nums text-[#059669]">
                    {formatINR(simResult.estimated_annual_savings_inr, true)}
                  </span>
                </div>
                <div className="flex justify-between items-center pt-1">
                  <span className="text-[#64748B]">Revised Utilisation</span>
                  <span className="font-semibold tabular-nums">
                    {simResult.revised_budget_utilization_pct}% · <StatusText status={simResult.status} />
                  </span>
                </div>
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Branch Budgets Table & Quick Update */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2 p-0 overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#1E293B]">
            <h3 className="text-sm font-semibold">Branch-wise Budget Status</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E2E8F0] bg-slate-50/60 text-xs text-[#64748B] dark:border-[#1E293B] dark:bg-slate-900/40">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Branch</th>
                  <th className="py-2.5 px-3 text-right font-medium">Budget</th>
                  <th className="py-2.5 px-3 text-right font-medium">Actual</th>
                  <th className="py-2.5 px-3 font-medium w-36">Utilisation</th>
                  <th className="py-2.5 px-5 font-medium">Alert</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
                {(summary?.branch_comparisons || []).map((b: any) => {
                  const color = b.utilization_pct > 100 ? '#EF4444' : b.utilization_pct >= 80 ? '#F59E0B' : '#059669';
                  return (
                    <tr key={b.branch_id}>
                      <td className="py-3 px-5 text-xs font-medium">{b.branch_name}</td>
                      <td className="py-3 px-3 text-right text-xs tabular-nums">{formatINR(b.allocated_budget)}</td>
                      <td className="py-3 px-3 text-right text-xs tabular-nums font-medium">{formatINR(b.actual_cost)}</td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 rounded-full bg-slate-100 dark:bg-slate-800">
                            <div className="h-full rounded-full" style={{ width: `${Math.min(100, b.utilization_pct)}%`, backgroundColor: color }} />
                          </div>
                          <span className="text-[11px] tabular-nums w-10 text-right">{b.utilization_pct}%</span>
                        </div>
                      </td>
                      <td className="py-3 px-5"><StatusText status={b.status} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        {canEdit && (
          <Card>
            <h3 className="text-sm font-semibold mb-3">Update Branch Budget</h3>
            <form onSubmit={handleSaveBudget} className="space-y-3">
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Branch</label>
                <Select required className="w-full" value={newBranchId} onChange={(e) => setNewBranchId(e.target.value)}>
                  <option value="">Select branch...</option>
                  {branches.map((br) => (
                    <option key={br.id} value={br.id}>{br.name}</option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Monthly Budget Limit (₹)</label>
                <Input required type="number" min="1000" value={newAmount} onChange={(e) => setNewAmount(e.target.value)} placeholder="125000" />
              </div>
              <Button type="submit" className="w-full" size="sm">
                <Plus className="h-3.5 w-3.5" /> Save Budget
              </Button>
            </form>
          </Card>
        )}
      </div>
    </div>
  );
}
