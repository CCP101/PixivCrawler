# Electron Windows GUI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an `npm start` Electron Windows GUI for bookmark downloads, artist downloads, and TAG filtering with persisted settings and a three-slot crawler queue.

**Architecture:** Electron's main process owns encrypted settings, directory selection, child processes, and the in-memory task scheduler. A secure preload bridge exposes a narrow API to a native HTML/CSS/JavaScript renderer. A new Python CLI configures and calls the existing crawler/filter modules, while focused atomic-file helpers protect shared output from concurrent crawler tasks.

**Tech Stack:** Python 3 `unittest`, Electron 42, Node.js 22 built-in test runner, native HTML/CSS/JavaScript.

---

## File Map

- Create `pixiv_crawler/cli.py`: parse GUI-facing commands, apply runtime config, invoke existing features.
- Create `pixiv_crawler/atomic_files.py`: cross-process lock, atomic JSON merge, and atomic byte replacement helpers.
- Modify `pixiv_crawler/collector/collector.py`: merge tags atomically instead of overwriting.
- Modify `pixiv_crawler/downloader/download_image.py`: write complete images through a temporary file.
- Modify `pixiv_crawler/filter_by_tag.py`: expose a reusable filtering function for the CLI.
- Create `tests/test_cli.py`: CLI parsing, validation, runtime config, and dispatch tests.
- Create `tests/test_atomic_files.py`: atomic merge and byte-write tests.
- Create `package.json` and `package-lock.json`: Electron development commands and Node tests.
- Create `electron/settings-store.js`: encrypted settings persistence with dependency injection.
- Create `electron/task-manager.js`: queue, process lifecycle, logs, and task snapshots.
- Create `electron/test/settings-store.test.js`: settings persistence tests.
- Create `electron/test/task-manager.test.js`: scheduling and task transition tests.
- Create `electron/main.js`: BrowserWindow, IPC validation, process command construction, and app shutdown.
- Create `electron/preload.js`: restricted renderer bridge.
- Create `electron/renderer/index.html`: approved task-workbench layout.
- Create `electron/renderer/styles.css`: Windows desktop UI styling.
- Create `electron/renderer/app.js`: forms, navigation, task cards, logs, and IPC interactions.
- Modify `.gitignore`: ignore `node_modules/` and visual brainstorming scratch files.
- Modify `README.md`: document Electron development startup and settings.

### Task 1: Python Runtime CLI

**Files:**
- Create: `tests/test_cli.py`
- Create: `pixiv_crawler/cli.py`
- Modify: `pixiv_crawler/filter_by_tag.py`

- [ ] **Step 1: Write failing CLI tests**

Cover runtime configuration, missing Cookie rejection, bookmark/artist dispatch,
and TAG filtering through a callable function:

```python
def test_apply_runtime_config_sets_gui_values(self):
    applyRuntimeConfig("42", "http://127.0.0.1:1080", self.tmp_dir)
    self.assertEqual(USER_CONFIG["USER_ID"], "42")
    self.assertEqual(NETWORK_CONFIG["PROXY"], {"http": "...", "https": "..."})
    self.assertTrue(DOWNLOAD_CONFIG["STORE_PATH"].endswith(os.sep))

def test_run_rejects_crawler_without_cookie(self):
    with self.assertRaisesRegex(ValueError, "Cookie"):
        run(["bookmark", "--user-id", "42", "--max-images", "5",
             "--capacity-mb", "100", "--store-path", self.tmp_dir],
            environ={})
```

- [ ] **Step 2: Run tests and verify RED**

Run: `python -m unittest tests.test_cli -v`

Expected: FAIL because `pixiv_crawler/cli.py` and the reusable TAG function do
not exist.

- [ ] **Step 3: Implement the minimal CLI**

Implement:

```python
def applyRuntimeConfig(user_id, proxy, store_path, cookie):
    USER_CONFIG["USER_ID"] = user_id
    USER_CONFIG["COOKIE"] = cookie
    NETWORK_CONFIG["PROXY"] = buildProxyConfig(proxy)
    DOWNLOAD_CONFIG["STORE_PATH"] = os.path.join(
        os.path.abspath(store_path), "")
```

Add `runFilter(...)` to `filter_by_tag.py`, then dispatch `bookmark`, `artist`,
and `filter-tag` from `cli.run()`.

- [ ] **Step 4: Run tests and verify GREEN**

Run: `python -m unittest tests.test_cli tests.test_filter_by_tag -v`

Expected: all CLI and existing TAG filter tests pass.

- [ ] **Step 5: Commit**

```powershell
git add -- pixiv_crawler/cli.py pixiv_crawler/filter_by_tag.py tests/test_cli.py
git commit -m "feat: add GUI-facing Python CLI"
```

### Task 2: Concurrent Output Safety

**Files:**
- Create: `tests/test_atomic_files.py`
- Create: `pixiv_crawler/atomic_files.py`
- Modify: `pixiv_crawler/collector/collector.py`
- Modify: `pixiv_crawler/downloader/download_image.py`
- Modify: `tests/test_tag_metadata.py`

