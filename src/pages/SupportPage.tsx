import React, { useEffect, useRef, useState } from "react";
import {
  Star,
  ExternalLink,
  MessageSquarePlus,
  Heart,
  RefreshCw,
  LogIn,
  LogOut,
  Copy,
  Check,
  Send,
  Loader2,
  AlertCircle,
  CheckCircle2,
  MessageCircle,
  ChevronRight,
  QrCode,
  X,
  Minus,
  Settings2,
} from "lucide-react";
import { cn } from "../lib/utils";
import type { LogEntry } from "./ConsolePage";
import type { UpdateConfig } from "../lib/updaterService";
import {
  FEEDBACK_REPO,
  REPO_CARDS,
  SUPPORT_CONFIG_RAW_URL,
  buildBrowserIssueUrl,
  buildDiagnosticSnapshot,
  formatIsoDateShort,
  loadCachedSupportConfig,
  loadCustomGithubClientId,
  loadTrackedIssueNumbers,
  markIssuesSeen,
  saveCachedSupportConfig,
  saveCustomGithubClientId,
  trackIssueNumber,
  translateIssueProgress,
  type DeviceFlowStart,
  type GithubCommentItem,
  type GithubIssueSummary,
  type GithubSavedSession,
  type RepoStat,
  type SupportConfig,
  type SupportConfigFetchResult,
  type DeviceFlowPollResult,
} from "../lib/supportService";
import {
  PAYMENT_BRAND_STYLES,
  detectPaymentBrand,
  optimizePaymentQrImage,
  type OptimizedQrResult,
  type PaymentBrand,
} from "../lib/qrStyler";

interface SupportPageProps {
  appVersion: string;
  backendRunning: boolean;
  sidecarRunning: boolean;
  comfyConnected: boolean;
  activeModelName: string;
  recentLogs: LogEntry[];
  updateConfig: UpdateConfig;
  sponsorAutoExpand: boolean;
  issues: GithubIssueSummary[];
  onIssuesChange: (list: GithubIssueSummary[]) => void;
  onAppendLog: (
    source: "tts" | "comfy" | "unpack",
    level: "info" | "warn" | "error",
    message: string
  ) => void;
}

type FeedbackScope = "moondock" | "plugin";
type FeedbackCategory = "bug" | "feature" | "help";

const CATEGORY_OPTIONS: Array<{
  id: FeedbackCategory;
  label: string;
  ghLabel: string;
  placeholder: string;
}> = [
  {
    id: "bug",
    label: "Bug 反馈",
    ghLabel: "bug",
    placeholder: "请简述复现步骤、预期表现与实际现象...",
  },
  {
    id: "feature",
    label: "功能建议",
    ghLabel: "enhancement",
    placeholder: "请描述希望新增或改进的功能及使用场景...",
  },
  {
    id: "help",
    label: "使用求助",
    ghLabel: "question",
    placeholder: "请描述遇到的配置或使用问题...",
  },
];

