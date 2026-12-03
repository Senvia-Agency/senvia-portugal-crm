import { useEffect, useRef, useState } from 'react';
import { CalendarClock, Calculator, ListChecks } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { ManualCommissionEditor } from '@/components/sales/ManualCommissionEditor';
import { AMOUNT_ONLY_TEMPLATE, draftFromTemplate, draftToTemplate, isAmountOnlyTemplate, type DraftToken } from '@/lib/manual-commission';

/** How the seller enters a manual commission on the sale. */
type InputMode = 'amount' | 'free' | 'model';
import type { CatalogProduct } from '@/types/proposals';
import { useLanguage } from '@/i18n';

const DEFAULT_TEMPLATE: DraftToken[] = [
  { t: 'num', v: null, label: 'Valor', slot: true },
  { t: 'op', v: '*' },
  { t: 'num', v: 0.15 },
];

/**
 * How this product pays the seller: by the catalog rules or by a sum the
 * seller builds on the sale (optionally from a model), and monthly or weekly.
 * docs/comissao-manual-contrato.md.
 */
export function ManualCommissionSettings({ product, onCommit, immediate }: {
  readonly product: CatalogProduct;
  readonly onCommit: (updates: Partial<CatalogProduct>) => void;
  /** A draft held in memory (new product): pass the model on at once, no save delay. */
  readonly immediate?: boolean;
}) {
  const { t } = useLanguage();
  const manual = !!product.manual_commission;
  const savedTemplate = product.manual_commission_template;
  const amountOnly = isAmountOnlyTemplate(savedTemplate);
  const [draft, setDraft] = useState<DraftToken[]>(() => (savedTemplate?.length && !amountOnly ? draftFromTemplate(savedTemplate) : DEFAULT_TEMPLATE));
  const [inputMode, setInputMode] = useState<InputMode>(amountOnly ? 'amount' : savedTemplate?.length ? 'model' : 'free');
  const templateOn = inputMode === 'model';
  const template = draftToTemplate(draft);

  // The model is saved by itself, a moment after the last change, once valid.
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const templateKey = template ? JSON.stringify(template) : null;
  const pending = useRef<number | null>(null);
  const pendingValue = useRef<string | null>(null);
  const lastSaved = useRef(JSON.stringify(savedTemplate ?? null));
  const flush = () => {
    if (pending.current) window.clearTimeout(pending.current);
    pending.current = null;
    const next = pendingValue.current;
    pendingValue.current = null;
    if (next && next !== lastSaved.current) {
      lastSaved.current = next;
      commitRef.current({ manual_commission_template: JSON.parse(next) });
    }
  };
  useEffect(() => {
    if (!manual || !templateOn || !templateKey || templateKey === lastSaved.current) return;
    pendingValue.current = templateKey;
    if (pending.current) window.clearTimeout(pending.current);
    pending.current = window.setTimeout(flush, immediate ? 0 : 700);
  }, [manual, templateOn, templateKey, immediate]);
  // Closing the product right after typing still saves the model.
  useEffect(() => () => flush(), []);

  return (
    <section className="space-y-4 rounded-xl border p-4">
      <div className="space-y-2">
        <Label className="flex items-center gap-2 text-sm font-semibold"><Calculator className="h-4 w-4 text-primary" />{t('Como se calcula a comissão')}</Label>
        <ToggleGroup type="single" variant="outline" value={manual ? 'manual' : 'rules'}
          onValueChange={(value) => {
            if (!value) return;
            // A product turned manual for the first time starts with "Só o valor".
            if (value === 'manual' && !savedTemplate?.length && !manual) {
              setInputMode('amount');
              lastSaved.current = JSON.stringify(AMOUNT_ONLY_TEMPLATE);
              onCommit({ manual_commission: true, manual_commission_template: AMOUNT_ONLY_TEMPLATE });
              return;
            }
            onCommit({ manual_commission: value === 'manual' });
          }}
          className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <ToggleGroupItem value="rules" className="h-auto flex-col items-start gap-0.5 whitespace-normal px-3 py-2.5 text-left data-[state=on]:border-primary data-[state=on]:bg-primary/5">
            <span className="text-sm font-medium">{t('Pelas regras do catálogo')}</span>
            <span className="text-xs font-normal text-muted-foreground">{t('Linhas de comissão, escalões e cartões extra, como hoje.')}</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="manual" className="h-auto flex-col items-start gap-0.5 whitespace-normal px-3 py-2.5 text-left data-[state=on]:border-primary data-[state=on]:bg-primary/5">
            <span className="text-sm font-medium">{t('Manual')}</span>
            <span className="text-xs font-normal text-muted-foreground">{t('O vendedor lança a comissão na venda: só o valor, ou com uma conta.')}</span>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {manual && (
        <div className="space-y-3 border-t pt-4">
          <div className="space-y-2">
            <Label className="flex items-center gap-2 text-sm font-medium"><ListChecks className="h-4 w-4" />{t('Como o vendedor lança')}</Label>
            <ToggleGroup type="single" variant="outline" value={inputMode}
              onValueChange={(value) => {
                if (!value || value === inputMode) return;
                const next = value as InputMode;
                setInputMode(next);
                if (next === 'model') return; // the model saves itself once valid
                if (pending.current) window.clearTimeout(pending.current);
                pending.current = null;
                pendingValue.current = null;
                const template = next === 'amount' ? AMOUNT_ONLY_TEMPLATE : null;
                lastSaved.current = JSON.stringify(template);
                onCommit({ manual_commission_template: template });
              }}
              className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <ToggleGroupItem value="amount" className="h-auto flex-col items-start gap-0.5 whitespace-normal px-3 py-2.5 text-left data-[state=on]:border-primary data-[state=on]:bg-primary/5">
                <span className="text-sm font-medium">{t('Só o valor')}</span>
                <span className="text-xs font-normal text-muted-foreground">{t('O vendedor escreve quanto vai receber, sem conta.')}</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="free" className="h-auto flex-col items-start gap-0.5 whitespace-normal px-3 py-2.5 text-left data-[state=on]:border-primary data-[state=on]:bg-primary/5">
                <span className="text-sm font-medium">{t('Conta livre')}</span>
                <span className="text-xs font-normal text-muted-foreground">{t('O vendedor monta a conta com números e + − × ÷.')}</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="model" className="h-auto flex-col items-start gap-0.5 whitespace-normal px-3 py-2.5 text-left data-[state=on]:border-primary data-[state=on]:bg-primary/5">
                <span className="text-sm font-medium">{t('Modelo de conta')}</span>
                <span className="text-xs font-normal text-muted-foreground">{t('Conta fixa, por exemplo Valor × 0,15: o vendedor só preenche as caixas.')}</span>
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          {templateOn && (
            <ManualCommissionEditor mode="template" tokens={draft} onChange={setDraft} />
          )}
          {templateOn && !template && (
            <p className="text-xs text-destructive">{t('Preencha os números fixos para o modelo ficar guardado.')}</p>
          )}
        </div>
      )}

      <div className="space-y-2 border-t pt-4">
        <Label className="flex items-center gap-2 text-sm font-medium"><CalendarClock className="h-4 w-4" />{t('Pagamento da comissão')}</Label>
        <ToggleGroup type="single" variant="outline" value={product.commission_payout === 'weekly' ? 'weekly' : 'monthly'}
          onValueChange={(value) => { if (value) onCommit({ commission_payout: value as 'monthly' | 'weekly' }); }}
          className="grid grid-cols-2 gap-2 sm:max-w-md">
          <ToggleGroupItem value="monthly" className="data-[state=on]:border-primary data-[state=on]:bg-primary/5">{t('Mensal')}</ToggleGroupItem>
          <ToggleGroupItem value="weekly" className="data-[state=on]:border-primary data-[state=on]:bg-primary/5">{t('Semanal, paga à terça')}</ToggleGroupItem>
        </ToggleGroup>
        {product.commission_payout === 'weekly' && (
          <p className="text-xs text-muted-foreground">{t('Instalada ou ativa até sexta às 13h, paga na terça seguinte. Depois disso, na terça da semana a seguir. Este serviço tem de ser vendido numa venda à parte dos serviços mensais.')}</p>
        )}
      </div>
    </section>
  );
}
