// The sale and the sale edit are fullScreen (non-modal) dialogs: Radix closes them when
// focus leaves their React tree. Any dialog they open must be rendered INSIDE their
// DialogContent, or opening it closes the sale (see src/components/ui/dialog-nested.test.tsx).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import ts from 'typescript';

function isInsideDialogContent(file: string, element: string): boolean {
  const source = readFileSync(join(import.meta.dirname, file), 'utf8');
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found = false;
  let inside = true;
  const tagName = (node: ts.Node) => (ts.isJsxElement(node) ? node.openingElement.tagName.getText(ast) : ts.isJsxSelfClosingElement(node) ? node.tagName.getText(ast) : null);
  const visit = (node: ts.Node, underContent: boolean) => {
    const name = tagName(node);
    if (name === element) { found = true; inside = inside && underContent; }
    ts.forEachChild(node, (child) => visit(child, underContent || name === 'DialogContent'));
  };
  visit(ast, false);
  assert.ok(found, `${element} not rendered in ${file}`);
  return inside;
}

describe('dialogs opened from the sale stay inside its content', () => {
  test('Editar venda: Corrigir conta', () => {
    assert.equal(isInsideDialogContent('EditSaleModal.tsx', 'ManualCommissionCorrectDialog'), true);
  });
  test('venda aberta: Corrigir/Lançar conta, confirmações e fatura', () => {
    for (const element of ['ManualCommissionCorrectDialog', 'AlertDialog', 'InvoiceDraftModal', 'SendInvoiceEmailModal', 'InvoiceDetailsModal', 'CreateCreditNoteModal']) {
      assert.equal(isInsideDialogContent('SaleDetailsModal.tsx', element), true, element);
    }
  });
});
