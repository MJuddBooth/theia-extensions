# Development notes

A summary of the agent chat (December 2026) in which this repository and its plugins were built.
It records what was built, the decisions behind it, what we learned about Theia, and what is still
open.

## Repository

```
theia-extensions/
├── README.md
├── docs/development-notes.md   (this file)
├── scripts/deploy.sh           build a plugin and copy it into ~/.theia-ide/deployedPlugins
├── git-tools/                  booth.git-tools (0.2.1)
└── theia-open-file/            booth.theia-open-file (0.1.1)
```

- Both plugins use the VS Code extension API (`vscode.lm.registerTool` with
  `contributes.languageModelTools`), so they install into a packaged Theia without rebuilding it.
- Each plugin: `npm install && npm test` (`tsc`, then `node --test out/test/`). Logic that can be
  tested is kept in modules that don't import `vscode`.
- Deploy: `scripts/deploy.sh <plugin-folder>` builds and copies `package.json` and `out/` to
  `~/.theia-ide/deployedPlugins/<publisher>.<name>-<version>`. Remove the previous version's folder
  by hand, then restart Theia. Fallback if a plugin doesn't load: build a `.vsix` with
  `npx @vscode/vsce package --allow-missing-repository` and use "Extensions: Install from VSIX...".

## Commits

| Commit | Change |
| --- | --- |
| `ace274e` | Repo created. `git-readonly-tools` moved here from `~/.theia-ide/extensions/` (indentation fix in `resolveRepo`). `theia-open-file` 0.1.0 added. |
| `20e5f54` | `theia-open-file` 0.1.1: may open files outside the workspace. |
| `20de96e` | `git-readonly-tools` replaced by `git-tools` 0.2.0 with four risk-level tools. |
| `73c5950` | `git-tools` 0.2.1: repositories under Theia's `allowedExternalPaths` are allowed. |

## theia-open-file (`open_file`)

Opens a file in the Theia editor, optionally selecting a line or range.

