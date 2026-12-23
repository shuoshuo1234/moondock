import type { NavTab } from "../components/Sidebar";
import { DEFAULT_RECOMMENDATIONS_URL } from "./recommendationsService";

export type AnnouncementSection = "moondock" | "plugin";

/**
 * 推广徽标 4 类差异化配色：
 * - emerald：版本上新（直接显示版本号，如 v0.1.8）
 * - amber：功能预告（预告）
 * - sky：特色推荐（推荐）
 * - rose：重要公告/活动（公告 / 活动）
 * - zinc 或留空 badge：常规介绍，不挂推广徽标
 */
export type AnnouncementBadgeTone = "emerald" | "amber" | "sky" | "rose" | "zinc";

export type AnnouncementVisualKey =
  | "sticker-soon"
  | "tts-voice"
  | "scene-audio"
  | "vfx-stage"
  | "moss-ref"
  | "portrait-lib"
  | "voice-studio"
  | "reading-theme"
  | "dock-launch"
  | "lora-slider"
  | "styles-bilingual"
  | "lan-sync"
  | "drag-install";

export interface AnnouncementHighlight {
  /** 可选短标题；留空时直接以自然大白话单句呈现 */
  title?: string;
  desc: string;
}

export interface AnnouncementAction {
  label: string;
  tab: NavTab;
}

export interface AnnouncementMediaItem {
  url: string;
  caption?: string;
  type?: "image" | "video";
}

export interface AnnouncementItem {
  id: string;
  section: AnnouncementSection;
  badge?: string;
  badge_tone?: AnnouncementBadgeTone;
  coming_soon?: boolean;
  title: string;
  subtitle: string;
  visual?: AnnouncementVisualKey | string;
  image_url?: string;
  media?: AnnouncementMediaItem[];
  date: string;
  pinned?: boolean;
  popup?: boolean;
  min_version?: string;
  action?: AnnouncementAction;
  highlights?: AnnouncementHighlight[];
}

export interface AnnouncementsCatalog {
  schema_version: number;
  updated_at?: string;
  items: AnnouncementItem[];
}

export const DEFAULT_ANNOUNCEMENTS_URL = DEFAULT_RECOMMENDATIONS_URL.replace(
  /recommendations\.json$/i,
  "announcements.json"
);

export const DEFAULT_MAILBOX_MEDIA_BASE_URL = DEFAULT_RECOMMENDATIONS_URL.replace(
  /recommendations\.json$/i,
  "mailbox-media/"
);

const ANNOUNCEMENTS_CACHE_KEY = "moondock.mailbox.catalog.v4";
const MAILBOX_READ_IDS_KEY = "moondock.mailbox.readIds.v1";
const MAILBOX_SEEN_POPUP_IDS_KEY = "moondock.mailbox.seenPopupIds.v1";

export function inferMediaType(
  url: string,
  explicit?: "image" | "video"
): "image" | "video" {
  if (explicit === "image" || explicit === "video") return explicit;
  const clean = url.split("?")[0].split("#")[0].toLowerCase();
  if (clean.endsWith(".mp4") || clean.endsWith(".webm") || clean.endsWith(".mov")) {
    return "video";
  }
  return "image";
}

export function normalizeAnnouncementMedia(
  item?: Pick<AnnouncementItem, "media" | "image_url"> | null
): AnnouncementMediaItem[] {
  if (!item) return [];
  const out: AnnouncementMediaItem[] = [];
  if (Array.isArray(item.media)) {
    for (const entry of item.media) {
      const url = entry?.url?.trim();
      if (!url) continue;
      out.push({
        url,
        caption: entry.caption?.trim() || undefined,
        type: inferMediaType(url, entry.type),
      });
    }
  }
  const single = item.image_url?.trim();
  if (single && !out.some((m) => m.url === single)) {
    out.unshift({
      url: single,
      type: inferMediaType(single),
    });
  }
  return out;
}

