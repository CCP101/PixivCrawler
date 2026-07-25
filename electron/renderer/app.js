const pageTitles = {
  crawler: '爬虫任务',
  filter: 'TAG 筛选',
  'collect-tags': 'TAG 补全',
  'tag-stats': 'TAG 统计',
  'similar-images': '相似图片',
  settings: '应用设置',
};

const stateLabels = {
  queued: '排队中',
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  stopped: '已停止',
  cancelled: '已取消',
};

let tasks = [];
let crawlerMode = 'bookmark';
let activeSimilarImagesScanId = null;
let similarImagesResult = null;
let similarImagesVisibleLimit = window.similarImagesView.DEFAULT_RENDER_LIMIT;
let contextMenuImage = null;
let contextMenuTrigger = null;
let previewImagePath = null;
let tagStatsSourceDirectory = null;

function byId(id) {
  return document.getElementById(id);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function showMessage(id, message, success = false) {
  const element = byId(id);
  element.textContent = message;
  element.classList.toggle('success', success);
}

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '未知大小';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ['KB', 'MB', 'GB'];
  let amount = bytes / 1024;
  for (const unit of units) {
    if (amount < 1024 || unit === units.at(-1)) {
      return `${amount.toFixed(amount >= 100 ? 0 : 1)} ${unit}`;
    }
    amount /= 1024;
  }
  return `${bytes} B`;
}

function createScanId() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function showPage(page) {
  document.querySelectorAll('.nav-item').forEach((button) => {
    button.classList.toggle('active', button.dataset.page === page);
  });
  document.querySelectorAll('.page').forEach((section) => {
    section.classList.toggle('active', section.id === `page-${page}`);
  });
  byId('page-title').textContent = pageTitles[page];
}

function setCrawlerMode(mode) {
  crawlerMode = mode;
  document.querySelectorAll('.mode-button').forEach((button) => {
    button.classList.toggle('active', button.dataset.mode === mode);
  });
  byId('bookmark-field').classList.toggle('hidden', mode !== 'bookmark');
  byId('artist-field').classList.toggle('hidden', mode !== 'artist');
  byId('artist-id').required = mode === 'artist';
  byId('max-images').required = mode === 'bookmark';
}

function taskTitle(task) {
  if (task.type === 'bookmark') {
    return '个人收藏下载';
  }
  if (task.type === 'artist') {
    return `画师 ${task.params.artistId}`;
  }
  if (task.type === 'collect-tags') {
    return '本地图片 TAG 补全';
  }
  return `TAG：${task.params.tag}`;
}

function taskDescription(task) {
  if (task.type === 'bookmark') {
    return `最多 ${task.params.maxImages} 个作品 · 上限 ${task.params.capacityMb} MB`;
  }
  if (task.type === 'artist') {
    return `画师 UID ${task.params.artistId} · 上限 ${task.params.capacityMb} MB`;
  }
  if (task.type === 'collect-tags') {
    return `图片目录：${task.params.sourceDir}`;
  }
  return `${task.params.partial ? '模糊' : '精确'}匹配 · ${
    task.params.dryRun ? '仅预览' : '移动图片'
  }`;
}

function taskActions(task) {
  const actions = [];
  if (task.state === 'queued') {
    actions.push(['cancel', '取消']);
  } else if (task.state === 'running') {
    actions.push(['stop', '停止']);
  } else {
    actions.push(['remove', '移除']);
  }
  return actions.map(([action, label]) => (
    `<button class="task-action" data-action="${action}" `
    + `data-task-id="${escapeHtml(task.id)}">${label}</button>`
  )).join('');
}

