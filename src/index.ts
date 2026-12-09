import { bitable, FieldType, PermissionEntity, OperationType, ThemeModeType } from '@lark-base-open/js-sdk';
import type { ITable, IView, ITextField, IOpenSegment } from '@lark-base-open/js-sdk';
import './index.scss';

interface FieldOpt {
  id: string;
  name: string;
}

const $ = (id: string) => document.getElementById(id) as HTMLElement;

const els = {
  tableName: $('tableName') as HTMLSpanElement,
  fieldSelect: $('fieldSelect') as HTMLSelectElement,
  lineSelect: $('lineSelect') as HTMLSelectElement,
  prevBtn: $('prevBtn') as HTMLButtonElement,
  nextBtn: $('nextBtn') as HTMLButtonElement,
  posText: $('posText') as HTMLSpanElement,
  emptyTip: $('emptyTip') as HTMLDivElement,
  editPane: $('editPane') as HTMLTextAreaElement,
  statusBar: $('statusBar') as HTMLElement,
  fsBtn: $('fsBtn') as HTMLButtonElement,
  undoBtn: $('undoBtn') as HTMLButtonElement,
  redoBtn: $('redoBtn') as HTMLButtonElement,
  copyBtn: $('copyBtn') as HTMLButtonElement,
  topBtn: $('topBtn') as HTMLButtonElement,
  bottomBtn: $('bottomBtn') as HTMLButtonElement,
};

const state = {
  table: null as ITable | null,
  tableId: null as string | null,
  viewId: null as string | null,
  recordId: null as string | null,
  fieldId: null as string | null,
  fields: [] as FieldOpt[],
  viewRecordIds: [] as string[],
  canEdit: false,
  originalText: '',
  dirty: false,
  saveTimer: null as number | null,
  seq: 0,
  undoStack: [] as string[],
  redoStack: [] as string[],
};

const HISTORY_LIMIT = 50;

const SAVE_DELAY = 800;

function setStatus(text: string, kind: 'info' | 'ok' | 'error' = 'info') {
  els.statusBar.textContent = text;
  els.statusBar.dataset.kind = kind;
}

function segmentsToText(segs: IOpenSegment[] | null | undefined): string {
  if (!segs) return '';
  return segs.map((s) => (s as unknown as { text?: string }).text ?? '').join('');
}

function applyLineHeight(v: string) {
  els.editPane.style.lineHeight = v;
}

function applyTheme(theme: ThemeModeType) {
  document.documentElement.dataset.theme =
    theme === ThemeModeType.DARK ? 'dark' : 'light';
}

function updateHistoryButtons() {
  els.undoBtn.disabled = state.undoStack.length === 0;
  els.redoBtn.disabled = state.redoStack.length === 0;
}

// 记录一个撤销快照：保存点形成之前的旧版本
function pushUndoSnapshot(prevText: string) {
  state.undoStack.push(prevText);
  if (state.undoStack.length > HISTORY_LIMIT) state.undoStack.shift();
  state.redoStack = [];
  updateHistoryButtons();
}

function resetHistory() {
  state.undoStack = [];
  state.redoStack = [];
  updateHistoryButtons();
}

// 静默应用某版本：直接回写表格并更新状态，本身不再产生历史快照
async function applyValueSilently(target: string) {
  if (!state.table || !state.recordId || !state.fieldId) return;
  setStatus('保存中…');
  try {
    const field = await state.table.getFieldById<ITextField>(state.fieldId);
    els.editPane.value = target;
    await field.setValue(state.recordId, target);
    state.dirty = false;
    state.originalText = target;
    updateHistoryButtons();
    setStatus(`已保存　字符数：${target.length}`, 'ok');
  } catch (err) {
    setStatus(`保存失败：${err instanceof Error ? err.message : String(err)}`, 'error');
  }
}

async function undo() {
  if (state.undoStack.length === 0) return;
  const target = state.undoStack.pop() as string;
  state.redoStack.push(state.originalText);
  await applyValueSilently(target);
}

async function redo() {
  if (state.redoStack.length === 0) return;
  const target = state.redoStack.pop() as string;
  state.undoStack.push(state.originalText);
  await applyValueSilently(target);
}

async function loadFieldOptions() {
  if (!state.table) return;
  const metas = await state.table.getFieldMetaListByType(FieldType.Text);
  state.fields = metas.map((m) => ({ id: m.id, name: m.name }));
  els.fieldSelect.innerHTML = '';
  for (const f of state.fields) {
    const opt = document.createElement('option');
    opt.value = f.id;
    opt.textContent = f.name;
    els.fieldSelect.appendChild(opt);
  }
  if (state.fieldId && !state.fields.some((f) => f.id === state.fieldId)) {
    state.fieldId = state.fields[0]?.id ?? null;
  } else if (!state.fieldId) {
    state.fieldId = state.fields[0]?.id ?? null;
  }
  els.fieldSelect.value = state.fieldId ?? '';
}

