'use strict';
// PoC: scan Claude Code transcripts (~/.claude/projects/**/*.jsonl) for secrets with secretlint,
// classifying every finding by WHERE in the transcript it sits (prompt, into a tool, tool output...).
// Secret values are never printed or written: only a mask and a per-run HMAC fingerprint.
//
// Usage: node scan.cjs [--root <dir>] [--limit <files>] [--out out/report.json]
//
// Note: secretlint is ESM-only and async, so this PoC uses dynamic import() and one async main —
// a deliberate deviation from the repo's sync/no-deps hook-script convention (the library IS the subject).

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

function parseArgs(argv) {
  const args = { root: null, limit: Infinity, out: path.join(__dirname, 'out', 'report.json') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root') args.root = argv[++i];
    else if (argv[i] === '--limit') args.limit = Number(argv[++i]);
    else if (argv[i] === '--out') args.out = path.resolve(argv[++i]);
  }
  if (!args.root) {
    const cfg = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    args.root = path.join(cfg, 'projects');
  }
  return args;
}

function listJsonl(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
    }
  }
  return out;
}

// ---- source classification -------------------------------------------------------------------

const SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'BashOutput']);
const FILE_WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const FILE_READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'NotebookRead']);
const WEB_TOOLS = new Set(['WebFetch', 'WebSearch']);
const AGENT_TOOLS = new Set(['Task', 'Agent']);

function toolFamily(name) {
  if (!name) return 'unknown';
  if (SHELL_TOOLS.has(name)) return 'shell';
  if (name.startsWith('mcp__')) return 'mcp';
  if (FILE_WRITE_TOOLS.has(name)) return 'file-write';
  if (FILE_READ_TOOLS.has(name)) return 'file-read';
  if (WEB_TOOLS.has(name)) return 'web';
  if (AGENT_TOOLS.has(name)) return 'subagent';
  return 'other-tool';
}

function stringLeaves(value, acc) {
  if (typeof value === 'string') acc.push(value);
  else if (Array.isArray(value)) for (const v of value) stringLeaves(v, acc);
  else if (value && typeof value === 'object') for (const k of Object.keys(value)) stringLeaves(value[k], acc);
  return acc;
}

function toolDetail(name, input) {
  if (!input || typeof input !== 'object') return '';
  const fam = toolFamily(name);
  if (fam === 'file-read' || fam === 'file-write') return String(input.file_path || input.path || input.notebook_path || input.pattern || '');
  if (fam === 'shell') return String(input.command || '').slice(0, 120);
  if (fam === 'web') return String(input.url || input.query || '').slice(0, 120);
  return '';
}

function userTextSource(text, isMeta, isCompact) {
  if (isCompact) return 'compact-summary';
  if (isMeta) return 'injected-meta';
  const t = text.trimStart();
  if (t.startsWith('<bash-input>')) return 'prompt';           // user's own `!` command
  if (t.startsWith('<bash-stdout>') || t.startsWith('<bash-stderr>') || t.startsWith('<local-command-stdout>')) return 'out-of:user-shell';
  if (t.startsWith('<command-name>') || t.startsWith('<command-message>')) return 'prompt';
  if (t.startsWith('<system-reminder>')) return 'injected-meta';
  return 'prompt';
}

// Returns [{ source, tool, detail, text, ts }]
function extractFields(obj, toolUses) {
  const fields = [];
  const ts = obj.timestamp || '';
  const msg = obj.message;
  if (obj.type === 'user' && msg) {
    const isMeta = !!obj.isMeta;
    const isCompact = !!obj.isCompactSummary;
    if (typeof msg.content === 'string') {
      fields.push({ source: userTextSource(msg.content, isMeta, isCompact), tool: '', detail: '', text: msg.content, ts });
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (!part || typeof part !== 'object') continue;
        if (part.type === 'text' && typeof part.text === 'string') {
          fields.push({ source: userTextSource(part.text, isMeta, isCompact), tool: '', detail: '', text: part.text, ts });
        } else if (part.type === 'tool_result') {
          const use = toolUses.get(part.tool_use_id) || {};
          const texts = stringLeaves(part.content, []);
          fields.push({ source: `out-of:${toolFamily(use.name)}`, tool: use.name || '', detail: use.detail || '', text: texts.join('\n'), ts });
        }
      }
    }
    // obj.toolUseResult duplicates tool_result content locally — skipped to avoid double counting.
  } else if (obj.type === 'assistant' && msg && Array.isArray(msg.content)) {
    for (const part of msg.content) {
      if (!part || typeof part !== 'object') continue;
      if (part.type === 'text') fields.push({ source: 'model-text', tool: '', detail: '', text: String(part.text || ''), ts });
      else if (part.type === 'thinking') fields.push({ source: 'model-thinking', tool: '', detail: '', text: String(part.thinking || ''), ts });
      else if (part.type === 'tool_use') {
        const detail = toolDetail(part.name, part.input);
        toolUses.set(part.id, { name: part.name, detail });
        fields.push({ source: `into:${toolFamily(part.name)}`, tool: part.name || '', detail, text: stringLeaves(part.input, []).join('\n'), ts });
      }
    }
  } else if (obj.type) {
    const texts = stringLeaves(obj.attachment || obj.content || obj.summary || '', []);
    if (texts.length) fields.push({ source: `other:${obj.type}`, tool: '', detail: '', text: texts.join('\n'), ts });
  }
  return fields;
}