function taskProgress(task) {
  if (!['bookmark', 'artist', 'collect-tags'].includes(task.type)) {
    return '';
  }
  const progress = task.progress || {};
  const numericPercent = Number(progress.percent);
  const determinate = !progress.indeterminate && Number.isFinite(numericPercent);
  const percent = determinate
    ? Math.min(100, Math.max(0, numericPercent))
    : 0;
  const current = Number(progress.current);
  const total = Number(progress.total);
  let detail = progress.label || (task.state === 'queued' ? '等待开始' : '处理中');
  if (Number.isFinite(current) && Number.isFinite(total) && total > 0) {
    detail += ` · ${current} / ${total}`;
  }
  if (determinate) {
    detail += ` · ${Math.round(percent)}%`;
  }
  const aria = determinate
    ? `aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"`
    : '';
  return `
    <div class="task-progress ${determinate ? '' : 'indeterminate'}">
      <div class="task-progress-label">
        <span>${escapeHtml(detail)}</span>
      </div>
      <div class="task-progress-track" role="progressbar" ${aria}
           aria-label="${escapeHtml(taskTitle(task))}进度">
        <span class="task-progress-bar" style="--progress: ${percent}%"></span>
      </div>
    </div>
  `;
}

function taskCard(task, openLogIds) {
  const logs = task.logs.length
    ? escapeHtml(task.logs.join('\n'))
    : '等待日志输出...';
  return `
    <article class="task-card" data-task-id="${escapeHtml(task.id)}">
      <div class="task-card-header">
        <div>
          <div class="task-title-row">
            <h3>${escapeHtml(taskTitle(task))}</h3>
            <span class="status-badge status-${escapeHtml(task.state)}">
              ${escapeHtml(stateLabels[task.state] || task.state)}
            </span>
          </div>
          <p class="task-meta">${escapeHtml(taskDescription(task))}</p>
        </div>
      </div>
      ${taskProgress(task)}
      ${task.result ? `<p class="task-result">${escapeHtml(task.result)}</p>` : ''}
      ${task.error ? `<p class="task-error">${escapeHtml(task.error)}</p>` : ''}
      <div class="task-card-footer">
        <details class="task-log" ${openLogIds.has(task.id) ? 'open' : ''}>
          <summary>查看日志（${task.logs.length} 行）</summary>
          <pre>${logs}</pre>
        </details>
        <div class="task-actions">${taskActions(task)}</div>
      </div>
    </article>
  `;
}

function renderTaskList(elementId, selectedTasks, emptyText, openLogIds) {
  byId(elementId).innerHTML = selectedTasks.length
    ? selectedTasks.map((task) => taskCard(task, openLogIds)).join('')
    : `<div class="empty-state">${escapeHtml(emptyText)}</div>`;
}

function renderTasks(nextTasks = tasks) {
  const openLogIds = new Set(
    [...document.querySelectorAll('.task-card details[open]')]
      .map((details) => details.closest('.task-card').dataset.taskId),
  );
  tasks = nextTasks;
  const crawlerTasks = tasks.filter(
    (task) => ['bookmark', 'artist'].includes(task.type),
  );
  const filterTasks = tasks.filter((task) => task.type === 'filter-tag');
  const collectTagsTasks = tasks.filter(
    (task) => task.type === 'collect-tags',
  );
  const running = tasks.filter(
    (task) => task.type !== 'filter-tag' && task.state === 'running',
  ).length;
  byId('running-capacity').textContent = `${running} / 3`;
  renderTaskList(
    'crawler-task-list',
    crawlerTasks,
    '还没有爬虫任务，从上方创建第一个任务。',
    openLogIds,
  );
  renderTaskList(
    'filter-task-list',
    filterTasks,
    '还没有 TAG 筛选任务。',
    openLogIds,
  );
  renderTaskList(
    'collect-tags-task-list',
    collectTagsTasks,
    '还没有 TAG 补全任务。',
    openLogIds,
  );
}

