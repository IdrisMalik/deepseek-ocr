/** Extracted-text pane: result tabs, editor, stats and export actions. */
import { currentText, richLayoutRetryItems, state, successfulItems } from '../../app/state.js';
import { t } from '../../i18n/index.js';
import { describeStats, hasTruncatedPages, safeFileStem } from '../../utils/format.js';

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

export function renderResult(): void {
  const main = el<HTMLElement>('main');
  const panel = el<HTMLElement>('resultPanel');
  const tabs = el<HTMLDivElement>('resultTabs');
  const status = el<HTMLSpanElement>('resultStatus');
  const editor = el<HTMLTextAreaElement>('textEditor');
  const stats = el<HTMLSpanElement>('textStats');
  const truncatedNotice = el<HTMLElement>('truncatedNotice');
  const layoutRetry = el<HTMLButtonElement>('layoutRetryButton');
  const revert = el<HTMLButtonElement>('revertButton');
  const done = successfulItems();

  if (done.length === 0 || state.activeId === null) {
    panel.hidden = true;
    main.classList.remove('has-result');
    editor.value = '';
    editor.readOnly = false;
    editor.dataset.exportTitle = t('ocrOutput');
    stats.textContent = t('emptyStats');
    truncatedNotice.hidden = true;
    layoutRetry.hidden = true;
    return;
  }

  // Keep the active tab valid.
  if (done.length === 1) {
    state.activeId = done[0].id;
  } else if (state.activeId !== 'all' && !done.some((item) => item.id === state.activeId)) {
    state.activeId = done.length > 1 ? 'all' : done[0].id;
  }

  panel.hidden = false;
  main.classList.add('has-result');

  // Tabs only appear when they help: more than one result.
  const focused = document.activeElement as HTMLElement | null;
  const focusedTabId = focused?.classList.contains('result-tab') ? focused.dataset.id : undefined;
  tabs.hidden = done.length < 2;
  tabs.replaceChildren();
  if (done.length >= 2) {
    const makeTab = (id: string, label: string) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = `result-tab${state.activeId === id ? ' active' : ''}`;
      tab.dataset.id = id;
      tab.textContent = label;
      tab.setAttribute('aria-pressed', String(state.activeId === id));
      tab.addEventListener('click', () => {
        state.activeId = id;
        renderResult();
      });
      tabs.appendChild(tab);
    };
    makeTab('all', t('allFiles'));
    done.forEach((item) => makeTab(item.id, item.name));

    // Rebuilding tabs destroys the focused node; keep keyboard position stable.
    if (focusedTabId) {
      const restored = Array.from(tabs.querySelectorAll<HTMLButtonElement>('.result-tab')).find(
        (tab) => tab.dataset.id === focusedTabId
      );
      restored?.focus();
    }
  }

  const active = state.items.find((i) => i.id === state.activeId) ?? null;
  // A successful replacement clears the prior edit, so do not accept edits that
  // would be silently overwritten while the active result is in flight.
  const activeBusy =
    state.activeId === 'all'
      ? state.processing
      : active !== null &&
        active.result !== null &&
        (active.status === 'ready' || active.status === 'processing');
  const truncated =
    state.activeId === 'all'
      ? hasTruncatedPages(done.map((item) => item.result))
      : active?.result
        ? hasTruncatedPages([active.result])
        : false;
  status.hidden = false;
  const nextStatus = truncated ? t('partial') : t('done');
  if (status.textContent !== nextStatus) status.textContent = nextStatus;
  status.className = `status-pill ${truncated ? 'warn' : 'ok'}`;

  const text = currentText();
  if (editor.value !== text) {
    editor.value = text;
    stats.textContent = describeStats(text);
  }
  editor.readOnly = activeBusy;
  truncatedNotice.hidden = !truncated;
  layoutRetry.hidden = richLayoutRetryItems().length === 0;
  layoutRetry.disabled = state.processing;
  revert.hidden =
    state.activeId === 'all' ? state.combinedEdit == null : active?.editedText == null;

  editor.dataset.exportTitle =
    state.activeId === 'all' ? t('ocrAllResults') : safeFileStem(active?.name ?? t('ocrOutput'));
}
