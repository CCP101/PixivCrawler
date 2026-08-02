# Electron Windows GUI Design

## Goal

Add a simple Windows development GUI for the existing Pixiv crawler and TAG
filtering features. The application runs from the repository with `npm start`;
packaging and installation are outside this first version.

The GUI must:

- download the current user's public bookmarks;
- download all available artworks from a specified artist;
- filter already-downloaded images by TAG;
- allow up to three crawler tasks to run concurrently, with additional crawler
  tasks queued;
- show independent status and live logs for every task;
- remember application settings between launches.

## Scope

### Included

- Electron main, preload, and renderer processes.
- Native HTML, CSS, and JavaScript renderer without a frontend framework.
- One in-memory task queue shared by bookmark and artist crawler tasks.
- Complete TAG filter controls: TAG, source directory, output directory,
  exact/partial matching, and dry-run preview.
- Persisted Pixiv user ID, encrypted Cookie, proxy, image storage directory,
  and Python command.
- Small Python refactor that exposes the existing features through one CLI.
- Automated tests for the Python CLI/configuration boundary and Electron task
  queue/settings behavior.

The Pixiv user ID is included in settings because bookmark downloads and
authenticated artist requests require it in addition to the Cookie.

### Excluded

- Ranking and keyword crawler modes.
- Electron installers or a bundled Python runtime.
- Persisted task history or logs.
- Resuming interrupted tasks.
- Multiple application windows.
- Editing advanced crawler tuning such as retry counts, thread counts, or tag
  collection behavior from the GUI.

## Architecture

### Electron Processes

The Electron main process owns all privileged behavior:

- creates the single application window;
- reads and writes application settings;
- encrypts and decrypts the Cookie with Electron `safeStorage`;
- validates and launches Python child processes;
- manages crawler concurrency and queue state;
- collects stdout and stderr;
- terminates child process trees;
- sends bounded task updates to the renderer.

The renderer owns only presentation and user input. It has no Node.js access.
The window uses `contextIsolation: true` and `nodeIntegration: false`.

The preload script exposes a narrow API:

- load and save settings;
- select a directory;
- create, stop, cancel, and remove tasks;
- subscribe to task snapshots and log updates.

IPC handlers validate all received payloads in the main process before using
them.

### Python CLI

A new `pixiv_crawler/cli.py` is the only Python entry used by Electron:

```text
python -u pixiv_crawler/cli.py bookmark --max-images 20 --capacity-mb 200
python -u pixiv_crawler/cli.py artist --artist-id 32548944 --capacity-mb 200
python -u pixiv_crawler/cli.py filter-tag 猫 --source-dir images --output-dir selected/cat
```

The CLI configures the existing module-level configuration dictionaries before
constructing an existing crawler. It does not duplicate crawler logic.

Runtime values are supplied as follows:

- Cookie: `PIXIV_COOKIE` environment variable, so it is not exposed in process
  command-line arguments;
- Pixiv user ID, proxy, and image storage directory: validated CLI arguments;
- UTF-8 and unbuffered logs: child environment enables Python UTF-8 and
  unbuffered output.

The CLI exits nonzero with a concise error message for invalid input or failed
startup. Existing crawler output continues to flow to stdout/stderr for the
task log.

### Concurrent File Writes

Concurrent crawler tasks can target the same image directory. The current code
overwrites `tags.json`, so concurrency support must also make shared output
safe:

- each task merges newly collected tags into the existing index;
- the merge uses a cross-process lock file, writes a temporary JSON file, and
  atomically replaces `tags.json`;
- downloaded images are written to task-unique temporary files and atomically
  moved into place after a complete download;
- a TAG filter therefore sees either the previous or the complete new tag
  index, never a partially written JSON file.

## UI Design

The application uses the approved task-workbench layout.

### Navigation

A fixed left sidebar contains:

- **Crawler Tasks**
- **TAG Filter**
- **Application Settings**

The right side displays the selected workspace.

### Crawler Tasks

The upper section creates a task. A mode switch chooses:

- **Bookmarks**: maximum artwork count and traffic capacity in MB;
- **Artist**: artist UID and traffic capacity in MB.

Submitting creates a task card immediately. The lower section shows all
session tasks and the current crawler utilization, for example `Running 2 / 3`.

