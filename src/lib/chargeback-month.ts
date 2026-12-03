import { endOfDay, endOfMonth, parseISO, startOfDay } from 'date-fns';
import type { DateRange } from 'react-day-picker';

/**
 * The period a chargeback counts in: its exact deduction day when one was set
 * (discount_date), else its month (application_month).
 */
export function chargebackInPeriod(row: { application_month: string | null; discount_date?: string | null }, range?: DateRange): boolean {
  if (row.discount_date) {
    const day = parseISO(row.discount_date);
    if (Number.isNaN(day.getTime())) return false;
    if (range?.from && day < startOfDay(range.from)) return false;
    if (range?.to && day > endOfDay(range.to)) return false;
    return true;
  }
  return applicationMonthInRange(row.application_month, range);
}

/** A monthly deduction belongs to any selected period overlapping that month. */
export function applicationMonthInRange(month: string | null, range?: DateRange): boolean {
  if (!month) return false;
  const firstDay = parseISO(month);
  if (Number.isNaN(firstDay.getTime())) return false;
  if (range?.from && endOfMonth(firstDay) < startOfDay(range.from)) return false;
  if (range?.to && firstDay > endOfDay(range.to)) return false;
  return true;
}
