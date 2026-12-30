import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { Router } from 'express';
import { z } from 'zod';
import { db, logAudit, nowIso, uid, UPLOAD_DIR } from '../db.ts';
import { assertBusinessAccess, requireAuth, requireRoles, type AuthedRequest } from '../services/security.ts';
import { extractBillWithGemini } from '../services/geminiExtractor.ts';
import { validateBill } from '../services/validationService.ts';

export const billsAndQualityRouter = Router();

const ALLOWED_MIME = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'text/csv', 'application/vnd.ms-excel']);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10) || '.bin';
    cb(null, `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME.has(file.mimetype) || /\.(pdf|jpe?g|png|csv)$/i.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type. Upload PDF, JPG, PNG, or CSV.'));
    }
  },
});

function updateJob(jobId: string, stepIndex: number, stepLabel: string, status: string, errorMessage?: string | null) {
  const pct = Math.min(100, Math.round((stepIndex / 8) * 100));
  db.prepare(`
    UPDATE processing_jobs SET status=?, current_step=?, step_index=?, progress_pct=?, error_message=?, updated_at=? WHERE id=?
  `).run(status, stepLabel, stepIndex, pct, errorMessage ?? null, nowIso(), jobId);
}

async function processUploadedBillDocument(params: {
  jobId: string;
  docId: string;
  billId: string;
  businessId: string;
  branchId: string;
  filePath: string;
  mimeType: string;
  providerHint?: string;
  userId: string;
}) {
  try {
    updateJob(params.jobId, 2, 'Preprocessing document', 'processing');
    updateJob(params.jobId, 3, 'Extracting text & layout with Gemini Document AI', 'processing');
    updateJob(params.jobId, 4, 'Identifying electricity provider', 'processing');
    updateJob(params.jobId, 5, 'Extracting structured fields', 'processing');

    const { payload, latencyMs, model } = await extractBillWithGemini({
      filePath: params.filePath,
      mimeType: params.mimeType,
      businessId: params.businessId,
      userId: params.userId,
    });

    updateJob(params.jobId, 6, 'Validating extracted values', 'processing');
    const now = nowIso();
    const billingMonth =
      payload.billing_period_end?.slice(0, 7) ||
      payload.bill_generation_date?.slice(0, 7) ||
      payload.billing_period_start?.slice(0, 7) ||
      null;

    const provider = payload.electricity_provider || params.providerHint || null;
    const confidence = payload.confidence ?? 0.88;

    db.prepare(`
      UPDATE electricity_bills SET
        consumer_name=?, consumer_number=?, electricity_provider=?, meter_number=?,
        bill_number=?, account_number=?, billing_address=?, billing_period_start=?,
        billing_period_end=?, billing_month=?, bill_generation_date=?, due_date=?,
        previous_reading=?, current_reading=?, multiplying_factor=?, units_consumed_kwh=?,
        sanctioned_load_kw=?, max_demand_kva=?, power_factor=?,
        energy_charges=?, fixed_charges=?, demand_charges=?, fuel_adjustment_charges=?,
        electricity_duty=?, taxes=?, previous_outstanding=?, adjustments=?, late_payment_charges=?,
        current_bill_amount=?, total_payable_amount=?,
        extraction_status='completed', ocr_confidence=?, updated_at=?
      WHERE id=?
    `).run(
      payload.consumer_name ?? null,
      payload.consumer_number ?? null,
      provider,
      payload.meter_number ?? null,
      payload.bill_number ?? null,
      payload.account_number ?? null,
      payload.billing_address ?? null,
      payload.billing_period_start ?? null,
      payload.billing_period_end ?? null,
      billingMonth,
      payload.bill_generation_date ?? null,
      payload.due_date ?? null,
      payload.previous_reading ?? null,
      payload.current_reading ?? null,
      payload.multiplying_factor ?? 1,
      payload.units_consumed_kwh ?? null,
      payload.sanctioned_load_kw ?? null,
      payload.max_demand_kva ?? null,
      payload.power_factor ?? null,
      payload.energy_charges ?? 0,
      payload.fixed_charges ?? 0,
      payload.demand_charges ?? 0,
      payload.fuel_adjustment_charges ?? 0,
      payload.electricity_duty ?? 0,
      payload.taxes ?? 0,
      payload.previous_outstanding ?? 0,
      payload.adjustments ?? 0,
      payload.late_payment_charges ?? 0,
      payload.current_bill_amount ?? payload.total_payable_amount ?? null,
      payload.total_payable_amount ?? null,
      confidence,
      now,
      params.billId
    );

    const extractionId = uid();
    db.prepare(`
      INSERT INTO ocr_extractions (id, document_id, bill_id, engine, raw_text, structured_json, confidence, processing_time_ms, estimated_cost_usd, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0.0008, ?)
    `).run(
      extractionId,
      params.docId,
      params.billId,
      `Gemini Document AI (${model})`,
      payload.raw_text_transcript ?? null,
      JSON.stringify(payload),
      confidence,
      latencyMs,
      now
    );

    const insField = db.prepare(`
      INSERT INTO extracted_fields (id, extraction_id, field_name, extracted_value, confidence, source_page, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?)
    `);
    for (const [k, v] of Object.entries(payload)) {
      if (k === 'raw_text_transcript' || k === 'field_confidences' || k === 'confidence') continue;
      insField.run(uid(), extractionId, k, v == null ? null : String(v), confidence, now);
    }

    updateJob(params.jobId, 7, 'Saving validated data', 'processing');
    const savedBill = db.prepare(`SELECT * FROM electricity_bills WHERE id = ?`).get(params.billId) as any;
    validateBill(savedBill, true);
    db.prepare(`UPDATE documents SET status = 'processed' WHERE id = ?`).run(params.docId);

    updateJob(params.jobId, 8, 'Processing completed', 'completed');
  } catch (err: any) {
    const msg = String(err?.message || err);
    db.prepare(`UPDATE electricity_bills SET extraction_status = 'failed', notes = ?, updated_at = ? WHERE id = ?`).run(
      msg, nowIso(), params.billId
    );
    db.prepare(`UPDATE documents SET status = 'failed' WHERE id = ?`).run(params.docId);
    updateJob(params.jobId, 5, 'Extraction failed', 'failed', msg);
  }
}

// --- UPLOAD SINGLE BILL ---
billsAndQualityRouter.post('/bills/upload', requireAuth, requireRoles('admin', 'energy_manager'), upload.single('file'), (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'No file uploaded.' });
    return;
  }
  const businessId = String(req.body.business_id || req.user!.business_ids[0] || '');
  const branchId = String(req.body.branch_id || '');
  const providerHint = req.body.electricity_provider ? String(req.body.electricity_provider) : undefined;

  if (!businessId || !assertBusinessAccess(req.user!, businessId)) {
    fs.unlinkSync(req.file.path);
    res.status(403).json({ error: 'Unauthorized business scope' });
    return;
  }
  if (!branchId) {
    fs.unlinkSync(req.file.path);
    res.status(400).json({ error: 'Branch selection is required.' });
    return;
  }
  const br = db.prepare(`SELECT id, electricity_provider FROM branches WHERE id = ? AND business_id = ?`).get(branchId, businessId) as any;
  if (!br) {
    fs.unlinkSync(req.file.path);
    res.status(404).json({ error: 'Selected branch not found.' });
    return;
  }

  const buf = fs.readFileSync(req.file.path);
  const checksum = crypto.createHash('sha256').update(buf).digest('hex');
  const dupDoc = db
    .prepare(`SELECT id FROM documents WHERE business_id = ? AND checksum_sha256 = ? LIMIT 1`)
    .get(businessId, checksum) as { id: string } | undefined;

  const docId = uid();
  const billId = uid();
  const jobId = uid();
  const now = nowIso();
  const countRow = db.prepare(`SELECT COUNT(*) as c FROM electricity_bills`).get() as { c: number };
  const billCode = `WW-${1001 + countRow.c}`;

  db.prepare(`
    INSERT INTO documents (id, business_id, branch_id, uploaded_by, file_name, storage_path, mime_type, file_size_bytes, page_count, checksum_sha256, is_duplicate, duplicate_of_id, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'processing', ?)
  `).run(
    docId, businessId, branchId, req.user!.id, req.file.originalname, req.file.path,
    req.file.mimetype, req.file.size, checksum, dupDoc ? 1 : 0, dupDoc?.id ?? null, now
  );

  db.prepare(`
    INSERT INTO electricity_bills (id, business_id, branch_id, document_id, bill_code, electricity_provider, extraction_status, validation_status, payment_status, approval_status, is_archived, is_synthetic, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'processing', 'pending', 'unpaid', 'pending_review', 0, 0, ?, ?)
  `).run(billId, businessId, branchId, docId, billCode, providerHint || br.electricity_provider, now, now);

  db.prepare(`
    INSERT INTO processing_jobs (id, document_id, job_type, status, current_step, step_index, total_steps, progress_pct, created_at, updated_at)
    VALUES (?, ?, 'bill_ocr_extraction', 'processing', 'Uploading document', 1, 8, 12, ?, ?)
  `).run(jobId, docId, now, now);

  // Run async extraction pipeline immediately
  void processUploadedBillDocument({
    jobId,
    docId,
    billId,
    businessId,
    branchId,
    filePath: req.file.path,
    mimeType: req.file.mimetype,
    providerHint: providerHint || br.electricity_provider,
    userId: req.user!.id,
  });

  logAudit({ businessId, userId: req.user!.id, action: 'upload_bill', entityType: 'electricity_bill', entityId: billId, details: { file: req.file.originalname, duplicate: Boolean(dupDoc) } });

  res.status(202).json({
    job_id: jobId,
    document_id: docId,
    bill_id: billId,
    bill_code: billCode,
    is_duplicate: Boolean(dupDoc),
    checksum,
  });
});

// --- BULK UPLOAD ---
billsAndQualityRouter.post('/bills/upload-bulk', requireAuth, requireRoles('admin', 'energy_manager'), upload.array('files', 10), (req: AuthedRequest, res) => {
  const files = (req.files as Express.Multer.File[]) || [];
  if (files.length === 0) {
    res.status(400).json({ error: 'No files uploaded.' });
    return;
  }
  const businessId = String(req.body.business_id || req.user!.business_ids[0] || '');
  const branchId = String(req.body.branch_id || '');
  if (!businessId || !assertBusinessAccess(req.user!, businessId) || !branchId) {
    files.forEach((f) => fs.existsSync(f.path) && fs.unlinkSync(f.path));
    res.status(400).json({ error: 'Valid business and branch required.' });
    return;
  }

  const created = files.map((file) => {
    const buf = fs.readFileSync(file.path);
    const checksum = crypto.createHash('sha256').update(buf).digest('hex');
    const dupDoc = db.prepare(`SELECT id FROM documents WHERE business_id = ? AND checksum_sha256 = ? LIMIT 1`).get(businessId, checksum) as { id: string } | undefined;
    const docId = uid();
    const billId = uid();
    const jobId = uid();
    const now = nowIso();
    const countRow = db.prepare(`SELECT COUNT(*) as c FROM electricity_bills`).get() as { c: number };
    const billCode = `WW-${1001 + countRow.c}`;
    db.prepare(`
      INSERT INTO documents (id, business_id, branch_id, uploaded_by, file_name, storage_path, mime_type, file_size_bytes, page_count, checksum_sha256, is_duplicate, duplicate_of_id, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'processing', ?)
    `).run(docId, businessId, branchId, req.user!.id, file.originalname, file.path, file.mimetype, file.size, checksum, dupDoc ? 1 : 0, dupDoc?.id ?? null, now);
    db.prepare(`
      INSERT INTO electricity_bills (id, business_id, branch_id, document_id, bill_code, extraction_status, validation_status, payment_status, approval_status, is_archived, is_synthetic, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'processing', 'pending', 'unpaid', 'pending_review', 0, 0, ?, ?)
    `).run(billId, businessId, branchId, docId, billCode, now, now);
    db.prepare(`
      INSERT INTO processing_jobs (id, document_id, job_type, status, current_step, step_index, total_steps, progress_pct, created_at, updated_at)
      VALUES (?, ?, 'bill_ocr_extraction', 'processing', 'Uploading document', 1, 8, 12, ?, ?)
    `).run(jobId, docId, now, now);

    void processUploadedBillDocument({ jobId, docId, billId, businessId, branchId, filePath: file.path, mimeType: file.mimetype, userId: req.user!.id });
    return { job_id: jobId, document_id: docId, bill_id: billId, bill_code: billCode, file_name: file.originalname, is_duplicate: Boolean(dupDoc) };
  });

  res.status(202).json({ items: created });
});

// --- CSV HISTORICAL IMPORT ---
billsAndQualityRouter.post('/bills/import-csv', requireAuth, requireRoles('admin', 'energy_manager'), upload.single('file'), (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'CSV file is required.' });
    return;
  }
  const businessId = String(req.body.business_id || req.user!.business_ids[0] || '');
  const branchId = String(req.body.branch_id || '');
  if (!businessId || !assertBusinessAccess(req.user!, businessId) || !branchId) {
    fs.unlinkSync(req.file.path);
    res.status(400).json({ error: 'Valid business_id and branch_id are required.' });
    return;
  }

  const content = fs.readFileSync(req.file.path, 'utf8');
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    res.status(400).json({ error: 'CSV must contain a header row and at least one data row.' });
    return;
  }
  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const idxOf = (name: string) => headers.indexOf(name);
  const mIdx = idxOf('billing_month');
  const kIdx = idxOf('consumption_kwh');
  const cIdx = idxOf('electricity_cost');
  if (mIdx === -1 || kIdx === -1 || cIdx === -1) {
    res.status(400).json({ error: 'CSV must include billing_month, consumption_kwh, and electricity_cost columns.' });
    return;
  }

  const upsert = db.prepare(`
    INSERT INTO consumption_records (id, business_id, branch_id, billing_month, billing_days, consumption_kwh, electricity_cost, fixed_charges, tariff_rate, source, is_synthetic, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'csv_import', 0, ?)
    ON CONFLICT(branch_id, billing_month) DO UPDATE SET
      consumption_kwh = excluded.consumption_kwh,
      electricity_cost = excluded.electricity_cost,
      fixed_charges = excluded.fixed_charges,
      tariff_rate = excluded.tariff_rate,
      source = 'csv_import'
  `);
  let imported = 0;
  const now = nowIso();
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    const month = cols[mIdx]?.slice(0, 7);
    const kwh = Number(cols[kIdx]);
    const cost = Number(cols[cIdx]);
    if (!month || !/^\d{4}-\d{2}$/.test(month) || Number.isNaN(kwh) || Number.isNaN(cost)) continue;
    const days = Number(cols[idxOf('billing_days')]) || 30;
    const fixed = Number(cols[idxOf('fixed_charges')]) || 0;
    const rate = Number(cols[idxOf('tariff_rate')]) || (kwh > 0 ? Math.round((cost / kwh) * 100) / 100 : 0);
    upsert.run(uid(), businessId, branchId, month, days, kwh, cost, fixed, rate, now);
    imported++;
  }
  logAudit({ businessId, userId: req.user!.id, action: 'import_csv', entityType: 'consumption_records', entityId: branchId, details: { imported } });
  res.json({ imported_rows: imported, total_rows: lines.length - 1 });
});

// --- JOBS ---
billsAndQualityRouter.get('/jobs/:jobId', requireAuth, (req, res) => {
  const job = db.prepare(`SELECT * FROM processing_jobs WHERE id = ?`).get(req.params.jobId) as any;
  if (!job) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  const bill = db.prepare(`SELECT id, bill_code, extraction_status, validation_status FROM electricity_bills WHERE document_id = ?`).get(job.document_id);
  res.json({ ...job, bill });
});

// --- BILLS LIST (server-side pagination/filter/sort) ---
billsAndQualityRouter.get('/bills', requireAuth, (req: AuthedRequest, res) => {
  const businessId = String(req.query.business_id || req.user!.business_ids[0] || '');
  if (!businessId || !assertBusinessAccess(req.user!, businessId)) {
    res.status(403).json({ error: 'Unauthorized business scope' });
    return;
  }
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.page_size) || 15));
  const search = String(req.query.search || '').trim();
  const branchId = req.query.branch_id ? String(req.query.branch_id) : null;
  const provider = req.query.provider ? String(req.query.provider) : null;
  const validationStatus = req.query.validation_status ? String(req.query.validation_status) : null;
  const paymentStatus = req.query.payment_status ? String(req.query.payment_status) : null;

  const where: string[] = ['b.business_id = ?', 'b.is_archived = 0'];
  const params: unknown[] = [businessId];
  if (branchId) {
    where.push('b.branch_id = ?');
    params.push(branchId);
  }
  if (provider) {
    where.push('b.electricity_provider = ?');
    params.push(provider);
  }
  if (validationStatus) {
    where.push('b.validation_status = ?');
    params.push(validationStatus);
  }
  if (paymentStatus) {
    where.push('b.payment_status = ?');
    params.push(paymentStatus);
  }
  if (search) {
    where.push('(b.bill_code LIKE ? OR b.consumer_number LIKE ? OR br.name LIKE ? OR b.electricity_provider LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like, like);
  }

  const sortColMap: Record<string, string> = {
    billing_month: 'b.billing_month',
    units_consumed_kwh: 'b.units_consumed_kwh',
    total_payable_amount: 'b.total_payable_amount',
    due_date: 'b.due_date',
    created_at: 'b.created_at',
  };
  const sortCol = sortColMap[String(req.query.sort_by || '')] || 'b.billing_month';
  const sortDir = req.query.sort_dir === 'asc' ? 'ASC' : 'DESC';

  const whereSql = where.join(' AND ');
  const totalRow = db
    .prepare(`SELECT COUNT(*) as c FROM electricity_bills b JOIN branches br ON br.id = b.branch_id WHERE ${whereSql}`)
    .get(...(params as any[])) as { c: number };

  const items = db
    .prepare(
      `SELECT b.*, br.name as branch_name, br.code as branch_code, d.file_name, d.is_duplicate,
              (SELECT COUNT(*) FROM validation_issues v WHERE v.bill_id = b.id AND v.review_status = 'open') as open_issue_count
       FROM electricity_bills b
       JOIN branches br ON br.id = b.branch_id
       LEFT JOIN documents d ON d.id = b.document_id
       WHERE ${whereSql}
       ORDER BY ${sortCol} ${sortDir}, b.created_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(...(params as any[]), pageSize, (page - 1) * pageSize);

  res.json({ items, total: totalRow.c, page, page_size: pageSize, total_pages: Math.max(1, Math.ceil(totalRow.c / pageSize)) });
});

