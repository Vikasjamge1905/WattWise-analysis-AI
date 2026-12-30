import { Router } from 'express';
import { z } from 'zod';
import { db, nowIso, uid } from '../db.ts';
import { assertBusinessAccess, requireAuth, requireRoles, type AuthedRequest } from '../services/security.ts';
import { generateForecast, loadBranchHistory, trainAndEvaluateModels } from '../services/forecastService.ts';
import { detectAnomalies } from '../services/anomalyService.ts';
import { calculateTariffCost } from '../services/tariffService.ts';
import { runCopilotChat } from '../services/copilotService.ts';
import { buildCsvReport, buildExcelReport, buildPdfReport } from '../services/reportService.ts';

export const intelligenceRouter = Router();

function getBusinessScope(req: AuthedRequest): string | null {
  const bId = String(req.query.business_id || req.body?.business_id || req.user!.business_ids[0] || '');
  if (!bId || !assertBusinessAccess(req.user!, bId)) return null;
  return bId;
}

function getDateWindow(req: AuthedRequest): { from: string | null; to: string | null } {
  const from = req.query.from ? String(req.query.from).slice(0, 7) : null;
  const to = req.query.to ? String(req.query.to).slice(0, 7) : null;
  return { from, to };
}

// --- DASHBOARD ---
intelligenceRouter.get('/dashboard/summary', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) {
    res.status(403).json({ error: 'Unauthorized business scope' });
    return;
  }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;
  const { from, to } = getDateWindow(req);

  const monthly = db
    .prepare(
      `SELECT billing_month, SUM(consumption_kwh) as kwh, SUM(electricity_cost) as cost
       FROM consumption_records
       WHERE business_id = ?
         AND (? IS NULL OR branch_id = ?)
         AND (? IS NULL OR billing_month >= ?)
         AND (? IS NULL OR billing_month <= ?)
       GROUP BY billing_month ORDER BY billing_month ASC`
    )
    .all(businessId, branchId, branchId, from, from, to, to) as Array<{ billing_month: string; kwh: number; cost: number }>;

  const totalKwh = monthly.reduce((s, m) => s + m.kwh, 0);
  const totalCost = monthly.reduce((s, m) => s + m.cost, 0);

  // Compare last 2 halves or last 2 months for % change
  const mid = Math.floor(monthly.length / 2);
  let kwhDeltaPct = 0;
  let costDeltaPct = 0;
  if (monthly.length >= 2) {
    const prevSlice = monthly.slice(0, mid);
    const currSlice = monthly.slice(mid);
    const prevKwh = prevSlice.reduce((s, m) => s + m.kwh, 0);
    const currKwh = currSlice.reduce((s, m) => s + m.kwh, 0);
    const prevCost = prevSlice.reduce((s, m) => s + m.cost, 0);
    const currCost = currSlice.reduce((s, m) => s + m.cost, 0);
    if (prevKwh > 0) kwhDeltaPct = Math.round(((currKwh - prevKwh) / prevKwh) * 1000) / 10;
    if (prevCost > 0) costDeltaPct = Math.round(((currCost - prevCost) / prevCost) * 1000) / 10;
  }

  // Latest month budget utilization
  const latestMonth = monthly[monthly.length - 1]?.billing_month || '';
  const latestCost = monthly[monthly.length - 1]?.cost || 0;
  const budgetRow = db
    .prepare(
      `SELECT COALESCE(SUM(monthly_budget), 0) as total_budget FROM branches WHERE business_id = ? AND is_active = 1 AND (? IS NULL OR id = ?)`
    )
    .get(businessId, branchId, branchId) as { total_budget: number };
  const monthlyBudget = budgetRow.total_budget || 0;
  const budgetUtilPct = monthlyBudget > 0 ? Math.round((latestCost / monthlyBudget) * 1000) / 10 : 0;

  // Next month forecast
  const nextFc = db
    .prepare(
      `SELECT fv.forecast_month, fv.predicted_kwh, fv.estimated_cost_inr, fv.lower_cost_inr, fv.upper_cost_inr, m.model_name
       FROM forecasts f
       JOIN forecast_values fv ON fv.forecast_id = f.id
       JOIN ml_models m ON m.id = f.model_id
       WHERE f.business_id = ? AND (? IS NULL AND f.branch_id IS NULL OR f.branch_id = ?) AND fv.horizon_step = 1
       ORDER BY f.created_at DESC LIMIT 1`
    )
    .get(businessId, branchId, branchId) as any;

  // Anomalies breakdown
  const anomalyRows = db
    .prepare(
      `SELECT severity, COUNT(*) as c FROM anomalies WHERE business_id = ? AND (? IS NULL OR branch_id = ?) AND status IN ('open','investigating','confirmed') GROUP BY severity`
    )
    .all(businessId, branchId, branchId) as Array<{ severity: string; c: number }>;
  const anomalyBreakdown: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  let activeAnomalies = 0;
  anomalyRows.forEach((r) => {
    anomalyBreakdown[r.severity] = r.c;
    activeAnomalies += r.c;
  });

  // Bills counts
  const billsApproved = db
    .prepare(`SELECT COUNT(*) as c FROM electricity_bills WHERE business_id = ? AND is_archived = 0 AND approval_status = 'approved' AND (? IS NULL OR branch_id = ?)`)
    .get(businessId, branchId, branchId) as { c: number };
  const billsPending = db
    .prepare(`SELECT COUNT(*) as c FROM electricity_bills WHERE business_id = ? AND is_archived = 0 AND approval_status = 'pending_review' AND (? IS NULL OR branch_id = ?)`)
    .get(businessId, branchId, branchId) as { c: number };

  const biz = db.prepare(`SELECT name, is_synthetic FROM businesses WHERE id = ?`).get(businessId) as { name: string; is_synthetic: number };

  res.json({
    business_name: biz?.name ?? '',
    is_synthetic_demo: Boolean(biz?.is_synthetic),
    latest_month: latestMonth,
    total_consumption_kwh: Math.round(totalKwh),
    consumption_change_pct: kwhDeltaPct,
    total_cost_inr: Math.round(totalCost),
    cost_change_pct: costDeltaPct,
    sparkline_kwh: monthly.slice(-12).map((m) => ({ month: m.billing_month, value: Math.round(m.kwh) })),
    sparkline_cost: monthly.slice(-12).map((m) => ({ month: m.billing_month, value: Math.round(m.cost) })),
    predicted_next_month: nextFc
      ? {
          month: nextFc.forecast_month,
          kwh: nextFc.predicted_kwh,
          amount_inr: nextFc.estimated_cost_inr,
          lower_inr: nextFc.lower_cost_inr,
          upper_inr: nextFc.upper_cost_inr,
          model_name: nextFc.model_name,
        }
      : null,
    monthly_budget_inr: Math.round(monthlyBudget),
    latest_month_cost_inr: Math.round(latestCost),
    budget_utilization_pct: budgetUtilPct,
    remaining_budget_inr: Math.round(monthlyBudget - latestCost),
    active_anomalies: activeAnomalies,
    anomaly_breakdown: anomalyBreakdown,
    bills_approved: billsApproved.c,
    bills_awaiting_review: billsPending.c,
  });
});

