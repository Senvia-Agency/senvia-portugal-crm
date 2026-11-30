import { Toggle } from '@/components/ui/toggle';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Activity, Check, ChevronDown, Package, Radio, Tags, Users } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { useServicosProducts } from '@/hooks/useServicosProducts';
import { useProductTypes } from '@/hooks/useProductTypes';
import { useOperators } from '@/hooks/useOperators';
import { useTeamMembers } from '@/hooks/useTeam';
import { cn } from '@/lib/utils';
import { NO_OPERATOR, NO_TYPE, type CommissionFilters } from '@/lib/commission-filters';
import { TELECOM_STATUSES, TELECOM_STATUS_LABELS, type TelecomStatus } from '@/types/sales';
import type { ReactNode } from 'react';
import { useLanguage } from '@/i18n';

/**
 * Every switch carries its own colour, so a glance at the bar says which
 * operator or state is off without reading the labels. Written out in full
 * because Tailwind only keeps class names it can see in the source — a
 * template string like `bg-${tone}-500/15` is purged from the build.
 *
 * The `data-[state=on]:` copies are not redundant: Toggle ships its own
 * `data-[state=on]:bg-accent`, and an attribute selector outranks a plain
 * class, so the tone has to be restated in the same form to win.
 */
const OPERATOR_TONES = [
  'border-violet-500/40 bg-violet-500/15 text-violet-600 data-[state=on]:bg-violet-500/15 data-[state=on]:text-violet-600 dark:text-violet-400 dark:data-[state=on]:text-violet-400',
  'border-sky-500/40 bg-sky-500/15 text-sky-600 data-[state=on]:bg-sky-500/15 data-[state=on]:text-sky-600 dark:text-sky-400 dark:data-[state=on]:text-sky-400',
  'border-teal-500/40 bg-teal-500/15 text-teal-600 data-[state=on]:bg-teal-500/15 data-[state=on]:text-teal-600 dark:text-teal-400 dark:data-[state=on]:text-teal-400',
  'border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-600 data-[state=on]:bg-fuchsia-500/15 data-[state=on]:text-fuchsia-600 dark:text-fuchsia-400 dark:data-[state=on]:text-fuchsia-400',
  'border-orange-500/40 bg-orange-500/15 text-orange-600 data-[state=on]:bg-orange-500/15 data-[state=on]:text-orange-600 dark:text-orange-400 dark:data-[state=on]:text-orange-400',
  'border-indigo-500/40 bg-indigo-500/15 text-indigo-600 data-[state=on]:bg-indigo-500/15 data-[state=on]:text-indigo-600 dark:text-indigo-400 dark:data-[state=on]:text-indigo-400',
];

/** The neutral one, for lines that carry no operator at all. */
const NO_OPERATOR_TONE =
  'border-slate-400/40 bg-slate-400/15 text-slate-600 data-[state=on]:bg-slate-400/15 data-[state=on]:text-slate-600 dark:text-slate-300 dark:data-[state=on]:text-slate-300';

/** Same hues as the state badges everywhere else (TELECOM_STATUS_COLORS). */
const STATUS_TONES: Record<TelecomStatus, string> = {
  pendente: 'border-amber-500/40 bg-amber-500/15 text-amber-600 data-[state=on]:bg-amber-500/15 data-[state=on]:text-amber-600 dark:text-amber-400 dark:data-[state=on]:text-amber-400',
  em_instalacao: 'border-blue-500/40 bg-blue-500/15 text-blue-600 data-[state=on]:bg-blue-500/15 data-[state=on]:text-blue-600 dark:text-blue-400 dark:data-[state=on]:text-blue-400',
  ativo: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-600 data-[state=on]:bg-emerald-500/15 data-[state=on]:text-emerald-600 dark:text-emerald-400 dark:data-[state=on]:text-emerald-400',
  instalado: 'border-emerald-700/40 bg-emerald-700/15 text-emerald-700 data-[state=on]:bg-emerald-700/15 data-[state=on]:text-emerald-700 dark:text-emerald-300 dark:data-[state=on]:text-emerald-300',
  anulado: 'border-slate-500/40 bg-slate-500/15 text-slate-600 data-[state=on]:bg-slate-500/15 data-[state=on]:text-slate-600 dark:text-slate-300 dark:data-[state=on]:text-slate-300',
  cancelado: 'border-red-500/40 bg-red-500/15 text-red-600 data-[state=on]:bg-red-500/15 data-[state=on]:text-red-600 dark:text-red-400 dark:data-[state=on]:text-red-400',
};

