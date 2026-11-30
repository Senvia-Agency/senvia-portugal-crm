import { describe, expect, test } from 'bun:test';
import { buildSaleTypeIds, DEFAULT_COMMISSION_FILTERS, hasCommissionFilters, saleMatchesCommissionFilters } from './commission-filters';
import type { CatalogProduct } from '@/types/proposals';

describe('buildSaleTypeIds', () => {
  test('uses the technology selected on a Fibra/Satélite sale', () => {
    const catalog: CatalogProduct[] = [{
      name: 'Fibra/Satélite',
      price: 200,
      has_commission: true,
      commission_pct: 30,
      // The catalog entry is intentionally broad. The sale-line technology
      // must take precedence over those generic tags when filtering.
      type_ids: ['fibra', 'satelite', 'cartoes'],
    }];
    const typeIdsForSale = buildSaleTypeIds(catalog);

    expect(typeIdsForSale({
      servicos_details: {
        'Fibra/Satélite': { tecnologia: 'fibra' },
      },
    })).toEqual(['fibra']);
    expect(typeIdsForSale({
      servicos_details: {
        'Fibra/Satélite': { tecnologia: 'satelite' },
      },
    })).toEqual(['satelite']);
  });
});

describe('product filter', () => {
  const sale = { servicos_details: { 'Parceria Soluções diferentes': {}, '1P': {} } };
  test('no product picked keeps every sale', () => {
    expect(saleMatchesCommissionFilters(sale, { ...DEFAULT_COMMISSION_FILTERS, products: [] })).toBe(true);
    expect(hasCommissionFilters({ ...DEFAULT_COMMISSION_FILTERS, products: [] })).toBe(false);
  });
  test('a sale stays when any of its products was picked', () => {
    expect(saleMatchesCommissionFilters(sale, { ...DEFAULT_COMMISSION_FILTERS, products: ['1P'] })).toBe(true);
    expect(saleMatchesCommissionFilters(sale, { ...DEFAULT_COMMISSION_FILTERS, products: ['3P'] })).toBe(false);
  });
  test('an older sale with only the product list is found too', () => {
    expect(saleMatchesCommissionFilters({ servicos_produtos: ['3P'] }, { ...DEFAULT_COMMISSION_FILTERS, products: ['3P'] })).toBe(true);
  });
});
