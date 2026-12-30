import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, logAudit, nowIso, uid } from '../db.ts';
import {
  assertBusinessAccess,
  createSessionToken,
  hashPassword,
  loadAuthUser,
  requireAuth,
  requireRoles,
  verifyPassword,
  type AuthedRequest,
} from '../services/security.ts';
import { calculateTariffCost } from '../services/tariffService.ts';

export const authAndOrgRouter = Router();

// --- AUTH ---
authAndOrgRouter.post('/auth/login', (req, res) => {
  const schema = z.object({ email: z.string().email(), password: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password are required.' });
    return;
  }
  const userRow = db
    .prepare(`SELECT id, password_hash, is_active FROM users WHERE LOWER(email) = LOWER(?)`)
    .get(parsed.data.email) as { id: string; password_hash: string; is_active: number } | undefined;

  if (!userRow || !userRow.is_active || !verifyPassword(parsed.data.password, userRow.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const user = loadAuthUser(userRow.id);
  const token = createSessionToken(userRow.id);
  res.json({ token, user });
});

authAndOrgRouter.post('/auth/demo-login', (req, res) => {
  if (process.env.APP_ENV === 'production' && process.env.DEMO_MODE !== 'true') {
    res.status(403).json({ error: 'Demo authentication is disabled in production.' });
    return;
  }
  const schema = z.object({ role: z.enum(['admin', 'energy_manager', 'viewer']).default('admin') });
  const parsed = schema.safeParse(req.body || {});
  const role = parsed.success ? parsed.data.role : 'admin';
  const email =
    role === 'admin' ? 'admin@wattwise.demo' : role === 'energy_manager' ? 'manager@wattwise.demo' : 'viewer@wattwise.demo';
  const userRow = db.prepare(`SELECT id FROM users WHERE email = ? AND is_demo = 1`).get(email) as { id: string } | undefined;
  if (!userRow) {
    res.status(404).json({ error: 'Demo account is unavailable.' });
    return;
  }
  const user = loadAuthUser(userRow.id);
  const token = createSessionToken(userRow.id);
  res.json({ token, user, demo_mode: true });
});

authAndOrgRouter.post('/auth/register', (req, res) => {
  const schema = z.object({
    full_name: z.string().min(2).max(120),
    email: z.string().email(),
    password: z.string().min(8).max(128),
    business_name: z.string().min(2).max(120).optional(),
    industry: z.string().max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid registration details.', details: parsed.error.flatten() });
    return;
  }
  const existing = db.prepare(`SELECT id FROM users WHERE LOWER(email) = LOWER(?)`).get(parsed.data.email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }
  const now = nowIso();
  const userId = uid();
  const initials = parsed.data.full_name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'WW';

  db.prepare(`
    INSERT INTO users (id, email, full_name, password_hash, role, is_demo, avatar_initials, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'admin', 0, ?, ?, ?)
  `).run(userId, parsed.data.email.toLowerCase(), parsed.data.full_name, hashPassword(parsed.data.password), initials, now, now);

  if (parsed.data.business_name) {
    const bizId = uid();
    db.prepare(`
      INSERT INTO businesses (id, name, industry, currency, is_synthetic, created_at, updated_at)
      VALUES (?, ?, ?, 'INR', 0, ?, ?)
    `).run(bizId, parsed.data.business_name, parsed.data.industry || 'Commercial Enterprise', now, now);
    db.prepare(`INSERT INTO business_memberships (id, user_id, business_id, role, created_at) VALUES (?, ?, ?, 'admin', ?)`).run(
      uid(), userId, bizId, now
    );
  }

  const user = loadAuthUser(userId);
  const token = createSessionToken(userId);
  res.status(201).json({ token, user });
});

authAndOrgRouter.post('/auth/forgot-password', (req, res) => {
  const schema = z.object({ email: z.string().email() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email is required.' });
    return;
  }
  const row = db.prepare(`SELECT id FROM users WHERE LOWER(email) = LOWER(?)`).get(parsed.data.email) as { id: string } | undefined;
  let previewToken: string | undefined;
  if (row) {
    const token = crypto.randomBytes(24).toString('hex');
    const exp = new Date(Date.now() + 3600_000).toISOString();
    db.prepare(`INSERT INTO password_reset_tokens (token, user_id, expires_at, used) VALUES (?, ?, ?, 0)`).run(token, row.id, exp);
    if (process.env.APP_ENV !== 'production') previewToken = token;
  }
  res.json({
    message: 'If an account matches that email, a password reset link has been generated.',
    reset_token_preview: previewToken,
  });
});

authAndOrgRouter.post('/auth/reset-password', (req, res) => {
  const schema = z.object({ token: z.string().min(10), new_password: z.string().min(8).max(128) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid reset token and new password (min 8 chars) required.' });
    return;
  }
  const tok = db
    .prepare(`SELECT token, user_id, expires_at, used FROM password_reset_tokens WHERE token = ?`)
    .get(parsed.data.token) as { token: string; user_id: string; expires_at: string; used: number } | undefined;

  if (!tok || tok.used || new Date(tok.expires_at).getTime() < Date.now()) {
    res.status(400).json({ error: 'Reset token is invalid or expired.' });
    return;
  }
  db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(
    hashPassword(parsed.data.new_password), nowIso(), tok.user_id
  );
  db.prepare(`UPDATE password_reset_tokens SET used = 1 WHERE token = ?`).run(tok.token);
  res.json({ message: 'Password updated successfully.' });
});

authAndOrgRouter.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user, demo_mode: req.user?.is_demo ?? false });
});

authAndOrgRouter.post('/auth/logout', (_req, res) => {
  res.json({ ok: true });
});

// --- BUSINESSES ---
authAndOrgRouter.get('/businesses', requireAuth, (req: AuthedRequest, res) => {
  const ids = req.user!.business_ids;
  if (ids.length === 0) {
    res.json({ items: [] });
    return;
  }
  const placeholders = ids.map(() => '?').join(',');
  const items = db
    .prepare(
      `SELECT b.*, (SELECT COUNT(*) FROM branches br WHERE br.business_id = b.id AND br.is_active = 1) as branch_count
       FROM businesses b WHERE b.id IN (${placeholders}) ORDER BY b.created_at ASC`
    )
    .all(...ids);
  res.json({ items });
});

authAndOrgRouter.post('/businesses', requireAuth, (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().min(2).max(160),
    industry: z.string().min(2).max(100),
    gst_number: z.string().max(30).optional(),
    headquarters_city: z.string().max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid business details.' });
    return;
  }
  const id = uid();
  const now = nowIso();
  db.prepare(`
    INSERT INTO businesses (id, name, industry, gst_number, headquarters_city, currency, is_synthetic, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'INR', 0, ?, ?)
  `).run(id, parsed.data.name, parsed.data.industry, parsed.data.gst_number ?? null, parsed.data.headquarters_city ?? null, now, now);
  db.prepare(`INSERT INTO business_memberships (id, user_id, business_id, role, created_at) VALUES (?, ?, ?, 'admin', ?)`).run(
    uid(), req.user!.id, id, now
  );
  logAudit({ businessId: id, userId: req.user!.id, action: 'create_business', entityType: 'business', entityId: id });
  res.status(201).json(db.prepare(`SELECT * FROM businesses WHERE id = ?`).get(id));
});

authAndOrgRouter.get('/businesses/:id', requireAuth, (req: AuthedRequest, res) => {
  if (!assertBusinessAccess(req.user!, req.params.id)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  const biz = db.prepare(`SELECT * FROM businesses WHERE id = ?`).get(req.params.id);
  if (!biz) {
    res.status(404).json({ error: 'Business not found' });
    return;
  }
  res.json(biz);
});

authAndOrgRouter.patch('/businesses/:id', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  if (!assertBusinessAccess(req.user!, req.params.id)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  const schema = z.object({
    name: z.string().min(2).max(160).optional(),
    industry: z.string().min(2).max(100).optional(),
    gst_number: z.string().max(30).optional().nullable(),
    headquarters_city: z.string().max(80).optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid update payload.' });
    return;
  }
  const cur = db.prepare(`SELECT * FROM businesses WHERE id = ?`).get(req.params.id) as any;
  if (!cur) {
    res.status(404).json({ error: 'Business not found' });
    return;
  }
  db.prepare(`UPDATE businesses SET name=?, industry=?, gst_number=?, headquarters_city=?, updated_at=? WHERE id=?`).run(
    parsed.data.name ?? cur.name,
    parsed.data.industry ?? cur.industry,
    parsed.data.gst_number !== undefined ? parsed.data.gst_number : cur.gst_number,
    parsed.data.headquarters_city !== undefined ? parsed.data.headquarters_city : cur.headquarters_city,
    nowIso(),
    req.params.id
  );
  res.json(db.prepare(`SELECT * FROM businesses WHERE id = ?`).get(req.params.id));
});

// --- BRANCHES ---
authAndOrgRouter.get('/branches', requireAuth, (req: AuthedRequest, res) => {
  const businessId = String(req.query.business_id || req.user!.business_ids[0] || '');
  if (!businessId || !assertBusinessAccess(req.user!, businessId)) {
    res.status(403).json({ error: 'Unauthorized business scope' });
    return;
  }
  const includeArchived = req.query.include_archived === 'true';
  const items = db
    .prepare(
      `SELECT br.*,
              (SELECT COALESCE(SUM(c.consumption_kwh), 0) FROM consumption_records c WHERE c.branch_id = br.id) as total_kwh,
              (SELECT COALESCE(SUM(c.electricity_cost), 0) FROM consumption_records c WHERE c.branch_id = br.id) as total_cost,
              (SELECT COUNT(*) FROM electricity_bills b WHERE b.branch_id = br.id AND b.is_archived = 0) as bill_count
       FROM branches br
       WHERE br.business_id = ? ${includeArchived ? '' : 'AND br.is_active = 1'}
       ORDER BY br.name ASC`
    )
    .all(businessId);
  res.json({ items });
});

authAndOrgRouter.post('/branches', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const schema = z.object({
    business_id: z.string().min(1),
    name: z.string().min(2).max(120),
    code: z.string().min(2).max(40),
    address: z.string().max(240).optional(),
    city: z.string().min(2).max(80),
    state: z.string().min(2).max(80),
    pincode: z.string().max(12).optional(),
    business_type: z.string().min(2).max(80),
    floor_area_sqft: z.number().nonnegative().optional(),
    operating_hours: z.number().min(1).max(24).optional(),
    electricity_provider: z.string().min(2).max(80),
    consumer_number: z.string().max(60).optional(),
    meter_number: z.string().max(60).optional(),
    monthly_budget: z.number().nonnegative().default(0),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid branch fields.', details: parsed.error.flatten() });
    return;
  }
  if (!assertBusinessAccess(req.user!, parsed.data.business_id)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  const id = uid();
  const now = nowIso();
  db.prepare(`
    INSERT INTO branches (
      id, business_id, name, code, address, city, state, pincode, business_type,
      floor_area_sqft, operating_hours, electricity_provider, consumer_number, meter_number,
      monthly_budget, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    id, parsed.data.business_id, parsed.data.name, parsed.data.code,
    parsed.data.address ?? null, parsed.data.city, parsed.data.state, parsed.data.pincode ?? null,
    parsed.data.business_type, parsed.data.floor_area_sqft ?? null, parsed.data.operating_hours ?? 12,
    parsed.data.electricity_provider, parsed.data.consumer_number ?? null, parsed.data.meter_number ?? null,
    parsed.data.monthly_budget, now, now
  );
  if (parsed.data.meter_number || parsed.data.consumer_number) {
    db.prepare(`
      INSERT INTO electricity_meters (id, branch_id, meter_number, consumer_number, electricity_provider, multiplying_factor, meter_type, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, 1, 'cumulative', 1, ?)
    `).run(uid(), id, parsed.data.meter_number || `MTR-${parsed.data.code}`, parsed.data.consumer_number || 'PENDING', parsed.data.electricity_provider, now);
  }
  logAudit({ businessId: parsed.data.business_id, userId: req.user!.id, action: 'create_branch', entityType: 'branch', entityId: id });
  res.status(201).json(db.prepare(`SELECT * FROM branches WHERE id = ?`).get(id));
});

authAndOrgRouter.get('/branches/:id', requireAuth, (req: AuthedRequest, res) => {
  const br = db.prepare(`SELECT * FROM branches WHERE id = ?`).get(req.params.id) as any;
  if (!br) {
    res.status(404).json({ error: 'Branch not found' });
    return;
  }
  if (!assertBusinessAccess(req.user!, br.business_id)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  const meters = db.prepare(`SELECT * FROM electricity_meters WHERE branch_id = ?`).all(br.id);
  res.json({ ...br, meters });
});

authAndOrgRouter.patch('/branches/:id', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const br = db.prepare(`SELECT * FROM branches WHERE id = ?`).get(req.params.id) as any;
  if (!br) {
    res.status(404).json({ error: 'Branch not found' });
    return;
  }
  if (!assertBusinessAccess(req.user!, br.business_id)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  const schema = z.object({
    name: z.string().min(2).max(120).optional(),
    code: z.string().min(2).max(40).optional(),
    address: z.string().max(240).optional().nullable(),
    city: z.string().min(2).max(80).optional(),
    state: z.string().min(2).max(80).optional(),
    pincode: z.string().max(12).optional().nullable(),
    business_type: z.string().min(2).max(80).optional(),
    floor_area_sqft: z.number().nonnegative().optional().nullable(),
    operating_hours: z.number().min(1).max(24).optional(),
    electricity_provider: z.string().min(2).max(80).optional(),
    consumer_number: z.string().max(60).optional().nullable(),
    meter_number: z.string().max(60).optional().nullable(),
    monthly_budget: z.number().nonnegative().optional(),
    is_active: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid branch update.' });
    return;
  }
  const d = parsed.data;
  db.prepare(`
    UPDATE branches SET
      name=?, code=?, address=?, city=?, state=?, pincode=?, business_type=?,
      floor_area_sqft=?, operating_hours=?, electricity_provider=?, consumer_number=?,
      meter_number=?, monthly_budget=?, is_active=?, updated_at=?
    WHERE id=?
  `).run(
    d.name ?? br.name, d.code ?? br.code, d.address !== undefined ? d.address : br.address,
    d.city ?? br.city, d.state ?? br.state, d.pincode !== undefined ? d.pincode : br.pincode,
    d.business_type ?? br.business_type,
    d.floor_area_sqft !== undefined ? d.floor_area_sqft : br.floor_area_sqft,
    d.operating_hours ?? br.operating_hours, d.electricity_provider ?? br.electricity_provider,
    d.consumer_number !== undefined ? d.consumer_number : br.consumer_number,
    d.meter_number !== undefined ? d.meter_number : br.meter_number,
    d.monthly_budget ?? br.monthly_budget,
    d.is_active !== undefined ? (d.is_active ? 1 : 0) : br.is_active,
    nowIso(),
    br.id
  );
  res.json(db.prepare(`SELECT * FROM branches WHERE id = ?`).get(br.id));
});

authAndOrgRouter.delete('/branches/:id', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const br = db.prepare(`SELECT * FROM branches WHERE id = ?`).get(req.params.id) as any;
  if (!br) {
    res.status(404).json({ error: 'Branch not found' });
    return;
  }
  if (!assertBusinessAccess(req.user!, br.business_id)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  db.prepare(`UPDATE branches SET is_active = 0, updated_at = ? WHERE id = ?`).run(nowIso(), br.id);
  res.json({ ok: true, archived: true });
});

// --- TARIFFS ---
authAndOrgRouter.get('/tariffs', requireAuth, (req: AuthedRequest, res) => {
  const businessId = String(req.query.business_id || req.user!.business_ids[0] || '');
  const items = db
    .prepare(`SELECT * FROM tariffs WHERE (business_id = ? OR business_id IS NULL) AND is_active = 1 ORDER BY provider_name ASC`)
    .all(businessId) as Array<any>;
  const enriched = items.map((t) => ({
    ...t,
    slabs: db.prepare(`SELECT * FROM tariff_slabs WHERE tariff_id = ? ORDER BY slab_order ASC`).all(t.id),
  }));
  res.json({ items: enriched });
});

authAndOrgRouter.post('/tariffs', requireAuth, requireRoles('admin', 'energy_manager'), (req: AuthedRequest, res) => {
  const schema = z.object({
    business_id: z.string().optional().nullable(),
    provider_name: z.string().min(2),
    tariff_name: z.string().min(2),
    tariff_type: z.enum(['flat', 'slab']),
    flat_rate_per_kwh: z.number().nonnegative().optional().nullable(),
    fixed_charge: z.number().nonnegative().default(0),
    demand_charge_per_kva: z.number().nonnegative().default(0),
    fac_per_kwh: z.number().nonnegative().default(0),
    electricity_duty_pct: z.number().nonnegative().default(0),
    tax_pct: z.number().nonnegative().default(0),
    other_charges: z.number().nonnegative().default(0),
    effective_from: z.string().default('2025-01-01'),
    slabs: z
      .array(
        z.object({
          min_units: z.number().nonnegative(),
          max_units: z.number().nonnegative().nullable(),
          rate_per_kwh: z.number().nonnegative(),
        })
      )
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid tariff data.' });
    return;
  }
  const id = uid();
  const d = parsed.data;
  db.prepare(`
    INSERT INTO tariffs (id, business_id, provider_name, tariff_name, tariff_type, flat_rate_per_kwh, fixed_charge, demand_charge_per_kva, fac_per_kwh, electricity_duty_pct, tax_pct, other_charges, effective_from, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    id, d.business_id ?? null, d.provider_name, d.tariff_name, d.tariff_type,
    d.flat_rate_per_kwh ?? null, d.fixed_charge, d.demand_charge_per_kva, d.fac_per_kwh,
    d.electricity_duty_pct, d.tax_pct, d.other_charges, d.effective_from, nowIso()
  );
  if (d.tariff_type === 'slab' && d.slabs?.length) {
    const ins = db.prepare(`INSERT INTO tariff_slabs (id, tariff_id, min_units, max_units, rate_per_kwh, slab_order) VALUES (?, ?, ?, ?, ?, ?)`);
    d.slabs.forEach((s, idx) => ins.run(uid(), id, s.min_units, s.max_units, s.rate_per_kwh, idx + 1));
  }
  res.status(201).json(db.prepare(`SELECT * FROM tariffs WHERE id = ?`).get(id));
});

authAndOrgRouter.patch('/tariffs/:id', requireAuth, requireRoles('admin', 'energy_manager'), (req, res) => {
  const cur = db.prepare(`SELECT * FROM tariffs WHERE id = ?`).get(req.params.id) as any;
  if (!cur) {
    res.status(404).json({ error: 'Tariff not found' });
    return;
  }
  const d = req.body || {};
  db.prepare(`
    UPDATE tariffs SET flat_rate_per_kwh=?, fixed_charge=?, demand_charge_per_kva=?, fac_per_kwh=?, electricity_duty_pct=?, tax_pct=?, is_active=? WHERE id=?
  `).run(
    d.flat_rate_per_kwh ?? cur.flat_rate_per_kwh,
    d.fixed_charge ?? cur.fixed_charge,
    d.demand_charge_per_kva ?? cur.demand_charge_per_kva,
    d.fac_per_kwh ?? cur.fac_per_kwh,
    d.electricity_duty_pct ?? cur.electricity_duty_pct,
    d.tax_pct ?? cur.tax_pct,
    d.is_active !== undefined ? (d.is_active ? 1 : 0) : cur.is_active,
    cur.id
  );
  res.json(db.prepare(`SELECT * FROM tariffs WHERE id = ?`).get(cur.id));
});

authAndOrgRouter.post('/tariffs/calculate', requireAuth, (req: AuthedRequest, res) => {
  const schema = z.object({
    tariff_id: z.string().optional(),
    provider_name: z.string().optional(),
    business_id: z.string().optional(),
    units_kwh: z.number().nonnegative(),
    demand_kva: z.number().nonnegative().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid units_kwh is required.' });
    return;
  }
  const result = calculateTariffCost({
    tariffId: parsed.data.tariff_id,
    providerName: parsed.data.provider_name,
    businessId: parsed.data.business_id || req.user!.business_ids[0],
    unitsKwh: parsed.data.units_kwh,
    demandKva: parsed.data.demand_kva,
  });
  res.json(result);
});

// --- NOTIFICATIONS ---
authAndOrgRouter.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
  const businessId = String(req.query.business_id || req.user!.business_ids[0] || '');
  if (!businessId || !assertBusinessAccess(req.user!, businessId)) {
    res.status(403).json({ error: 'Unauthorized business scope' });
    return;
  }
  const items = db
    .prepare(
      `SELECT * FROM notifications WHERE business_id = ? AND (user_id IS NULL OR user_id = ?) ORDER BY created_at DESC LIMIT 50`
    )
    .all(businessId, req.user!.id);
  const unread = db
    .prepare(
      `SELECT COUNT(*) as c FROM notifications WHERE business_id = ? AND (user_id IS NULL OR user_id = ?) AND is_read = 0`
    )
    .get(businessId, req.user!.id) as { c: number };
  res.json({ items, unread_count: unread.c });
});

authAndOrgRouter.patch('/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});