async function loadSettings() {
  const settings = await window.pixivGui.loadSettings();
  byId('setting-user-id').value = settings.userId;
  byId('setting-proxy').value = settings.proxy;
  byId('setting-store-path').value = settings.storePath;
  byId('setting-python').value = settings.pythonCommand;
  byId('setting-metadata-db').value = settings.metadataDb;
  byId('cookie-state').textContent = settings.hasCookie
    ? '已安全保存 Cookie'
    : '尚未保存 Cookie';
  if (!byId('filter-source').value) {
    byId('filter-source').value = settings.storePath;
  }
  if (!byId('collect-tags-source').value) {
    byId('collect-tags-source').value = settings.storePath;
  }
  if (!byId('tag-stats-source').value) {
    byId('tag-stats-source').value = settings.storePath;
  }
  if (!byId('similar-images-source').value) {
    byId('similar-images-source').value = settings.storePath;
  }
}

async function handleSettingsSubmit(event) {
  event.preventDefault();
  showMessage('settings-message', '');
  try {
    const saved = await window.pixivGui.saveSettings({
      userId: byId('setting-user-id').value,
      cookie: byId('setting-cookie').value,
      proxy: byId('setting-proxy').value,
      storePath: byId('setting-store-path').value,
      pythonCommand: byId('setting-python').value,
      metadataDb: byId('setting-metadata-db').value,
    });
    byId('setting-cookie').value = '';
    byId('cookie-state').textContent = saved.hasCookie
      ? '已安全保存 Cookie'
      : '尚未保存 Cookie';
    byId('filter-source').value = saved.storePath;
    byId('collect-tags-source').value = saved.storePath;
    byId('tag-stats-source').value = saved.storePath;
    byId('similar-images-source').value = saved.storePath;
    showMessage('settings-message', '设置已保存。', true);
  } catch (error) {
    showMessage('settings-message', error.message);
  }
}

function normalizeTagStats(result) {
  const entries = Array.isArray(result)
    ? result
    : (result?.tags || result?.entries || result?.stats || []);
  return entries.map((entry) => {
    if (Array.isArray(entry)) {
      return { tag: entry[0], count: Number(entry[1]) || 0 };
    }
    return {
      tag: entry.tag ?? entry.name ?? '',
      count: Number(entry.imageCount ?? entry.count) || 0,
      artworkCount: Number.isFinite(Number(entry.artworkCount))
        ? Number(entry.artworkCount)
        : null,
    };
  }).filter((entry) => entry.tag).sort((a, b) => (
    b.count - a.count || String(a.tag).localeCompare(String(b.tag), 'zh-CN')
  ));
}

function renderTagStats(result) {
  const entries = normalizeTagStats(result);
  const totalImages = Number(result?.totalImages ?? result?.imageCount);
  byId('tag-stats-summary').textContent = Number.isFinite(totalImages)
    ? `${entries.length} 个 TAG · ${totalImages} 张图片`
    : `${entries.length} 个 TAG`;
  if (!entries.length) {
    byId('tag-stats-results').innerHTML = '<div class="empty-state">TAG 元数据库中没有当前目录可统计的 TAG。</div>';
    return;
  }
  const showArtworkCount = entries.some((entry) => entry.artworkCount !== null);
  byId('tag-stats-results').innerHTML = `
    <div class="tag-stats-table-wrap">
      <table class="tag-stats-table">
        <caption class="visually-hidden">TAG 对应图片数量，按图片数量降序排列</caption>
        <thead><tr><th scope="col">排名</th><th scope="col">TAG</th><th scope="col">图片数量</th>${showArtworkCount ? '<th scope="col">作品数量</th>' : ''}</tr></thead>
        <tbody>${entries.map((entry, index) => `
          <tr><td>${index + 1}</td><th scope="row"><button class="tag-stats-tag-button" type="button" data-tag="${escapeHtml(entry.tag)}" aria-label="在新窗口查看 TAG ${escapeHtml(entry.tag)} 的 ${entry.count} 张图片" title="在新窗口查看全部图片">${escapeHtml(entry.tag)}<span aria-hidden="true">↗</span></button></th><td class="numeric-cell">${entry.count}</td>${showArtworkCount ? `<td class="numeric-cell">${entry.artworkCount ?? '—'}</td>` : ''}</tr>
        `).join('')}</tbody>
      </table>
    </div>`;
}

