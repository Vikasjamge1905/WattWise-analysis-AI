import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from '../db.ts';

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export type UserRole = 'admin' | 'energy_manager' | 'viewer';

export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_demo: boolean;
  avatar_initials: string;
  business_ids: string[];
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

interface TokenPayload {
  sub: string;
  exp: number;
}

export function createSessionToken(userId: string, ttlSeconds = 60 * 60 * 24 * 7): string {
  const payload: TokenPayload = { sub: userId, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [data, sig] = parts;
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as TokenPayload;
    if (!payload.sub || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function loadAuthUser(userId: string): AuthUser | null {
  const row = db
    .prepare(
      `SELECT id, email, full_name, role, is_demo, avatar_initials FROM users WHERE id = ? AND is_active = 1`
    )
    .get(userId) as
    | { id: string; email: string; full_name: string; role: UserRole; is_demo: number; avatar_initials: string }
    | undefined;
  if (!row) return null;
  const memberships = db
    .prepare(`SELECT business_id FROM business_memberships WHERE user_id = ?`)
    .all(userId) as Array<{ business_id: string }>;
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
    is_demo: Boolean(row.is_demo),
    avatar_initials: row.avatar_initials,
    business_ids: memberships.map((m) => m.business_id),
  };
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let token: string | undefined;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  }
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  const user = loadAuthUser(payload.sub);
  if (!user) {
    res.status(401).json({ error: 'User account not found or inactive' });
    return;
  }
  req.user = user;
  next();
}

export function requireRoles(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: `Insufficient permissions. Required role: ${roles.join(' or ')}` });
      return;
    }
    next();
  };
}

export function assertBusinessAccess(user: AuthUser, businessId: string): boolean {
  if (user.business_ids.includes(businessId)) return true;
  // Admin can access all businesses they own or created
  return false;
}
