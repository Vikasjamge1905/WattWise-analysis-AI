import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { db, initializeSchema, nowIso, uid, UPLOAD_DIR } from './db.ts';
import { hashPassword } from './services/security.ts';
import { calculateTariffCost } from './services/tariffService.ts';
import { validateBill } from './services/validationService.ts';
import { detectAnomalies } from './services/anomalyService.ts';
import { trainAndEvaluateModels } from './services/forecastService.ts';

function generateSamplePdf(filePath: string, lines: string[]): string {
  return filePath;
}

function writeSyntheticBillPdf(filePath: string, data: {
  provider: string;
  consumerName: string;
  consumerNo: string;
  meterNo: string;
  billNo: string;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  prevReading: number;
  currReading: number;
  units: number;
  energyCharges: number;
  fixedCharges: number;
  fac: number;
  duty: number;
  taxes: number;
  totalPayable: number;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);
    doc.fontSize(18).fillColor('#065F46').text(data.provider, { align: 'left' });
    doc.fontSize(10).fillColor('#64748B').text('SYNTHETIC SAMPLE ELECTRICITY BILL — FOR DEMONSTRATION ONLY');
    doc.moveDown(1);
    doc.fontSize(11).fillColor('#0F172A');
    doc.text(`Consumer Name: ${data.consumerName}`);
    doc.text(`Consumer Number: ${data.consumerNo}`);
    doc.text(`Meter Number: ${data.meterNo}`);
    doc.text(`Bill Number: ${data.billNo}`);
    doc.text(`Billing Period: ${data.periodStart} to ${data.periodEnd}`);
    doc.text(`Due Date: ${data.dueDate}`);
    doc.moveDown(1);
    doc.fontSize(12).fillColor('#065F46').text('Meter Reading Summary');
    doc.fontSize(11).fillColor('#0F172A');
    doc.text(`Previous Reading: ${data.prevReading}`);
    doc.text(`Current Reading: ${data.currReading}`);
    doc.text(`Multiplying Factor: 1.0`);
    doc.text(`Units Consumed: ${data.units} kWh`);
    doc.moveDown(1);
    doc.fontSize(12).fillColor('#065F46').text('Charges Breakdown (INR)');
    doc.fontSize(11).fillColor('#0F172A');
    doc.text(`Energy Charges: Rs. ${data.energyCharges.toFixed(2)}`);
    doc.text(`Fixed Charges: Rs. ${data.fixedCharges.toFixed(2)}`);
    doc.text(`Fuel Adjustment Charges (FAC): Rs. ${data.fac.toFixed(2)}`);
    doc.text(`Electricity Duty: Rs. ${data.duty.toFixed(2)}`);
    doc.text(`Taxes: Rs. ${data.taxes.toFixed(2)}`);
    doc.moveDown(0.5);
    doc.fontSize(13).fillColor('#065F46').text(`Total Payable Amount: Rs. ${data.totalPayable.toFixed(2)}`);
    doc.end();
    stream.on('finish', () => resolve());
    stream.on('error', reject);
  });
}

