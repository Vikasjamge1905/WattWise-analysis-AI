import { db, nowIso, uid } from '../db.ts';

interface Point {
  branch_id: string;
  branch_name: string;
  billing_month: string;
  consumption_kwh: number;
  electricity_cost: number;
}

interface IsoNode {
  size?: number;
  feat?: number;
  split?: number;
  left?: IsoNode;
  right?: IsoNode;
}

function seededRand(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildIsoTree(data: number[][], depth: number, maxDepth: number, rng: () => number): IsoNode {
  if (depth >= maxDepth || data.length <= 1) return { size: data.length };
  const dims = data[0].length;
  const feat = Math.floor(rng() * dims);
  const vals = data.map((r) => r[feat]);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  if (max === min) return { size: data.length };
  const split = min + rng() * (max - min);
  const left = data.filter((r) => r[feat] < split);
  const right = data.filter((r) => r[feat] >= split);
  return {
    feat,
    split,
    left: buildIsoTree(left, depth + 1, maxDepth, rng),
    right: buildIsoTree(right, depth + 1, maxDepth, rng),
  };
}

function cFactor(n: number): number {
  if (n <= 1) return 0;
  return 2 * (Math.log(n - 1) + 0.5772156649) - (2 * (n - 1)) / n;
}

function pathLength(node: IsoNode, x: number[], depth: number): number {
  if (node.size !== undefined) return depth + cFactor(node.size);
  if (x[node.feat!] < node.split!) return pathLength(node.left!, x, depth + 1);
  return pathLength(node.right!, x, depth + 1);
}

function isolationForestScores(matrix: number[][], nTrees = 60): number[] {
  const n = matrix.length;
  if (n < 5) return matrix.map(() => 0.3);
  const sampleSize = Math.min(32, n);
  const maxDepth = Math.ceil(Math.log2(sampleSize));
  const rng = seededRand(1337);
  const forest: IsoNode[] = [];
  for (let t = 0; t < nTrees; t++) {
    const sample: number[][] = [];
    for (let i = 0; i < sampleSize; i++) {
      sample.push(matrix[Math.floor(rng() * n)]);
    }
    forest.push(buildIsoTree(sample, 0, maxDepth, rng));
  }
  const cN = cFactor(sampleSize) || 1;
  return matrix.map((x) => {
    const avgLen = forest.reduce((s, tr) => s + pathLength(tr, x, 0), 0) / nTrees;
    return Math.round(Math.pow(2, -avgLen / cN) * 1000) / 1000;
  });
}

export function detectAnomalies(params: { businessId: string; branchId?: string | null; resetOpen?: boolean }): {
  detected_count: number;
  critical_count: number;
} {
  const branches = db
    .prepare(
      `SELECT id, name FROM branches WHERE business_id = ? AND is_active = 1 AND (? IS NULL OR id = ?)`
    )
    .all(params.businessId, params.branchId ?? null, params.branchId ?? null) as Array<{ id: string; name: string }>;

  if (params.resetOpen) {
    if (params.branchId) {
      db.prepare(`DELETE FROM anomalies WHERE business_id = ? AND branch_id = ? AND status = 'open'`).run(
        params.businessId,
        params.branchId
      );
    } else {
      db.prepare(`DELETE FROM anomalies WHERE business_id = ? AND status = 'open'`).run(params.businessId);
    }
  }

  let detected = 0;
  let critical = 0;
  const now = nowIso();

  const insert = db.prepare(`
    INSERT INTO anomalies (
      id, business_id, branch_id, billing_month, anomaly_type, detector,
      expected_kwh, actual_kwh, expected_cost, actual_cost, deviation_pct,
      anomaly_score, severity, evidence, recommended_action, status, detected_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)
  `);

  for (const br of branches) {
    const pts = db
      .prepare(
        `SELECT branch_id, billing_month, consumption_kwh, electricity_cost FROM consumption_records WHERE business_id = ? AND branch_id = ? ORDER BY billing_month ASC`
      )
      .all(params.businessId, br.id) as Array<Omit<Point, 'branch_name'>>;

    if (pts.length < 6) continue;

    // Features: [consumption_kwh, effective_rate, month_zscore]
    const kwhArr = pts.map((p) => p.consumption_kwh);
    const rateArr = pts.map((p) => (p.consumption_kwh > 0 ? p.electricity_cost / p.consumption_kwh : 0));
    const avgKwh = kwhArr.reduce((a, b) => a + b, 0) / kwhArr.length;
    const stdKwh = Math.sqrt(kwhArr.reduce((s, v) => s + (v - avgKwh) ** 2, 0) / kwhArr.length) || 1;
    const avgRate = rateArr.reduce((a, b) => a + b, 0) / rateArr.length;
    const stdRate = Math.sqrt(rateArr.reduce((s, v) => s + (v - avgRate) ** 2, 0) / rateArr.length) || 0.5;

    const matrix = pts.map((p, i) => [
      (p.consumption_kwh - avgKwh) / stdKwh,
      (rateArr[i] - avgRate) / stdRate,
      Math.abs(p.consumption_kwh - avgKwh) / stdKwh,
    ]);
    const scores = isolationForestScores(matrix);

    // Same-month seasonal baseline
    const byCalMonth = new Map<string, number[]>();
    for (const p of pts) {
      const m = p.billing_month.split('-')[1];
      if (!byCalMonth.has(m)) byCalMonth.set(m, []);
      byCalMonth.get(m)!.push(p.consumption_kwh);
    }

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const calM = p.billing_month.split('-')[1];
      const peers = byCalMonth.get(calM)!.filter((v) => v !== p.consumption_kwh);
      const expectedKwh = peers.length > 0 ? peers.reduce((a, b) => a + b, 0) / peers.length : avgKwh;
      const expectedCost = expectedKwh * avgRate;
      const devPct = expectedKwh > 0 ? ((p.consumption_kwh - expectedKwh) / expectedKwh) * 100 : 0;
      const rateDevPct = avgRate > 0 ? ((rateArr[i] - avgRate) / avgRate) * 100 : 0;
      const isoScore = scores[i];

      const isSpike = devPct > 28;
      const isDrop = devPct < -30;
      const isRateJump = rateDevPct > 18;
      const isIso = isoScore >= 0.64 && Math.abs(devPct) > 18;

      if (!isSpike && !isDrop && !isRateJump && !isIso) continue;

      // Avoid duplicating existing anomaly for same branch + month
      const existing = db
        .prepare(`SELECT id FROM anomalies WHERE branch_id = ? AND billing_month = ? LIMIT 1`)
        .get(br.id, p.billing_month);
      if (existing) continue;

      let type = 'Seasonal Deviation';
      let detector = 'Isolation Forest';
      let evidence = '';
      let action = '';
      let severity: 'critical' | 'high' | 'medium' | 'low' = 'medium';

      if (isSpike) {
        type = 'Unexpected Consumption Spike';
        detector = isoScore >= 0.6 ? 'Isolation Forest + Rule' : 'Deterministic Rule';
        severity = devPct >= 45 ? 'critical' : devPct >= 35 ? 'high' : 'medium';
        evidence = `Recorded ${Math.round(p.consumption_kwh).toLocaleString('en-IN')} kWh versus seasonal baseline ${Math.round(expectedKwh).toLocaleString('en-IN')} kWh (+${devPct.toFixed(1)}%, Isolation Forest score ${isoScore.toFixed(2)}). Monthly billing alone cannot pinpoint a specific appliance failure.`;
        action = 'Cross-check meter reading against original bill PDF, review HVAC/refrigeration schedules, and inspect for extended operating hours.';
      } else if (isDrop) {
        type = 'Unexpected Consumption Drop';
        detector = 'Isolation Forest + Rule';
        severity = 'medium';
        evidence = `Recorded ${Math.round(p.consumption_kwh).toLocaleString('en-IN')} kWh versus seasonal baseline ${Math.round(expectedKwh).toLocaleString('en-IN')} kWh (${devPct.toFixed(1)}%, score ${isoScore.toFixed(2)}).`;
        action = 'Verify whether the bill used an estimated/minimum reading, partial closure, or meter replacement.';
      } else if (isRateJump) {
        type = 'Effective Unit Rate Spike';
        detector = 'Deterministic Rule';
        severity = rateDevPct > 28 ? 'high' : 'medium';
        evidence = `Effective cost reached ₹${rateArr[i].toFixed(2)}/kWh compared to branch average ₹${avgRate.toFixed(2)}/kWh (+${rateDevPct.toFixed(1)}%).`;
        action = 'Inspect bill line items for fuel adjustment charges (FAC), demand penalties, arrears, or tariff slab changes.';
      } else {
        severity = isoScore > 0.72 ? 'high' : 'low';
        evidence = `Multivariate Isolation Forest score ${isoScore.toFixed(2)} flagged unusual consumption/rate combination (${Math.round(p.consumption_kwh).toLocaleString('en-IN')} kWh, ₹${rateArr[i].toFixed(2)}/kWh).`;
        action = 'Review bill details and compare against operational hours or local ambient temperature.';
      }

      insert.run(
        uid(),
        params.businessId,
        br.id,
        p.billing_month,
        type,
        detector,
        Math.round(expectedKwh),
        Math.round(p.consumption_kwh),
        Math.round(expectedCost),
        Math.round(p.electricity_cost),
        Math.round(devPct * 10) / 10,
        isoScore,
        severity,
        evidence,
        action,
        now,
        now
      );
      detected++;
      if (severity === 'critical') critical++;
    }
  }

  return { detected_count: detected, critical_count: critical };
}
