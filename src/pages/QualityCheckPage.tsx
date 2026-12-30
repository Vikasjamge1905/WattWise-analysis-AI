import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Check, X, ExternalLink } from 'lucide-react';
import { qualityService } from '@/src/services';
import { useAppStore } from '@/src/stores/appStore';
import { Button, Card, EmptyState, Select, StatusText } from '@/src/components/ui/Primitives';

export function QualityCheckPage() {
  const { businessId, user } = useAppStore();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const canReview = user?.role === 'admin' || user?.role === 'energy_manager';

  const [severity, setSeverity] = useState('');
  const [status, setStatus] = useState('');

  const { data: summary } = useQuery({
    queryKey: ['quality-summary', businessId],
    queryFn: () => qualityService.getSummary(businessId),
    enabled: Boolean(businessId),
  });

  const { data: issues = [] } = useQuery({
    queryKey: ['quality-issues', businessId, severity, status],
    queryFn: () => qualityService.getIssues({ business_id: businessId, severity: severity || undefined, status: status || undefined }),
    enabled: Boolean(businessId),
  });

  const handleReview = async (id: string, reviewStatus: 'approved' | 'rejected' | 'resolved') => {
    try {
      await qualityService.updateIssue(id, reviewStatus);
      toast.success(`Issue marked ${reviewStatus}.`);
      qc.invalidateQueries({ queryKey: ['quality-issues'] });
      qc.invalidateQueries({ queryKey: ['quality-summary'] });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Automated Quality Check</h2>
        <p className="text-sm text-[#64748B] dark:text-slate-400">
          Deterministic bill auditing across meter readings, component sums, duplicate checksums, and OCR confidence.
        </p>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'Bills Checked', value: summary?.total_checked ?? 0 },
          { label: 'Passed', value: summary?.passed_bills ?? 0, color: 'text-[#059669]' },
          { label: 'Failed', value: summary?.failed_bills ?? 0, color: 'text-[#EF4444]' },
          { label: 'Manual Review', value: summary?.manual_review_bills ?? 0, color: 'text-[#D97706]' },
          { label: 'Missing Fields', value: summary?.missing_fields_count ?? 0 },
          { label: 'Duplicates', value: summary?.duplicate_bills_count ?? 0, color: 'text-[#EF4444]' },
        ].map((kpi) => (
          <Card key={kpi.label} className="p-4">
            <p className="text-xs text-[#64748B]">{kpi.label}</p>
            <p className={`mt-1 text-2xl font-bold tabular-nums ${kpi.color || ''}`}>{kpi.value}</p>
          </Card>
        ))}
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <Select value={severity} onChange={(e) => setSeverity(e.target.value)}>
          <option value="">All Severities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All Review States</option>
          <option value="open">Open</option>
          <option value="approved">Approved</option>
          <option value="resolved">Resolved</option>
          <option value="rejected">Rejected</option>
        </Select>
      </div>

      {/* Issues Table */}
      <Card className="p-0 overflow-hidden">
        {issues.length === 0 ? (
          <div className="p-6">
            <EmptyState title="No validation issues found" description="All bills matching these filters passed automated quality control." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E2E8F0] bg-slate-50/60 text-xs text-[#64748B] dark:border-[#1E293B] dark:bg-slate-900/40">
                <tr>
                  <th className="py-3 px-4 font-medium">Bill / Branch</th>
                  <th className="py-3 px-3 font-medium">Severity</th>
                  <th className="py-3 px-3 font-medium">Issue & Evidence</th>
                  <th className="py-3 px-3 font-medium">Extracted / Expected</th>
                  <th className="py-3 px-3 font-medium">Status</th>
                  <th className="py-3 px-4 text-right font-medium">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
                {issues.map((iss) => (
                  <tr key={iss.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4 align-top">
                      <button
                        onClick={() => navigate(`/bills/${iss.bill_id}`)}
                        className="font-mono text-xs font-semibold text-[#059669] hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        {iss.bill_code} <ExternalLink className="h-3 w-3" />
                      </button>
                      <p className="text-xs text-[#64748B]">{iss.branch_name}</p>
                    </td>
                    <td className="py-3 px-3 align-top"><StatusText status={iss.severity} /></td>
                    <td className="py-3 px-3 align-top max-w-sm">
                      <p className="text-xs font-semibold text-[#0F172A] dark:text-slate-100">{iss.description}</p>
                      <p className="text-[11px] text-[#64748B] mt-0.5">{iss.suggested_correction}</p>
                    </td>
                    <td className="py-3 px-3 align-top text-xs tabular-nums">
                      <p>{iss.extracted_value || 'null'}</p>
                      <p className="text-[11px] text-[#64748B]">Exp: {iss.expected_value || '—'}</p>
                    </td>
                    <td className="py-3 px-3 align-top"><StatusText status={iss.review_status} /></td>
                    <td className="py-3 px-4 align-top text-right">
                      {canReview && (
                        <div className="inline-flex items-center gap-1">
                          <Button variant="secondary" size="sm" onClick={() => handleReview(iss.id, 'resolved')} title="Mark resolved">
                            <Check className="h-3.5 w-3.5 text-[#059669]" />
                          </Button>
                          <Button variant="secondary" size="sm" onClick={() => handleReview(iss.id, 'rejected')} title="Reject bill issue">
                            <X className="h-3.5 w-3.5 text-[#EF4444]" />
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
