import { useQuery, useQueries, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { fetchSplitsBySale } from '@/hooks/useCommissionSplits';
import { useTeamMembers, type TeamMember } from '@/hooks/useTeam';
import { startOfMonth, endOfMonth, startOfDay, endOfDay, parseISO, format } from 'date-fns';
import type { DateRange } from 'react-day-picker';
import { toast } from 'sonner';
import { tr } from '@/i18n';
import { isTelecomCommissionEarned, telecomTeamCommission, TELECOM_EARNED_STATUSES, telecomCommissionDate, telecomCommissionInPeriod, telecomCommissionParts, telecomCommissionPartsInPeriod, telecomSaleProducts, isWeeklyCommissionSale } from '@/lib/telecom-finance';
import { buildSaleTypeIds, chargebackMatchesCommissionFilters, saleMatchesCommissionFilters, type CommissionFilterableSale, type CommissionFilters } from '@/lib/commission-filters';
import { useServicosProducts } from '@/hooks/useServicosProducts';
import { extraCardPayoutFromSale } from '@/lib/telecom-card-breakdown';
import { isBdsOrganization } from '@/lib/bds-finance';
import { bdsFinanceSupabase } from '@/lib/bds-finance-client';
import { aggregateBdsOrganizationCommissionItems } from '@/lib/bds-organization-commission';
import { applicationMonthInRange, chargebackInPeriod } from '@/lib/chargeback-month';
import { isSaleChargebackApplicable } from '@/lib/sale-chargeback';

export interface CommissionItem {
  kind: 'direct' | 'recurring' | 'organization' | 'chargeback';
  id: string;            // saleId (direct) or stripe record id (recurring)
  label: string;         // client / sale label
  date: string | null;
  amount: number;        // commission amount
  saleValue: number | null; // sale total value (direct sales); null for recurring
  received?: number | null; // what the client paid in the period (direct sales paid by the client)
  paid: boolean;
  proportional?: boolean; // true when amount is proportional to partial payment
  expectedMonth?: boolean;
  /** Telecom: the day the service was installed (the commission falls in the month after). */
  installDate?: string | null;
  sourceSaleIds?: readonly string[];
  manualChargeback?: boolean;
  /** Telecom weekly product: paid on a set day (commission_expected_date), not in a month. */
  weekly?: boolean;
  /** Chargeback: the exact day it is deducted, when one was set. */
  discountDate?: string | null;
}

export interface CommercialCommission {
  userId: string;
  name: string;
  items: CommissionItem[];
  total: number;
  totalPending: number;
  totalPaid: number;
  pendingSaleIds: string[];
  pendingRecordIds: string[];
  /** Outside telecom, with a finance period: commission still waiting for the client to pay. */
  toEarn: number;
  waiting: CommissionItem[];
}

export interface CommercialCommissionsData {
  commercials: CommercialCommission[];
  total: number;
  totalPending: number;
  totalToEarn: number;
}

export interface OrganizationCommissionSale {
  id: string;
  code: string | null;
  clientName: string;
  products: readonly string[];
  date: string | null;
  telecomStatus: string;
  deferred: boolean;
  amount: number;
}

interface CommissionContext {
  organizationId: string | undefined;
  organizationName: string | undefined;
  isTelecom: boolean;
  members: TeamMember[] | undefined;
  catalog: ReturnType<typeof useServicosProducts>['catalog'];
  saleTypeIds: ReturnType<typeof buildSaleTypeIds>;
}

type CommissionFinanceOptions = { dateRange?: DateRange; commissionFilters?: CommissionFilters };

function useCommissionContext(): CommissionContext {
  const { organization } = useAuth();
  const { data: members } = useTeamMembers();
  const { catalog } = useServicosProducts();
  return {
    organizationId: organization?.id,
    organizationName: organization?.name,
    isTelecom: organization?.niche === 'telecom',
    members,
    catalog,
    saleTypeIds: buildSaleTypeIds(catalog ?? []),
  };
}

function commercialCommissionsQuery(ctx: CommissionContext, selectedMonth: string, effectiveUserIds?: string[] | null, financeOptions?: CommissionFinanceOptions) {
  return {
    queryKey: ['commercial-commissions', ctx.organizationId, selectedMonth, ctx.members?.length, effectiveUserIds, financeOptions, ctx.catalog, ctx.isTelecom ? TELECOM_EARNED_STATUSES : null, 'payment-month-v3'],
    queryFn: () => fetchCommercialCommissions(ctx, selectedMonth, effectiveUserIds, financeOptions),
    enabled: !!ctx.organizationId && !!selectedMonth,
  };
}

/**
 * Unified per-commercial commissions for a month: direct-sale commissions
 * (sales.comissao) + recurring Stripe commissions (stripe_commission_records),
 * each carrying a paid/pending flag. Commercial resolved as
 * client.assigned_to → lead.assigned_to → sales.created_by.
 */
export function useCommercialCommissions(selectedMonth: string, effectiveUserIds?: string[] | null, financeOptions?: CommissionFinanceOptions) {
  const ctx = useCommissionContext();
  return useQuery<CommercialCommissionsData>(commercialCommissionsQuery(ctx, selectedMonth, effectiveUserIds, financeOptions));
}

/**
 * The same monthly commissions for several months at once (one query per
 * month, shared with the Comissões screen's cache), for views over a period
 * such as the Painel's team table.
 */
export function useCommercialCommissionsByMonth(months: readonly string[]) {
  const ctx = useCommissionContext();
  return useQueries({
    queries: months.map((month) => commercialCommissionsQuery(ctx, month)),
  });
}

async function fetchCommercialCommissions(
  ctx: CommissionContext,
  selectedMonth: string,
  effectiveUserIds?: string[] | null,
  financeOptions?: CommissionFinanceOptions,
): Promise<CommercialCommissionsData> {
  const { organizationId, organizationName, isTelecom, members, saleTypeIds } = ctx;
  const empty: CommercialCommissionsData = { commercials: [], total: 0, totalPending: 0, totalToEarn: 0 };
  if (!organizationId || !selectedMonth) return empty;

  const monthStart = startOfMonth(new Date(selectedMonth));
  const monthEnd = endOfMonth(monthStart);
  // Outside telecom a finance view brings its own period (none = all history),
  // so every finance figure counts commissions the same way; otherwise the month.
  const ownPeriod = !isTelecom && !!financeOptions;
  const ownRange = financeOptions?.dateRange;
  const rangeFrom = ownPeriod ? (ownRange?.from ? startOfDay(ownRange.from) : null) : monthStart;
  const rangeTo = ownPeriod ? (ownRange?.from ? endOfDay(ownRange.to ?? ownRange.from) : null) : monthEnd;
  const inRange = (d: Date) => (!rangeFrom || d >= rangeFrom) && (!rangeTo || d <= rangeTo);

  // --- Direct commissions ---
  // Telecom: delivered/fulfilled sales. Elsewhere the commission follows the
  // client's payments, whatever the sale status; only cancelled sales drop out.
  // `as any`: the generated Supabase types in this repo are stale (they
  // predate telecom_status and half a dozen other live columns), and a
  // column they don't know poisons the whole query's type — the same trap
  // that once took the product catalog down.
  const salesQuery = (supabase as any)
    .from('sales')
    .select('id, code, comissao, org_commission, total_value, client_id, lead_id, created_by, seller_id, sale_date, activation_date, scheduled_install_date, commission_paid_at, payment_status, has_recurring, telecom_status, servicos_produtos, servicos_details, commission_payment_month_offset, commission_expected_date')
    .eq('organization_id', organizationId);
  const { data: sales, error: salesErr } = await (isTelecom
    ? salesQuery.in('status', ['delivered', 'fulfilled'])
    : salesQuery.neq('status', 'cancelled'));
  if (salesErr) throw salesErr;

  const commissionSales = (sales || []).filter((s: any) => Number(s.comissao || 0) > 0);
  const allTelecomSplitsBySale = isTelecom
    ? await fetchSplitsBySale(commissionSales.map((sale: any) => sale.id as string))
    : new Map<string, import('@/hooks/useCommissionSplits').SaleCommissionSplit[]>();

  // Dedupe by paid Stripe invoice, not by sale. A recurring record for a
  // later renewal must not erase an earlier month's direct commission.
  const recurringSaleIds = commissionSales
    .filter((s: any) => s.has_recurring)
    .map((s: any) => s.id) as string[];
  const existingRecurringIds = new Set<string>();
  const commissionedInvoiceIds = new Set<string>();
  if (recurringSaleIds.length > 0) {
    const { data: recs } = await (supabase as any)
      .from('stripe_commission_records')
      .select('sale_id, stripe_invoice_id')
      .in('sale_id', recurringSaleIds);
    for (const r of (recs || []) as any[]) {
      existingRecurringIds.add(r.sale_id);
      if (r.stripe_invoice_id) commissionedInvoiceIds.add(r.stripe_invoice_id);
    }
  }

  const allIds = commissionSales.map((s: any) => s.id);
  const { data: allPays } = allIds.length
    ? await supabase.from('sale_payments').select('sale_id, amount, status, payment_date, stripe_invoice_id').in('sale_id', allIds)
    : { data: [] as any[] };

  // --- Direct commissions: proportional to payments received in the month ---
  // A sale with 150€ total and 37.50€ commission that's 50€-paid in June
  // contributes (50/150) × 37.50€ = 12.50€ to June. Subsequent payments in
  // later months contribute their share to those months. One item per
  // (sale, month) keeps React keys and selection unique in the UI.
  const monthKey = format(monthStart, 'yyyy-MM');
  const monthItems: { sale: any; amount: number; date: string; monthKey: string; proportional: boolean; received?: number }[] = [];
  const organizationSaleIds: string[] = [];
  const organizationCommissionFilters = financeOptions?.commissionFilters
    ? { ...financeOptions.commissionFilters, userId: null }
    : undefined;
  const period = financeOptions ? financeOptions.dateRange : { from: monthStart, to: monthEnd };
  for (const s of commissionSales) {
    const tv = Number(s.total_value) || 0;
    const comissao = Number(s.comissao || 0);
    if (comissao <= 0) continue;

    // Telecom is paid by the OPERATOR, not by the client: the commission
    // is earned the moment the line is installed, and there is no client
    // payment to wait for. Tying it to sale_payments (as every other
    // vertical does) left installed sales showing 0 € forever.
    if (isTelecom) {
      const parts = telecomCommissionPartsInPeriod(s, period, allTelecomSplitsBySale.get(s.id));
      if (isBdsOrganization(organizationName)
        && isTelecomCommissionEarned(s)
        && saleMatchesCommissionFilters(s, organizationCommissionFilters, saleTypeIds)
        && parts.length > 0) {
        organizationSaleIds.push(s.id);
      }
      if (!isTelecomCommissionEarned(s) || !saleMatchesCommissionFilters(s, financeOptions?.commissionFilters, saleTypeIds)) continue;
      const ref = parts[0]?.date;
      if (!ref) continue;
      if (parts.length > 0) {
        monthItems.push({ sale: s, amount: parts.reduce((sum, part) => sum + part.gross, 0), date: ref, monthKey, proportional: false });
      }
      continue;
    }

    const salePays = (allPays as any[]).filter(
      (p: any) => p.sale_id === s.id && p.status === 'paid' && p.payment_date,
    );

    if (salePays.length === 0) {
      if (s.has_recurring && existingRecurringIds.has(s.id)) continue;
      // Fallback: payment_status='paid' but no payment rows. Show full
      // commission in the sale month (preserves legacy behavior for
      // sales marked paid without recorded payment rows).
      if (s.payment_status === 'paid') {
        const saleRef = s.activation_date || s.sale_date;
        if (saleRef) {
          if (inRange(parseISO(saleRef))) {
            monthItems.push({ sale: s, amount: comissao, date: saleRef, monthKey, proportional: false });
          }
        }
      }
      continue;
    }

    if (tv <= 0) continue;
    const ratio = comissao / tv;

    // Sum payments received in the current month only — payments in
    // other months are recognized in their own month view.
    let paidThisMonth = 0;
    let lastPayDate: string | null = null;
    for (const p of salePays) {
      if (p.stripe_invoice_id && commissionedInvoiceIds.has(p.stripe_invoice_id)) continue;
      const pd = p.payment_date as string;
      if (!inRange(parseISO(pd))) continue;
      const amt = Number(p.amount || 0);
      if (amt <= 0) continue;
      paidThisMonth += amt;
      if (!lastPayDate || pd > lastPayDate) lastPayDate = pd;
    }
    if (paidThisMonth <= 0) continue;

    monthItems.push({
      sale: s,
      amount: paidThisMonth * ratio,
      date: lastPayDate || s.activation_date || s.sale_date,
      monthKey,
      proportional: paidThisMonth < tv,
      received: paidThisMonth,
    });
  }

  // What the commercials will earn once their clients pay the rest: the part of
  // each sale's commission not yet covered by the client's payments, whenever made.
  const waitingItems: { sale: any; amount: number; received: number }[] = [];
  if (ownPeriod) {
    for (const s of commissionSales) {
      if (s.has_recurring && existingRecurringIds.has(s.id)) continue;
      const saleRef = s.activation_date || s.sale_date;
      if (rangeTo && saleRef && parseISO(saleRef) > rangeTo) continue;
      const tv = Number(s.total_value) || 0;
      const received = (allPays as any[])
        .filter((p: any) => p.sale_id === s.id && p.status === 'paid')
        .reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0);
      const fraction = s.payment_status === 'paid' ? 1 : tv > 0 ? Math.min(1, received / tv) : 0;
      const amount = Number(s.comissao || 0) * (1 - fraction);
      if (amount > 0.005) waitingItems.push({ sale: s, amount, received });
    }
  }

  const listedSales = [...monthItems, ...waitingItems].map((mi) => mi.sale);
  const clientIds = [...new Set(listedSales.map((sale) => sale.client_id).filter(Boolean))] as string[];
  const leadIds = [...new Set(listedSales.map((sale) => sale.lead_id).filter(Boolean))] as string[];
  const [clientsRes, leadsRes] = await Promise.all([
    clientIds.length
      ? supabase.from('crm_clients').select('id, name, company, assigned_to').in('id', clientIds)
      : Promise.resolve({ data: [] as any[] }),
    leadIds.length
      ? supabase.from('leads').select('id, name, assigned_to').in('id', leadIds)
      : Promise.resolve({ data: [] as any[] }),
  ]);
  const clientMap = new Map<string, any>((clientsRes.data || []).map((c: any) => [c.id, c]));
  const leadMap = new Map<string, any>((leadsRes.data || []).map((l: any) => [l.id, l]));

  const getCommercial = (s: any): string => {
    // An explicit assignment wins over everything: a sale typed in by one
    // person and handed to another belongs to the person it was handed to,
    // whoever the client happens to be assigned to.
    if (s.seller_id) return s.seller_id as string;
    if (s.client_id && clientMap.get(s.client_id)?.assigned_to) return clientMap.get(s.client_id).assigned_to;
    if (s.lead_id && leadMap.get(s.lead_id)?.assigned_to) return leadMap.get(s.lead_id).assigned_to;
    return (s.created_by as string) || 'unassigned';
  };
  const getClientName = (s: any): string => {
    if (s.client_id) { const c = clientMap.get(s.client_id); if (c) return c.name || c.company || 'Cliente'; }
    if (s.lead_id) { const l = leadMap.get(s.lead_id); if (l) return l.name || 'Lead'; }
    return (s.code as string) || 'Venda';
  };

  // --- Recurring commissions (Stripe) ---
  // PENDING = outstanding debt: must show EVERY month until paid, so never
  // filter it by created_at (a June commission left unpaid still shows in July).
  // PAID = historical: keep it scoped to the month it landed in.
  const [pendingRecsRes, paidRecsRes] = await Promise.all([
    (supabase as any)
      .from('stripe_commission_records')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('status', 'pending')
      // Carry forward, not backward: a pending commission shows from its month
      // onwards (created on/before the period end), never in an earlier month.
      .lte('created_at', rangeTo ? rangeTo.toISOString() : '9999-12-31'),
    (supabase as any)
      .from('stripe_commission_records')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('status', 'paid')
      .gte('created_at', rangeFrom ? rangeFrom.toISOString() : '1900-01-01')
      .lte('created_at', rangeTo ? rangeTo.toISOString() : '9999-12-31'),
  ]);
  if (pendingRecsRes.error) throw pendingRecsRes.error;
  if (paidRecsRes.error) throw paidRecsRes.error;
  const recs = [...(pendingRecsRes.data || []), ...(paidRecsRes.data || [])] as any[];
  const recOrgIds = [...new Set(recs.map(r => r.client_org_id).filter(Boolean))] as string[];
  const orgsRes = recOrgIds.length
    ? await supabase.from('organizations').select('id, name').in('id', recOrgIds)
    : { data: [] as any[] };
  const orgMap = new Map((orgsRes.data || []).map((o: any) => [o.id, o.name]));

  // Friendly label for recurring records via their linked sale's client
  // (manual renewals have no tenant org, so the org name would be wrong).
  const recSaleIds = [...new Set(recs.map(r => r.sale_id).filter(Boolean))] as string[];
  const recSalesRes = recSaleIds.length
    ? await supabase.from('sales').select('id, client_id, lead_id, code').in('id', recSaleIds)
    : { data: [] as any[] };
  const recSales = (recSalesRes.data as any[]) || [];
  const recCIds = [...new Set(recSales.map(s => s.client_id).filter(Boolean))] as string[];
  const recLIds = [...new Set(recSales.map(s => s.lead_id).filter(Boolean))] as string[];
  const [recCRes, recLRes] = await Promise.all([
    recCIds.length ? supabase.from('crm_clients').select('id, name, company').in('id', recCIds) : Promise.resolve({ data: [] as any[] }),
    recLIds.length ? supabase.from('leads').select('id, name').in('id', recLIds) : Promise.resolve({ data: [] as any[] }),
  ]);
  const recCMap = new Map((recCRes.data || []).map((c: any) => [c.id, c.name || c.company]));
  const recLMap = new Map((recLRes.data || []).map((l: any) => [l.id, l.name]));
  const recSaleLabel = new Map<string, string>(
    recSales.map((s: any) => [s.id, recCMap.get(s.client_id) || recLMap.get(s.lead_id) || s.code || tr('Subscrição')]),
  );

  const memberName = (userId: string) => {
    if (userId === 'unassigned') return tr('Sem Comercial');
    const m = members?.find((m: any) => m.user_id === userId);
    return m?.full_name || tr('Desconhecido');
  };

  const byUser = new Map<string, CommercialCommission>();
  const ensure = (userId: string): CommercialCommission => {
    let e = byUser.get(userId);
    if (!e) {
      e = { userId, name: memberName(userId), items: [], total: 0, totalPending: 0, totalPaid: 0, pendingSaleIds: [], pendingRecordIds: [], toEarn: 0, waiting: [] };
      byUser.set(userId, e);
    }
    return e;
  };

  // A sale can pay several people (sale_commission_splits). Where splits
  // exist the commission is divided by them; sales without splits keep the
  // single-commercial behaviour resolved by getCommercial().
  const splitsBySale = isTelecom
    ? allTelecomSplitsBySale
    : await fetchSplitsBySale([...new Set(listedSales.map((sale) => sale.id as string))]);
  const bdsOrgCommissionBySale = new Map<string, { userId: string; amount: number; paidAt: string | null }>();
  if (isBdsOrganization(organizationName) && organizationSaleIds.length > 0) {
    const { data: organizationShares, error: organizationSharesError } = await bdsFinanceSupabase
      .from('bds_sara_org_commission')
      .select('sale_id, user_id, amount, paid_at')
      .eq('organization_id', organizationId)
      .in('sale_id', organizationSaleIds);
    if (organizationSharesError && !['42P01', 'PGRST205'].includes(organizationSharesError.code)) {
      throw organizationSharesError;
    }
    for (const share of organizationShares || []) {
      const sale = commissionSales.find((entry: any) => entry.id === share.sale_id);
      const splits = allTelecomSplitsBySale.get(share.sale_id);
      const allParts = sale ? telecomCommissionParts(sale, splits) : [];
      const allOrg = allParts.reduce((sum, part) => sum + part.org, 0);
      const periodOrg = sale ? telecomCommissionPartsInPeriod(sale, period, splits)
        .reduce((sum, part) => sum + part.org, 0) : 0;
      bdsOrgCommissionBySale.set(share.sale_id, {
        userId: share.user_id,
        amount: allOrg > 0 ? Math.round(Number(share.amount || 0) * periodOrg / allOrg * 100) / 100 : Number(share.amount || 0),
        paidAt: share.paid_at,
      });
    }
  }

  for (const mi of monthItems) {
    const s = mi.sale;
    const paid = !!s.commission_paid_at;
    const splits = splitsBySale.get(s.id);

    // mi.amount can already be a fraction of the commission (proportional to
    // the payments received this month), so each share keeps that fraction.
    const saleCommission = Number(s.comissao || 0);
    const factor = isTelecom ? 1 : saleCommission > 0 ? mi.amount / saleCommission : 0;
    const periodParts = isTelecom ? telecomCommissionPartsInPeriod(s, period, splits) : [];
    const includedProducts = new Set(periodParts.map(part => part.product));
    const eligibleSplits = isTelecom && periodParts.some(part => part.product !== null)
      ? splits?.filter(split => includedProducts.has(split.product_name))
      : splits;

    const shares = eligibleSplits && eligibleSplits.length > 0
      ? eligibleSplits.map((sp) => ({ userId: sp.user_id, amount: sp.amount * factor }))
      : [{ userId: getCommercial(s), amount: isTelecom
        ? periodParts.reduce((sum, part) => sum + part.seller, 0) : mi.amount }];
    for (const share of shares) {
      if (!share.userId) continue;
      const e = ensure(share.userId);
      e.items.push({
        kind: 'direct',
        id: s.id,
        label: getClientName(s),
        date: mi.date,
        amount: share.amount,
        saleValue: Number(s.total_value || 0),
        received: mi.received ?? null,
        paid,
        proportional: mi.proportional,
        expectedMonth: isTelecom,
        installDate: isTelecom ? s.scheduled_install_date ?? null : null,
        weekly: isTelecom && isWeeklyCommissionSale(s),
      });
      e.total += share.amount;
      if (paid) e.totalPaid += share.amount;
      else { e.totalPending += share.amount; e.pendingSaleIds.push(s.id); }
    }
  }
  for (const wi of waitingItems) {
    const s = wi.sale;
    const saleCommission = Number(s.comissao || 0);
    const factor = saleCommission > 0 ? wi.amount / saleCommission : 0;
    const splits = splitsBySale.get(s.id);
    const shares = splits && splits.length > 0
      ? splits.map((sp) => ({ userId: sp.user_id, amount: sp.amount * factor }))
      : [{ userId: getCommercial(s), amount: wi.amount }];
    for (const share of shares) {
      if (!share.userId) continue;
      const e = ensure(share.userId);
      e.waiting.push({
        kind: 'direct',
        id: s.id,
        label: getClientName(s),
        date: s.activation_date || s.sale_date,
        amount: share.amount,
        saleValue: Number(s.total_value || 0),
        received: wi.received,
        paid: false,
      });
      e.toEarn += share.amount;
    }
  }
  const organizationItems = aggregateBdsOrganizationCommissionItems(
    Array.from(bdsOrgCommissionBySale, ([saleId, share]) => ({
      sale_id: saleId,
      user_id: share.userId,
      amount: share.amount,
      paid_at: share.paidAt,
    })),
    monthKey,
    financeOptions?.commissionFilters?.userId ?? null,
  );
  for (const item of organizationItems) {
    const e = ensure(item.userId);
    e.items.push(item);
    e.total += item.amount;
    if (item.paid) e.totalPaid += item.amount;
    else e.totalPending += item.amount;
  }
  for (const r of recs) {
    const e = ensure((r.user_id as string) || 'unassigned');
    const amount = Number(r.commission_amount || 0);
    const paid = r.status === 'paid';
    e.items.push({ kind: 'recurring', id: r.id, label: recSaleLabel.get(r.sale_id) || orgMap.get(r.client_org_id) || tr('Subscrição'), date: r.created_at, amount, saleValue: Number(r.amount || 0), paid });
    e.total += amount;
    if (paid) e.totalPaid += amount; else { e.totalPending += amount; e.pendingRecordIds.push(r.id); }
  }

  if (isTelecom) {
    const [saleChargebacksResult, manualChargebacksResult] = await Promise.all([
      (supabase as any).from('sale_chargebacks')
        .select('*, sale:sales(telecom_status, servicos_details, servicos_produtos)')
        .eq('organization_id', organizationId).eq('status', 'reconciled'),
      isBdsOrganization(organizationName)
        ? bdsFinanceSupabase.from('bds_manual_chargebacks')
          .select('*')
          .eq('organization_id', organizationId).eq('status', 'reconciled')
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (saleChargebacksResult.error) throw saleChargebacksResult.error;
    if (manualChargebacksResult.error) throw manualChargebacksResult.error;
    const addChargeback = (row: { id: string; user_id: string; amount: number; application_month: string | null; applied_at: string | null; discount_date?: string | null; sale?: CommissionFilterableSale | null }, manual: boolean) => {
      if (!chargebackInPeriod(row, period)) return;
      if (financeOptions?.commissionFilters?.userId && row.user_id !== financeOptions.commissionFilters.userId) return;
      if (!chargebackMatchesCommissionFilters(manual ? null : row.sale, financeOptions?.commissionFilters, saleTypeIds)) return;
      const e = ensure(row.user_id);
      const amount = -Number(row.amount || 0);
      const paid = !!row.applied_at;
      e.items.push({ kind: 'chargeback', id: row.id, label: tr('Chargeback'), date: row.application_month, amount, saleValue: null, paid, manualChargeback: manual, discountDate: row.discount_date ?? null });
      e.total += amount;
      if (paid) e.totalPaid += amount;
      else e.totalPending += amount;
    };
    for (const row of saleChargebacksResult.data || []) {
      if (isSaleChargebackApplicable(row)) addChargeback(row, false);
    }
    for (const row of manualChargebacksResult.data || []) addChargeback(row, true);
  }

  let commercials = Array.from(byUser.values());
  if (effectiveUserIds && effectiveUserIds.length > 0) {
    commercials = commercials.filter(c => effectiveUserIds.includes(c.userId));
  }
  commercials.forEach(c => {
    c.items.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    c.waiting.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  });
  commercials.sort((a, b) => b.totalPending - a.totalPending || b.total - a.total);

  const total = commercials.reduce((s, c) => s + c.total, 0);
  const totalPending = commercials.reduce((s, c) => s + c.totalPending, 0);
  const totalToEarn = commercials.reduce((s, c) => s + c.toEarn, 0);
  return { commercials, total, totalPending, totalToEarn };
}

/**
 * Org-wide commission total for a date range (for the Resumo "Comissões" card):
 * direct-sale commissions (delivered/fulfilled, by activation/sale date) +
 * pending recurring commissions (by created_at). When no range is given,
 * returns the all-time total.
 */
export function useTeamCommissionTotal(dateRange?: DateRange, commissionFilters?: CommissionFilters) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const isTelecom = organization?.niche === 'telecom';
  const { catalog } = useServicosProducts();
  const { data: teamMembers = [] } = useTeamMembers(true);
  const profileIdByUserId = new Map(teamMembers.map((member) => [member.user_id, member.profile_id ?? null]));
  const sellerProfiles = teamMembers.map((member) => [member.user_id, member.profile_id ?? null]);
  const saleTypeIds = buildSaleTypeIds(catalog ?? []);
  const fromKey = dateRange?.from ? dateRange.from.toISOString() : 'all';
  const toKey = dateRange?.to ? dateRange.to.toISOString() : 'none';

  return useQuery<{
    total: number;
    count: number;
    orgTotal: number;
    grossTotal: number;
    paidTotal: number;
    extraCardsTotal: number | null;
    extraCardsPaidTotal: number | null;
    commissionWithoutCards: number | null;
    commissionWithoutCardsPaid: number | null;
    extraCardsUntrackedSales: number;
    extraCardsReconstructedSales: number;
    organizationSales: OrganizationCommissionSale[];
  }>({
    queryKey: ['team-commission-total', orgId, fromKey, toKey, commissionFilters, catalog, sellerProfiles, isTelecom ? TELECOM_EARNED_STATUSES : null, 'payment-month-v3'],
    queryFn: async () => {
      if (!orgId) return {
        total: 0, count: 0, orgTotal: 0, grossTotal: 0, paidTotal: 0,
        extraCardsTotal: 0, extraCardsPaidTotal: 0,
        commissionWithoutCards: 0, commissionWithoutCardsPaid: 0,
        extraCardsUntrackedSales: 0, extraCardsReconstructedSales: 0, organizationSales: [],
      };

      const inRange = (dateStr?: string | null) => {
        if (!dateRange?.from) return true;
        if (!dateStr) return false;
        const d = parseISO(dateStr);
        if (d < startOfDay(dateRange.from)) return false;
        if (dateRange.to && d > endOfDay(dateRange.to)) return false;
        return true;
      };

      // Telecom: delivered/fulfilled sales. Elsewhere the commission follows the
      // client's payments, whatever the sale status; only cancelled sales drop out.
      const salesQuery = (supabase as any)
        .from('sales')
        .select('id, code, comissao, org_commission, total_value, sale_date, activation_date, scheduled_install_date, payment_status, telecom_status, total_cartoes, commission_paid_at, seller_id, created_by, servicos_produtos, servicos_details, commission_payment_month_offset, commission_expected_date, client:crm_clients(name), lead:leads(name)')
        .eq('organization_id', orgId);
      const { data: sales, error: salesError } = await (isTelecom
        ? salesQuery.in('status', ['delivered', 'fulfilled'])
        : salesQuery.neq('status', 'cancelled'));
      if (salesError) throw salesError;

      const allSales = (sales || []) as any[];
      const saleSplitsById = isTelecom
        ? await fetchSplitsBySale(allSales.map(sale => sale.id as string))
        : new Map<string, import('@/hooks/useCommissionSplits').SaleCommissionSplit[]>();
      // Only count commissions already earned: telecom by the operator, elsewhere by what the client paid.
      const candidates = allSales.filter(
        (s) => (isTelecom ? telecomCommissionPartsInPeriod(s, dateRange, saleSplitsById.get(s.id)).length > 0 : inRange(s.activation_date || s.sale_date))
          && (isTelecom ? isTelecomCommissionEarned(s) && saleMatchesCommissionFilters(s, commissionFilters, saleTypeIds) : Number(s.comissao || 0) > 0),
      );
      const organizationCommissionFilters = commissionFilters
        ? { ...commissionFilters, userId: null }
        : undefined;
      const organizationCandidates = isTelecom && isBdsOrganization(organization?.name)
        ? allSales.filter((s) => telecomCommissionPartsInPeriod(s, dateRange, saleSplitsById.get(s.id)).length > 0
          && isTelecomCommissionEarned(s)
          && saleMatchesCommissionFilters(s, organizationCommissionFilters, saleTypeIds))
        : [];
      const candIds = candidates.map((s) => s.id);
      let organizationCommissionTotal = 0;
      let organizationCommissionPaidTotal = 0;
      if (organizationCandidates.length > 0) {
        const { data: organizationShares, error: organizationSharesError } = await bdsFinanceSupabase
          .from('bds_sara_org_commission')
          .select('sale_id, user_id, amount, paid_at')
          .eq('organization_id', orgId)
          .in('sale_id', organizationCandidates.map((sale) => sale.id));
        if (organizationSharesError && !['42P01', 'PGRST205'].includes(organizationSharesError.code)) {
          throw organizationSharesError;
        }
        for (const share of organizationShares || []) {
          if (commissionFilters?.userId && share.user_id !== commissionFilters.userId) continue;
          const sale = organizationCandidates.find(candidate => candidate.id === share.sale_id);
          const splits = saleSplitsById.get(share.sale_id);
          const allOrg = sale ? telecomCommissionParts(sale, splits).reduce((sum, part) => sum + part.org, 0) : 0;
          const periodOrg = sale ? telecomCommissionPartsInPeriod(sale, dateRange, splits)
            .reduce((sum, part) => sum + part.org, 0) : 0;
          const amount = allOrg > 0
            ? Math.round(Number(share.amount || 0) * periodOrg / allOrg * 100) / 100
            : Number(share.amount || 0);
          organizationCommissionTotal += amount;
          if (share.paid_at) organizationCommissionPaidTotal += amount;
        }
      }
      const { data: candPays } = candIds.length
        ? await supabase.from('sale_payments').select('sale_id, amount, status').in('sale_id', candIds)
        : { data: [] as any[] };
      const paidSum = new Map<string, number>();
      for (const p of (candPays as any[]) || []) {
        if (p.status === 'paid') paidSum.set(p.sale_id, (paidSum.get(p.sale_id) || 0) + Number(p.amount || 0));
      }

      const cardSplitsBySale = new Map<string, Array<number | null>>();
      let cardBreakdownAvailable = isTelecom;
      if (isTelecom && candIds.length > 0) {
        const { data: cardSplits, error: cardSplitsError } = await supabase
          .from('sale_commission_splits')
          .select('sale_id, extra_card_amount')
          .in('sale_id', candIds);
        const missingBreakdown = cardSplitsError && (
          cardSplitsError.code === '42703'
          || cardSplitsError.code === 'PGRST204'
          || cardSplitsError.code === '42P01'
          || cardSplitsError.code === 'PGRST205'
        );
        if (missingBreakdown) {
          cardBreakdownAvailable = false;
        } else if (cardSplitsError) {
          throw cardSplitsError;
        } else {
          for (const split of (cardSplits || []) as Array<{ sale_id: string; extra_card_amount: number | null }>) {
            const rows = cardSplitsBySale.get(split.sale_id) || [];
            rows.push(split.extra_card_amount === null ? null : Number(split.extra_card_amount));
            cardSplitsBySale.set(split.sale_id, rows);
          }
        }
      }

      let total = 0;
      let count = 0;
      // Telecom only: what the operators pay in gross, and what is left for the
      // organization once each seller has taken his own rate.
      let orgTotal = 0;
      let grossTotal = 0;
      // Telecom only: the slice of `total` already marked as paid to the
      // team ("Marcar como paga" stamps commission_paid_at on the sale).
      let paidTotal = 0;
      let extraCardsTotal = 0;
      let extraCardsPaidTotal = 0;
      let extraCardsUntrackedSales = 0;
      let extraCardsUntrackedPaidSales = 0;
      let extraCardsReconstructedSales = 0;
      const organizationSales: OrganizationCommissionSale[] = [];
      for (const s of candidates) {
        // Telecom is paid by the OPERATOR: the commission is earned the moment
        // the line is installed, and there is no client payment to prorate
        // against. Waiting for one left every installed sale at 0 €.
        // sales.comissao is the operator's GROSS; org_commission is the slice no
        // seller took. What the team actually earns is the difference.
        if (isTelecom) {
          if (isTelecomCommissionEarned(s)) {
            const parts = telecomCommissionPartsInPeriod(s, dateRange, saleSplitsById.get(s.id));
            const gross = parts.reduce((sum, part) => sum + part.gross, 0);
            const org = parts.reduce((sum, part) => sum + part.org, 0);
            const sellerAmount = parts.reduce((sum, part) => sum + part.seller, 0);
            const cardSplits = cardSplitsBySale.get(s.id);
            const snapshotIsKnown = cardBreakdownAvailable
              && cardSplits !== undefined
              && cardSplits.every((amount) => amount !== null);
            const sellerId = s.seller_id || s.created_by || null;
            const reconstructedCardAmount = snapshotIsKnown ? null : extraCardPayoutFromSale(
              s.servicos_produtos,
              s.servicos_details,
              s.total_cartoes,
              catalog ?? [],
              sellerId,
              sellerId ? profileIdByUserId.get(sellerId) ?? null : null,
            );
            const cardAmount = snapshotIsKnown
              ? (cardSplits || []).reduce((sum, amount) => sum + (amount ?? 0), 0)
              : reconstructedCardAmount;
            if (cardAmount !== null) {
              extraCardsTotal += cardAmount;
              if (s.commission_paid_at) extraCardsPaidTotal += cardAmount;
              if (!snapshotIsKnown) extraCardsReconstructedSales += 1;
            } else if (sellerAmount > 0) {
              extraCardsUntrackedSales += 1;
              if (s.commission_paid_at) extraCardsUntrackedPaidSales += 1;
            }
            grossTotal += gross;
            orgTotal += org;
            organizationSales.push({
              id: s.id,
              code: s.code,
              clientName: s.client?.name || s.lead?.name || '—',
              products: telecomSaleProducts(s),
              date: parts[0]?.date ?? telecomCommissionDate(s),
              deferred: true,
              telecomStatus: s.telecom_status,
              amount: org,
            });
            total += sellerAmount;
            if (s.commission_paid_at) paidTotal += sellerAmount;
            count += 1;
          }
          continue;
        }

        // Commission is earned proportionally to what the client has paid:
        // a sale 80€-paid of 150€ contributes 80/150 of its commission.
        const tv = Number(s.total_value) || 0;
        const fullyPaid = s.payment_status === 'paid' || (tv > 0 && (paidSum.get(s.id) || 0) >= tv - 0.01);
        const fraction = fullyPaid ? 1 : (tv > 0 ? Math.min(1, (paidSum.get(s.id) || 0) / tv) : 0);
        if (fraction > 0) { total += Number(s.comissao || 0) * fraction; count += 1; }
      }

      total += organizationCommissionTotal;
      paidTotal += organizationCommissionPaidTotal;

      if (isTelecom) {
        const [saleChargebacksResult, manualChargebacksResult] = await Promise.all([
          (supabase as any).from('sale_chargebacks')
            .select('*, sale:sales(telecom_status, servicos_details, servicos_produtos)')
            .eq('organization_id', orgId).eq('status', 'reconciled'),
          isBdsOrganization(organization?.name)
            ? bdsFinanceSupabase.from('bds_manual_chargebacks')
              .select('*')
              .eq('organization_id', orgId).eq('status', 'reconciled')
            : Promise.resolve({ data: [], error: null }),
        ]);
        if (saleChargebacksResult.error) throw saleChargebacksResult.error;
        if (manualChargebacksResult.error) throw manualChargebacksResult.error;
        for (const chargeback of [
          ...(saleChargebacksResult.data || []).filter(isSaleChargebackApplicable),
          ...(manualChargebacksResult.data || []).map((row) => ({ ...row, sale: null, manual: true })),
        ] as Array<{ amount: number; user_id: string; application_month: string | null; applied_at: string | null; discount_date?: string | null; sale?: CommissionFilterableSale | null; manual?: boolean }>) {
          if (!chargebackInPeriod(chargeback, dateRange)) continue;
          if (commissionFilters?.userId && chargeback.user_id !== commissionFilters.userId) continue;
          if (!chargebackMatchesCommissionFilters(chargeback.manual ? null : chargeback.sale, commissionFilters, saleTypeIds)) continue;
          const amount = Number(chargeback.amount || 0);
          total -= amount;
          if (chargeback.applied_at) paidTotal -= amount;
        }
      }

      // Pending recurring commissions are outstanding debt until paid. They carry
      // FORWARD — counted from their month onwards (created on/before the period
      // end) — but never backward into a month before the debt existed.
      const periodEnd = dateRange?.to
        ? endOfDay(dateRange.to)
        : dateRange?.from ? endOfDay(dateRange.from) : null;
      const { data: recs } = await (supabase as any)
        .from('stripe_commission_records')
        .select('commission_amount, status, created_at')
        .eq('organization_id', orgId)
        .eq('status', 'pending');
      for (const r of (recs || []) as any[]) {
        if (!periodEnd || parseISO(r.created_at) <= periodEnd) total += Number(r.commission_amount || 0);
      }

      organizationSales.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.code || '').localeCompare(a.code || ''));
      const extraCardsKnown = extraCardsUntrackedSales === 0;
      const extraCardsPaidKnown = extraCardsUntrackedPaidSales === 0;
      return {
        total,
        count,
        orgTotal,
        grossTotal,
        paidTotal,
        extraCardsTotal,
        extraCardsPaidTotal,
        commissionWithoutCards: extraCardsKnown ? Math.max(total - extraCardsTotal, 0) : null,
        commissionWithoutCardsPaid: extraCardsPaidKnown ? Math.max(paidTotal - extraCardsPaidTotal, 0) : null,
        extraCardsUntrackedSales,
        extraCardsReconstructedSales,
        organizationSales,
      };
    },
    enabled: !!orgId,
  });
}