export function resolveAnnouncementMediaCandidates(
  rawUrl: string,
  mirrorPrefixes: string[] = []
): string[] {
  const clean = rawUrl.trim();
  if (!clean) return [];

  if (
    clean.startsWith("/") ||
    clean.startsWith("data:") ||
    clean.startsWith("blob:") ||
    clean.startsWith("http://127.0.0.1") ||
    clean.startsWith("http://localhost")
  ) {
    return [clean];
  }

  let canonical = clean;
  if (!/^https?:\/\//i.test(clean)) {
    const rel = clean
      .replace(/^\.?\//, "")
      .replace(/^ecosystem\/mailbox-media\//i, "")
      .replace(/^mailbox-media\//i, "");
    canonical = `${DEFAULT_MAILBOX_MEDIA_BASE_URL}${rel}`;
  }

  const isGithubHosted =
    /^https:\/\/(raw\.githubusercontent\.com|github\.com)\//i.test(canonical);
  if (!isGithubHosted) {
    return [canonical];
  }

  const candidates: string[] = [];
  for (const rawPrefix of mirrorPrefixes) {
    const p = rawPrefix?.trim();
    if (!p) continue;
    const norm = p.endsWith("/") ? p : `${p}/`;
    const wrapped = `${norm}${canonical}`;
    if (!candidates.includes(wrapped)) {
      candidates.push(wrapped);
    }
  }
  if (!candidates.includes(canonical)) {
    candidates.push(canonical);
  }
  return candidates;
}

export const FALLBACK_ANNOUNCEMENTS: AnnouncementsCatalog = {
  schema_version: 2,
  updated_at: "2026-12-23",
  items: [
    {
      id: "dock-sidecar-only-v018",
      section: "moondock",
      badge: "v0.1.8",
      badge_tone: "emerald",
      title: "只画图也能秒开",
      subtitle: "没下语音模型也能直接启动，想单纯连酒馆画图，点一下两三秒就好。",
      visual: "dock-launch",
      image_url: "",
      media: [],
      date: "2026-12-23",
      pinned: true,
      popup: true,
      action: { label: "去总览看看", tab: "dashboard" },
      highlights: [
        { desc: "以前没装语音模型就起不来，现在会自动只开底座，画图完全不受影响。" },
        { desc: "优化了启动检查，以前要等快一分钟，现在两三秒就能开好。" },
        { desc: "右边能顺手一键打开 ComfyUI，点完就走，不会卡住页面。" },
      ],
    },
    {
      id: "dock-lora-picker-v018",
      section: "moondock",
      badge: "v0.1.8",
      badge_tone: "emerald",
      title: "LoRA 按文件夹找，滑块随便调",
      subtitle: "LoRA 放多了不再眼花，按本地文件夹分好类，滑块类还能正负随便拉。",
      visual: "lora-slider",
      image_url: "",
      media: [],
      date: "2026-12-23",
      action: { label: "去生图台试试", tab: "studio" },
      highlights: [
        { desc: "自动按你电脑里的文件夹分组，名字也清爽多了，几百个也能一下找到。" },
        { desc: "常用的点个星标放最前面，还能一键只看 MOSS 专用，不怕混着选错。" },
        { desc: "滑块类 LoRA 自动变成正负双向滑条，调歪了双击一下就能归零。" },
      ],
    },
    {
      id: "dock-styles-bilingual-v018",
      section: "moondock",
      badge: "v0.1.8",
      badge_tone: "emerald",
      title: "314 种画风全变中文了",
      subtitle: "不用再猜英文画风词，直接打中文搜就行，预览图也能看到整张画。",
      visual: "styles-bilingual",
      image_url: "",
      media: [],
      date: "2026-12-23",
      action: { label: "打开生图台", tab: "studio" },
      highlights: [
        { desc: "314 种画风全配上了中文名，想找“水彩”“胶片”直接搜中文就行。" },
        { desc: "预览图改成了完整竖图，不会再把人物头顶切掉一截。" },
        { desc: "立绘模板和酒馆里完全一样，调顺手了还能多存几套随时换。" },
      ],
    },
    {
      id: "dock-lan-sync-core",
      section: "moondock",
      badge: "推荐",
      badge_tone: "sky",
      title: "躺着用手机连电脑显卡",
      subtitle: "手机或 iPad 扫个码就能连上家里电脑，配音和画图都跑在电脑显卡上。",
      visual: "lan-sync",
      image_url: "",
      media: [],
      date: "2026-12-23",
      action: { label: "去扫码直连", tab: "dashboard" },
      highlights: [
        { desc: "总览页直接扫二维码就能连，防火墙端口也能点一下自动放行。" },
        { desc: "在月坞里设好 ComfyUI 模型路径后，电脑和手机酒馆自动通用，不用两边折腾。" },
        { desc: "挂机时可以把运行日志缩成极简小窗，省内存还不占地方。" },
      ],
    },
    {
      id: "dock-drag-install-core",
      section: "moondock",
      badge: "",
      badge_tone: "zinc",
      title: "文件直接拖进来就能装",
      subtitle: "素材包、大模型还是启动快捷方式，直接拖进窗口松手就会自动放对地方。",
      visual: "drag-install",
      image_url: "",
      media: [],
      date: "2026-12-22",
      action: { label: "看看资源包", tab: "packs" },
      highlights: [
        { desc: "拖进来自动认出是什么文件并归位，不用自己一层层找目录。" },
        { desc: "ComfyUI 缺什么插件或模型，点一下检查就能自动补齐。" },
        { desc: "以后升级只换程序本身，你自己攒的音色、立绘和设置绝对不会丢。" },
      ],
    },
    {
      id: "plugin-sticker-preview-2026",
      section: "plugin",
      badge: "预告",
      badge_tone: "amber",
      coming_soon: true,
      title: "角色动态表情包",
      subtitle: "聊天时角色会顺着当下情绪，随手给你发一张和立绘长得一样的表情包。",
      visual: "",
      image_url: "",
      media: [],
      date: "2026-12-23",
      pinned: true,
      popup: true,
      highlights: [],
    },
    {
      id: "plugin-breeze-tts-core",
      section: "plugin",
      badge: "推荐",
      badge_tone: "sky",
      title: "会带情绪说话的角色配音",
      subtitle: "告别干巴巴的念稿声，角色开口自带停顿、轻笑和真实的情绪起伏。",
      visual: "tts-voice",
      image_url: "",
      media: [],
      date: "2026-12-20",
      action: { label: "去声坊听听", tab: "voice-studio" },
      highlights: [
        { desc: "剧情里写到轻笑或低语，声音就会跟着变，边写边读不用干等。" },
        { desc: "哪句语气听着别扭，直接换个语气重抽，长按台词还能当场改字重念。" },
        { desc: "听过的语音自动存本地，断网也能重听，TT 酒馆里的声音也修顺了。" },
      ],
    },
    {
      id: "plugin-moss-illus-core",
      section: "plugin",
      badge: "推荐",
      badge_tone: "sky",
      title: "换装换场景都不变脸的插画",
      subtitle: "给角色定好一张参考立绘，后面不管换衣服还是换地方，画出来还是那张脸。",
      visual: "moss-ref",
      image_url: "",
      media: [],
      date: "2026-12-22",
      action: { label: "打开生图台", tab: "studio" },
      highlights: [
        { desc: "出图很快，聊天时能自动配图，也能挑某一段手动补画一张。" },
        { desc: "能稳稳记住角色的体型、年龄和兽耳特征，不容易画着画着跑偏。" },
        { desc: "可以直接套 314 种中文画风，还能拉滑块细调人物感觉。" },
      ],
    },
    {
      id: "plugin-scene-audio-core",
      section: "plugin",
      badge: "",
      badge_tone: "zinc",
      title: "自带雨声壁炉的环境音效",
      subtitle: "聊到下雨、推门或烤火时，耳边会自动响起背景音，像在听广播剧一样。",
      visual: "scene-audio",
      image_url: "",
      media: [],
      date: "2026-12-20",
      action: { label: "看看音效库", tab: "voice-studio" },
      highlights: [
        { desc: "环境音和动作音可以一起响，自动错开音量，不会吵成一团。" },
        { desc: "背景杂音不会一直吵，聊到安静或私密桥段会自动淡出收声。" },
        { desc: "悬浮条上能分开调人声和环境音，想听清说话随时拉低背景。" },
      ],
    },
    {
      id: "plugin-vfx-stage-core",
      section: "plugin",
      badge: "",
      badge_tone: "zinc",
      title: "不挡字的雨雪和漫画特效",
      subtitle: "细雨、微光和漫画感叹号只在屏幕两边轻轻飘过，中间看字的地方始终清爽。",
      visual: "vfx-stage",
      image_url: "",
      media: [],
      date: "2026-12-20",
      highlights: [
        { desc: "天气、光影、氛围都有现成效果，还能跟着声音节奏轻轻动。" },
        { desc: "聊到惊讶或疑惑时，屏幕边角会冒出可爱的漫画「？」「！」。" },
        { desc: "想要自己的专属特效，让 AI 按模板写一段粘进去就能用。" },
      ],
    },
    {
      id: "plugin-portrait-lib-core",
      section: "plugin",
      badge: "",
      badge_tone: "zinc",
      title: "一键攒齐角色立绘库",
      subtitle: "喜欢的角色立绘全收在一起，自动抠背景、调好比例，手机和电脑酒馆都能用。",
      visual: "portrait-lib",
      image_url: "",
      media: [],
      date: "2026-12-22",
      action: { label: "逛逛图坊", tab: "gallery" },
      highlights: [
        { desc: "输个番剧或游戏名，直接把角色清单和官图一键搬进来。" },
        { desc: "自带 AI 抠图，原图和透明背景立绘都会留着，展示和再画图都方便。" },
        { desc: "点开立绘就能直接送去生图台换装，或者顺手给 ta 绑好声音。" },
      ],
    },
    {
      id: "plugin-voice-studio-core",
      section: "plugin",
      badge: "",
      badge_tone: "zinc",
      title: "拖段音频就能自制新音色",
      subtitle: "找一段干净语音或手机录屏拖进来，剪一剪、截张头像，就能当角色声音用。",
      visual: "voice-studio",
      image_url: "",
      media: [],
      date: "2026-12-19",
      highlights: [
        { desc: "在波形图上拖两下就能选好片段，音量也会自动调匀，不怕突然炸麦。" },
        { desc: "拖录屏视频的话，定格好看的一帧就能顺手截成头像一起存好。" },
        { desc: "悬浮工作台自带 10 套主题，半透明挂在旁边也不挡眼。" },
      ],
    },
    {
      id: "plugin-reading-ui-core",
      section: "plugin",
      badge: "",
      badge_tone: "zinc",
      title: "6 套气泡样式和单行滚动",
      subtitle: "聊天语音条可以换成气泡、便签或游戏剧本框，长句子还能单行滚着看。",
      visual: "reading-theme",
      image_url: "",
      media: [],
      date: "2026-12-18",
      highlights: [
        { desc: "6 套对话样式随时切，点一下马上变，不用刷新页面。" },
        { desc: "开了单行滚动后，长台词会跟着语速慢慢横着滚，读完自动回原位。" },
        { desc: "会把语音指令藏干净，但不会误伤你其他预设里的选项按钮。" },
      ],
    },
  ],
};

function readStringSet(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.length > 0)
      : [];
  } catch {
    return [];
  }
}

function writeStringSet(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(new Set(list))));
  } catch {
    // ignore
  }
}

