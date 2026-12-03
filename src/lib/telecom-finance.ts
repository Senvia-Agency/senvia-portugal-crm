import type { TelecomStatus } from '@/types/sales';
import { addMonths, endOfDay, format, parseISO, startOfDay, startOfMonth } from 'date-fns';
import type { DateRange } from 'react-day-picker';

export const TELECOM_EARNED_STATUSES: TelecomStatus[] = ['ativo', 'instalado'];

/** Both lifecycle states earn commission; a cancelled sale never does. */
export function isTelecomCommissionEarned(sale: { status?: string; telecom_status?: string | null }): boolean {
  return sale.status !== 'cancelled'
    && TELECOM_EARNED_STATUSES.includes(sale.telecom_status as TelecomStatus);
}

export function telecomTeamCommission(sale: { comissao?: number | null; org_commission?: number | null }): number {
  return Math.max(Number(sale.comissao || 0) - Number(sale.org_commission || 0), 0);
}

interface CommissionTiming {
  scheduled_install_date?: string | null;
  commission_payment_month_offset?: number | null;
  commission_expected_date?: string | null;
  activation_date?: string | null;
  sale_date?: string | null;
  commission_month_override?: string | null;
  servicos_details?: unknown;
}

/**
 * A sale whose every product pays weekly (commission_payout set by the
 * database from the catalog). Those are paid on the Friday closing the week,
 * not in the month after installation. docs/comissao-manual-contrato.md.
 */
export function isWeeklyCommissionSale(sale: Pick<CommissionTiming, 'servicos_details'>): boolean {
  const details = sale.servicos_details;
  if (!details || typeof details !== 'object') return false;
  const lines = Object.values(details as Record<string, { commission_payout?: string } | null>);
  return lines.length > 0 && lines.every((line) => line?.commission_payout === 'weekly');
}

export function telecomCommissionDate(sale: CommissionTiming): string | null {
  if (isWeeklyCommissionSale(sale)) {
    // The database stores the payout day: the Tuesday after the Friday 13:00
    // closing, or the first day of a month chosen by hand
    // (set_sale_commission_payment_month). Use it as is. No day yet means the
    // sale is not installed or active: nothing to pay, so no date is invented.
    if (sale.commission_expected_date) return sale.commission_expected_date.slice(0, 10);
    if (sale.commission_month_override) return `${sale.commission_month_override.slice(0, 7)}-01`;
    return null;
  }
  if (!sale.scheduled_install_date) return null;
  const installation = parseISO(sale.scheduled_install_date);
  if (Number.isNaN(installation.getTime())) return null;
  const day = /(?:Z|[+-]\d{2}:\d{2})$/.test(sale.scheduled_install_date)
    ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' }).format(installation)
    : sale.scheduled_install_date.slice(0, 10);
  return format(addMonths(startOfMonth(parseISO(day)), 1), 'yyyy-MM-dd');
}

/** Telecom commissions belong to the calendar month after installation. */
export function telecomCommissionInPeriod(sale: CommissionTiming, range?: DateRange, today = new Date()): boolean {
  const date = telecomCommissionDate(sale);
  if (!date) return false;
  const value = parseISO(date);
  const weekly = isWeeklyCommissionSale(sale);
  // Without a period, monthly commissions deferred to a future month (Digi
  // M+2) stay out until due. A weekly one is paid within days (next Tuesday):
  // it is already owed, so it always shows, also before its payout day.
  if (!range?.from) return weekly || value <= endOfDay(today);
  // A weekly commission has a real day (its Tuesday): compare by day, so a
  // week picked in the calendar finds exactly its own payout day.
  if (weekly) {
    return value >= startOfDay(range.from) && (!range.to || value <= endOfDay(range.to));
  }
  return value >= startOfMonth(range.from) && (!range.to || value <= startOfMonth(range.to));
}

interface ProductCommissionSale extends CommissionTiming {
  comissao?: number | null;
  org_commission?: number | null;
  servicos_produtos?: string[] | null;
  servicos_details?: Record<string, { comissao?: number; activation_date?: string }> | null;
}

interface ProductSplit {
  product_name: string | null;
  amount: number;
}

export interface TelecomCommissionPart {
  product: string | null;
  date: string | null;
  gross: number;
  seller: number;
  org: number;
}

/** Preserve the frozen sale amounts; every product shares its installation month. */
export function telecomCommissionParts(
  sale: ProductCommissionSale,
  _splits: readonly ProductSplit[] = [],
): TelecomCommissionPart[] {
  const gross = Number(sale.comissao || 0);
  const org = Number(sale.org_commission || 0);
  return [{ product: null, date: telecomCommissionDate(sale), gross, seller: Math.max(gross - org, 0), org }];
}

export function telecomCommissionPartsInPeriod(
  sale: ProductCommissionSale,
  range?: DateRange,
  splits: readonly ProductSplit[] = [],
): TelecomCommissionPart[] {
  return telecomCommissionInPeriod(sale, range) ? telecomCommissionParts(sale, splits) : [];
}

/** Names of the products on a sale, as sold: what the Organization Value rows list. */
export function telecomSaleProducts(sale: { servicos_produtos?: readonly (string | null)[] | null }): string[] {
  const names = (sale.servicos_produtos ?? []).map((name) => (name ?? '').trim()).filter(Boolean);
  return [...new Set(names)];
}
