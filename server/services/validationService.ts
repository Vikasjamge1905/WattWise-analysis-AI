import { db, nowIso, uid } from '../db.ts';

export interface BillRecordForValidation {
  id: string;
  business_id: string;
  branch_id: string;
  document_id?: string | null;
  consumer_number?: string | null;
  electricity_provider?: string | null;
  bill_generation_date?: string | null;
  billing_period_start?: string | null;
  billing_period_end?: string | null;
  billing_month?: string | null;
  due_date?: string | null;
  previous_reading?: number | null;
  current_reading?: number | null;
  multiplying_factor?: number | null;
  units_consumed_kwh?: number | null;
  energy_charges?: number | null;
  fixed_charges?: number | null;
  demand_charges?: number | null;
  fuel_adjustment_charges?: number | null;
  electricity_duty?: number | null;
  taxes?: number | null;
  previous_outstanding?: number | null;
  adjustments?: number | null;
  late_payment_charges?: number | null;
  current_bill_amount?: number | null;
  total_payable_amount?: number | null;
  ocr_confidence?: number | null;
}

export interface ValidationIssueDraft {
  rule_code: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  description: string;
  extracted_value: string | null;
  expected_value: string | null;
  source_reference: string;
  suggested_correction: string;
}

function isValidIsoDate(val?: string | null): boolean {
  if (!val) return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(val) && !Number.isNaN(Date.parse(val));
}