Task states are:

- `queued`
- `running`
- `completed`
- `failed`
- `stopped`
- `cancelled`

Each task card shows its type, important parameters, state, start/end time, and
available actions. A queued task can be cancelled. A running task can be
stopped. A finished task can be removed from the session list. Each card can
expand an independent live log panel.

Crawler tasks share three execution slots. The scheduler starts queued tasks
in submission order whenever a slot becomes available.

### TAG Filter

The TAG filter form contains:

- TAG text;
- source image directory;
- output directory;
- exact or partial match;
- dry-run preview toggle.

TAG filter jobs start immediately and do not consume one of the three crawler
slots. They still appear as task cards with status, result summary, and logs.
The result summary reports matched artwork and image counts by parsing the
existing CLI completion line.

### Application Settings

The settings page contains:

- Pixiv user ID;
- Pixiv Cookie in a password-style field;
- proxy URL or host/port string;
- image storage directory with a directory picker;
- Python command, defaulting to `python`.

Saving validates required fields and persists settings. Leaving the Cookie
field unchanged preserves the existing encrypted value. The UI never displays
the saved Cookie after reloading; it only indicates whether one is stored.

## Settings Storage

Settings are stored as JSON under Electron's `app.getPath("userData")`.
Non-sensitive values are stored directly. The Cookie is encrypted with
`safeStorage.encryptString()` and stored as Base64 ciphertext.

If OS encryption is unavailable or decryption fails, the application reports
the problem and requires the user to enter the Cookie again. It does not fall
back to plaintext storage.

Task state and logs remain in memory only and disappear when the application
closes.

## Task Management

Every task has:

- a generated ID;
- a type and validated parameter snapshot;
- a state;
- timestamps;
- a bounded log buffer;
- a child process reference while running;
- an optional result or error summary.

The main process emits snapshots when task state changes and incremental log
events while a child is running. Renderer reconnects receive a fresh snapshot.

Log output normalizes carriage-return progress updates from `tqdm` and retains
at most 2,000 logical lines per task. When the limit is exceeded, the oldest
lines are discarded.

Stopping a running task on Windows terminates the complete child process tree,
including crawler worker processes if introduced later. Closing the
application stops all running child process trees and discards queued tasks.

## Validation And Errors

Main-process validation rejects a task before launch when:

- the Python command cannot be started;
- required settings or task parameters are missing;
- numeric values are not positive integers;
- the configured image/source directory is invalid;
- a TAG filter source lacks the selected or default `tags.json`.

Failures are shown on the affected task card rather than in a global modal.
Settings validation errors remain next to the relevant field.

A Python nonzero exit marks the task failed and keeps its final logs visible.
A user stop marks the task stopped rather than failed. Cancelling a queued task
marks it cancelled without starting a child process.

## Repository Layout

The implementation adds:

```text
package.json
electron/
  main.js
  preload.js
  renderer/
    index.html
    styles.css
    app.js
  settings-store.js
  task-manager.js
  test/
pixiv_crawler/
  cli.py
tests/
  test_cli.py
```

Existing crawler and TAG filtering modules remain the implementation behind the
new CLI. Targeted edits to collector/downloader modules make concurrent output
atomic.

## Verification

Automated verification:

- existing Python tests continue to pass;
- Python tests cover CLI parsing, runtime configuration overrides, required
  Cookie handling, and atomic tag-index merging;
- Node tests cover settings serialization without exposing plaintext Cookie;
- Node tests cover FIFO scheduling, the three-task concurrency limit,
  cancellation, stop transitions, and slot release after completion;
- static checks confirm the renderer has no direct Node access.

Manual development verification:

1. Start the application with `npm start`.
2. Save settings, restart the application, and confirm non-sensitive settings
   and encrypted-Cookie presence are restored.
3. Run one bookmark task and one artist task and inspect independent live logs.
4. Submit four crawler tasks and confirm exactly three run while the fourth
   remains queued.
5. Stop a running task and confirm its process tree exits and the next queued
   task starts.
6. Run TAG dry-run and TAG copy operations and confirm their summaries and
   output.
7. Close the application with active tasks and confirm no Python child
   processes remain.
