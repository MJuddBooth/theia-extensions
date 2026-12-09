# theia-extensions

VS Code-API plugins for the Theia IDE. They can be installed into a packaged Theia
without rebuilding the app.

| Folder | Plugin | Contributes |
| --- | --- | --- |
| `git-tools/` | Git Tools | Agent tools `git_read`, `git_write`, `git_remote`, `git_destructive`, limited to repositories in the open workspace folders or Theia's allowed external paths |
| `theia-open-file/` | Open File Tool | Agent tool `open_file`: opens any file in the editor (relative paths resolve against the workspace folders), optionally at a line or range |

## Build and test

```sh
cd <plugin-folder>
npm install
npm test
```

## Deploy

```sh
scripts/deploy.sh <plugin-folder>
```

This builds the plugin and copies `package.json` and `out/` to
`~/.theia-ide/deployedPlugins/<publisher>.<name>-<version>`. Restart Theia afterwards.

## Package as .vsix

```sh
cd <plugin-folder>
npm run package          # creates <name>-<version>.vsix
```

Install it with the Theia command "Extensions: Install from VSIX..." and restart Theia.

## Releases

Pushing a tag `<plugin>-v<version>` runs `.github/workflows/release.yml`. It checks that the
version matches the plugin's `package.json`, runs the tests, builds the `.vsix` and attaches it to
a new GitHub release. To release:

```sh
# bump "version" in <plugin>/package.json and commit first
git tag git-tools-v0.2.1
git push origin git-tools-v0.2.1
```

## License

GNU General Public License v3.0 or later (`GPL-3.0-or-later`). See [LICENSE](LICENSE).

## Enabling the tools

Agent tools contributed by plugins are not available to agents automatically. Enable them for
each agent in Theia's AI configuration.

## git-tools permissions

Each git tool takes `repo`, `subcommand` and `args[]`. The repository and its top level must be
inside an open workspace folder or an entry of Theia's
`ai-features.workspaceFunctions.allowedExternalPaths` setting, after resolving symlinks. The setting
is read on every call; workspace-level values are ignored in untrusted workspaces. The plugin decides from the arguments which tool a
call needs and rejects it in any other tool, so Theia's per-tool permissions apply by risk:

| Tool | Suggested setting | Examples |
| --- | --- | --- |
| `git_read` | Always allow | status, log, diff, show, blame, grep, `branch -a`, `stash list`, `clean -n` |
| `git_write` | Confirm | add, commit, switch, `checkout <branch>`, `restore --staged`, `reset -- <paths>`, merge, rebase |
| `git_remote` | Confirm | fetch, pull, push (not forced or deleting) |
| `git_destructive` | Confirm or Disabled | `reset --hard`, `checkout -- <paths>`, clean, `branch -D`, `commit --amend`, `push --force` |

In every tool, options that run programs or reach outside the repository (`--output`, `--ext-diff`,
`--no-index`, `--upload-pack`, `--receive-pack`, `--exec`, `rebase -x`, `grep -O`, ...) and
absolute, `~` or `..` paths are rejected. Editors are disabled and stdin is closed, so interactive
commands fail instead of hanging. Git hooks still run.