intelligenceRouter.get('/dashboard/consumption', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;
  const rows = db
    .prepare(
      `SELECT billing_month, SUM(consumption_kwh) as actual_kwh, SUM(electricity_cost) as cost_inr
       FROM consumption_records
       WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
       GROUP BY billing_month ORDER BY billing_month DESC LIMIT 18`
    )
    .all(businessId, branchId, branchId)
    .reverse() as Array<{ billing_month: string; actual_kwh: number; cost_inr: number }>;

  const fcRows = db
    .prepare(
      `SELECT fv.forecast_month, fv.predicted_kwh, fv.lower_kwh, fv.upper_kwh, fv.estimated_cost_inr
       FROM forecasts f JOIN forecast_values fv ON fv.forecast_id = f.id
       WHERE f.business_id = ? AND (? IS NULL AND f.branch_id IS NULL OR f.branch_id = ?)
       AND f.id = (SELECT id FROM forecasts WHERE business_id = ? AND (? IS NULL AND branch_id IS NULL OR branch_id = ?) ORDER BY created_at DESC LIMIT 1)
       ORDER BY fv.horizon_step ASC`
    )
    .all(businessId, branchId, branchId, businessId, branchId, branchId) as Array<any>;

  res.json({
    historical: rows.map((r) => ({ month: r.billing_month, actual_kwh: Math.round(r.actual_kwh), cost_inr: Math.round(r.cost_inr) })),
    forecast: fcRows.map((f) => ({
      month: f.forecast_month,
      predicted_kwh: f.predicted_kwh,
      lower_kwh: f.lower_kwh,
      upper_kwh: f.upper_kwh,
      estimated_cost_inr: f.estimated_cost_inr,
    })),
  });
});

intelligenceRouter.get('/dashboard/expenses', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;
  const breakdown = db
    .prepare(
      `SELECT COALESCE(SUM(energy_charges),0) as energy_charges,
              COALESCE(SUM(fixed_charges),0) as fixed_charges,
              COALESCE(SUM(demand_charges),0) as demand_charges,
              COALESCE(SUM(fuel_adjustment_charges),0) as fac_charges,
              COALESCE(SUM(electricity_duty),0) as duty,
              COALESCE(SUM(taxes),0) as taxes
       FROM electricity_bills
       WHERE business_id = ? AND is_archived = 0 AND approval_status = 'approved' AND (? IS NULL OR branch_id = ?)`
    )
    .get(businessId, branchId, branchId) as Record<string, number>;

  const branchRank = db
    .prepare(
      `SELECT br.id, br.name, br.city, br.electricity_provider, br.monthly_budget,
              COALESCE(SUM(c.consumption_kwh), 0) as total_kwh,
              COALESCE(SUM(c.electricity_cost), 0) as total_cost
       FROM branches br
       LEFT JOIN consumption_records c ON c.branch_id = br.id
       WHERE br.business_id = ? AND br.is_active = 1
       GROUP BY br.id ORDER BY total_kwh DESC`
    )
    .all(businessId);

  res.json({
    cost_breakdown: [
      { name: 'Energy Charges', value: Math.round(breakdown.energy_charges) },
      { name: 'Electricity Duty', value: Math.round(breakdown.duty) },
      { name: 'Fuel Adjustment (FAC)', value: Math.round(breakdown.fac_charges) },
      { name: 'Fixed Charges', value: Math.round(breakdown.fixed_charges) },
      { name: 'Demand & Taxes', value: Math.round(breakdown.demand_charges + breakdown.taxes) },
    ].filter((i) => i.value > 0),
    branch_consumption: branchRank,
  });
});

