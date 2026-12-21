export const SUPPORT_CONFIG_RAW_URL =
  "https://raw.githubusercontent.com/shuoshuo1234/moondock/main/support/support.json";

export const FEEDBACK_REPO = "shuoshuo1234/moondock";
export const PLUGIN_REPO = "shuoshuo1234/st-moonvoice-tts";

export const REPO_CARDS = [
  {
    repo: FEEDBACK_REPO,
    title: "MoonDock 控制端",
    desc: "桌面托管 / 声坊 / 图坊 / 生图台",
    htmlUrl: `https://github.com/${FEEDBACK_REPO}`,
  },
  {
    repo: PLUGIN_REPO,
    title: "月声酒馆插件",
    desc: "SillyTavern / TT酒馆朗读与插画扩展",
    htmlUrl: `https://github.com/${PLUGIN_REPO}`,
  },
] as const;

const SUPPORT_CACHE_KEY = "moondock.support.configCache.v5";
export const DEFAULT_GITHUB_OAUTH_CLIENT_ID = "Ov23li0FM7HoEW3Thslc";
const TRACKED_ISSUES_KEY = "moondock.support.trackedIssues.v1";
const SEEN_UPDATES_KEY = "moondock.support.seenIssueUpdates.v1";
const CUSTOM_CLIENT_ID_KEY = "moondock.support.githubClientId.v1";
const SPONSOR_AUTO_EXPAND_KEY = "moondock.support.sponsorAutoExpand.v1";
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

export function loadSponsorAutoExpand(): boolean {
  try {
    const raw = localStorage.getItem(SPONSOR_AUTO_EXPAND_KEY);
    if (raw === "false") return false;
  } catch {
    // ignore
  }
  return true;
}

export function saveSponsorAutoExpand(enabled: boolean): void {
  try {
    localStorage.setItem(SPONSOR_AUTO_EXPAND_KEY, enabled ? "true" : "false");
  } catch {
    // ignore
  }
}

export interface SupportQrChannel {
  id: string;
  label: string;
  image_url: string;
  qr_payload?: string;
  note: string;
  link_url: string;
}

export interface SponsorEntry {
  name: string;
  tier: "patron" | "coffee" | string;
  badge: string;
  message: string;
  date: string;
}

export interface SupportConfig {
  schema_version: number;
  updated_at: string;
  notice: string;
  github_oauth_client_id: string;
  qr_channels: SupportQrChannel[];
  sponsors: SponsorEntry[];
}

export interface SupportConfigFetchResult {
  used_url: string;
  fetched_at: number;
  config: SupportConfig;
}

export interface RepoStat {
  repo: string;
  stars: number | null;
  open_issues: number | null;
  html_url: string;
  error: string | null;
}

export interface GithubUserInfo {
  login: string;
  name: string | null;
  avatar_url: string | null;
  html_url: string | null;
}

export interface GithubSavedSession {
  logged_in: boolean;
  client_id: string;
  user: GithubUserInfo | null;
  expires_at: number | null;
  has_refresh_token: boolean;
}