- `path`: workspace-relative (`my-repo/src/app.py`), relative to a workspace folder,
  absolute, `~/`-prefixed or a `file://` URI. Relative paths are resolved against the workspace
  folders; other forms may point anywhere (decision changed in 0.1.1 — the first plan restricted it
  to the workspace, but that wasn't what was wanted).
- `line`, `column`, `endLine`, `endColumn` are 1-based. `endLine` without `endColumn` selects to the
  end of that line. Lines are clamped to the file length; a reversed range is swapped.
- Arguments are validated before opening. If a text editor can't show the file, it falls back to
  `vscode.open` without a selection.
- Directories, empty paths and missing files return errors; the not-found message says whether the
  path was absolute or relative.
- Code: `src/resolve-path.ts` (pure logic, 15 tests), `src/extension.ts`.
- Checked by hand in Theia: missing file → error; file outside the workspace opens; opening at
  line 345 selects that line.

## git-tools (`git_read`, `git_write`, `git_remote`, `git_destructive`)

### Why four tools

Theia's tool permissions (always allow / confirm / disabled) apply to a whole tool, not to its
arguments. A single "run any git command" tool would need one setting for both `git status` and
`git push --force`. Splitting by risk lets each level get its own permission.

Each tool takes `repo`, `subcommand` and `args[]`. `classify()` in `src/git-command.ts` decides from
the subcommand and arguments which tool a call needs; any other tool rejects it and names the right
one (e.g. `"git reset --hard" must be run with git_destructive, not git_write`).

| Tool | Suggested permission | Examples |
| --- | --- | --- |
| `git_read` | Always allow | status, log, diff, show, blame, grep, ls-files, rev-parse, `branch -a`, `tag -l`, `stash list`, `remote -v`, `clean -n` |
| `git_write` | Confirm | add, commit, switch, `checkout <branch>`, branch/tag create, stash push/pop, `restore --staged`, `reset [HEAD] [-- paths]`, rm, mv, merge, rebase, cherry-pick, revert, `remote add` |
| `git_remote` | Confirm | fetch, pull, push (not forced/deleting), `remote show/update/prune` |
| `git_destructive` | Confirm or Disabled | `reset --hard/--soft/<commit>`, `restore` of the worktree, `checkout -- paths`/`-f`/`-B`, `switch -C/-f`, clean, `branch -D/-M/-f`, `tag -d/-f`, `stash drop/clear`, `commit --amend`, `--abort/--skip/--quit`, `push --force/--force-with-lease/--delete/--mirror/+ref/:ref`, `rm -f`, `mv -f`, `remote remove`, `reflog expire/delete` |

Decisions worth remembering:

- Abbreviated long options (`--forc`, `--ha`) and short clusters (`-uf`, `-df`) count as the full
  option when they make a call riskier; flags that make a call *less* risky (`--dry-run`,
  `--staged`) must be spelled exactly.
- `commit --amend` is destructive (rewrites history).
- `git_write checkout <name>` gets a trailing `--`, so git treats `<name>` as a ref only and refuses
  instead of discarding a file's changes (tested against a real repo).
- Not supported: `config`, `submodule`, `bisect`, `clone`, `worktree`, `notes` — some can install
  programs that later git commands run. Use `shellExecute` for those.
- `package.json` subcommand enums must match `TOOL_SUBCOMMANDS`; a test enforces this.

### Safety rules (all tools)

- Rejected options: `--output`, `--ext-diff`, `--no-index`, `--open-files-in-pager`,
  `--upload-pack`, `--receive-pack`, `--exec`, `--exec-path`, `--contents`, `--ignore-revs-file`,
  `--pathspec-from-file` (and abbreviations), `grep -O`, `rebase -x`. Global options such as `-c`,
  `--git-dir` and `--work-tree` can't be passed because `args` follow the subcommand.
- Absolute, `~` and `..` paths are rejected in positionals, pathspecs and option values. Commit,
  tag, merge and stash `-m/--message` text is exempt. Known false rejections: path-like search
  values such as `log --grep=/api`.
- argv always starts with `-c core.fsmonitor=false --no-pager`; diff/log/show get `--no-ext-diff`.
- Environment: `GIT_TERMINAL_PROMPT=0`, `GIT_PAGER=cat`, `GIT_EDITOR=:`, `GIT_SEQUENCE_EDITOR=:`,
  `GIT_MERGE_AUTOEDIT=no`, `GIT_OPTIONAL_LOCKS=0` for reads; stdin is closed so prompts fail instead
  of hanging. Timeouts: 120 s for `git_remote`, 30 s otherwise; output capped at 200 KB.
- Git hooks still run.

### Which repositories are allowed (0.2.1)

- The repo directory and its `git rev-parse --show-toplevel` must both be inside an open workspace
  folder or an entry of `ai-features.workspaceFunctions.allowedExternalPaths`, after resolving
  symlinks (stricter than Theia's own check, which doesn't resolve symlinks).
- The setting is read on every call. Entries are handled like Theia does: absolute, `~/` and
  `file://` accepted; trailing `/` ignored; blanks, relative entries, other schemes and missing
  paths skipped; case-insensitive on macOS. In an untrusted workspace only the user-level value is
  used.
- `repo` may be a workspace folder name (`hse`), a path relative to a workspace folder, or an
  absolute or `~/` path. With no workspace open, an absolute or `~/` repo still works.
- Consequence: every allow-listed folder is a place where agents can run git, including
  `git_destructive` (subject to its permission).
- Code: `src/git-command.ts` (parsing/classification/safety), `src/repo-access.ts` (path logic),
  `src/extension.ts`. 24 tests, including runs against a real temporary repository.

## Things learned about Theia

- Plugin tools must be enabled per agent (`ai-features.agentSettings.<Agent>.genericCapabilitySelections.functions`)
  and given a permission in `ai-features.chat.toolConfirmation`. A newly deployed plugin needs a
  Theia restart.
- Theia sends all preferences to plugins (`getPreferences` in
  `packages/plugin-ext/src/main/browser/preference-registry-main.ts`), so a plugin can read
  `ai-features.*` settings it doesn't declare.
- `allowedExternalPaths` is defined in `packages/ai-ide/src/common/workspace-preferences.ts` and
  checked in `packages/ai-ide/src/browser/workspace-functions.ts` (`ensureAccessible`). Changes take
  effect immediately. `~/git/theia-extensions` had to be added before the built-in file tools could
  read or write this repo; until then all files were written from the shell.
- `writeFileReplacements` re-indents and strips trailing whitespace (eclipse-theia/theia#18413).
  Exact-string replacements in a small Python script, or `writeFileContent`, are safer.
- A shell deny rule blocks `node -e`; use `grep` or a script file instead.

## Open items

1. Settings still reference the removed tools. In `~/.theia-ide/settings.json`, replace
   `git_status`/`git_log`/`git_show`/`git_diff`/`git_branch` in `ai-features.chat.toolConfirmation`
   and in the Coder agent's `functions` list with `git_read`, `git_write`, `git_remote`,
   `git_destructive` (permissions as in the table above), and enable them for the chat session.
2. Manual tests in Theia after that:
   - `git_read`, repo `~/git/theia-extensions`, `status --short --branch` → `## main`.
   - `git_read`, repo `/opt/homebrew`, `status` → "outside the open workspace folders and the
     allowedExternalPaths preference" error.
   - `git_read`, `commit -m test` → "must be run with git_write".
3. Push when ready: `git push -u origin main`.