export function usePayCommercialCommissions() {
  const queryClient = useQueryClient();
  const { organization, session } = useAuth();

  return useMutation({
    mutationFn: async ({ fullName, bankAccountId, saleIds, recordIds, organizationSaleIds, saleChargebackIds, manualChargebackIds, total }: {
      fullName: string;
      bankAccountId: string | null;
      saleIds: string[];
      recordIds: string[];
      organizationSaleIds: string[];
      saleChargebackIds: string[];
      manualChargebackIds: string[];
      total: number;
    }) => {
      const orgId = organization?.id;
      if (!orgId) throw new Error('No organization');
      const nowIso = new Date().toISOString();

      if (saleIds.length) {
        const { error } = await (supabase as any).from('sales')
          .update({ commission_paid_at: nowIso, commission_bank_account_id: bankAccountId })
          .in('id', saleIds);
        if (error) throw error;
      }
      if (recordIds.length) {
        const { error } = await (supabase as any).from('stripe_commission_records')
          .update({ status: 'paid', paid_at: nowIso, bank_account_id: bankAccountId })
          .in('id', recordIds);
        if (error) throw error;
      }
      if (organizationSaleIds.length) {
        const { error } = await bdsFinanceSupabase.from('bds_sara_org_commission')
          .update({ paid_at: nowIso })
          .eq('organization_id', orgId)
          .in('sale_id', organizationSaleIds);
        if (error) throw error;
      }
      if (total > 0) {
        // Use a "Comissões" expense category if one exists (best-effort).
        const { data: cat } = await (supabase as any).from('expense_categories')
          .select('id').eq('organization_id', orgId).ilike('name', 'comiss%').limit(1).maybeSingle();
        const { error: expErr } = await (supabase as any).from('expenses').insert({
          organization_id: orgId,
          category_id: cat?.id ?? null,
          description: `Comissão paga — ${fullName}`,
          amount: total,
          expense_date: nowIso.split('T')[0],
          is_recurring: false,
          notes: `Comissão paga a ${fullName}`,
          created_by: session?.user?.id || null,
          bank_account_id: bankAccountId,
        });
        if (expErr) throw expErr;
      }
      if (saleChargebackIds.length) {
        const { error } = await (supabase as any).from('sale_chargebacks')
          .update({ applied_at: nowIso })
          .eq('organization_id', orgId).eq('status', 'reconciled')
          .in('id', saleChargebackIds);
        if (error) throw error;
      }
      if (manualChargebackIds.length) {
        const { error } = await bdsFinanceSupabase.from('bds_manual_chargebacks')
          .update({ applied_at: nowIso })
          .eq('organization_id', orgId).eq('status', 'reconciled')
          .in('id', manualChargebackIds);
        if (error) throw error;
      }
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['commercial-commissions'] }),
        queryClient.invalidateQueries({ queryKey: ['stripe-commissions'] }),
        queryClient.invalidateQueries({ queryKey: ['team-commissions'] }),
        queryClient.invalidateQueries({ queryKey: ['expenses'] }),
        queryClient.invalidateQueries({ queryKey: ['expenses-stats'] }),
        queryClient.invalidateQueries({ queryKey: ['finance-stats'] }),
        queryClient.invalidateQueries({ queryKey: ['team-commission-total'] }),
        queryClient.invalidateQueries({ queryKey: ['my-commissions'] }),
        queryClient.invalidateQueries({ queryKey: ['sale-chargebacks'] }),
      ]);
      toast.success(tr('Comissões marcadas como pagas e registadas como despesa!'));
    },
    onError: () => toast.error(tr('Erro ao pagar comissões')),
  });
}