export interface DeviceFlowStart {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

export interface DeviceFlowPollResult {
  status: "pending" | "slow_down" | "authorized" | "expired" | "denied" | "error" | string;
  interval: number | null;
  message: string;
  session: GithubSavedSession | null;
}

export interface GithubIssueSummary {
  number: number;
  title: string;
  state: "open" | "closed" | string;
  html_url: string;
  labels: string[];
  comments_count: number;
  author: string;
  created_at: string;
  updated_at: string;
  body_preview: string;
}

export interface GithubCommentItem {
  id: number;
  author: string;
  avatar_url: string;
  is_owner: boolean;
  body: string;
  created_at: string;
  html_url: string;
}

export const FALLBACK_SUPPORT_CONFIG: SupportConfig = {
  schema_version: 1,
  updated_at: "2026-12-21",
  notice: "",
  github_oauth_client_id: DEFAULT_GITHUB_OAUTH_CLIENT_ID,
  qr_channels: [
    {
      id: "wechat",
      label: "微信",
      image_url:
        "https://raw.githubusercontent.com/shuoshuo1234/moondock/main/support/qr-wechat.png",
      qr_payload:
        "wxp://f2f03yoH0JE6UHtV0yGhoQgYCyZ3x9GlrO1-qFKmVK8k1h_5tXtxXVLXkGZX4yPTjc9F",
      note: "投喂别忘记备注一下，每一个赞赏者都会有名字。",
      link_url: "",
    },
    {
      id: "alipay",
      label: "支付宝",
      image_url:
        "https://raw.githubusercontent.com/shuoshuo1234/moondock/main/support/qr-alipay.png",
      qr_payload: "https://qr.alipay.com/fkx10855ehxktbvclwicdf6",
      note: "投喂别忘记备注一下，每一个赞赏者都会有名字。",
      link_url: "",
    },
  ],
  sponsors: [],
};

export function loadCachedSupportConfig(): {
  config: SupportConfig;
  fetchedAtMs: number;
  isFresh: boolean;
} {
  try {
    const raw = localStorage.getItem(SUPPORT_CACHE_KEY);
    if (!raw) {
      return { config: FALLBACK_SUPPORT_CONFIG, fetchedAtMs: 0, isFresh: false };
    }
    const parsed = JSON.parse(raw) as {
      config?: SupportConfig;
      fetchedAtMs?: number;
    };
    if (!parsed?.config) {
      return { config: FALLBACK_SUPPORT_CONFIG, fetchedAtMs: 0, isFresh: false };
    }
    const fetchedAtMs = Number(parsed.fetchedAtMs || 0);
    return {
      config: parsed.config,
      fetchedAtMs,
      isFresh: Date.now() - fetchedAtMs < CACHE_TTL_MS,
    };
  } catch {
    return { config: FALLBACK_SUPPORT_CONFIG, fetchedAtMs: 0, isFresh: false };
  }
}

export function saveCachedSupportConfig(config: SupportConfig): void {
  try {
    localStorage.setItem(
      SUPPORT_CACHE_KEY,
      JSON.stringify({ config, fetchedAtMs: Date.now() })
    );
  } catch {
    // ignore
  }
}

export function loadTrackedIssueNumbers(): number[] {
  try {
    const raw = localStorage.getItem(TRACKED_ISSUES_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, 30);
  } catch {
    return [];
  }
}

export function trackIssueNumber(num: number): number[] {
  const prev = loadTrackedIssueNumbers();
  const next = [num, ...prev.filter((n) => n !== num)].slice(0, 30);
  try {
    localStorage.setItem(TRACKED_ISSUES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function loadSeenIssueUpdates(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SEEN_UPDATES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function markIssuesSeen(issues: GithubIssueSummary[]): void {
  const map = loadSeenIssueUpdates();
  for (const it of issues) {
    map[String(it.number)] = it.updated_at || String(it.comments_count);
  }
  try {
    localStorage.setItem(SEEN_UPDATES_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function hasUnseenIssueUpdates(issues: GithubIssueSummary[]): boolean {
  const seen = loadSeenIssueUpdates();
  return issues.some((it) => {
    const prev = seen[String(it.number)];
    if (!prev) return it.comments_count > 0;
    return prev !== (it.updated_at || String(it.comments_count));
  });
}

export function loadCustomGithubClientId(): string {
  try {
    return (localStorage.getItem(CUSTOM_CLIENT_ID_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function saveCustomGithubClientId(cid: string): void {
  try {
    const clean = cid.trim();
    if (!clean) localStorage.removeItem(CUSTOM_CLIENT_ID_KEY);
    else localStorage.setItem(CUSTOM_CLIENT_ID_KEY, clean);
  } catch {
    // ignore
  }
}

export function sanitizeDiagnosticText(text: string): string {
  return text
    .replace(/[A-Za-z]:\\Users\\[^\\\s/]+/g, "C:\\Users\\<user>")
    .replace(/\/Users\/[^/\s]+/g, "/Users/<user>")
    .replace(/\b(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g, "<lan-ip>");
}

export function buildDiagnosticSnapshot(opts: {
  appVersion: string;
  targetScope: "moondock" | "plugin";
  backendRunning: boolean;
  sidecarRunning: boolean;
  comfyConnected: boolean;
  activeModelName: string;
  includeLogs: boolean;
  recentLogs: Array<{ time: string; source: string; level: string; message: string }>;
}): string {
  const lines = [
    "### 环境快照（自动脱敏）",
    `- MoonDock 版本：\`v${opts.appVersion}\``,
    `- 问题归属：\`${opts.targetScope === "plugin" ? "酒馆插件 (st-moonvoice-tts)" : "MoonDock 控制端"}\``,
    `- 服务状态：推理后端(:7870) ${opts.backendRunning ? "在线" : "未运行"} / 侧车(:7881) ${opts.sidecarRunning ? "在线" : "未运行"} / ComfyUI ${opts.comfyConnected ? "已连接" : "未连接"}`,
    `- 当前语音模型：\`${opts.activeModelName || "未检测"}\``,
  ];

  if (opts.includeLogs && opts.recentLogs.length > 0) {
    const snippet = opts.recentLogs
      .slice(-30)
      .map(
        (l) =>
          `[${l.time}] [${l.source.toUpperCase()}] [${l.level.toUpperCase()}] ${sanitizeDiagnosticText(
            l.message
          )}`
      )
      .join("\n");
    lines.push("", "<details><summary>最近运行日志（已脱敏）</summary>", "", "```text", snippet, "```", "</details>");
  }

  return lines.join("\n");
}

export function translateIssueProgress(issue: GithubIssueSummary): {
  label: string;
  tone: "neutral" | "info" | "warn" | "success";
} {
  const lower = issue.labels.map((l) => l.toLowerCase());
  if (issue.state === "closed") {
    if (lower.some((l) => l.includes("fixed") || l.includes("已修复") || l.includes("done"))) {
      return { label: "已修复", tone: "success" };
    }
    if (lower.some((l) => l.includes("wontfix") || l.includes("duplicate") || l.includes("invalid"))) {
      return { label: "已关闭", tone: "neutral" };
    }
    return { label: "已处理", tone: "success" };
  }
  if (lower.some((l) => l.includes("planned") || l.includes("计划") || l.includes("next"))) {
    return { label: "计划下版修复", tone: "info" };
  }
  if (lower.some((l) => l.includes("investigating") || l.includes("排查") || l.includes("in progress"))) {
    return { label: "排查中", tone: "warn" };
  }
  if (issue.comments_count > 0) {
    return { label: "已答复", tone: "info" };
  }
  return { label: "已收到", tone: "neutral" };
}

export function buildBrowserIssueUrl(opts: {
  repo: string;
  title: string;
  body: string;
  labels: string[];
}): string {
  const params = new URLSearchParams();
  if (opts.title.trim()) params.set("title", opts.title.trim());
  if (opts.body.trim()) params.set("body", opts.body.trim().slice(0, 6000));
  if (opts.labels.length > 0) params.set("labels", opts.labels.join(","));
  return `https://github.com/${opts.repo}/issues/new?${params.toString()}`;
}

export function formatIsoDateShort(iso: string): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString("zh-CN", {
      hour12: false,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso.slice(0, 10);
  }
}
