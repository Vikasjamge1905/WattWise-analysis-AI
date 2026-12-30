export type UserRole = 'admin' | 'energy_manager' | 'viewer';

export interface User {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_demo: boolean;
  avatar_initials: string;
  business_ids: string[];
}

export interface Business {
  id: string;
  name: string;
  industry: string;
  gst_number?: string | null;
  headquarters_city?: string | null;
  currency: string;
  is_synthetic: number;
  branch_count?: number;
}

export interface Branch {
  id: string;
  business_id: string;
  name: string;
  code: string;
  address?: string | null;
  city: string;
  state: string;
  pincode?: string | null;
  business_type: string;
  floor_area_sqft?: number | null;
  operating_hours: number;
  electricity_provider: string;
  consumer_number?: string | null;
  meter_number?: string | null;
  monthly_budget: number;
  is_active: number;
  total_kwh?: number;
  total_cost?: number;
  bill_count?: number;
}

export interface Bill {
  id: string;
  business_id: string;
  branch_id: string;
  branch_name?: string;
  branch_code?: string;
  bill_code: string;
  consumer_name?: string | null;
  consumer_number?: string | null;
  electricity_provider?: string | null;
  meter_number?: string | null;
  bill_number?: string | null;
  billing_period_start?: string | null;
  billing_period_end?: string | null;
  billing_month?: string | null;
  bill_generation_date?: string | null;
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
  current_bill_amount?: number | null;
  total_payable_amount?: number | null;
  extraction_status: string;
  validation_status: string;
  payment_status: string;
  approval_status: string;
  ocr_confidence?: number | null;
  is_duplicate?: number;
  is_synthetic?: number;
  open_issue_count?: number;
  file_name?: string;
  mime_type?: string;
  notes?: string | null;
  issues?: ValidationIssue[];
  corrections?: Array<{
    id: string;
    field_name: string;
    old_value: string | null;
    new_value: string | null;
    corrected_by_name?: string;
    reason?: string;
    created_at: string;
  }>;
  extraction?: { raw_text?: string; engine?: string; confidence?: number; processing_time_ms?: number };
}

export interface ValidationIssue {
  id: string;
  bill_id: string;
  bill_code?: string;
  billing_month?: string;
  branch_name?: string;
  electricity_provider?: string;
  rule_code: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  description: string;
  extracted_value: string | null;
  expected_value: string | null;
  source_reference: string;
  suggested_correction: string;
  review_status: 'open' | 'approved' | 'rejected' | 'resolved';
  created_at: string;
}

export interface DashboardSummary {
  business_name: string;
  is_synthetic_demo: boolean;
  latest_month: string;
  total_consumption_kwh: number;
  consumption_change_pct: number;
  total_cost_inr: number;
  cost_change_pct: number;
  sparkline_kwh: Array<{ month: string; value: number }>;
  sparkline_cost: Array<{ month: string; value: number }>;
  predicted_next_month: {
    month: string;
    kwh: number;
    amount_inr: number;
    lower_inr: number;
    upper_inr: number;
    model_name: string;
  } | null;
  monthly_budget_inr: number;
  latest_month_cost_inr: number;
  budget_utilization_pct: number;
  remaining_budget_inr: number;
  active_anomalies: number;
  anomaly_breakdown: Record<string, number>;
  bills_approved: number;
  bills_awaiting_review: number;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  severity: string;
  link_path?: string;
  is_read: number;
  created_at: string;
}