intelligenceRouter.get('/dashboard/insights', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }

  const topBranch = db
    .prepare(
      `SELECT br.name, SUM(c.consumption_kwh) as kwh, SUM(c.electricity_cost) as cost
       FROM consumption_records c JOIN branches br ON br.id = c.branch_id
       WHERE c.business_id = ? GROUP BY br.id ORDER BY kwh DESC LIMIT 1`
    )
    .get(businessId) as { name: string; kwh: number; cost: number } | undefined;

  const openIssues = db
    .prepare(
      `SELECT COUNT(*) as c FROM validation_issues v JOIN electricity_bills b ON b.id = v.bill_id WHERE b.business_id = ? AND v.review_status = 'open'`
    )
    .get(businessId) as { c: number };

  const openAnomalies = db
    .prepare(`SELECT COUNT(*) as c FROM anomalies WHERE business_id = ? AND status = 'open'`)
    .get(businessId) as { c: number };

  const insights = [];
  if (topBranch) {
    insights.push({
      id: 'top-branch',
      title: `${topBranch.name} is the highest consuming location`,
      detail: `Cumulative consumption totals ${Math.round(topBranch.kwh).toLocaleString('en-IN')} kWh (₹${Math.round(topBranch.cost).toLocaleString('en-IN')}). Shifting peak cooling loads by 1 hour can lower slab exposure.`,
      action_label: 'Compare branches',
      action_path: '/analytics',
    });
  }
  if (openIssues.c > 0) {
    insights.push({
      id: 'qa-issues',
      title: `${openIssues.c} bill quality issues require review`,
      detail: 'Unresolved duplicate uploads, meter reading discrepancies, or component mismatches are excluded from approved analytics until verified.',
      action_label: 'Review quality queue',
      action_path: '/quality-check',
    });
  }
  if (openAnomalies.c > 0) {
    insights.push({
      id: 'anomalies',
      title: `${openAnomalies.c} energy anomalies remain open`,
      detail: 'Multivariate Isolation Forest and seasonal baseline rules detected abnormal monthly consumption spikes or drops.',
      action_label: 'Investigate anomalies',
      action_path: '/anomalies',
    });
  }
  insights.push({
    id: 'sim-saving',
    title: 'Estimated 10% conservation opportunity',
    detail: 'Run the Budget Planner what-if simulator to quantify monthly and annual INR savings under configured slab tariffs.',
    action_label: 'Open simulator',
    action_path: '/budget',
  });

  const upcomingDue = db
    .prepare(
      `SELECT b.id, b.bill_code, br.name as branch_name, b.due_date, b.total_payable_amount, b.payment_status
       FROM electricity_bills b JOIN branches br ON br.id = b.branch_id
       WHERE b.business_id = ? AND b.is_archived = 0 AND b.payment_status != 'paid' AND b.due_date IS NOT NULL
       ORDER BY b.due_date ASC LIMIT 5`
    )
    .all(businessId);

  res.json({ insights, upcoming_due_dates: upcomingDue });
});

intelligenceRouter.get('/dashboard/recent-bills', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;
  const items = db
    .prepare(
      `SELECT b.id, b.bill_code, br.name as branch_name, b.electricity_provider, b.billing_month,
              b.units_consumed_kwh, b.total_payable_amount, b.due_date, b.validation_status, b.approval_status, b.payment_status
       FROM electricity_bills b JOIN branches br ON br.id = b.branch_id
       WHERE b.business_id = ? AND b.is_archived = 0 AND (? IS NULL OR b.branch_id = ?)
       ORDER BY b.billing_month DESC, b.created_at DESC LIMIT 6`
    )
    .all(businessId, branchId, branchId);
  res.json({ items });
});

// --- ANALYTICS ---
intelligenceRouter.get('/analytics/consumption', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;
  const provider = req.query.provider ? String(req.query.provider) : null;
  const { from, to } = getDateWindow(req);

  const monthly = db
    .prepare(
      `SELECT c.billing_month,
              SUM(c.consumption_kwh) as kwh,
              SUM(c.electricity_cost) as cost,
              AVG(c.max_demand_kva) as peak_demand_kva
       FROM consumption_records c
       JOIN branches br ON br.id = c.branch_id
       WHERE c.business_id = ?
         AND (? IS NULL OR c.branch_id = ?)
         AND (? IS NULL OR br.electricity_provider = ?)
         AND (? IS NULL OR c.billing_month >= ?)
         AND (? IS NULL OR c.billing_month <= ?)
       GROUP BY c.billing_month ORDER BY c.billing_month ASC`
    )
    .all(businessId, branchId, branchId, provider, provider, from, from, to, to) as Array<{
    billing_month: string; kwh: number; cost: number; peak_demand_kva: number | null;
  }>;

  const totalKwh = monthly.reduce((s, m) => s + m.kwh, 0);
  const totalCost = monthly.reduce((s, m) => s + m.cost, 0);
  const highest = [...monthly].sort((a, b) => b.kwh - a.kwh)[0] ?? null;
  const lowest = [...monthly].sort((a, b) => a.kwh - b.kwh)[0] ?? null;

  const series = monthly.map((m, idx) => {
    const prev = idx > 0 ? monthly[idx - 1].kwh : null;
    const momPct = prev && prev > 0 ? Math.round(((m.kwh - prev) / prev) * 1000) / 10 : null;
    return {
      month: m.billing_month,
      kwh: Math.round(m.kwh),
      cost_inr: Math.round(m.cost),
      cost_per_kwh: m.kwh > 0 ? Math.round((m.cost / m.kwh) * 100) / 100 : 0,
      peak_demand_kva: m.peak_demand_kva ? Math.round(m.peak_demand_kva) : null,
      mom_pct: momPct,
    };
  });

  // YoY comparison by calendar month
  const yoyMap = new Map<string, Record<string, number | string>>();
  for (const m of monthly) {
    const [yr, mo] = m.billing_month.split('-');
    if (!yoyMap.has(mo)) yoyMap.set(mo, { month_num: mo });
    yoyMap.get(mo)![yr] = Math.round(m.kwh);
  }

  res.json({
    summary: {
      total_kwh: Math.round(totalKwh),
      avg_monthly_kwh: monthly.length ? Math.round(totalKwh / monthly.length) : 0,
      total_cost_inr: Math.round(totalCost),
      avg_monthly_bill_inr: monthly.length ? Math.round(totalCost / monthly.length) : 0,
      effective_cost_per_kwh: totalKwh > 0 ? Math.round((totalCost / totalKwh) * 100) / 100 : 0,
      highest_month: highest ? { month: highest.billing_month, kwh: Math.round(highest.kwh) } : null,
      lowest_month: lowest ? { month: lowest.billing_month, kwh: Math.round(lowest.kwh) } : null,
    },
    series,
    yoy: Array.from(yoyMap.values()).sort((a, b) => String(a.month_num).localeCompare(String(b.month_num))),
  });
});

intelligenceRouter.get('/analytics/cost', requireAuth, (req: AuthedRequest, res) => {
  res.redirect(307, `/api/v1/analytics/consumption?${new URLSearchParams(req.query as Record<string, string>).toString()}`);
});

intelligenceRouter.get('/analytics/trends', requireAuth, (req: AuthedRequest, res) => {
  res.redirect(307, `/api/v1/analytics/consumption?${new URLSearchParams(req.query as Record<string, string>).toString()}`);
});