billsAndQualityRouter.get('/bills/:id', requireAuth, (req: AuthedRequest, res) => {
  const bill = db
    .prepare(
      `SELECT b.*, br.name as branch_name, br.city as branch_city, d.file_name, d.mime_type, d.checksum_sha256, d.is_duplicate
       FROM electricity_bills b
       JOIN branches br ON br.id = b.branch_id
       LEFT JOIN documents d ON d.id = b.document_id
       WHERE b.id = ?`
    )
    .get(req.params.id) as any;
  if (!bill) {
    res.status(404).json({ error: 'Bill not found' });
    return;
  }
  if (!assertBusinessAccess(req.user!, bill.business_id)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  const issues = db.prepare(`SELECT * FROM validation_issues WHERE bill_id = ? ORDER BY created_at DESC`).all(bill.id);
  const corrections = db
    .prepare(`SELECT c.*, u.full_name as corrected_by_name FROM bill_corrections c LEFT JOIN users u ON u.id = c.corrected_by WHERE c.bill_id = ? ORDER BY c.created_at DESC`)
    .all(bill.id);
  const extraction = db.prepare(`SELECT * FROM ocr_extractions WHERE bill_id = ? ORDER BY created_at DESC LIMIT 1`).get(bill.id);
  res.json({ ...bill, issues, corrections, extraction });
});

billsAndQualityRouter.get('/bills/:id/extraction', requireAuth, (req: AuthedRequest, res) => {
  const bill = db.prepare(`SELECT business_id FROM electricity_bills WHERE id = ?`).get(req.params.id) as any;
  if (!bill || !assertBusinessAccess(req.user!, bill.business_id)) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  const extraction = db.prepare(`SELECT * FROM ocr_extractions WHERE bill_id = ? ORDER BY created_at DESC LIMIT 1`).get(req.params.id) as any;
  if (!extraction) {
    res.json({ extraction: null, fields: [] });
    return;
  }
  const fields = db.prepare(`SELECT * FROM extracted_fields WHERE extraction_id = ?`).all(extraction.id);
  res.json({ extraction, fields });
});

billsAndQualityRouter.get('/bills/:id/document', requireAuth, (req: AuthedRequest, res) => {
  const bill = db
    .prepare(`SELECT b.business_id, d.storage_path, d.mime_type, d.file_name FROM electricity_bills b JOIN documents d ON d.id = b.document_id WHERE b.id = ?`)
    .get(req.params.id) as any;
  if (!bill || !assertBusinessAccess(req.user!, bill.business_id)) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  const resolved = path.resolve(bill.storage_path);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Stored file not available' });
    return;
  }
  res.setHeader('Content-Type', bill.mime_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${path.basename(bill.file_name).replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
  fs.createReadStream(resolved).pipe(res);
});

billsAndQualityRouter.patch('/bills/:id', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const bill = db.prepare(`SELECT * FROM electricity_bills WHERE id = ?`).get(req.params.id) as any;
  if (!bill) {
    res.status(404).json({ error: 'Bill not found' });
    return;
  }
  if (!assertBusinessAccess(req.user!, bill.business_id)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  const editableFields = [
    'consumer_name', 'consumer_number', 'electricity_provider', 'meter_number', 'bill_number',
    'billing_period_start', 'billing_period_end', 'billing_month', 'bill_generation_date', 'due_date',
    'previous_reading', 'current_reading', 'multiplying_factor', 'units_consumed_kwh',
    'energy_charges', 'fixed_charges', 'demand_charges', 'fuel_adjustment_charges',
    'electricity_duty', 'taxes', 'previous_outstanding', 'adjustments', 'late_payment_charges',
    'current_bill_amount', 'total_payable_amount', 'payment_status', 'notes',
  ];
  const updates: string[] = [];
  const vals: unknown[] = [];
  const now = nowIso();
  const insCorr = db.prepare(`INSERT INTO bill_corrections (id, bill_id, field_name, old_value, new_value, corrected_by, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);

  for (const field of editableFields) {
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, field)) {
      const newVal = req.body[field];
      const oldVal = bill[field];
      if (String(oldVal ?? '') !== String(newVal ?? '')) {
        updates.push(`${field} = ?`);
        vals.push(newVal === '' ? null : newVal);
        insCorr.run(uid(), bill.id, field, oldVal == null ? null : String(oldVal), newVal == null ? null : String(newVal), req.user!.id, req.body.reason || 'Manual review correction', now);
      }
    }
  }
  if (updates.length > 0) {
    updates.push('updated_at = ?');
    vals.push(now, bill.id);
    db.prepare(`UPDATE electricity_bills SET ${updates.join(', ')} WHERE id = ?`).run(...(vals as any[]));
  }
  const updated = db.prepare(`SELECT * FROM electricity_bills WHERE id = ?`).get(bill.id) as any;
  validateBill(updated, true);
  res.json(db.prepare(`SELECT * FROM electricity_bills WHERE id = ?`).get(bill.id));
});

billsAndQualityRouter.post('/bills/:id/approve', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const bill = db.prepare(`SELECT * FROM electricity_bills WHERE id = ?`).get(req.params.id) as any;
  if (!bill || !assertBusinessAccess(req.user!, bill.business_id)) {
    res.status(404).json({ error: 'Bill not found' });
    return;
  }
  const now = nowIso();
  db.prepare(`UPDATE electricity_bills SET approval_status = 'approved', validation_status = 'passed', updated_at = ? WHERE id = ?`).run(now, bill.id);
  db.prepare(`UPDATE validation_issues SET review_status = 'resolved', reviewed_by = ?, reviewed_at = ? WHERE bill_id = ? AND review_status = 'open'`).run(req.user!.id, now, bill.id);

  // Sync approved bill into consumption_records (without double counting)
  if (bill.billing_month && bill.units_consumed_kwh != null && bill.total_payable_amount != null) {
    db.prepare(`
      INSERT INTO consumption_records (id, business_id, branch_id, meter_id, source_bill_id, billing_month, billing_days, consumption_kwh, electricity_cost, fixed_charges, tariff_rate, source, is_synthetic, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 30, ?, ?, ?, ?, 'approved_bill', 0, ?)
      ON CONFLICT(branch_id, billing_month) DO UPDATE SET
        consumption_kwh = excluded.consumption_kwh,
        electricity_cost = excluded.electricity_cost,
        fixed_charges = excluded.fixed_charges,
        tariff_rate = excluded.tariff_rate,
        source_bill_id = excluded.source_bill_id,
        source = 'approved_bill'
    `).run(
      uid(), bill.business_id, bill.branch_id, bill.meter_id ?? null, bill.id, bill.billing_month,
      bill.units_consumed_kwh, bill.total_payable_amount, bill.fixed_charges ?? 0,
      bill.units_consumed_kwh > 0 ? Math.round((bill.total_payable_amount / bill.units_consumed_kwh) * 100) / 100 : 0,
      now
    );
  }
  logAudit({ businessId: bill.business_id, userId: req.user!.id, action: 'approve_bill', entityType: 'electricity_bill', entityId: bill.id });
  res.json(db.prepare(`SELECT * FROM electricity_bills WHERE id = ?`).get(bill.id));
});

billsAndQualityRouter.post('/bills/:id/reject', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const bill = db.prepare(`SELECT * FROM electricity_bills WHERE id = ?`).get(req.params.id) as any;
  if (!bill || !assertBusinessAccess(req.user!, bill.business_id)) {
    res.status(404).json({ error: 'Bill not found' });
    return;
  }
  db.prepare(`UPDATE electricity_bills SET approval_status = 'rejected', validation_status = 'failed', notes = ?, updated_at = ? WHERE id = ?`).run(
    req.body?.reason || 'Rejected during review', nowIso(), bill.id
  );
  res.json(db.prepare(`SELECT * FROM electricity_bills WHERE id = ?`).get(bill.id));
});

billsAndQualityRouter.post('/bills/:id/retry', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const bill = db.prepare(`SELECT b.*, d.storage_path, d.mime_type FROM electricity_bills b JOIN documents d ON d.id = b.document_id WHERE b.id = ?`).get(req.params.id) as any;
  if (!bill || !assertBusinessAccess(req.user!, bill.business_id)) {
    res.status(404).json({ error: 'Bill or document not found' });
    return;
  }
  const jobId = uid();
  const now = nowIso();
  db.prepare(`INSERT INTO processing_jobs (id, document_id, job_type, status, current_step, step_index, total_steps, progress_pct, created_at, updated_at) VALUES (?, ?, 'bill_ocr_retry', 'processing', 'Retrying extraction', 1, 8, 12, ?, ?)`).run(
    jobId, bill.document_id, now, now
  );
  void processUploadedBillDocument({
    jobId, docId: bill.document_id, billId: bill.id, businessId: bill.business_id,
    branchId: bill.branch_id, filePath: bill.storage_path, mimeType: bill.mime_type, userId: req.user!.id,
  });
  res.status(202).json({ job_id: jobId });
});

billsAndQualityRouter.delete('/bills/:id', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const bill = db.prepare(`SELECT * FROM electricity_bills WHERE id = ?`).get(req.params.id) as any;
  if (!bill || !assertBusinessAccess(req.user!, bill.business_id)) {
    res.status(404).json({ error: 'Bill not found' });
    return;
  }
  db.prepare(`UPDATE electricity_bills SET is_archived = 1, updated_at = ? WHERE id = ?`).run(nowIso(), bill.id);
  res.json({ ok: true, archived: true });
});

// --- QUALITY CHECKS ---
billsAndQualityRouter.get('/quality/summary', requireAuth, (req: AuthedRequest, res) => {
  const businessId = String(req.query.business_id || req.user!.business_ids[0] || '');
  if (!businessId || !assertBusinessAccess(req.user!, businessId)) {
    res.status(403).json({ error: 'Unauthorized business scope' });
    return;
  }
  const totalChecked = db.prepare(`SELECT COUNT(*) as c FROM electricity_bills WHERE business_id = ? AND is_archived = 0`).get(businessId) as { c: number };
  const passed = db.prepare(`SELECT COUNT(*) as c FROM electricity_bills WHERE business_id = ? AND is_archived = 0 AND validation_status = 'passed'`).get(businessId) as { c: number };
  const failed = db.prepare(`SELECT COUNT(*) as c FROM electricity_bills WHERE business_id = ? AND is_archived = 0 AND validation_status = 'failed'`).get(businessId) as { c: number };
  const reviewReq = db.prepare(`SELECT COUNT(*) as c FROM electricity_bills WHERE business_id = ? AND is_archived = 0 AND validation_status = 'review_required'`).get(businessId) as { c: number };
  const missingFields = db.prepare(`SELECT COUNT(*) as c FROM validation_issues v JOIN electricity_bills b ON b.id = v.bill_id WHERE b.business_id = ? AND v.rule_code LIKE 'MISSING_%' AND v.review_status = 'open'`).get(businessId) as { c: number };
  const duplicates = db.prepare(`SELECT COUNT(*) as c FROM validation_issues v JOIN electricity_bills b ON b.id = v.bill_id WHERE b.business_id = ? AND v.rule_code LIKE 'DUPLICATE_%' AND v.review_status = 'open'`).get(businessId) as { c: number };

  res.json({
    total_checked: totalChecked.c,
    passed_bills: passed.c,
    failed_bills: failed.c,
    manual_review_bills: reviewReq.c,
    missing_fields_count: missingFields.c,
    duplicate_bills_count: duplicates.c,
  });
});

billsAndQualityRouter.get('/quality/issues', requireAuth, (req: AuthedRequest, res) => {
  const businessId = String(req.query.business_id || req.user!.business_ids[0] || '');
  if (!businessId || !assertBusinessAccess(req.user!, businessId)) {
    res.status(403).json({ error: 'Unauthorized business scope' });
    return;
  }
  const severity = req.query.severity ? String(req.query.severity) : null;
  const status = req.query.status ? String(req.query.status) : null;
  const items = db
    .prepare(
      `SELECT v.*, b.bill_code, b.billing_month, b.electricity_provider, br.name as branch_name
       FROM validation_issues v
       JOIN electricity_bills b ON b.id = v.bill_id
       JOIN branches br ON br.id = b.branch_id
       WHERE b.business_id = ? AND b.is_archived = 0
         AND (? IS NULL OR v.severity = ?)
         AND (? IS NULL OR v.review_status = ?)
       ORDER BY CASE v.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, v.created_at DESC`
    )
    .all(businessId, severity, severity, status, status);
  res.json({ items });
});

billsAndQualityRouter.get('/quality/issues/:id', requireAuth, (req: AuthedRequest, res) => {
  const item = db
    .prepare(
      `SELECT v.*, b.business_id, b.bill_code, b.billing_month, br.name as branch_name
       FROM validation_issues v JOIN electricity_bills b ON b.id = v.bill_id JOIN branches br ON br.id = b.branch_id WHERE v.id = ?`
    )
    .get(req.params.id) as any;
  if (!item || !assertBusinessAccess(req.user!, item.business_id)) {
    res.status(404).json({ error: 'Issue not found' });
    return;
  }
  res.json(item);
});

billsAndQualityRouter.patch('/quality/issues/:id', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const schema = z.object({ review_status: z.enum(['open', 'approved', 'rejected', 'resolved']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid review status.' });
    return;
  }
  const issue = db
    .prepare(`SELECT v.*, b.business_id FROM validation_issues v JOIN electricity_bills b ON b.id = v.bill_id WHERE v.id = ?`)
    .get(req.params.id) as any;
  if (!issue || !assertBusinessAccess(req.user!, issue.business_id)) {
    res.status(404).json({ error: 'Issue not found' });
    return;
  }
  db.prepare(`UPDATE validation_issues SET review_status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`).run(
    parsed.data.review_status, req.user!.id, nowIso(), issue.id
  );
  res.json(db.prepare(`SELECT * FROM validation_issues WHERE id = ?`).get(issue.id));
});

billsAndQualityRouter.post('/quality/validate/:billId', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const bill = db.prepare(`SELECT * FROM electricity_bills WHERE id = ?`).get(req.params.billId) as any;
  if (!bill || !assertBusinessAccess(req.user!, bill.business_id)) {
    res.status(404).json({ error: 'Bill not found' });
    return;
  }
  const issues = validateBill(bill, true);
  res.json({ bill_id: bill.id, issues_found: issues.length, issues });
});
