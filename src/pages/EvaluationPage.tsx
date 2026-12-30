import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RefreshCw } from 'lucide-react';
import { evaluationService } from '@/src/services/intelligence';
import { useAppStore } from '@/src/stores/appStore';
import { Button, Card, StatusText } from '@/src/components/ui/Primitives';
import { formatDateDDMMMYYYY } from '@/src/utils/format';

export function EvaluationPage() {
  const { businessId, user } = useAppStore();
  const qc = useQueryClient();
  const canRun = user?.role === 'admin' || user?.role === 'energy_manager';
  const [running, setRunning] = useState(false);

  const { data: ocr } = useQuery({
    queryKey: ['eval-ocr', businessId],
    queryFn: () => evaluationService.getOcr(businessId),
    enabled: Boolean(businessId),
  });

  const { data: forecasting = [] } = useQuery({
    queryKey: ['eval-forecasting', businessId],
    queryFn: () => evaluationService.getForecasting(businessId),
    enabled: Boolean(businessId),
  });

  const { data: llm } = useQuery({
    queryKey: ['eval-llm', businessId],
    queryFn: () => evaluationService.getLlm(businessId),
    enabled: Boolean(businessId),
  });

  const handleRunEval = async () => {
    setRunning(true);
    try {
      const res = await evaluationService.run(businessId);
      toast.success(`Re-evaluated ${res.models_evaluated} forecasting models.`);
      qc.invalidateQueries({ queryKey: ['eval-forecasting'] });
      qc.invalidateQueries({ queryKey: ['eval-ocr'] });
      qc.invalidateQueries({ queryKey: ['eval-llm'] });
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Model Evaluation</h2>
          <p className="text-sm text-[#64748B] dark:text-slate-400">
            Transparent Document AI, Forecasting, and LLM API evaluation metrics
            {ocr?.is_synthetic ? ' · Holdout ground truth uses synthetic demo bills' : ''}
          </p>
        </div>
        {canRun && (
          <Button size="sm" onClick={handleRunEval} disabled={running}>
            <RefreshCw className={`h-3.5 w-3.5 ${running ? 'animate-spin' : ''}`} />
            Re-run Evaluation
          </Button>
        )}
      </div>

      {/* Document AI Section */}
      <Card className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold">Document AI Extraction Metrics</h3>
            <p className="text-xs text-[#64748B]">Evaluated strictly against held-out ground truth records</p>
          </div>
          {!ocr?.evaluated && <span className="text-xs text-amber-600 font-medium">Not evaluated</span>}
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          <div>
            <p className="text-xs text-[#64748B]">Docs Processed</p>
            <p className="mt-1 text-xl font-bold tabular-nums">{ocr?.total_documents_processed ?? 0}</p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">Provider Accuracy</p>
            <p className="mt-1 text-xl font-bold tabular-nums">{ocr?.evaluated ? `${ocr.provider_accuracy_pct}%` : 'Not evaluated'}</p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">Exact Match</p>
            <p className="mt-1 text-xl font-bold tabular-nums">{ocr?.evaluated ? `${ocr.exact_match_accuracy_pct}%` : 'Not evaluated'}</p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">Manual Review Rate</p>
            <p className="mt-1 text-xl font-bold tabular-nums">{ocr?.manual_review_rate_pct != null ? `${ocr.manual_review_rate_pct}%` : '—'}</p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">Avg Latency</p>
            <p className="mt-1 text-xl font-bold tabular-nums">{ocr?.avg_processing_time_ms != null ? `${ocr.avg_processing_time_ms} ms` : '—'}</p>
          </div>
        </div>

        <div className="overflow-x-auto border-t border-[#E2E8F0] pt-4 dark:border-[#1E293B]">
          <table className="w-full text-left text-xs">
            <thead className="text-[#64748B] border-b border-[#E2E8F0] dark:border-[#1E293B]">
              <tr>
                <th className="py-2 pr-4 font-medium">Field</th>
                <th className="py-2 pr-4 text-right font-medium">Samples</th>
                <th className="py-2 pr-4 text-right font-medium">Accuracy</th>
                <th className="py-2 text-right font-medium">Missing Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
              {(ocr?.field_metrics || []).map((fm: any) => (
                <tr key={fm.field}>
                  <td className="py-2.5 pr-4 font-mono">{fm.field}</td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">{fm.sample_count}</td>
                  <td className="py-2.5 pr-4 text-right tabular-nums font-medium">{fm.evaluated ? `${fm.accuracy_pct}%` : 'Not evaluated'}</td>
                  <td className="py-2.5 text-right tabular-nums">{fm.evaluated ? `${fm.missing_pct}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Forecasting Evaluation */}
      <Card className="p-0 overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#1E293B]">
          <h3 className="text-sm font-semibold">Forecasting Walk-Forward Validation Metrics</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8F0] bg-slate-50/60 text-[#64748B] dark:border-[#1E293B] dark:bg-slate-900/40">
              <tr>
                <th className="py-2.5 px-5 font-medium">Model</th>
                <th className="py-2.5 px-3 font-medium">Version</th>
                <th className="py-2.5 px-3 text-right font-medium">MAE</th>
                <th className="py-2.5 px-3 text-right font-medium">RMSE</th>
                <th className="py-2.5 px-3 text-right font-medium">MAPE</th>
                <th className="py-2.5 px-3 text-right font-medium">WAPE</th>
                <th className="py-2.5 px-3 text-right font-medium">PI Coverage</th>
                <th className="py-2.5 px-5 text-right font-medium">Train Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
              {forecasting.map((f: any) => (
                <tr key={f.id}>
                  <td className="py-2.5 px-5 font-semibold">{f.model_name}</td>
                  <td className="py-2.5 px-3 font-mono text-[#64748B]">{f.model_version}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{f.mae?.toLocaleString('en-IN')}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums font-semibold">{f.rmse?.toLocaleString('en-IN')}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{f.mape != null ? `${f.mape}%` : '—'}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{f.wape}%</td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{f.pi_coverage_pct}%</td>
                  <td className="py-2.5 px-5 text-right tabular-nums">{f.training_duration_ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* LLM Metrics */}
      <Card className="space-y-4">
        <h3 className="text-sm font-semibold">Gemini LLM Usage Metrics</h3>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          <div>
            <p className="text-xs text-[#64748B]">API Calls</p>
            <p className="mt-1 text-xl font-bold tabular-nums">{llm?.total_calls ?? 0}</p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">Total Tokens</p>
            <p className="mt-1 text-xl font-bold tabular-nums">{(llm?.total_tokens ?? 0).toLocaleString('en-IN')}</p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">Avg Response</p>
            <p className="mt-1 text-xl font-bold tabular-nums">{llm?.avg_latency_ms != null ? `${llm.avg_latency_ms} ms` : '—'}</p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">Est. Cost (USD)</p>
            <p className="mt-1 text-xl font-bold tabular-nums">${llm?.estimated_cost_usd ?? 0}</p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">Success Rate</p>
            <p className="mt-1 text-xl font-bold tabular-nums">
              {llm?.structured_success_rate_pct != null ? `${llm.structured_success_rate_pct}%` : 'Not evaluated'}
            </p>
          </div>
        </div>
        {(llm?.recent_logs || []).length > 0 && (
          <div className="overflow-x-auto border-t border-[#E2E8F0] pt-3 dark:border-[#1E293B]">
            <table className="w-full text-left text-xs">
              <thead className="text-[#64748B]">
                <tr>
                  <th className="py-1.5 pr-4 font-medium">Task</th>
                  <th className="py-1.5 pr-4 font-medium">Model</th>
                  <th className="py-1.5 pr-4 text-right font-medium">Latency</th>
                  <th className="py-1.5 pr-4 font-medium">Status</th>
                  <th className="py-1.5 text-right font-medium">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
                {llm.recent_logs.map((l: any) => (
                  <tr key={l.id}>
                    <td className="py-2 pr-4 font-mono">{l.task_type}</td>
                    <td className="py-2 pr-4">{l.model_name}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{l.latency_ms} ms</td>
                    <td className="py-2 pr-4"><StatusText status={l.success ? 'completed' : 'failed'} /></td>
                    <td className="py-2 text-right text-[#64748B]">{formatDateDDMMMYYYY(l.created_at.slice(0, 10))}</td>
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