async function openExternalUrl(url: string): Promise<void> {
  if (!url) return;
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

const BrandWatermarkSvg: React.FC<{ brand: PaymentBrand }> = ({ brand }) => {
  if (brand === "wechat") {
    // 微信支付气泡对勾徽标（SVG mask 真正镂空，暗/亮色主题皆通透）
    return (
      <svg viewBox="0 0 120 120" fill="none" className="w-full h-full" aria-hidden="true">
        <defs>
          <mask id="moondock-wm-wechat-mask">
            <rect width="120" height="120" fill="white" />
            <path
              d="M39.5 58.5l13.2 12.5 29.5-26.5"
              stroke="black"
              strokeWidth="9.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </mask>
        </defs>
        <path
          d="M60 16C32.4 16 10 35.1 10 58.6c0 12.6 6.5 23.9 16.8 31.7l-4.5 13.7 15.6-7.7c6.8 2.2 14.3 3.4 22.1 3.4 27.6 0 50-19.1 50-41.1C110 35.1 87.6 16 60 16Z"
          fill="currentColor"
          mask="url(#moondock-wm-wechat-mask)"
        />
      </svg>
    );
  }
  if (brand === "alipay") {
    // 支付宝圆角方形「支」徽标（SVG mask 真正镂空）
    return (
      <svg viewBox="0 0 120 120" fill="none" className="w-full h-full" aria-hidden="true">
        <defs>
          <mask id="moondock-wm-alipay-mask">
            <rect width="120" height="120" fill="white" />
            <path
              d="M34 38h52M60 26v24M38 50h44c-3.5 17-12.5 31.5-27 40.5-10.5 6.4-21.5 3.6-22.5-3.8-1-7.4 7.5-14.2 21-13.5 14.5.8 32 10.8 49.5 19.5"
              stroke="black"
              strokeWidth="8.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </mask>
        </defs>
        <rect
          x="12"
          y="12"
          width="96"
          height="96"
          rx="22"
          fill="currentColor"
          mask="url(#moondock-wm-alipay-mask)"
        />
      </svg>
    );
  }
  return null;
};

export const SupportPage: React.FC<SupportPageProps> = ({
  appVersion,
  backendRunning,
  sidecarRunning,
  comfyConnected,
  activeModelName,
  recentLogs,
  updateConfig,
  sponsorAutoExpand,
  issues,
  onIssuesChange,
  onAppendLog,
}) => {
  // 远端支持配置（先秒开本地缓存，随后后台静默自动同步最新配置）
  const [supportConfig, setSupportConfig] = useState<SupportConfig>(
    () => loadCachedSupportConfig().config
  );
  const [styledQrMap, setStyledQrMap] = useState<Record<string, OptimizedQrResult>>({});
  const [activeChannelId, setActiveChannelId] = useState<string>("wechat");
  const [qrZoomUrl, setQrZoomUrl] = useState<{
    label: string;
    url: string;
    brand: PaymentBrand;
  } | null>(null);
  const [sponsorMinimized, setSponsorMinimized] = useState<boolean>(
    () => !sponsorAutoExpand
  );

  useEffect(() => {
    setSponsorMinimized(!sponsorAutoExpand);
  }, [sponsorAutoExpand]);

  // 仓库 Star 数据
  const [repoStats, setRepoStats] = useState<Record<string, RepoStat>>({});
  const [loadingStats, setLoadingStats] = useState(false);

  // GitHub OAuth Device Flow 会话
  const [session, setSession] = useState<GithubSavedSession>({
    logged_in: false,
    client_id: "",
    user: null,
    expires_at: null,
    has_refresh_token: false,
  });
  const [customClientId, setCustomClientId] = useState<string>(() =>
    loadCustomGithubClientId()
  );
  const [clientIdPanelOpen, setClientIdPanelOpen] = useState(false);
  const [deviceFlow, setDeviceFlow] = useState<DeviceFlowStart | null>(null);
  const [deviceStatusText, setDeviceStatusText] = useState("");
  const [startingAuth, setStartingAuth] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const pollTimerRef = useRef<number | null>(null);

  // 反馈表单
  const [scope, setScope] = useState<FeedbackScope>("moondock");
  const [category, setCategory] = useState<FeedbackCategory>("bug");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [includeEnv, setIncludeEnv] = useState(true);
  const [includeLogs, setIncludeLogs] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [similarIssues, setSimilarIssues] = useState<GithubIssueSummary[]>([]);
  const [notice, setNotice] = useState<{
    type: "info" | "success" | "error";
    text: string;
  } | null>(null);

  // 我的反馈 & 回复详情
  const [loadingIssues, setLoadingIssues] = useState(false);
  const [selectedIssue, setSelectedIssue] = useState<GithubIssueSummary | null>(null);
  const [comments, setComments] = useState<GithubCommentItem[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [replyDraft, setReplyDraft] = useState("");
  const [sendingReply, setSendingReply] = useState(false);

  const proxyUrl = updateConfig.proxy_url.trim() || null;
  const effectiveClientId =
    customClientId.trim() || supportConfig.github_oauth_client_id.trim();

  const stopDevicePoll = () => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => stopDevicePoll();
  }, []);

  // 标记当前反馈已读
  useEffect(() => {
    if (issues.length > 0) {
      markIssuesSeen(issues);
    }
  }, [issues]);

  const fetchSupportConfigNow = async () => {
    const cached = loadCachedSupportConfig();
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<SupportConfigFetchResult>("fetch_support_config", {
        rawUrl: `${SUPPORT_CONFIG_RAW_URL}?t=${Date.now()}`,
        mirrorPrefixes: updateConfig.mirror_prefixes,
        allowDirectFallback: updateConfig.allow_direct_fallback,
        proxyUrl,
      });
      setSupportConfig(res.config);
      saveCachedSupportConfig(res.config);
      return res.config;
    } catch {
      return cached.config;
    }
  };

  const fetchRepoStatsNow = async () => {
    setLoadingStats(true);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const stats = await invoke<RepoStat[]>("fetch_github_repo_stats", {
        repos: REPO_CARDS.map((r) => r.repo),
        proxyUrl,
      });
      const map: Record<string, RepoStat> = {};
      for (const s of stats) map[s.repo] = s;
      setRepoStats(map);
    } catch {
      // ignore in browser preview
    } finally {
      setLoadingStats(false);
    }
  };

  const refreshMyIssues = async () => {
    setLoadingIssues(true);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const tracked = loadTrackedIssueNumbers();
      const list = await invoke<GithubIssueSummary[]>("github_list_my_issues", {
        repo: FEEDBACK_REPO,
        trackedNumbers: tracked,
        proxyUrl,
      });
      onIssuesChange(list);
      markIssuesSeen(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setNotice({ type: "error", text: `拉取反馈进度失败：${msg}` });
    } finally {
      setLoadingIssues(false);
    }
  };

  // 初始化：加载本地 GitHub 会话、拉取支持配置与仓库 Star 数
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const s = await invoke<GithubSavedSession>("github_load_session");
        if (!cancelled) setSession(s);
      } catch {
        // ignore in browser preview
      }
      await Promise.all([fetchSupportConfigNow(), fetchRepoStatsNow()]);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 按配置自动拉取收款码并自动解码重绘为贴合 UI 的纯净二维码（走国内加速源 + 兜底）
  useEffect(() => {
    const channels = supportConfig.qr_channels || [];
    if (channels.length > 0 && !channels.some((c) => c.id === activeChannelId)) {
      setActiveChannelId(channels[0].id);
    }
    let cancelled = false;
    for (const ch of channels) {
      const url = (ch.image_url || "").trim();
      const payload = (ch.qr_payload || "").trim();
      const cacheKey = `${ch.id}|${url}|${payload}`;
      if ((!url && !payload) || styledQrMap[cacheKey]) continue;
      const hint = `${ch.id} ${ch.label}`;
      void (async () => {
        try {
          let rawSrc = "";
          if (!payload && url) {
            try {
              const { invoke } = await import("@tauri-apps/api/core");
              rawSrc = await invoke<string>("fetch_support_image_data_url", {
                imageUrl: url,
                mirrorPrefixes: updateConfig.mirror_prefixes,
                allowDirectFallback: updateConfig.allow_direct_fallback,
                proxyUrl,
              });
            } catch {
              rawSrc = url;
            }
          }
          const optimized = await optimizePaymentQrImage(rawSrc, hint, payload);
          if (!cancelled && optimized.dataUrl) {
            setStyledQrMap((prev) => ({ ...prev, [cacheKey]: optimized }));
          }
        } catch {
          // ignore; falls back to direct img or placeholder
        }
      })();
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supportConfig]);

  // 标题防撞车相似 Issue 联想（防抖 650ms）
  useEffect(() => {
    const q = title.trim();
    if (q.length < 3) {
      setSimilarIssues([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const { invoke } = await import("@tauri-apps/api/core");
          const list = await invoke<GithubIssueSummary[]>("github_search_issues", {
            repo: FEEDBACK_REPO,
            query: q,
            proxyUrl,
          });
          setSimilarIssues(list.slice(0, 3));
        } catch {
          setSimilarIssues([]);
        }
      })();
    }, 650);
    return () => window.clearTimeout(timer);
  }, [title, proxyUrl]);

  const startGithubLogin = async () => {
    if (!effectiveClientId) {
      setClientIdPanelOpen(true);
      setNotice({
        type: "info",
        text: "尚未配置 GitHub OAuth Client ID：可展开下方配置填入，或直接点击「浏览器提交」免登录反馈。",
      });
      return;
    }
    stopDevicePoll();
    setStartingAuth(true);
    setNotice(null);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const start = await invoke<DeviceFlowStart>("github_device_start", {
        clientId: effectiveClientId,
        proxyUrl,
      });
      setDeviceFlow(start);
      setDeviceStatusText("请复制上方 8 位配对码，在浏览器中完成授权...");
      void navigator.clipboard?.writeText(start.user_code);
      setCodeCopied(true);
      window.setTimeout(() => setCodeCopied(false), 1800);

      let pollSec = Math.max(5, start.interval || 5);
      const pollOnce = async () => {
        try {
          const res = await invoke<DeviceFlowPollResult>("github_device_poll", {
            clientId: effectiveClientId,
            deviceCode: start.device_code,
            proxyUrl,
          });
          setDeviceStatusText(res.message);
          if (res.status === "authorized" && res.session) {
            stopDevicePoll();
            setDeviceFlow(null);
            setSession(res.session);
            setNotice({
              type: "success",
              text: `已登录 GitHub：${res.session.user?.login || ""}`,
            });
            onAppendLog(
              "tts",
              "info",
              `[支持与反馈] 已登录 GitHub 账号 @${res.session.user?.login || ""}`
            );
            void refreshMyIssues();
            return;
          }
          if (res.status === "pending" || res.status === "slow_down") {
            if (res.interval && res.interval > pollSec) pollSec = res.interval;
            else if (res.status === "slow_down") pollSec += 5;
            pollTimerRef.current = window.setTimeout(() => void pollOnce(), pollSec * 1000);
            return;
          }
          stopDevicePoll();
          setDeviceFlow(null);
          setNotice({ type: "error", text: res.message });
        } catch (err) {
          stopDevicePoll();
          setDeviceFlow(null);
          const msg = err instanceof Error ? err.message : String(err);
          setNotice({ type: "error", text: `授权轮询失败：${msg}` });
        }
      };

      pollTimerRef.current = window.setTimeout(() => void pollOnce(), pollSec * 1000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setNotice({
        type: "error",
        text: `发起 GitHub 登录失败：${msg}（如网络受限，可先在「设置 → 更新与加速」配置本地代理，或使用浏览器兜底提交）`,
      });
    } finally {
      setStartingAuth(false);
    }
  };

  const handleLogout = async () => {
    stopDevicePoll();
    setDeviceFlow(null);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("github_logout");
      setSession({
        logged_in: false,
        client_id: "",
        user: null,
        expires_at: null,
        has_refresh_token: false,
      });
      setNotice({ type: "info", text: "已退出 GitHub 登录" });
    } catch {
      // ignore
    }
  };

  const composeFullBody = () => {
    const parts = [body.trim()];
    if (includeEnv) {
      parts.push(
        buildDiagnosticSnapshot({
          appVersion,
          targetScope: scope,
          backendRunning,
          sidecarRunning,
          comfyConnected,
          activeModelName,
          includeLogs,
          recentLogs,
        })
      );
    }
    return parts.filter(Boolean).join("\n\n");
  };

  const composeLabels = () => {
    const cat = CATEGORY_OPTIONS.find((c) => c.id === category);
    return [
      cat?.ghLabel || "bug",
      scope === "plugin" ? "plugin" : "moondock",
      "from-moondock",
    ];
  };

  const handleSubmitDirect = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setNotice({ type: "error", text: "请先填写反馈标题" });
      return;
    }
    if (!session.logged_in) {
      setNotice({ type: "info", text: "请先登录 GitHub，或点击右侧「浏览器提交」" });
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const created = await invoke<GithubIssueSummary>("github_create_issue", {
        repo: FEEDBACK_REPO,
        title: cleanTitle,
        body: composeFullBody(),
        labels: composeLabels(),
        proxyUrl,
      });
      trackIssueNumber(created.number);
      const next = [created, ...issues.filter((i) => i.number !== created.number)];
      onIssuesChange(next);
      markIssuesSeen(next);
      setTitle("");
      setBody("");
      setSimilarIssues([]);
      setNotice({
        type: "success",
        text: `反馈已提交至 #${created.number}，作者回复后将在此页同步显示`,
      });
      onAppendLog("tts", "info", `[支持与反馈] 已提交 Issue #${created.number}: ${created.title}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setNotice({ type: "error", text: msg });
    } finally {
      setSubmitting(false);
    }
  };

  const handleBrowserFallback = async () => {
    const fullBody = composeFullBody();
    const fullText = title.trim() ? `# ${title.trim()}\n\n${fullBody}` : fullBody;
    if (fullText) {
      void navigator.clipboard?.writeText(fullText);
    }
    const url = buildBrowserIssueUrl({
      repo: FEEDBACK_REPO,
      title: title.trim() || `[${scope === "plugin" ? "酒馆插件" : "MoonDock"}] `,
      body: fullBody,
      labels: composeLabels(),
    });
    await openExternalUrl(url);
    setNotice({
      type: "info",
      text: "已复制完整内容并在浏览器打开 GitHub 提交页（若正文过长被截断可直接 Ctrl+V 粘贴，也可在网页内粘贴截图）",
    });
  };

  const openIssueDetail = async (item: GithubIssueSummary) => {
    setSelectedIssue(item);
    setComments([]);
    setReplyDraft("");
    setLoadingComments(true);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const list = await invoke<GithubCommentItem[]>("github_get_issue_comments", {
        repo: FEEDBACK_REPO,
        issueNumber: item.number,
        proxyUrl,
      });
      setComments(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setNotice({ type: "error", text: `读取回复失败：${msg}` });
    } finally {
      setLoadingComments(false);
    }
  };

  const handleSendReply = async () => {
    if (!selectedIssue || !replyDraft.trim() || sendingReply) return;
    setSendingReply(true);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const added = await invoke<GithubCommentItem>("github_add_issue_comment", {
        repo: FEEDBACK_REPO,
        issueNumber: selectedIssue.number,
        body: replyDraft.trim(),
        proxyUrl,
      });
      setComments((prev) => [...prev, added]);
      setReplyDraft("");
      void refreshMyIssues();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setNotice({ type: "error", text: msg });
    } finally {
      setSendingReply(false);
    }
  };

  const activeChannel =
    supportConfig.qr_channels.find((c) => c.id === activeChannelId) ||
    supportConfig.qr_channels[0] ||
    null;

  const activeCacheKey = activeChannel
    ? `${activeChannel.id}|${(activeChannel.image_url || "").trim()}|${(activeChannel.qr_payload || "").trim()}`
    : "";
  const activeOptimized = activeCacheKey ? styledQrMap[activeCacheKey] : undefined;
  const activeQrImgSrc = activeOptimized?.dataUrl || activeChannel?.image_url || "";
  const activeBrand: PaymentBrand =
    activeOptimized?.brand ||
    detectPaymentBrand(
      `${activeChannel?.id || ""} ${activeChannel?.label || ""}`,
      activeChannel?.qr_payload
    );
  const activeBrandStyle = PAYMENT_BRAND_STYLES[activeBrand];

  const sponsors = supportConfig.sponsors || [];
  const hasSponsors = sponsors.length > 0;

  const currentCatMeta =
    CATEGORY_OPTIONS.find((c) => c.id === category) || CATEGORY_OPTIONS[0];

  return (
    <div className="space-y-4">
      {/* 顶部栏：标题 + GitHub 会话 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
            支持与反馈
          </h1>
        </div>

        <div className="flex items-center gap-2">
          {session.logged_in && session.user ? (
            <div className="inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-full bg-[#141417] border border-white/[0.08] text-[12px]">
              {session.user.avatar_url ? (
                <img
                  src={session.user.avatar_url}
                  alt={session.user.login}
                  className="w-5 h-5 rounded-full object-cover"
                />
              ) : (
                <span className="w-5 h-5 rounded-full bg-white/[0.1] flex items-center justify-center text-[10px] font-mono">
                  {session.user.login.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="font-mono text-[11px] text-zinc-200">
                @{session.user.login}
              </span>
              <button
                type="button"
                onClick={() => void handleLogout()}
                title="退出 GitHub 登录"
                className="text-zinc-500 hover:text-rose-400 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={startingAuth}
              onClick={() => void startGithubLogin()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.08] text-[12px] text-zinc-100 disabled:opacity-60 transition-colors"
            >
              {startingAuth ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LogIn className="w-3.5 h-3.5" />
              )}
              通过 GitHub 登录
            </button>
          )}
          <button
            type="button"
            onClick={() => setClientIdPanelOpen((v) => !v)}
            title="OAuth Client ID 设置"
            className={cn(
              "p-1.5 rounded-md border transition-colors",
              clientIdPanelOpen
                ? "bg-white/[0.1] border-white/[0.16] text-zinc-100"
                : "bg-[#141417] border-white/[0.08] text-zinc-400 hover:text-zinc-100"
            )}
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 常驻双仓 Star 条 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {REPO_CARDS.map((card) => {
          const st = repoStats[card.repo];
          return (
            <div
              key={card.repo}
              className="rounded-xl bg-[#141417] border border-white/[0.07] px-4 py-3 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium text-zinc-100 truncate">
                    {card.title}
                  </span>
                  <span className="font-mono text-[10px] text-zinc-500 truncate">
                    {card.repo}
                  </span>
                </div>
                <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                  {card.desc}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#0D0D0F] border border-white/[0.06] font-mono text-[11px] text-zinc-300">
                  <Star className="w-3 h-3 text-amber-400 fill-amber-400" />
                  {loadingStats && st?.stars === undefined
                    ? "..."
                    : st?.stars !== null && st?.stars !== undefined
                    ? st.stars
                    : "—"}
                </span>
                <button
                  type="button"
                  onClick={() => void openExternalUrl(st?.html_url || card.htmlUrl)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] text-zinc-200 transition-colors"
                >
                  去点星
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* 可选 OAuth Client ID 折叠配置 */}
      {clientIdPanelOpen && (
        <div className="rounded-xl bg-[#141417] border border-white/[0.08] p-3.5 space-y-2">
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-medium text-zinc-200">
              GitHub OAuth Device Flow Client ID（可选）
            </span>
            <span className="text-[11px] text-zinc-500">
              所有登录与提交均直连 GitHub 官方 API 或个人代理，绝不经过公共加速站
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={customClientId}
              onChange={(e) => setCustomClientId(e.target.value)}
              placeholder={
                supportConfig.github_oauth_client_id
                  ? `已从远端配置继承：${supportConfig.github_oauth_client_id}`
                  : "填入 GitHub App / OAuth App Client ID（需开启 Device Flow）"
              }
              className="flex-1 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
            />
            <button
              type="button"
              onClick={() => {
                saveCustomGithubClientId(customClientId);
                setNotice({ type: "success", text: "已保存本机 Client ID 配置" });
                setClientIdPanelOpen(false);
              }}
              className="px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 text-[12px] font-medium"
            >
              保存
            </button>
          </div>
        </div>
      )}

      {/* Device Flow 配对码引导卡 */}
      {deviceFlow && (
        <div className="rounded-xl bg-[#141417] border border-amber-500/30 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-zinc-100">
              在浏览器中输入配对码完成授权
            </div>
            <div className="text-[11px] text-zinc-400">{deviceStatusText}</div>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(deviceFlow.user_code);
                setCodeCopied(true);
                window.setTimeout(() => setCodeCopied(false), 1600);
              }}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.12] font-mono text-[15px] tracking-widest text-zinc-50"
              title="点击复制配对码"
            >
              {deviceFlow.user_code}
              {codeCopied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-zinc-400" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void openExternalUrl(deviceFlow.verification_uri)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium"
            >
              打开浏览器授权
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                stopDevicePoll();
                setDeviceFlow(null);
              }}
              className="p-1.5 rounded text-zinc-400 hover:text-zinc-100"
              title="取消授权"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div
          className={cn(
            "px-3 py-2 rounded-lg border text-[12px] flex items-center justify-between gap-2",
            notice.type === "error"
              ? "bg-rose-500/10 border-rose-500/25 text-rose-300"
              : notice.type === "success"
              ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
              : "bg-[#141417] border-white/[0.08] text-zinc-300"
          )}
        >
          <span className="flex items-center gap-2">
            {notice.type === "success" ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : notice.type === "error" ? (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            ) : null}
            {notice.text}
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="opacity-70 hover:opacity-100 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 首屏第一排：反馈表单 + 较窄的赞赏二维码卡（可缩小为悬浮图标，重进页面自动展开） */}
      <div className="grid grid-cols-12 gap-4 items-start">
        <section
          className={cn(
            "col-span-12 rounded-xl bg-[#141417] border border-white/[0.07] p-5 space-y-4 transition-all",
            sponsorMinimized ? "lg:col-span-12" : "lg:col-span-8"
          )}
        >
          <div className="flex items-center gap-2 text-[14px] font-medium text-zinc-100">
            <MessageSquarePlus className="w-4 h-4 text-zinc-400" />
            <span>反馈与建议</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {CATEGORY_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setCategory(opt.id)}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-[12px] border transition-colors",
                      category === opt.id
                        ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
                        : "bg-[#0D0D0F] text-zinc-400 border-white/[0.07] hover:text-zinc-200"
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center bg-[#09090B] p-0.5 rounded-md border border-white/[0.07] text-[11px]">
                {(
                  [
                    ["moondock", "MoonDock 控制端"],
                    ["plugin", "酒馆插件"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setScope(id)}
                    className={cn(
                      "px-2 py-0.5 rounded transition-colors",
                      scope === id
                        ? "bg-white/[0.12] text-zinc-50 font-medium"
                        : "text-zinc-400 hover:text-zinc-200"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="用一句话概括问题或建议..."
                className="w-full px-3 py-2 rounded-lg bg-[#09090B] border border-white/[0.08] text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
              />

              {/* 相似反馈防撞车提示 */}
              {similarIssues.length > 0 && (
                <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] px-3 py-2 space-y-1">
                  <div className="text-[10px] text-zinc-500">
                    已有相似反馈，可直接点击查看或跟进：
                  </div>
                  {similarIssues.map((si) => (
                    <button
                      key={si.number}
                      type="button"
                      onClick={() => void openExternalUrl(si.html_url)}
                      className="w-full flex items-center justify-between gap-2 text-left text-[11px] text-zinc-300 hover:text-zinc-50 py-0.5"
                    >
                      <span className="truncate">
                        <span className="font-mono text-zinc-500 mr-1.5">
                          #{si.number}
                        </span>
                        {si.title}
                      </span>
                      <ExternalLink className="w-3 h-3 shrink-0 text-zinc-500" />
                    </button>
                  ))}
                </div>
              )}

              <textarea
                rows={6}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={currentCatMeta.placeholder}
                className="w-full px-3 py-2 rounded-lg bg-[#09090B] border border-white/[0.08] text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-white/25 resize-y leading-relaxed"
              />
            </div>

            {/* 脱敏环境快照勾选 */}
            <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] px-3 py-2.5 space-y-1.5">
              <div className="flex flex-wrap items-center gap-4 text-[12px] text-zinc-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeEnv}
                    onChange={(e) => setIncludeEnv(e.target.checked)}
                    className="w-3.5 h-3.5 accent-zinc-100"
                  />
                  附带环境信息（已脱敏）
                </label>
                {includeEnv && (
                  <label className="inline-flex items-center gap-2 cursor-pointer text-zinc-400">
                    <input
                      type="checkbox"
                      checked={includeLogs}
                      onChange={(e) => setIncludeLogs(e.target.checked)}
                      className="w-3.5 h-3.5 accent-zinc-100"
                    />
                    附带最近日志
                  </label>
                )}
              </div>
              <div className="text-[11px] text-zinc-500">
                有啥不好用直接说，想发截图点下面去网页贴就行。
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleBrowserFallback()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.07] text-[12px] text-zinc-200 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                复制并在浏览器提交
              </button>
              <button
                type="button"
                disabled={submitting || !session.logged_in}
                onClick={() => void handleSubmitDirect()}
                title={
                  session.logged_in
                    ? "直接提交到 GitHub Issues"
                    : "请先通过右上角登录 GitHub"
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-45 text-[12px] font-medium transition-colors"
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                {submitting ? "提交中..." : "直接提交反馈"}
              </button>
            </div>
          </section>

        {/* 右 4 列（窄版）：实时赞助二维码（左下角镂空渐隐品牌大水印 + 悬停心跳） */}
        {!sponsorMinimized && (
          <section className="sponsor-card col-span-12 lg:col-span-4 rounded-xl bg-[#141417] border border-white/[0.07] p-4 relative overflow-hidden">
            {/* 左下角品牌微光 + 镂空渐隐大 Logo 水印（不放 space-y 避免 Tailwind v4 给 absolute 子元素加 margin-bottom 导致断层） */}
            <div
              className="pointer-events-none select-none absolute inset-0 transition-opacity duration-300"
              style={{
                background:
                  activeBrand === "wechat"
                    ? "radial-gradient(circle at 0% 100%, rgba(7, 193, 96, 0.14) 0%, transparent 72%)"
                    : activeBrand === "alipay"
                    ? "radial-gradient(circle at 0% 100%, rgba(22, 119, 255, 0.14) 0%, transparent 72%)"
                    : "none",
              }}
            />
            {activeBrand !== "other" && (
              <div
                className="pointer-events-none select-none absolute -bottom-6 -left-5 w-36 h-36 opacity-[0.24] transition-all duration-300"
                style={{
                  color: activeBrandStyle.primary,
                  WebkitMaskImage:
                    "linear-gradient(38deg, rgba(0,0,0,0.98) 0%, rgba(0,0,0,0.52) 55%, transparent 90%)",
                  maskImage:
                    "linear-gradient(38deg, rgba(0,0,0,0.98) 0%, rgba(0,0,0,0.52) 55%, transparent 90%)",
                }}
              >
                <BrandWatermarkSvg brand={activeBrand} />
              </div>
            )}

            <div className="relative z-10 space-y-3.5">
              <div className="grid grid-cols-[24px_1fr_24px] items-center gap-2">
                <div className="flex items-center justify-start">
                  <Heart className="w-4 h-4 text-rose-400 fill-rose-400 sponsor-heart shrink-0" />
                </div>
                <div className="flex items-center justify-center">
                  <div className="inline-flex items-center gap-0.5 bg-[#09090B] p-0.5 rounded-md border border-white/[0.07]">
                    {supportConfig.qr_channels.map((ch) => {
                      const chBrand = detectPaymentBrand(`${ch.id} ${ch.label}`, ch.qr_payload);
                      const chStyle = PAYMENT_BRAND_STYLES[chBrand];
                      const isActive = activeChannel?.id === ch.id;
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => setActiveChannelId(ch.id)}
                          className={cn(
                            "inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] transition-colors",
                            isActive
                              ? "bg-white/[0.1] text-zinc-50 font-medium"
                              : "text-zinc-400 hover:text-zinc-200"
                          )}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0 transition-opacity"
                            style={{
                              backgroundColor: chStyle.primary,
                              opacity: isActive ? 1 : 0.45,
                            }}
                          />
                          {ch.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => setSponsorMinimized(true)}
                    title="缩小为悬浮图标"
                    className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

            <div className="relative z-10 flex flex-col items-center text-center space-y-2.5">
              {activeQrImgSrc ? (
                <button
                  type="button"
                  data-keep-light="true"
                  onClick={() =>
                    setQrZoomUrl({
                      label: activeBrandStyle.scanHint,
                      url: activeQrImgSrc,
                      brand: activeBrand,
                    })
                  }
                  title="点击放大二维码"
                  className="w-36 h-36 p-1.5 rounded-xl bg-white border border-white/10 shadow-sm flex items-center justify-center hover:scale-[1.02] transition-transform cursor-pointer overflow-hidden"
                >
                  <img
                    src={activeQrImgSrc}
                    alt={activeBrandStyle.name}
                    className="w-full h-full object-contain block"
                  />
                </button>
              ) : (
                <div className="w-36 h-36 rounded-xl bg-[#0D0D0F] border border-dashed border-white/[0.12] flex flex-col items-center justify-center gap-1.5 px-3 text-zinc-500">
                  <QrCode className="w-7 h-7 text-zinc-500" />
                  <div className="text-[11px] text-zinc-400">
                    还没放{activeChannel?.label || "赞赏"}码
                  </div>
                </div>
              )}

              <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300">
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: activeBrandStyle.primary }}
                />
                {activeBrandStyle.scanHint}
              </span>

              {activeChannel?.note && (
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  {activeChannel.note}
                </p>
              )}

              {activeChannel?.link_url && (
                <button
                  type="button"
                  onClick={() => void openExternalUrl(activeChannel.link_url)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-zinc-200"
                >
                  前往{activeChannel.label}
                  <ExternalLink className="w-3 h-3" />
                </button>
              )}
              </div>
            </div>
          </section>
        )}
      </div>

      {/* 第二排：严格对齐上方 8 / 4 栏宽；无赞助名单时隐藏右侧鸣谢 */}
      <div className="grid grid-cols-12 gap-4 items-start">
        <section
          className={cn(
            "col-span-12 rounded-xl bg-[#141417] border border-white/[0.07] p-5 space-y-3.5 transition-all",
            !hasSponsors && sponsorMinimized ? "lg:col-span-12" : "lg:col-span-8"
          )}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-medium text-zinc-100">我的反馈</h2>
            <button
              type="button"
              disabled={loadingIssues}
              onClick={() => void refreshMyIssues()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 transition-colors"
            >
              <RefreshCw className={cn("w-3 h-3", loadingIssues && "animate-spin")} />
              刷新进度
            </button>
          </div>

          {issues.length === 0 ? (
            <div className="rounded-lg bg-[#0D0D0F] border border-dashed border-white/[0.08] py-10 px-4 text-center space-y-1.5">
              <MessageCircle className="w-6 h-6 text-zinc-600 mx-auto" />
              <div className="text-[12px] text-zinc-400">
                {session.logged_in
                  ? "还没有提交过反馈记录"
                  : "登录 GitHub 后可在此追踪你的反馈进度与作者回复"}
              </div>
            </div>
          ) : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-0.5">
              {issues.map((it) => {
                const prog = translateIssueProgress(it);
                const badgeClass =
                  prog.tone === "success"
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/25"
                    : prog.tone === "info"
                    ? "bg-sky-500/15 text-sky-300 border-sky-500/25"
                    : prog.tone === "warn"
                    ? "bg-amber-500/15 text-amber-300 border-amber-500/25"
                    : "bg-white/[0.06] text-zinc-300 border-white/[0.08]";
                return (
                  <button
                    key={it.number}
                    type="button"
                    onClick={() => void openIssueDetail(it)}
                    className="w-full text-left rounded-lg bg-[#0D0D0F] hover:bg-white/[0.04] border border-white/[0.06] hover:border-white/[0.15] p-3 transition-colors space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[12px] font-medium text-zinc-100 line-clamp-2">
                        <span className="font-mono text-zinc-500 mr-1.5">
                          #{it.number}
                        </span>
                        {it.title}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5" />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span
                        className={cn(
                          "px-1.5 py-0.5 rounded border",
                          badgeClass
                        )}
                      >
                        {prog.label}
                      </span>
                      <span className="font-mono text-zinc-500">
                        {it.comments_count} 回复 · {formatIsoDateShort(it.updated_at)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 右 4 列：极简赞助鸣谢（仅在有赞助名单时显示，一行一个） */}
        {hasSponsors && (
          <section className="col-span-12 lg:col-span-4 rounded-xl bg-[#141417] border border-white/[0.07] p-4 space-y-2.5">
            <h2 className="text-[13px] font-medium text-zinc-100">赞助鸣谢</h2>
            <div className="divide-y divide-white/[0.06] max-h-[360px] overflow-y-auto">
              {sponsors.map((sp, idx) => (
                <div
                  key={`sponsor-${sp.name}-${idx}`}
                  className="py-2 first:pt-0.5 last:pb-0.5 flex items-center justify-between gap-2 text-[12px]"
                >
                  <span className="text-zinc-200 truncate">
                    {sp.name || "一位匿名朋友"}
                  </span>
                  {(sp.badge || sp.message) && (
                    <span className="text-[11px] text-zinc-500 truncate max-w-[55%] shrink-0">
                      {sp.badge || sp.message}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* 反馈详情与回复时间线弹窗 */}
      {selectedIssue && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-5"
          onClick={() => setSelectedIssue(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[82vh] rounded-xl bg-[#141417] border border-white/[0.1] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[12px] text-zinc-500">
                    #{selectedIssue.number}
                  </span>
                  <h3 className="text-[14px] font-semibold text-zinc-100 truncate">
                    {selectedIssue.title}
                  </h3>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void openExternalUrl(selectedIssue.html_url)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300"
                >
                  网页查看
                  <ExternalLink className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIssue(null)}
                  className="p-1.5 rounded text-zinc-400 hover:text-zinc-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {selectedIssue.body_preview && (
                <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] p-3 text-[12px] text-zinc-300 whitespace-pre-wrap leading-relaxed">
                  {selectedIssue.body_preview}
                </div>
              )}

              {loadingComments ? (
                <div className="py-8 flex items-center justify-center gap-2 text-[12px] text-zinc-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  正在读取回复记录...
                </div>
              ) : comments.length === 0 ? (
                <div className="py-6 text-center text-[12px] text-zinc-500">
                  暂无回复，作者查看后将在此处显示处理结果
                </div>
              ) : (
                <div className="space-y-2.5">
                  {comments.map((c) => (
                    <div
                      key={c.id}
                      className={cn(
                        "rounded-lg border p-3 space-y-1.5",
                        c.is_owner
                          ? "bg-emerald-500/10 border-emerald-500/25"
                          : "bg-[#0D0D0F] border-white/[0.06]"
                      )}
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-medium text-zinc-200">
                            @{c.author}
                          </span>
                          {c.is_owner && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px]">
                              作者回复
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-zinc-500">
                          {formatIsoDateShort(c.created_at)}
                        </span>
                      </div>
                      <div className="text-[12px] text-zinc-200 whitespace-pre-wrap leading-relaxed">
                        {c.body}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {session.logged_in && (
              <div className="px-5 py-3 border-t border-white/[0.06] flex items-center gap-2">
                <input
                  type="text"
                  value={replyDraft}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleSendReply();
                  }}
                  placeholder="补充说明（例如：已解决 / 仍然复现）..."
                  className="flex-1 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 focus:outline-none focus:border-white/25"
                />
                <button
                  type="button"
                  disabled={sendingReply || !replyDraft.trim()}
                  onClick={() => void handleSendReply()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-45 text-[12px] font-medium"
                >
                  {sendingReply ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  发送
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 赞助二维码放大弹窗 */}
      {qrZoomUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setQrZoomUrl(null)}
        >
          <div
            className="w-full max-w-[320px] rounded-xl bg-[#141417] border border-white/[0.1] p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{
                    backgroundColor: PAYMENT_BRAND_STYLES[qrZoomUrl.brand].primary,
                  }}
                />
                <h3 className="text-[14px] font-medium text-zinc-100">
                  {qrZoomUrl.label}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setQrZoomUrl(null)}
                className="p-1 text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div
              data-keep-light="true"
              className="aspect-square w-full rounded-xl bg-white p-3 flex items-center justify-center border border-zinc-200"
            >
              <img
                src={qrZoomUrl.url}
                alt={qrZoomUrl.label}
                className="w-full h-full object-contain block"
              />
            </div>
          </div>
        </div>
      )}
      {/* 缩小的赞赏悬浮图标（点击展开；若开启「赞赏展开」则下次重进自动展开） */}
      {sponsorMinimized && (
        <button
          type="button"
          onClick={() => setSponsorMinimized(false)}
          title="展开赞赏卡片"
          className="sponsor-card fixed bottom-11 right-7 z-30 inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#141417] hover:bg-white/[0.1] border border-white/[0.14] shadow-xl text-[12px] font-medium text-zinc-100 transition-all hover:scale-105 cursor-pointer"
        >
          <Heart className="w-4 h-4 text-rose-400 fill-rose-400 sponsor-heart" />
          <span>赞赏</span>
        </button>
      )}
    </div>
  );
};
