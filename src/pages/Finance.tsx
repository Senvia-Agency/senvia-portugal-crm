import { usePersistedState } from "@/hooks/usePersistedState";
import { commissionPortions } from '@/lib/commission-earnings';
import { chargebackInPeriod } from '@/lib/chargeback-month';
import { chargebackMatchesCommissionFilters } from '@/lib/commission-filters';
import { useSaleTypeIds } from '@/hooks/useSaleTypeIds';
import { telecomCommissionInPeriod } from '@/lib/telecom-finance';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Wallet,
  TrendingUp,
  Clock,
  CalendarDays,
  TrendingDown,
  Scale,
  ExternalLink,
  AlertTriangle,
  Percent,
  Building2,
} from "lucide-react";
import { useFinanceStats } from "@/hooks/useFinanceStats";
import { PageHeader } from "@/components/layout/PageHeader";
import { formatCurrency } from "@/lib/format";
import { formatOperationalUnits } from "@/lib/sale-units";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { format, parseISO, startOfDay, endOfDay, startOfMonth } from "date-fns";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { DateRange } from "react-day-picker";
import { InvoicesContent } from "@/components/finance/InvoicesContent";
import InternalRequests from "@/pages/finance/InternalRequests";
import { BankAccountsTab } from "@/components/finance/BankAccountsTab";
import { TeamCommissionsTab } from "@/components/finance/TeamCommissionsTab";
import { TelecomFinanceDashboard } from "@/components/finance/TelecomFinanceDashboard";
import { CommissionAnalysisTab } from "@/components/finance/CommissionAnalysisTab";
import { MinhasComissoesModal } from "@/components/finance/MinhasComissoesModal";
import { FinanceCardDetail, type FinanceDetailType } from "@/components/finance/FinanceCardDetail";
import { useAuth } from "@/contexts/AuthContext";
import { useEffect, useState } from "react";
import { useMyCommissions } from "@/hooks/useSalesApproval";
import { useCommercialCommissions, useTeamCommissionTotal } from "@/hooks/useCommercialCommissions";
import { RenewalAlertsWidget } from "@/components/finance/RenewalAlertsWidget";
import { GenericFinanceDashboard } from "@/components/finance/GenericFinanceDashboard";
import { usesFinanceTabs } from "@/lib/finance-tabs";
import { ChargebacksTab } from "@/components/finance/ChargebacksTab";
import { hasPerfect2GetherAccess } from "@/lib/perfect2gether";
import { usePermissions } from "@/hooks/usePermissions";
import { CommissionFiltersBar, useCommissionFilterChips } from "@/components/finance/CommissionFilters";
import { PinnedPageBar } from "@/components/layout/PinnedPageBar";
import { useSaleChargebacks } from "@/hooks/useSaleChargebacks";
import { Hammer, PlugZap, SlidersHorizontal, Undo2 } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import {
  DEFAULT_COMMISSION_FILTERS,
  hasCommissionFilters,
  type CommissionFilters,
} from "@/lib/commission-filters";
import { dateLocale, useLanguage } from "@/i18n";

