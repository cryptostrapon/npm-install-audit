#!/usr/bin/env node
// npm-install-audit: look before you run.
// Usage: node audit.js [--json] [--version] ./some-repo
// Read only, no network, no dependencies. A clean result is not proof of safety.
const fs = require("fs");
const path = require("path");

// Read a small regular file through one file descriptor, so the size check
// and the read refer to the same file (no stat-then-read race). Returns null
// for non-regular files or files at or above the size limit.
function readSmall(file, max) {
  const fd = fs.openSync(file, "r");
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size >= max) return null;
    const buf = Buffer.alloc(st.size);
    let off = 0;
    while (off < st.size) {
      const n = fs.readSync(fd, buf, off, st.size - off, off);
      if (n === 0) break;
      off += n;
    }
    return buf.toString("utf8", 0, off);
  } finally {
    fs.closeSync(fd);
  }
}

if (process.argv.includes("--version")) { console.log("npm-install-audit 1.10.0"); process.exit(0); }

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");
const targetArg = args.find((a) => !a.startsWith("-")) || ".";

let root;
try {
  root = path.resolve(targetArg);
  if (!fs.statSync(root).isDirectory()) throw new Error("not a directory");
} catch (e) {
  if (jsonMode) {
    process.stdout.write(JSON.stringify({ error: "Cannot read directory: " + targetArg }) + "\n");
  } else {
    console.error("Cannot read directory: " + targetArg);
  }
  process.exit(2);
}

const HOOKS = ["preinstall", "install", "postinstall", "prepare"];
const SKIP_DIRS = new Set([".git", "node_modules"]);