intelligenceRouter.get('/analytics/branches', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const rows = db
    .prepare(
      `SELECT br.id, br.name, br.code, br.city, br.electricity_provider, br.floor_area_sqft,
              COALESCE(SUM(c.consumption_kwh), 0) as total_kwh,
              COALESCE(SUM(c.electricity_cost), 0) as total_cost,
              COUNT(c.id) as months_count
       FROM branches br
       LEFT JOIN consumption_records c ON c.branch_id = br.id
       WHERE br.business_id = ? AND br.is_active = 1
       GROUP BY br.id ORDER BY total_kwh DESC`
    )
    .all(businessId) as Array<any>;
  res.json({
    items: rows.map((r) => ({
      ...r,
      total_kwh: Math.round(r.total_kwh),
      total_cost: Math.round(r.total_cost),
      avg_monthly_kwh: r.months_count ? Math.round(r.total_kwh / r.months_count) : 0,
      cost_per_kwh: r.total_kwh > 0 ? Math.round((r.total_cost / r.total_kwh) * 100) / 100 : 0,
      kwh_per_sqft: r.floor_area_sqft && r.months_count ? Math.round((r.total_kwh / r.months_count / r.floor_area_sqft) * 100) / 100 : null,
    })),
  });
});

intelligenceRouter.get('/analytics/seasonality', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;
  const rows = db
    .prepare(
      `SELECT SUBSTR(billing_month, 6, 2) as cal_month,
              AVG(consumption_kwh) as avg_kwh,
              AVG(electricity_cost) as avg_cost
       FROM consumption_records
       WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
       GROUP BY cal_month ORDER BY cal_month ASC`
    )
    .all(businessId, branchId, branchId) as Array<{ cal_month: string; avg_kwh: number; avg_cost: number }>;

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const heatmap = db
    .prepare(
      `SELECT br.name as branch_name, c.billing_month, c.consumption_kwh
       FROM consumption_records c JOIN branches br ON br.id = c.branch_id
       WHERE c.business_id = ? AND c.billing_month >= (SELECT MAX(billing_month) FROM consumption_records WHERE business_id = ?)
       ORDER BY br.name ASC`
    )
    .all(businessId, businessId);

  const heatRows = db
    .prepare(
      `SELECT br.name as branch_name, SUBSTR(c.billing_month, 6, 2) as mo, ROUND(AVG(c.consumption_kwh)) as kwh
       FROM consumption_records c JOIN branches br ON br.id = c.branch_id
       WHERE c.business_id = ?
       GROUP BY br.id, mo ORDER BY br.name ASC, mo ASC`
    )
    .all(businessId);

  res.json({
    seasonal: rows.map((r) => ({
      month_num: r.cal_month,
      month: monthNames[Number(r.cal_month) - 1] || r.cal_month,
      avg_kwh: Math.round(r.avg_kwh),
      avg_cost_inr: Math.round(r.avg_cost),
    })),
    heatmap: heatRows,
    latest: heatmap,
  });
});

intelligenceRouter.get('/analytics/cost-breakdown', requireAuth, (req: AuthedRequest, res) => {
  res.redirect(307, `/api/v1/dashboard/expenses?${new URLSearchParams(req.query as Record<string, string>).toString()}`);
});

// --- FORECASTING ---
intelligenceRouter.post('/forecast/train', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const schema = z.object({
    branch_id: z.string().optional().nullable(),
    horizon_months: z.number().int().min(1).max(12).default(6),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) { res.status(400).json({ error: 'Invalid training parameters.' }); return; }
  try {
    const out = trainAndEvaluateModels({
      businessId,
      branchId: parsed.data.branch_id ?? null,
      horizonMonths: parsed.data.horizon_months,
      userId: req.user!.id,
    });
    res.json(out);
  } catch (err: any) {
    res.status(400).json({ error: String(err?.message || err) });
  }
});

intelligenceRouter.post('/forecast/predict', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const schema = z.object({
    branch_id: z.string().optional().nullable(),
    model_id: z.string().optional().nullable(),
    horizon_months: z.number().int().min(1).max(12).default(6),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) { res.status(400).json({ error: 'Invalid prediction request.' }); return; }
  try {
    const out = generateForecast({
      businessId,
      branchId: parsed.data.branch_id ?? null,
      modelId: parsed.data.model_id ?? null,
      horizonMonths: parsed.data.horizon_months,
      userId: req.user!.id,
    });
    res.json(out);
  } catch (err: any) {
    res.status(400).json({ error: String(err?.message || err) });
  }
});

intelligenceRouter.get('/forecast/models', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;
  const rows = db
    .prepare(
      `SELECT m.*, e.mae, e.rmse, e.mape, e.wape, e.pi_coverage_pct, e.validation_points_json
       FROM ml_models m
       LEFT JOIN model_evaluations e ON e.model_id = m.id
       WHERE m.business_id = ? AND (? IS NULL AND m.branch_id IS NULL OR m.branch_id = ?)
       ORDER BY e.rmse ASC`
    )
    .all(businessId, branchId, branchId) as Array<any>;

  res.json({
    items: rows.map((r) => ({
      ...r,
      is_best: Boolean(r.is_best),
      parameters: JSON.parse(r.parameters_json || '{}'),
      feature_importance: JSON.parse(r.feature_importance_json || '[]'),
      validation_points: JSON.parse(r.validation_points_json || '[]'),
    })),
  });
});

intelligenceRouter.get('/forecast/comparison', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;

  const history = loadBranchHistory(businessId, branchId);
  const latestForecast = db
    .prepare(
      `SELECT f.*, m.model_name, m.algorithm, m.trained_at, m.model_version
       FROM forecasts f JOIN ml_models m ON m.id = f.model_id
       WHERE f.business_id = ? AND (? IS NULL AND f.branch_id IS NULL OR f.branch_id = ?)
       ORDER BY f.created_at DESC LIMIT 1`
    )
    .get(businessId, branchId, branchId) as any;

  const forecastValues = latestForecast
    ? db.prepare(`SELECT * FROM forecast_values WHERE forecast_id = ? ORDER BY horizon_step ASC`).all(latestForecast.id)
    : [];

  res.json({
    history: history.slice(-18).map((h) => ({ month: h.billing_month, actual_kwh: Math.round(h.consumption_kwh), actual_cost: Math.round(h.electricity_cost) })),
    forecast: latestForecast
      ? {
          id: latestForecast.id,
          model_id: latestForecast.model_id,
          model_name: latestForecast.model_name,
          model_version: latestForecast.model_version,
          trained_at: latestForecast.trained_at,
          horizon_months: latestForecast.horizon_months,
          tariff_assumption: JSON.parse(latestForecast.tariff_assumption_json || '{}'),
          uncertainty_warning: latestForecast.uncertainty_warning,
          values: forecastValues,
        }
      : null,
  });
});