function TelecomFinanceFilters({
  dateRange,
  onDateRangeChange,
  filters,
  onFiltersChange,
}: {
  dateRange?: DateRange;
  onDateRangeChange: (range: DateRange | undefined) => void;
  filters: CommissionFilters;
  onFiltersChange: (filters: CommissionFilters) => void;
}) {
  const { t } = useLanguage();
  const hasActiveFilters = !!dateRange?.from || hasCommissionFilters(filters);
  const renderFilters = () => (
    <CommissionFiltersBar
      value={filters}
      onChange={onFiltersChange}
      className="gap-5"
      sidebar
      periodFilter={
        <DateRangePicker
          value={dateRange}
          onChange={onDateRangeChange}
          placeholder={t("Todo o histórico")}
          // flex-1, not w-full: the clear (×) button sits beside it, and
          // w-full + × was wider than the column — the whole card scrolled
          // sideways and every filter looked cut off.
          className="h-9 min-w-0 flex-1 overflow-hidden px-3 text-xs"
        />
      }
    />
  );
  const description = t("Comissões por mês previsto de recebimento. Sem período selecionado, as diferidas de meses futuros ficam excluídas.");

  return (
    <div className="contents">
      <aside className="hidden min-w-0 overflow-x-hidden rounded-xl border border-border/70 bg-card p-3 2xl:sticky 2xl:top-4 2xl:block 2xl:max-h-[calc(100dvh-2rem)] 2xl:overflow-y-auto">
        <div className="mb-4 space-y-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <SlidersHorizontal className="h-4 w-4 text-primary" />{t("Filtros")}
          </h2>
          <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
        </div>
        {renderFilters()}
      </aside>

      <div className="2xl:hidden">
        <Accordion type="single" collapsible className="rounded-xl border border-border/70 bg-card px-3">
          <AccordionItem value="finance-telecom-filters" className="border-0">
            <AccordionTrigger className="py-3 text-sm font-semibold hover:no-underline">
              <span className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-primary" />
                {t("Filtros")}
                {hasActiveFilters && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">{t("Ativos")}</span>}
              </span>
            </AccordionTrigger>
            <AccordionContent className="space-y-3 pb-3">
              <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
              {renderFilters()}
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </div>
    </div>
  );
}

export default function Finance() {
  const { t } = useLanguage();
  const { organization, organizations, user } = useAuth();
  const { isAdmin, isSuperAdmin } = usePermissions();
  const salesSettings = (organization?.sales_settings as { commissions_enabled?: boolean }) || {};
  const commissionsEnabled = !!salesSettings.commissions_enabled;
  const canViewCommissionAnalysis = hasPerfect2GetherAccess({
    organizationId: organization?.id,
    memberships: organizations,
    isSuperAdmin,
  }) && isAdmin;
  // Chargebacks only exist for telecom, where a sale cancelled after install
  // claws its commission back.
  const isTelecom = organization?.niche === 'telecom';
  const isGenericNiche = usesFinanceTabs(organization?.niche);
  // Commissions moved to the standalone /comissoes page (available with the
  // Vendas module), so they are no longer tabs here.
  const validTabs = [
    "resumo",
    "contas",
    "faturas",
    ...(isTelecom ? ["chargebacks"] : []),
    "outros",
  ];
  const [dateRange, setDateRange] = usePersistedState<DateRange | undefined>("finance-daterange-v1", undefined);
  const [activeTab, setActiveTab] = usePersistedState("finance-tab-v1", "resumo");
  // Operator switches + seller for the commission card (telecom only).
  const [commissionFilters, setCommissionFilters] = usePersistedState<CommissionFilters>(
    "finance-commission-filters-v1",
    DEFAULT_COMMISSION_FILTERS,
  );
  const generalCommissionFilters = isTelecom ? { ...commissionFilters, userId: null } : undefined;
  const [myCommissionsModalOpen, setMyCommissionsModalOpen] = useState(false);
  const [detailView, setDetailView] = useState<FinanceDetailType | null>(null);
  const selectedCommissionUserId = isAdmin && isTelecom ? commissionFilters.userId : null;
  const { data: myCommissions } = useMyCommissions(selectedCommissionUserId);

  // Commission cards respect the selected period (direct + recurring).
  const inPeriod = (dateStr?: string | null) => {
    if (!dateRange?.from) return true;
    if (!dateStr) return false;
    const d = parseISO(dateStr);
    if (d < startOfDay(dateRange.from)) return false;
    if (dateRange.to && d > endOfDay(dateRange.to)) return false;
    return true;
  };

  // Team commissions (admin Comissões card) — period-aware.
  const { data: teamCommission, isLoading: teamCommissionLoading } = useTeamCommissionTotal(dateRange, isTelecom ? commissionFilters : undefined);
  const { data: generalTeamCommission, isLoading: generalCommissionLoading } = useTeamCommissionTotal(dateRange, generalCommissionFilters);
  const teamCommissionTotal = teamCommission?.total ?? 0;
  // The tabbed finance page counts commissions once, the way the Comissões tab does.
  const usesTabs = !isTelecom && isGenericNiche;
  const { data: periodCommissions, isLoading: periodCommissionsLoading } = useCommercialCommissions(
    usesTabs ? format(startOfMonth(new Date()), "yyyy-MM-dd") : "", null, { dateRange });
  const teamSalesCount = teamCommission?.count ?? 0;
  // Telecom margin: what the operators paid, minus what the sellers took.
  const orgMarginTotal = generalTeamCommission?.orgTotal ?? 0;

  // Personal commission totals ("As Minhas Comissões") — filtered by period (sale date).
  // Telecom is earned on installation, so the period must be read off the
  // activation date — the same reference the team card uses, otherwise a sale
  // sold in one month and installed in the next lands on two different months.
  const myInPeriod = (myCommissions || []).filter((s) =>
    isTelecom ? telecomCommissionInPeriod(s, dateRange) : inPeriod(s.sale_date),
  );
  // Confirmed is what the client already paid (telecom: what the operator earned).
  const myPendingTotal = myInPeriod.reduce((sum, s) => sum + commissionPortions(s).pending, 0);
  const myGrossConfirmedTotal = myInPeriod.reduce((sum, s) => sum + commissionPortions(s).confirmed, 0);

  useEffect(() => {
    if (organization && !validTabs.includes(activeTab)) {
      setActiveTab(validTabs[0]);
    }
  }, [organization, activeTab, setActiveTab, validTabs]);

  const { stats, isLoading, payments, allPayments } = useFinanceStats({
    dateRange,
    commissionFilters: isTelecom ? commissionFilters : undefined,
  });

  // Telecom: chargebacks are commission the operator takes back after a
  // cancellation post-install. Dismissed ones never happened.
  const { data: chargebacks = [] } = useSaleChargebacks();
  const saleTypeIds = useSaleTypeIds();
  // Same filters as the commissions: a chargeback follows its sale's operators,
  // types and products (a manual one, with no sale, only shows unfiltered).
  const chargebacksInPeriod = isTelecom
    ? chargebacks.filter((c) => c.status === 'reconciled'
      && chargebackInPeriod(c, dateRange)
      && chargebackMatchesCommissionFilters(c.reason === 'manual' ? null : c.sale, commissionFilters, saleTypeIds))
    : [];
  const chargebacksTotal = chargebacksInPeriod.reduce((sum, c) => sum + Number(c.amount || 0), 0);
  const myConfirmedTotal = myGrossConfirmedTotal - chargebacksInPeriod
    .filter((c) => c.user_id === (selectedCommissionUserId || user?.id))
    .reduce((sum, c) => sum + Number(c.amount || 0), 0);
  // Telecom has no client receipts, so its balance is what the org keeps of
  // the installed commission, minus what it spends.
  const balanceShown = isTelecom ? orgMarginTotal - stats.totalExpenses : stats.balance;
  const teamPaidTotal = teamCommission?.paidTotal ?? 0;

  const commissionChips = useCommissionFilterChips(isTelecom ? commissionFilters : undefined);
  const financeChips = [...(dateRange?.from ? [t("Período")] : []), ...commissionChips];

  const chartData = stats.cashflowTrend.map((point) => ({
    ...point,
    dateLabel: format(parseISO(point.date), "dd MMM", { locale: dateLocale() }),
  }));

  const hasFilters = dateRange?.from !== undefined;

  // Non-admin users only see their personal commissions card. The rest of the
  // Finance module (Resumo, Contas, Faturas, Outros, Comissões da equipa) is
  // restricted to admins.
  if (!isAdmin) {
    return (
      <div className="space-y-6 p-4 pb-20 md:p-6 md:pb-6 lg:p-8">
        <PageHeader icon={Wallet} title={t("Financeiro")} subtitle={t("As tuas comissões.")} />

        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
          <Card
            className="group cursor-pointer transition-colors hover:bg-muted/50"
            onClick={() => setMyCommissionsModalOpen(true)}
          >
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">{t("As Minhas Comissões")}</CardTitle>
              <div className="flex items-center gap-1">
                <Percent className="h-4 w-4 text-emerald-500" />
                <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-xl font-bold text-emerald-600 md:text-2xl dark:text-emerald-400">
                {formatCurrency(myConfirmedTotal)}
              </div>
              <p className="text-xs text-muted-foreground">
                {t("Confirmadas")}
                {myPendingTotal > 0 && (
                  <span className="ml-1">· {t("{{value}} pendentes", { value: formatCurrency(myPendingTotal) })}</span>
                )}
              </p>
            </CardContent>
          </Card>
        </div>

        <MinhasComissoesModal open={myCommissionsModalOpen} onOpenChange={setMyCommissionsModalOpen} />
      </div>
    );
  }

  if (!isTelecom && isGenericNiche) {
    return (
      <>
        <GenericFinanceDashboard
          stats={stats}
          isLoading={isLoading}
          payments={payments}
          allPayments={allPayments}
          dateRange={dateRange}
          onDateRangeChange={setDateRange}
          detailView={detailView}
          onDetailViewChange={setDetailView}
          commissions={periodCommissions}
          commissionsLoading={periodCommissionsLoading}
          myUserId={user?.id}
        />
      </>
    );
  }

  if (isTelecom) {
    return (
      <>
        <TelecomFinanceDashboard
          stats={stats}
          isLoading={isLoading}
          payments={payments}
          allPayments={allPayments}
          dateRange={dateRange}
          onDateRangeChange={setDateRange}
          commissionFilters={commissionFilters}
          onCommissionFiltersChange={setCommissionFilters}
          detailView={detailView}
          onDetailViewChange={setDetailView}
          teamCommissionTotal={teamCommissionTotal}
          teamPaidTotal={teamPaidTotal}
          commissionsLoading={teamCommissionLoading || generalCommissionLoading}
          orgMarginTotal={orgMarginTotal}
          balance={balanceShown}
          chargebacksTotal={chargebacksTotal}
          chargebacksCount={chargebacksInPeriod.length}
          myConfirmedTotal={myConfirmedTotal}
          myPendingTotal={myPendingTotal}
        />
      </>
    );
  }

  return (
    <div className="space-y-6 p-4 pb-20 md:p-6 md:pb-6 lg:p-8">
      <Tabs value={activeTab} onValueChange={setActiveTab} className={isTelecom ? "space-y-0" : "space-y-6"}>
        <PinnedPageBar
          icon={Wallet}
          title={t("Financeiro")}
          storageKey="finance-filters-open-v1"
          tabs={
            <TabsList className="h-8 flex-wrap">
              <TabsTrigger value="resumo" className="h-7 text-xs">{t("Resumo")}</TabsTrigger>
              <TabsTrigger value="contas" className="h-7 text-xs">{t("Contas")}</TabsTrigger>
              <TabsTrigger value="faturas" className="h-7 text-xs">{t("Faturas")}</TabsTrigger>
              {isTelecom && <TabsTrigger value="chargebacks" className="h-7 text-xs">{t("Chargebacks")}</TabsTrigger>}
              <TabsTrigger value="outros" className="h-7 text-xs">{t("Outros")}</TabsTrigger>
            </TabsList>
          }
          summary={!isTelecom && activeTab === "resumo"
            ? t("Faturado {{billed}} · Recebido {{received}}", { billed: formatCurrency(stats.totalBilled), received: formatCurrency(stats.totalReceived) })
            : undefined}
          chips={activeTab === "resumo" ? financeChips : []}
          panel={!isTelecom && activeTab === "resumo" ? (
            <div className="space-y-3 px-4 md:px-6 py-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <span className="text-sm font-medium text-muted-foreground">{t("Período:")}</span>
                <DateRangePicker
                  value={dateRange}
                  onChange={setDateRange}
                  placeholder={t("Todo o histórico")}
                  className="w-full sm:w-auto"
                />
              </div>
            </div>
          ) : undefined}
          layout={isTelecom ? "dashboard" : "pinned"}
          subtitle={isTelecom ? t("Comissões, instalações e despesas num só lugar.") : undefined}
          className={isTelecom ? "p-0 md:p-0 lg:p-0 space-y-3" : undefined}
        />

        <TabsContent value="resumo" className={`mt-0 ${isTelecom ? "" : "space-y-6"}`}>
          <div className={isTelecom ? "mt-[30px] grid items-start gap-4 2xl:grid-cols-[252px_minmax(0,1fr)] 2xl:gap-6" : ""}>
            {isTelecom && (
              <TelecomFinanceFilters
                dateRange={dateRange}
                onDateRangeChange={setDateRange}
                filters={commissionFilters}
                onFiltersChange={setCommissionFilters}
              />
            )}
            <div className={isTelecom ? "min-w-0 space-y-6" : ""}>
          {detailView ? (
            <FinanceCardDetail
              type={detailView}
              dateRange={dateRange}
              payments={payments}
              allPayments={allPayments}
              dueSoonPayments={stats.dueSoonPayments}
              commissionFilters={isTelecom
                ? detailView === 'faturado' || detailView === 'commissions' || detailView === 'myCommissions'
                  ? commissionFilters
                  : generalCommissionFilters
                : undefined}
              onBack={() => setDetailView(null)}
            />
          ) : (
            <>
          <div className={`grid grid-cols-1 xs:grid-cols-2 gap-4 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-3 ${isTelecom
            ? "min-[1800px]:[grid-template-columns:repeat(auto-fill,minmax(15rem,16.25rem))] min-[1800px]:justify-start min-[1800px]:[&>*]:min-h-[170px]"
            : "min-[1800px]:grid-cols-4"}`}>
            <Card
              className="group cursor-pointer transition-colors hover:bg-muted/50"
              onClick={() => setDetailView("faturado")}
            >
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{isTelecom ? t("Comissão bruta") : t("Total Faturado")}</CardTitle>
                <div className="flex items-center gap-1">
                  <Wallet className="h-4 w-4 text-muted-foreground" />
                  <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <Skeleton className="h-8 w-24" />
                ) : (
                  <div className="text-xl font-bold md:text-2xl">{formatCurrency(isTelecom ? stats.totalCommission : stats.totalBilled)}</div>
                )}
                <p className="text-xs text-muted-foreground">
                  {hasFilters ? (isTelecom ? t("Antes dos CB · no período") : t("No período")) : isTelecom ? t("Antes dos CB · até ao mês atual") : t("Histórico total")}
                  {isTelecom && hasCommissionFilters(commissionFilters) && ` · ${t("filtrado")}`}
                </p>
              </CardContent>
            </Card>

            {/* The telecom lifecycle, in the operator's money: what still
                depends on an install, what is already earned, and what the
                operator took back. Replaces the client-billing cards, which
                have nothing to count in an org the client never pays. */}
            {isTelecom && (
              <>
                <Card
                  className="group cursor-pointer transition-colors hover:bg-muted/50"
                  onClick={() => setDetailView("porInstalar")}
                >
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                    <CardTitle className="text-sm font-medium">{t("Por instalar")}</CardTitle>
                    <div className="flex items-center gap-1">
                      <Hammer className="h-4 w-4 text-amber-500" />
                      <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                    </div>
                  </CardHeader>
                  <CardContent>
                    {isLoading ? (
                      <Skeleton className="h-8 w-24" />
                    ) : (
                      <div className="text-xl font-bold text-amber-600 md:text-2xl dark:text-amber-400">{formatCurrency(stats.telecomToInstall)}</div>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {t(stats.telecomToInstallCount === 1 ? "{{n}} venda em instalação com data marcada" : "{{n}} vendas em instalação com data marcada", { n: formatOperationalUnits(stats.telecomToInstallCount) })}
                    </p>
                  </CardContent>
                </Card>

                <Card
                  className="group cursor-pointer transition-colors hover:bg-muted/50"
                  onClick={() => setDetailView("instalado")}
                >
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                    <CardTitle className="text-sm font-medium">{t("Ativos e instalados")}</CardTitle>
                    <div className="flex items-center gap-1">
                      <PlugZap className="h-4 w-4 text-emerald-500" />
                      <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                    </div>
                  </CardHeader>
                  <CardContent>
                    {isLoading ? (
                      <Skeleton className="h-8 w-24" />
                    ) : (
                      <div className="text-xl font-bold text-emerald-600 md:text-2xl dark:text-emerald-400">{formatCurrency(stats.telecomInstalled)}</div>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {t("{{n}} unidades ativas ou instaladas · comissão ganha", { n: formatOperationalUnits(stats.telecomInstalledCount) })}
                    </p>
                  </CardContent>
                </Card>

                <Card
                  className="group cursor-pointer transition-colors hover:bg-muted/50"
                  onClick={() => setActiveTab("chargebacks")}
                >
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                    <CardTitle className="text-sm font-medium">{t("Chargebacks")}</CardTitle>
                    <div className="flex items-center gap-1">
                      <Undo2 className="h-4 w-4 text-destructive" />
                      <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="text-xl font-bold text-destructive md:text-2xl">{formatCurrency(chargebacksTotal)}</div>
                    <p className="text-xs text-muted-foreground">
                      {chargebacksInPeriod.length === 0
                        ? t("Nenhum CB confirmado no período")
                        : t(chargebacksInPeriod.length === 1 ? "{{n}} CB confirmado no período" : "{{n}} CB confirmados no período", { n: chargebacksInPeriod.length })}
                    </p>
                  </CardContent>
                </Card>
              </>
            )}

            {!isTelecom && (
            <Card
              className="group cursor-pointer transition-colors hover:bg-muted/50"
              onClick={() => setDetailView("received")}
            >
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{t("Recebido")}</CardTitle>
                <div className="flex items-center gap-1">
                  <TrendingUp className="h-4 w-4 text-emerald-500" />
                  <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <Skeleton className="h-8 w-24" />
                ) : (
                  <div className="text-xl font-bold text-emerald-600 md:text-2xl dark:text-emerald-400">{formatCurrency(stats.totalReceived)}</div>
                )}
                <p className="text-xs text-muted-foreground">{hasFilters ? t("No período") : t("Total recebido")}</p>
              </CardContent>
            </Card>
            )}

            {!isTelecom && (
            <Card
              className="group cursor-pointer transition-colors hover:bg-muted/50"
              onClick={() => setDetailView("pending")}
            >
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{t("Pendente")}</CardTitle>
                <div className="flex items-center gap-1">
                  <Clock className="h-4 w-4 text-amber-500" />
                  <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <Skeleton className="h-8 w-24" />
                ) : (
                  <div className="text-xl font-bold text-amber-600 md:text-2xl dark:text-amber-400">{formatCurrency(stats.totalPending)}</div>
                )}
                <p className="text-xs text-muted-foreground">{t("Total por receber")}</p>
              </CardContent>
            </Card>
            )}

            {!isTelecom && (
            <Card
              className="group cursor-pointer transition-colors hover:bg-muted/50"
              onClick={() => setDetailView("overdue")}
            >
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{t("Atrasados")}</CardTitle>
                <div className="flex items-center gap-1">
                  <AlertTriangle className="h-4 w-4 text-orange-500" />
                  <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <Skeleton className="h-8 w-24" />
                ) : (
                  <div className="text-xl font-bold text-orange-600 md:text-2xl dark:text-orange-400">{formatCurrency(stats.totalOverdue)}</div>
                )}
                <p className="text-xs text-muted-foreground">{t("{{n}} pagamento(s)", { n: stats.overdueCount })}</p>
              </CardContent>
            </Card>
            )}

            <Card
              className="group cursor-pointer transition-colors hover:bg-muted/50"
              onClick={() => setDetailView("expenses")}
            >
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{t("Despesas")}</CardTitle>
                <div className="flex items-center gap-1">
                  <TrendingDown className="h-4 w-4 text-destructive" />
                  <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <Skeleton className="h-8 w-24" />
                ) : (
                  <div className="text-xl font-bold text-destructive md:text-2xl">{formatCurrency(stats.totalExpenses)}</div>
                )}
                <p className="text-xs text-muted-foreground">{hasFilters ? t("No período") : t("Total")}</p>
              </CardContent>
            </Card>

            <Card
              className="group cursor-pointer transition-colors hover:bg-muted/50"
              onClick={() => setDetailView("balance")}
            >
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{t("Balanço")}</CardTitle>
                <div className="flex items-center gap-1">
                  <Scale className="h-4 w-4 text-primary" />
                  <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <Skeleton className="h-8 w-24" />
                ) : (
                  <div className={`text-xl font-bold md:text-2xl ${balanceShown >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}>
                    {formatCurrency(balanceShown)}
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  {isTelecom ? t("Valor da Organização − Despesas") : t("Recebido - Despesas")}
                </p>
              </CardContent>
            </Card>

            {!isTelecom && (
            <Card
              className="group cursor-pointer transition-colors hover:bg-muted/50"
              onClick={() => setDetailView("dueSoon")}
            >
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{t("A Vencer (7 dias)")}</CardTitle>
                <div className="flex items-center gap-1">
                  <CalendarDays className="h-4 w-4 text-blue-500" />
                  <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <Skeleton className="h-8 w-24" />
                ) : (
                  <div className="text-xl font-bold text-blue-600 md:text-2xl dark:text-blue-400">{formatCurrency(stats.dueSoon)}</div>
                )}
                <p className="text-xs text-muted-foreground">{t("{{n}} pagamento(s)", { n: stats.dueSoonCount })}</p>
              </CardContent>
            </Card>
            )}

            <Card
              className="group cursor-pointer transition-colors hover:bg-muted/50"
              onClick={() => setDetailView("myCommissions")}
            >
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{selectedCommissionUserId ? t('Comissão do vendedor') : t('As Minhas Comissões')}</CardTitle>
                <div className="flex items-center gap-1">
                  <Percent className="h-4 w-4 text-emerald-500" />
                  <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
              </CardHeader>
              <CardContent>
                <div className="text-xl font-bold text-emerald-600 md:text-2xl dark:text-emerald-400">
                  {formatCurrency(myConfirmedTotal)}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("Confirmadas")}
                  {myPendingTotal > 0 && (
                    <span className="ml-1">· {t("{{value}} pendentes", { value: formatCurrency(myPendingTotal) })}</span>
                  )}
                </p>
              </CardContent>
            </Card>

            {isAdmin && (
              <Card
                className="group cursor-pointer transition-colors hover:bg-muted/50"
                onClick={() => setDetailView("commissions")}
              >
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">{t("Comissões")}</CardTitle>
                  <div className="flex items-center gap-1">
                    <Percent className="h-4 w-4 text-primary" />
                    <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="text-xl font-bold text-primary md:text-2xl">
                    {formatCurrency(teamCommissionTotal)}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {/* Telecom: "Marcar como paga" already exists on each sale, so
                        say how much of this has actually left the account. */}
                    {isTelecom && teamCommissionTotal > 0
                      ? t("{{paid}} pagas · {{pending}} por pagar", { paid: formatCurrency(teamPaidTotal), pending: formatCurrency(Math.max(teamCommissionTotal - teamPaidTotal, 0)) })
                      : teamSalesCount > 0
                        ? t(hasFilters ? "{{n}} venda(s) no período" : "{{n}} venda(s) no total", { n: teamSalesCount })
                        : t("Equipa")}
                  </p>
                </CardContent>
              </Card>
            )}

            {/* The operator's gross belongs here and nowhere else: this is the
                only place the margin the organization keeps makes sense. */}
            {isAdmin && isTelecom && (
              <Card
                className="group cursor-pointer transition-colors hover:bg-muted/50"
                role="button"
                tabIndex={0}
                onClick={() => setDetailView("organizationValue")}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setDetailView("organizationValue");
                  }
                }}
              >
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">{t("Valor da Organização")}</CardTitle>
                  <div className="flex items-center gap-1">
                    <Building2 className="h-4 w-4 text-amber-500" />
                    <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="text-xl font-bold text-amber-600 md:text-2xl dark:text-amber-400">
                    {formatCurrency(orgMarginTotal)}
                  </div>
                  {/* Same earned-sale basis as gross and team commission. */}
                  <p className="text-xs text-muted-foreground">
                    {t("{{n}} vendas ativas ou instaladas", { n: generalTeamCommission?.count ?? 0 })}
                  </p>
                </CardContent>
              </Card>
            )}
          </div>

          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px] xl:items-start">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  {hasFilters ? t("Fluxo de Caixa (período selecionado)") : t("Fluxo de Caixa (últimos 30 dias)")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <Skeleton className="h-64 w-full" />
                ) : (
                  <div className="h-[180px] sm:h-[250px]">
                    <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="colorReceived" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="colorScheduled" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="colorOverdue" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#f97316" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="#f97316" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                      <XAxis
                        dataKey="dateLabel"
                        tick={{ fontSize: 12 }}
                        tickLine={false}
                        axisLine={false}
                        interval="preserveStartEnd"
                      />
                      <YAxis
                        tick={{ fontSize: 12 }}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(value) => `€${value}`}
                      />
                      <Tooltip
                        formatter={(value: number) => formatCurrency(value)}
                        labelFormatter={(label) => label}
                        contentStyle={{
                          backgroundColor: "hsl(var(--background))",
                          border: "1px solid hsl(var(--border))",
                          borderRadius: "8px",
                        }}
                      />
                      <Legend />
                      <Area
                        type="monotone"
                        dataKey="received"
                        name={t("Recebido")}
                        stroke="#10b981"
                        fillOpacity={1}
                        fill="url(#colorReceived)"
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="scheduled"
                        name={t("Agendado")}
                        stroke="#3b82f6"
                        fillOpacity={1}
                        fill="url(#colorScheduled)"
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="overdue"
                        name={t("Atrasados")}
                        stroke="#f97316"
                        fillOpacity={1}
                        fill="url(#colorOverdue)"
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="expenses"
                        name={t("Despesas")}
                        stroke="#ef4444"
                        fillOpacity={0.3}
                        fill="#ef4444"
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>

            <RenewalAlertsWidget />
          </div>
            </>
          )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="contas" className="mt-0">
          <BankAccountsTab />
        </TabsContent>

        <TabsContent value="faturas" className="mt-0">
          <InvoicesContent />
        </TabsContent>

        {isTelecom && (
          <TabsContent value="chargebacks" className="mt-0">
            <ChargebacksTab />
          </TabsContent>
        )}

        <TabsContent value="outros" className="mt-0">
          <InternalRequests />
        </TabsContent>

      </Tabs>
    </div>
  );
}