export function validateBill(bill: BillRecordForValidation, persist = true): ValidationIssueDraft[] {
  const issues: ValidationIssueDraft[] = [];

  if (!bill.consumer_number || !bill.consumer_number.trim()) {
    issues.push({
      rule_code: 'MISSING_CONSUMER_NUMBER',
      severity: 'critical',
      description: 'Consumer number is missing from extracted bill data.',
      extracted_value: null,
      expected_value: 'Non-empty string preserving leading zeros',
      source_reference: 'Header / Consumer details section',
      suggested_correction: 'Enter the exact consumer number printed on the bill.',
    });
  }

  if (!bill.bill_generation_date) {
    issues.push({
      rule_code: 'MISSING_BILLING_DATE',
      severity: 'high',
      description: 'Bill generation date is missing.',
      extracted_value: null,
      expected_value: 'YYYY-MM-DD',
      source_reference: 'Bill metadata block',
      suggested_correction: 'Enter the bill issue date from page 1.',
    });
  } else if (!isValidIsoDate(bill.bill_generation_date)) {
    issues.push({
      rule_code: 'INVALID_DATE_FORMAT',
      severity: 'high',
      description: 'Bill generation date format is invalid.',
      extracted_value: String(bill.bill_generation_date),
      expected_value: 'YYYY-MM-DD',
      source_reference: 'Bill metadata block',
      suggested_correction: 'Convert date to ISO YYYY-MM-DD format.',
    });
  }

  if (bill.due_date && !isValidIsoDate(bill.due_date)) {
    issues.push({
      rule_code: 'INVALID_DUE_DATE',
      severity: 'medium',
      description: 'Due date format is invalid.',
      extracted_value: String(bill.due_date),
      expected_value: 'YYYY-MM-DD',
      source_reference: 'Payment summary block',
      suggested_correction: 'Correct due date to YYYY-MM-DD format.',
    });
  }

  if (bill.units_consumed_kwh == null) {
    issues.push({
      rule_code: 'MISSING_CONSUMPTION',
      severity: 'critical',
      description: 'Electricity consumption (kWh) could not be extracted.',
      extracted_value: null,
      expected_value: 'Positive numeric kWh value',
      source_reference: 'Meter reading table',
      suggested_correction: 'Inspect meter reading table and enter billed kWh.',
    });
  } else if (bill.units_consumed_kwh < 0) {
    issues.push({
      rule_code: 'NEGATIVE_CONSUMPTION',
      severity: 'critical',
      description: 'Negative electricity consumption detected.',
      extracted_value: `${bill.units_consumed_kwh} kWh`,
      expected_value: '>= 0 kWh',
      source_reference: 'Meter reading table',
      suggested_correction: 'Check for net-metering export or reversed meter readings.',
    });
  }

  if (bill.total_payable_amount == null) {
    issues.push({
      rule_code: 'MISSING_AMOUNT',
      severity: 'critical',
      description: 'Total payable amount is missing.',
      extracted_value: null,
      expected_value: 'Numeric INR amount',
      source_reference: 'Total payable box',
      suggested_correction: 'Enter total payable amount from the bill summary.',
    });
  }

  // Cumulative meter reading check: Units = (Current - Previous) * MF
  if (bill.previous_reading != null && bill.current_reading != null) {
    const mf = bill.multiplying_factor && bill.multiplying_factor > 0 ? bill.multiplying_factor : 1;
    if (bill.current_reading < bill.previous_reading) {
      issues.push({
        rule_code: 'INVALID_METER_READINGS',
        severity: 'high',
        description: 'Current meter reading is lower than previous reading. Verify meter replacement or rollover.',
        extracted_value: `Prev ${bill.previous_reading} → Curr ${bill.current_reading}`,
        expected_value: 'Current >= Previous for standard cumulative meters',
        source_reference: 'Meter reading table',
        suggested_correction: 'Confirm if meter rollover, replacement, or net metering occurred before approving.',
      });
    } else if (bill.units_consumed_kwh != null) {
      const expectedUnits = Math.round((bill.current_reading - bill.previous_reading) * mf * 100) / 100;
      const diff = Math.abs(expectedUnits - bill.units_consumed_kwh);
      if (diff > Math.max(2, expectedUnits * 0.02)) {
        issues.push({
          rule_code: 'UNIT_CALCULATION_MISMATCH',
          severity: 'high',
          description: 'Billed units do not match (Current − Previous) × Multiplying Factor.',
          extracted_value: `${bill.units_consumed_kwh} kWh`,
          expected_value: `${expectedUnits} kWh (MF ${mf})`,
          source_reference: 'Meter reading calculation',
          suggested_correction: `Review multiplying factor (${mf}) or estimated/assessed adjustment; expected ${expectedUnits} kWh.`,
        });
      }
    }
  }

  // Component sum check
  const componentSum =
    (bill.energy_charges ?? 0) +
    (bill.fixed_charges ?? 0) +
    (bill.demand_charges ?? 0) +
    (bill.fuel_adjustment_charges ?? 0) +
    (bill.electricity_duty ?? 0) +
    (bill.taxes ?? 0) +
    (bill.adjustments ?? 0);

  if (componentSum > 0 && bill.current_bill_amount != null) {
    const diff = Math.abs(componentSum - bill.current_bill_amount);
    if (diff > Math.max(25, bill.current_bill_amount * 0.02)) {
      issues.push({
        rule_code: 'BILL_COMPONENT_MISMATCH',
        severity: 'high',
        description: 'Sum of charge components differs from the current bill amount.',
        extracted_value: `₹${bill.current_bill_amount.toFixed(2)}`,
        expected_value: `₹${componentSum.toFixed(2)}`,
        source_reference: 'Charges breakdown table',
        suggested_correction: 'Verify missed surcharges, rebates, TOD tariffs, or OCR digit misreads.',
      });
    }
  }

  // Duplicate file checksum check
  if (bill.document_id) {
    const doc = db
      .prepare(`SELECT is_duplicate, duplicate_of_id, checksum_sha256 FROM documents WHERE id = ?`)
      .get(bill.document_id) as { is_duplicate: number; duplicate_of_id: string | null; checksum_sha256: string } | undefined;
    if (doc && doc.is_duplicate) {
      issues.push({
        rule_code: 'DUPLICATE_DOCUMENT',
        severity: 'critical',
        description: 'Uploaded file matches the SHA-256 checksum of an earlier document.',
        extracted_value: doc.checksum_sha256.slice(0, 12) + '…',
        expected_value: 'Unique file checksum',
        source_reference: 'Document checksum check',
        suggested_correction: 'Confirm whether this is a duplicate upload before approving.',
      });
    }
  }

  // Duplicate consumer + billing period check
  if (bill.consumer_number && bill.billing_month) {
    const dup = db
      .prepare(
        `SELECT id, bill_code FROM electricity_bills WHERE business_id = ? AND consumer_number = ? AND billing_month = ? AND id != ? AND is_archived = 0 LIMIT 1`
      )
      .get(bill.business_id, bill.consumer_number, bill.billing_month, bill.id) as
      | { id: string; bill_code: string }
      | undefined;
    if (dup) {
      issues.push({
        rule_code: 'DUPLICATE_CONSUMER_PERIOD',
        severity: 'critical',
        description: `Another bill (${dup.bill_code}) already exists for consumer ${bill.consumer_number} in ${bill.billing_month}.`,
        extracted_value: `${bill.consumer_number} · ${bill.billing_month}`,
        expected_value: 'Unique active bill per consumer and billing period',
        source_reference: `Existing bill ${dup.bill_code}`,
        suggested_correction: 'Archive the duplicate or mark as a revised bill after review.',
      });
    }
  }

  // Suspiciously high consumption or sudden cost spike vs branch historical avg
  if (bill.branch_id && bill.units_consumed_kwh != null && bill.units_consumed_kwh > 0) {
    const stats = db
      .prepare(
        `SELECT AVG(consumption_kwh) as avg_kwh, AVG(electricity_cost) as avg_cost, COUNT(*) as cnt FROM consumption_records WHERE branch_id = ?`
      )
      .get(bill.branch_id) as { avg_kwh: number | null; avg_cost: number | null; cnt: number } | undefined;

    if (stats && stats.cnt >= 3 && stats.avg_kwh && stats.avg_kwh > 0) {
      const kwhRatio = bill.units_consumed_kwh / stats.avg_kwh;
      if (kwhRatio > 1.45) {
        issues.push({
          rule_code: 'SUSPICIOUS_HIGH_CONSUMPTION',
          severity: 'medium',
          description: `Consumption is ${Math.round((kwhRatio - 1) * 100)}% above branch historical average.`,
          extracted_value: `${bill.units_consumed_kwh.toLocaleString('en-IN')} kWh`,
          expected_value: `~${Math.round(stats.avg_kwh).toLocaleString('en-IN')} kWh`,
          source_reference: 'Branch historical baseline',
          suggested_correction: 'Verify seasonal demand, meter reading accuracy, or abnormal load event.',
        });
      }
      if (bill.total_payable_amount != null && stats.avg_cost && stats.avg_cost > 0) {
        const costRatio = bill.total_payable_amount / stats.avg_cost;
        if (costRatio > 1.5) {
          issues.push({
            rule_code: 'SUDDEN_COST_INCREASE',
            severity: 'medium',
            description: `Total payable amount is ${Math.round((costRatio - 1) * 100)}% above branch historical average.`,
            extracted_value: `₹${Math.round(bill.total_payable_amount).toLocaleString('en-IN')}`,
            expected_value: `~₹${Math.round(stats.avg_cost).toLocaleString('en-IN')}`,
            source_reference: 'Branch historical baseline',
            suggested_correction: 'Check for arrears, late fees, or tariff revision.',
          });
        }
      }
    }
  }

  // Low OCR confidence
  if (bill.ocr_confidence != null && bill.ocr_confidence < 0.8) {
    issues.push({
      rule_code: 'LOW_OCR_CONFIDENCE',
      severity: 'low',
      description: `Document extraction confidence (${Math.round(bill.ocr_confidence * 100)}%) is below the 80% review threshold.`,
      extracted_value: `${Math.round(bill.ocr_confidence * 100)}%`,
      expected_value: '>= 80%',
      source_reference: 'Document AI confidence score',
      suggested_correction: 'Manually inspect all numeric fields against the original document.',
    });
  }

  if (persist) {
    // Replace only previously open auto-generated issues
    db.prepare(`DELETE FROM validation_issues WHERE bill_id = ? AND review_status = 'open'`).run(bill.id);
    const insert = db.prepare(`
      INSERT INTO validation_issues (id, bill_id, rule_code, severity, description, extracted_value, expected_value, source_reference, suggested_correction, review_status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
    `);
    const now = nowIso();
    for (const issue of issues) {
      insert.run(
        uid(),
        bill.id,
        issue.rule_code,
        issue.severity,
        issue.description,
        issue.extracted_value,
        issue.expected_value,
        issue.source_reference,
        issue.suggested_correction,
        now
      );
    }

    const hasCritical = issues.some((i) => i.severity === 'critical');
    const hasHigh = issues.some((i) => i.severity === 'high');
    const validationStatus = hasCritical ? 'failed' : hasHigh || issues.length > 0 ? 'review_required' : 'passed';
    db.prepare(`UPDATE electricity_bills SET validation_status = ?, updated_at = ? WHERE id = ?`).run(
      validationStatus,
      now,
      bill.id
    );
  }

  return issues;
}
