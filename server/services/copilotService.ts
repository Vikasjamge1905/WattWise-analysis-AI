import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { db, nowIso, uid } from '../db.ts';
import { generateForecast } from './forecastService.ts';
import { calculateTariffCost } from './tariffService.ts';
import type { AuthUser } from './security.ts';

function resolveGeminiModel(): string {
  const candidate = process.env.GEMINI_MODEL?.trim();
  if (candidate && /^(models\/)?gemini-[a-z0-9.-]+$/i.test(candidate)) {
    return candidate.replace(/^models\//i, '');
  }
  return 'gemini-helium';
}

const DEFAULT_MODEL = resolveGeminiModel();

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Please set it in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const TOOL_DECLARATIONS = [
  {
    type: 'function' as const,
    name: 'get_consumption_summary',
    description: 'Get total electricity consumption (kWh), total cost (INR), effective unit rate, and monthly history for the authorized business or a specific branch.',
    parameters: {
      type: 'object',
      properties: {
        branch_name_or_id: { type: 'string', description: 'Optional branch name or ID to filter by.' },
        months: { type: 'integer', description: 'Number of most recent months to return (default 6).' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_bill_details',
    description: 'Fetch recent electricity bills, optionally filtered by branch name or bill code.',
    parameters: {
      type: 'object',
      properties: {
        branch_name_or_id: { type: 'string' },
        limit: { type: 'integer' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_branch_comparison',
    description: 'Compare electricity consumption, total spend, and cost per kWh across all authorized branches.',
    parameters: {
      type: 'object',
      properties: {
        months: { type: 'integer', description: 'Number of recent months to aggregate (default 12).' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_forecast',
    description: 'Retrieve the latest ML electricity consumption and cost forecast with model version and prediction intervals.',
    parameters: {
      type: 'object',
      properties: {
        branch_name_or_id: { type: 'string' },
        horizon_months: { type: 'integer' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_budget_status',
    description: 'Check allocated electricity budgets, actual spending, utilization percentage, and potential overrun status.',
    parameters: {
      type: 'object',
      properties: {
        branch_name_or_id: { type: 'string' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_anomalies',
    description: 'List detected energy anomalies with severity, deviation percentage, evidence, and investigation status.',
    parameters: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Optional filter: open, investigating, confirmed, resolved, false_positive' },
        limit: { type: 'integer' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_tariff_details',
    description: 'Retrieve configured electricity tariffs and slabs for the business.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function' as const,
    name: 'calculate_savings',
    description: 'Simulate monthly and annual INR and kWh savings for a given consumption reduction percentage.',
    parameters: {
      type: 'object',
      properties: {
        reduction_pct: { type: 'number', description: 'Percentage reduction between 1 and 50.' },
        branch_name_or_id: { type: 'string' },
      },
      required: ['reduction_pct'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_quality_check_results',
    description: 'Return bill quality validation issues such as missing fields, duplicates, unit mismatches, or cost spikes.',
    parameters: {
      type: 'object',
      properties: {
        severity: { type: 'string', description: 'Optional filter: critical, high, medium, low' },
      },
    },
  },
];

function resolveBranchId(businessId: string, query?: string): string | null {
  if (!query) return null;
  const rows = db
    .prepare(`SELECT id, name, code FROM branches WHERE business_id = ? AND is_active = 1`)
    .all(businessId) as Array<{ id: string; name: string; code: string }>;
  const q = query.toLowerCase().trim();
  const match = rows.find((r) => r.id === query || r.name.toLowerCase().includes(q) || r.code.toLowerCase() === q);
  return match?.id ?? null;
}

export interface ToolExecutionMeta {
  name: string;
  args: Record<string, unknown>;
  sources: string[];
  chartSpec?: {
    type: 'bar' | 'line';
    title: string;
    xKey: string;
    yKey: string;
    unit: string;
    data: Array<Record<string, string | number>>;
  };
}

function executeAuthorizedTool(
  name: string,
  rawArgs: unknown,
  user: AuthUser,
  businessId: string
): { result: Record<string, unknown>; meta: ToolExecutionMeta } {
  if (!user.business_ids.includes(businessId)) {
    throw new Error('Unauthorized business scope');
  }
  const args = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>;
  const sources: string[] = [];
  let chartSpec: ToolExecutionMeta['chartSpec'];

  switch (name) {
    case 'get_consumption_summary': {
      const schema = z.object({ branch_name_or_id: z.string().optional(), months: z.number().int().min(1).max(36).optional() });
      const parsed = schema.parse(args);
      const branchId = resolveBranchId(businessId, parsed.branch_name_or_id);
      const limit = parsed.months ?? 6;
      const monthly = db
        .prepare(
          `SELECT billing_month, SUM(consumption_kwh) as kwh, SUM(electricity_cost) as cost
           FROM consumption_records
           WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
           GROUP BY billing_month
           ORDER BY billing_month DESC LIMIT ?`
        )
        .all(businessId, branchId, branchId, limit)
        .reverse() as Array<{ billing_month: string; kwh: number; cost: number }>;

      const totalKwh = monthly.reduce((s, m) => s + m.kwh, 0);
      const totalCost = monthly.reduce((s, m) => s + m.cost, 0);
      const highest = [...monthly].sort((a, b) => b.kwh - a.kwh)[0] ?? null;
      sources.push(`consumption_records (${monthly.length} months${branchId ? ', filtered branch' : ', all branches'})`);
      if (monthly.length > 0) {
        chartSpec = {
          type: 'line',
          title: `Monthly Electricity Consumption (Last ${monthly.length} Months)`,
          xKey: 'month',
          yKey: 'kwh',
          unit: 'kWh',
          data: monthly.map((m) => ({ month: m.billing_month, kwh: Math.round(m.kwh) })),
        };
      }
      return {
        result: {
          data_classification: 'Actual historical consumption (Synthetic Demo Data)',
          months_count: monthly.length,
          total_kwh: Math.round(totalKwh),
          total_cost_inr: Math.round(totalCost),
          effective_rate_per_kwh: totalKwh > 0 ? Math.round((totalCost / totalKwh) * 100) / 100 : 0,
          highest_month: highest,
          monthly_series: monthly.map((m) => ({
            month: m.billing_month,
            kwh: Math.round(m.kwh),
            cost_inr: Math.round(m.cost),
          })),
        },
        meta: { name, args: parsed, sources, chartSpec },
      };
    }

    case 'get_bill_details': {
      const schema = z.object({ branch_name_or_id: z.string().optional(), limit: z.number().int().min(1).max(20).optional() });
      const parsed = schema.parse(args);
      const branchId = resolveBranchId(businessId, parsed.branch_name_or_id);
      const bills = db
        .prepare(
          `SELECT b.bill_code, br.name as branch_name, b.electricity_provider, b.billing_month,
                  b.units_consumed_kwh, b.total_payable_amount, b.due_date, b.validation_status, b.approval_status, b.payment_status
           FROM electricity_bills b
           JOIN branches br ON br.id = b.branch_id
           WHERE b.business_id = ? AND b.is_archived = 0 AND (? IS NULL OR b.branch_id = ?)
           ORDER BY b.billing_month DESC LIMIT ?`
        )
        .all(businessId, branchId, branchId, parsed.limit ?? 8) as Array<Record<string, unknown>>;
      bills.forEach((b) => sources.push(`Bill ${b.bill_code} (${b.billing_month})`));
      return { result: { bills }, meta: { name, args: parsed, sources } };
    }

    case 'get_branch_comparison': {
      const schema = z.object({ months: z.number().int().min(1).max(36).optional() });
      const parsed = schema.parse(args);
      const rows = db
        .prepare(
          `SELECT br.name as branch_name, br.city, br.electricity_provider,
                  SUM(c.consumption_kwh) as total_kwh, SUM(c.electricity_cost) as total_cost,
                  COUNT(*) as months_recorded
           FROM consumption_records c
           JOIN branches br ON br.id = c.branch_id
           WHERE c.business_id = ?
           GROUP BY br.id
           ORDER BY total_kwh DESC`
        )
        .all(businessId) as Array<{
        branch_name: string;
        city: string;
        electricity_provider: string;
        total_kwh: number;
        total_cost: number;
        months_recorded: number;
      }>;
      sources.push(`branch_comparison (${rows.length} branches)`);
      chartSpec = {
        type: 'bar',
        title: 'Cumulative Consumption by Branch (kWh)',
        xKey: 'branch',
        yKey: 'kwh',
        unit: 'kWh',
        data: rows.map((r) => ({ branch: r.branch_name, kwh: Math.round(r.total_kwh) })),
      };
      return {
        result: {
          branches: rows.map((r) => ({
            ...r,
            total_kwh: Math.round(r.total_kwh),
            total_cost_inr: Math.round(r.total_cost),
            avg_monthly_kwh: Math.round(r.total_kwh / Math.max(1, r.months_recorded)),
            effective_rate_per_kwh: r.total_kwh > 0 ? Math.round((r.total_cost / r.total_kwh) * 100) / 100 : 0,
          })),
        },
        meta: { name, args: parsed, sources, chartSpec },
      };
    }

    case 'get_forecast': {
      const schema = z.object({ branch_name_or_id: z.string().optional(), horizon_months: z.number().int().min(1).max(12).optional() });
      const parsed = schema.parse(args);
      const branchId = resolveBranchId(businessId, parsed.branch_name_or_id);
      const horizon = parsed.horizon_months ?? 3;
      const fc = generateForecast({
        businessId,
        branchId,
        horizonMonths: horizon,
        userId: user.id,
      });
      sources.push(`Forecast ${fc.forecast_id.slice(0, 8)} · Model: ${fc.model_name}`);
      chartSpec = {
        type: 'bar',
        title: `Predicted Consumption (Next ${horizon} Months)`,
        xKey: 'month',
        yKey: 'kwh',
        unit: 'kWh',
        data: fc.values.map((v) => ({ month: v.forecast_month, kwh: v.predicted_kwh })),
      };
      return {
        result: {
          data_classification: 'ML Predicted Forecast (estimated, not guaranteed)',
          model_name: fc.model_name,
          tariff_assumption: fc.tariff_assumption,
          predictions: fc.values,
        },
        meta: { name, args: parsed, sources, chartSpec },
      };
    }

    case 'get_budget_status': {
      const schema = z.object({ branch_name_or_id: z.string().optional() });
      const parsed = schema.parse(args);
      const branchId = resolveBranchId(businessId, parsed.branch_name_or_id);
      const branches = db
        .prepare(`SELECT id, name, monthly_budget FROM branches WHERE business_id = ? AND is_active = 1 AND (? IS NULL OR id = ?)`)
        .all(businessId, branchId, branchId) as Array<{ id: string; name: string; monthly_budget: number }>;

      const latest = db
        .prepare(`SELECT MAX(billing_month) as m FROM consumption_records WHERE business_id = ?`)
        .get(businessId) as { m: string | null };
      const latestMonth = latest?.m ?? '';

      const statuses = branches.map((br) => {
        const rec = db
          .prepare(`SELECT electricity_cost, consumption_kwh FROM consumption_records WHERE branch_id = ? AND billing_month = ?`)
          .get(br.id, latestMonth) as { electricity_cost: number; consumption_kwh: number } | undefined;
        const actual = rec?.electricity_cost ?? 0;
        const utilPct = br.monthly_budget > 0 ? Math.round((actual / br.monthly_budget) * 1000) / 10 : 0;
        return {
          branch_name: br.name,
          billing_month: latestMonth,
          monthly_budget_inr: br.monthly_budget,
          actual_cost_inr: Math.round(actual),
          remaining_inr: Math.round(br.monthly_budget - actual),
          utilization_pct: utilPct,
          alert_level: utilPct > 100 ? 'over_budget' : utilPct >= 80 ? 'warning' : 'healthy',
        };
      });
      sources.push(`budgets & consumption_records (${latestMonth})`);
      return { result: { month: latestMonth, branch_budgets: statuses }, meta: { name, args: parsed, sources } };
    }

    case 'get_anomalies': {
      const schema = z.object({ status: z.string().optional(), limit: z.number().int().min(1).max(25).optional() });
      const parsed = schema.parse(args);
      const rows = db
        .prepare(
          `SELECT a.billing_month, br.name as branch_name, a.anomaly_type, a.expected_kwh, a.actual_kwh,
                  a.deviation_pct, a.severity, a.status, a.evidence, a.recommended_action
           FROM anomalies a
           JOIN branches br ON br.id = a.branch_id
           WHERE a.business_id = ? AND (? IS NULL OR a.status = ?)
           ORDER BY a.billing_month DESC LIMIT ?`
        )
        .all(businessId, parsed.status ?? null, parsed.status ?? null, parsed.limit ?? 8);
      sources.push(`anomalies (${rows.length} records)`);
      return { result: { anomalies: rows }, meta: { name, args: parsed, sources } };
    }

    case 'get_tariff_details': {
      const tariffs = db
        .prepare(`SELECT id, provider_name, tariff_name, tariff_type, flat_rate_per_kwh, fixed_charge, demand_charge_per_kva, fac_per_kwh, electricity_duty_pct, tax_pct FROM tariffs WHERE (business_id = ? OR business_id IS NULL) AND is_active = 1`)
        .all(businessId);
      sources.push(`tariffs (${tariffs.length} configured)`);
      return { result: { tariffs }, meta: { name, args: {}, sources } };
    }

    case 'calculate_savings': {
      const schema = z.object({ reduction_pct: z.number().min(1).max(60), branch_name_or_id: z.string().optional() });
      const parsed = schema.parse(args);
      const branchId = resolveBranchId(businessId, parsed.branch_name_or_id);
      const avg = db
        .prepare(
          `SELECT AVG(m_kwh) as avg_kwh, AVG(m_cost) as avg_cost FROM (
             SELECT billing_month, SUM(consumption_kwh) as m_kwh, SUM(electricity_cost) as m_cost
             FROM consumption_records WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
             GROUP BY billing_month ORDER BY billing_month DESC LIMIT 12
           )`
        )
        .get(businessId, branchId, branchId) as { avg_kwh: number; avg_cost: number };
      const baseKwh = avg?.avg_kwh ?? 0;
      const reducedKwh = baseKwh * (1 - parsed.reduction_pct / 100);
      const baseCostObj = calculateTariffCost({ businessId, unitsKwh: baseKwh });
      const reducedCostObj = calculateTariffCost({ businessId, unitsKwh: reducedKwh });
      const monthlySavings = Math.max(0, baseCostObj.total_estimated_cost - reducedCostObj.total_estimated_cost);
      sources.push(`Hypothetical simulation (${parsed.reduction_pct}% reduction over 12-month average)`);
      return {
        result: {
          data_classification: 'Hypothetical What-If Simulation',
          reduction_pct: parsed.reduction_pct,
          baseline_monthly_kwh: Math.round(baseKwh),
          simulated_monthly_kwh: Math.round(reducedKwh),
          kwh_saved_monthly: Math.round(baseKwh - reducedKwh),
          estimated_monthly_savings_inr: Math.round(monthlySavings),
          estimated_annual_savings_inr: Math.round(monthlySavings * 12),
          note: 'Calculated using configured tariff structure; actual savings depend on slab thresholds and fixed/demand charges.',
        },
        meta: { name, args: parsed, sources },
      };
    }

    case 'get_quality_check_results': {
      const schema = z.object({ severity: z.string().optional() });
      const parsed = schema.parse(args);
      const rows = db
        .prepare(
          `SELECT b.bill_code, b.billing_month, br.name as branch_name, v.rule_code, v.severity, v.description,
                  v.extracted_value, v.expected_value, v.suggested_correction, v.review_status
           FROM validation_issues v
           JOIN electricity_bills b ON b.id = v.bill_id
           JOIN branches br ON br.id = b.branch_id
           WHERE b.business_id = ? AND (? IS NULL OR v.severity = ?)
           ORDER BY v.created_at DESC LIMIT 15`
        )
        .all(businessId, parsed.severity ?? null, parsed.severity ?? null);
      sources.push(`validation_issues (${rows.length} issues)`);
      return { result: { issues: rows }, meta: { name, args: parsed, sources } };
    }

    default:
      throw new Error(`Unauthorized or unknown tool: ${name}`);
  }
}

export async function runCopilotChat(params: {
  user: AuthUser;
  businessId: string;
  sessionId?: string;
  message: string;
}): Promise<{
  session_id: string;
  message_id: string;
  reply: string;
  tool_calls: ToolExecutionMeta[];
  sources: string[];
  chart_spec: ToolExecutionMeta['chartSpec'] | null;
}> {
  const ai = getClient();
  const start = Date.now();
  const now = nowIso();

  let sessionId = params.sessionId;
  if (!sessionId) {
    sessionId = uid();
    db.prepare(`INSERT INTO chat_sessions (id, user_id, business_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
      sessionId,
      params.user.id,
      params.businessId,
      params.message.slice(0, 60),
      now,
      now
    );
  } else {
    const owned = db
      .prepare(`SELECT id FROM chat_sessions WHERE id = ? AND user_id = ? AND business_id = ?`)
      .get(sessionId, params.user.id, params.businessId);
    if (!owned) throw new Error('Chat session not found or unauthorized.');
  }

  const business = db.prepare(`SELECT name, is_synthetic FROM businesses WHERE id = ?`).get(params.businessId) as
    | { name: string; is_synthetic: number }
    | undefined;

  // Persist user message
  db.prepare(`INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)`).run(
    uid(),
    sessionId,
    params.message,
    now
  );

  // Load recent session history (last 6 messages for compact context)
  const historyRows = db
    .prepare(`SELECT role, content FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC LIMIT 8`)
    .all(sessionId) as Array<{ role: 'user' | 'assistant'; content: string }>;

  const systemInstruction = [
    `You are WattWise Copilot, an enterprise energy analytics assistant for "${business?.name || 'the active business'}".`,
    'Always use the provided authorized tools to look up exact electricity numbers, bills, budgets, forecasts, anomalies, tariffs, quality issues, or savings simulations.',
    'Never invent, guess, or fabricate electricity readings, bills, or INR values.',
    'Use Indian currency formatting (₹12,500, ₹1,25,000, ₹4.50 lakh) and kWh units.',
    'Clearly distinguish between actual consumption, ML predicted forecasts, and hypothetical what-if simulations.',
    'Note when data is labeled Synthetic Demo Data.',
    'Present numeric comparisons neatly using concise Markdown tables when helpful.',
    'Cite bill codes, billing periods, or forecast model names returned by tools.',
  ].join(' ');

  const conversationInput = historyRows.slice(0, -1).map((m) =>
    m.role === 'user'
      ? { type: 'user_input' as const, content: [{ type: 'text' as const, text: m.content }] }
      : { type: 'model_output' as const, content: [{ type: 'text' as const, text: m.content }] }
  );
  conversationInput.push({ type: 'user_input' as const, content: [{ type: 'text' as const, text: params.message }] });

  const executedTools: ToolExecutionMeta[] = [];
  const allSources = new Set<string>();
  let chartSpec: ToolExecutionMeta['chartSpec'] | null = null;

  try {
    let interaction = await ai.interactions.create({
      model: DEFAULT_MODEL,
      system_instruction: systemInstruction,
      input: conversationInput,
      tools: TOOL_DECLARATIONS,
      store: false,
    });

    // Multi-step tool execution loop (max 3 rounds)
    let accumulatedInput: any[] = [...conversationInput];
    for (let round = 0; round < 3; round++) {
      const fnCalls = (interaction.steps ?? []).filter(
        (step: any) => step.type === 'function_call'
      ) as Array<{ id: string; name: string; arguments: unknown }>;
      if (fnCalls.length === 0) break;

      const resultSteps = fnCalls.map((call) => {
        try {
          const { result, meta } = executeAuthorizedTool(call.name, call.arguments, params.user, params.businessId);
          executedTools.push(meta);
          meta.sources.forEach((s) => allSources.add(s));
          if (meta.chartSpec && !chartSpec) chartSpec = meta.chartSpec;
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(result),
          };
        } catch (toolErr: any) {
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify({ error: String(toolErr?.message || toolErr) }),
          };
        }
      });

      accumulatedInput = [...accumulatedInput, ...(interaction.steps ?? []), ...resultSteps];
      interaction = await ai.interactions.create({
        model: DEFAULT_MODEL,
        system_instruction: systemInstruction,
        input: accumulatedInput,
        tools: TOOL_DECLARATIONS,
        store: false,
      });
    }

    const reply = interaction.output_text?.trim() || 'I could not generate a response for that query.';
    const latencyMs = Date.now() - start;
    const msgId = uid();

    db.prepare(`
      INSERT INTO chat_messages (id, session_id, role, content, tool_calls_json, sources_json, chart_spec_json, created_at)
      VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?)
    `).run(
      msgId,
      sessionId,
      reply,
      JSON.stringify(executedTools.map((t) => ({ name: t.name, args: t.args }))),
      JSON.stringify(Array.from(allSources)),
      chartSpec ? JSON.stringify(chartSpec) : null,
      nowIso()
    );
    db.prepare(`UPDATE chat_sessions SET updated_at = ? WHERE id = ?`).run(nowIso(), sessionId);

    db.prepare(`
      INSERT INTO llm_usage_logs (id, business_id, user_id, task_type, model_name, input_tokens, output_tokens, latency_ms, estimated_cost_usd, structured_valid, success, created_at)
      VALUES (?, ?, ?, 'copilot_chat', ?, ?, ?, ?, ?, 1, 1, ?)
    `).run(
      uid(),
      params.businessId,
      params.user.id,
      DEFAULT_MODEL,
      Math.round(params.message.length / 4) + executedTools.length * 180,
      Math.round(reply.length / 4),
      latencyMs,
      0.0005,
      nowIso()
    );

    return {
      session_id: sessionId,
      message_id: msgId,
      reply,
      tool_calls: executedTools,
      sources: Array.from(allSources),
      chart_spec: chartSpec,
    };
  } catch (err: any) {
    db.prepare(`
      INSERT INTO llm_usage_logs (id, business_id, user_id, task_type, model_name, latency_ms, structured_valid, success, error_message, created_at)
      VALUES (?, ?, ?, 'copilot_chat', ?, ?, 0, 0, ?, ?)
    `).run(uid(), params.businessId, params.user.id, DEFAULT_MODEL, Date.now() - start, String(err?.message || err), nowIso());
    throw err;
  }
}
