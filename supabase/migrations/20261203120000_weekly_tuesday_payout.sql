-- Comissão semanal (BDS, "Parceria Soluções diferentes"), pedido do Thiago de 03/12/2026:
--   a venda instalada/ativa até sexta às 13h (Lisboa) é paga na terça seguinte;
--   depois desse fecho (ex.: sexta à tarde ou sábado) cai na terça da semana a seguir.
--   O que ainda não estava pago passa, no mínimo, para 08/12/2026 (primeira terça da regra).
-- Também: sales.installed_at (momento em que a venda passa a instalada/ativa) e
-- discount_date em bds_manual_chargebacks e sale_chargebacks (dia em que o chargeback é descontado).
-- Só acrescenta colunas e substitui uma função (cópia da produção de 03/12 com o ramo semanal novo).
--
-- Reverter: repor set_sale_commission_payment_month a partir do backup de 03/12 e recriar
-- trg_sale_commission_payment_month com a lista de colunas antiga (sem installed_at);
-- DROP TRIGGER sales_installed_at_trg, bds_manual_chargeback_discount_month_trg e
-- sale_chargeback_discount_month_trg; as
-- colunas novas podem ficar (não são lidas por mais nada).

-- 1. Momento da instalação ----------------------------------------------------------

ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS installed_at timestamptz;
COMMENT ON COLUMN public.sales.installed_at IS
  'Momento em que a venda passou a instalada ou ativa (preenchido por sales_installed_at_trg).';

CREATE OR REPLACE FUNCTION public.set_sale_installed_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.telecom_status IN ('instalado', 'ativo') THEN
    IF TG_OP = 'INSERT' OR OLD.telecom_status IS NULL OR OLD.telecom_status NOT IN ('instalado', 'ativo') THEN
      NEW.installed_at := now();
    END IF;
  ELSE
    NEW.installed_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;

-- Nome começa por "sales_": corre antes de trg_sale_commission_payment_month (ordem alfabética).
DROP TRIGGER IF EXISTS sales_installed_at_trg ON public.sales;
CREATE TRIGGER sales_installed_at_trg
  BEFORE INSERT OR UPDATE OF telecom_status ON public.sales
  FOR EACH ROW EXECUTE FUNCTION public.set_sale_installed_at();

-- 2. Data de pagamento ---------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_sale_commission_payment_month()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  month_offset integer;
  reference_date date;
  weekly_lines integer;
  all_lines integer;
  reference_ts timestamp;
  cutoff_friday date;
  weekly_rule_since constant timestamptz := timestamptz '2026-12-03 00:00:00 Europe/Lisbon';
  weekly_rule_first_payday constant date := date '2026-12-08';