async function loadViewRecords() {
  if (!state.table) {
    state.viewRecordIds = [];
    return;
  }
  let view: IView;
  if (state.viewId) {
    view = await state.table.getViewById(state.viewId);
  } else {
    view = await state.table.getActiveView();
  }
  const ids = await view.getVisibleRecordIdList();
  state.viewRecordIds = ids.filter((x): x is string => !!x);
}

function updateNav() {
  const idx = state.recordId ? state.viewRecordIds.indexOf(state.recordId) : -1;
  const total = state.viewRecordIds.length;
  els.posText.textContent = total === 0 ? '' : (idx >= 0 ? `${idx + 1} / ${total}` : `-- / ${total}`);
  els.prevBtn.disabled = idx <= 0;
  els.nextBtn.disabled = idx < 0 || idx >= state.viewRecordIds.length - 1;
}

async function doSave() {
  if (state.saveTimer) {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
  }
  if (!state.dirty || !state.table || !state.recordId || !state.fieldId) return;
  const text = els.editPane.value;
  setStatus('保存中…');
  try {
    const field = await state.table.getFieldById<ITextField>(state.fieldId);
    await field.setValue(state.recordId, text);
    pushUndoSnapshot(state.originalText);
    state.dirty = false;
    state.originalText = text;
    setStatus('已自动保存', 'ok');
  } catch (err) {
    setStatus(`保存失败：${err instanceof Error ? err.message : String(err)}`, 'error');
  }
}

function scheduleSave() {
  if (!state.canEdit) return;
  state.dirty = els.editPane.value !== state.originalText;
  if (!state.dirty) {
    setStatus('');
    return;
  }
  setStatus('未保存…');
  if (state.saveTimer) clearTimeout(state.saveTimer);
  state.saveTimer = window.setTimeout(doSave, SAVE_DELAY);
}

async function loadContent() {
  const seq = ++state.seq;
  if (!state.table || !state.tableId) {
    showEmpty('未获取到当前数据表。');
    return;
  }
  if (!state.recordId) {
    showEmpty('请在表格中点击一条记录或一个文本单元格，此处将完整展示并可直接修改该单元格内容。');
    return;
  }
  if (!state.fieldId) {
    showEmpty('当前数据表中没有可用的文本字段。');
    return;
  }

  try {
    const field = await state.table.getFieldById<ITextField>(state.fieldId);
    const segs = await field.getValue(state.recordId);
    if (seq !== state.seq) return;
    const text = segmentsToText(segs);

    const perm = await bitable.base.getPermission({
      entity: PermissionEntity.Cell,
      param: { tableId: state.tableId, recordId: state.recordId, fieldId: state.fieldId },
      type: OperationType.Editable,
    });
    if (seq !== state.seq) return;
    state.canEdit = perm;
    state.originalText = text;
    state.dirty = false;

    // 同一记录且正在输入时不覆盖用户内容
    if (!(state.dirty && els.editPane.value)) {
      els.editPane.value = text;
    }
    els.editPane.readOnly = !state.canEdit;

    els.emptyTip.hidden = true;
    els.editPane.hidden = false;

    const fieldName = state.fields.find((f) => f.id === state.fieldId)?.name ?? state.fieldId;
    setStatus(
      `字段：${fieldName}　字符数：${text.length}　${state.canEdit ? '可直接修改，自动保存' : '只读'}`,
      'info',
    );
    updateNav();
  } catch (err) {
    if (seq !== state.seq) return;
    setStatus(`读取失败：${err instanceof Error ? err.message : String(err)}`, 'error');
  }
}

function showEmpty(msg: string) {
  els.emptyTip.hidden = false;
  els.emptyTip.textContent = msg;
  els.editPane.hidden = true;
  updateNav();
}

async function switchRecord(rid: string) {
  if (state.dirty) await doSave();
  resetHistory();
  state.recordId = rid;
  await loadContent();
}

async function gotoOffset(delta: number) {
  if (!state.recordId) return;
  const idx = state.viewRecordIds.indexOf(state.recordId);
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= state.viewRecordIds.length) return;
  await switchRecord(state.viewRecordIds[target]);
}

