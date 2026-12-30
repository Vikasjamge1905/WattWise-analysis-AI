import React from 'react';
import { cn } from '@/src/utils/format';

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1E2B3D] dark:bg-[#0F1A2B]',
        className
      )}
    >
      {children}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-xl bg-slate-200/70 dark:bg-slate-800/80', className)} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#CBD5E1] bg-slate-50/60 px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900/40">
      {icon && <div className="mb-3 text-slate-400 dark:text-slate-500">{icon}</div>}
      <h3 className="text-sm font-semibold text-[#0B1628] dark:text-slate-100">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-[#64748B] dark:text-slate-400">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function StatusText({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  const label = s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  let color = 'text-slate-600 dark:text-slate-400';
  if (['passed', 'approved', 'paid', 'completed', 'resolved', 'healthy'].includes(s)) {
    color = 'text-[#059669] dark:text-[#10B981]';
  } else if (['critical', 'failed', 'rejected', 'over_budget'].includes(s)) {
    color = 'text-[#DC2626] dark:text-red-400';
  } else if (['high', 'warning', 'review_required', 'pending_review', 'investigating', 'unpaid', 'open'].includes(s)) {
    color = 'text-[#C2410C] dark:text-amber-400';
  } else if (['medium', 'processing', 'confirmed'].includes(s)) {
    color = 'text-[#0F1E33] dark:text-sky-400';
  }
  return <span className={cn('text-xs font-semibold whitespace-nowrap', color)}>{label || '—'}</span>;
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'emerald' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#059669]/40 disabled:opacity-50 disabled:cursor-not-allowed';
  const variants = {
    primary: 'bg-[#0B1628] text-white hover:bg-[#1A2B45] dark:bg-[#059669] dark:hover:bg-[#10B981]',
    emerald: 'bg-[#059669] text-white hover:bg-[#047857] dark:bg-[#059669] dark:hover:bg-[#10B981]',
    secondary:
      'border border-[#E2E8F0] bg-white text-[#0B1628] hover:bg-[#F5F7FA] dark:border-[#1E2B3D] dark:bg-[#162336] dark:text-slate-100 dark:hover:bg-[#1E2D45]',
    ghost: 'text-[#64748B] hover:bg-slate-100 hover:text-[#0B1628] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100',
    danger: 'bg-[#DC2626] text-white hover:bg-red-700',
  };
  const sizes = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2 text-sm',
  };
  return <button className={cn(base, variants[variant], sizes[size], className)} {...props} />;
}

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-[#0B1628] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none focus:ring-2 focus:ring-[#059669]/20 dark:border-[#1E2B3D] dark:bg-[#0B1628] dark:text-slate-100 dark:placeholder:text-slate-500',
        className
      )}
      {...props}
    />
  );
}

export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-[#0B1628] focus:border-[#059669] focus:outline-none focus:ring-2 focus:ring-[#059669]/20 dark:border-[#1E2B3D] dark:bg-[#0B1628] dark:text-slate-100',
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
}
