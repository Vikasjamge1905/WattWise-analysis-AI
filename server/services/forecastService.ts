import { db, nowIso, uid } from '../db.ts';
import { calculateTariffCost } from './tariffService.ts';

interface HistoryPoint {
  billing_month: string; // YYYY-MM
  consumption_kwh: number;
  electricity_cost: number;
  billing_days: number;
  temperature: number | null;
  humidity: number | null;
  working_days: number | null;
  operating_hours: number | null;
}

interface FeatureRow {
  target: number;
  month: string;
  features: number[];
}

const FEATURE_NAMES = [
  'Lag 1 (prev month)',
  'Lag 2',
  'Lag 3',
  'Lag 6',
  'Lag 12 (same month LY)',
  'Rolling Mean 3m',
  'Rolling Mean 6m',
  'Rolling Std 3m',
  'Sin(Month)',
  'Cos(Month)',
  'Time Trend',
  'Temperature (°C)',
];

function addMonths(ym: string, offset: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthNum(ym: string): number {
  return Number(ym.split('-')[1]);
}

function mean(arr: number[]): number {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function std(arr: number[]): number {
  if (arr.length < 2) return 0;
  const mu = mean(arr);
  return Math.sqrt(arr.reduce((s, v) => s + (v - mu) ** 2, 0) / arr.length);
}

// Strict causal feature builder: only accesses indices < idx (zero future leakage!)
function buildFeatureVector(series: HistoryPoint[], idx: number, targetYm?: string): number[] {
  const getLag = (lag: number): number => {
    const i = idx - lag;
    if (i >= 0) return series[i].consumption_kwh;
    return series[0]?.consumption_kwh ?? 0;
  };
  const past3 = series.slice(Math.max(0, idx - 3), idx).map((p) => p.consumption_kwh);
  const past6 = series.slice(Math.max(0, idx - 6), idx).map((p) => p.consumption_kwh);
  const ym = targetYm ?? series[idx].billing_month;
  const m = monthNum(ym);
  const avgTemp =
    series[idx - 1]?.temperature ??
    mean(series.slice(0, idx).filter((p) => p.temperature != null).map((p) => p.temperature as number));

  return [
    getLag(1),
    getLag(2),
    getLag(3),
    getLag(6),
    getLag(12),
    mean(past3),
    mean(past6),
    std(past3),
    Math.sin((2 * Math.PI * m) / 12),
    Math.cos((2 * Math.PI * m) / 12),
    idx / 12,
    avgTemp || 28,
  ];
}

// Ridge-regularized OLS Linear Regression via Gaussian Elimination
function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const diag = M[col][col] || 1e-8;
    for (let j = col; j <= n; j++) M[col][j] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

function fitLinearRegression(rows: FeatureRow[], lambda = 1.0): { predict: (x: number[]) => number; importance: number[] } {
  const d = FEATURE_NAMES.length;
  const means = Array(d).fill(0);
  const stds = Array(d).fill(1);
  for (let j = 0; j < d; j++) {
    const col = rows.map((r) => r.features[j]);
    means[j] = mean(col);
    stds[j] = std(col) || 1;
  }
  const X = rows.map((r) => [1, ...r.features.map((v, j) => (v - means[j]) / stds[j])]);
  const y = rows.map((r) => r.target);
  const p = d + 1;
  const XtX: number[][] = Array.from({ length: p }, () => Array(p).fill(0));
  const Xty: number[] = Array(p).fill(0);

  for (let i = 0; i < X.length; i++) {
    for (let a = 0; a < p; a++) {
      Xty[a] += X[i][a] * y[i];
      for (let b = 0; b < p; b++) {
        XtX[a][b] += X[i][a] * X[i][b];
      }
    }
  }
  for (let a = 1; a < p; a++) XtX[a][a] += lambda;
  const w = solveLinearSystem(XtX, Xty);

  const absW = w.slice(1).map((v) => Math.abs(v));
  const sumW = absW.reduce((a, b) => a + b, 0) || 1;

  return {
    predict: (x: number[]) => {
      const scaled = [1, ...x.map((v, j) => (v - means[j]) / stds[j])];
      const pred = scaled.reduce((s, v, j) => s + v * w[j], 0);
      return Math.max(0, pred);
    },
    importance: absW.map((v) => Math.round((v / sumW) * 1000) / 10),
  };
}

// Lightweight Decision Tree Regressor (deterministic seeded splits)
interface TreeNode {
  leaf?: number;
  feat?: number;
  thresh?: number;
  left?: TreeNode;
  right?: TreeNode;
}

function buildTree(
  indices: number[],
  rows: FeatureRow[],
  targets: number[],
  depth: number,
  maxDepth: number,
  featSubset: number[],
  featureGains: number[]
): TreeNode {
  const vals = indices.map((i) => targets[i]);
  if (depth >= maxDepth || indices.length <= 3) {
    return { leaf: mean(vals) };
  }
  const baseVar = std(vals) ** 2 * indices.length;
  let bestGain = 0;
  let bestFeat = -1;
  let bestThresh = 0;
  let bestLeft: number[] = [];
  let bestRight: number[] = [];

  for (const f of featSubset) {
    const fVals = Array.from(new Set(indices.map((i) => rows[i].features[f]))).sort((a, b) => a - b);
    if (fVals.length < 2) continue;
    const step = Math.max(1, Math.floor(fVals.length / 8));
    for (let k = 0; k < fVals.length - 1; k += step) {
      const thresh = (fVals[k] + fVals[k + 1]) / 2;
      const left: number[] = [];
      const right: number[] = [];
      for (const idx of indices) {
        if (rows[idx].features[f] <= thresh) left.push(idx);
        else right.push(idx);
      }
      if (left.length < 2 || right.length < 2) continue;
      const lVar = std(left.map((i) => targets[i])) ** 2 * left.length;
      const rVar = std(right.map((i) => targets[i])) ** 2 * right.length;
      const gain = baseVar - (lVar + rVar);
      if (gain > bestGain) {
        bestGain = gain;
        bestFeat = f;
        bestThresh = thresh;
        bestLeft = left;
        bestRight = right;
      }
    }
  }

  if (bestFeat === -1) return { leaf: mean(vals) };
  featureGains[bestFeat] += bestGain;
  return {
    feat: bestFeat,
    thresh: bestThresh,
    left: buildTree(bestLeft, rows, targets, depth + 1, maxDepth, featSubset, featureGains),
    right: buildTree(bestRight, rows, targets, depth + 1, maxDepth, featSubset, featureGains),
  };
}

function predictTree(node: TreeNode, x: number[]): number {
  if (node.leaf !== undefined) return node.leaf;
  return x[node.feat!] <= node.thresh! ? predictTree(node.left!, x) : predictTree(node.right!, x);
}

// Deterministic PRNG for reproducible RF / GBT training
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fitRandomForest(rows: FeatureRow[], nTrees = 18): { predict: (x: number[]) => number; importance: number[] } {
  const rng = mulberry32(42);
  const d = FEATURE_NAMES.length;
  const targets = rows.map((r) => r.target);
  const gains = Array(d).fill(0);
  const trees: TreeNode[] = [];
  for (let t = 0; t < nTrees; t++) {
    const boot = Array.from({ length: rows.length }, () => Math.floor(rng() * rows.length));
    const allFeats = Array.from({ length: d }, (_, i) => i).sort(() => rng() - 0.5);
    const subset = allFeats.slice(0, Math.max(4, Math.floor(d * 0.65)));
    trees.push(buildTree(boot, rows, targets, 0, 3, subset, gains));
  }
  const sumG = gains.reduce((a, b) => a + b, 0) || 1;
  return {
    predict: (x: number[]) => Math.max(0, mean(trees.map((tr) => predictTree(tr, x)))),
    importance: gains.map((g) => Math.round((g / sumG) * 1000) / 10),
  };
}

function fitGradientBoosting(rows: FeatureRow[], nRounds = 24, lr = 0.14): { predict: (x: number[]) => number; importance: number[] } {
  const d = FEATURE_NAMES.length;
  const base = mean(rows.map((r) => r.target));
  const preds = Array(rows.length).fill(base);
  const allFeats = Array.from({ length: d }, (_, i) => i);
  const indices = Array.from({ length: rows.length }, (_, i) => i);
  const gains = Array(d).fill(0);
  const trees: TreeNode[] = [];

  for (let r = 0; r < nRounds; r++) {
    const residuals = rows.map((row, i) => row.target - preds[i]);
    const tree = buildTree(indices, rows, residuals, 0, 2, allFeats, gains);
    trees.push(tree);
    for (let i = 0; i < rows.length; i++) {
      preds[i] += lr * predictTree(tree, rows[i].features);
    }
  }
  const sumG = gains.reduce((a, b) => a + b, 0) || 1;
  return {
    predict: (x: number[]) => Math.max(0, base + trees.reduce((s, tr) => s + lr * predictTree(tr, x), 0)),
    importance: gains.map((g) => Math.round((g / sumG) * 1000) / 10),
  };
}

interface Metrics {
  mae: number;
  rmse: number;
  mape: number | null;
  wape: number;
  pi_coverage_pct: number;
}

function computeMetrics(actuals: number[], preds: number[], lowers: number[], uppers: number[]): Metrics {
  const n = actuals.length;
  if (n === 0) return { mae: 0, rmse: 0, mape: null, wape: 0, pi_coverage_pct: 0 };
  let absErr = 0;
  let sqErr = 0;
  let sumAbsAct = 0;
  let pctSum = 0;
  let pctCnt = 0;
  let covered = 0;
  for (let i = 0; i < n; i++) {
    const e = Math.abs(actuals[i] - preds[i]);
    absErr += e;
    sqErr += e * e;
    sumAbsAct += Math.abs(actuals[i]);
    if (actuals[i] !== 0) {
      pctSum += e / Math.abs(actuals[i]);
      pctCnt++;
    }
    if (actuals[i] >= lowers[i] && actuals[i] <= uppers[i]) covered++;
  }
  return {
    mae: Math.round((absErr / n) * 10) / 10,
    rmse: Math.round(Math.sqrt(sqErr / n) * 10) / 10,
    mape: pctCnt > 0 ? Math.round((pctSum / pctCnt) * 1000) / 10 : null,
    wape: sumAbsAct > 0 ? Math.round((absErr / sumAbsAct) * 1000) / 10 : 0,
    pi_coverage_pct: Math.round((covered / n) * 1000) / 10,
  };
}

export function loadBranchHistory(businessId: string, branchId?: string | null): HistoryPoint[] {
  let rows: HistoryPoint[];
  if (branchId) {
    rows = db
      .prepare(`
        SELECT c.billing_month, c.consumption_kwh, c.electricity_cost, c.billing_days,
               w.avg_temperature_c as temperature, w.humidity_pct as humidity,
               o.working_days, o.operating_hours
        FROM consumption_records c
        LEFT JOIN weather_records w ON w.branch_id = c.branch_id AND w.month = c.billing_month
        LEFT JOIN operational_records o ON o.branch_id = c.branch_id AND o.month = c.billing_month
        WHERE c.business_id = ? AND c.branch_id = ?
        ORDER BY c.billing_month ASC
      `)
      .all(businessId, branchId) as unknown as HistoryPoint[];
  } else {
    rows = db
      .prepare(`
        SELECT c.billing_month,
               SUM(c.consumption_kwh) as consumption_kwh,
               SUM(c.electricity_cost) as electricity_cost,
               ROUND(AVG(c.billing_days)) as billing_days,
               AVG(w.avg_temperature_c) as temperature,
               AVG(w.humidity_pct) as humidity,
               AVG(o.working_days) as working_days,
               AVG(o.operating_hours) as operating_hours
        FROM consumption_records c
        LEFT JOIN weather_records w ON w.branch_id = c.branch_id AND w.month = c.billing_month
        LEFT JOIN operational_records o ON o.branch_id = c.branch_id AND o.month = c.billing_month
        WHERE c.business_id = ?
        GROUP BY c.billing_month
        ORDER BY c.billing_month ASC
      `)
      .all(businessId) as unknown as HistoryPoint[];
  }
  return rows;
}

export interface TrainedModelSummary {
  id: string;
  model_name: string;
  model_version: string;
  algorithm: string;
  training_samples: number;
  training_duration_ms: number;
  inference_duration_ms: number;
  is_best: boolean;
  mae: number;
  rmse: number;
  mape: number | null;
  wape: number;
  pi_coverage_pct: number;
  feature_importance: Array<{ feature: string; importance: number }>;
  validation_points: Array<{ month: string; actual: number; predicted: number; lower: number; upper: number }>;
  trained_at: string;
}

export function trainAndEvaluateModels(params: {
  businessId: string;
  branchId?: string | null;
  horizonMonths?: number;
  userId?: string | null;
}): {
  models: TrainedModelSummary[];
  best_model_id: string;
  forecast_id: string;
  insufficient_data_warning: string | null;
} {
  const history = loadBranchHistory(params.businessId, params.branchId);
  if (history.length < 6) {
    throw new Error(`Insufficient historical data (${history.length} months). At least 6 consecutive months are required to train forecasting models.`);
  }

  const insufficientWarning =
    history.length < 18
      ? `Only ${history.length} months of history available; seasonal lag-12 and uncertainty intervals may have wider variance.`
      : null;

  // Build supervised rows (chronological, starting at idx = min(6, floor(n/3)))
  const startIdx = Math.min(6, Math.max(3, Math.floor(history.length / 4)));
  const allRows: FeatureRow[] = [];
  for (let i = startIdx; i < history.length; i++) {
    allRows.push({
      target: history[i].consumption_kwh,
      month: history[i].billing_month,
      features: buildFeatureVector(history, i),
    });
  }

  // Chronological train / walk-forward test split (last 25%, min 4 months, max 8 months)
  const testSize = Math.min(8, Math.max(4, Math.floor(allRows.length * 0.25)));
  const splitIdx = Math.max(4, allRows.length - testSize);

  const algorithms = [
    { key: 'last_value', name: 'Last-Value Baseline' },
    { key: 'seasonal_naive', name: 'Seasonal Naive Baseline' },
    { key: 'linear_regression', name: 'Ridge Linear Regression' },
    { key: 'random_forest', name: 'Random Forest Regressor' },
    { key: 'xgboost_gbt', name: 'Gradient Boosted Trees (XGBoost-style)' },
  ];

  // Delete older models for this exact business + branch scope so comparisons stay clean
  if (params.branchId) {
    db.prepare(`DELETE FROM ml_models WHERE business_id = ? AND branch_id = ?`).run(params.businessId, params.branchId);
  } else {
    db.prepare(`DELETE FROM ml_models WHERE business_id = ? AND branch_id IS NULL`).run(params.businessId);
  }

  const versionStamp = `v${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
  const results: TrainedModelSummary[] = [];

  for (const algo of algorithms) {
    const t0 = Date.now();
    const valActuals: number[] = [];
    const valPreds: number[] = [];
    const valMonths: string[] = [];
    const valResiduals: number[] = [];

    // Strict expanding-window walk-forward validation
    for (let t = splitIdx; t < allRows.length; t++) {
      const trainRows = allRows.slice(0, t);
      const histIdx = startIdx + t;
      let pred = 0;
      if (algo.key === 'last_value') {
        pred = history[histIdx - 1].consumption_kwh;
      } else if (algo.key === 'seasonal_naive') {
        pred = histIdx >= 12 ? history[histIdx - 12].consumption_kwh : history[histIdx - 1].consumption_kwh;
      } else if (algo.key === 'linear_regression') {
        pred = fitLinearRegression(trainRows).predict(allRows[t].features);
      } else if (algo.key === 'random_forest') {
        pred = fitRandomForest(trainRows).predict(allRows[t].features);
      } else {
        pred = fitGradientBoosting(trainRows).predict(allRows[t].features);
      }
      valActuals.push(allRows[t].target);
      valPreds.push(Math.round(pred));
      valMonths.push(allRows[t].month);
      valResiduals.push(Math.abs(allRows[t].target - pred));
    }

    const residualStd = std(valResiduals) || mean(valResiduals) || 1;
    // 90% residual-based interval half-width (~1.645 sigma)
    const halfWidth = Math.max(residualStd * 1.645, mean(valResiduals) * 1.35);
    const valLowers = valPreds.map((p) => Math.max(0, Math.round(p - halfWidth)));
    const valUppers = valPreds.map((p) => Math.round(p + halfWidth));
    const metrics = computeMetrics(valActuals, valPreds, valLowers, valUppers);

    // Final fit on all available rows for feature importance & forecasting
    let finalImportance = FEATURE_NAMES.map((f) => ({ feature: f, importance: 0 }));
    if (algo.key === 'linear_regression') {
      const m = fitLinearRegression(allRows);
      finalImportance = FEATURE_NAMES.map((f, idx) => ({ feature: f, importance: m.importance[idx] }));
    } else if (algo.key === 'random_forest') {
      const m = fitRandomForest(allRows);
      finalImportance = FEATURE_NAMES.map((f, idx) => ({ feature: f, importance: m.importance[idx] }));
    } else if (algo.key === 'xgboost_gbt') {
      const m = fitGradientBoosting(allRows);
      finalImportance = FEATURE_NAMES.map((f, idx) => ({ feature: f, importance: m.importance[idx] }));
    } else if (algo.key === 'seasonal_naive') {
      finalImportance = FEATURE_NAMES.map((f) => ({ feature: f, importance: f.includes('Lag 12') ? 100 : 0 }));
    } else {
      finalImportance = FEATURE_NAMES.map((f) => ({ feature: f, importance: f.includes('Lag 1') ? 100 : 0 }));
    }

    const trainMs = Math.max(1, Date.now() - t0);
    const infT0 = Date.now();
    const lastPredDummy = buildFeatureVector(history, history.length, addMonths(history[history.length - 1].billing_month, 1));
    void lastPredDummy;
    const infMs = Math.max(1, Date.now() - infT0);

    const modelId = uid();
    const trainedAt = nowIso();
    const validationPoints = valMonths.map((m, i) => ({
      month: m,
      actual: Math.round(valActuals[i]),
      predicted: valPreds[i],
      lower: valLowers[i],
      upper: valUppers[i],
    }));

    db.prepare(`
      INSERT INTO ml_models (id, business_id, branch_id, model_name, model_version, algorithm, parameters_json, feature_importance_json, training_samples, training_duration_ms, inference_duration_ms, is_best, trained_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      modelId,
      params.businessId,
      params.branchId ?? null,
      algo.name,
      versionStamp,
      algo.key,
      JSON.stringify({ split: 'chronological_walk_forward', test_months: testSize, half_width_kwh: Math.round(halfWidth) }),
      JSON.stringify(finalImportance.filter((f) => f.importance > 0).sort((a, b) => b.importance - a.importance)),
      allRows.length,
      trainMs,
      infMs,
      trainedAt
    );

    db.prepare(`
      INSERT INTO model_evaluations (id, model_id, horizon, mae, rmse, mape, wape, pi_coverage_pct, validation_points_json, evaluated_at)
      VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      uid(),
      modelId,
      metrics.mae,
      metrics.rmse,
      metrics.mape,
      metrics.wape,
      metrics.pi_coverage_pct,
      JSON.stringify(validationPoints),
      trainedAt
    );

    results.push({
      id: modelId,
      model_name: algo.name,
      model_version: versionStamp,
      algorithm: algo.key,
      training_samples: allRows.length,
      training_duration_ms: trainMs,
      inference_duration_ms: infMs,
      is_best: false,
      mae: metrics.mae,
      rmse: metrics.rmse,
      mape: metrics.mape,
      wape: metrics.wape,
      pi_coverage_pct: metrics.pi_coverage_pct,
      feature_importance: finalImportance.filter((f) => f.importance > 0).sort((a, b) => b.importance - a.importance),
      validation_points: validationPoints,
      trained_at: trainedAt,
    });
  }

  // Pick best model strictly by lowest out-of-sample RMSE
  results.sort((a, b) => a.rmse - b.rmse);
  const best = results[0];
  best.is_best = true;
  db.prepare(`UPDATE ml_models SET is_best = 1 WHERE id = ?`).run(best.id);

  // Immediately generate forecast with best model
  const forecast = generateForecast({
    businessId: params.businessId,
    branchId: params.branchId ?? null,
    modelId: best.id,
    horizonMonths: params.horizonMonths ?? 6,
    userId: params.userId ?? null,
  });

  return {
    models: results,
    best_model_id: best.id,
    forecast_id: forecast.forecast_id,
    insufficient_data_warning: insufficientWarning,
  };
}

export function generateForecast(params: {
  businessId: string;
  branchId?: string | null;
  modelId?: string | null;
  horizonMonths: number;
  userId?: string | null;
}): {
  forecast_id: string;
  model_id: string;
  model_name: string;
  values: Array<{
    forecast_month: string;
    horizon_step: number;
    predicted_kwh: number;
    lower_kwh: number;
    upper_kwh: number;
    estimated_cost_inr: number;
    lower_cost_inr: number;
    upper_cost_inr: number;
  }>;
  tariff_assumption: Record<string, unknown>;
} {
  const history = loadBranchHistory(params.businessId, params.branchId);
  if (history.length < 3) {
    throw new Error('At least 3 months of consumption history are required to generate a forecast.');
  }

  let modelRow = params.modelId
    ? (db.prepare(`SELECT * FROM ml_models WHERE id = ?`).get(params.modelId) as any)
    : (db
        .prepare(
          `SELECT * FROM ml_models WHERE business_id = ? AND (? IS NULL AND branch_id IS NULL OR branch_id = ?) ORDER BY is_best DESC, trained_at DESC LIMIT 1`
        )
        .get(params.businessId, params.branchId ?? null, params.branchId ?? null) as any);

  if (!modelRow) {
    // Auto-train on first call if no model exists yet
    const trained = trainAndEvaluateModels({
      businessId: params.businessId,
      branchId: params.branchId ?? null,
      horizonMonths: params.horizonMonths,
      userId: params.userId ?? null,
    });
    const saved = db.prepare(`SELECT * FROM forecasts WHERE id = ?`).get(trained.forecast_id) as any;
    const savedVals = db
      .prepare(`SELECT * FROM forecast_values WHERE forecast_id = ? ORDER BY horizon_step ASC`)
      .all(trained.forecast_id) as any[];
    const bm = db.prepare(`SELECT * FROM ml_models WHERE id = ?`).get(trained.best_model_id) as any;
    return {
      forecast_id: saved.id,
      model_id: bm.id,
      model_name: bm.model_name,
      values: savedVals,
      tariff_assumption: JSON.parse(saved.tariff_assumption_json || '{}'),
    };
  }

  const startIdx = Math.min(6, Math.max(3, Math.floor(history.length / 4)));
  const allRows: FeatureRow[] = [];
  for (let i = startIdx; i < history.length; i++) {
    allRows.push({
      target: history[i].consumption_kwh,
      month: history[i].billing_month,
      features: buildFeatureVector(history, i),
    });
  }

  let predictor: (x: number[]) => number;
  if (modelRow.algorithm === 'linear_regression') predictor = fitLinearRegression(allRows).predict;
  else if (modelRow.algorithm === 'random_forest') predictor = fitRandomForest(allRows).predict;
  else if (modelRow.algorithm === 'xgboost_gbt') predictor = fitGradientBoosting(allRows).predict;
  else predictor = () => history[history.length - 1].consumption_kwh;

  const meta = JSON.parse(modelRow.parameters_json || '{}');
  const baseHalfWidth = Number(meta.half_width_kwh) || history[history.length - 1].consumption_kwh * 0.1;

  // Determine applicable provider for tariff calculation
  let providerName: string | undefined;
  if (params.branchId) {
    const br = db.prepare(`SELECT electricity_provider FROM branches WHERE id = ?`).get(params.branchId) as
      | { electricity_provider: string }
      | undefined;
    providerName = br?.electricity_provider;
  }

  const extended = [...history];
  const lastYm = history[history.length - 1].billing_month;
  const values: Array<{
    forecast_month: string;
    horizon_step: number;
    predicted_kwh: number;
    lower_kwh: number;
    upper_kwh: number;
    estimated_cost_inr: number;
    lower_cost_inr: number;
    upper_cost_inr: number;
  }> = [];

  let tariffAssumption: Record<string, unknown> = {};
  for (let step = 1; step <= params.horizonMonths; step++) {
    const targetYm = addMonths(lastYm, step);
    let predKwh = 0;
    if (modelRow.algorithm === 'last_value') {
      predKwh = extended[extended.length - 1].consumption_kwh;
    } else if (modelRow.algorithm === 'seasonal_naive') {
      const i12 = extended.length - 12;
      predKwh = i12 >= 0 ? extended[i12].consumption_kwh : extended[extended.length - 1].consumption_kwh;
    } else {
      const feats = buildFeatureVector(extended, extended.length, targetYm);
      predKwh = predictor(feats);
    }
    predKwh = Math.max(0, Math.round(predKwh));
    const spread = baseHalfWidth * Math.sqrt(1 + (step - 1) * 0.22);
    const lowerKwh = Math.max(0, Math.round(predKwh - spread));
    const upperKwh = Math.round(predKwh + spread);

    const midCost = calculateTariffCost({ businessId: params.businessId, providerName, unitsKwh: predKwh });
    const lowCost = calculateTariffCost({ businessId: params.businessId, providerName, unitsKwh: lowerKwh });
    const highCost = calculateTariffCost({ businessId: params.businessId, providerName, unitsKwh: upperKwh });
    if (step === 1) {
      tariffAssumption = {
        tariff_name: midCost.tariff_name,
        provider_name: midCost.provider_name,
        effective_rate_per_kwh: midCost.effective_rate_per_kwh,
        note: midCost.assumptions,
      };
    }

    values.push({
      forecast_month: targetYm,
      horizon_step: step,
      predicted_kwh: predKwh,
      lower_kwh: lowerKwh,
      upper_kwh: upperKwh,
      estimated_cost_inr: Math.round(midCost.total_estimated_cost),
      lower_cost_inr: Math.round(lowCost.total_estimated_cost),
      upper_cost_inr: Math.round(highCost.total_estimated_cost),
    });

    extended.push({
      billing_month: targetYm,
      consumption_kwh: predKwh,
      electricity_cost: midCost.total_estimated_cost,
      billing_days: 30,
      temperature: extended[extended.length - 12]?.temperature ?? 28,
      humidity: extended[extended.length - 12]?.humidity ?? 60,
      working_days: 26,
      operating_hours: extended[extended.length - 1].operating_hours,
    });
  }

  const forecastId = uid();
  const createdAt = nowIso();
  const uncertaintyWarning =
    history.length < 18
      ? 'Historical series has fewer than 18 months; treat prediction intervals as indicative estimates.'
      : null;

  db.prepare(`
    INSERT INTO forecasts (id, business_id, branch_id, model_id, horizon_months, tariff_assumption_json, uncertainty_warning, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    forecastId,
    params.businessId,
    params.branchId ?? null,
    modelRow.id,
    params.horizonMonths,
    JSON.stringify(tariffAssumption),
    uncertaintyWarning,
    params.userId ?? null,
    createdAt
  );

  const insertVal = db.prepare(`
    INSERT INTO forecast_values (id, forecast_id, forecast_month, horizon_step, predicted_kwh, lower_kwh, upper_kwh, estimated_cost_inr, lower_cost_inr, upper_cost_inr)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const v of values) {
    insertVal.run(
      uid(),
      forecastId,
      v.forecast_month,
      v.horizon_step,
      v.predicted_kwh,
      v.lower_kwh,
      v.upper_kwh,
      v.estimated_cost_inr,
      v.lower_cost_inr,
      v.upper_cost_inr
    );
  }

  return {
    forecast_id: forecastId,
    model_id: modelRow.id,
    model_name: modelRow.model_name,
    values,
    tariff_assumption: tariffAssumption,
  };
}