// ---- masking / fingerprint ------------------------------------------------------------------

const RUN_KEY = crypto.randomBytes(32);
function fingerprint(v) { return crypto.createHmac('sha256', RUN_KEY).update(v).digest('hex').slice(0, 10); }
function mask(v) {
  const s = v.replace(/\s+/g, ' ');
  if (s.length <= 8) return `${'*'.repeat(s.length)} (len ${v.length})`;
  return `${s.slice(0, 4)}…${s.slice(-2)} (len ${v.length})`;
}
const PLACEHOLDER_RE = /example|xxxx|your[_-]?|placeholder|dummy|sample|test|fake|<|\$\{|\*\*\*|0000000|1234567/i;

// ---- hook-candidate precise regex set (no deps), benchmarked on prompts ------------------------

const HOOK_RULES = [
  ['aws-access-key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['anthropic', /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{80,}/],
  ['openai', /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}/],
  ['github', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['slack', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['private-key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['loghub-key-v2', /\b[a-z0-9]{6}-[a-z0-9]{26}-[a-z0-9]{26}\b/],
];
// Cross-check (recall probe): broader patterns run over EVERY field; a hit in a field where secretlint
// reported nothing is a candidate miss. The generic ones are deliberately noisy.
const XC_RULES = [
  ...HOOK_RULES,
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['generic-assign', /(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)["']?\s*[:=]\s*["']?(?![$<{%*])[^\s"'`,;)]{12,}/i],
  ['bearer', /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/],
  // Personal access tokens
  ['pat-github-fine', /\bgithub_pat_[A-Za-z0-9_]{60,}/],
  ['pat-gitlab', /\bglpat-[A-Za-z0-9_-]{20,}/],
  ['pat-azure-devops-new', /\b[A-Za-z0-9]{76}AZDO[A-Za-z0-9]{4}\b/],
  ['pat-azure-devops-old', /(?<![A-Za-z0-9])[a-z2-7]{52}(?![A-Za-z0-9])/],
  ['pat-atlassian', /\bATATT3[A-Za-z0-9_=-]{150,}/],
  ['pat-youtrack', /\bperm[:-][A-Za-z0-9+/=._-]{20,}/],
  ['pat-npm', /\bnpm_[A-Za-z0-9]{36}\b/],
];
function shannon(s) {
  const freq = new Map();
  for (const ch of s) freq.set(ch, (freq.get(ch) || 0) + 1);
  let h = 0;
  for (const n of freq.values()) { const p = n / s.length; h -= p * Math.log2(p); }
  return +h.toFixed(2);
}
// For generic-assign: split "key = value" into the key word and the value (value never stored).
function splitAssign(match) {
  const m = /^(\w[\w-]*)["']?\s*[:=]\s*["']?(.*)$/s.exec(match);
  return m ? { key: m[1].toLowerCase(), value: m[2] } : { key: '', value: match };
}
// Jira / Confluence Data Center PAT: base64 of "<numeric id>:<random bytes>", 44 chars.
// Validated by decoding, so a random base64 string does not match.
const JIRA_DC_RE = /(?<![A-Za-z0-9+/])[MNO][A-Za-z0-9+/]{43}(?![A-Za-z0-9+/=])/g;
function jiraDcPats(text) {
  const out = [];
  for (const m of text.matchAll(JIRA_DC_RE)) {
    const dec = Buffer.from(m[0], 'base64').toString('latin1');
    if (/^\d{6,}:/.test(dec)) out.push(m[0]);
  }
  return out;
}
function xcScan(text) {
  const hits = [];
  for (const v of jiraDcPats(text)) hits.push(['pat-jira-dc', v]);
  for (const [id, re] of XC_RULES) {
    const m = re.exec(text);
    if (m) hits.push([id, m[0]]);
  }
  return hits;
}

function hookScan(text) {
  const hits = [];
  for (const [id, re] of HOOK_RULES) if (re.test(text)) hits.push(id);
  return hits;
}

// ---- main ----------------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { lintSource } = await import('@secretlint/core');
  const { creator: preset } = await import('@secretlint/secretlint-rule-preset-recommend');
  const config = {
    rules: [{
      id: '@secretlint/secretlint-rule-preset-recommend',
      rule: preset,
      // The AWS rule ignores a bare Access Key ID unless enableIDScanRule is on.
      rules: [{ id: '@secretlint/secretlint-rule-aws', options: { enableIDScanRule: true } }],
    }],
  };
  const xcFindings = [];

  const files = listJsonl(args.root).slice(0, args.limit);
  const findings = [];
  const hookStats = { prompts: 0, promptBytes: 0, totalMs: 0, maxMs: 0, hits: {} };
  let bytes = 0;
  let lines = 0;
  let badLines = 0;
  const t0 = Date.now();
  let lintMs = 0;

  for (let fi = 0; fi < files.length; fi++) {
    const file = files[fi];
    const raw = fs.readFileSync(file, 'utf8');
    bytes += Buffer.byteLength(raw);
    const isSubagent = /[\\/]subagents[\\/]/.test(file);
    const project = path.relative(args.root, file).split(path.sep)[0];
    const toolUses = new Map();
    const fields = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      lines++;
      let obj;
      try { obj = JSON.parse(line); } catch { badLines++; continue; }
      for (const f of extractFields(obj, toolUses)) if (f.text) fields.push(f);
    }
    // Hook-candidate benchmark on prompts.
    for (const f of fields) {
      if (f.source !== 'prompt') continue;
      const s = process.hrtime.bigint();
      const hits = hookScan(f.text);
      const ms = Number(process.hrtime.bigint() - s) / 1e6;
      hookStats.prompts++; hookStats.promptBytes += f.text.length; hookStats.totalMs += ms;
      if (ms > hookStats.maxMs) hookStats.maxMs = ms;
      for (const h of hits) hookStats.hits[h] = (hookStats.hits[h] || 0) + 1;
    }
    // One lint call per file: concatenate fields, keep an offset map back to each field.
    const starts = [];
    let content = '';
    for (const f of fields) { starts.push(content.length); content += f.text + '\n\u0000\n'; }
    if (!content) continue;
    const ls = Date.now();
    const result = await lintSource({
      source: { filePath: 'transcript.txt', content, contentType: 'text' },
      options: { config, noPhysicFilePath: true },
    });
    lintMs += Date.now() - ls;
    const flaggedFields = new Set();
    for (const m of result.messages) {
      if (m.type !== 'message') continue;
      const a = m.range[0];
      let lo = 0; let hi = starts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= a) lo = mid; else hi = mid - 1; }
      flaggedFields.add(lo);
    }
    fields.forEach((f, idx) => {
      for (const [id, value] of xcScan(f.text)) {
        const sa = id === 'generic-assign' ? splitAssign(value) : { key: '', value };
        const shape = /^[A-Za-z0-9_\-./+=]+$/.test(sa.value) ? 'token-like' : 'mixed';
        const kind = /[a-z]/.test(sa.value) && /[A-Z]/.test(sa.value) && /\d/.test(sa.value) ? 'mixed-case+digits' : 'simple';
        xcFindings.push({ rule: id, key: sa.key, valueLen: sa.value.length, entropy: shannon(sa.value), shape, kind, source: f.source, tool: f.tool, alsoSecretlint: flaggedFields.has(idx), fp: fingerprint(value), mask: mask(value), placeholderLike: PLACEHOLDER_RE.test(value), project, file: path.basename(file) });
      }
    });
    for (const m of result.messages) {
      if (m.type !== 'message') continue;
      const [a, b] = m.range;
      let lo = 0; let hi = starts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= a) lo = mid; else hi = mid - 1; }
      const f = fields[lo];
      const value = content.slice(a, b);
      findings.push({
        rule: m.ruleId.replace('@secretlint/secretlint-rule-', ''),
        messageId: m.messageId,
        source: f.source,
        tool: f.tool,
        detail: value ? f.detail.split(value).join('[SECRET]') : f.detail,
        ts: f.ts,
        subagent: isSubagent,
        project,
        file: path.basename(file),
        fp: fingerprint(value),
        mask: mask(value),
        placeholderLike: PLACEHOLDER_RE.test(value),
      });
    }
    if ((fi + 1) % 200 === 0) process.stderr.write(`  ${fi + 1}/${files.length} files, ${(bytes / 1e6).toFixed(0)} MB, ${findings.length} findings\n`);
  }

  // Mask any found secret inside the stored tool details (a shell command can carry the secret itself).
  const totalMs = Date.now() - t0;
  const report = {
    files: files.length, mb: +(bytes / 1e6).toFixed(1), lines, badLines,
    totalSec: +(totalMs / 1000).toFixed(1), lintSec: +(lintMs / 1000).toFixed(1),
    mbPerSecLint: +((bytes / 1e6) / (lintMs / 1000)).toFixed(1),
    hookStats: { ...hookStats, avgUs: +((hookStats.totalMs / Math.max(1, hookStats.prompts)) * 1000).toFixed(1) },
    findings,
    xcFindings,
  };
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, JSON.stringify(report, null, 2), 'utf8');
  process.stderr.write(`done: ${files.length} files, ${report.mb} MB, ${findings.length} findings in ${report.totalSec}s -> ${args.out}\n`);
}

main().then(() => process.exit(0), (err) => { process.stderr.write(`scan error: ${err.stack || err.message}\n`); process.exit(1); });
