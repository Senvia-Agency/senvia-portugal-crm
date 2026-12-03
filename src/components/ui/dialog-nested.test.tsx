// A dialog opened from inside the sale dialog must not close it. The sale dialog is
// fullScreen and therefore non-modal: Radix closes it when focus leaves its React
// tree. Rendered BESIDE it, the inner dialog took the focus and the sale closed
// ("Lançar conta" did nothing). Rendered INSIDE it, the sale stays open.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
const g = globalThis as Record<string, unknown>;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'KeyboardEvent', 'MouseEvent', 'FocusEvent', 'PointerEvent', 'Event', 'CustomEvent', 'DocumentFragment', 'HTMLButtonElement', 'FocusEvent', 'UIEvent', 'EventTarget', 'NodeFilter', 'HTMLInputElement', 'SVGElement', 'Text'] as const) {
  Object.defineProperty(g, key, { value: (dom.window as unknown as Record<string, unknown>)[key], configurable: true, writable: true });
}
g.IS_REACT_ACT_ENVIRONMENT = true;
(dom.window as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
g.matchMedia = (dom.window as unknown as { matchMedia: unknown }).matchMedia;
g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Dialog, DialogContent, DialogTitle, DialogDescription } = await import('./dialog');
const { AlertDialog, AlertDialogContent, AlertDialogTitle, AlertDialogDescription, AlertDialogCancel } = await import('./alert-dialog');

function Harness({ inside, alert }: { inside: boolean; alert?: boolean }) {
  const [saleOpen, setSaleOpen] = React.useState(true);
  const [inner, setInner] = React.useState(false);
  const innerDialog = inner && (alert ? (
    <AlertDialog open onOpenChange={(o) => { if (!o) setInner(false); }}>
      <AlertDialogContent><AlertDialogTitle>Concluir</AlertDialogTitle><AlertDialogDescription>z</AlertDialogDescription><AlertDialogCancel id="inner-input">Cancelar</AlertDialogCancel></AlertDialogContent>
    </AlertDialog>
  ) : (
    <Dialog open onOpenChange={(o) => { if (!o) setInner(false); }}>
      <DialogContent><DialogTitle>Lançar</DialogTitle><DialogDescription>x</DialogDescription><input id="inner-input" autoFocus /></DialogContent>
    </Dialog>
  ));
  return (
    <>
      <span id="sale-state">{saleOpen ? 'open' : 'closed'}</span>
      <Dialog open={saleOpen} onOpenChange={setSaleOpen}>
        <DialogContent variant="fullScreen">
          <DialogTitle>Venda</DialogTitle><DialogDescription>y</DialogDescription>
          <button id="launch" onClick={() => setInner(true)}>Lançar conta</button>
          {inside && innerDialog}
        </DialogContent>
      </Dialog>
      {!inside && innerDialog}
    </>
  );
}

async function run(inside: boolean, alert = false) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => { root.render(<Harness inside={inside} alert={alert} />); });
  const launch = document.getElementById('launch') as HTMLButtonElement;
  launch.focus();
  await act(async () => { launch.click(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  const result = { sale: document.getElementById('sale-state')?.textContent, inner: !!document.getElementById('inner-input') };
  await act(async () => { root.unmount(); });
  host.remove();
  return result;
}

describe('dialog opened from the sale dialog', () => {
  test('beside the sale dialog it closes the sale (the bug)', async () => {
    const r = await run(false);
    assert.equal(r.sale, 'closed');
  });
  test('inside the sale dialog both stay open (the fix)', async () => {
    const r = await run(true);
    assert.equal(r.sale, 'open');
    assert.equal(r.inner, true);
  });
  test('a confirmation (AlertDialog) inside the sale dialog keeps the sale open too', async () => {
    assert.equal((await run(false, true)).sale, 'closed');
    const r = await run(true, true);
    assert.equal(r.sale, 'open');
    assert.equal(r.inner, true);
  });
});