async function handleTagStatsSubmit(event) {
  event.preventDefault();
  const sourceDir = byId('tag-stats-source').value.trim();
  const button = byId('tag-stats-submit');
  showMessage('tag-stats-message', '正在读取 TAG 元数据库…');
  button.disabled = true;
  try {
    const result = await window.pixivGui.loadTagStats(sourceDir);
    tagStatsSourceDirectory = result.sourceDirectory || sourceDir;
    renderTagStats(result);
    showMessage('tag-stats-message', 'TAG 统计已更新。', true);
  } catch (error) {
    showMessage('tag-stats-message', error.message);
  } finally {
    button.disabled = false;
  }
}

async function handleTagStatsClick(event) {
  const button = event.target.closest('.tag-stats-tag-button');
  if (!button || !tagStatsSourceDirectory) {
    return;
  }
  button.disabled = true;
  const tag = button.dataset.tag;
  showMessage('tag-stats-message', `正在打开“${tag}”图片窗口…`);
  try {
    const result = await window.pixivGui.openTagGallery({
      sourceDirectory: tagStatsSourceDirectory,
      tag,
    });
    showMessage(
      'tag-stats-message',
      `已在新窗口打开“${tag}”的 ${result.imageCount} 张图片。`,
      true,
    );
  } catch (error) {
    showMessage('tag-stats-message', error.message);
  } finally {
    button.disabled = false;
  }
}

function normalizeSimilarImageGroups(result) {
  const groups = Array.isArray(result?.groups) ? result.groups : [];
  return groups.map((group, index) => {
    const images = Array.isArray(group.images) ? [...group.images] : [];
    return {
      id: group.id ?? index + 1,
      count: images.length,
      maxDistance: Number(group.maxDistance) || 0,
      images,
    };
  }).filter((group) => group.images.length > 1);
}

function renderSimilarImages(result) {
  const groups = normalizeSimilarImageGroups(result);
  const imageCount = Number(result?.imageCount) || 0;
  similarImagesResult = { ...result, groups, imageCount };
  similarImagesVisibleLimit = window.similarImagesView.DEFAULT_RENDER_LIMIT;
  renderVisibleSimilarImages();
}

