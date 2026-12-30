import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { orgService } from '@/src/services';
import { budgetService } from '@/src/services/intelligence';
import { useAppStore } from '@/src/stores/appStore';
import { Button, Card, Input, Select, StatusText } from '@/src/components/ui/Primitives';
import { formatDateDDMMMYYYY, formatINR } from '@/src/utils/format';

export function NotificationsPage() {
  const { businessId } = useAppStore();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const { data } = useQuery({
    queryKey: ['notifications', businessId],
    queryFn: () => orgService.getNotifications(businessId),
    enabled: Boolean(businessId),
  });

  const markRead = async (id: string, link?: string) => {
    await orgService.markNotificationRead(id);
    qc.invalidateQueries({ queryKey: ['notifications', businessId] });
    if (link) navigate(link);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Notifications</h2>
        <p className="text-sm text-[#64748B]">{data?.unread_count ?? 0} unread alerts</p>
      </div>
      <Card className="p-0 overflow-hidden divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
        {(data?.items || []).map((n) => (
          <div key={n.id} className={`p-4 flex items-start justify-between gap-4 ${!n.is_read ? 'bg-[#ECFDF5]/40 dark:bg-[#059669]/10' : ''}`}>
            <div>
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold">{n.title}</p>
                <StatusText status={n.severity} />
              </div>
              <p className="text-xs text-[#64748B] mt-1">{n.message}</p>
              <p className="text-[11px] text-slate-400 mt-1">{formatDateDDMMMYYYY(n.created_at.slice(0, 10))}</p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => markRead(n.id, n.link_path)}>
              {n.link_path ? 'Open' : 'Mark read'}
            </Button>
          </div>
        ))}
      </Card>
    </div>
  );
}

