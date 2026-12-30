import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus, Pencil, Archive, X } from 'lucide-react';
import { orgService } from '@/src/services';
import { useAppStore } from '@/src/stores/appStore';
import { Button, Card, Input, Select } from '@/src/components/ui/Primitives';
import { formatINR, formatKwh } from '@/src/utils/format';
import type { Branch } from '@/src/types/api';

const EMPTY_FORM = {
  name: '', code: '', address: '', city: '', state: 'Maharashtra', pincode: '',
  business_type: 'Commercial Office', floor_area_sqft: '', operating_hours: '12',
  electricity_provider: 'MSEDCL', consumer_number: '', meter_number: '', monthly_budget: '',
};

export function BranchManagementPage() {
  const { businessId, user } = useAppStore();
  const qc = useQueryClient();
  const canEdit = user?.role === 'admin' || user?.role === 'energy_manager';

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Branch | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);

  const { data: branches = [] } = useQuery({
    queryKey: ['branches', businessId],
    queryFn: () => orgService.getBranches(businessId),
    enabled: Boolean(businessId),
  });

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEdit = (br: Branch) => {
    setEditing(br);
    setForm({
      name: br.name,
      code: br.code,
      address: br.address || '',
      city: br.city,
      state: br.state,
      pincode: br.pincode || '',
      business_type: br.business_type,
      floor_area_sqft: br.floor_area_sqft ? String(br.floor_area_sqft) : '',
      operating_hours: String(br.operating_hours || 12),
      electricity_provider: br.electricity_provider,
      consumer_number: br.consumer_number || '',
      meter_number: br.meter_number || '',
      monthly_budget: String(br.monthly_budget || 0),
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        business_id: businessId,
        floor_area_sqft: form.floor_area_sqft ? Number(form.floor_area_sqft) : undefined,
        operating_hours: Number(form.operating_hours) || 12,
        monthly_budget: Number(form.monthly_budget) || 0,
      };
      if (editing) {
        await orgService.updateBranch(editing.id, payload);
        toast.success(`Updated ${form.name}.`);
      } else {
        await orgService.createBranch(payload);
        toast.success(`Created branch ${form.name}.`);
      }
      setModalOpen(false);
      qc.invalidateQueries({ queryKey: ['branches', businessId] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleArchive = async (br: Branch) => {
    try {
      await orgService.archiveBranch(br.id);
      toast.success(`Archived ${br.name}.`);
      qc.invalidateQueries({ queryKey: ['branches', businessId] });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Branch Management</h2>
          <p className="text-sm text-[#64748B] dark:text-slate-400">
            Configure commercial locations, electricity meters, providers, and monthly budgets.
          </p>
        </div>
        {canEdit && (
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" /> Add Branch
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {branches.map((br) => (
          <Card key={br.id} className="flex flex-col justify-between space-y-4">
            <div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">{br.name}</h3>
                  <p className="text-xs text-[#64748B]">{br.code} · {br.city}, {br.state}</p>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-1">
                    <button onClick={() => openEdit(br)} className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" title="Edit">
                      <Pencil className="h-3.5 w-3.5 text-[#64748B]" />
                    </button>
                    {user?.role === 'admin' && (
                      <button onClick={() => handleArchive(br)} className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" title="Archive">
                        <Archive className="h-3.5 w-3.5 text-[#EF4444]" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-y-2 gap-x-3 text-xs">
                <div>
                  <p className="text-[#64748B]">Provider</p>
                  <p className="font-medium">{br.electricity_provider}</p>
                </div>
                <div>
                  <p className="text-[#64748B]">Consumer No</p>
                  <p className="font-mono font-medium">{br.consumer_number || '—'}</p>
                </div>
                <div>
                  <p className="text-[#64748B]">Meter No</p>
                  <p className="font-mono font-medium">{br.meter_number || '—'}</p>
                </div>
                <div>
                  <p className="text-[#64748B]">Monthly Budget</p>
                  <p className="font-semibold tabular-nums">{formatINR(br.monthly_budget)}</p>
                </div>
              </div>
            </div>

            <div className="border-t border-[#E2E8F0] pt-3 flex items-center justify-between text-xs text-[#64748B] dark:border-[#1E293B]">
              <span>{formatKwh(br.total_kwh)}</span>
              <span className="font-medium text-[#0F172A] dark:text-slate-100 tabular-nums">{formatINR(br.total_cost, true)}</span>
            </div>
          </Card>
        ))}
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xl rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl max-h-[90vh] overflow-y-auto dark:border-[#1E293B] dark:bg-[#111827]">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">{editing ? 'Edit Branch' : 'Create Branch'}</h3>
              <button onClick={() => setModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium mb-1">Branch Name</label>
                <Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Branch Code</label>
                <Input required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">City</label>
                <Input required value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">State</label>
                <Input required value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Electricity Provider</label>
                <Select className="w-full" value={form.electricity_provider} onChange={(e) => setForm({ ...form, electricity_provider: e.target.value })}>
                  <option value="MSEDCL">MSEDCL</option>
                  <option value="Tata Power">Tata Power</option>
                  <option value="Adani Electricity">Adani Electricity</option>
                  <option value="BEST">BEST</option>
                  <option value="BESCOM">BESCOM</option>
                  <option value="Other">Other</option>
                </Select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Business Type</label>
                <Input value={form.business_type} onChange={(e) => setForm({ ...form, business_type: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Consumer Number</label>
                <Input value={form.consumer_number} onChange={(e) => setForm({ ...form, consumer_number: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Meter Number</label>
                <Input value={form.meter_number} onChange={(e) => setForm({ ...form, meter_number: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Floor Area (sq.ft)</label>
                <Input type="number" value={form.floor_area_sqft} onChange={(e) => setForm({ ...form, floor_area_sqft: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Monthly Budget (₹)</label>
                <Input type="number" value={form.monthly_budget} onChange={(e) => setForm({ ...form, monthly_budget: e.target.value })} />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-3">
                <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
                <Button type="submit">{editing ? 'Save Changes' : 'Create Branch'}</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