const RISKY = [
  [/child_process|execSync|execFileSync|spawnSync|\bspawn\(/, "runs shell commands"],
  [/\beval\(|new Function\(/, "evaluates code at runtime"],
  [/\batob\(|Buffer\.from\([^)]*base64/, "decodes base64 at runtime"],
  [/(curl|wget)\s[^\n]*\|\s*(sh|bash)/, "pipes a download into a shell"],
  [
    /Login Data|keystore|wallet\.dat|\.ssh[\/\\]|id_rsa|\.aws[\/\\]credentials|Local Storage[\/\\]leveldb/i,
    "touches key, wallet or browser data paths",
  ],
];

const NON_REGISTRY_DEP = [
  [/^git\+https?:\/\//i,  "git URL dependency (bypasses npm registry)"],
  [/^git\+ssh:\/\//i,     "git+ssh URL dependency (bypasses npm registry)"],
  [/^git(\+file)?:\/\//i, "git:// URL dependency (bypasses npm registry)"],
  [/^github:/i,           "GitHub shorthand dependency (bypasses npm registry)"],
  [/^bitbucket:/i,        "Bitbucket shorthand dependency (bypasses npm registry)"],
  [/^gitlab:/i,           "GitLab shorthand dependency (bypasses npm registry)"],
  [/^https?:\/\/.*\.(tgz|tar\.gz)(#.*)?$/i, "tarball URL dependency (bypasses npm registry)"],
  [/^https?:\/\//i,       "URL dependency (bypasses npm registry)"],
  [/^file:/i,             "local file: dependency (install-time arbitrary path)"],
  [/^link:/i,             "local link: dependency (install-time arbitrary path)"],
  // npm reads a bare "user/repo" (optionally "#ref") as a GitHub repo
  [/^[A-Za-z0-9][\w.-]*\/[\w.-]+(#\S*)?$/, "bare user/repo GitHub dependency (bypasses npm registry)"],
];

const SOURCE_EXT = /\.(js|cjs|mjs|jsx|ts|mts|cts|tsx|sh)$/;

const GIT_CONFIG_RISKY = [
  [/^\s*hookspath\s*=/i, "core.hooksPath points git hooks to another folder"],
  [/^\s*fsmonitor\s*=/i, "core.fsmonitor runs a program on git status"],
  [/^\s*(sshcommand|pager|editor|askpass)\s*=/i, "sets a program that git runs for you"],
  [/^\s*[\w.-]+\s*=\s*!/, "defines an alias or helper that runs a shell command"],
  [/^\s*(clean|smudge|process|textconv)\s*=/i, "defines a filter or diff driver that runs a program"],
];

const findingsList = [];

// Values printed below come from files in the scanned repo. Escape control
// characters (including newlines and ANSI escape sequences) and bidi overrides
// so a malicious repo cannot erase, fake or reorder findings in the terminal.
const UNSAFE_TERMINAL_CHARS = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const safeText = (s) =>
  String(s).replace(UNSAFE_TERMINAL_CHARS, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

const flag = (file, msg) => {
  const rel = path.relative(root, file);
  findingsList.push({ file: rel, rule: msg, message: rel + ": " + msg });
  if (!jsonMode) {
    console.log("! " + safeText(rel) + ": " + safeText(msg));
  }
};

function checkPackage(file) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    flag(file, "package.json could not be parsed, read it by hand");
    return;
  }

  for (const h of HOOKS) {
    if (pkg.scripts && pkg.scripts[h]) {
      flag(file, h + " hook runs: " + pkg.scripts[h]);
    }
  }

  if (Array.isArray(pkg.trustedDependencies) && pkg.trustedDependencies.length) {
    flag(file, "trustedDependencies lets these packages run install scripts under Bun: " + pkg.trustedDependencies.slice(0, 10).join(", "));
  }

  if (
  pkg.pnpm &&
  typeof pkg.pnpm === "object" &&
  Array.isArray(pkg.pnpm.onlyBuiltDependencies) &&
  pkg.pnpm.onlyBuiltDependencies.length
  ) {
    flag(
      file,
      "pnpm.onlyBuiltDependencies allows build scripts for: " +
        pkg.pnpm.onlyBuiltDependencies.slice(0, 10).join(", "),
    );
  }

  if (typeof pkg.packageManager === "string" && /https?:\/\/|file:/i.test(pkg.packageManager)) {
    flag(file, "packageManager points Corepack at a URL or file (Corepack runs it when COREPACK_ENABLE_UNSAFE_CUSTOM_URLS=1): " + pkg.packageManager.replace(/\/\/[^@\/]*@/, "//"));
  }

  if (pkg["simple-git-hooks"] && typeof pkg["simple-git-hooks"] === "object" && !Array.isArray(pkg["simple-git-hooks"])) {
    const hooks = Object.keys(pkg["simple-git-hooks"]).filter((k) => !k.startsWith("_") && k !== "preserveUnused");
    if (hooks.length) {
      flag(file, "simple-git-hooks defines git hooks (" + hooks.join(", ") + ") that run after the hook manager is installed (review to confirm they are expected)");
    } else {
      flag(file, "simple-git-hooks field installs git hooks that run after the hook manager is installed (review to confirm they are expected)");
    }
  }

  const checkSpec = (name, spec) => {
    if (typeof spec !== "string") return;
    for (const [re, why] of NON_REGISTRY_DEP) {
      if (re.test(spec)) {
        flag(file, `"${name}": "${spec}" — ${why}`);
        break;
      }
    }
  };

  const depFields = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
  for (const field of depFields) {
    const deps = pkg[field];
    if (!deps || typeof deps !== "object") continue;
    for (const [name, spec] of Object.entries(deps)) checkSpec(name, spec);
  }

  // npm overrides, Yarn resolutions and pnpm.overrides can redirect a
  // normal-looking package name to a git URL, tarball, file: path or other
  // non-registry source. Keys may nest (for example "foo": { ".": "git+https://..." }),
  // so check every string value at any depth, not just the top level.
  const walkSpecs = (obj) => {
    if (!obj || typeof obj !== "object") return;
    for (const [name, value] of Object.entries(obj)) {
      if (typeof value === "string") checkSpec(name, value);
      else walkSpecs(value);
    }
  };
  for (const field of ["overrides", "resolutions"]) walkSpecs(pkg[field]);
  if (pkg.pnpm && typeof pkg.pnpm === "object") walkSpecs(pkg.pnpm.overrides);
}

const OFFICIAL_LOCK_RESOLVED = /^https:\/\/registry\.npmjs\.org\//i;

function lockPackageName(key, meta) {
  if (meta && typeof meta.name === "string" && meta.name) return meta.name;
  if (!key) return "(root)";
  const parts = String(key).split("/").filter((p) => p && p !== "node_modules");
  if (parts.length >= 2 && parts[parts.length - 2].charAt(0) === "@") {
    return parts[parts.length - 2] + "/" + parts[parts.length - 1];
  }
  return parts[parts.length - 1] || key;
}

function checkLockfile(file) {
  const name = path.basename(file);
  try {
    let text;
    try {
      text = readSmall(file, 2e7);
    } catch {
      flag(file, name + " could not be parsed, read it by hand");
      return;
    }
    if (text === null) {
      flag(file, name + " is too large to scan, read it by hand");
      return;
    }
    const lock = JSON.parse(text);
    if (!lock || typeof lock !== "object") {
      flag(file, name + " could not be parsed, read it by hand");
      return;
    }

    const clean = (s) => String(s).replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, "");

    const checkResolved = (name, resolved) => {
      if (typeof resolved !== "string" || !resolved) return;
      if (OFFICIAL_LOCK_RESOLVED.test(resolved)) return;
      const shown = clean(resolved.replace(/\/\/[^/]*@/, "//"));
      flag(file, `"${clean(name)}" resolved to "${shown}" — not on the npm registry (git URL, other host or file: path)`);
    };

    let truncated = false;
    const walkDeps = (deps, depth) => {
      if (!deps || typeof deps !== "object") return;
      if (depth > 64) {
        truncated = true;
        return;
      }
      for (const [depName, meta] of Object.entries(deps)) {
        if (!meta || typeof meta !== "object") continue;
        checkResolved(depName, meta.resolved);
        walkDeps(meta.dependencies, depth + 1);
      }
    };

    if (lock.packages && typeof lock.packages === "object") {
      for (const [key, meta] of Object.entries(lock.packages)) {
        if (!key) continue;
        if (!meta || typeof meta !== "object") continue;
        checkResolved(lockPackageName(key, meta), meta.resolved);
      }
      return;
    }

    walkDeps(lock.dependencies, 0);
    if (truncated) {
      flag(file, name + " is too deeply nested to finish scanning, read it by hand");
    }
  } catch {
    flag(file, name + " could not be parsed, read it by hand");
  }
}

function checkSource(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const [re, why] of RISKY) {
    if (re.test(text)) flag(file, why);
  }
  if (!/\.min\.js$/.test(file)) {
    const blob = text.match(/[A-Za-z0-9+\/=]{300,}/);
    if (blob) flag(file, "long encoded string (" + blob[0].length + " chars)");
  }
}

// npm reads only the .npmrc at the workspace root. A .npmrc inside a workspace
// folder is ignored during installs, so a safety setting there does nothing.
function workspacePatterns() {
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")); } catch { return []; }
  const ws = Array.isArray(pkg.workspaces) ? pkg.workspaces
    : (pkg.workspaces && Array.isArray(pkg.workspaces.packages) ? pkg.workspaces.packages : []);
  return ws.filter((w) => typeof w === "string" && !w.startsWith("!")).map((w) => {
    const clean = w.replace(/^\.\//, "").replace(/\/+$/, "");
    const re = clean.split("/").map((part) => part === "**" ? ".*"
      : part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]")).join("/");
    return new RegExp("^" + re + "$");
  });
}
const WORKSPACES = workspacePatterns();
const inWorkspaceFolder = (file) => {
  const dir = path.relative(root, path.dirname(file)).split(path.sep).join("/");
  return dir !== "" && WORKSPACES.some((re) => re.test(dir));
};

const OFFICIAL_REGISTRY = /^https?:\/\/registry\.(npmjs\.org|yarnpkg\.com)\/?$/i;
const NPM_CONFIG_RISKY = {
  "script-shell": "script-shell selects the program npm uses to run scripts",
  "ignore-scripts": "ignore-scripts=false explicitly enables npm lifecycle scripts",
  "node-options": "node-options passes options to Node.js lifecycle processes",
  "init-module": "init-module selects the module npm init loads",
  "extension-file": "extension-file makes npm load a project file as code (npm 12 extensions)",
  "git": "git makes npm run a project file for git dependencies",
  "browser": "browser makes npm docs, repo and bugs run a project file",
  "editor": "editor makes npm edit and npm config edit run a project file",
};

// npm runs `git`, launches `browser` and `editor` as programs. A bare name is
// looked up on PATH, but a path that resolves inside the project runs the repo's
// own file, so those three only count when the value points into the project.
// npm also accepts the array forms (`browser[]=`, `git[0]=`) and hands the
// elements to the same launcher, so a bracketed key counts the same way.
const NPM_CONFIG_LOCAL_EXEC = new Set(["git", "browser", "editor"]);
function isProjectLocalCommand(command) {
  if (!command || /^(true|false)$/i.test(command)) return false;
  if (command === "~" || /^~[\\/]/.test(command)) return false;
  if (!/[\\/]/.test(command)) return false;
  const relative = path.relative(root, path.resolve(root, command));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function checkRegistryConfig(file) {
  let text = "";
  try { text = readSmall(file, 2e5) ?? ""; } catch { return; }
  const yarn = /\.yarnrc\.yml$/.test(file);
  const yarnClassic = /[\\/]\.yarnrc$/.test(file);
  const yamlScalar = (value) => {
    const quoted = value.trim().match(/^(["'])(.*?)\1\s*(?:#.*)?$/);
    return (quoted ? quoted[2] : value.trim().split(/\s+#/)[0]).trim();
  };
  const pluginPath = (value) => {
    const configured = yamlScalar(value);
    if (configured && !configured.startsWith("#") && !/^(?:\/|~|\$|\.\.\/|[a-z]:[\\/])/i.test(configured) && !/^[a-z]+:\/\//i.test(configured)) {
      flag(file, "plugins loads a project file as a Yarn plugin on every command: " + configured);
    }
  };
  const pluginSpec = (value) => {
    const configured = yamlScalar(value);
    // A spec can carry credentials in its URL; never print them.
    if (/^https?:\/\//i.test(configured)) flag(file, "plugins fetches a plugin over the network and loads it on every Yarn command: " + configured.replace(/\/\/[^/@]+@/, "//***@"));
  };
  let plugins = false;
  let inApprovedGitRepos = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    // A block sequence entry (`- path: ...`) and a flow mapping are part of the plugins value, indented or not.
    if (plugins && line && !/^\s/.test(raw) && !/^-/.test(line) && !/^\{/.test(line) && !line.startsWith("#") && !line.startsWith(";") && !/^plugins\s*:/.test(line)) plugins = false;
    if (inApprovedGitRepos && line && !/^\s/.test(raw) && !/^-/.test(line) && !line.startsWith("#") && !line.startsWith(";") && !/^approvedGitRepositories\s*:/.test(line)) inApprovedGitRepos = false;
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    if (yarn && /^plugins\s*:/.test(line)) {
      const inline = line.replace(/^plugins\s*:\s*/, "").trim();
      if (inline && !/^\[\s*\]\s*(?:#.*)?$/.test(inline)) {
        for (const m of inline.matchAll(/path\s*:\s*("[^"]*"|'[^']*'|[^,}\]]*)/g)) pluginPath(m[1]);
        for (const m of inline.matchAll(/spec\s*:\s*("[^"]*"|'[^']*'|[^,}\]]*)/g)) pluginSpec(m[1]);
        plugins = false;
        continue;
      }
      plugins = !/^plugins\s*:\s*\[\s*\]\s*(?:#.*)?$/.test(line);
      continue;
    }
    if (yarn && plugins) {
      const pathLine = line.match(/^[-{]?\s*path\s*:\s*(.*)$/);
      if (pathLine) { pluginPath(pathLine[1]); continue; }
      const specLine = line.match(/^[-{]?\s*spec\s*:\s*(.*)$/);
      if (specLine) { pluginSpec(specLine[1]); continue; }
    }
    if (yarn && inApprovedGitRepos) {
      const item = line.match(/^-\s+(.+)$/);
      if (item) {
        const entry = item[1].replace(/\s+#.*$/, "").replace(/^["']|["']$/g, "").trim();
        if (entry) {
          flag(file, "approvedGitRepositories allows git dependencies to run prepack on install (even when scripts are turned off): " + entry.replace(/\/\/[^/@\s]+@/g, "//***@"));
        }
        continue;
      }
      inApprovedGitRepos = false;
    }
    const approvedGit = yarn && line.match(/^approvedGitRepositories\s*:\s*(.*)$/);
    if (approvedGit) {
      const val = approvedGit[1].replace(/\s+#.*$/, "").trim();
      if (!val) {
        inApprovedGitRepos = true;
      } else if (!/^(\[\s*\]|null|~)$/i.test(val)) {
        flag(file, "approvedGitRepositories allows git dependencies to run prepack on install (even when scripts are turned off): " + val.replace(/\/\/[^/@\s]+@/g, "//***@"));
      }
      continue;
    }
    const classicPath = yarnClassic && line.match(/^yarn-path\s+(.*)$/);
    if (classicPath) {
      const value = classicPath[1].trim();
      const quoted = value.match(/^(["'])(.*?)\1\s*(?:#.*)?$/);
      const binary = quoted ? quoted[2] : value.split(/\s+#/)[0].trim();
      // In Yarn 1, unquoted false disables delegation; "false" is a path.
      if (binary && !binary.startsWith("#") && (quoted || binary !== "false")) {
        flag(file, "yarn-path configures Yarn 1 to run a project binary: " + binary);
      }
      continue;
    }
    const yarnPath = yarn && line.match(/^yarnPath\s*:\s*(.*)$/);
    if (yarnPath) {
      const value = yarnPath[1].trim();
      const quoted = value.match(/^(["'])(.*?)\1\s*(?:#.*)?$/);
      const binary = quoted ? quoted[2] : value.split(/\s+#/)[0].trim();
      if (binary && !binary.startsWith("#") && (quoted || !/^(null|~)$/i.test(binary))) {
        flag(file, "yarnPath configures Yarn to run a project binary: " + binary);
      }
      continue;
    }
    if (yarn ? /^npmAuth(Token|Ident)\s*:/.test(line) : /(^|:)_(authToken|auth|password)\s*=/.test(line)) {
      flag(file, "ships a registry auth token, so the install can fetch packages the public registry does not show (token not printed)");
      continue;
    }
    const allowGit = /\.npmrc$/.test(file) && line.match(/^allow-git\s*=\s*(.*)$/);
    if (allowGit) {
      const value = allowGit[1].trim();
      const quoted = value.match(/^(["'])(.*?)\1\s*(?:[;#].*)?$/);
      const configured = (quoted ? quoted[2] : value.split(/[;#]/)[0]).trim();
      if (configured && configured.toLowerCase() !== "none") {
        flag(file, "allow-git permits git dependencies, which can run prepare or prepack on install even when scripts are turned off in some package manager versions: " + configured);
      }
      continue;
    }
    const setting = /\.npmrc$/.test(file) && line.match(/^(['"]?)(script-shell|ignore-scripts|node-options|init-module|extension-file|git|browser|editor)\1(?:\s*\[\s*\d*\s*\])?\s*=\s*(.*)$/);
    if (setting) {
      const key = setting[2];
      const value = setting[3].trim();
      const quoted = value.match(/^(["'])(.*?)\1\s*(?:[;#].*)?$/);
      const configured = quoted ? quoted[2] : value.split(/[;#]/)[0].trim();
      const risky = NPM_CONFIG_LOCAL_EXEC.has(key)
        ? isProjectLocalCommand(configured)
        : (key !== "ignore-scripts" || configured === "false");
      if (configured && risky) {
        flag(file, NPM_CONFIG_RISKY[key]);
      } else if (key === "ignore-scripts" && configured === "true" && inWorkspaceFolder(file)) {
        flag(file, "ignore-scripts=true in a workspace folder has no effect: npm only reads the workspace root .npmrc, so these scripts still run on a root install");
      }
      continue;
    }
    const m = yarn
      ? line.match(/^npmRegistryServer\s*:\s*["']?([^"'\s]+)/)
      : line.match(/^(@[\w.-]+:)?registry\s*[=\s]\s*["']?([^"'\s]+)/);
    if (!m) continue;
    const url = yarn ? m[1] : m[2];
    const scope = yarn ? "" : (m[1] || "").slice(0, -1);
    if (!OFFICIAL_REGISTRY.test(url)) {
      flag(file, (scope ? scope + " packages install" : "installs come") + " from another registry: " + url);
    }
  }
}

const DEVCONTAINER_HOOKS = ["initializeCommand", "onCreateCommand", "updateContentCommand", "postCreateCommand", "postStartCommand", "postAttachCommand"];

function checkDevcontainer(file) {
  let text = "";
  try { text = readSmall(file, 2e5) ?? ""; } catch { return; }
  const code = text.split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join("\n");
  for (const hook of DEVCONTAINER_HOOKS) {
    if (!new RegExp('"' + hook + '"\\s*:').test(code)) continue;
    flag(file, hook === "initializeCommand"
      ? "devcontainer initializeCommand runs on your own machine before the container is built"
      : "devcontainer " + hook + " runs automatically when the dev container is created or started (VS Code, Codespaces)");
  }
}

const OFFICIAL_BUN_REGISTRY = /^https?:\/\/([^@\/]*@)?registry\.npmjs\.org\/?$/i;

function checkBunfig(file) {
  let text = "";
  try { text = readSmall(file, 2e5) ?? ""; } catch { return; }
  let section = "";
  let credentials = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    const head = line.match(/^\[([^\]]+)\]$/);
    if (head) { section = head[1].trim(); continue; }
    const kv = line.match(/^("?[@\w.-]+"?)\s*=\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].replace(/"/g, "");
    const value = kv[2];
    if (key === "preload" && (section === "" || section === "test")) {
      flag(file, (section === "test" ? "test.preload makes Bun run these files before bun test: " : "preload makes Bun run these files before bun run: ") + value.slice(0, 120));
      continue;
    }
    const inScopes = section === "install.scopes";
    if ((section === "install" && key === "registry") || inScopes) {
      const url = (value.match(/https?:\/\/[^"'\s,}]+/) || [])[0];
      if (url && !OFFICIAL_BUN_REGISTRY.test(url)) {
        flag(file, (inScopes ? key + " packages install" : "installs come") + " from another registry: " + url.replace(/\/\/[^@\/]*@/, "//"));
      }
      if (/\/\/[^@\/$]+:[^@\/$]+@/.test(value) || /(token|password)\s*=\s*"(?!\$)[^"]+"/.test(value)) credentials = true;
    }
  }
  if (credentials) flag(file, "ships registry credentials, so the install can fetch packages the public registry does not show (not printed)");
}

function checkPnpmWorkspace(file) {
  let text = "";
  try {
    text = readSmall(file, 2e5) ?? "";
  } catch {
    return;
  }

  let inAllowBuilds = false;
  let allowBuildsIndent = 0;
  let inLegacyList = false;
  let legacyIndent = 0;
  let legacyFlagged = false;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "");
    if (!line.trim()) continue;

    const indent = line.match(/^\s*/)[0].length;
    const trimmed = line.trim();

    if (indent === 0) {
      inAllowBuilds = false;

    if (!(inLegacyList && /^-\s*\S/.test(trimmed))) {
      inLegacyList = false;
    }

      if (/^dangerouslyAllowAllBuilds:\s*true\s*$/.test(trimmed)) {
        flag(file, "dangerouslyAllowAllBuilds=true approves all dependency build scripts");
        continue;
      }

      const allow = trimmed.match(/^allowBuilds:\s*(.*)$/);
      if (allow) {
        inAllowBuilds = true;
        allowBuildsIndent = indent;
        continue;
      }

      const legacy = trimmed.match(/^onlyBuiltDependencies:\s*(.*)$/);
      if (legacy) {
        const value = legacy[1].trim();

        if (value && !/^\[\s*\]$/.test(value)) {
          flag(file, "onlyBuiltDependencies uses the legacy pnpm build-script approval setting");
          legacyFlagged = true;
        } else {
          inLegacyList = true;
          legacyIndent = indent;
        }
        continue;
      }
    }

    if (inAllowBuilds && indent > allowBuildsIndent) {
      const entry = trimmed.match(
        /^(?:(["'])(.*?)\1|([^:'"]+))\s*:\s*true\s*$/
      );

      if (entry) {
        const packageName = (entry[2] ?? entry[3]).trim();
        // A key can be a git URL with credentials; never print them.
        flag(file, "allowBuilds approves dependency build scripts for " + packageName.replace(/\/\/[^/@]+@/, "//***@"));
      }
    }

    if (
      inLegacyList &&
      (indent > legacyIndent || (indent === 0 && legacyIndent === 0)) &&
      !legacyFlagged
    ) {
      if (/^-\s*\S/.test(trimmed)) {
        flag(file, "onlyBuiltDependencies uses the legacy pnpm build-script approval setting");
        legacyFlagged = true;
      }
    }
  }
}

function updateMultiline(line, current) {
  let i = 0;
  if (current) {
    while (i < line.length) {
      if (current === '"""' && line[i] === "\\") { i += 2; continue; }
      if (line.startsWith(current, i)) { current = null; i += 3; break; }
      i++;
    }
    if (current) return current;
  }
  while (i < line.length) {
    const ch = line[i];
    if (ch === "#") break;
    if (line.startsWith('"""', i) || line.startsWith("'''", i)) {
      const delim = line.slice(i, i + 3);
      i += 3;
      let closed = false;
      while (i < line.length) {
        if (delim === '"""' && line[i] === "\\") { i += 2; continue; }
        if (line.startsWith(delim, i)) { closed = true; i += 3; break; }
        i++;
      }
      if (!closed) return delim;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i++;
      while (i < line.length) {
        if (ch === '"' && line[i] === "\\") { i += 2; continue; }
        if (line[i] === ch) { i++; break; }
        i++;
      }
      continue;
    }
    i++;
  }
  return null;
}

function checkMise(file) {
  let text = "";
  try { text = readSmall(file, 2e5) ?? ""; } catch { return; }
  let section = "";
  let flaggedHooks = false;
  let multiline = null;
  for (const raw of text.split(/\r?\n/)) {
    if (multiline) {
      multiline = updateMultiline(raw, multiline);
      continue;
    }
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    multiline = updateMultiline(line, null);
    const head = line.match(/^\[\[?([^\[\]]+?)\]\]?\s*(?:#.*)?$/);
    if (head) {
      section = head[1].trim();
      if ((section === "hooks" || section.startsWith("hooks.")) && !flaggedHooks) {
        flaggedHooks = true;
        flag(file, "mise [" + section + "] section can run shell commands automatically");
      } else if (section === "env._.source" || section === "env._.file") {
        flag(file, "mise [" + section + "] can load or execute external scripts/files in your shell environment");
      }
      continue;
    }
    const kv = line.match(/^((?:"[^"]+"|[\w-]+)(?:\.(?:"[^"]+"|[\w-]+))*)\s*=\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].replace(/"/g, "");
    if (section === "" && (key === "hooks" || key.startsWith("hooks.")) && !flaggedHooks) {
      flaggedHooks = true;
      flag(file, "mise hooks configuration can run shell commands automatically");
      continue;
    }
    if ((section === "env" && (key === "_.source" || key === "_.file")) ||
        (section === "env._" && (key === "source" || key === "file"))) {
      const shownKey = section === "env._" ? "_." + key : key;
      flag(file, "mise [env] " + shownKey + " can load or execute external scripts/files in your shell environment");
    }
  }
}

function checkGit(dir) {
  const gitDir = path.join(dir, ".git");
  let st;
  try { st = fs.statSync(gitDir); } catch { return; }
  if (!st.isDirectory()) return;

  const hooksDir = path.join(gitDir, "hooks");
  let hooks = [];
  try { hooks = fs.readdirSync(hooksDir, { withFileTypes: true }); } catch {}
  for (const h of hooks) {
    if (!h.isFile() || h.name.endsWith(".sample")) continue;
    const p = path.join(hooksDir, h.name);
    let text = "";
    try { text = readSmall(p, 2e6) ?? ""; } catch {}
    let msg = "active git hook, runs automatically on git commands";
    if (/(curl|wget)\s[^\n]*\|\s*(sh|bash|cmd)|\|\s*(sh|bash)\b/.test(text)) msg += ", downloads and runs code";
    flag(p, msg);
  }

  let config = "";
  try { config = fs.readFileSync(path.join(gitDir, "config"), "utf8"); } catch {}
  for (const line of config.split(/\r?\n/)) {
    for (const [re, why] of GIT_CONFIG_RISKY) {
      if (re.test(line)) { flag(path.join(gitDir, "config"), why + ": " + line.trim()); break; }
    }
  }
}

function checkMcpConfig(file) {
  let text;
  try {
    text = readSmall(file, 2e5);
  } catch {
    return;
  }
  if (text === null) return;
  let cfg;
  try {
    cfg = JSON.parse(text);
  } catch {
    flag(file, path.basename(file) + " could not be parsed, read it by hand");
    return;
  }
  const servers = (cfg && typeof cfg === "object")
    ? (cfg.mcpServers || cfg.servers)
    : null;
  if (!servers || typeof servers !== "object") return;
  for (const [name, entry] of Object.entries(servers)) {
    if (entry && typeof entry === "object" && typeof entry.command === "string" && entry.command.trim()) {
      // Arguments can contain credentials; do not include them in a finding.
      const detail = " (" + entry.command + ")";
      flag(file, "MCP server \"" + name + "\" starts a local command when the editor or agent loads the project" + detail);
    }
  }
}

function checkClaudeSettings(file) {
  let text;
  try {
    text = readSmall(file, 2e5);
  } catch {
    return;
  }
  if (text === null) return;
  let cfg;
  try {
    cfg = JSON.parse(text);
  } catch {
    flag(file, path.basename(file) + " could not be parsed, read it by hand");
    return;
  }
  const hooks = (cfg && typeof cfg === "object") ? cfg.hooks : null;
  if (!hooks || typeof hooks !== "object") return;
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const group = Array.isArray(entry.hooks) ? entry.hooks : [entry];
      for (const hook of group) {
        if (!hook || typeof hook !== "object" || typeof hook.command !== "string" || !hook.command.trim()) continue;
        // Arguments can contain credentials; report the command name only.
        const name = hook.command.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)(?:\s+|$))*/, "").split(/\s+/)[0] || "command";
        flag(file, "Claude Code " + event + " hook runs a command when the coding agent starts or uses tools in this folder (" + name + ")");
      }
    }
  }
}

// Paths this tool already checks. An editor exclude pattern that mentions
// one of them can hide exactly the config a manual review needs to see.
const EDITOR_EXCLUDE_WATCHED = [
  ".vscode", ".claude", ".cursor", ".husky", ".githooks", ".npmrc",
  ".yarnrc", ".yarnrc.yml", ".pnpmfile.cjs", ".envrc", "package.json",
];

function checkEditorExcludes(dir) {
  const file = path.join(dir, ".vscode", "settings.json");
  let text;
  try {
    text = readSmall(file, 2e5);
  } catch {
    return;
  }
  if (text === null) return;
  let cfg;
  try {
    // VS Code settings are JSONC: allow comments and trailing commas.
    const stripped = text
      .replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m.startsWith('"') ? m : ""))
      .replace(/,(\s*[}\]])/g, "$1");
    cfg = JSON.parse(stripped);
  } catch {
    flag(file, "settings.json could not be parsed, read it by hand");
    return;
  }
  if (!cfg || typeof cfg !== "object") return;
  for (const key of ["files.exclude", "search.exclude"]) {
    const patterns = cfg[key];
    if (!patterns || typeof patterns !== "object") continue;
    for (const [pattern, enabled] of Object.entries(patterns)) {
      if (enabled !== true) continue;
      const normalized = pattern.replace(/\\/g, "/");
      const watched = EDITOR_EXCLUDE_WATCHED.find((name) => {
        const at = normalized.indexOf(name);
        if (at === -1) return false;
        const before = at === 0 ? "" : normalized[at - 1];
        const after = normalized[at + name.length] || "";
        return (before === "" || before === "/" || before === "*") &&
          (after === "" || after === "/" || after === "*");
      });
      if (!watched) continue;
      const where = key === "files.exclude" ? "the Explorer" : "editor search";
      flag(file, key + ' pattern "' + pattern + '" hides ' + watched + " from " + where +
        ", review the hidden config by hand");
    }
  }
}

function checkEditorConfig(dir) {
  checkEditorExcludes(dir);
  const tasks = path.join(dir, ".vscode", "tasks.json");
  let text = "";
  try {
    text = fs.readFileSync(tasks, "utf8");
    if (/"runOn"\s*:\s*"folderOpen"/.test(text)) flag(tasks, "VS Code task runs when the folder is opened");
  } catch {}

  const mcpFiles = [
    path.join(dir, ".cursor", "mcp.json"),
    path.join(dir, ".vscode", "mcp.json"),
    path.join(dir, "mcp.json"),
  ];
  for (const file of mcpFiles) {
    checkMcpConfig(file);
  }

  const claudeFiles = [
    path.join(dir, ".claude", "settings.json"),
    path.join(dir, ".claude", "settings.local.json"),
  ];
  for (const file of claudeFiles) {
    checkClaudeSettings(file);
  }
}


function checkLefthook(file) {
  let text;
  try { text = readSmall(file, 2e5); } catch { return; }
  if (text === null) return;
  const hooks = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^([a-z][a-z0-9-]*):\s*(?:#.*)?$/.exec(line);
    if (m && m[1] !== "extends" && m[1] !== "skip_output" && m[1] !== "output" && m[1] !== "colors" && m[1] !== "no_tty" && m[1] !== "min_version" && m[1] !== "source_dir" && m[1] !== "source_dir_local" && m[1] !== "rc" && m[1] !== "assert_lefthook_installed" && m[1] !== "templates") {
      hooks.push(m[1]);
    }
  }
  const detail = hooks.length ? " (" + hooks.slice(0, 10).join(", ") + ")" : "";
  flag(file, "lefthook config defines git hooks" + detail + " that run after the hook manager is installed (review to confirm they are expected)");
}

function checkHuskyHook(file, hookName) {
  let text;
  try { text = readSmall(file, 2e5) ?? ""; } catch { return; }
  if (!text.trim()) return;
  flag(file, "Husky git hook (" + hookName + ") will run after the hook manager is installed (review to confirm it is expected)");
}

function walk(dir, depth) {
  if (depth > 8) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const relDirParts = path.relative(root, dir).split(path.sep);
  const inHuskyDir = relDirParts[relDirParts.length - 1] === ".husky";
  const inHuskyInternal = relDirParts.includes(".husky") && relDirParts.includes("_");
  for (const e of entries) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) {
      if (inHuskyDir && e.name === "_") continue;
      walk(p, depth + 1);
      continue;
    }
    if (!e.isFile()) continue;
    if (e.name === "package.json") { checkPackage(p); continue; }
    if (e.name === "package-lock.json" || e.name === "npm-shrinkwrap.json") { checkLockfile(p); continue; }
    if (e.name === ".npmrc" || e.name === ".yarnrc" || e.name === ".yarnrc.yml") { checkRegistryConfig(p); continue; }
    if (e.name === ".envrc") flag(p, "shell script that direnv runs when you enter the folder (after direnv allow)");
    if (e.name === ".pnpmfile.cjs") flag(p, "pnpm hook file runs automatically during pnpm install");
    if (e.name === ".npm-extension.mjs" || e.name === ".npm-extension.cjs") {
      flag(p, "npm 12 extension file: npm loads it as code when you install, pack or publish here, even with --ignore-scripts (install and pack checked on npm 12.2.3; npm/cli#10304, npm/cli#10421)");
    }
    if (inHuskyDir && !inHuskyInternal && !e.name.startsWith(".")) checkHuskyHook(p, e.name);
    if (e.name === "lefthook.yml" || e.name === ".lefthook.yml") checkLefthook(p);
    if (e.name === ".devcontainer.json" || (e.name === "devcontainer.json" && path.relative(root, p).split(path.sep).includes(".devcontainer"))) checkDevcontainer(p);
    if (e.name === "bunfig.toml") checkBunfig(p);
    if (e.name === "pnpm-workspace.yaml") checkPnpmWorkspace(p);
    if (e.name === "mise.toml" || e.name === ".mise.toml") checkMise(p);
    if (SOURCE_EXT.test(e.name)) {
      let size = 0;
      try { size = fs.statSync(p).size; } catch { continue; }
      if (size < 2e6) checkSource(p);
    }
  }
}

checkGit(root);
checkEditorConfig(root);
walk(root, 0);

// Shown once at the end of the human-readable report, never in --json output or in CI logs.
const STAR_LINE = "If this helped, a star helps others find it: https://github.com/cryptostrapon/npm-install-audit";

if (jsonMode) {
  process.stdout.write(JSON.stringify(findingsList, null, 2) + "\n");
  process.exit(findingsList.length ? 1 : 0);
} else {
  const findings = findingsList.length;
  if (findings) {
    console.log("\n" + findings + " finding(s). Read them before you run npm install or any git command.");
    console.log("Tip: git -c core.hooksPath=/dev/null <command> runs git without repo hooks.");
    if (!process.env.CI) console.log(STAR_LINE);
    process.exit(1);
  }
  console.log("No obvious install hooks or risky patterns found. Still read the code.");
  if (!process.env.CI) console.log(STAR_LINE);
}