- [ ] **Step 1: Write failing atomic-file tests**

Cover merging existing/new tag maps and replacing image bytes without leaving
temporary files:

```python
def test_merge_json_map_preserves_existing_keys(self):
    mergeJsonMap(self.path, {"1": ["cat"]})
    mergeJsonMap(self.path, {"2": ["dog"]})
    self.assertEqual(load_json(self.path),
                     {"1": ["cat"], "2": ["dog"]})

def test_atomic_write_bytes_replaces_target(self):
    atomicWriteBytes(self.path, b"complete")
    self.assertEqual(self.path.read_bytes(), b"complete")
    self.assertEqual(list(self.path.parent.glob("*.tmp")), [])
```

- [ ] **Step 2: Run tests and verify RED**

Run: `python -m unittest tests.test_atomic_files -v`

Expected: FAIL because `atomic_files.py` does not exist.

- [ ] **Step 3: Implement atomic helpers and integrations**

Use an exclusive `.lock` file with bounded retry, `tempfile.mkstemp()` in the
target directory, `os.replace()`, and `finally` cleanup. Change tag collection
to call `mergeJsonMap()` and image download to call `atomicWriteBytes()`.

- [ ] **Step 4: Run tests and verify GREEN**

Run:
`python -m unittest tests.test_atomic_files tests.test_tag_metadata tests.test_download -v`

Expected: all tests pass and no temporary files remain.

- [ ] **Step 5: Commit**

```powershell
git add -- pixiv_crawler/atomic_files.py pixiv_crawler/collector/collector.py pixiv_crawler/downloader/download_image.py tests/test_atomic_files.py tests/test_tag_metadata.py
git commit -m "fix: make crawler output concurrency safe"
```

### Task 3: Electron Settings Store

**Files:**
- Create: `package.json`
- Create: `package-lock.json`
- Create: `electron/settings-store.js`
- Create: `electron/test/settings-store.test.js`
- Modify: `.gitignore`

- [ ] **Step 1: Add Node test scaffold and failing settings tests**

Use `node:test` with an injected crypto adapter and temporary directory:

```javascript
test('stores encrypted cookie without plaintext', () => {
  const store = createSettingsStore({ filePath, crypto: fakeCrypto });
  store.save({ userId: '42', cookie: 'secret', proxy: '', storePath: 'images',
               pythonCommand: 'python' });
  assert.equal(readFileSync(filePath, 'utf8').includes('secret'), false);
  assert.equal(store.load().hasCookie, true);
});
```

Set scripts:

```json
{
  "main": "electron/main.js",
  "scripts": {
    "start": "electron .",
    "test:node": "node --test electron/test/*.test.js",
    "test": "npm run test:node"
  },
  "devDependencies": { "electron": "42.3.3" }
}
```

- [ ] **Step 2: Install Electron and verify RED**

Run: `npm install`

Run: `npm run test:node`

Expected: FAIL because `electron/settings-store.js` does not exist.

- [ ] **Step 3: Implement settings persistence**

Implement `createSettingsStore({ filePath, crypto })` with:

- defaults for user ID, proxy, store path, and Python command;
- encrypted Base64 Cookie storage;
- preserving the current Cookie when the submitted Cookie is empty;
- no plaintext Cookie returned by `load()`, only `hasCookie`;
- `getRuntimeSettings()` for main-process task launch.

- [ ] **Step 4: Run tests and verify GREEN**

Run: `npm run test:node`

Expected: all settings tests pass.

- [ ] **Step 5: Commit**

```powershell
git add -- package.json package-lock.json .gitignore electron/settings-store.js electron/test/settings-store.test.js
git commit -m "feat: persist Electron application settings"
```

### Task 4: Electron Task Manager

**Files:**
- Create: `electron/task-manager.js`
- Create: `electron/test/task-manager.test.js`

- [ ] **Step 1: Write failing scheduler tests**

Use injected `startProcess` and `stopProcessTree` functions. Cover:

- FIFO start order;
- exactly three simultaneous crawler tasks;
- TAG filters starting immediately outside crawler slots;
- cancelling queued tasks;
- stopping running tasks;
- starting the next queued task after process completion;
- bounded, carriage-return-normalized logs.

Example:

```javascript
test('queues the fourth crawler until a slot opens', () => {
  const manager = createTaskManager({ maxCrawlerTasks: 3, startProcess });
  const ids = [1, 2, 3, 4].map(() => manager.createTask(crawlerInput()));
  assert.deepEqual(manager.snapshot().map(task => task.state),
                   ['running', 'running', 'running', 'queued']);
  processes[0].emit('close', 0);
  assert.equal(manager.getTask(ids[3]).state, 'running');
});
```

- [ ] **Step 2: Run tests and verify RED**

Run: `npm run test:node`

Expected: FAIL because `electron/task-manager.js` does not exist.

- [ ] **Step 3: Implement task manager**

Implement `createTaskManager()` with event callbacks, task snapshots, separate
crawler/TAG scheduling, child stdout/stderr line buffering, stop/cancel/remove,
and `shutdown()`.