function addMonth(ym: string, offset: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function seedDatabaseIfEmpty(): Promise<void> {
  initializeSchema();
  const existing = db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number };
  if (existing.c > 0) return;

  const rng = seededRandom(2026);
  const now = nowIso();

  // 1. Seed Users (clearly marked demo accounts)
  const adminId = uid();
  const managerId = uid();
  const viewerId = uid();
  const demoPassHash = hashPassword('WattWise@Demo2026');

  const insertUser = db.prepare(`
    INSERT INTO users (id, email, full_name, password_hash, role, is_demo, avatar_initials, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
  `);
  insertUser.run(adminId, 'admin@wattwise.demo', 'Aarav Mehta', demoPassHash, 'admin', 'AM', now, now);
  insertUser.run(managerId, 'manager@wattwise.demo', 'Priya Nair', demoPassHash, 'energy_manager', 'PN', now, now);
  insertUser.run(viewerId, 'viewer@wattwise.demo', 'Rohan Kulkarni', demoPassHash, 'viewer', 'RK', now, now);

  // 2. Seed 3 Businesses
  const bizRetail = uid();
  const bizBank = uid();
  const bizHosp = uid();
  const insertBiz = db.prepare(`
    INSERT INTO businesses (id, name, industry, gst_number, headquarters_city, currency, is_synthetic, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'INR', 1, ?, ?)
  `);
  insertBiz.run(bizRetail, 'NovaRetail India Pvt. Ltd.', 'Retail Chain', '27AABCN1234F1Z5', 'Mumbai', now, now);
  insertBiz.run(bizBank, 'Meridian Commercial Bank', 'Banking & Finance', '27AABCM5678G1Z2', 'Pune', now, now);
  insertBiz.run(bizHosp, 'Deccan Spice Hospitality', 'Restaurants & Hotels', '36AABCD9012H1Z9', 'Hyderabad', now, now);

  // Memberships for all 3 demo users across businesses
  const insertMem = db.prepare(`
    INSERT INTO business_memberships (id, user_id, business_id, role, created_at) VALUES (?, ?, ?, ?, ?)
  `);
  for (const bId of [bizRetail, bizBank, bizHosp]) {
    insertMem.run(uid(), adminId, bId, 'admin', now);
    insertMem.run(uid(), managerId, bId, 'energy_manager', now);
    insertMem.run(uid(), viewerId, bId, 'viewer', now);
  }

  // 3. Seed Tariffs & Slabs
  const tariffMsedcl = uid();
  const tariffTata = uid();
  const tariffAdani = uid();
  const tariffBest = uid();

  const insertTariff = db.prepare(`
    INSERT INTO tariffs (id, business_id, provider_name, tariff_name, tariff_type, flat_rate_per_kwh, fixed_charge, demand_charge_per_kva, fac_per_kwh, electricity_duty_pct, tax_pct, effective_from, is_active, created_at)
    VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2024-04-01', 1, ?)
  `);
  insertTariff.run(tariffMsedcl, 'MSEDCL', 'LT-II Commercial Slab', 'slab', null, 580, 0, 0.45, 21, 0, now);
  insertTariff.run(tariffTata, 'Tata Power', 'LT-2 Commercial Flat', 'flat', 8.95, 620, 0, 0.35, 16, 0, now);
  insertTariff.run(tariffAdani, 'Adani Electricity', 'LT-2 Commercial Mumbai', 'slab', null, 550, 0, 0.4, 16, 0, now);
  insertTariff.run(tariffBest, 'BEST', 'LT-2 Commercial Slab', 'slab', null, 500, 0, 0.3, 16, 0, now);

  const insertSlab = db.prepare(`
    INSERT INTO tariff_slabs (id, tariff_id, min_units, max_units, rate_per_kwh, slab_order) VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertSlab.run(uid(), tariffMsedcl, 0, 500, 7.65, 1);
  insertSlab.run(uid(), tariffMsedcl, 500, 2000, 9.25, 2);
  insertSlab.run(uid(), tariffMsedcl, 2000, null, 10.65, 3);

  insertSlab.run(uid(), tariffAdani, 0, 500, 7.4, 1);
  insertSlab.run(uid(), tariffAdani, 500, 3000, 8.85, 2);
  insertSlab.run(uid(), tariffAdani, 3000, null, 10.15, 3);

  insertSlab.run(uid(), tariffBest, 0, 1000, 7.85, 1);
  insertSlab.run(uid(), tariffBest, 1000, null, 9.75, 2);

  // 4. Seed 7 Branches & Meters
  const branchDefs = [
    { businessId: bizRetail, name: 'Mumbai Andheri Flagship', code: 'NR-MUM-01', city: 'Mumbai', state: 'Maharashtra', pincode: '400053', type: 'Retail Flagship', sqft: 14500, hours: 13, provider: 'Adani Electricity', consumer: '010293847561', meter: 'AE-00918273', baseKwh: 11800, budget: 145000 },
    { businessId: bizRetail, name: 'Pune Shivajinagar Store', code: 'NR-PUN-02', city: 'Pune', state: 'Maharashtra', pincode: '411005', type: 'Retail Store', sqft: 8200, hours: 12, provider: 'MSEDCL', consumer: '001728394012', meter: 'MS-00482910', baseKwh: 6850, budget: 98000 },
    { businessId: bizRetail, name: 'Mumbai Lower Parel Hub', code: 'NR-MUM-03', city: 'Mumbai', state: 'Maharashtra', pincode: '400013', type: 'Retail Mall Outlet', sqft: 10800, hours: 12, provider: 'BEST', consumer: '005819203847', meter: 'BS-00192837', baseKwh: 9200, budget: 118000 },
    { businessId: bizRetail, name: 'Thane Viviana Outlet', code: 'NR-THN-04', city: 'Thane', state: 'Maharashtra', pincode: '400606', type: 'Retail Store', sqft: 6400, hours: 11.5, provider: 'Tata Power', consumer: '009001827364', meter: 'TP-00772190', baseKwh: 5400, budget: 64000 },
    { businessId: bizBank, name: 'Pune Camp Regional HQ', code: 'MC-PUN-01', city: 'Pune', state: 'Maharashtra', pincode: '411001', type: 'Corporate Bank Branch', sqft: 16200, hours: 10, provider: 'MSEDCL', consumer: '002819384755', meter: 'MS-00881234', baseKwh: 10400, budget: 152000 },
    { businessId: bizBank, name: 'Mumbai BKC Treasury', code: 'MC-MUM-02', city: 'Mumbai', state: 'Maharashtra', pincode: '400051', type: 'Corporate Office', sqft: 19500, hours: 11, provider: 'Tata Power', consumer: '009002384719', meter: 'TP-00334912', baseKwh: 14600, budget: 185000 },
    { businessId: bizHosp, name: 'Hyderabad Banjara Kitchen', code: 'DS-HYD-01', city: 'Hyderabad', state: 'Telangana', pincode: '500034', type: 'Commercial Restaurant', sqft: 7600, hours: 15, provider: 'MSEDCL', consumer: '003948102938', meter: 'TS-00612938', baseKwh: 9800, budget: 132000 },
  ];

  const insertBranch = db.prepare(`
    INSERT INTO branches (id, business_id, name, code, address, city, state, pincode, business_type, floor_area_sqft, operating_hours, electricity_provider, consumer_number, meter_number, monthly_budget, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);
  const insertMeter = db.prepare(`
    INSERT INTO electricity_meters (id, branch_id, meter_number, consumer_number, electricity_provider, sanctioned_load_kw, multiplying_factor, meter_type, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, 'cumulative', 1, ?)
  `);
  const insertConsumption = db.prepare(`
    INSERT INTO consumption_records (id, business_id, branch_id, meter_id, billing_month, billing_days, consumption_kwh, electricity_cost, fixed_charges, tariff_rate, max_demand_kva, source, is_synthetic, created_at)
    VALUES (?, ?, ?, ?, ?, 30, ?, ?, ?, ?, ?, 'synthetic', 1, ?)
  `);
  const insertWeather = db.prepare(`
    INSERT INTO weather_records (id, branch_id, month, avg_temperature_c, humidity_pct) VALUES (?, ?, ?, ?, ?)
  `);
  const insertOp = db.prepare(`
    INSERT INTO operational_records (id, branch_id, month, working_days, holiday_count, operating_hours) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertBudget = db.prepare(`
    INSERT INTO budgets (id, business_id, branch_id, period_type, period_label, allocated_amount, alert_threshold_pct, notes, created_at, updated_at)
    VALUES (?, ?, ?, 'monthly', ?, ?, 80, 'Initial synthetic FY26 monthly budget target', ?, ?)
  `);

  const startMonth = '2023-12';
  const latestMonth = '2026-11';
  const seasonalFactor = [0.89, 0.92, 1.05, 1.18, 1.24, 1.12, 0.97, 0.95, 0.98, 1.04, 0.96, 0.90];
  const avgTemps = [24, 26, 30, 34, 36, 31, 28, 27, 28, 29, 27, 24];
  const branchIds: Array<{ id: string; meterId: string; def: (typeof branchDefs)[0]; lastKwh: number; lastCost: number }> = [];

  for (let bIdx = 0; bIdx < branchDefs.length; bIdx++) {
    const def = branchDefs[bIdx];
    const brId = uid();
    const meterId = uid();
    insertBranch.run(
      brId, def.businessId, def.name, def.code,
      `Plot ${12 + bIdx * 7}, Commercial Sector, ${def.city}`,
      def.city, def.state, def.pincode, def.type, def.sqft, def.hours,
      def.provider, def.consumer, def.meter, def.budget, now, now
    );
    insertMeter.run(meterId, brId, def.meter, def.consumer, def.provider, Math.round(def.baseKwh / 160), now);
    insertBudget.run(uid(), def.businessId, brId, latestMonth, def.budget, now, now);

    let lastKwh = 0;
    let lastCost = 0;
    for (let mOffset = 0; mOffset < 36; mOffset++) {
      const ym = addMonth(startMonth, mOffset);
      const mIdx = Number(ym.split('-')[1]) - 1;
      const growth = 1 + mOffset * 0.0045;
      const noise = 0.95 + rng() * 0.1;
      let kwh = Math.round(def.baseKwh * seasonalFactor[mIdx] * growth * noise);

      // Inject realistic anomalies into specific recent months
      if (bIdx === 0 && ym === '2026-09') kwh = Math.round(kwh * 1.48); // HVAC spike anomaly
      if (bIdx === 1 && ym === '2026-10') kwh = Math.round(kwh * 1.42); // Spike anomaly
      if (bIdx === 2 && ym === '2026-07') kwh = Math.round(kwh * 0.62); // Unusual drop anomaly
      if (bIdx === 4 && ym === '2026-08') kwh = Math.round(kwh * 1.51); // Bank HQ spike

      const tariffCalc = calculateTariffCost({ providerName: def.provider, unitsKwh: kwh });
      const cost = Math.round(tariffCalc.total_estimated_cost);
      const effRate = kwh > 0 ? Math.round((cost / kwh) * 100) / 100 : 9;
      insertConsumption.run(uid(), def.businessId, brId, meterId, ym, kwh, cost, tariffCalc.fixed_charges, effRate, Math.round(kwh / 185), now);
      insertWeather.run(uid(), brId, ym, avgTemps[mIdx] + Math.round((rng() - 0.5) * 2), 55 + Math.round(rng() * 25));
      insertOp.run(uid(), brId, ym, 26 + Math.round(rng() * 2), 1 + Math.round(rng() * 2), def.hours);
      lastKwh = kwh;
      lastCost = cost;
    }

    branchIds.push({ id: brId, meterId, def, lastKwh, lastCost });
  }

  // 5. Seed Representative Bills (including clean approved bills + intentional quality issues)
  const insertDoc = db.prepare(`
    INSERT INTO documents (id, business_id, branch_id, uploaded_by, file_name, storage_path, mime_type, file_size_bytes, page_count, checksum_sha256, is_duplicate, duplicate_of_id, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'application/pdf', ?, 1, ?, ?, ?, 'processed', ?)
  `);
  const insertBill = db.prepare(`
    INSERT INTO electricity_bills (
      id, business_id, branch_id, meter_id, document_id, bill_code,
      consumer_name, consumer_number, electricity_provider, meter_number, bill_number, account_number,
      billing_address, billing_period_start, billing_period_end, billing_month, bill_generation_date, due_date,
      previous_reading, current_reading, multiplying_factor, units_consumed_kwh,
      sanctioned_load_kw, max_demand_kva, power_factor,
      energy_charges, fixed_charges, demand_charges, fuel_adjustment_charges, electricity_duty, taxes,
      previous_outstanding, adjustments, late_payment_charges, current_bill_amount, total_payable_amount,
      extraction_status, validation_status, payment_status, approval_status,
      is_archived, is_synthetic, ocr_confidence, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 0.97, ?, ?, 0, ?, ?, ?, 0, 0, 0, ?, ?, 'completed', 'pending', ?, ?, 0, 1, ?, ?, ?, ?)
  `);
  const insertExtraction = db.prepare(`
    INSERT INTO ocr_extractions (id, document_id, bill_id, engine, raw_text, structured_json, confidence, processing_time_ms, estimated_cost_usd, created_at)
    VALUES (?, ?, ?, 'Synthetic Ground Truth Seed', ?, ?, ?, 410, 0.0008, ?)
  `);
  const insertEval = db.prepare(`
    INSERT INTO evaluation_samples (id, business_id, bill_id, sample_name, provider_ground_truth, ground_truth_json, is_holdout, is_synthetic, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)
  `);

  let billSeq = 1001;
  let firstDocId: string | null = null;
  let firstChecksum = '';

  const recentMonths = ['2026-08', '2026-09', '2026-10', '2026-11'];
  for (const br of branchIds) {
    let runningReading = 124500;
    for (let i = 0; i < recentMonths.length; i++) {
      const ym = recentMonths[i];
      const rec = db
        .prepare(`SELECT consumption_kwh, electricity_cost FROM consumption_records WHERE branch_id = ? AND billing_month = ?`)
        .get(br.id, ym) as { consumption_kwh: number; electricity_cost: number };

      const tc = calculateTariffCost({ providerName: br.def.provider, unitsKwh: rec.consumption_kwh });
      const billId = uid();
      const docId = uid();
      const billCode = `WW-${billSeq++}`;
      const prevRead = runningReading;
      let currRead = prevRead + Math.round(rec.consumption_kwh);
      runningReading = currRead;

      const fileName = `${billCode}_${br.def.code}_${ym}.pdf`;
      const filePath = path.join(UPLOAD_DIR, fileName);
      await writeSyntheticBillPdf(filePath, {
        provider: br.def.provider,
        consumerName: br.def.name,
        consumerNo: br.def.consumer,
        meterNo: br.def.meter,
        billNo: `INV-${ym.replace('-', '')}-${billSeq}`,
        periodStart: `${ym}-01`,
        periodEnd: `${ym}-28`,
        dueDate: `${addMonth(ym, 1)}-15`,
        prevReading: prevRead,
        currReading: currRead,
        units: Math.round(rec.consumption_kwh),
        energyCharges: tc.energy_charges,
        fixedCharges: tc.fixed_charges,
        fac: tc.fuel_adjustment_charges,
        duty: tc.electricity_duty,
        taxes: tc.taxes,
        totalPayable: tc.total_estimated_cost,
      });

      const fileBuf = fs.readFileSync(filePath);
      const checksum = crypto.createHash('sha256').update(fileBuf).digest('hex');
      if (!firstDocId) {
        firstDocId = docId;
        firstChecksum = checksum;
      }

      insertDoc.run(docId, br.def.businessId, br.id, adminId, fileName, filePath, fileBuf.length, checksum, 0, null, now);

      // Inject 1 intentional meter mismatch & 1 component mismatch for Quality Check demonstration
      let billedUnits = Math.round(rec.consumption_kwh);
      let currentAmt = tc.total_estimated_cost;
      let ocrConf = 0.94 + Math.round(rng() * 5) / 100;
      let approvalStatus = 'approved';
      let paymentStatus = i < 3 ? 'paid' : 'unpaid';

      if (br.def.code === 'NR-PUN-02' && ym === '2026-11') {
        billedUnits = Math.round(rec.consumption_kwh + 420); // Deliberate unit calc mismatch
        approvalStatus = 'pending_review';
        ocrConf = 0.76;
      } else if (br.def.code === 'NR-THN-04' && ym === '2026-11') {
        currentAmt = Math.round(tc.total_estimated_cost + 4850); // Deliberate component sum mismatch
        approvalStatus = 'pending_review';
      }

      const billJson = {
        consumer_number: br.def.consumer,
        meter_number: br.def.meter,
        electricity_provider: br.def.provider,
        bill_generation_date: `${ym}-29`,
        due_date: `${addMonth(ym, 1)}-15`,
        units_consumed_kwh: billedUnits,
        total_payable_amount: currentAmt,
      };

      insertBill.run(
        billId, br.def.businessId, br.id, br.meterId, docId, billCode,
        br.def.name, br.def.consumer, br.def.provider, br.def.meter,
        `INV-${ym.replace('-', '')}-${billSeq}`, `ACC-${br.def.code}`,
        `Plot 12, ${br.def.city}, ${br.def.state}`, `${ym}-01`, `${ym}-28`, ym,
        `${ym}-29`, `${addMonth(ym, 1)}-15`,
        prevRead, currRead, billedUnits,
        Math.round(br.def.baseKwh / 160), Math.round(rec.consumption_kwh / 185),
        tc.energy_charges, tc.fixed_charges, tc.fuel_adjustment_charges, tc.electricity_duty, tc.taxes,
        currentAmt, currentAmt, paymentStatus, approvalStatus,
        ocrConf, 'Synthetic demo bill generated for platform testing', now, now
      );

      insertExtraction.run(uid(), docId, billId, `Provider: ${br.def.provider}\nConsumer No: ${br.def.consumer}\nUnits: ${billedUnits} kWh\nTotal: INR ${currentAmt}`, JSON.stringify(billJson), ocrConf, now);

      // Run real deterministic validator
      validateBill({
        id: billId,
        business_id: br.def.businessId,
        branch_id: br.id,
        document_id: docId,
        consumer_number: br.def.consumer,
        electricity_provider: br.def.provider,
        bill_generation_date: `${ym}-29`,
        due_date: `${addMonth(ym, 1)}-15`,
        previous_reading: prevRead,
        current_reading: currRead,
        multiplying_factor: 1,
        units_consumed_kwh: billedUnits,
        energy_charges: tc.energy_charges,
        fixed_charges: tc.fixed_charges,
        fuel_adjustment_charges: tc.fuel_adjustment_charges,
        electricity_duty: tc.electricity_duty,
        taxes: tc.taxes,
        current_bill_amount: currentAmt,
        total_payable_amount: currentAmt,
        ocr_confidence: ocrConf,
      });

      if (i === recentMonths.length - 1) {
        insertEval.run(uid(), br.def.businessId, billId, `${br.def.code} ${ym} Holdout`, br.def.provider, JSON.stringify({
          consumer_number: br.def.consumer,
          meter_number: br.def.meter,
          electricity_provider: br.def.provider,
          bill_generation_date: `${ym}-29`,
          due_date: `${addMonth(ym, 1)}-15`,
          units_consumed_kwh: Math.round(rec.consumption_kwh),
          total_payable_amount: tc.total_estimated_cost,
        }), now);
      }
    }
  }

  // Inject one explicit duplicate bill case for NovaRetail
  if (firstDocId && branchIds[0]) {
    const dupDocId = uid();
    const dupBillId = uid();
    const dupCode = `WW-${billSeq++}`;
    const origDocRow = db.prepare(`SELECT storage_path, file_size_bytes FROM documents WHERE id = ?`).get(firstDocId) as { storage_path: string; file_size_bytes: number };
    const dupPath = path.join(UPLOAD_DIR, `${branchIds[0].def.code}_dup.pdf`);
    if (origDocRow?.storage_path && fs.existsSync(origDocRow.storage_path)) {
      fs.copyFileSync(origDocRow.storage_path, dupPath);
    }
    insertDoc.run(dupDocId, branchIds[0].def.businessId, branchIds[0].id, adminId, 'duplicate_andheri_2026_11.pdf', dupPath, origDocRow?.file_size_bytes || 24500, firstChecksum, 1, firstDocId, now);
    insertBill.run(
      dupBillId, branchIds[0].def.businessId, branchIds[0].id, branchIds[0].meterId, dupDocId, dupCode,
      branchIds[0].def.name, branchIds[0].def.consumer, branchIds[0].def.provider, branchIds[0].def.meter,
      `DUP-${billSeq}`, `ACC-${branchIds[0].def.code}`,
      `Mumbai, Maharashtra`, '2026-11-01', '2026-11-28', '2026-11', '2026-11-29', '2026-12-15',
      150000, 162100, 12100, 75, 68, 108000, 550, 4800, 18100, 0,
      131450, 131450, 'unpaid', 'pending_review', 0.96, 'Deliberately seeded duplicate upload for QA testing', now, now
    );
    validateBill({
      id: dupBillId,
      business_id: branchIds[0].def.businessId,
      branch_id: branchIds[0].id,
      document_id: dupDocId,
      consumer_number: branchIds[0].def.consumer,
      electricity_provider: branchIds[0].def.provider,
      bill_generation_date: '2026-11-29',
      due_date: '2026-12-15',
      previous_reading: 150000,
      current_reading: 162100,
      multiplying_factor: 1,
      units_consumed_kwh: 12100,
      total_payable_amount: 131450,
      current_bill_amount: 131450,
      ocr_confidence: 0.96,
    });
  }

  // 6. Seed notifications
  const insertNotif = db.prepare(`
    INSERT INTO notifications (id, business_id, user_id, title, message, severity, link_path, is_read, created_at)
    VALUES (?, ?, NULL, ?, ?, ?, ?, 0, ?)
  `);
  insertNotif.run(uid(), bizRetail, 'Duplicate bill flagged', 'Bill upload matches an existing SHA-256 checksum for Mumbai Andheri Flagship.', 'critical', '/quality-check', now);
  insertNotif.run(uid(), bizRetail, 'Meter reading discrepancy', 'Pune Shivajinagar Store Nov 2026 units exceed (Curr − Prev) × MF by 420 kWh.', 'warning', '/quality-check', now);
  insertNotif.run(uid(), bizRetail, 'Upcoming bill due date', 'Mumbai Andheri Flagship bill WW-1004 is due on 15 Dec 2026.', 'info', '/bills', now);
  insertNotif.run(uid(), bizBank, 'Consumption spike detected', 'Pune Camp Regional HQ recorded a +51% surge in Aug 2026.', 'warning', '/anomalies', now);

  // 7. Run REAL Anomaly Detection & REAL ML Forecasting across businesses
  for (const bId of [bizRetail, bizBank, bizHosp]) {
    detectAnomalies({ businessId: bId });
    trainAndEvaluateModels({ businessId: bId, horizonMonths: 6, userId: adminId });
  }
}

// Allow direct invocation
if (import.meta.url === `file://${process.argv[1]}`) {
  seedDatabaseIfEmpty().then(() => {
    console.log('WattWise AI seed completed.');
    process.exit(0);
  });
}
