const RENDER_BATCH_SIZE = 120;

let images = [];
let renderedCount = 0;
let contextMenuImage = null;
let contextMenuTrigger = null;

function byId(id) {
  return document.getElementById(id);
}

function scheduleRender(callback) {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(callback, { timeout: 120 });
  } else {
    window.setTimeout(callback, 0);
  }
}

function imageType(name) {
  const extension = String(name).split('.').pop();
  return extension ? extension.toUpperCase() : '图片';
}

function createImageCard(image, index) {
  const figure = document.createElement('figure');
  figure.className = 'similar-image-item';
  figure.dataset.imageIndex = String(index);

  const button = document.createElement('button');
  button.className = 'similar-image-thumb';
  button.type = 'button';
  button.title = '预览图片';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-label', `预览 ${image.name}`);

  const preview = document.createElement('img');
  preview.src = image.previewUrl;
  preview.loading = 'lazy';
  preview.decoding = 'async';
  preview.alt = image.name;
  preview.addEventListener('error', () => {
    figure.classList.add('tag-gallery-file-error');
    preview.alt = `${image.name}（无法读取）`;
  });
  button.append(preview);

  const caption = document.createElement('figcaption');
  const name = document.createElement('strong');
  name.title = image.name;
  name.textContent = image.name;
  const type = document.createElement('span');
  type.textContent = imageType(image.name);
  const filePath = document.createElement('code');
  filePath.title = image.path;
  filePath.textContent = image.path;
  caption.append(name, type, filePath);
  figure.append(button, caption);
  return figure;
}

function renderNextBatch() {
  const end = Math.min(renderedCount + RENDER_BATCH_SIZE, images.length);
  const fragment = document.createDocumentFragment();
  for (let index = renderedCount; index < end; index += 1) {
    fragment.append(createImageCard(images[index], index));
  }
  byId('gallery-grid').append(fragment);
  renderedCount = end;
  byId('gallery-summary').textContent = renderedCount < images.length
    ? `已显示 ${renderedCount} / ${images.length} 张图片`
    : `${images.length} 张图片`;
  if (renderedCount < images.length) {
    scheduleRender(renderNextBatch);
  }
}

function showImagePreview(image) {
  closeContextMenu();
  byId('image-preview-title').textContent = image.name;
  byId('image-preview-meta').textContent = imageType(image.name);
  byId('image-preview-path').textContent = image.path;
  const preview = byId('image-preview-image');
  preview.src = image.previewUrl;
  preview.alt = image.name;
  const dialog = byId('image-preview-dialog');
  if (!dialog.open) {
    dialog.showModal();
  }
}

function closePreview() {
  const dialog = byId('image-preview-dialog');
  if (dialog.open) {
    dialog.close();
  }
}

function imageFromItem(item) {
  const index = Number(item?.dataset.imageIndex);
  return Number.isInteger(index) ? images[index] : null;
}

function closeContextMenu(restoreFocus = false) {
  const menu = byId('image-context-menu');
  if (menu.hidden) {
    return;
  }
  const trigger = contextMenuTrigger;
  menu.hidden = true;
  contextMenuImage = null;
  contextMenuTrigger = null;
  if (restoreFocus) {
    trigger?.focus({ preventScroll: true });
  }
}

function openContextMenu(event) {
  const item = event.target.closest('.similar-image-item');
  const image = imageFromItem(item);
  if (!image) {
    return;
  }
  event.preventDefault();
  const menu = byId('image-context-menu');
  contextMenuImage = image;
  contextMenuTrigger = item.querySelector('.similar-image-thumb');
  menu.hidden = false;
  menu.style.left = '0px';
  menu.style.top = '0px';
  const left = Math.max(8, Math.min(
    event.clientX,
    window.innerWidth - menu.offsetWidth - 8,
  ));
  const top = Math.max(8, Math.min(
    event.clientY,
    window.innerHeight - menu.offsetHeight - 8,
  ));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.querySelector('[role="menuitem"]')?.focus({ preventScroll: true });
}

async function handleContextMenuAction(event) {
  const item = event.target.closest('[data-file-action]');
  if (!item || !contextMenuImage) {
    return;
  }
  const image = contextMenuImage;
  const action = item.dataset.fileAction;
  closeContextMenu();
  if (action === 'preview') {
    showImagePreview(image);
    return;
  }
  try {
    await window.tagGallery.handleImageFileAction({ action, path: image.path });
    const messages = {
      open: '已使用默认应用打开图片。',
      reveal: '已在资源管理器中定位图片。',
      'copy-path': '已复制文件路径。',
    };
    byId('gallery-summary').textContent = messages[action];
  } catch (error) {
    byId('gallery-summary').textContent = error.message;
  }
}

function handleMenuKeydown(event) {
  const menuItems = [...event.currentTarget.querySelectorAll('[role="menuitem"]')];
  const currentIndex = menuItems.indexOf(document.activeElement);
  if (event.key === 'Escape') {
    event.preventDefault();
    closeContextMenu(true);
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const direction = event.key === 'ArrowDown' ? 1 : -1;
    menuItems[(currentIndex + direction + menuItems.length) % menuItems.length]
      ?.focus();
  }
}

function initializeGallery(data) {
  images = Array.isArray(data?.images) ? data.images : [];
  document.title = `${data?.tag || 'TAG'} · TAG 图片`;
  byId('gallery-title').textContent = data?.tag || 'TAG 图片';
  byId('gallery-summary').textContent = (
    `${Number(data?.artworkCount) || 0} 个作品 · ${images.length} 张图片`
  );
  byId('gallery-empty').hidden = images.length > 0;
  if (images.length) {
    scheduleRender(renderNextBatch);
  }
}

byId('gallery-grid').addEventListener('click', (event) => {
  const button = event.target.closest('.similar-image-thumb');
  const image = imageFromItem(button?.closest('.similar-image-item'));
  if (image) {
    showImagePreview(image);
  }
});
byId('gallery-grid').addEventListener('contextmenu', openContextMenu);
byId('image-context-menu').addEventListener('click', handleContextMenuAction);
byId('image-context-menu').addEventListener('keydown', handleMenuKeydown);
byId('image-preview-close').addEventListener('click', closePreview);
byId('image-preview-dialog').addEventListener('click', (event) => {
  if (event.target === event.currentTarget) {
    closePreview();
  }
});
byId('image-preview-dialog').addEventListener('close', () => {
  const preview = byId('image-preview-image');
  preview.removeAttribute('src');
  preview.alt = '';
});
document.addEventListener('pointerdown', (event) => {
  if (!byId('image-context-menu').contains(event.target)) {
    closeContextMenu();
  }
});
window.addEventListener('blur', () => closeContextMenu());
window.addEventListener('resize', () => closeContextMenu());
window.addEventListener('scroll', () => closeContextMenu(), true);

window.tagGallery.onData(initializeGallery);