/**
 * Mark a single commission item as paid without recording an expense — for
 * cases where payment happened externally (bank transfer, cash) and the user
 * just needs the flag flipped so the item stops showing as pending.
 */
export function useMarkCommissionPaid() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (item:
      | { kind: 'direct'; id: string }
      | { kind: 'recurring'; id: string }
      | { kind: 'organization'; id: string; sourceSaleIds: readonly string[] }) => {
      const nowIso = new Date().toISOString();
      if (item.kind === 'direct') {
        const { error } = await (supabase as any).from('sales')
          .update({ commission_paid_at: nowIso })
          .eq('id', item.id);
        if (error) throw error;
      } else if (item.kind === 'recurring') {
        const { error } = await (supabase as any).from('stripe_commission_records')
          .update({ status: 'paid', paid_at: nowIso })
          .eq('id', item.id);
        if (error) throw error;
      } else {
        const { error } = await bdsFinanceSupabase.from('bds_sara_org_commission')
          .update({ paid_at: nowIso })
          .in('sale_id', [...item.sourceSaleIds]);
        if (error) throw error;
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['commercial-commissions'] });
      await queryClient.invalidateQueries({ queryKey: ['team-commission-total'] });
      await queryClient.invalidateQueries({ queryKey: ['sale-chargebacks'] });
      toast.success(tr('Comissão marcada como paga.'));
    },
    onError: () => toast.error(tr('Erro ao marcar comissão')),
  });
}