async function handleSelection(sel: {
  tableId: string | null;
  viewId: string | null;
  fieldId: string | null;
  recordId: string | null;
}) {
  if (sel.tableId && sel.tableId !== state.tableId) {
    if (state.dirty) await doSave();
    state.tableId = sel.tableId;
    state.table = await bitable.base.getTableById(sel.tableId);
    state.viewId = sel.viewId;
    const meta = await bitable.base.getTableMetaById(sel.tableId);
    els.tableName.textContent = meta?.name ?? sel.tableId;
    await loadFieldOptions();
    await loadViewRecords();
  } else if (sel.viewId && sel.viewId !== state.viewId) {
    state.viewId = sel.viewId;
    await loadViewRecords();
  }

  if (sel.fieldId && state.fields.some((f) => f.id === sel.fieldId)) {
    state.fieldId = sel.fieldId;
    els.fieldSelect.value = sel.fieldId;
  }

  if (sel.recordId && sel.recordId !== state.recordId) {
    if (state.dirty) await doSave();
    resetHistory();
    state.recordId = sel.recordId;
  } else if (sel.recordId) {
    state.recordId = sel.recordId;
  }

  await loadContent();
}

async function init() {
  try {
    applyTheme(await bitable.bridge.getTheme());
    bitable.bridge.onThemeChange((ev) => applyTheme(ev.data.theme));

    const selection = await bitable.base.getSelection();
    if (selection.tableId) {
      state.tableId = selection.tableId;
      state.table = await bitable.base.getTableById(selection.tableId);
    } else {
      state.table = await bitable.base.getActiveTable();
      state.tableId = state.table.id;
    }
    state.viewId = selection.viewId;
    const meta = await bitable.base.getTableMetaById(state.tableId);
    els.tableName.textContent = meta?.name ?? state.tableId;

    await loadFieldOptions();
    await loadViewRecords();

    if (selection.fieldId && state.fields.some((f) => f.id === selection.fieldId)) {
      state.fieldId = selection.fieldId;
    }
    els.fieldSelect.value = state.fieldId ?? '';
    state.recordId = selection.recordId;

    const savedLH = localStorage.getItem('ltv-lineheight');
    if (savedLH) {
      els.lineSelect.value = savedLH;
      applyLineHeight(savedLH);
    } else {
      applyLineHeight(els.lineSelect.value);
    }

    bitable.base.onSelectionChange((e) => handleSelection(e.data));

    els.fieldSelect.addEventListener('change', async () => {
      if (state.dirty) await doSave();
      state.fieldId = els.fieldSelect.value || null;
      loadContent();
    });
    els.lineSelect.addEventListener('change', () => {
      applyLineHeight(els.lineSelect.value);
      localStorage.setItem('ltv-lineheight', els.lineSelect.value);
    });
    els.editPane.addEventListener('input', scheduleSave);
    els.editPane.addEventListener('blur', () => {
      if (state.dirty) doSave();
    });
    els.prevBtn.addEventListener('click', () => gotoOffset(-1));
    els.nextBtn.addEventListener('click', () => gotoOffset(1));

    els.undoBtn.addEventListener('click', () => undo());
    els.redoBtn.addEventListener('click', () => redo());

    els.copyBtn.addEventListener('click', async () => {
      const ta = els.editPane;
      try {
        // 优先用现代 Clipboard API；若被宿主权限策略拦截则回退到 execCommand
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(ta.value);
          } else {
            throw new Error('no clipboard api');
          }
        } catch {
          const start = ta.selectionStart;
          const end = ta.selectionEnd;
          ta.focus();
          ta.select();
          const ok = document.execCommand('copy');
          ta.setSelectionRange(start, end);
          if (!ok) throw new Error('复制被浏览器拒绝');
        }
        setStatus('已复制全文', 'ok');
      } catch (err) {
        setStatus(`复制失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    });
    els.topBtn.addEventListener('click', () => {
      els.editPane.scrollTop = 0;
      els.editPane.focus();
    });
    els.bottomBtn.addEventListener('click', () => {
      els.editPane.scrollTop = els.editPane.scrollHeight;
      els.editPane.focus();
    });

    // 接管撤销/重做快捷键，避免与浏览器原生撤销两套历史冲突
    els.editPane.addEventListener('keydown', (ev) => {
      if (!(ev.ctrlKey || ev.metaKey)) return;
      const key = ev.key.toLowerCase();
      if (key === 'z' && !ev.shiftKey) {
        ev.preventDefault();
        void undo();
      } else if (key === 'y' || (key === 'z' && ev.shiftKey)) {
        ev.preventDefault();
        void redo();
      }
    });

    updateHistoryButtons();

    document.addEventListener('fullscreenchange', () => {
      els.fsBtn.textContent = document.fullscreenElement ? '退出全屏' : '全屏';
    });
    els.fsBtn.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          await document.documentElement.requestFullscreen();
        }
      } catch (err) {
        setStatus(`全屏不可用：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    });

    window.addEventListener('beforeunload', () => {
      if (state.dirty) doSave();
    });

    await loadContent();
  } catch (err) {
    setStatus(`初始化失败：${err instanceof Error ? err.message : String(err)}`, 'error');
  }
}

init();
