import { Check, ChevronDown, Package } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { filterChipClass } from '@/components/shared/filter-pills';
import { useServicosProducts } from '@/hooks/useServicosProducts';
import { useOperators } from '@/hooks/useOperators';
import { cn } from '@/lib/utils';
import type { CommissionFilters } from '@/lib/commission-filters';
import { useLanguage } from '@/i18n';

/**
 * Products: a catalog has dozens, so it is a searchable pick list (opt-in),
 * not a row of switches. Empty = every product.
 */
export function ProductFilter({ value, onChange, sidebar, pill }: {
  value: CommissionFilters;
  onChange: (next: CommissionFilters) => void;
  sidebar?: boolean;
  /** The Vendas filter row: a pill like Estado, Operadora and Tipo. */
  pill?: boolean;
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
          className={pill
            ? filterChipClass(picked.size > 0)
            : cn('flex h-8 w-full items-center gap-2 rounded-md border bg-background px-3 text-left text-xs sm:w-[200px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              sidebar && 'sm:w-full', picked.size > 0 && 'border-primary/40 bg-primary/10 text-primary')}
          aria-label={t('Filtrar por produto')}>
          <Package className={pill ? 'h-3.5 w-3.5' : 'h-4 w-4 shrink-0'} aria-hidden="true" />
          <span className={pill ? 'max-w-[10rem] truncate' : 'min-w-0 flex-1 truncate'}>{pill && picked.size === 0 ? t('Produto') : label}</span>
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