export function loadMailboxReadIds(): string[] {
  return readStringSet(MAILBOX_READ_IDS_KEY);
}

export function saveMailboxReadIds(ids: string[]) {
  writeStringSet(MAILBOX_READ_IDS_KEY, ids);
}

export function loadMailboxSeenPopupIds(): string[] {
  return readStringSet(MAILBOX_SEEN_POPUP_IDS_KEY);
}

export function saveMailboxSeenPopupIds(ids: string[]) {
  writeStringSet(MAILBOX_SEEN_POPUP_IDS_KEY, ids);
}

export function loadCachedAnnouncements(): AnnouncementsCatalog {
  try {
    const raw = localStorage.getItem(ANNOUNCEMENTS_CACHE_KEY);
    if (!raw) return FALLBACK_ANNOUNCEMENTS;
    const parsed = JSON.parse(raw) as AnnouncementsCatalog;
    if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
      return parsed;
    }
  } catch {
    // ignore
  }
  return FALLBACK_ANNOUNCEMENTS;
}

export function saveCachedAnnouncements(catalog: AnnouncementsCatalog) {
  try {
    localStorage.setItem(ANNOUNCEMENTS_CACHE_KEY, JSON.stringify(catalog));
  } catch {
    // ignore
  }
}

export async function syncAnnouncementsFromGithub(params: {
  url?: string;
  mirrorPrefixes: string[];
  allowDirectFallback: boolean;
  proxyUrl?: string | null;
}): Promise<AnnouncementsCatalog> {
  const targetUrl = params.url?.trim() || DEFAULT_ANNOUNCEMENTS_URL;
  const { invoke } = await import("@tauri-apps/api/core");
  const raw = await invoke<string>("fetch_ecosystem_json", {
    url: targetUrl,
    mirrorPrefixes: params.mirrorPrefixes,
    allowDirectFallback: params.allowDirectFallback,
    proxyUrl: params.proxyUrl ?? null,
  });
  const parsed = JSON.parse(raw) as AnnouncementsCatalog;
  if (!parsed || !Array.isArray(parsed.items) || parsed.items.length === 0) {
    throw new Error("远程新功能清单为空或格式无效");
  }
  saveCachedAnnouncements(parsed);
  return parsed;
}