/**
 * Products: a catalog has dozens, so it is a searchable pick list (opt-in),
 * not a row of switches. Empty = every product.
 */
function ProductFilter({ value, onChange, sidebar }: {
  value: CommissionFilters;
  onChange: (next: CommissionFilters) => void;
  sidebar?: boolean;
}) {
  const { t } = useLanguage();
  const { catalog } = useServicosProducts();
  const { data: operators = [] } = useOperators();
  const picked = new Set(value.products ?? []);
  const operatorName = new Map(operators.map((o) => [o.id, o.name]));
  // One option per product name; the same name can exist once per operator.
  const options = [...new Map((catalog ?? []).map((product) => [product.name, product])).keys()]
    .sort((a, b) => a.localeCompare(b, 'pt'))
    .map((name) => ({
      name,
      operators: [...new Set((catalog ?? []).filter((c) => c.name === name && c.operator_id).map((c) => operatorName.get(c.operator_id!) ?? ''))].filter(Boolean).join(', '),
    }));
  // A product picked earlier and removed from the catalog since stays visible, so it can be unticked.
  for (const name of picked) if (!options.some((o) => o.name === name)) options.push({ name, operators: '' });
  const toggle = (name: string) => {
    const next = new Set(picked);
    if (next.has(name)) next.delete(name); else next.add(name);
    onChange({ ...value, products: [...next] });
  };
  const label = picked.size === 0 ? t('Todos os produtos') : picked.size === 1 ? [...picked][0] : t('{{n}} produtos', { n: picked.size });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button"
          className={cn('flex h-8 w-full items-center gap-2 rounded-md border bg-background px-3 text-left text-xs sm:w-[200px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            sidebar && 'sm:w-full', picked.size > 0 && 'border-primary/40 bg-primary/10 text-primary')}
          aria-label={t('Filtrar por produto')}>
          <Package className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command>
          <CommandInput placeholder={t('Pesquisar produto…')} />
          <CommandList className="max-h-72">
            <CommandEmpty>{t('Nenhum produto encontrado.')}</CommandEmpty>
            <CommandGroup>
              {options.map((option) => {
                const on = picked.has(option.name);
                return (
                  <CommandItem key={option.name} value={`${option.name} ${option.operators}`} onSelect={() => toggle(option.name)} className="gap-2">
                    <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded border', on ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40')}>
                      {on && <Check className="h-3 w-3" />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{option.name}</span>
                    {option.operators && <span className="shrink-0 text-[11px] text-muted-foreground">{option.operators}</span>}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
          {picked.size > 0 && (
            <div className="border-t p-1">
              <Button type="button" variant="ghost" size="sm" className="h-8 w-full text-xs" onClick={() => onChange({ ...value, products: [] })}>
                {t('Todos os produtos')}
              </Button>
            </div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** How a switch looks once it has been turned off — colour drains out of it. */
const OFF_TONE = 'border-dashed border-border bg-transparent text-muted-foreground line-through opacity-55';

/**
 * Operator, state and seller filters for the commission cards. Operators and
 * states start ON; clicking one switches it off, so "everything except Digi"
 * is a single click rather than N-1 of them.
 */
/** One short label per active commission filter, for a pinned bar's chips. */
export function useCommissionFilterChips(value: CommissionFilters | undefined): string[] {
  const { t: translate } = useLanguage();
  const { data: operators = [] } = useOperators();
  const { data: members = [] } = useTeamMembers();
  const { byId: typeById } = useProductTypes();
  if (!value) return [];
  const chips: string[] = [];
  const opName = new Map(operators.map((o) => [o.id, o.name]));
  for (const id of value.excludedOperators) chips.push(`− ${id === NO_OPERATOR ? translate('Sem operadora') : (opName.get(id) ?? id)}`);
  for (const st of value.excludedStatuses ?? []) chips.push(`− ${TELECOM_STATUS_LABELS[st as TelecomStatus] ? translate(TELECOM_STATUS_LABELS[st as TelecomStatus]) : st}`);
  for (const t of value.excludedTypes ?? []) chips.push(`− ${t === NO_TYPE ? translate('Sem tipo') : (typeById.get(t)?.name ?? t)}`);
  for (const name of value.products ?? []) chips.push(name);
  if (value.userId) chips.push(members.find((m) => m.user_id === value.userId)?.full_name ?? translate('vendedor'));
  return chips;
}

export function CommissionFiltersBar({
  value,
  onChange,
  className,
  periodFilter,
  sidebar = false,
}: {
  value: CommissionFilters;
  onChange: (next: CommissionFilters) => void;
  className?: string;
  periodFilter?: ReactNode;
  sidebar?: boolean;
}) {
  const { t } = useLanguage();
  const { data: operators = [] } = useOperators();
  const { data: members = [] } = useTeamMembers();
  const { active: productTypes } = useProductTypes();
  const excluded = new Set(value.excludedOperators);
  const excludedStatuses = new Set(value.excludedStatuses ?? []);
  const excludedTypes = new Set(value.excludedTypes ?? []);

  const toggleOperator = (key: string) => {
    const next = new Set(excluded);
    if (next.has(key)) next.delete(key); else next.add(key);
    onChange({ ...value, excludedOperators: [...next] });
  };
  const toggleStatus = (key: string) => {
    const next = new Set(excludedStatuses);
    if (next.has(key)) next.delete(key); else next.add(key);
    onChange({ ...value, excludedStatuses: [...next] });
  };
  const toggleType = (key: string) => {
    const next = new Set(excludedTypes);
    if (next.has(key)) next.delete(key); else next.add(key);
    onChange({ ...value, excludedTypes: [...next] });
  };

  // The organization's real product types (Fibra, Satélite, Cartões, …),
  // not the old Energia / Outros Serviços pair.
  const typeSwitches = [
    ...productTypes.map((t, i) => ({ key: t.id, label: t.name, tone: OPERATOR_TONES[(i + 3) % OPERATOR_TONES.length] })),
    { key: NO_TYPE, label: t('Sem tipo'), tone: NO_OPERATOR_TONE },
  ];

  // The sidebar is a narrow column (Financeiro, Vendas): smaller chips and
  // labels, so a row of operators wraps inside it instead of widening it.
  const switchClass = (on: boolean, tone: string) =>
    cn(
      'rounded-full font-medium transition-all',
      sidebar ? 'h-6 min-w-0 px-2 text-[10.5px]' : 'h-7 px-2.5 text-[11px]',
      on ? tone : OFF_TONE,
    );
  const labelClass = cn(
    'flex items-center gap-1.5 font-medium text-muted-foreground',
    sidebar ? 'text-xs' : 'mr-1 text-sm',
  );
  const labelIconClass = sidebar ? 'h-3.5 w-3.5' : 'h-4 w-4';

  const operatorSwitches = [
    ...operators.map((o, i) => ({ key: o.id, label: o.name, tone: OPERATOR_TONES[i % OPERATOR_TONES.length] })),
    { key: NO_OPERATOR, label: t('Sem operadora'), tone: NO_OPERATOR_TONE },
  ];

  const sellerFilter = (
    <Select
      value={value.userId ?? 'all'}
      onValueChange={(v) => onChange({ ...value, userId: v === 'all' ? null : v })}
    >
      <SelectTrigger
        className={cn(
          'h-8 w-full text-xs sm:w-[200px]',
          sidebar && 'sm:w-full',
          value.userId && 'border-primary/40 bg-primary/10 text-primary',
        )}
      >
        <Users className="mr-2 h-4 w-4 shrink-0" />
        <SelectValue placeholder={t("Todos os vendedores")} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{t("Todos os vendedores")}</SelectItem>
        {members.map((m) => (
          <SelectItem key={m.user_id} value={m.user_id}>{m.full_name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {/* In the sidebar these are COLUMNS, and a column must not wrap: in a
          wrapping column Chrome sizes the line to its widest child's natural
          width (the period field with its ×), and every filter stretched past
          the card's edge and got cut. nowrap keeps them at the card's width. */}
      <div className={cn('flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center', sidebar && 'sm:flex-col sm:flex-nowrap sm:items-stretch sm:gap-3')}>
        {sidebar && periodFilter && (
          <div className="space-y-1">
            <span className="text-xs font-medium text-muted-foreground">{t("Período")}</span>
            {periodFilter}
          </div>
        )}
        {sidebar && (
          <div className="space-y-1">
            <span className="text-xs font-medium text-muted-foreground">{t("Vendedor")}</span>
            {sellerFilter}
          </div>
        )}
        {sidebar && (
          <div className="space-y-1">
            <span className="text-xs font-medium text-muted-foreground">{t("Produto")}</span>
            <ProductFilter value={value} onChange={onChange} sidebar />
          </div>
        )}
        <div className={sidebar ? 'space-y-1' : 'contents'}>
        <span className={labelClass}>
          <Radio className={labelIconClass} />
          {t("Operadoras:")}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {operatorSwitches.map((s) => {
            const on = !excluded.has(s.key);
            return (
              <Toggle
                key={s.key}
                size="sm"
                variant="outline"
                pressed={on}
                onPressedChange={() => toggleOperator(s.key)}
                aria-label={on ? t('Esconder {{name}}', { name: s.label }) : t('Mostrar {{name}}', { name: s.label })}
                className={switchClass(on, s.tone)}
              >
                {s.label}
              </Toggle>
            );
          })}
          {excluded.size > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-xs"
              onClick={() => onChange({ ...value, excludedOperators: [] })}
            >
              {t("Todas")}
            </Button>
          )}
        </div>
        </div>
        {!sidebar && sellerFilter}
        {!sidebar && <ProductFilter value={value} onChange={onChange} />}
        {!sidebar && periodFilter}
      </div>

      <div className={cn('flex flex-col gap-2 2xl:flex-row 2xl:flex-wrap 2xl:items-center 2xl:gap-x-6', sidebar && '2xl:flex-col 2xl:flex-nowrap 2xl:items-stretch 2xl:gap-3')}>
        <div className={cn('flex flex-wrap items-center gap-1', sidebar && 'flex-col flex-nowrap items-stretch')}>
          <span className={labelClass}>
            <Activity className={labelIconClass} />{t("Estado:")}
          </span>
          <div className="flex flex-wrap items-center gap-1">
          {TELECOM_STATUSES.map((st) => {
            const on = !excludedStatuses.has(st);
            return (
              <Toggle
                key={st}
                size="sm"
                variant="outline"
                pressed={on}
                onPressedChange={() => toggleStatus(st)}
                aria-label={on ? t('Esconder {{name}}', { name: t(TELECOM_STATUS_LABELS[st]) }) : t('Mostrar {{name}}', { name: t(TELECOM_STATUS_LABELS[st]) })}
                className={switchClass(on, STATUS_TONES[st])}
              >
                {t(TELECOM_STATUS_LABELS[st])}
              </Toggle>
            );
          })}
          {excludedStatuses.size > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={() => onChange({ ...value, excludedStatuses: [] })}
            >
              {t("Todos")}
            </Button>
          )}
          </div>
        </div>

        <div className={cn('flex flex-wrap items-center gap-1', sidebar && 'flex-col flex-nowrap items-stretch')}>
          <span className={labelClass}>
            <Tags className={labelIconClass} />{t("Tipos:")}
          </span>
          <div className="flex flex-wrap items-center gap-1">
          {typeSwitches.map((s) => {
            const on = !excludedTypes.has(s.key);
            return (
              <Toggle
                key={s.key}
                size="sm"
                variant="outline"
                pressed={on}
                onPressedChange={() => toggleType(s.key)}
                aria-label={on ? t('Esconder {{name}}', { name: s.label }) : t('Mostrar {{name}}', { name: s.label })}
                className={switchClass(on, s.tone)}
              >
                {s.label}
              </Toggle>
            );
          })}
          {excludedTypes.size > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={() => onChange({ ...value, excludedTypes: [] })}
            >
              {t("Todos")}
            </Button>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