BEGIN
  -- Venda só com serviços de comissão semanal: fecha à sexta às 13h e paga na terça seguinte.
  -- Só as linhas que são serviços (objetos) contam, como no gatilho sales_manual_commission_trg.
  SELECT count(*) FILTER (WHERE line.value->>'commission_payout' = 'weekly'),
         count(*) FILTER (WHERE jsonb_typeof(line.value) = 'object')
    INTO weekly_lines, all_lines
  FROM jsonb_each(CASE WHEN jsonb_typeof(NEW.servicos_details) = 'object'
    THEN NEW.servicos_details ELSE '{}'::jsonb END) line;
  IF all_lines > 0 AND weekly_lines = all_lines AND NEW.commission_month_override IS NULL THEN
    NEW.commission_payment_month_offset := 0;
    -- Comissão já paga antes da regra nova: a data com que foi paga não muda.
    IF TG_OP = 'UPDATE' AND OLD.commission_paid_at IS NOT NULL
       AND OLD.commission_paid_at < weekly_rule_since THEN
      NEW.commission_expected_date := OLD.commission_expected_date;
      RETURN NEW;
    END IF;
    -- Venda telecom só tem data de pagamento depois de instalada ou ativa.
    IF NEW.telecom_status IS NOT NULL AND NEW.telecom_status NOT IN ('instalado', 'ativo') THEN
      NEW.commission_expected_date := NULL;
      RETURN NEW;
    END IF;
    -- Momento da instalação, na hora de Lisboa. Se a data de ativação foi
    -- escrita à mão (sem hora, ou diferente do dia em que se marcou instalada),
    -- vale essa data, contada como antes do fecho.
    IF NEW.installed_at IS NOT NULL AND (NEW.activation_date IS NULL
       OR NEW.activation_date = (NEW.installed_at AT TIME ZONE 'Europe/Lisbon')::date) THEN
      reference_ts := NEW.installed_at AT TIME ZONE 'Europe/Lisbon';
    ELSE
      reference_ts := coalesce(NEW.activation_date,
        (NEW.scheduled_install_date AT TIME ZONE 'Europe/Lisbon')::date,
        NEW.sale_date, CURRENT_DATE)::timestamp;
    END IF;
    -- A semana fecha à sexta às 13h; paga-se na terça seguinte.
    cutoff_friday := reference_ts::date
      + ((5 - extract(isodow FROM reference_ts)::integer + 7) % 7);
    IF extract(isodow FROM reference_ts) = 5 AND reference_ts::time >= time '13:00' THEN
      cutoff_friday := cutoff_friday + 7;
    END IF;
    NEW.commission_expected_date := cutoff_friday + 4;
    -- Regra nova a partir de 03/12/2026: o que ainda não estava pago passa,
    -- no mínimo, para a primeira terça da regra (08/12/2026).
    IF NEW.commission_expected_date < weekly_rule_first_payday THEN
      NEW.commission_expected_date := weekly_rule_first_payday;
    END IF;
    RETURN NEW;
  END IF;

  IF EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = NEW.organization_id AND o.niche = 'telecom') THEN
    NEW.commission_payment_month_offset := 1;
    NEW.commission_expected_date := CASE
      WHEN NEW.telecom_status IN ('ativo', 'instalado') AND NEW.scheduled_install_date IS NOT NULL
        THEN (date_trunc('month', NEW.scheduled_install_date AT TIME ZONE 'Europe/Lisbon') + interval '1 month')::date
      ELSE NULL
    END;
    RETURN NEW;
  END IF;
  reference_date := NEW.activation_date;
  IF NEW.telecom_status = 'instalado' THEN
    reference_date := coalesce(reference_date, (NEW.scheduled_install_date AT TIME ZONE 'Europe/Lisbon')::date);
  END IF;

  IF NEW.commission_month_override IS NOT NULL THEN
    reference_date := coalesce(reference_date, NEW.sale_date);
    month_offset := CASE WHEN reference_date IS NULL THEN 1 ELSE
      (extract(year FROM NEW.commission_month_override)::integer - extract(year FROM reference_date)::integer) * 12
      + extract(month FROM NEW.commission_month_override)::integer - extract(month FROM reference_date)::integer
    END;
    NEW.commission_payment_month_offset := least(greatest(month_offset, 1), 24);
    NEW.commission_expected_date := date_trunc('month', NEW.commission_month_override)::date;
    RETURN NEW;
  END IF;

  SELECT coalesce(max(o.commission_payment_month_offset), 0) INTO month_offset
  FROM jsonb_each(CASE WHEN jsonb_typeof(NEW.servicos_details) = 'object'
    THEN NEW.servicos_details ELSE '{}'::jsonb END) line
  JOIN public.operators o ON o.id::text = line.value->>'operator_id'
    AND o.organization_id = NEW.organization_id;

  NEW.commission_payment_month_offset := month_offset;
  NEW.commission_expected_date := CASE
    WHEN month_offset = 0 THEN coalesce(reference_date, NEW.sale_date)
    WHEN NEW.telecom_status IN ('ativo', 'instalado') AND reference_date IS NOT NULL
      THEN (date_trunc('month', reference_date) + make_interval(months => month_offset))::date
    ELSE NULL
  END;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_sale_commission_payment_month ON public.sales;
CREATE TRIGGER trg_sale_commission_payment_month
  BEFORE INSERT OR UPDATE OF organization_id, servicos_details, telecom_status, activation_date,
    scheduled_install_date, sale_date, commission_payment_month_offset, commission_expected_date,
    commission_month_override, installed_at
  ON public.sales FOR EACH ROW EXECUTE FUNCTION public.set_sale_commission_payment_month();

-- Recalcular as vendas semanais ainda não pagas (só dispara o gatilho da data).
UPDATE public.sales s
   SET activation_date = s.activation_date
 WHERE s.commission_paid_at IS NULL
   AND jsonb_typeof(s.servicos_details) = 'object'
   AND EXISTS (SELECT 1 FROM jsonb_each(s.servicos_details) l WHERE l.value->>'commission_payout' = 'weekly');

-- 3. Dia de desconto dos chargebacks (manual e de venda) -------------------------------

ALTER TABLE public.bds_manual_chargebacks ADD COLUMN IF NOT EXISTS discount_date date;
ALTER TABLE public.sale_chargebacks ADD COLUMN IF NOT EXISTS discount_date date;
COMMENT ON COLUMN public.bds_manual_chargebacks.discount_date IS
  'Dia em que o chargeback é descontado ao comercial. Define também application_month.';
COMMENT ON COLUMN public.sale_chargebacks.discount_date IS
  'Dia em que o chargeback é descontado ao comercial. Define também application_month.';

CREATE OR REPLACE FUNCTION public.set_chargeback_discount_month()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  -- Com dia de desconto, o mês de aplicação é o desse dia (dia 1, como exige o CHECK),
  -- para as listas e totais por mês continuarem a funcionar.
  IF NEW.discount_date IS NOT NULL THEN
    NEW.application_month := date_trunc('month', NEW.discount_date)::date;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS bds_manual_chargeback_discount_month_trg ON public.bds_manual_chargebacks;
CREATE TRIGGER bds_manual_chargeback_discount_month_trg
  BEFORE INSERT OR UPDATE OF discount_date, application_month ON public.bds_manual_chargebacks
  FOR EACH ROW EXECUTE FUNCTION public.set_chargeback_discount_month();

DROP TRIGGER IF EXISTS sale_chargeback_discount_month_trg ON public.sale_chargebacks;
CREATE TRIGGER sale_chargeback_discount_month_trg
  BEFORE INSERT OR UPDATE OF discount_date, application_month ON public.sale_chargebacks
  FOR EACH ROW EXECUTE FUNCTION public.set_chargeback_discount_month();
