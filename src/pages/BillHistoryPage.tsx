import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Search, Download, Upload, Trash2, Eye, ChevronLeft, ChevronRight } from 'lucide-react';
import { billService, orgService } from '@/src/services';
import { useAppStore } from '@/src/stores/appStore';
import { downloadAuthedFile } from '@/src/lib/api';
import { Button, Card, EmptyState, Input, Select, StatusText } from '@/src/components/ui/Primitives';
import { formatDateDDMMMYYYY, formatINR, formatKwh } from '@/src/utils/format';

export function BillHistoryPage() {
  const { businessId, branchId: globalBranchId, globalSearch, user } = useAppStore();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState(globalSearch);
  const [provider, setProvider] = useState('');
  const [validationStatus, setValidationStatus] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [sortBy, setSortBy] = useState('billing_month');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const { data: branches = [] } = useQuery({
    queryKey: ['branches', businessId],
    queryFn: () => orgService.getBranches(businessId),
    enabled: Boolean(businessId),
  });
  const [branchFilter, setBranchFilter] = useState(globalBranchId);

  const { data, isLoading } = useQuery({
    queryKey: ['bills', businessId, branchFilter, provider, validationStatus, paymentStatus, search, page, sortBy, sortDir],
    queryFn: () =>
      billService.list({
        business_id: businessId,
        branch_id: branchFilter || undefined,
        provider: provider || undefined,
        validation_status: validationStatus || undefined,
        payment_status: paymentStatus || undefined,
        search: search || undefined,
        page,
        page_size: 12,
        sort_by: sortBy,
        sort_dir: sortDir,
      }),
    enabled: Boolean(businessId),
  });

  const handleSort = (col: string) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const handleExport = async (type: 'csv' | 'excel') => {
    try {
      await downloadAuthedFile(
        `/reports/${type}?business_id=${businessId}${branchFilter ? `&branch_id=${branchFilter}` : ''}`,
        `wattwise-bills.${type === 'csv' ? 'csv' : 'xlsx'}`
      );
      toast.success(`Exported ${type.toUpperCase()} report.`);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleArchive = async (id: string, code: string) => {
    try {
      await billService.archive(id);
      toast.success(`Archived bill ${code}.`);
      qc.invalidateQueries({ queryKey: ['bills'] });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  void branches;
  const items = data?.items || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Bill History</h2>
          <p className="text-sm text-[#64748B] dark:text-slate-400">
            {data?.total ?? 0} total bills · Server-side filtering and pagination
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => handleExport('csv')}>
            <Download className="h-3.5 w-3.5" /> CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={() => handleExport('excel')}>
            <Download className="h-3.5 w-3.5" /> Excel
          </Button>
          <Button size="sm" onClick={() => navigate('/upload')}>
            <Upload className="h-3.5 w-3.5" /> Upload Bill
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search bill ID, consumer no, branch..."
              className="pl-9"
            />
          </div>
          <Select value={provider} onChange={(e) => { setProvider(e.target.value); setPage(1); }}>
            <option value="">All Providers</option>
            <option value="MSEDCL">MSEDCL</option>
            <option value="Tata Power">Tata Power</option>
            <option value="Adani Electricity">Adani Electricity</option>
            <option value="BEST">BEST</option>
          </Select>
          <Select value={validationStatus} onChange={(e) => { setValidationStatus(e.target.value); setPage(1); }}>
            <option value="">All Validation States</option>
            <option value="passed">Passed</option>
            <option value="review_required">Review Required</option>
            <option value="failed">Failed</option>
          </Select>
          <Select value={paymentStatus} onChange={(e) => { setPaymentStatus(e.target.value); setPage(1); }}>
            <option value="">All Payment States</option>
            <option value="paid">Paid</option>
            <option value="unpaid">Unpaid</option>
          </Select>
        </div>
      </Card>

      {/* Table */}
      <Card className="p-0 overflow-hidden">
        {!isLoading && items.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No bills match your filters"
              description="Upload a new electricity bill or adjust your search criteria."
              action={<Button onClick={() => { setSearch(''); setProvider(''); setValidationStatus(''); setPaymentStatus(''); setBranchFilter(''); }}>Reset filters</Button>}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E2E8F0] bg-slate-50/60 text-xs text-[#64748B] dark:border-[#1E293B] dark:bg-slate-900/40">
                <tr>
                  <th className="py-3 px-4 font-medium">Bill ID</th>
                  <th className="py-3 px-3 font-medium">Consumer No</th>
                  <th className="py-3 px-3 font-medium">Provider</th>
                  <th className="py-3 px-3 font-medium">Branch</th>
                  <th className="py-3 px-3 font-medium cursor-pointer hover:text-[#0F172A]" onClick={() => handleSort('billing_month')}>
                    Month {sortBy === 'billing_month' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                  </th>
                  <th className="py-3 px-3 text-right font-medium cursor-pointer hover:text-[#0F172A]" onClick={() => handleSort('units_consumed_kwh')}>
                    Units {sortBy === 'units_consumed_kwh' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                  </th>
                  <th className="py-3 px-3 text-right font-medium cursor-pointer hover:text-[#0F172A]" onClick={() => handleSort('total_payable_amount')}>
                    Amount {sortBy === 'total_payable_amount' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                  </th>
                  <th className="py-3 px-3 font-medium">Due Date</th>
                  <th className="py-3 px-3 font-medium">Payment</th>
                  <th className="py-3 px-3 font-medium">Validation</th>
                  <th className="py-3 px-4 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
                {items.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono text-xs font-semibold">{b.bill_code}</td>
                    <td className="py-3 px-3 font-mono text-xs text-[#64748B]">{b.consumer_number || '—'}</td>
                    <td className="py-3 px-3 text-xs whitespace-nowrap">{b.electricity_provider || '—'}</td>
                    <td className="py-3 px-3 text-xs max-w-[160px] truncate">{b.branch_name}</td>
                    <td className="py-3 px-3 text-xs whitespace-nowrap">{formatDateDDMMMYYYY(b.billing_month)}</td>
                    <td className="py-3 px-3 text-right text-xs tabular-nums whitespace-nowrap">{formatKwh(b.units_consumed_kwh)}</td>
                    <td className="py-3 px-3 text-right text-xs font-semibold tabular-nums whitespace-nowrap">{formatINR(b.total_payable_amount)}</td>
                    <td className="py-3 px-3 text-xs whitespace-nowrap text-[#64748B]">{formatDateDDMMMYYYY(b.due_date)}</td>
                    <td className="py-3 px-3"><StatusText status={b.payment_status} /></td>
                    <td className="py-3 px-3"><StatusText status={b.validation_status} /></td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => navigate(`/bills/${b.id}`)}
                          title="Open split-screen review"
                          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#059669] cursor-pointer dark:hover:bg-slate-800"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {(user?.role === 'admin' || user?.role === 'energy_manager') && (
                          <button
                            onClick={() => handleArchive(b.id, b.bill_code)}
                            title="Archive bill"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#EF4444] cursor-pointer dark:hover:bg-slate-800"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-[#E2E8F0] px-4 py-3 text-xs text-[#64748B] dark:border-[#1E293B]">
          <span>
            Page {data?.page ?? 1} of {data?.total_pages ?? 1}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </Button>
            <Button variant="secondary" size="sm" disabled={page >= (data?.total_pages ?? 1)} onClick={() => setPage((p) => p + 1)}>
              Next <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