function renderVisibleSimilarImages() {
  const result = similarImagesResult;
  const groups = Array.isArray(result?.groups) ? result.groups : [];
  const imageCount = Number(result?.imageCount) || 0;
  const cachedImageCount = Number(result?.cachedImageCount) || 0;
  const scannedImageCount = Number(result?.scannedImageCount) || 0;
  const threshold = Number(result?.threshold);
  closeImageContextMenu();
  const cacheText = ` · 缓存复用 ${cachedImageCount} · 新计算 ${scannedImageCount}`;
  const thresholdText = Number.isFinite(threshold) ? ` · 阈值 ${threshold}` : '';
  byId('similar-images-summary').textContent = groups.length
    ? `${imageCount} 张图片 · ${groups.length} 组疑似重复${cacheText}${thresholdText}`
    : `${imageCount} 张图片 · 未发现相似分组${cacheText}${thresholdText}`;
  if (!groups.length) {
    byId('similar-images-results').innerHTML = '<div class="empty-state">没有找到超过阈值的相似图片分组。</div>';
    return;
  }
  const visible = window.similarImagesView.buildVisibleGroups(
    groups,
    similarImagesVisibleLimit,
  );
  const groupsHtml = visible.visibleGroups.map((entry) => `
    <article class="similar-group">
      <div class="similar-group-header">
        <div>
          <h3>分组 ${escapeHtml(entry.group.id)}</h3>
          <p>${entry.group.count} 张图片 · 最大距离 ${entry.group.maxDistance}${entry.hiddenImageCount
            ? ` · 本批显示 ${entry.images.length} 张`
            : ''}</p>
        </div>
      </div>
      <div class="similar-image-grid">
        ${entry.images.map(({ image, imageIndex }) => `
          <figure class="similar-image-item" data-group-index="${entry.groupIndex}"
                  data-image-index="${imageIndex}">
            <button class="similar-image-thumb" type="button"
                    aria-haspopup="dialog"
                    aria-label="预览 ${escapeHtml(image.name)}"
                    title="预览图片">
              <img src="${escapeHtml(image.previewUrl)}"
                   loading="lazy" decoding="async"
                   alt="${escapeHtml(image.name)}">
            </button>
            <figcaption>
              <strong title="${escapeHtml(image.name)}">${escapeHtml(image.name)}</strong>
              <span>${escapeHtml(image.width)} × ${escapeHtml(image.height)} · ${escapeHtml(image.format)} · ${formatBytes(image.sizeBytes)}</span>
              <span>距离代表图 ${escapeHtml(image.distanceToRepresentative)}</span>
              <code title="${escapeHtml(image.path)}">${escapeHtml(image.path)}</code>
            </figcaption>
          </figure>
        `).join('')}
      </div>
    </article>
  `).join('');
  const moreHtml = visible.hiddenImageCount > 0 ? `
    <div class="similar-results-more">
      <button class="secondary-button" type="button"
              data-action="show-more-similar-images">
        继续显示 ${Math.min(
          window.similarImagesView.DEFAULT_RENDER_LIMIT,
          visible.hiddenImageCount,
        )} 张（剩余 ${visible.hiddenImageCount} 张）
      </button>
    </div>
  ` : '';
  byId('similar-images-results').innerHTML = groupsHtml + moreHtml;
}

function getSimilarImageFromItem(item) {
  if (!item || !similarImagesResult) {
    return null;
  }
  const groupIndex = Number(item.dataset.groupIndex);
  const imageIndex = Number(item.dataset.imageIndex);
  if (!Number.isInteger(groupIndex) || !Number.isInteger(imageIndex)) {
    return null;
  }
  return similarImagesResult.groups[groupIndex]?.images[imageIndex] || null;
}

function showImagePreview(image) {
  closeImageContextMenu();
  const dialogElement = byId('image-preview-dialog');
  previewImagePath = image.path;
  byId('image-preview-title').textContent = image.name || '图片预览';
  byId('image-preview-meta').textContent = (
    `${image.width} × ${image.height} · ${image.format} · ${formatBytes(image.sizeBytes)}`
  );
  byId('image-preview-path').textContent = image.path;
  const previewImage = byId('image-preview-image');
  previewImage.src = image.previewUrl;
  previewImage.alt = image.name || '图片预览';
  if (!dialogElement.open) {
    dialogElement.showModal();
  }
}

function closeImagePreview() {
  const dialogElement = byId('image-preview-dialog');
  if (dialogElement.open) {
    dialogElement.close();
  }
}

function clearImagePreview() {
  previewImagePath = null;
  const previewImage = byId('image-preview-image');
  previewImage.removeAttribute('src');
  previewImage.alt = '';
}

function handleSimilarImageClick(event) {
  const showMoreButton = event.target.closest(
    '[data-action="show-more-similar-images"]',
  );
  if (showMoreButton) {
    similarImagesVisibleLimit += window.similarImagesView.DEFAULT_RENDER_LIMIT;
    renderVisibleSimilarImages();
    return;
  }
  const previewButton = event.target.closest('.similar-image-thumb');
  if (!previewButton) {
    return;
  }
  const image = getSimilarImageFromItem(
    previewButton.closest('.similar-image-item'),
  );
  if (image) {
    showImagePreview(image);
  }
}

