# theia-extensions

VS Code-API plugins for the Theia IDE. They can be installed into a packaged Theia
without rebuilding the app.

| Folder | Plugin | Contributes |
| --- | --- | --- |
| `git-readonly-tools/` | Git Read-Only Tools | Agent tools `git_status`, `git_log`, `git_show`, `git_diff`, `git_branch`, limited to the open workspace folders |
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

If the plugin doesn't load from there, package it with
`npx @vscode/vsce package --allow-missing-repository` and use the Theia command
"Extensions: Install from VSIX...".

## Enabling the tools

Agent tools contributed by plugins are not available to agents automatically. Enable them for
each agent in Theia's AI configuration.
