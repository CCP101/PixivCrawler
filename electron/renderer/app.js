const pageTitles = {
  crawler: '爬虫任务',
  filter: 'TAG 筛选',
  'collect-tags': 'TAG 补全',
  'tag-stats': 'TAG 统计',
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
    });
    byId('setting-cookie').value = '';
    byId('cookie-state').textContent = saved.hasCookie
      ? '已安全保存 Cookie'
      : '尚未保存 Cookie';
    byId('filter-source').value = saved.storePath;
    byId('collect-tags-source').value = saved.storePath;
    byId('tag-stats-source').value = saved.storePath;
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
    byId('tag-stats-results').innerHTML = '<div class="empty-state">tags.json 中没有可统计的 TAG。</div>';
    return;
  }
  const showArtworkCount = entries.some((entry) => entry.artworkCount !== null);
  byId('tag-stats-results').innerHTML = `
    <div class="tag-stats-table-wrap">
      <table class="tag-stats-table">
        <caption class="visually-hidden">TAG 对应图片数量，按图片数量降序排列</caption>
        <thead><tr><th scope="col">排名</th><th scope="col">TAG</th><th scope="col">图片数量</th>${showArtworkCount ? '<th scope="col">作品数量</th>' : ''}</tr></thead>
        <tbody>${entries.map((entry, index) => `
          <tr><td>${index + 1}</td><th scope="row">${escapeHtml(entry.tag)}</th><td class="numeric-cell">${entry.count}</td>${showArtworkCount ? `<td class="numeric-cell">${entry.artworkCount ?? '—'}</td>` : ''}</tr>
        `).join('')}</tbody>
      </table>
    </div>`;
}

async function handleTagStatsSubmit(event) {
  event.preventDefault();
  const sourceDir = byId('tag-stats-source').value.trim();
  const button = byId('tag-stats-submit');
  showMessage('tag-stats-message', '正在读取 tags.json…');
  button.disabled = true;
  try {
    const result = await window.pixivGui.loadTagStats(sourceDir);
    renderTagStats(result);
    showMessage('tag-stats-message', 'TAG 统计已更新。', true);
  } catch (error) {
    showMessage('tag-stats-message', error.message);
  } finally {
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
  const selected = await window.pixivGui.selectDirectory();
  if (selected) {
    byId(button.dataset.target).value = selected;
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
  byId('settings-form').addEventListener('submit', handleSettingsSubmit);
  byId('crawler-task-list').addEventListener('click', handleTaskAction);
  byId('filter-task-list').addEventListener('click', handleTaskAction);
  byId('collect-tags-task-list').addEventListener('click', handleTaskAction);
}

async function initialize() {
  bindEvents();
  setCrawlerMode('bookmark');
  renderTasks(await window.pixivGui.listTasks());
  window.pixivGui.onTasksChanged(renderTasks);
  try {
    await loadSettings();
  } catch (error) {
    showMessage('settings-message', error.message);
  }
}

initialize();
