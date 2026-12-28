const vscode = acquireVsCodeApi();
const viewport = document.getElementById('viewport');
const original = document.getElementById('original');
const filtered = document.getElementById('filtered');
const textPage = document.getElementById('text-page');
const mask = document.getElementById('mask');
const zoom = document.getElementById('zoom');
const previous = document.getElementById('prev');
const next = document.getElementById('next');
const pageInput = document.getElementById('page');
const status = document.getElementById('status');
const pdfModule = document.currentScript.dataset.pdfModule;

let page = 0;
let count = 0;
let mode = 'theme';
let loadedPage = -1;
let pageImage;
let pdf;
let pdfViewer;
let pdfRenderSequence = 0;
let textMode = false;

function showStatus(message) {
  status.textContent = message;
  status.hidden = !message;
}

function displayImage() {
  if (textMode || loadedPage !== page) return;
  original.hidden = mode === 'theme';
  filtered.hidden = mode !== 'theme';
  if (mode !== 'theme') return;

  filtered.width = pageImage.naturalWidth;
  filtered.height = pageImage.naturalHeight;
  const ctx = filtered.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(pageImage, 0, 0);
  const pixels = ctx.getImageData(0, 0, filtered.width, filtered.height);
  const rgba = pixels.data;
  for (let i = 0; i < rgba.length; i += 4) {
    const gray = .2126 * rgba[i] + .7152 * rgba[i + 1] + .0722 * rgba[i + 2];
    const ink = Math.max(0, Math.min(1, (248 - gray) / 224));
    rgba[i + 3] = Math.round(rgba[i + 3] * ink);
  }
  ctx.putImageData(pixels, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = getComputedStyle(document.body).color;
  ctx.fillRect(0, 0, filtered.width, filtered.height);
  ctx.globalCompositeOperation = 'source-over';
}

function openPage(target) {
  if (!count || !Number.isInteger(target)) return;
  page = Math.max(0, Math.min(count - 1, target));
  pageInput.value = page + 1;
  previous.disabled = page === 0;
  next.disabled = page === count - 1;
  const sequence = ++pdfRenderSequence;
  if (loadedPage === page) {
    showStatus('');
    if (textMode) textPage.hidden = false;
    displayImage();
    return;
  }
  original.hidden = true;
  filtered.hidden = true;
  textPage.hidden = true;
  viewport.scrollTo(0, 0);
  showStatus('正在加载第 ' + (page + 1) + ' 页…');
  if (pdf) {
    void loadPdfPage(page, sequence);
  } else {
    vscode.postMessage({ type: 'page', page });
  }
}

async function loadPdfPage(target, sequence) {
  try {
    const url = await pdfViewer.renderPdfPage(pdf, target, Number(zoom.value));
    const shown = await showImage(url, target, sequence);
    if (shown) vscode.postMessage({ type: 'position', page: target });
  } catch {
    if (sequence === pdfRenderSequence) showStatus('这一页 PDF 无法渲染。');
  }
}

async function showImage(url, target, sequence) {
  const decoded = new Image();
  decoded.src = url;
  await decoded.decode();
  if (page !== target || (sequence !== undefined && sequence !== pdfRenderSequence)) return false;
  pageImage = decoded;
  original.src = url;
  loadedPage = target;
  original.alt = '第 ' + (target + 1) + ' 页';
  filtered.setAttribute('aria-label', original.alt);
  displayImage();
  showStatus('');
  return true;
}

function openBook(pageCount, settings) {
  count = pageCount;
  textMode = Boolean(settings.text);
  mask.textContent = textMode ? '正文配色' : '主题滤镜';
  document.getElementById('count').textContent = count;
  pageInput.max = count;
  pageInput.disabled = false;
  mode = settings.mode;
  zoom.value = settings.zoom;
  applyAppearance(false);
  openPage(settings.page);
}

function applyAppearance(save) {
  viewport.dataset.zoom = zoom.value;
  textPage.dataset.style = mode;
  mask.setAttribute('aria-pressed', mode === 'theme');
  displayImage();
  if (save) vscode.postMessage({ type: 'appearance', mode, zoom: Number(zoom.value) });
}

function showText(lines, offset) {
  const fragment = document.createDocumentFragment();
  lines.forEach((line, index) => {
    const row = document.createElement('div');
    row.className = 'text-row';
    const number = document.createElement('span');
    number.className = 'line-number';
    number.setAttribute('aria-hidden', 'true');
    number.textContent = offset + index + 1;
    const prose = document.createElement('span');
    if (/^\s*(第.{1,18}[章回卷节部篇]|序章|楔子|尾声|番外|chapter\s+\d+)/iu.test(line)) {
      prose.className = 'chapter';
      prose.textContent = line;
    } else {
      const tokens = /“[^”]*”|「[^」]*」|『[^』]*』|\d+(?:[.:]\d+)*/gu;
      let position = 0;
      for (const match of line.matchAll(tokens)) {
        prose.append(line.slice(position, match.index));
        const token = document.createElement('span');
        token.className = /^\d/.test(match[0]) ? 'number-token' : 'dialogue-token';
        token.textContent = match[0];
        prose.append(token);
        position = match.index + match[0].length;
      }
      prose.append(line.slice(position));
    }
    row.append(number, prose);
    fragment.append(row);
  });
  textPage.replaceChildren(fragment);
  loadedPage = page;
  textPage.hidden = false;
  showStatus('');
}

previous.addEventListener('click', () => openPage(page - 1));
next.addEventListener('click', () => openPage(page + 1));
pageInput.addEventListener('change', () => {
  const value = pageInput.value.trim();
  if (/^\d+$/.test(value)) openPage(Number(value) - 1);
  pageInput.value = page + 1;
});
pageInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    pageInput.blur();
  }
});
zoom.addEventListener('change', () => {
  applyAppearance(true);
  if (pdf) void loadPdfPage(page, ++pdfRenderSequence);
});
mask.addEventListener('click', () => {
  mode = mode === 'theme' ? 'original' : 'theme';
  applyAppearance(true);
});
document.addEventListener('keydown', event => {
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
      event.target.closest?.('input, select')) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    openPage(page + (event.key === 'ArrowRight' ? 1 : -1));
  }
});
new MutationObserver(displayImage).observe(document.body, { attributes: true });

window.addEventListener('message', async ({ data: message }) => {
  if (message.type === 'pdf') {
    try {
      pdfViewer = await import(pdfModule);
      pdf = await pdfViewer.openPdf(new Uint8Array(message.bytes));
      openBook(pdf.numPages, message);
    } catch (error) {
      showStatus(error.name === 'PasswordException' ? '此 PDF 需要密码，当前阅读器未提供密码输入。' : '无法打开这份 PDF。');
    }
    return;
  }
  if (message.type === 'book') {
    openBook(message.count, message);
    return;
  }
  if (message.page !== page) return;
  if (message.type === 'error') {
    showStatus(message.message);
    return;
  }
  if (message.type === 'text') {
    showText(message.lines, message.offset);
    return;
  }
  if (message.type !== 'image') return;
  try {
    await showImage('data:' + message.mime + ';base64,' + message.data, message.page);
  } catch {
    if (message.page === page) showStatus('这一页图片无法显示。');
  }
});

vscode.postMessage({ type: 'ready' });
