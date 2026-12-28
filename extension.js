const vscode = require('vscode');
const { openImageEpub, openImageCbz } = require('./epub');

function openText(bytes) {
  let text;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    text = new TextDecoder('utf-16le').decode(bytes);
  } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    text = new TextDecoder('utf-16be').decode(bytes);
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder('gb18030').decode(bytes);
    }
  }
  const lines = text.split(/\r\n?|\n/);
  const linesPerPage = 100;
  return {
    pageCount: Math.ceil(lines.length / linesPerPage),
    readPage(index) {
      const offset = index * linesPerPage;
      if (!Number.isSafeInteger(index) || offset < 0 || offset >= lines.length) {
        throw new Error('页码超出范围。');
      }
      return { lines: lines.slice(offset, offset + linesPerPage), offset };
    }
  };
}

function activate(context) {
  const provider = {
    async openCustomDocument(uri) {
      const bytes = await vscode.workspace.fs.readFile(uri);
      const path = uri.path.toLowerCase();
      if (path.endsWith('.pdf')) {
        return { uri, pdf: bytes, dispose() {} };
      }
      if (path.endsWith('.txt')) return { uri, text: openText(bytes), dispose() {} };
      const book = path.endsWith('.cbz') ? openImageCbz(Buffer.from(bytes)) : openImageEpub(Buffer.from(bytes));
      return { uri, book, dispose() {} };
    },
    resolveCustomEditor(document, panel) {
      const media = vscode.Uri.joinPath(context.extensionUri, 'media');
      const webview = panel.webview;
      webview.options = { enableScripts: true, localResourceRoots: [media] };
      const stateKey = 'epubState:' + document.uri.toString();
      const saved = context.workspaceState.get(stateKey, {});
      let viewState = {
        page: Number.isSafeInteger(saved.page) ? Math.max(0, saved.page) : 0,
        mode: saved.mode === 'original' ? 'original' : 'theme',
        zoom: [75, 100, 125, 150].includes(saved.zoom) ? saved.zoom : 100
      };
      const subscription = webview.onDidReceiveMessage(async message => {
        if (!message || typeof message !== 'object') return;
        if (message.type === 'ready') {
          if (document.pdf) {
            const bytes = document.pdf;
            const pdf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            await webview.postMessage({ type: 'pdf', bytes: pdf, ...viewState });
          } else {
            const count = (document.book || document.text).pageCount;
            await webview.postMessage({ type: 'book', count, text: Boolean(document.text), ...viewState });
          }
          return;
        }
        if ((document.book || document.text) && message.type === 'page' && Number.isSafeInteger(message.page)) {
          try {
            const page = document.text ? document.text.readPage(message.page) : document.book.readPage(message.page);
            const response = document.text
              ? { type: 'text', ...page }
              : { type: 'image', mime: page.mime, data: page.data.toString('base64') };
            viewState = { ...viewState, page: message.page };
            await webview.postMessage({ ...response, page: message.page });
            await context.workspaceState.update(stateKey, viewState);
          } catch (error) {
            await webview.postMessage({ type: 'error', page: message.page, message: error.message });
          }
          return;
        }
        if (document.pdf && message.type === 'position' &&
            Number.isSafeInteger(message.page) && message.page >= 0) {
          viewState = { ...viewState, page: message.page };
          await context.workspaceState.update(stateKey, viewState);
          return;
        }
        if (message.type === 'appearance') {
          viewState = {
            ...viewState,
            mode: message.mode === 'original' ? 'original' : 'theme',
            zoom: [75, 100, 125, 150].includes(message.zoom) ? message.zoom : 100
          };
          await context.workspaceState.update(stateKey, viewState);
        }
      });
      panel.onDidDispose(() => subscription.dispose());
      const css = webview.asWebviewUri(vscode.Uri.joinPath(media, 'reader.css'));
      const script = webview.asWebviewUri(vscode.Uri.joinPath(media, 'reader.js'));
      const pdfModule = webview.asWebviewUri(vscode.Uri.joinPath(media, 'pdf-view.mjs'));
      webview.html = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src ${webview.cspSource}; script-src ${webview.cspSource} blob: 'wasm-unsafe-eval'; worker-src ${webview.cspSource} blob:; connect-src ${webview.cspSource}; font-src ${webview.cspSource} blob: data:">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link href="${css}" rel="stylesheet">
<title>书页阅读器</title></head>
<body>
<header class="toolbar">
  <div class="page-controls" aria-label="翻页">
    <button id="prev" title="上一页（←）" aria-label="上一页" disabled>‹</button>
    <label class="position"><span class="page-prefix">第</span><input id="page" type="text" inputmode="numeric" pattern="[0-9]*" value="1" aria-label="页码" disabled><span class="page-total">/ <span id="count">—</span> 页</span></label>
    <button id="next" title="下一页（→）" aria-label="下一页" disabled>›</button>
  </div>
  <div class="appearance">
    <label for="zoom">缩放</label>
    <select id="zoom"><option value="75">75%</option><option value="100">适合宽度</option><option value="125">125%</option><option value="150">150%</option></select>
    <button id="mask" aria-pressed="true">主题滤镜</button>
  </div>
</header>
<main id="viewport" data-zoom="100" tabindex="0" aria-label="书页">
  <p id="status" role="status">正在打开书页…</p>
  <img id="original" alt="" hidden>
  <canvas id="filtered" role="img" hidden></canvas>
  <div id="text-page" aria-label="纯文本页面" hidden></div>
</main>
<script src="${script}" data-pdf-module="${pdfModule}"></script>
</body></html>`;
    }
  };
  context.subscriptions.push(vscode.window.registerCustomEditorProvider('epubPageOverlay.reader', provider, {
    supportsMultipleEditorsPerDocument: false
  }));
}

module.exports = { activate };
