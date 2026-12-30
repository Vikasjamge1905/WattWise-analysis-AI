import { useCallback, useEffect, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { UploadCloud, FileText, CheckCircle2, AlertCircle, Loader2, ArrowRight, FileSpreadsheet } from 'lucide-react';
import { billService, orgService } from '@/src/services';
import { useAppStore } from '@/src/stores/appStore';
import { Button, Card, Select, StatusText } from '@/src/components/ui/Primitives';

const PIPELINE_STEPS = [
  'Uploading document',
  'Preprocessing document',
  'Extracting text & layout',
  'Identifying electricity provider',
  'Extracting structured fields',
  'Validating extracted values',
  'Saving validated data',
  'Processing completed',
];

const PROVIDERS = ['Auto-detect', 'MSEDCL', 'Tata Power', 'Adani Electricity', 'BEST', 'BESCOM', 'Other'];

interface JobTracker {
  job_id: string;
  bill_id: string;
  bill_code: string;
  file_name: string;
  is_duplicate: boolean;
  status: string;
  step_index: number;
  current_step: string;
  progress_pct: number;
  error_message?: string | null;
}

export function UploadBillsPage() {
  const { businessId, user } = useAppStore();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [tab, setTab] = useState<'bill' | 'csv'>('bill');
  const [selectedBranch, setSelectedBranch] = useState('');
  const [provider, setProvider] = useState('Auto-detect');
  const [jobs, setJobs] = useState<JobTracker[]>([]);
  const [uploading, setUploading] = useState(false);

  const canUpload = user?.role === 'admin' || user?.role === 'energy_manager';

  const { data: branches = [] } = useQuery({
    queryKey: ['branches', businessId],
    queryFn: () => orgService.getBranches(businessId),
    enabled: Boolean(businessId),
  });

  useEffect(() => {
    if (!selectedBranch && branches.length > 0) setSelectedBranch(branches[0].id);
  }, [branches, selectedBranch]);

  // Poll active jobs directly from backend
  useEffect(() => {
    const active = jobs.filter((j) => j.status === 'processing');
    if (active.length === 0) return;

    const interval = setInterval(async () => {
      const updated = await Promise.all(
        jobs.map(async (j) => {
          if (j.status !== 'processing') return j;
          try {
            const res = await billService.getJob(j.job_id);
            if (res.status === 'completed') {
              qc.invalidateQueries({ queryKey: ['bills'] });
              qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
              qc.invalidateQueries({ queryKey: ['quality-summary'] });
              toast.success(`${j.file_name} processed successfully.`);
            } else if (res.status === 'failed') {
              toast.error(`${j.file_name}: ${res.error_message || 'Extraction failed'}`);
            }
            return {
              ...j,
              status: res.status,
              step_index: res.step_index,
              current_step: res.current_step,
              progress_pct: res.progress_pct,
              error_message: res.error_message,
            };
          } catch {
            return j;
          }
        })
      );
      setJobs(updated);
    }, 1400);

    return () => clearInterval(interval);
  }, [jobs, qc]);

  const onDropBill = useCallback(
    async (acceptedFiles: File[]) => {
      if (!canUpload) {
        toast.error('Viewer accounts cannot upload bills.');
        return;
      }
      if (!selectedBranch) {
        toast.error('Please select a branch first.');
        return;
      }
      setUploading(true);
      try {
        for (const file of acceptedFiles) {
          const fd = new FormData();
          fd.append('file', file);
          fd.append('business_id', businessId);
          fd.append('branch_id', selectedBranch);
          if (provider !== 'Auto-detect') fd.append('electricity_provider', provider);
          const res = await billService.upload(fd);
          setJobs((prev) => [
            {
              job_id: res.job_id,
              bill_id: res.bill_id,
              bill_code: res.bill_code,
              file_name: file.name,
              is_duplicate: res.is_duplicate,
              status: 'processing',
              step_index: 1,
              current_step: 'Uploading document',
              progress_pct: 12,
            },
            ...prev,
          ]);
          if (res.is_duplicate) toast.warning(`Duplicate file checksum detected for ${file.name}`);
        }
      } catch (err: any) {
        toast.error(err.message);
      } finally {
        setUploading(false);
      }
    },
    [businessId, canUpload, provider, selectedBranch]
  );

  const onDropCsv = useCallback(
    async (acceptedFiles: File[]) => {
      if (!canUpload || !selectedBranch || !acceptedFiles[0]) return;
      setUploading(true);
      try {
        const fd = new FormData();
        fd.append('file', acceptedFiles[0]);
        fd.append('business_id', businessId);
        fd.append('branch_id', selectedBranch);
        const res = await billService.importCsv(fd);
        toast.success(`Imported ${res.imported_rows} historical consumption rows.`);
        qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
        qc.invalidateQueries({ queryKey: ['analytics'] });
      } catch (err: any) {
        toast.error(err.message);
      } finally {
        setUploading(false);
      }
    },
    [businessId, canUpload, qc, selectedBranch]
  );

  const billDropzone = useDropzone({
    onDrop: onDropBill,
    accept: { 'application/pdf': ['.pdf'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'] },
    maxSize: 15 * 1024 * 1024,
    disabled: !canUpload || uploading,
  });

  const csvDropzone = useDropzone({
    onDrop: onDropCsv,
    accept: { 'text/csv': ['.csv'] },
    multiple: false,
    disabled: !canUpload || uploading,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Upload Electricity Bills</h2>
          <p className="text-sm text-[#64748B] dark:text-slate-400">
            Process PDF or image bills via Gemini Document AI, or import historical consumption CSV datasets.
          </p>
        </div>

        <div className="inline-flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
          <button
            onClick={() => setTab('bill')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${tab === 'bill' ? 'bg-white text-[#0F172A] shadow-sm dark:bg-[#111827] dark:text-white' : 'text-[#64748B]'}`}
          >
            Bill Documents (PDF / Image)
          </button>
          <button
            onClick={() => setTab('csv')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${tab === 'csv' ? 'bg-white text-[#0F172A] shadow-sm dark:bg-[#111827] dark:text-white' : 'text-[#64748B]'}`}
          >
            Historical CSV Import
          </button>
        </div>
      </div>

      {/* Controls */}
      <Card>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 mb-5">
          <div>
            <label className="block text-xs font-medium mb-1.5">Target Branch</label>
            <Select className="w-full" value={selectedBranch} onChange={(e) => setSelectedBranch(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.city})
                </option>
              ))}
            </Select>
          </div>
          {tab === 'bill' && (
            <div>
              <label className="block text-xs font-medium mb-1.5">Electricity Provider</label>
              <Select className="w-full" value={provider} onChange={(e) => setProvider(e.target.value)}>
                {PROVIDERS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </Select>
            </div>
          )}
        </div>

        {tab === 'bill' ? (
          <div
            {...billDropzone.getRootProps()}
            className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors cursor-pointer ${
              billDropzone.isDragActive
                ? 'border-[#059669] bg-[#ECFDF5] dark:bg-[#059669]/10'
                : 'border-[#CBD5E1] bg-slate-50/50 hover:border-[#059669] dark:border-slate-700 dark:bg-slate-900/40'
            }`}
          >
            <input {...billDropzone.getInputProps()} />
            <UploadCloud className="h-9 w-9 text-[#059669] mb-3" />
            <p className="text-sm font-semibold text-[#0F172A] dark:text-white">
              {uploading ? 'Uploading files...' : 'Drag & drop electricity bills here, or click to browse'}
            </p>
            <p className="mt-1 text-xs text-[#64748B]">
              Supports PDF, JPG, JPEG, PNG (up to 15 MB per file) · Multiple files supported · Automatic SHA-256 duplicate check
            </p>
            {!canUpload && (
              <p className="mt-2 text-xs text-amber-600 font-medium">Read-only viewer role cannot upload bills.</p>
            )}
          </div>
        ) : (
          <div
            {...csvDropzone.getRootProps()}
            className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#CBD5E1] bg-slate-50/50 px-6 py-12 text-center hover:border-[#059669] cursor-pointer dark:border-slate-700 dark:bg-slate-900/40"
          >
            <input {...csvDropzone.getInputProps()} />
            <FileSpreadsheet className="h-9 w-9 text-[#059669] mb-3" />
            <p className="text-sm font-semibold">Drop historical consumption CSV file</p>
            <p className="mt-1 text-xs text-[#64748B]">
              Required columns: <span className="font-mono">billing_month</span> (YYYY-MM), <span className="font-mono">consumption_kwh</span>, <span className="font-mono">electricity_cost</span>
            </p>
          </div>
        )}
      </Card>

      {/* Live Processing Jobs Pipeline */}
      {jobs.length > 0 && (
        <div className="space-y-4">
          <h3 className="text-sm font-semibold">Live Processing Queue</h3>
          {jobs.map((job) => (
            <Card key={job.job_id}>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-3 min-w-0">
                  <FileText className="h-5 w-5 text-[#059669] shrink-0" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{job.file_name}</p>
                    <p className="text-xs text-[#64748B]">
                      {job.bill_code}
                      {job.is_duplicate ? ' · Duplicate checksum detected' : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <StatusText status={job.status} />
                  {job.status === 'completed' && (
                    <Button size="sm" onClick={() => navigate(`/bills/${job.bill_id}`)}>
                      Open Review <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {job.status === 'failed' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={async () => {
                        const r = await billService.retry(job.bill_id);
                        setJobs((prev) => prev.map((x) => (x.job_id === job.job_id ? { ...x, job_id: r.job_id, status: 'processing', step_index: 1, error_message: null } : x)));
                      }}
                    >
                      Retry
                    </Button>
                  )}
                </div>
              </div>

              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800 mb-4">
                <div
                  className={`h-full transition-all duration-300 ${job.status === 'failed' ? 'bg-[#EF4444]' : 'bg-[#059669]'}`}
                  style={{ width: `${job.progress_pct}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
                {PIPELINE_STEPS.map((label, idx) => {
                  const stepNo = idx + 1;
                  const done = job.status === 'completed' || job.step_index > stepNo;
                  const active = job.status === 'processing' && job.step_index === stepNo;
                  const failed = job.status === 'failed' && job.step_index === stepNo;
                  return (
                    <div key={label} className="flex items-center gap-1.5 text-[#64748B] dark:text-slate-400">
                      {done ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#059669] shrink-0" />
                      ) : active ? (
                        <Loader2 className="h-3.5 w-3.5 text-[#3B82F6] animate-spin shrink-0" />
                      ) : failed ? (
                        <AlertCircle className="h-3.5 w-3.5 text-[#EF4444] shrink-0" />
                      ) : (
                        <span className="h-3.5 w-3.5 rounded-full border border-slate-300 shrink-0 dark:border-slate-600" />
                      )}
                      <span className={`truncate ${done || active ? 'text-[#0F172A] dark:text-slate-100 font-medium' : ''}`}>{label}</span>
                    </div>
                  );
                })}
              </div>

              {job.error_message && (
                <p className="mt-3 text-xs text-[#EF4444]">{job.error_message}</p>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