function closeImageContextMenu(restoreFocus = false) {
  const menu = byId('image-context-menu');
  if (!menu || menu.hidden) {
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

function showImageContextMenu(event) {
  const item = event.target.closest('.similar-image-item');
  if (!item) {
    return;
  }
  const image = getSimilarImageFromItem(item);
  if (!image) {
    return;
  }
  event.preventDefault();
  const menu = byId('image-context-menu');
  const itemRect = item.getBoundingClientRect();
  contextMenuImage = image;
  contextMenuTrigger = item.querySelector('.similar-image-thumb');
  menu.hidden = false;
  menu.style.left = '0px';
  menu.style.top = '0px';

  const anchorX = event.clientX || itemRect.left + 24;
  const anchorY = event.clientY || itemRect.top + 24;
  const left = Math.max(
    8,
    Math.min(anchorX, window.innerWidth - menu.offsetWidth - 8),
  );
  const top = Math.max(
    8,
    Math.min(anchorY, window.innerHeight - menu.offsetHeight - 8),
  );
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.querySelector('[role="menuitem"]')?.focus({ preventScroll: true });
}

function removeSimilarImage(filePath) {
  if (!similarImagesResult) {
    return false;
  }
  let removedCount = 0;
  const groups = similarImagesResult.groups.map((group) => {
    const images = group.images.filter((image) => {
      const keep = image.path !== filePath;
      if (!keep) {
        removedCount += 1;
      }
      return keep;
    });
    return { ...group, count: images.length, images };
  }).filter((group) => group.images.length > 1);
  if (!removedCount) {
    return false;
  }
  if (previewImagePath === filePath) {
    closeImagePreview();
  }
  renderSimilarImages({
    ...similarImagesResult,
    imageCount: Math.max(0, similarImagesResult.imageCount - removedCount),
    groups,
  });
  return true;
}

async function handleImageContextMenuAction(event) {
  const menuItem = event.target.closest('[data-file-action]');
  if (!menuItem || !contextMenuImage) {
    return;
  }
  const image = contextMenuImage;
  const action = menuItem.dataset.fileAction;
  closeImageContextMenu();
  if (action === 'preview') {
    showImagePreview(image);
    return;
  }

  try {
    const result = await window.pixivGui.handleImageFileAction({
      action,
      path: image.path,
    });
    if (action === 'trash') {
      if (result.canceled) {
        showMessage('similar-images-message', '已取消删除。');
        return;
      }
      removeSimilarImage(image.path);
      showMessage(
        'similar-images-message',
        `已将 ${image.name} 移到回收站。`,
        true,
      );
    } else if (action === 'copy-path') {
      showMessage('similar-images-message', '文件路径已复制。', true);
    } else if (action === 'open') {
      showMessage('similar-images-message', '已使用默认应用打开图片。', true);
    } else if (action === 'reveal') {
      showMessage('similar-images-message', '已在资源管理器中定位图片。', true);
    }
  } catch (error) {
    showMessage('similar-images-message', error.message);
  }
}

function handleImageContextMenuKeydown(event) {
  const menuItems = [...event.currentTarget.querySelectorAll(
    '[role="menuitem"]:not(:disabled)',
  )];
  const currentIndex = menuItems.indexOf(document.activeElement);
  if (event.key === 'Escape') {
    event.preventDefault();
    closeImageContextMenu(true);
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const direction = event.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = (currentIndex + direction + menuItems.length)
      % menuItems.length;
    menuItems[nextIndex]?.focus();
  } else if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault();
    menuItems[event.key === 'Home' ? 0 : menuItems.length - 1]?.focus();
  }
}

function renderSimilarImagesProgress(progress) {
  const wrapper = byId('similar-images-progress');
  const labelElement = byId('similar-images-progress-label');
  const track = byId('similar-images-progress-track');
  const bar = byId('similar-images-progress-bar');
  const current = Number(progress?.current);
  const total = Number(progress?.total);
  const hasTotal = Number.isFinite(total) && total > 0;
  const safeCurrent = Number.isFinite(current)
    ? Math.max(0, hasTotal ? Math.min(current, total) : current)
    : 0;
  const percent = hasTotal
    ? Math.min(100, Math.max(0, Math.round((safeCurrent / total) * 100)))
    : 0;
  const label = progress?.label || '扫描中';
  let detail = label;
  if (hasTotal) {
    detail += ` · ${safeCurrent} / ${total} · ${percent}%`;
  }

  wrapper.classList.remove('hidden');
  wrapper.classList.toggle('indeterminate', !hasTotal);
  labelElement.textContent = detail;
  bar.style.setProperty('--progress', `${percent}%`);
  if (hasTotal) {
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(percent));
  } else {
    track.removeAttribute('aria-valuemin');
    track.removeAttribute('aria-valuemax');
    track.removeAttribute('aria-valuenow');
  }
}

