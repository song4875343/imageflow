// @ts-check

import { modelSettings } from '../../ai/modelSettings.js';
import { showToast } from '../toast.js';

/** @type {HTMLDivElement|null} */
let backdropEl = null;

export function closeModelDialog() {
  if (backdropEl) {
    backdropEl.remove();
    backdropEl = null;
  }
}

export async function openModelDialog() {
  closeModelDialog();
  await modelSettings.refresh();

  const backdrop = document.createElement('div');
  backdrop.className = 'dialog-backdrop';

  /** @type {string|null} */
  let editingId = null;

  const render = () => {
    const state = modelSettings.getState();
    const editingItem = editingId
      ? state.models.find((m) => m.id === editingId) || null
      : null;

    backdrop.innerHTML = `
      <div class="dialog-card dialog-wide" role="dialog" aria-modal="true">
        <div class="dialog-header">
          <span>AI 模型与生成方式管理</span>
          <button type="button" class="icon-btn" data-close aria-label="关闭">✕</button>
        </div>
        <div class="dialog-body">
          <div class="form-row">
            <label>生成方式</label>
            <div class="opt-seg">
              <button type="button" class="opt-seg-btn ${state.generationMode === 'api' ? 'active' : ''}" data-gen-mode="api">API 模式</button>
              <button type="button" class="opt-seg-btn ${state.generationMode === 'webridge' ? 'active' : ''}" data-gen-mode="webridge">WebBridge 模式</button>
            </div>
          </div>

          <div class="form-row" ${state.generationMode === 'webridge' ? '' : 'hidden'}>
            <label>WebBridge 站点</label>
            <select class="text-input" id="wb-site-select">
              <option value="gemini" ${state.webridgeSite === 'gemini' ? 'selected' : ''}>Gemini</option>
              <option value="chatgpt" ${state.webridgeSite === 'chatgpt' ? 'selected' : ''}>ChatGPT</option>
            </select>
          </div>
          <div class="panel-placeholder" ${state.generationMode === 'webridge' ? '' : 'hidden'}>
            使用 WebBridge 前请先启动本地桥接服务（127.0.0.1:10086）并登录对应站点。
          </div>

          <div class="model-list" id="model-list-box"></div>

          <div class="model-form">
            <div class="model-form-title">${editingItem ? `编辑模型：${editingItem.model}` : '添加新模型'}</div>
            <div class="form-grid-2">
              <input class="text-input" id="mf-provider" placeholder="服务商（如 openai）" value="${editingItem ? editingItem.provider : ''}" />
              <input class="text-input" id="mf-model" placeholder="模型名称（如 gpt-image-2）" value="${editingItem ? editingItem.model : ''}" />
            </div>
            <input class="text-input" id="mf-baseurl" placeholder="Base URL（如 https://api.example.com/v1）" value="${editingItem ? editingItem.baseurl : ''}" />
            <input class="text-input" id="mf-key" type="password" placeholder="${editingItem ? 'API Key（留空保持不变）' : 'API Key'}" value="" />
            <div class="form-actions">
              <button type="button" class="btn btn-sm btn-primary" id="mf-submit">${editingItem ? '保存修改' : '添加模型'}</button>
              ${editingItem ? '<button type="button" class="btn btn-sm" id="mf-cancel-edit">取消编辑</button>' : ''}
            </div>
          </div>
        </div>
        <div class="dialog-footer">
          <button type="button" class="btn" data-close>完成</button>
        </div>
      </div>
    `;

    const listBox = backdrop.querySelector('#model-list-box');
    if (listBox) {
      for (const m of state.models) {
        const row = document.createElement('div');
        row.className = `model-row ${m.id === state.currentModelId ? 'active' : ''}`;
        row.innerHTML = `
          <div class="model-row-info">
            <strong>${m.model}</strong>
            <span>${m.provider} · ${m.baseurl}</span>
          </div>
          <div class="model-row-actions">
            <button type="button" class="btn btn-sm" data-select="${m.id}">${m.id === state.currentModelId ? '当前' : '选用'}</button>
            <button type="button" class="btn btn-sm" data-edit="${m.id}">编辑</button>
            <button type="button" class="btn btn-sm" data-del="${m.id}">删</button>
          </div>
        `;
        listBox.appendChild(row);
      }
    }

    backdrop.querySelectorAll('[data-gen-mode]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mode = btn.getAttribute('data-gen-mode');
        if (mode !== 'api' && mode !== 'webridge') return;
        try {
          await modelSettings.setGenerationMode(mode);
          render();
        } catch (err) {
          showToast(err instanceof Error ? err.message : String(err), 'error');
        }
      });
    });

    const siteSelect = /** @type {HTMLSelectElement|null} */ (
      backdrop.querySelector('#wb-site-select')
    );
    siteSelect?.addEventListener('change', async () => {
      const site = siteSelect.value === 'chatgpt' ? 'chatgpt' : 'gemini';
      try {
        await modelSettings.setWebridgeSite(site);
        showToast(`WebBridge 站点已切换为 ${site === 'chatgpt' ? 'ChatGPT' : 'Gemini'}`, 'success');
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    });

    backdrop.querySelectorAll('[data-select]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-select') || '';
        try {
          await modelSettings.selectModel(id);
          render();
          showToast('已切换当前模型', 'success');
        } catch (err) {
          showToast(err instanceof Error ? err.message : String(err), 'error');
        }
      });
    });

    backdrop.querySelectorAll('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingId = btn.getAttribute('data-edit');
        render();
      });
    });

    backdrop.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del') || '';
        try {
          await modelSettings.deleteModel(id);
          if (editingId === id) editingId = null;
          render();
          showToast('已删除模型', 'info');
        } catch (err) {
          showToast(err instanceof Error ? err.message : String(err), 'error');
        }
      });
    });

    backdrop.querySelector('#mf-cancel-edit')?.addEventListener('click', () => {
      editingId = null;
      render();
    });

    backdrop.querySelector('#mf-submit')?.addEventListener('click', async () => {
      const provider = /** @type {HTMLInputElement|null} */ (backdrop.querySelector('#mf-provider'))?.value.trim() || '未设置';
      const model = /** @type {HTMLInputElement|null} */ (backdrop.querySelector('#mf-model'))?.value.trim() || '';
      const baseurl = /** @type {HTMLInputElement|null} */ (backdrop.querySelector('#mf-baseurl'))?.value.trim() || '';
      const key = /** @type {HTMLInputElement|null} */ (backdrop.querySelector('#mf-key'))?.value.trim() || '';
      try {
        if (editingId) {
          await modelSettings.updateModel(editingId, { provider, model, baseurl, key });
          editingId = null;
          showToast('模型已更新', 'success');
        } else {
          await modelSettings.addModel({ provider, model, baseurl, key });
          showToast('已添加模型', 'success');
        }
        render();
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    });
  };

  backdrop.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement|null} */ (e.target);
    if (target === backdrop || target?.closest('[data-close]')) {
      closeModelDialog();
    }
  });

  render();
  document.body.appendChild(backdrop);
  backdropEl = backdrop;
}
