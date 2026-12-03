// @ts-check

import { hasPyApi, pyapi, waitForPywebviewReady } from './bridge/pyapi.js';
import { initShell } from './ui/shell.js';
import { showToast } from './ui/toast.js';

async function bootstrap() {
  const pyReady = await waitForPywebviewReady(5000);
  await initShell();

  const fabricOk = typeof fabric !== 'undefined' && Boolean(fabric.Canvas);
  if (pyReady && hasPyApi()) {
    pyapi
      .debugLog('frontend_ready', {
        esm: 'ok',
        fabric: fabricOk ? fabric.version || 'ok' : 'missing',
      })
      .catch(() => {});
  } else {
    showToast('未检测到 pywebview API（浏览器预览模式）', 'info');
  }
}

void bootstrap();