function handleSimilarImagesProgress(progress) {
  if (!progress || progress.scanId !== activeSimilarImagesScanId) {
    return;
  }
  renderSimilarImagesProgress(progress);
}

async function handleSimilarImagesSubmit(event) {
  event.preventDefault();
  const sourceDir = byId('similar-images-source').value.trim();
  const threshold = Number(byId('similar-images-threshold').value);
  const button = byId('similar-images-submit');
  const scanId = createScanId();
  activeSimilarImagesScanId = scanId;
  showMessage('similar-images-message', '正在扫描图片…');
  byId('similar-images-results').innerHTML = '<div class="empty-state">正在扫描相似图片。</div>';
  byId('similar-images-summary').textContent = '扫描进行中';
  renderSimilarImagesProgress({
    scanId,
    current: 0,
    total: 0,
    label: '准备扫描图片',
  });
  button.disabled = true;
  try {
    const result = await window.pixivGui.scanSimilarImages({
      scanId,
      sourceDir,
      threshold,
      recursive: byId('similar-images-recursive').checked,
    });
    renderSimilarImages(result);
    renderSimilarImagesProgress({
      scanId,
      current: 1,
      total: 1,
      label: '扫描完成',
    });
    const cachedImageCount = Number(result?.cachedImageCount) || 0;
    const scannedImageCount = Number(result?.scannedImageCount) || 0;
    showMessage(
      'similar-images-message',
      `相似图片扫描已完成：缓存复用 ${cachedImageCount} 张，新计算 ${scannedImageCount} 张。`,
      true,
    );
  } catch (error) {
    renderSimilarImagesProgress({
      scanId,
      current: 0,
      total: 0,
      label: '扫描失败',
    });
    showMessage('similar-images-message', error.message);
  } finally {
    activeSimilarImagesScanId = null;
    button.disabled = false;
  }
}

async function handleCrawlerSubmit(event) {
  event.preventDefault();
  showMessage('crawler-message', '');
  const params = {
    capacityMb: Number(byId('crawler-capacity').value),
  };
  if (crawlerMode === 'bookmark') {
    params.maxImages = Number(byId('max-images').value);
  } else {
    params.artistId = byId('artist-id').value.trim();
  }
  try {
    await window.pixivGui.createTask({ type: crawlerMode, params });
    showMessage('crawler-message', '任务已加入队列。', true);
  } catch (error) {
    showMessage('crawler-message', error.message);
  }
}

async function handleFilterSubmit(event) {
  event.preventDefault();
  showMessage('filter-message', '');
  try {
    await window.pixivGui.createTask({
      type: 'filter-tag',
      params: {
        tag: byId('filter-tag').value.trim(),
        sourceDir: byId('filter-source').value.trim(),
        outputDir: byId('filter-output').value.trim(),
        partial: byId('filter-match').value === 'partial',
        dryRun: byId('filter-dry-run').checked,
      },
    });
    showMessage('filter-message', 'TAG 筛选任务已启动。', true);
  } catch (error) {
    showMessage('filter-message', error.message);
  }
}

