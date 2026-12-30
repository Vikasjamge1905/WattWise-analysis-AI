import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
// @ts-ignore - node:sqlite is built into Node 22.x
import { DatabaseSync } from 'node:sqlite';

export const STORAGE_DIR = path.resolve(process.env.LOCAL_STORAGE_PATH || './storage');
export const UPLOAD_DIR = path.join(STORAGE_DIR, 'uploads');
export const DB_PATH = path.resolve(process.env.DATABASE_PATH || path.join(STORAGE_DIR, 'wattwise.db'));

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function uid(): string {
  return crypto.randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function initializeSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'viewer' CHECK(role IN ('admin','energy_manager','viewer')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      avatar_initials TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS businesses (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      industry TEXT NOT NULL,
      gst_number TEXT,
      headquarters_city TEXT,
      currency TEXT NOT NULL DEFAULT 'INR',
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS business_memberships (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('admin','energy_manager','viewer')),
      created_at TEXT NOT NULL,
      UNIQUE(user_id, business_id)
    );

    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      address TEXT,
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      pincode TEXT,
      business_type TEXT NOT NULL,
      floor_area_sqft REAL,
      operating_hours REAL DEFAULT 12,
      electricity_provider TEXT NOT NULL,
      consumer_number TEXT,
      meter_number TEXT,
      monthly_budget REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS electricity_meters (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      meter_number TEXT NOT NULL,
      consumer_number TEXT NOT NULL,
      electricity_provider TEXT NOT NULL,
      sanctioned_load_kw REAL,
      multiplying_factor REAL NOT NULL DEFAULT 1,
      meter_type TEXT NOT NULL DEFAULT 'cumulative',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
      uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      file_name TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size_bytes INTEGER NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 1,
      checksum_sha256 TEXT NOT NULL,
      is_duplicate INTEGER NOT NULL DEFAULT 0,
      duplicate_of_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'uploaded',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS processing_jobs (
      id TEXT PRIMARY KEY,
      document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
      job_type TEXT NOT NULL,
      status TEXT NOT NULL,
      current_step TEXT NOT NULL,
      step_index INTEGER NOT NULL DEFAULT 0,
      total_steps INTEGER NOT NULL DEFAULT 8,
      progress_pct INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      metadata_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tariffs (
      id TEXT PRIMARY KEY,
      business_id TEXT REFERENCES businesses(id) ON DELETE CASCADE,
      provider_name TEXT NOT NULL,
      tariff_name TEXT NOT NULL,
      tariff_type TEXT NOT NULL CHECK(tariff_type IN ('flat','slab')),
      flat_rate_per_kwh REAL,
      fixed_charge REAL NOT NULL DEFAULT 0,
      demand_charge_per_kva REAL NOT NULL DEFAULT 0,
      fac_per_kwh REAL NOT NULL DEFAULT 0,
      electricity_duty_pct REAL NOT NULL DEFAULT 0,
      tax_pct REAL NOT NULL DEFAULT 0,
      other_charges REAL NOT NULL DEFAULT 0,
      effective_from TEXT NOT NULL,
      effective_to TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tariff_slabs (
      id TEXT PRIMARY KEY,
      tariff_id TEXT NOT NULL REFERENCES tariffs(id) ON DELETE CASCADE,
      min_units REAL NOT NULL,
      max_units REAL,
      rate_per_kwh REAL NOT NULL,
      slab_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS electricity_bills (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      meter_id TEXT REFERENCES electricity_meters(id) ON DELETE SET NULL,
      document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
      bill_code TEXT NOT NULL,
      consumer_name TEXT,
      consumer_number TEXT,
      electricity_provider TEXT,
      meter_number TEXT,
      bill_number TEXT,
      account_number TEXT,
      billing_address TEXT,
      billing_period_start TEXT,
      billing_period_end TEXT,
      billing_month TEXT,
      bill_generation_date TEXT,
      due_date TEXT,
      previous_reading REAL,
      current_reading REAL,
      multiplying_factor REAL DEFAULT 1,
      units_consumed_kwh REAL,
      sanctioned_load_kw REAL,
      max_demand_kva REAL,
      power_factor REAL,
      energy_charges REAL DEFAULT 0,
      fixed_charges REAL DEFAULT 0,
      demand_charges REAL DEFAULT 0,
      fuel_adjustment_charges REAL DEFAULT 0,
      electricity_duty REAL DEFAULT 0,
      taxes REAL DEFAULT 0,
      previous_outstanding REAL DEFAULT 0,
      adjustments REAL DEFAULT 0,
      late_payment_charges REAL DEFAULT 0,
      current_bill_amount REAL,
      total_payable_amount REAL,
      extraction_status TEXT NOT NULL DEFAULT 'pending',
      validation_status TEXT NOT NULL DEFAULT 'pending',
      payment_status TEXT NOT NULL DEFAULT 'unpaid',
      approval_status TEXT NOT NULL DEFAULT 'pending_review',
      is_archived INTEGER NOT NULL DEFAULT 0,
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      ocr_confidence REAL,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bill_line_items (
      id TEXT PRIMARY KEY,
      bill_id TEXT NOT NULL REFERENCES electricity_bills(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      category TEXT NOT NULL,
      quantity REAL,
      rate REAL,
      amount REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ocr_extractions (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      bill_id TEXT REFERENCES electricity_bills(id) ON DELETE CASCADE,
      engine TEXT NOT NULL,
      raw_text TEXT,
      structured_json TEXT,
      confidence REAL,
      processing_time_ms INTEGER,
      estimated_cost_usd REAL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS extracted_fields (
      id TEXT PRIMARY KEY,
      extraction_id TEXT NOT NULL REFERENCES ocr_extractions(id) ON DELETE CASCADE,
      field_name TEXT NOT NULL,
      extracted_value TEXT,
      corrected_value TEXT,
      confidence REAL,
      source_page INTEGER DEFAULT 1,
      source_snippet TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS validation_issues (
      id TEXT PRIMARY KEY,
      bill_id TEXT NOT NULL REFERENCES electricity_bills(id) ON DELETE CASCADE,
      rule_code TEXT NOT NULL,
      severity TEXT NOT NULL CHECK(severity IN ('critical','high','medium','low')),
      description TEXT NOT NULL,
      extracted_value TEXT,
      expected_value TEXT,
      source_reference TEXT,
      suggested_correction TEXT,
      review_status TEXT NOT NULL DEFAULT 'open' CHECK(review_status IN ('open','approved','rejected','resolved')),
      reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bill_corrections (
      id TEXT PRIMARY KEY,
      bill_id TEXT NOT NULL REFERENCES electricity_bills(id) ON DELETE CASCADE,
      field_name TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      corrected_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS consumption_records (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      meter_id TEXT REFERENCES electricity_meters(id) ON DELETE SET NULL,
      source_bill_id TEXT REFERENCES electricity_bills(id) ON DELETE SET NULL,
      billing_month TEXT NOT NULL,
      billing_days INTEGER NOT NULL DEFAULT 30,
      consumption_kwh REAL NOT NULL,
      electricity_cost REAL NOT NULL,
      fixed_charges REAL DEFAULT 0,
      tariff_rate REAL,
      max_demand_kva REAL,
      source TEXT NOT NULL DEFAULT 'synthetic',
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(branch_id, billing_month)
    );

    CREATE TABLE IF NOT EXISTS weather_records (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      avg_temperature_c REAL,
      humidity_pct REAL,
      UNIQUE(branch_id, month)
    );

    CREATE TABLE IF NOT EXISTS operational_records (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      working_days INTEGER,
      holiday_count INTEGER,
      operating_hours REAL,
      UNIQUE(branch_id, month)
    );

    CREATE TABLE IF NOT EXISTS budgets (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      branch_id TEXT REFERENCES branches(id) ON DELETE CASCADE,
      period_type TEXT NOT NULL CHECK(period_type IN ('monthly','quarterly','annual')),
      period_label TEXT NOT NULL,
      allocated_amount REAL NOT NULL,
      alert_threshold_pct REAL NOT NULL DEFAULT 80,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ml_models (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      branch_id TEXT REFERENCES branches(id) ON DELETE CASCADE,
      model_name TEXT NOT NULL,
      model_version TEXT NOT NULL,
      algorithm TEXT NOT NULL,
      parameters_json TEXT,
      feature_importance_json TEXT,
      training_samples INTEGER NOT NULL,
      training_duration_ms INTEGER NOT NULL,
      inference_duration_ms INTEGER NOT NULL,
      is_best INTEGER NOT NULL DEFAULT 0,
      trained_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_evaluations (
      id TEXT PRIMARY KEY,
      model_id TEXT NOT NULL REFERENCES ml_models(id) ON DELETE CASCADE,
      horizon INTEGER NOT NULL DEFAULT 1,
      mae REAL,
      rmse REAL,
      mape REAL,
      wape REAL,
      pi_coverage_pct REAL,
      validation_points_json TEXT,
      evaluated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS forecasts (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      branch_id TEXT REFERENCES branches(id) ON DELETE CASCADE,
      model_id TEXT NOT NULL REFERENCES ml_models(id) ON DELETE CASCADE,
      horizon_months INTEGER NOT NULL,
      tariff_assumption_json TEXT,
      uncertainty_warning TEXT,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS forecast_values (
      id TEXT PRIMARY KEY,
      forecast_id TEXT NOT NULL REFERENCES forecasts(id) ON DELETE CASCADE,
      forecast_month TEXT NOT NULL,
      horizon_step INTEGER NOT NULL,
      predicted_kwh REAL NOT NULL,
      lower_kwh REAL NOT NULL,
      upper_kwh REAL NOT NULL,
      estimated_cost_inr REAL NOT NULL,
      lower_cost_inr REAL NOT NULL,
      upper_cost_inr REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS anomalies (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      billing_month TEXT NOT NULL,
      anomaly_type TEXT NOT NULL,
      detector TEXT NOT NULL,
      expected_kwh REAL,
      actual_kwh REAL,
      expected_cost REAL,
      actual_cost REAL,
      deviation_pct REAL,
      anomaly_score REAL,
      severity TEXT NOT NULL CHECK(severity IN ('critical','high','medium','low')),
      evidence TEXT NOT NULL,
      recommended_action TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','investigating','confirmed','false_positive','resolved')),
      detected_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('user','assistant')),
      content TEXT NOT NULL,
      tool_calls_json TEXT,
      sources_json TEXT,
      chart_spec_json TEXT,
      feedback TEXT CHECK(feedback IN ('up','down')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      link_path TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      business_id TEXT,
      user_id TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS llm_usage_logs (
      id TEXT PRIMARY KEY,
      business_id TEXT,
      user_id TEXT,
      task_type TEXT NOT NULL,
      model_name TEXT NOT NULL,
      input_tokens INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      latency_ms INTEGER NOT NULL,
      estimated_cost_usd REAL DEFAULT 0,
      structured_valid INTEGER DEFAULT 1,
      success INTEGER NOT NULL DEFAULT 1,
      error_message TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS evaluation_samples (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      bill_id TEXT REFERENCES electricity_bills(id) ON DELETE SET NULL,
      sample_name TEXT NOT NULL,
      provider_ground_truth TEXT NOT NULL,
      ground_truth_json TEXT NOT NULL,
      is_holdout INTEGER NOT NULL DEFAULT 1,
      is_synthetic INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bills_business_month ON electricity_bills(business_id, billing_month);
    CREATE INDEX IF NOT EXISTS idx_bills_branch ON electricity_bills(branch_id);
    CREATE INDEX IF NOT EXISTS idx_consumption_branch_month ON consumption_records(branch_id, billing_month);
    CREATE INDEX IF NOT EXISTS idx_anomalies_business_status ON anomalies(business_id, status);
    CREATE INDEX IF NOT EXISTS idx_issues_bill ON validation_issues(bill_id);
    CREATE INDEX IF NOT EXISTS idx_docs_checksum ON documents(checksum_sha256);
    CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id);
  `);
}

export function logAudit(params: {
  businessId?: string | null;
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
}): void {
  db.prepare(`
    INSERT INTO audit_logs (id, business_id, user_id, action, entity_type, entity_id, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    uid(),
    params.businessId ?? null,
    params.userId ?? null,
    params.action,
    params.entityType,
    params.entityId ?? null,
    params.details ? JSON.stringify(params.details) : null,
    nowIso()
  );
}
