import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, CheckCircle2, XCircle, ZoomIn, ZoomOut, RotateCw, Save } from 'lucide-react';
import { billService } from '@/src/services';
import { api } from '@/src/lib/api';
import { useAppStore } from '@/src/stores/appStore';
import { Button, Card, Input, Select, Skeleton, StatusText } from '@/src/components/ui/Primitives';
import { formatDateDDMMMYYYY } from '@/src/utils/format';

export function BillReviewPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const user = useAppStore((s) => s.user);
  const canEdit = user?.role === 'admin' || user?.role === 'energy_manager';

  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [docUrl, setDocUrl] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [saving, setSaving] = useState(false);

  const { data: bill, isLoading } = useQuery({
    queryKey: ['bill', id],
    queryFn: () => billService.getById(id!),
    enabled: Boolean(id),
  });

  useEffect(() => {
    if (bill) {
      setForm({
        consumer_name: bill.consumer_name ?? '',
        consumer_number: bill.consumer_number ?? '',
        electricity_provider: bill.electricity_provider ?? '',
        meter_number: bill.meter_number ?? '',
        bill_number: bill.bill_number ?? '',
        billing_month: bill.billing_month ?? '',
        bill_generation_date: bill.bill_generation_date ?? '',
        due_date: bill.due_date ?? '',
        previous_reading: bill.previous_reading ?? '',
        current_reading: bill.current_reading ?? '',
        multiplying_factor: bill.multiplying_factor ?? 1,
        units_consumed_kwh: bill.units_consumed_kwh ?? '',
        energy_charges: bill.energy_charges ?? 0,
        fixed_charges: bill.fixed_charges ?? 0,
        fuel_adjustment_charges: bill.fuel_adjustment_charges ?? 0,
        electricity_duty: bill.electricity_duty ?? 0,
        taxes: bill.taxes ?? 0,
        current_bill_amount: bill.current_bill_amount ?? '',
        total_payable_amount: bill.total_payable_amount ?? '',
        payment_status: bill.payment_status ?? 'unpaid',
      });
    }
  }, [bill]);

  // Load protected document blob with Bearer auth
  useEffect(() => {
    if (!id) return;
    let url: string | null = null;
    api
      .get(`/bills/${id}/document`, { responseType: 'blob' })
      .then((res) => {
        url = URL.createObjectURL(res.data);
        setDocUrl(url);
      })
      .catch(() => setDocUrl(null));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);

  const handleSave = async () => {
    if (!id) return;
    setSaving(true);
    try {
      const numericFields = [
        'previous_reading', 'current_reading', 'multiplying_factor', 'units_consumed_kwh',
        'energy_charges', 'fixed_charges', 'fuel_adjustment_charges', 'electricity_duty',
        'taxes', 'current_bill_amount', 'total_payable_amount',
      ];
      const payload: Record<string, unknown> = { ...form };
      numericFields.forEach((f) => {
        payload[f] = payload[f] === '' ? null : Number(payload[f]);
      });
      await billService.update(id, payload);
      toast.success('Corrections saved & validation re-run.');
      qc.invalidateQueries({ queryKey: ['bill', id] });
      qc.invalidateQueries({ queryKey: ['bills'] });
      qc.invalidateQueries({ queryKey: ['quality-summary'] });
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async () => {
    if (!id) return;
    try {
      await billService.approve(id);
      toast.success('Bill approved and synced into analytics.');
      qc.invalidateQueries({ queryKey: ['bill', id] });
      qc.invalidateQueries({ queryKey: ['bills'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleReject = async () => {
    if (!id) return;
    try {
      await billService.reject(id, 'Rejected in split-screen document review');
      toast.success('Bill marked rejected.');
      qc.invalidateQueries({ queryKey: ['bill', id] });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  if (isLoading || !bill) {
    return <Skeleton className="h-[520px] w-full" />;
  }

  const isImage = bill.mime_type?.startsWith('image/');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => navigate('/bills')}>
            <ArrowLeft className="h-4 w-4" /> Back
          </Button>
          <div>
            <h2 className="text-lg font-bold tracking-tight flex items-center gap-2">
              <span className="font-mono">{bill.bill_code}</span>
              <span className="text-sm font-normal text-[#64748B]">· {bill.branch_name}</span>
            </h2>
            <p className="text-xs text-[#64748B]">
              OCR Confidence: {bill.ocr_confidence != null ? `${Math.round(bill.ocr_confidence * 100)}%` : 'N/A'} ·{' '}
              <StatusText status={bill.approval_status} /> · <StatusText status={bill.validation_status} />
            </p>
          </div>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={handleSave} disabled={saving}>
              <Save className="h-3.5 w-3.5" /> {saving ? 'Saving...' : 'Save Corrections'}
            </Button>
            <Button variant="danger" size="sm" onClick={handleReject}>
              <XCircle className="h-3.5 w-3.5" /> Reject
            </Button>
            <Button size="sm" onClick={handleApprove}>
              <CheckCircle2 className="h-3.5 w-3.5" /> Approve
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 items-start">
        {/* Left: Source Document Viewer */}
        <Card className="p-0 overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-2.5 dark:border-[#1E293B]">
            <span className="truncate text-xs font-medium text-[#64748B]">{bill.file_name || 'Source document'}</span>
            <div className="flex items-center gap-1">
              <button onClick={() => setZoom((z) => Math.max(0.6, z - 0.15))} className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" title="Zoom out">
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="text-xs tabular-nums w-11 text-center">{Math.round(zoom * 100)}%</span>
              <button onClick={() => setZoom((z) => Math.min(2, z + 0.15))} className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" title="Zoom in">
                <ZoomIn className="h-4 w-4" />
              </button>
              <button onClick={() => setRotation((r) => (r + 90) % 360)} className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" title="Rotate">
                <RotateCw className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="h-[600px] overflow-auto bg-slate-100/70 p-4 dark:bg-slate-950/60 flex items-start justify-center">
            {docUrl ? (
              isImage ? (
                <img
                  src={docUrl}
                  alt="Electricity bill document"
                  style={{ transform: `scale(${zoom}) rotate(${rotation}deg)`, transformOrigin: 'top center' }}
                  className="max-w-full rounded shadow-sm transition-transform"
                />
              ) : (
                <iframe
                  src={docUrl}
                  title="Bill PDF preview"
                  className="h-full w-full rounded border border-[#E2E8F0] bg-white"
                  style={{ transform: `scale(${zoom}) rotate(${rotation}deg)`, transformOrigin: 'top center' }}
                />
              )
            ) : (
              <p className="text-xs text-[#64748B] self-center">Source document preview is unavailable.</p>
            )}
          </div>
        </Card>

        {/* Right: Extracted Editable Fields + Validation + Audit */}
        <div className="space-y-4">
          {/* Validation Warnings */}
          {bill.issues && bill.issues.length > 0 && (
            <Card className="border-amber-200 bg-amber-50/40 dark:border-amber-900/40 dark:bg-amber-950/20">
              <h3 className="text-xs font-semibold text-amber-800 dark:text-amber-300 mb-2">
                Validation Issues ({bill.issues.length})
              </h3>
              <ul className="space-y-2 text-xs">
                {bill.issues.map((iss) => (
                  <li key={iss.id} className="border-b border-amber-200/60 pb-2 last:border-0 last:pb-0 dark:border-amber-900/40">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{iss.description}</span>
                      <StatusText status={iss.severity} />
                    </div>
                    <p className="text-[#64748B] mt-0.5">
                      Extracted: {iss.extracted_value || 'null'} · Expected: {iss.expected_value || '—'}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {/* Editable Form */}
          <Card>
            <h3 className="text-sm font-semibold mb-4">Extracted Bill Data</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[
                ['consumer_name', 'Consumer Name'],
                ['consumer_number', 'Consumer Number'],
                ['electricity_provider', 'Electricity Provider'],
                ['meter_number', 'Meter Number'],
                ['bill_number', 'Bill Number'],
                ['billing_month', 'Billing Month (YYYY-MM)'],
                ['bill_generation_date', 'Bill Date (YYYY-MM-DD)'],
                ['due_date', 'Due Date (YYYY-MM-DD)'],
                ['previous_reading', 'Previous Reading'],
                ['current_reading', 'Current Reading'],
                ['multiplying_factor', 'Multiplying Factor'],
                ['units_consumed_kwh', 'Units Consumed (kWh)'],
                ['energy_charges', 'Energy Charges (₹)'],
                ['fixed_charges', 'Fixed Charges (₹)'],
                ['fuel_adjustment_charges', 'Fuel Adjustment (₹)'],
                ['electricity_duty', 'Electricity Duty (₹)'],
                ['taxes', 'Taxes (₹)'],
                ['current_bill_amount', 'Current Bill Amount (₹)'],
                ['total_payable_amount', 'Total Payable (₹)'],
              ].map(([key, label]) => (
                <div key={key}>
                  <label className="block text-[11px] font-medium text-[#64748B] mb-1">{label}</label>
                  <Input
                    disabled={!canEdit}
                    value={form[key] ?? ''}
                    onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  />
                </div>
              ))}
              <div>
                <label className="block text-[11px] font-medium text-[#64748B] mb-1">Payment Status</label>
                <Select
                  disabled={!canEdit}
                  className="w-full"
                  value={form.payment_status || 'unpaid'}
                  onChange={(e) => setForm((f) => ({ ...f, payment_status: e.target.value }))}
                >
                  <option value="unpaid">Unpaid</option>
                  <option value="paid">Paid</option>
                </Select>
              </div>
            </div>
          </Card>

          {/* Original OCR text & Correction Audit */}
          {bill.extraction?.raw_text && (
            <Card>
              <h3 className="text-xs font-semibold mb-2">Original Extracted Text ({bill.extraction.engine})</h3>
              <pre className="max-h-40 overflow-auto rounded-lg bg-slate-50 p-3 font-mono text-[11px] text-[#475569] dark:bg-slate-900 dark:text-slate-300">
                {bill.extraction.raw_text}
              </pre>
            </Card>
          )}

          {bill.corrections && bill.corrections.length > 0 && (
            <Card>
              <h3 className="text-xs font-semibold mb-2">Audit History of Corrections</h3>
              <ul className="divide-y divide-[#E2E8F0] text-xs dark:divide-[#1E293B]">
                {bill.corrections.map((c) => (
                  <li key={c.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-medium">{c.field_name}</span>:{' '}
                      <span className="text-[#64748B]">{c.old_value ?? 'null'}</span> →{' '}
                      <span className="text-[#059669] font-medium">{c.new_value ?? 'null'}</span>
                    </div>
                    <span className="text-[11px] text-[#64748B]">
                      {c.corrected_by_name} · {formatDateDDMMMYYYY(c.created_at.slice(0, 10))}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