async function handleCollectTagsSubmit(event) {
  event.preventDefault();
  showMessage('collect-tags-message', '');
  try {
    await window.pixivGui.createTask({
      type: 'collect-tags',
      params: {
        sourceDir: byId('collect-tags-source').value.trim(),
      },
    });
    showMessage('collect-tags-message', 'TAG 补全任务已加入队列。', true);
  } catch (error) {
    showMessage('collect-tags-message', error.message);
  }
}

async function handleTaskAction(event) {
  const button = event.target.closest('.task-action');
  if (!button) {
    return;
  }
  const { action, taskId } = button.dataset;
  button.disabled = true;
  try {
    if (action === 'cancel') {
      await window.pixivGui.cancelTask(taskId);
    } else if (action === 'stop') {
      await window.pixivGui.stopTask(taskId);
    } else {
      await window.pixivGui.removeTask(taskId);
    }
  } finally {
    button.disabled = false;
  }
}

async function handleBrowse(event) {
  const button = event.target.closest('.browse-button');
  if (!button) {
    return;
  }
  const target = byId(button.dataset.target);
  button.disabled = true;
  try {
    const selected = await window.pixivGui.selectDirectory(
      target.value.trim(),
    );
    if (selected) {
      target.value = selected;
    }
  } finally {
    button.disabled = false;
  }
}

function bindEvents() {
  document.querySelectorAll('.nav-item').forEach((button) => {
    button.addEventListener('click', () => showPage(button.dataset.page));
  });
  document.querySelectorAll('.mode-button').forEach((button) => {
    button.addEventListener('click', () => setCrawlerMode(button.dataset.mode));
  });
  document.querySelectorAll('.browse-button').forEach((button) => {
    button.addEventListener('click', handleBrowse);
  });
  byId('crawler-form').addEventListener('submit', handleCrawlerSubmit);
  byId('filter-form').addEventListener('submit', handleFilterSubmit);
  byId('collect-tags-form').addEventListener('submit', handleCollectTagsSubmit);
  byId('tag-stats-form').addEventListener('submit', handleTagStatsSubmit);
  byId('similar-images-form').addEventListener('submit', handleSimilarImagesSubmit);
  byId('settings-form').addEventListener('submit', handleSettingsSubmit);
  byId('crawler-task-list').addEventListener('click', handleTaskAction);
  byId('filter-task-list').addEventListener('click', handleTaskAction);
  byId('collect-tags-task-list').addEventListener('click', handleTaskAction);
  byId('tag-stats-results').addEventListener('click', handleTagStatsClick);
  byId('similar-images-results').addEventListener('click', handleSimilarImageClick);
  byId('similar-images-results').addEventListener('contextmenu', showImageContextMenu);
  byId('image-context-menu').addEventListener('click', handleImageContextMenuAction);
  byId('image-context-menu').addEventListener('keydown', handleImageContextMenuKeydown);
  byId('image-preview-close').addEventListener('click', closeImagePreview);
  byId('image-preview-dialog').addEventListener('click', (event) => {
    if (event.target === event.currentTarget) {
      closeImagePreview();
    }
  });
  byId('image-preview-dialog').addEventListener('close', clearImagePreview);
  document.addEventListener('pointerdown', (event) => {
    if (!byId('image-context-menu').contains(event.target)) {
      closeImageContextMenu();
    }
  });
  window.addEventListener('blur', () => closeImageContextMenu());
  window.addEventListener('resize', () => closeImageContextMenu());
  window.addEventListener('scroll', () => closeImageContextMenu(), true);
}

async function initialize() {
  bindEvents();
  setCrawlerMode('bookmark');
  renderTasks(await window.pixivGui.listTasks());
  window.pixivGui.onTasksChanged(renderTasks);
  window.pixivGui.onSimilarImagesProgress(handleSimilarImagesProgress);
  try {
    await loadSettings();
  } catch (error) {
    showMessage('settings-message', error.message);
  }
}

initialize();