- [ ] **Step 4: Run tests and verify GREEN**

Run: `npm run test:node`

Expected: all settings and task manager tests pass.

- [ ] **Step 5: Commit**

```powershell
git add -- electron/task-manager.js electron/test/task-manager.test.js
git commit -m "feat: add Electron task scheduler"
```

### Task 5: Secure Electron Integration

**Files:**
- Create: `electron/main.js`
- Create: `electron/preload.js`
- Create: `electron/command-builder.js`
- Create: `electron/test/command-builder.test.js`

- [ ] **Step 1: Write failing command and validation tests**

Cover bookmark, artist, and TAG command construction, required settings,
positive integer validation, and environment-only Cookie transmission:

```javascript
test('keeps cookie out of command arguments', () => {
  const launch = buildLaunch(bookmarkTask, runtimeSettings, repoRoot);
  assert.equal(launch.args.includes(runtimeSettings.cookie), false);
  assert.equal(launch.env.PIXIV_COOKIE, runtimeSettings.cookie);
});
```

- [ ] **Step 2: Run tests and verify RED**

Run: `npm run test:node`

Expected: FAIL because `command-builder.js` does not exist.

- [ ] **Step 3: Implement command builder, main process, and preload**

The main process must:

- create `BrowserWindow` with isolation enabled and Node integration disabled;
- instantiate settings and task managers;
- build Python `spawn()` calls with `-u pixiv_crawler/cli.py`;
- use `taskkill /pid <pid> /t /f` on Windows;
- register validated IPC handlers;
- stop all children on `before-quit`.

The preload bridge exposes only the approved settings, directory, task, and
subscription APIs.

- [ ] **Step 4: Run tests and static security check**

Run: `npm run test:node`

Run:
`rg -n "nodeIntegration:\\s*true|contextIsolation:\\s*false|require\\(" electron/renderer`

Expected: tests pass and the static search returns no renderer matches.

- [ ] **Step 5: Commit**

```powershell
git add -- electron/main.js electron/preload.js electron/command-builder.js electron/test/command-builder.test.js
git commit -m "feat: connect Electron to Python tasks"
```

### Task 6: Approved Task-Workbench Renderer

**Files:**
- Create: `electron/renderer/index.html`
- Create: `electron/renderer/styles.css`
- Create: `electron/renderer/app.js`

- [ ] **Step 1: Create the semantic workbench markup**

Create sidebar navigation and three workspaces with labeled forms, accessible
buttons, task-list container, empty states, and inline validation containers.

- [ ] **Step 2: Implement renderer state and interactions**

Implement:

- navigation and bookmark/artist mode switching;
- settings load/save and directory pickers;
- crawler and TAG form submissions;
- task card rendering with status badges;
- expandable independent logs;
- cancel, stop, remove actions;
- `Running n / 3` utilization.

- [ ] **Step 3: Implement desktop styling**

Use a restrained dark-blue Windows desktop layout with a fixed sidebar,
responsive form grids, readable task cards, high-contrast status badges, and
monospace log panels.

- [ ] **Step 4: Run automated and static checks**

Run: `npm run test:node`

Run:
`rg -n "nodeIntegration:\\s*true|contextIsolation:\\s*false|require\\(" electron/renderer`

Expected: Node tests pass and no renderer security matches are returned.

- [ ] **Step 5: Commit**

```powershell
git add -- electron/renderer/index.html electron/renderer/styles.css electron/renderer/app.js
git commit -m "feat: add Pixiv task workbench UI"
```

### Task 7: Documentation And End-To-End Verification

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Document GUI development workflow**

Add prerequisites, `npm install`, `npm start`, settings fields, supported
tasks, three-task queue behavior, and the fact that task history is not saved.

- [ ] **Step 2: Run the complete Python suite**

Run: `python -m unittest discover -s tests -v`

Expected: all Python tests pass.

- [ ] **Step 3: Run the complete Node suite**

Run: `npm test`

Expected: all Node tests pass.

- [ ] **Step 4: Run consistency checks**

Run: `git diff --check`

Run:
`rg -n "nodeIntegration:\\s*true|contextIsolation:\\s*false|require\\(" electron/renderer`

Expected: no whitespace errors and no renderer security matches.

- [ ] **Step 5: Start and inspect the GUI**

Run: `npm start`

Use the in-app browser or Electron window inspection to confirm the sidebar,
three pages, settings form, crawler form, TAG form, empty task state, and no
startup console errors. Do not start a real Pixiv crawl during verification.

- [ ] **Step 6: Commit documentation**

```powershell
git add -- README.md
git commit -m "docs: explain Electron GUI workflow"
```

- [ ] **Step 7: Review final scope**

Run: `git status --short --branch`

Run: `git log --oneline --decorate -10`

Confirm the user's pre-existing `.idea/PixivCrawler.iml`,
`pixiv_crawler/main.py`, and `pixiv_crawler/images_pickup/` changes remain
untouched and uncommitted.
