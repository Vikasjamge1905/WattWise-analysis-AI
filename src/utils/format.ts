import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { format, isValid, parseISO } from 'date-fns';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatINR(amount: number | null | undefined, compact = false): string {
  if (amount == null || Number.isNaN(amount)) return '—';
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (compact) {
    if (abs >= 1_00_00_000) return `${sign}₹${(abs / 1_00_00_000).toFixed(2)} Cr`;
    if (abs >= 1_00_000) return `${sign}₹${(abs / 1_00_000).toFixed(2)} lakh`;
  }
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

export function formatKwh(kwh: number | null | undefined): string {
  if (kwh == null || Number.isNaN(kwh)) return '—';
  return `${Math.round(kwh).toLocaleString('en-IN')} kWh`;
}

export function formatDateDDMMMYYYY(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const normalized = dateStr.length === 7 ? `${dateStr}-01` : dateStr;
  const parsed = parseISO(normalized);
  if (!isValid(parsed)) return dateStr;
  return dateStr.length === 7 ? format(parsed, 'MMM yyyy') : format(parsed, 'dd MMM yyyy');
}

export function formatPct(val: number | null | undefined, digits = 1): string {
  if (val == null || Number.isNaN(val)) return '—';
  return `${val > 0 ? '+' : ''}${val.toFixed(digits)}%`;
}