intelligenceRouter.get('/forecast/history', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const items = db
    .prepare(
      `SELECT f.id, f.horizon_months, f.created_at, br.name as branch_name, m.model_name, m.model_version,
              (SELECT SUM(predicted_kwh) FROM forecast_values fv WHERE fv.forecast_id = f.id) as total_predicted_kwh,
              (SELECT SUM(estimated_cost_inr) FROM forecast_values fv WHERE fv.forecast_id = f.id) as total_estimated_cost
       FROM forecasts f
       JOIN ml_models m ON m.id = f.model_id
       LEFT JOIN branches br ON br.id = f.branch_id
       WHERE f.business_id = ?
       ORDER BY f.created_at DESC LIMIT 25`
    )
    .all(businessId);
  res.json({ items });
});

intelligenceRouter.get('/forecast/:id', requireAuth, (req: AuthedRequest, res) => {
  const f = db.prepare(`SELECT * FROM forecasts WHERE id = ?`).get(req.params.id) as any;
  if (!f || !assertBusinessAccess(req.user!, f.business_id)) {
    res.status(404).json({ error: 'Forecast not found' });
    return;
  }
  const values = db.prepare(`SELECT * FROM forecast_values WHERE forecast_id = ? ORDER BY horizon_step ASC`).all(f.id);
  res.json({ ...f, values });
});

// --- BUDGETS & WHAT-IF SIMULATOR ---
intelligenceRouter.get('/budgets', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const items = db
    .prepare(
      `SELECT bu.*, br.name as branch_name, br.city as branch_city
       FROM budgets bu LEFT JOIN branches br ON br.id = bu.branch_id
       WHERE bu.business_id = ? ORDER BY bu.created_at DESC`
    )
    .all(businessId);
  res.json({ items });
});

intelligenceRouter.get('/budgets/summary', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;

  const latest = db
    .prepare(`SELECT MAX(billing_month) as m FROM consumption_records WHERE business_id = ?`)
    .get(businessId) as { m: string | null };
  const latestMonth = latest?.m || '';

  const branches = db
    .prepare(`SELECT id, name, city, electricity_provider, monthly_budget FROM branches WHERE business_id = ? AND is_active = 1 AND (? IS NULL OR id = ?)`)
    .all(businessId, branchId, branchId) as Array<{ id: string; name: string; city: string; electricity_provider: string; monthly_budget: number }>;

  const branchComparisons = branches.map((br) => {
    const rec = db
      .prepare(`SELECT electricity_cost, consumption_kwh FROM consumption_records WHERE branch_id = ? AND billing_month = ?`)
      .get(br.id, latestMonth) as { electricity_cost: number; consumption_kwh: number } | undefined;
    const actual = Math.round(rec?.electricity_cost ?? 0);
    const budget = Math.round(br.monthly_budget);
    const utilPct = budget > 0 ? Math.round((actual / budget) * 1000) / 10 : 0;
    return {
      branch_id: br.id,
      branch_name: br.name,
      city: br.city,
      provider: br.electricity_provider,
      allocated_budget: budget,
      actual_cost: actual,
      remaining: budget - actual,
      utilization_pct: utilPct,
      status: utilPct > 100 ? 'over_budget' : utilPct >= 80 ? 'warning' : 'healthy',
    };
  });

  const totalBudget = branchComparisons.reduce((s, b) => s + b.allocated_budget, 0);
  const totalActual = branchComparisons.reduce((s, b) => s + b.actual_cost, 0);

  const nextFc = db
    .prepare(
      `SELECT fv.estimated_cost_inr, fv.predicted_kwh, fv.forecast_month FROM forecasts f JOIN forecast_values fv ON fv.forecast_id = f.id
       WHERE f.business_id = ? AND (? IS NULL AND f.branch_id IS NULL OR f.branch_id = ?) AND fv.horizon_step = 1
       ORDER BY f.created_at DESC LIMIT 1`
    )
    .get(businessId, branchId, branchId) as { estimated_cost_inr: number; predicted_kwh: number; forecast_month: string } | undefined;

  const monthlyHistory = db
    .prepare(
      `SELECT billing_month, SUM(electricity_cost) as actual_cost
       FROM consumption_records WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
       GROUP BY billing_month ORDER BY billing_month DESC LIMIT 12`
    )
    .all(businessId, branchId, branchId)
    .reverse()
    .map((r: any) => ({
      month: r.billing_month,
      actual_cost: Math.round(r.actual_cost),
      budget: totalBudget,
      utilization_pct: totalBudget > 0 ? Math.round((r.actual_cost / totalBudget) * 1000) / 10 : 0,
    }));

  const forecastedCost = nextFc?.estimated_cost_inr ?? 0;
  const expectedOverrun = Math.max(0, forecastedCost - totalBudget);

  res.json({
    month: latestMonth,
    total_allocated_budget: totalBudget,
    actual_cost: totalActual,
    remaining_budget: totalBudget - totalActual,
    forecasted_cost: forecastedCost,
    expected_overrun: expectedOverrun,
    utilization_pct: totalBudget > 0 ? Math.round((totalActual / totalBudget) * 1000) / 10 : 0,
    branch_comparisons: branchComparisons,
    monthly_vs_budget: monthlyHistory,
  });
});