export function SettingsPage() {
  const { user, businessId, theme, toggleTheme, setBusinessId } = useAppStore();
  const qc = useQueryClient();

  const [bizName, setBizName] = useState('');
  const [industry, setIndustry] = useState('Retail Chain');
  const [city, setCity] = useState('');

  const [calcUnits, setCalcUnits] = useState('5000');
  const [calcProvider, setCalcProvider] = useState('MSEDCL');
  const [calcResult, setCalcResult] = useState<any>(null);

  const { data: tariffs = [] } = useQuery({
    queryKey: ['tariffs', businessId],
    queryFn: () => budgetService.getTariffs(businessId),
    enabled: Boolean(businessId),
  });

  const handleCreateBiz = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const biz = await orgService.createBusiness({ name: bizName, industry, headquarters_city: city });
      toast.success(`Business "${biz.name}" created.`);
      setBizName('');
      setCity('');
      qc.invalidateQueries({ queryKey: ['businesses'] });
      setBusinessId(biz.id);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleCalculate = async () => {
    try {
      const res = await budgetService.calculateTariff({
        provider_name: calcProvider,
        business_id: businessId,
        units_kwh: Number(calcUnits),
      });
      setCalcResult(res);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Settings & Tariff Configuration</h2>
        <p className="text-sm text-[#64748B]">Manage account preferences, onboard businesses, and verify electricity tariff calculations.</p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="space-y-3">
          <h3 className="text-sm font-semibold">Profile & Appearance</h3>
          <div className="text-xs space-y-1 text-[#64748B]">
            <p>Name: <span className="text-[#0F172A] dark:text-slate-100 font-medium">{user?.full_name}</span></p>
            <p>Email: <span className="text-[#0F172A] dark:text-slate-100 font-medium">{user?.email}</span></p>
            <p>Role: <span className="text-[#0F172A] dark:text-slate-100 font-medium capitalize">{user?.role.replace('_', ' ')}</span></p>
          </div>
          <Button variant="secondary" size="sm" onClick={toggleTheme}>
            Switch to {theme === 'light' ? 'Dark' : 'Light'} Mode
          </Button>
        </Card>

        <Card>
          <h3 className="text-sm font-semibold mb-3">Onboard New Business</h3>
          <form onSubmit={handleCreateBiz} className="space-y-3">
            <Input required placeholder="Business name" value={bizName} onChange={(e) => setBizName(e.target.value)} />
            <div className="grid grid-cols-2 gap-3">
              <Input value={industry} onChange={(e) => setIndustry(e.target.value)} placeholder="Industry" />
              <Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="HQ City" />
            </div>
            <Button type="submit" size="sm">Create Business</Button>
          </form>
        </Card>
      </div>

      {/* Tariff Calculator */}
      <Card className="space-y-4">
        <h3 className="text-sm font-semibold">Electricity Tariff Calculator</h3>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs text-[#64748B] mb-1">Provider</label>
            <Select value={calcProvider} onChange={(e) => setCalcProvider(e.target.value)}>
              {tariffs.map((t: any) => (
                <option key={t.id} value={t.provider_name}>{t.provider_name} — {t.tariff_name}</option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs text-[#64748B] mb-1">Units (kWh)</label>
            <Input type="number" value={calcUnits} onChange={(e) => setCalcUnits(e.target.value)} className="w-36" />
          </div>
          <Button size="sm" onClick={handleCalculate}>Calculate Bill</Button>
        </div>

        {calcResult && (
          <div className="border-t border-[#E2E8F0] pt-4 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs dark:border-[#1E293B]">
            <div><p className="text-[#64748B]">Energy</p><p className="font-semibold tabular-nums">{formatINR(calcResult.energy_charges)}</p></div>
            <div><p className="text-[#64748B]">Fixed</p><p className="font-semibold tabular-nums">{formatINR(calcResult.fixed_charges)}</p></div>
            <div><p className="text-[#64748B]">FAC</p><p className="font-semibold tabular-nums">{formatINR(calcResult.fuel_adjustment_charges)}</p></div>
            <div><p className="text-[#64748B]">Duty & Tax</p><p className="font-semibold tabular-nums">{formatINR(calcResult.electricity_duty + calcResult.taxes)}</p></div>
            <div><p className="text-[#64748B]">Total Estimated</p><p className="font-bold text-[#059669] tabular-nums">{formatINR(calcResult.total_estimated_cost)}</p></div>
            <p className="col-span-full text-[11px] text-[#64748B]">{calcResult.assumptions}</p>
          </div>
        )}
      </Card>
    </div>
  );
}

export function DocsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight">System Architecture & Database ER Diagram</h2>
        <p className="text-sm text-[#64748B] dark:text-slate-400">
          Reference blueprint for the WattWise AI full-stack platform, REST API, Document AI pipeline, and 30-table relational schema.
        </p>
      </div>

      <Card>
        <h3 className="text-sm font-semibold mb-3">System Architecture Diagram</h3>
        <div className="overflow-auto rounded-lg border border-[#E2E8F0] bg-white p-4 dark:border-[#1E293B]">
          <img
            src="/assets/aistudio/image_f2133e6e.png"
            alt="WattWise AI System Architecture Diagram"
            className="mx-auto max-h-[680px] w-auto object-contain"
          />
        </div>
      </Card>

      <Card>
        <h3 className="text-sm font-semibold mb-3">Recommended Database ER Diagram</h3>
        <div className="overflow-auto rounded-lg border border-[#E2E8F0] bg-white p-4 dark:border-[#1E293B]">
          <img
            src="/assets/aistudio/image_570cae74.png"
            alt="WattWise AI Recommended Database ER Diagram"
            className="mx-auto max-h-[620px] w-auto object-contain"
          />
        </div>
      </Card>

      <Card className="text-xs space-y-2 text-[#64748B] dark:text-slate-400">
        <h3 className="text-sm font-semibold text-[#0F172A] dark:text-white">Synthetic Data & Production Notes</h3>
        <p>
          All seeded businesses (NovaRetail India Pvt. Ltd., Meridian Commercial Bank, Deccan Spice Hospitality), 7 branches, 36 months of historical consumption, and sample PDF bills are clearly labeled synthetic demo records for evaluation.
        </p>
        <p>
          Document extraction and WattWise Copilot connect directly to Gemini via the server-side REST API (<span className="font-mono">/api/v1/bills/upload</span> and <span className="font-mono">/api/v1/chat</span>). All relational data persists in SQLite (<span className="font-mono">./storage/wattwise.db</span>).
        </p>
      </Card>
    </div>
  );
}
