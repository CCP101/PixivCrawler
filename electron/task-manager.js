const crypto = require('node:crypto');


const TERMINAL_STATES = new Set([
  'completed',
  'failed',
  'stopped',
  'cancelled',
]);

function createTaskManager({
  startProcess,
  stopProcessTree,
  maxCrawlerTasks = 3,
  maxLogLines = 2000,
  idFactory = () => crypto.randomUUID(),
  now = () => Date.now(),
  onChange = () => {},
  onLog = () => {},
}) {
  const tasks = new Map();
  const crawlerQueue = [];

  function isCrawler(task) {
    return ['bookmark', 'artist', 'collect-tags'].includes(task.type);
  }

  function publicTask(task) {
    if (!task) {
      return undefined;
    }
    return {
      id: task.id,
      type: task.type,
      params: { ...task.params },
      state: task.state,
      createdAt: task.createdAt,
      startedAt: task.startedAt,
      endedAt: task.endedAt,
      logs: [...task.logs],
      result: task.result,
      error: task.error,
    };
  }

  function snapshot() {
    return [...tasks.values()].map(publicTask);
  }

  function notify() {
    onChange(snapshot());
  }

  function storeLines(task, lines, stream) {
    if (!lines.length) {
      return;
    }
    task.logs.push(...lines);
    if (task.logs.length > maxLogLines) {
      task.logs.splice(0, task.logs.length - maxLogLines);
    }
    const summary = [...lines].reverse().find(
      (line) => line.startsWith('matched ')
        || line.startsWith('task complete')
        || line.startsWith('tag collection complete'),
    );
    if (summary) {
      task.result = summary;
    }
    onLog({ taskId: task.id, stream, lines });
    notify();
  }

  function appendLog(task, chunk, stream) {
    const combined = task.outputBuffers[stream]
      + String(chunk).replaceAll('\r', '\n');
    const parts = combined.split('\n');
    task.outputBuffers[stream] = parts.pop();
    storeLines(
      task,
      parts.map((line) => line.trimEnd()).filter(Boolean),
      stream,
    );
  }

  function flushLogs(task) {
    for (const stream of ['stdout', 'stderr']) {
      const line = task.outputBuffers[stream].trimEnd();
      task.outputBuffers[stream] = '';
      if (line) {
        storeLines(task, [line], stream);
      }
    }
  }

  function runningCrawlerCount() {
    return [...tasks.values()].filter(
      (task) => isCrawler(task) && task.state === 'running',
    ).length;
  }

  function finishTask(task, state, error) {
    if (TERMINAL_STATES.has(task.state)) {
      return;
    }
    flushLogs(task);
    task.state = state;
    task.error = error || '';
    task.endedAt = now();
    task.process = null;
    notify();
    schedule();
  }

  function attachProcess(task, process) {
    process.stdout?.on('data', (chunk) => appendLog(task, chunk, 'stdout'));
    process.stderr?.on('data', (chunk) => appendLog(task, chunk, 'stderr'));
    process.on('error', (error) => {
      finishTask(task, 'failed', error.message);
    });
    process.on('close', (code) => {
      if (task.stopRequested) {
        finishTask(task, 'stopped');
      } else if (code === 0) {
        finishTask(task, 'completed');
      } else {
        finishTask(task, 'failed', `Process exited with code ${code}`);
      }
    });
  }

  function startTask(task) {
    task.state = 'running';
    task.startedAt = now();
    notify();
    try {
      task.process = startProcess(publicTask(task));
      attachProcess(task, task.process);
    } catch (error) {
      finishTask(task, 'failed', error.message);
    }
  }

  function schedule() {
    while (runningCrawlerCount() < maxCrawlerTasks && crawlerQueue.length) {
      const taskId = crawlerQueue.shift();
      const task = tasks.get(taskId);
      if (task?.state === 'queued') {
        startTask(task);
      }
    }
  }

  function createTask(input) {
    if (![
      'bookmark',
      'artist',
      'filter-tag',
      'collect-tags',
    ].includes(input.type)) {
      throw new Error(`Unsupported task type: ${input.type}`);
    }
    const task = {
      id: idFactory(),
      type: input.type,
      params: { ...(input.params || {}) },
      state: 'queued',
      createdAt: now(),
      startedAt: null,
      endedAt: null,
      logs: [],
      result: '',
      error: '',
      process: null,
      stopRequested: false,
      outputBuffers: {
        stdout: '',
        stderr: '',
      },
    };
    tasks.set(task.id, task);
    notify();

    if (isCrawler(task)) {
      crawlerQueue.push(task.id);
      schedule();
    } else {
      startTask(task);
    }
    return task.id;
  }

  function cancelTask(taskId) {
    const task = tasks.get(taskId);
    if (!task || task.state !== 'queued') {
      return false;
    }
    finishTask(task, 'cancelled');
    return true;
  }

  async function stopTask(taskId) {
    const task = tasks.get(taskId);
    if (!task || task.state !== 'running') {
      return false;
    }
    task.stopRequested = true;
    try {
      await stopProcessTree(task.process);
      finishTask(task, 'stopped');
      return true;
    } catch (error) {
      finishTask(task, 'failed', `Failed to stop process: ${error.message}`);
      return false;
    }
  }

  function removeTask(taskId) {
    const task = tasks.get(taskId);
    if (!task || !TERMINAL_STATES.has(task.state)) {
      return false;
    }
    tasks.delete(taskId);
    notify();
    return true;
  }

  async function shutdown() {
    for (const task of tasks.values()) {
      if (task.state === 'queued') {
        finishTask(task, 'cancelled');
      }
    }
    await Promise.all(
      [...tasks.values()]
        .filter((task) => task.state === 'running')
        .map((task) => stopTask(task.id)),
    );
  }

  return {
    cancelTask,
    createTask,
    getTask: (taskId) => publicTask(tasks.get(taskId)),
    removeTask,
    shutdown,
    snapshot,
    stopTask,
  };
}

module.exports = {
  createTaskManager,
};