intelligenceRouter.post('/budgets', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const schema = z.object({
    branch_id: z.string().optional().nullable(),
    period_type: z.enum(['monthly', 'quarterly', 'annual']).default('monthly'),
    period_label: z.string().min(2),
    allocated_amount: z.number().positive(),
    alert_threshold_pct: z.number().min(10).max(120).default(80),
    notes: z.string().optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid budget data.' }); return; }
  const id = uid();
  const now = nowIso();
  db.prepare(`
    INSERT INTO budgets (id, business_id, branch_id, period_type, period_label, allocated_amount, alert_threshold_pct, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, businessId, parsed.data.branch_id ?? null, parsed.data.period_type, parsed.data.period_label, parsed.data.allocated_amount, parsed.data.alert_threshold_pct, parsed.data.notes ?? null, now, now);

  if (parsed.data.period_type === 'monthly' && parsed.data.branch_id) {
    db.prepare(`UPDATE branches SET monthly_budget = ?, updated_at = ? WHERE id = ? AND business_id = ?`).run(
      parsed.data.allocated_amount, now, parsed.data.branch_id, businessId
    );
  }
  res.status(201).json(db.prepare(`SELECT * FROM budgets WHERE id = ?`).get(id));
});

intelligenceRouter.patch('/budgets/:id', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const cur = db.prepare(`SELECT * FROM budgets WHERE id = ?`).get(req.params.id) as any;
  if (!cur || !assertBusinessAccess(req.user!, cur.business_id)) {
    res.status(404).json({ error: 'Budget not found' }); return;
  }
  const newAmt = Number(req.body?.allocated_amount ?? cur.allocated_amount);
  const newThresh = Number(req.body?.alert_threshold_pct ?? cur.alert_threshold_pct);
  db.prepare(`UPDATE budgets SET allocated_amount = ?, alert_threshold_pct = ?, updated_at = ? WHERE id = ?`).run(newAmt, newThresh, nowIso(), cur.id);
  if (cur.period_type === 'monthly' && cur.branch_id) {
    db.prepare(`UPDATE branches SET monthly_budget = ? WHERE id = ?`).run(newAmt, cur.branch_id);
  }
  res.json(db.prepare(`SELECT * FROM budgets WHERE id = ?`).get(cur.id));
});

intelligenceRouter.delete('/budgets/:id', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const cur = db.prepare(`SELECT * FROM budgets WHERE id = ?`).get(req.params.id) as any;
  if (!cur || !assertBusinessAccess(req.user!, cur.business_id)) {
    res.status(404).json({ error: 'Budget not found' }); return;
  }
  db.prepare(`DELETE FROM budgets WHERE id = ?`).run(cur.id);
  res.json({ ok: true });
});

intelligenceRouter.post('/budgets/simulate', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const schema = z.object({
    branch_id: z.string().optional().nullable(),
    reduction_pct: z.number().min(-30).max(60).default(0),
    tariff_rate_override: z.number().positive().optional().nullable(),
    monthly_budget: z.number().positive(),
    operating_hours_ratio: z.number().min(0.4).max(1.5).default(1),
    operational_days: z.number().int().min(10).max(31).default(30),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid simulation parameters.' }); return; }

  const avg = db
    .prepare(
      `SELECT AVG(m_kwh) as avg_kwh, AVG(m_cost) as avg_cost FROM (
         SELECT billing_month, SUM(consumption_kwh) as m_kwh, SUM(electricity_cost) as m_cost
         FROM consumption_records WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
         GROUP BY billing_month ORDER BY billing_month DESC LIMIT 6
       )`
    )
    .get(businessId, parsed.data.branch_id ?? null, parsed.data.branch_id ?? null) as { avg_kwh: number; avg_cost: number };

  const baselineKwh = avg?.avg_kwh || 0;
  const baselineCost = avg?.avg_cost || calculateTariffCost({ businessId, unitsKwh: baselineKwh }).total_estimated_cost;
  const dayFactor = parsed.data.operational_days / 30;
  const simulatedKwh = Math.max(0, baselineKwh * (1 - parsed.data.reduction_pct / 100) * parsed.data.operating_hours_ratio * dayFactor);

  const simulatedCost = parsed.data.tariff_rate_override
    ? simulatedKwh * parsed.data.tariff_rate_override
    : calculateTariffCost({ businessId, unitsKwh: simulatedKwh }).total_estimated_cost;

  const monthlySavings = baselineCost - simulatedCost;
  const revisedUtilPct = parsed.data.monthly_budget > 0 ? Math.round((simulatedCost / parsed.data.monthly_budget) * 1000) / 10 : 0;

  res.json({
    data_classification: 'Hypothetical What-If Scenario (not an ML prediction)',
    baseline_kwh: Math.round(baselineKwh),
    baseline_cost_inr: Math.round(baselineCost),
    estimated_consumption_kwh: Math.round(simulatedKwh),
    estimated_monthly_cost_inr: Math.round(simulatedCost),
    estimated_monthly_savings_inr: Math.round(monthlySavings),
    estimated_annual_savings_inr: Math.round(monthlySavings * 12),
    revised_budget_utilization_pct: revisedUtilPct,
    status: revisedUtilPct > 100 ? 'over_budget' : revisedUtilPct >= 80 ? 'warning' : 'healthy',
  });
});

// --- ANOMALIES ---
intelligenceRouter.get('/anomalies', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;
  const status = req.query.status ? String(req.query.status) : null;
  const items = db
    .prepare(
      `SELECT a.*, br.name as branch_name, br.city as branch_city
       FROM anomalies a JOIN branches br ON br.id = a.branch_id
       WHERE a.business_id = ?
         AND (? IS NULL OR a.branch_id = ?)
         AND (? IS NULL OR a.status = ?)
       ORDER BY a.billing_month DESC, CASE a.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END`
    )
    .all(businessId, branchId, branchId, status, status);

  // Also return series with anomaly flag markers for the scatter/line overlay chart
  const series = db
    .prepare(
      `SELECT c.billing_month, br.name as branch_name, c.consumption_kwh, c.electricity_cost,
              a.id as anomaly_id, a.severity as anomaly_severity, a.anomaly_type
       FROM consumption_records c
       JOIN branches br ON br.id = c.branch_id
       LEFT JOIN anomalies a ON a.branch_id = c.branch_id AND a.billing_month = c.billing_month
       WHERE c.business_id = ? AND (? IS NULL OR c.branch_id = ?)
       ORDER BY c.billing_month ASC`
    )
    .all(businessId, branchId, branchId);

  res.json({ items, chart_series: series.slice(-96) });
});

intelligenceRouter.get('/anomalies/summary', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const total = db.prepare(`SELECT COUNT(*) as c FROM anomalies WHERE business_id = ?`).get(businessId) as { c: number };
  const critical = db.prepare(`SELECT COUNT(*) as c FROM anomalies WHERE business_id = ? AND severity = 'critical'`).get(businessId) as { c: number };
  const resolved = db.prepare(`SELECT COUNT(*) as c FROM anomalies WHERE business_id = ? AND status IN ('resolved','false_positive')`).get(businessId) as { c: number };
  const open = db.prepare(`SELECT COUNT(*) as c FROM anomalies WHERE business_id = ? AND status IN ('open','investigating')`).get(businessId) as { c: number };
  res.json({ total: total.c, critical: critical.c, resolved: resolved.c, open_investigations: open.c });
});

intelligenceRouter.post('/anomalies/detect', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const result = detectAnomalies({ businessId, branchId: req.body?.branch_id ?? null });
  res.json(result);
});

intelligenceRouter.patch('/anomalies/:id', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const schema = z.object({ status: z.enum(['open', 'investigating', 'confirmed', 'false_positive', 'resolved']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid status' }); return; }
  const cur = db.prepare(`SELECT * FROM anomalies WHERE id = ?`).get(req.params.id) as any;
  if (!cur || !assertBusinessAccess(req.user!, cur.business_id)) {
    res.status(404).json({ error: 'Anomaly not found' }); return;
  }
  db.prepare(`UPDATE anomalies SET status = ?, updated_at = ? WHERE id = ?`).run(parsed.data.status, nowIso(), cur.id);
  res.json(db.prepare(`SELECT * FROM anomalies WHERE id = ?`).get(cur.id));
});

// --- AI ASSISTANT (WATTWISE COPILOT) ---
intelligenceRouter.post('/chat', requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({
    business_id: z.string().optional(),
    session_id: z.string().optional(),
    message: z.string().min(1).max(2000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Message text is required.' }); return; }
  const businessId = parsed.data.business_id || req.user!.business_ids[0];
  if (!businessId || !assertBusinessAccess(req.user!, businessId)) {
    res.status(403).json({ error: 'Unauthorized business scope' });
    return;
  }
  try {
    const out = await runCopilotChat({
      user: req.user!,
      businessId,
      sessionId: parsed.data.session_id,
      message: parsed.data.message,
    });
    res.json(out);
  } catch (err: any) {
    res.status(502).json({ error: String(err?.message || err) });
  }
});

intelligenceRouter.get('/chat/sessions', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const items = db
    .prepare(`SELECT * FROM chat_sessions WHERE user_id = ? AND business_id = ? ORDER BY updated_at DESC LIMIT 30`)
    .all(req.user!.id, businessId);
  res.json({ items });
});

intelligenceRouter.get('/chat/sessions/:id', requireAuth, (req: AuthedRequest, res) => {
  const s = db.prepare(`SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?`).get(req.params.id, req.user!.id) as any;
  if (!s) { res.status(404).json({ error: 'Session not found' }); return; }
  const messages = db
    .prepare(`SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC`)
    .all(s.id)
    .map((m: any) => ({
      ...m,
      tool_calls: m.tool_calls_json ? JSON.parse(m.tool_calls_json) : [],
      sources: m.sources_json ? JSON.parse(m.sources_json) : [],
      chart_spec: m.chart_spec_json ? JSON.parse(m.chart_spec_json) : null,
    }));
  res.json({ session: s, messages });
});

intelligenceRouter.patch('/chat/messages/:id/feedback', requireAuth, (req: AuthedRequest, res) => {
  const fb = req.body?.feedback === 'up' || req.body?.feedback === 'down' ? req.body.feedback : null;
  db.prepare(`UPDATE chat_messages SET feedback = ? WHERE id = ?`).run(fb, req.params.id);
  res.json({ ok: true });
});

intelligenceRouter.delete('/chat/sessions/:id', requireAuth, (req: AuthedRequest, res) => {
  db.prepare(`DELETE FROM chat_sessions WHERE id = ? AND user_id = ?`).run(req.params.id, req.user!.id);
  res.json({ ok: true });
});

// --- MODEL EVALUATION ---
intelligenceRouter.get('/evaluation/ocr', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }

  const docs = db.prepare(`SELECT COUNT(*) as c FROM documents WHERE business_id = ?`).get(businessId) as { c: number };
  const extStats = db
    .prepare(
      `SELECT AVG(o.processing_time_ms) as avg_ms, AVG(o.estimated_cost_usd) as avg_cost, COUNT(*) as cnt
       FROM ocr_extractions o JOIN documents d ON d.id = o.document_id WHERE d.business_id = ?`
    )
    .get(businessId) as { avg_ms: number | null; avg_cost: number | null; cnt: number };
  const manualReview = db
    .prepare(`SELECT COUNT(*) as c FROM electricity_bills WHERE business_id = ? AND validation_status != 'passed' AND is_archived = 0`)
    .get(businessId) as { c: number };
  const totalBills = db
    .prepare(`SELECT COUNT(*) as c FROM electricity_bills WHERE business_id = ? AND is_archived = 0`)
    .get(businessId) as { c: number };

  const samples = db
    .prepare(
      `SELECT s.ground_truth_json, s.provider_ground_truth, s.is_synthetic,
              b.consumer_number, b.meter_number, b.bill_generation_date,
              b.units_consumed_kwh, b.total_payable_amount, b.due_date, b.electricity_provider
       FROM evaluation_samples s
       JOIN electricity_bills b ON b.id = s.bill_id
       WHERE s.business_id = ?`
    )
    .all(businessId) as Array<any>;

  const fields = ['consumer_number', 'meter_number', 'bill_generation_date', 'units_consumed_kwh', 'total_payable_amount', 'due_date', 'electricity_provider'];
  if (samples.length === 0) {
    res.json({
      evaluated: false,
      is_synthetic: false,
      total_documents_processed: docs.c,
      avg_processing_time_ms: extStats.avg_ms ? Math.round(extStats.avg_ms) : null,
      avg_cost_per_document_usd: extStats.avg_cost ?? null,
      manual_review_rate_pct: totalBills.c > 0 ? Math.round((manualReview.c / totalBills.c) * 1000) / 10 : null,
      field_metrics: fields.map((f) => ({ field: f, evaluated: false, accuracy_pct: null, missing_pct: null, sample_count: 0 })),
    });
    return;
  }

  let providerMatch = 0;
  let allExact = 0;
  const fieldMetrics = fields.map((field) => {
    let exact = 0;
    let missing = 0;
    for (const s of samples) {
      const gt = JSON.parse(s.ground_truth_json || '{}');
      const gtVal = gt[field];
      const predVal = s[field];
      if (predVal == null || predVal === '') {
        missing++;
      } else if (typeof gtVal === 'number') {
        if (Math.abs(Number(predVal) - gtVal) <= Math.max(0.5, gtVal * 0.005)) exact++;
      } else if (String(predVal).trim().toLowerCase() === String(gtVal ?? '').trim().toLowerCase()) {
        exact++;
      }
    }
    return {
      field,
      evaluated: true,
      exact_matches: exact,
      sample_count: samples.length,
      accuracy_pct: Math.round((exact / samples.length) * 1000) / 10,
      missing_pct: Math.round((missing / samples.length) * 1000) / 10,
    };
  });

  for (const s of samples) {
    if (String(s.electricity_provider || '').toLowerCase() === String(s.provider_ground_truth || '').toLowerCase()) providerMatch++;
    const gt = JSON.parse(s.ground_truth_json || '{}');
    const ok = fields.every((f) => {
      if (s[f] == null) return false;
      if (typeof gt[f] === 'number') return Math.abs(Number(s[f]) - gt[f]) <= Math.max(0.5, gt[f] * 0.005);
      return String(s[f]).trim().toLowerCase() === String(gt[f] ?? '').trim().toLowerCase();
    });
    if (ok) allExact++;
  }

  res.json({
    evaluated: true,
    is_synthetic: samples.some((s) => Boolean(s.is_synthetic)),
    sample_count: samples.length,
    total_documents_processed: docs.c,
    provider_accuracy_pct: Math.round((providerMatch / samples.length) * 1000) / 10,
    exact_match_accuracy_pct: Math.round((allExact / samples.length) * 1000) / 10,
    avg_processing_time_ms: extStats.avg_ms ? Math.round(extStats.avg_ms) : null,
    avg_cost_per_document_usd: extStats.avg_cost ?? null,
    manual_review_rate_pct: totalBills.c > 0 ? Math.round((manualReview.c / totalBills.c) * 1000) / 10 : null,
    field_metrics: fieldMetrics,
  });
});

intelligenceRouter.get('/evaluation/forecasting', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const items = db
    .prepare(
      `SELECT m.id, m.model_name, m.model_version, m.algorithm, m.training_samples,
              m.training_duration_ms, m.inference_duration_ms, m.is_best, m.trained_at,
              e.horizon, e.mae, e.rmse, e.mape, e.wape, e.pi_coverage_pct
       FROM ml_models m JOIN model_evaluations e ON e.model_id = m.id
       WHERE m.business_id = ? AND m.branch_id IS NULL
       ORDER BY e.rmse ASC`
    )
    .all(businessId);
  res.json({ items });
});

intelligenceRouter.get('/evaluation/llm', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const stats = db
    .prepare(
      `SELECT COUNT(*) as total_calls,
              COALESCE(SUM(input_tokens), 0) as input_tokens,
              COALESCE(SUM(output_tokens), 0) as output_tokens,
              AVG(latency_ms) as avg_latency_ms,
              COALESCE(SUM(estimated_cost_usd), 0) as total_cost_usd,
              SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) as successes,
              SUM(CASE WHEN structured_valid = 1 AND success = 1 THEN 1 ELSE 0 END) as valid_structured,
              SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) as failures
       FROM llm_usage_logs WHERE business_id = ? OR business_id IS NULL`
    )
    .get(businessId) as any;

  const total = stats.total_calls || 0;
  res.json({
    total_calls: total,
    total_tokens: (stats.input_tokens || 0) + (stats.output_tokens || 0),
    input_tokens: stats.input_tokens || 0,
    output_tokens: stats.output_tokens || 0,
    avg_latency_ms: stats.avg_latency_ms ? Math.round(stats.avg_latency_ms) : null,
    estimated_cost_usd: Math.round((stats.total_cost_usd || 0) * 10000) / 10000,
    structured_success_rate_pct: total > 0 ? Math.round((stats.valid_structured / total) * 1000) / 10 : null,
    failed_requests: stats.failures || 0,
    recent_logs: db.prepare(`SELECT id, task_type, model_name, latency_ms, success, structured_valid, created_at FROM llm_usage_logs ORDER BY created_at DESC LIMIT 12`).all(),
  });
});

intelligenceRouter.post('/evaluation/run', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const out = trainAndEvaluateModels({ businessId, branchId: null, horizonMonths: 6, userId: req.user!.id });
  res.json({ ok: true, models_evaluated: out.models.length, best_model_id: out.best_model_id });
});

// --- REPORTS ---
intelligenceRouter.get('/reports/csv', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;
  const csv = buildCsvReport(businessId, branchId);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="wattwise-energy-report.csv"');
  res.send(csv);
});

intelligenceRouter.get('/reports/excel', requireAuth, (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;
  const buf = buildExcelReport(businessId, branchId);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="wattwise-energy-report.xlsx"');
  res.send(buf);
});

intelligenceRouter.get('/reports/pdf', requireAuth, async (req: AuthedRequest, res) => {
  const businessId = getBusinessScope(req);
  if (!businessId) { res.status(403).json({ error: 'Forbidden' }); return; }
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;
  const buf = await buildPdfReport(businessId, branchId);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="wattwise-energy-report.pdf"');
  res.send(buf);
});
