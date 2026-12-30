import * as XLSX from 'xlsx';
import PDFDocument from 'pdfkit';
import { db } from '../db.ts';

function getReportRows(businessId: string, branchId?: string | null) {
  return db
    .prepare(
      `SELECT b.bill_code, br.name as branch_name, br.city, b.consumer_number, b.electricity_provider,
              b.billing_month, b.units_consumed_kwh, b.energy_charges, b.fixed_charges,
              b.fuel_adjustment_charges, b.electricity_duty, b.taxes, b.total_payable_amount,
              b.due_date, b.validation_status, b.approval_status, b.payment_status
       FROM electricity_bills b
       JOIN branches br ON br.id = b.branch_id
       WHERE b.business_id = ? AND b.is_archived = 0 AND (? IS NULL OR b.branch_id = ?)
       ORDER BY b.billing_month DESC, br.name ASC`
    )
    .all(businessId, branchId ?? null, branchId ?? null) as Array<Record<string, unknown>>;
}

function escapeCsv(val: unknown): string {
  const s = val == null ? '' : String(val);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildCsvReport(businessId: string, branchId?: string | null): string {
  const rows = getReportRows(businessId, branchId);
  const headers = [
    'Bill ID', 'Branch', 'City', 'Consumer Number', 'Provider', 'Billing Month',
    'Units (kWh)', 'Energy Charges (INR)', 'Fixed Charges (INR)', 'FAC (INR)',
    'Duty (INR)', 'Taxes (INR)', 'Total Payable (INR)', 'Due Date',
    'Validation Status', 'Approval Status', 'Payment Status',
  ];
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push([
      r.bill_code, r.branch_name, r.city, r.consumer_number, r.electricity_provider,
      r.billing_month, r.units_consumed_kwh, r.energy_charges, r.fixed_charges,
      r.fuel_adjustment_charges, r.electricity_duty, r.taxes, r.total_payable_amount,
      r.due_date, r.validation_status, r.approval_status, r.payment_status,
    ].map(escapeCsv).join(','));
  }
  return lines.join('\n');
}

export function buildExcelReport(businessId: string, branchId?: string | null): Buffer {
  const rows = getReportRows(businessId, branchId);
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Electricity Bills');

  const monthly = db
    .prepare(
      `SELECT c.billing_month, br.name as branch_name, c.consumption_kwh, c.electricity_cost, c.tariff_rate
       FROM consumption_records c
       JOIN branches br ON br.id = c.branch_id
       WHERE c.business_id = ? AND (? IS NULL OR c.branch_id = ?)
       ORDER BY c.billing_month DESC`
    )
    .all(businessId, branchId ?? null, branchId ?? null) as Array<Record<string, unknown>>;
  const ws2 = XLSX.utils.json_to_sheet(monthly);
  XLSX.utils.book_append_sheet(wb, ws2, 'Historical Consumption');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function buildPdfReport(businessId: string, branchId?: string | null): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const biz = db.prepare(`SELECT name, industry, is_synthetic FROM businesses WHERE id = ?`).get(businessId) as
      | { name: string; industry: string; is_synthetic: number }
      | undefined;
    const rows = getReportRows(businessId, branchId);
    const totalKwh = rows.reduce((s, r) => s + Number(r.units_consumed_kwh || 0), 0);
    const totalCost = rows.reduce((s, r) => s + Number(r.total_payable_amount || 0), 0);

    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(20).fillColor('#065F46').text('WattWise AI — Energy Report');
    doc.fontSize(10).fillColor('#64748B').text(`${biz?.name || 'Business'} · ${biz?.industry || ''} · Generated ${new Date().toISOString().slice(0, 10)}`);
    if (biz?.is_synthetic) {
      doc.fontSize(9).fillColor('#D97706').text('Notice: Contains Synthetic Demo Data for demonstration purposes.');
    }
    doc.moveDown(1);

    doc.fontSize(12).fillColor('#0F172A').text(`Total Bills Included: ${rows.length}`);
    doc.text(`Total Consumption: ${Math.round(totalKwh).toLocaleString('en-IN')} kWh`);
    doc.text(`Total Billed Amount: INR ${Math.round(totalCost).toLocaleString('en-IN')}`);
    doc.moveDown(1);

    doc.fontSize(11).fillColor('#065F46').text('Recent Electricity Bills');
    doc.moveDown(0.3);
    doc.fontSize(9).fillColor('#0F172A');
    for (const r of rows.slice(0, 30)) {
      doc.text(
        `${r.bill_code}  |  ${r.billing_month}  |  ${String(r.branch_name).slice(0, 22)}  |  ${Number(r.units_consumed_kwh || 0).toLocaleString('en-IN')} kWh  |  INR ${Math.round(Number(r.total_payable_amount || 0)).toLocaleString('en-IN')}  |  ${r.validation_status}`
      );
    }
    doc.end();
  });
}
