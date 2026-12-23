import React, { useEffect, useRef, useState } from "react";
import {
  Sparkles,
  RefreshCw,
  Plus,
  X,
  Palette,
  Save,
  Camera,
  ChevronDown,
  Download,
  Loader2,
  Search,
  Play,
} from "lucide-react";
import { cn } from "../lib/utils";
import { InfoHint } from "../components/InfoHint";
import {
  LoraPickerModal,
  isSliderLora,
  parseLoraPath,
} from "../components/LoraPickerModal";
import {
  CHASSIS_CORPUS_GROUPS,
  COMFY_SIZE_PRESETS,
  DEFAULT_PORTRAIT_TEMPLATES,
  MOSS_WORKFLOW_PRESETS,
  PORTRAIT_PROMPT_TEMPLATE,
  STYLE_PRESETS,
  alignDim16,
  buildDefaultMossWorkflow,
  fetchComfyModelLists,
  getMossWorkflowPreset,
  reconcileWorkflowModelsWithComfy,
  type MossWorkflowPresetId,
  type PortraitTemplatePreset,
  type StylePreset,
} from "../lib/comfyWorkflow";
import {
  MAX_RECENT_IMAGES,
  clearRecentStudioImages,
  deleteRecentStudioImage,
  loadRecentStudioImages,
  saveRecentStudioImage,
  type CachedStudioImage,
} from "../lib/studioCache";
import { getStyleZhName } from "../lib/styleNamesZh";

const STUDIO_WORKFLOW_STORAGE_KEY = "moondock.studio.workflowPreset.v1";
const STUDIO_PORTRAIT_TEMPLATES_STORAGE_KEY = "moondock.studio.portraitTemplates.v1";

function loadCustomPortraitTemplates(): PortraitTemplatePreset[] {
  try {
    const raw = localStorage.getItem(STUDIO_PORTRAIT_TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is PortraitTemplatePreset =>
          Boolean(x) &&
          typeof x.id === "string" &&
          typeof x.name === "string" &&
          typeof x.content === "string" &&
          x.name.trim().length > 0 &&
          x.content.trim().length > 0
      )
      .map((x) => ({
        id: x.id,
        name: x.name.trim(),
        content: x.content.trim(),
        builtin: false,
      }));
  } catch {
    return [];
  }
}

function saveCustomPortraitTemplates(list: PortraitTemplatePreset[]) {
  try {
    localStorage.setItem(
      STUDIO_PORTRAIT_TEMPLATES_STORAGE_KEY,
      JSON.stringify(list.filter((x) => !x.builtin))
    );
  } catch {
    // ignore
  }
}

export interface StudioDraftTransfer {
  imageUrl?: string;
  origRel?: string;
  charName?: string;
  folderName?: string;
  chassisTags?: string[];
  stamp: number;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string" && reader.result.startsWith("data:")) {
        resolve(reader.result);
      } else {
        reject(new Error("参考图编码为 base64 失败"));
      }
    };
    reader.onerror = () => reject(new Error("读取参考图数据失败"));
    reader.readAsDataURL(blob);
  });
}

async function resolveReferenceImageDataUrl(
  rawUrl: string,
  origRel: string,
  rootDir: string
): Promise<string> {
  const clean = rawUrl.trim();
  if (!clean) return "";
  if (/^data:image\/[^;]+;base64,/i.test(clean)) {
    return clean;
  }

  // 优先走本地 Tauri 直读原图，避免受侧车 HTTP URL 或缩略图参数影响
  if (origRel.trim() && rootDir.trim()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const dataUrl = await invoke<string>("read_data_media_data_url", {
        rootDir,
        zone: "portrait_library",
        relPath: origRel.trim(),
      });
      if (typeof dataUrl === "string" && /^data:image\/[^;]+;base64,/i.test(dataUrl)) {
        return dataUrl;
      }
    } catch {
      // 降级为 HTTP fetch 拉取并转 dataURL
    }
  }

  if (/^(https?:|blob:)/i.test(clean)) {
    const resp = await fetch(clean);
    if (!resp.ok) {
      throw new Error(`拉取参考图失败（HTTP ${resp.status}）`);
    }
    const blob = await resp.blob();
    return blobToDataUrl(blob);
  }

  throw new Error("参考图格式不受支持，请重新从图坊载入或点击「+」重选本地图片");
}

interface StyleItem extends StylePreset {
  zhName?: string;
  enName?: string;
  category?: string;
  thumb?: string;
}

interface LocalStyleRaw {
  id: string;
  name: string;
  tags: string;
  prompt: string;
  category: string;
  thumb: string;
}

interface LocalStylesResponse {
  exists: boolean;
  items: LocalStyleRaw[];
  categories: string[];
}

interface StudioPageProps {
  rootDir: string;
  comfyUrl: string;
  sidecarUrl: string;
  sidecarOnline?: boolean;
  comfyConnected?: boolean;
  consoleStarting?: boolean;
  onStartConsole?: () => void;
  folders: string[];
  transfer: StudioDraftTransfer | null;
  onSaveToGallery: (payload: {
    folderName: string;
    charName: string;
    imageUrl: string;
    chassisTags: string[];
  }) => Promise<boolean> | boolean | void;
}

type SeedMode = "random" | "lock" | "fixed";

export const StudioPage: React.FC<StudioPageProps> = ({
  rootDir,
  comfyUrl,
  sidecarUrl,
  sidecarOnline = false,
  comfyConnected = false,
  consoleStarting = false,
  onStartConsole,
  folders,
  transfer,
  onSaveToGallery,
}) => {
  const [workflowPreset, setWorkflowPreset] = useState<MossWorkflowPresetId>(() => {
    try {
      const saved = localStorage.getItem(STUDIO_WORKFLOW_STORAGE_KEY);
      return saved === "4step" ? "4step" : "2step";
    } catch {
      return "2step";
    }
  });
  const [sizePreset, setSizePreset] = useState("768x1024");
  const [width, setWidth] = useState(768);
  const [height, setHeight] = useState(1024);

  const [seedMode, setSeedMode] = useState<SeedMode>("random");
  const [lastSeed, setLastSeed] = useState(4242);
  const [fixedSeed, setFixedSeed] = useState(4242);

  const [prompt, setPrompt] = useState("");
  const [refImageUrl, setRefImageUrl] = useState<string>("");
  const [refOrigRel, setRefOrigRel] = useState<string>("");
  const [refStrength, setRefStrength] = useState(1.0);
  const [refFidelity, setRefFidelity] = useState(1.0);

  const [activeStyle, setActiveStyle] = useState<StyleItem | null>(null);
  const [styleModalOpen, setStyleModalOpen] = useState(false);
  const [styles, setStyles] = useState<StyleItem[]>(STYLE_PRESETS);
  const [styleCategories, setStyleCategories] = useState<string[]>([]);
  const [styleCategoryFilter, setStyleCategoryFilter] = useState<string>("ALL");
  const [styleSearch, setStyleSearch] = useState<string>("");
  const [styleThumbMap, setStyleThumbMap] = useState<Record<string, string>>({});
  const styleThumbLoadingRef = useRef<Set<string>>(new Set());

  const [chassisTags, setChassisTags] = useState<string[]>([]);
  const [customChassis, setCustomChassis] = useState("");
  const [chassisOpen, setChassisOpen] = useState(false);

  const [loraEnabled, setLoraEnabled] = useState(false);
  const [loras, setLoras] = useState<string[]>([]);
  const [lora1, setLora1] = useState("");
  const [lora1Str, setLora1Str] = useState(0.85);
  const [lora2, setLora2] = useState("");
  const [lora2Str, setLora2Str] = useState(0.85);
  const [refreshingLora, setRefreshingLora] = useState(false);
  const [loraPickerSlot, setLoraPickerSlot] = useState<1 | 2 | null>(null);

  const handleSelectLoraForSlot = (slot: 1 | 2, nextVal: string) => {
    const nextIsSlider = isSliderLora(nextVal);
    if (slot === 1) {
      setLora1(nextVal);
      if (!nextVal) {
        setLora1Str(0.85);
      } else if (nextIsSlider) {
        setLora1Str((prev) => (prev === 0 ? 1.0 : Math.max(-5, Math.min(5, prev))));
      } else {
        setLora1Str((prev) => (prev < 0 || prev > 1.5 ? 0.85 : prev));
      }
    } else {
      setLora2(nextVal);
      if (!nextVal) {
        setLora2Str(0.85);
      } else if (nextIsSlider) {
        setLora2Str((prev) => (prev === 0 ? 1.0 : Math.max(-5, Math.min(5, prev))));
      } else {
        setLora2Str((prev) => (prev < 0 || prev > 1.5 ? 0.85 : prev));
      }
    }
  };

  const [resultUrl, setResultUrl] = useState("");
  const [resultSeed, setResultSeed] = useState<number | null>(null);
  const [recentImages, setRecentImages] = useState<CachedStudioImage[]>([]);
  const [activeRecentId, setActiveRecentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hasGeneratedInSessionRef = useRef(false);
  const [statusNotice, setStatusNotice] = useState<{
    type: "info" | "success" | "error";
    text: string;
  } | null>(null);

  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveFolder, setSaveFolder] = useState(folders[0] || "自定义");
  const [saveNewFolder, setSaveNewFolder] = useState("");
  const [saveCharName, setSaveCharName] = useState("");

  // 立绘模板预设（基础模板与插件端一致 + 支持用户自定义增删）
  const [customTemplates, setCustomTemplates] = useState<PortraitTemplatePreset[]>(() =>
    loadCustomPortraitTemplates()
  );
  const [tplMenuOpen, setTplMenuOpen] = useState(false);
  const [tplCreating, setTplCreating] = useState(false);
  const [tplNewName, setTplNewName] = useState("");
  const [tplNewContent, setTplNewContent] = useState("");
  const tplMenuRef = useRef<HTMLDivElement | null>(null);

  const allPortraitTemplates = [...DEFAULT_PORTRAIT_TEMPLATES, ...customTemplates];

  useEffect(() => {
    if (!tplMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (tplMenuRef.current && !tplMenuRef.current.contains(e.target as Node)) {
        setTplMenuOpen(false);
        setTplCreating(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [tplMenuOpen]);

  const handleCreateCustomTemplate = () => {
    const name = tplNewName.trim();
    const content = tplNewContent.trim();
    if (!name || !content) {
      notify("error", "请填写预设名称和模板内容");
      return;
    }
    const item: PortraitTemplatePreset = {
      id: `custom-${Date.now()}`,
      name,
      content,
      builtin: false,
    };
    const next = [...customTemplates, item];
    setCustomTemplates(next);
    saveCustomPortraitTemplates(next);
    setTplNewName("");
    setTplNewContent("");
    setTplCreating(false);
    notify("success", `已保存立绘模板预设「${name}」`);
  };

  const handleDeleteCustomTemplate = (id: string) => {
    const target = customTemplates.find((t) => t.id === id);
    const next = customTemplates.filter((t) => t.id !== id);
    setCustomTemplates(next);
    saveCustomPortraitTemplates(next);
    if (target) {
      notify("info", `已删除预设「${target.name}」`);
    }
  };

  useEffect(() => {
    if (folders.length === 0) return;
    setSaveFolder((prev) =>
      prev === "__new__" || folders.includes(prev) ? prev : folders[0]
    );
  }, [folders]);

  const refFileInputRef = useRef<HTMLInputElement | null>(null);

  // 加载本地离线画风图鉴（data/styles/styles.json + thumbs/*.webp）
  useEffect(() => {
    if (!rootDir) return;
    let cancelled = false;
    void (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const res = await invoke<LocalStylesResponse>("load_local_styles", {
          rootDir,
        });
        if (cancelled) return;
        if (res.exists && res.items.length > 0) {
          const mapped: StyleItem[] = res.items.map((item) => {
            const rawName = (item.name || "").trim();
            const rawTags = (item.tags || "").trim();
            const hasCjk = /[\u4e00-\u9fff]/.test(rawName);
            const zhName = hasCjk
              ? rawName
              : getStyleZhName(rawName) || getStyleZhName(rawTags);
            const enName = hasCjk
              ? rawTags && rawTags !== rawName
                ? rawTags
                : ""
              : rawTags || rawName;
            return {
              id: item.id,
              name: rawName,
              zhName,
              enName,
              tag: item.prompt || rawTags || rawName,
              category: item.category || "其他",
              thumb: item.thumb || "",
            };
          });
          setStyles(mapped);
          setStyleCategories(res.categories);
        }
      } catch {
        // 浏览器预览模式保留内置 STYLE_PRESETS
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rootDir]);

  const filteredStyles = styles.filter((st) => {
    if (
      styleCategoryFilter !== "ALL" &&
      (st.category || "其他") !== styleCategoryFilter
    ) {
      return false;
    }
    const q = styleSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      st.name.toLowerCase().includes(q) ||
      (st.zhName || "").toLowerCase().includes(q) ||
      (st.enName || "").toLowerCase().includes(q) ||
      st.tag.toLowerCase().includes(q) ||
      (st.category || "").toLowerCase().includes(q)
    );
  });

  // 打开画风库时按当前过滤结果懒加载离线缩略图（不阻塞主线程）
  useEffect(() => {
    if (!styleModalOpen || !rootDir) return;
    const targets = filteredStyles
      .filter((s) => s.thumb && !styleThumbMap[s.thumb] && !styleThumbLoadingRef.current.has(s.thumb))
      .slice(0, 48);
    if (targets.length === 0) return;

    let cancelled = false;
    void (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const batchSize = 6;
        for (let i = 0; i < targets.length; i += batchSize) {
          if (cancelled) break;
          const batch = targets.slice(i, i + batchSize);
          const loaded = await Promise.all(
            batch.map(async (st) => {
              const thumb = st.thumb!;
              styleThumbLoadingRef.current.add(thumb);
              try {
                const url = await invoke<string>("read_data_media_data_url", {
                  rootDir,
                  zone: "styles",
                  relPath: `thumbs/${thumb}`,
                });
                return [thumb, url] as const;
              } catch {
                return null;
              } finally {
                styleThumbLoadingRef.current.delete(thumb);
              }
            })
          );
          if (cancelled) break;
          const updates: Record<string, string> = {};
          for (const pair of loaded) {
            if (pair) updates[pair[0]] = pair[1];
          }
          if (Object.keys(updates).length > 0) {
            setStyleThumbMap((prev) => ({ ...prev, ...updates }));
          }
        }
      } catch {
        // ignore
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleModalOpen, styleCategoryFilter, styleSearch, styles, rootDir]);

  const resolveStyleThumbSrc = (thumb?: string): string => {
    if (!thumb) return "";
    if (styleThumbMap[thumb]) return styleThumbMap[thumb];
    if (sidecarOnline && sidecarUrl) {
      return `${sidecarUrl.replace(/\/+$/, "")}/styles/thumbs/${encodeURIComponent(thumb)}`;
    }
    return "";
  };

  // 启动时从 IndexedDB 恢复最近生成的临时图片（最多 8 张）
  useEffect(() => {
    let cancelled = false;
    void loadRecentStudioImages().then((list) => {
      if (cancelled) return;
      setRecentImages(list);
      if (list.length > 0 && !hasGeneratedInSessionRef.current) {
        const latest = list[0];
        setResultUrl((prev) => prev || latest.dataUrl);
        setResultSeed((prev) => (prev !== null ? prev : latest.seed));
        setActiveRecentId((prev) => prev || latest.id);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 接收来自「图坊 → 生图台二改」传入的参考图与底盘词
  useEffect(() => {
    if (!transfer) return;
    if (transfer.imageUrl) {
      setRefImageUrl(transfer.imageUrl);
      setRefOrigRel(transfer.origRel || "");
    }
    if (transfer.charName) setSaveCharName(transfer.charName);
    if (transfer.folderName) setSaveFolder(transfer.folderName);
    if (transfer.chassisTags) setChassisTags(transfer.chassisTags);
    setStatusNotice({
      type: "info",
      text: `已从图坊载入「${transfer.charName || "角色"}」作为参考图，可直接输入修改描述开始二改`,
    });
  }, [transfer]);

  const notify = (type: "info" | "success" | "error", text: string) => {
    setStatusNotice({ type, text });
  };

  const handleWorkflowPresetChange = (next: MossWorkflowPresetId) => {
    setWorkflowPreset(next);
    try {
      localStorage.setItem(STUDIO_WORKFLOW_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  const handleSizePresetChange = (id: string) => {
    setSizePreset(id);
    const preset = COMFY_SIZE_PRESETS.find((p) => p.id === id);
    if (preset && id !== "custom") {
      setWidth(preset.width);
      setHeight(preset.height);
    }
  };

  const handleRefreshLoras = async (silent = false) => {
    setRefreshingLora(true);
    try {
      let list: string[] = [];

      // 1. 优先走 Rust 原生拉取（绕过 WebView CORS，无需依赖侧车，最稳最快）
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const nativeList = await invoke<string[]>("fetch_comfy_loras", {
          comfyUrl,
        });
        if (Array.isArray(nativeList) && nativeList.length > 0) {
          list = nativeList;
        }
      } catch {
        // 浏览器 dev 预览降级
      }

      // 2. 兜底通过侧车 /comfyui/loras 拉取
      if (list.length === 0 && sidecarUrl) {
        try {
          const res = await fetch(
            `${sidecarUrl.replace(/\/+$/, "")}/comfyui/loras?origin=${encodeURIComponent(
              comfyUrl
            )}`
          );
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data?.loras)) list = data.loras;
          }
        } catch {
          // 降级直连 ComfyUI
        }
      }

      // 3. 浏览器预览最后兜底直连 ComfyUI
      if (list.length === 0 && comfyUrl) {
        try {
          const res = await fetch(
            `${comfyUrl.replace(/\/+$/, "")}/object_info/LoraLoaderModelOnly`
          );
          if (res.ok) {
            const data = await res.json();
            const entry = data?.LoraLoaderModelOnly?.input?.required?.lora_name;
            if (Array.isArray(entry) && Array.isArray(entry[0])) {
              list = entry[0].map(String);
            } else if (
              Array.isArray(entry) &&
              entry[1] &&
              Array.isArray(entry[1].options)
            ) {
              list = entry[1].options.map(String);
            }
          }
        } catch {
          // ignore
        }
      }

      setLoras(list);
      if (!silent) {
        notify(
          list.length > 0 ? "success" : "info",
          list.length > 0
            ? `已同步 ${list.length} 个 LoRA 模型`
            : "未获取到 LoRA 列表（请确认 ComfyUI 已启动且 models/loras 目录内有模型）"
        );
      }
    } catch {
      if (!silent) {
        notify("error", "同步 LoRA 失败：无法连接 ComfyUI");
      }
    } finally {
      setRefreshingLora(false);
    }
  };

  // 开启 LoRA 或 ComfyUI 刚连上时自动拉取 LoRA 列表
  useEffect(() => {
    if (loraEnabled && loras.length === 0 && !refreshingLora) {
      void handleRefreshLoras(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loraEnabled, comfyConnected, comfyUrl]);

  const handleRefFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setRefImageUrl(reader.result);
        setRefOrigRel("");
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const toggleChassis = (tag: string) => {
    setChassisTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const addCustomChassisTag = () => {
    const clean = customChassis.trim();
    if (!clean) return;
    if (!chassisTags.includes(clean)) {
      setChassisTags((prev) => [...prev, clean]);
    }
    setCustomChassis("");
  };

  const handleGenerate = async () => {
    if (busy) return;
    if (!sidecarOnline) {
      notify(
        "error",
        "请先开启控制台底座（点击上方「启动控制台」或去总览页点「启动服务」），才能连接 ComfyUI 生图"
      );
      return;
    }
    if (!comfyConnected) {
      notify(
        "error",
        "尚未检测到本地 ComfyUI（默认 :8188），请先打开 ComfyUI 后再试"
      );
      return;
    }
    const rawPrompt = prompt.trim();
    if (!rawPrompt) {
      notify("error", "请先输入生图提示词");
      return;
    }

    const w = alignDim16(width, 768);
    const h = alignDim16(height, 1024);
    setWidth(w);
    setHeight(h);

    const seed =
      seedMode === "fixed"
        ? Math.max(0, Math.floor(fixedSeed || 4242))
        : seedMode === "lock"
        ? lastSeed
        : Math.floor(Math.random() * 900000000000) + 100000;

    setLastSeed(seed);

    const promptParts: string[] = [];
    if (activeStyle?.tag) promptParts.push(activeStyle.tag);
    if (chassisTags.length > 0) promptParts.push(`角色特征：${chassisTags.join("、")}`);
    promptParts.push(rawPrompt);
    const finalPrompt = promptParts.join("。");

    const activeWorkflow = getMossWorkflowPreset(workflowPreset);
    const workflow = buildDefaultMossWorkflow({
      prompt: finalPrompt,
      width: w,
      height: h,
      seed,
      workflowPreset: activeWorkflow.id,
      strength: refStrength,
      fidelity: refFidelity,
      hasReference: Boolean(refImageUrl),
      extraLora: loraEnabled ? lora1 : "",
      loraStrength: lora1Str,
      extraLora2: loraEnabled && lora1 ? lora2 : "",
      loraStrength2: lora2Str,
    });

    setBusy(true);
    notify("info", `正在请求本地侧车切换显存并调用 ComfyUI（${activeWorkflow.shortLabel}）...`);

    try {
      const [refDataUrl, comfyLists] = await Promise.all([
        refImageUrl
          ? resolveReferenceImageDataUrl(refImageUrl, refOrigRel, rootDir)
          : Promise.resolve(""),
        fetchComfyModelLists(comfyUrl),
      ]);
      reconcileWorkflowModelsWithComfy(workflow, comfyLists);
      const res = await fetch(`${sidecarUrl.replace(/\/+$/, "")}/comfyui/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          comfyui_origin: comfyUrl,
          workflow,
          reference_image_b64: refDataUrl,
          free_after: true,
        }),
      });
      if (!res.ok) {
        const rawErr = await res.text().catch(() => `HTTP ${res.status}`);
        let parsedDetail = rawErr;
        try {
          const j = JSON.parse(rawErr);
          if (typeof j?.detail === "string" && j.detail.trim()) {
            parsedDetail = j.detail.trim();
          }
        } catch {
          // keep rawErr
        }
        throw new Error(parsedDetail);
      }
      const data = await res.json();
      if (!data?.image_b64) {
        throw new Error("返回结果缺少 image_b64");
      }
      const dataUrl = `data:${data.mime || "image/png"};base64,${data.image_b64}`;
      const cacheItem: CachedStudioImage = {
        id: `${Date.now()}-${seed}`,
        dataUrl,
        seed,
        width: w,
        height: h,
        workflowPreset: activeWorkflow.id,
        prompt: rawPrompt,
        createdAt: Date.now(),
      };
      hasGeneratedInSessionRef.current = true;
      setResultUrl(dataUrl);
      setResultSeed(seed);
      setActiveRecentId(cacheItem.id);
      void saveRecentStudioImage(cacheItem).then((updated) => {
        setRecentImages(updated);
      });
      notify("success", `生成完成（${activeWorkflow.label} · Seed ${seed} · ${w}×${h}）`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const friendly =
        msg === "Failed to fetch"
          ? "无法连接到本地控制台底座，请先确认已在「总览」启动服务，且 ComfyUI 正在运行"
          : msg;
      notify("error", `生图未完成：${friendly}`);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmSave = async () => {
    const folder =
      saveFolder === "__new__"
        ? saveNewFolder.trim() || "自定义"
        : saveFolder || "自定义";
    const charName = saveCharName.trim();
    if (!charName || !resultUrl) return;

    const ok = await onSaveToGallery({
      folderName: folder,
      charName,
      imageUrl: resultUrl,
      chassisTags,
    });
    if (ok === false) {
      setSaveModalOpen(false);
      notify("error", "存入图坊失败：请先在「总览」启动侧车网关 (:7881) 后重试");
      return;
    }
    setSaveModalOpen(false);
    setSaveNewFolder("");
    notify("success", `已存入图坊「${folder} / ${charName}」`);
  };

  const handleDownloadResult = () => {
    if (!resultUrl) return;
    const a = document.createElement("a");
    a.href = resultUrl;
    a.download = `moondock-${resultSeed || Date.now()}.png`;
    a.click();
  };

  return (
    <div className="space-y-4">
      {/* 顶部栏：标题 + 工作流切换 + 分辨率 + 种子模式 + 刷新 LoRA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
            生图台
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex items-center bg-[#141417] p-0.5 rounded-md border border-white/[0.07]"
            title="MOSS 采样工作流"
          >
            {MOSS_WORKFLOW_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleWorkflowPresetChange(preset.id)}
                className={cn(
                  "px-2.5 py-1 rounded text-[11px] font-mono transition-colors",
                  workflowPreset === preset.id
                    ? "bg-white/[0.12] text-zinc-50 font-medium"
                    : "text-zinc-400 hover:text-zinc-200"
                )}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <span className="px-2.5 py-1 rounded-md bg-[#141417] border border-white/[0.07] font-mono text-[11px] text-zinc-300">
            {width}×{height}
          </span>

          <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#141417] border border-white/[0.07]">
            <select
              value={seedMode}
              onChange={(e) => setSeedMode(e.target.value as SeedMode)}
              className="bg-transparent text-[11px] text-zinc-200 focus:outline-none"
            >
              <option value="random" className="bg-[#141417]">
                随机种子
              </option>
              <option value="lock" className="bg-[#141417]">
                锁定
              </option>
              <option value="fixed" className="bg-[#141417]">
                固定
              </option>
            </select>
            {seedMode === "lock" && (
              <span className="font-mono text-[11px] text-zinc-400 pl-1 border-l border-white/[0.08]">
                {lastSeed}
              </span>
            )}
            {seedMode === "fixed" && (
              <input
                type="number"
                value={fixedSeed}
                onChange={(e) => setFixedSeed(Number(e.target.value))}
                className="w-24 bg-[#09090B] px-1.5 py-0.5 rounded font-mono text-[11px] text-zinc-200 focus:outline-none"
              />
            )}
          </div>

          <button
            type="button"
            disabled={refreshingLora}
            onClick={() => void handleRefreshLoras()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#141417] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors"
          >
            <RefreshCw
              className={cn("w-3.5 h-3.5", refreshingLora && "animate-spin")}
            />
            刷新 LoRA
          </button>
        </div>
      </div>

      {!sidecarOnline && (
        <div className="px-3.5 py-2.5 rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-200 text-[12px] flex flex-wrap items-center justify-between gap-2">
          <span>
            控制台底座未启动：必须先启动控制台底座，才能连接 ComfyUI 进行生图。
          </span>
          {onStartConsole && (
            <button
              type="button"
              disabled={consoleStarting}
              onClick={onStartConsole}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-60 text-[11.5px] font-medium transition-colors shrink-0"
            >
              {consoleStarting ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Play className="w-3 h-3 fill-current" />
              )}
              {consoleStarting ? "启动中..." : "启动控制台"}
            </button>
          )}
        </div>
      )}

      {statusNotice && (
        <div
          className={cn(
            "px-3.5 py-2 rounded-lg border text-[12px] flex items-center justify-between gap-2",
            statusNotice.type === "error"
              ? "bg-rose-500/10 border-rose-500/25 text-rose-300"
              : statusNotice.type === "success"
              ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
              : "bg-[#141417] border-white/[0.08] text-zinc-300"
          )}
        >
          <span>{statusNotice.text}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-current opacity-70 hover:opacity-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 双栏工作台布局 */}
      <div className="grid grid-cols-12 gap-4 items-start">
        {/* 左栏：预览舞台 + 尺寸与入库 */}
        <section className="col-span-12 lg:col-span-5 rounded-xl bg-[#141417] border border-white/[0.07] p-4 space-y-3.5">
          <div className="aspect-[3/4] w-full rounded-lg bg-[#09090B] border border-white/[0.06] relative overflow-hidden flex items-center justify-center">
            {resultUrl ? (
              <>
                <img
                  src={resultUrl}
                  alt=""
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full object-cover blur-2xl opacity-25 scale-110"
                />
                <img
                  src={resultUrl}
                  alt="生图预览"
                  className="relative z-10 w-full h-full object-contain"
                />
                {resultSeed !== null && (
                  <span className="absolute bottom-2.5 left-2.5 z-20 px-2 py-0.5 rounded bg-[#09090B]/80 border border-white/[0.1] font-mono text-[10px] text-zinc-300">
                    Seed {resultSeed}
                  </span>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center text-center px-6 text-zinc-500 gap-2.5">
                <Camera className="w-7 h-7 text-zinc-600" />
                <div className="text-[12px] text-zinc-400">
                  输入提示词点击开始生图
                </div>
                <div className="text-[11px] text-zinc-600">
                  支持一键存入图坊或下载原图
                </div>
              </div>
            )}
          </div>

          {/* 尺寸选择 */}
          <div className="space-y-2">
            <select
              value={sizePreset}
              onChange={(e) => handleSizePresetChange(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
            >
              {COMFY_SIZE_PRESETS.map((p) => (
                <option key={p.id} value={p.id} className="bg-[#141417]">
                  {p.label}
                </option>
              ))}
            </select>

            {sizePreset === "custom" && (
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step={16}
                  min={256}
                  max={2048}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                  onBlur={() => setWidth((w) => alignDim16(w, 768))}
                  className="flex-1 px-2.5 py-1 rounded bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none"
                  placeholder="宽"
                />
                <span className="text-zinc-500 text-[12px]">×</span>
                <input
                  type="number"
                  step={16}
                  min={256}
                  max={2048}
                  value={height}
                  onChange={(e) => setHeight(Number(e.target.value))}
                  onBlur={() => setHeight((h) => alignDim16(h, 1024))}
                  className="flex-1 px-2.5 py-1 rounded bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none"
                  placeholder="高"
                />
              </div>
            )}
          </div>

          {/* 存入图坊 / 下载 */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              disabled={!resultUrl}
              onClick={() => setSaveModalOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] disabled:opacity-40 text-[12px] text-zinc-100 transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              存进图坊
            </button>
            <button
              type="button"
              disabled={!resultUrl}
              onClick={handleDownloadResult}
              className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] disabled:opacity-40 border border-white/[0.07] text-[12px] text-zinc-300 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              保存原图
            </button>
          </div>

          {/* 最近临时图缓存条（IndexedDB 持久化，重启保留） */}
          {recentImages.length > 0 && (
            <div className="pt-3 border-t border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-400">
                  最近临时图{" "}
                  <span className="font-mono text-zinc-500">
                    {recentImages.length}/{MAX_RECENT_IMAGES}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setRecentImages([]);
                    setActiveRecentId(null);
                    setResultUrl("");
                    setResultSeed(null);
                    void clearRecentStudioImages();
                  }}
                  className="text-zinc-500 hover:text-zinc-300 transition-colors"
                >
                  清空
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {recentImages.map((item) => {
                  const isActive = item.id === activeRecentId || resultUrl === item.dataUrl;
                  return (
                    <div
                      key={item.id}
                      onClick={() => {
                        setActiveRecentId(item.id);
                        setResultUrl(item.dataUrl);
                        setResultSeed(item.seed);
                      }}
                      title={`${item.workflowPreset === "4step" ? "4步" : "2步"} · ${item.width}×${item.height} · Seed ${item.seed}\n${item.prompt}`}
                      className={cn(
                        "group relative aspect-[3/4] rounded-md overflow-hidden border bg-[#09090B] cursor-pointer transition-colors",
                        isActive
                          ? "border-white/60 ring-1 ring-white/25"
                          : "border-white/[0.08] hover:border-white/30"
                      )}
                    >
                      <img
                        src={item.dataUrl}
                        alt={`Seed ${item.seed}`}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        title="移除此临时图"
                        onClick={(e) => {
                          e.stopPropagation();
                          void deleteRecentStudioImage(item.id).then((updated) => {
                            setRecentImages(updated);
                            if (activeRecentId === item.id || resultUrl === item.dataUrl) {
                              if (updated.length > 0) {
                                setActiveRecentId(updated[0].id);
                                setResultUrl(updated[0].dataUrl);
                                setResultSeed(updated[0].seed);
                              } else {
                                setActiveRecentId(null);
                                setResultUrl("");
                                setResultSeed(null);
                              }
                            }
                          });
                        }}
                        data-keep-dark="true"
                        className="absolute top-1 right-1 w-4 h-4 rounded-full bg-black/75 text-zinc-200 flex items-center justify-center opacity-0 group-hover:opacity-100 hover:bg-rose-500/90 transition-opacity"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* 右栏：提示词 + 参考图 + 画风 + 底盘语料 + LoRA */}
        <section className="col-span-12 lg:col-span-7 space-y-4">
          {/* 提示词卡片 */}
          <div className="rounded-xl bg-[#141417] border border-white/[0.07] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-zinc-200">
                生图提示词
              </span>
              <div ref={tplMenuRef} className="relative flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPrompt(PORTRAIT_PROMPT_TEMPLATE)}
                  title={`一键填入基础立绘模板：${PORTRAIT_PROMPT_TEMPLATE}`}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.09] text-[11px] text-zinc-300 transition-colors"
                >
                  <Sparkles className="w-3 h-3" />
                  基础立绘模板
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTplMenuOpen((v) => !v);
                    setTplCreating(false);
                  }}
                  title="选择或自定义立绘模板预设"
                  className={cn(
                    "inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] transition-colors",
                    tplMenuOpen
                      ? "bg-white/[0.11] border-white/[0.2] text-zinc-100"
                      : "bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-zinc-300"
                  )}
                >
                  <span>预设</span>
                  {customTemplates.length > 0 && (
                    <span className="font-mono text-[10px] text-zinc-400">
                      {allPortraitTemplates.length}
                    </span>
                  )}
                  <ChevronDown
                    className={cn(
                      "w-3 h-3 transition-transform",
                      tplMenuOpen && "rotate-180"
                    )}
                  />
                </button>

                {tplMenuOpen && (
                  <div className="absolute right-0 top-full mt-1.5 z-40 w-[300px] rounded-xl bg-[#18181B] border border-white/[0.12] shadow-2xl p-2 space-y-1.5">
                    <div className="max-h-[220px] overflow-y-auto space-y-1">
                      {allPortraitTemplates.map((tpl) => (
                        <div
                          key={tpl.id}
                          className="group flex items-start justify-between gap-2 rounded-lg px-2.5 py-2 hover:bg-white/[0.06] transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setPrompt(tpl.content);
                              setTplMenuOpen(false);
                            }}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="text-[12px] font-medium text-zinc-100 truncate">
                                {tpl.name}
                              </span>
                              {tpl.builtin && (
                                <span className="px-1.5 py-0.2 rounded bg-white/[0.07] text-[10px] text-zinc-400 shrink-0">
                                  默认
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                              {tpl.content}
                            </div>
                          </button>
                          {!tpl.builtin && (
                            <button
                              type="button"
                              title="删除此预设"
                              onClick={() => handleDeleteCustomTemplate(tpl.id)}
                              className="p-1 rounded text-zinc-500 hover:text-rose-400 hover:bg-white/[0.06] opacity-70 group-hover:opacity-100 transition-colors shrink-0"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="pt-1.5 border-t border-white/[0.07]">
                      {!tplCreating ? (
                        <button
                          type="button"
                          onClick={() => {
                            setTplNewName("");
                            setTplNewContent(prompt.trim() || PORTRAIT_PROMPT_TEMPLATE);
                            setTplCreating(true);
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11.5px] text-zinc-200 transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          添加自定义预设
                        </button>
                      ) : (
                        <div className="space-y-2 p-1">
                          <input
                            type="text"
                            value={tplNewName}
                            onChange={(e) => setTplNewName(e.target.value)}
                            placeholder="预设名称（如：古风半身立绘）"
                            className="w-full rounded-md bg-[#09090B] border border-white/[0.1] px-2.5 py-1.5 text-[12px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/25 select-text"
                          />
                          <textarea
                            rows={3}
                            value={tplNewContent}
                            onChange={(e) => setTplNewContent(e.target.value)}
                            placeholder="输入模板提示词内容..."
                            className="w-full rounded-md bg-[#09090B] border border-white/[0.1] px-2.5 py-1.5 text-[11.5px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/25 resize-none select-text"
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setTplCreating(false)}
                              className="px-2.5 py-1 rounded-md text-[11px] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05] transition-colors"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={handleCreateCustomTemplate}
                              className="px-2.5 py-1 rounded-md bg-zinc-50 hover:bg-zinc-200 text-[11px] font-medium text-zinc-950 transition-colors"
                            >
                              保存预设
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <textarea
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="输入画面、外貌、服装、站姿与光影描述..."
              className="w-full rounded-lg bg-[#09090B] border border-white/[0.08] p-3 text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/25 resize-y select-text"
            />

            {/* 操作行：LoRA 开关 + 开始生图 + 参考图槽 */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setLoraEnabled((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-[12px] transition-colors shrink-0",
                  loraEnabled
                    ? "bg-white/[0.1] border-white/[0.22] text-zinc-50"
                    : "bg-[#09090B] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                )}
              >
                <span
                  className={cn(
                    "w-1.5 h-1.5 rounded-full",
                    loraEnabled ? "bg-emerald-400" : "bg-zinc-600"
                  )}
                />
                LoRA
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGenerate()}
                className="flex-1 inline-flex items-center justify-center gap-2 py-2 rounded-lg bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-60 text-[13px] font-medium transition-colors"
              >
                {busy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                {busy ? "显存切换并生图中..." : "开始生图"}
              </button>

              {/* 参考图槽位 */}
              <div className="shrink-0">
                <input
                  ref={refFileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleRefFileChange}
                  className="hidden"
                />
                {refImageUrl ? (
                  <div className="relative w-10 h-10 rounded-lg overflow-hidden border border-white/[0.18] bg-[#09090B]">
                    <img
                      src={refImageUrl}
                      alt="参考图"
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setRefImageUrl("");
                        setRefOrigRel("");
                      }}
                      title="清除参考图"
                      data-keep-dark="true"
                      className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-black/80 text-zinc-200 flex items-center justify-center hover:bg-rose-500"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => refFileInputRef.current?.click()}
                    title="添加参考图（SnapRef 角色锁脸）"
                    className="w-10 h-10 rounded-lg border border-dashed border-white/[0.18] hover:border-white/[0.35] bg-[#09090B] flex items-center justify-center text-zinc-400 hover:text-zinc-100 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* 有参考图时展示参考强度 + 保真度滑块 */}
            {refImageUrl && (
              <div className="grid grid-cols-2 gap-4 pt-3 border-t border-white/[0.06]">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">参考强度</span>
                    <span className="font-mono text-zinc-200">
                      {refStrength.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={refStrength}
                    onChange={(e) => setRefStrength(Number(e.target.value))}
                    className="w-full h-1.5 bg-zinc-800 rounded-lg cursor-pointer"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">保真度 (fidelity)</span>
                    <span className="font-mono text-zinc-200">
                      {refFidelity.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={refFidelity}
                    onChange={(e) => setRefFidelity(Number(e.target.value))}
                    className="w-full h-1.5 bg-zinc-800 rounded-lg cursor-pointer"
                  />
                </div>
              </div>
            )}
          </div>

          {/* 画风标签 + 角色底盘语料库 + LoRA 控制卡 */}
          <div className="rounded-xl bg-[#141417] border border-white/[0.07] p-4 space-y-4">
            {/* 画风标签 */}
            <div className="space-y-1.5">
              <div className="text-[11px] text-zinc-400">
                画风标签（自动置入提示词最前）
              </div>
              <div className="flex items-center gap-2">
                <div className="flex-1 px-2.5 py-1.5 rounded-md bg-[#09090B] border border-white/[0.07] text-[12px] flex items-center gap-2 min-w-0">
                  {activeStyle?.thumb && resolveStyleThumbSrc(activeStyle.thumb) && (
                    <img
                      src={resolveStyleThumbSrc(activeStyle.thumb)}
                      alt={activeStyle.name}
                      className="w-5 h-5 rounded object-cover shrink-0 border border-white/10"
                    />
                  )}
                  {activeStyle ? (
                    <span className="text-zinc-100 truncate">
                      {activeStyle.zhName && activeStyle.enName
                        ? `${activeStyle.zhName} · ${activeStyle.enName}`
                        : activeStyle.zhName || activeStyle.name}
                    </span>
                  ) : (
                    <span className="text-zinc-500 truncate">默认（未指定画风标签）</span>
                  )}
                </div>
                {activeStyle && (
                  <button
                    type="button"
                    onClick={() => setActiveStyle(null)}
                    title="清除画风"
                    className="p-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStyleModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[12px] text-zinc-200 transition-colors shrink-0"
                >
                  <Palette className="w-3.5 h-3.5" />
                  画风库
                </button>
              </div>
            </div>

            {/* 角色底盘语料库（默认半展开渐隐 + 底部居中展开按钮，避免被忽略） */}
            <div className="pt-3 border-t border-white/[0.06] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-zinc-200">
                  <span>角色底盘语料库</span>
                  <InfoHint
                    align="left"
                    text={
                      "用于锁定角色的基础体型、年龄段与种族特征，提升参考图生图的一致性。\n例如参考图是「兽人孩童」角色，勾选对应底盘词可避免生图时出现体型成人化、年龄跑偏或兽耳/种族特征丢失等问题。"
                    }
                  />
                </div>
                {chassisTags.length > 0 && (
                  <span className="text-[11px] font-mono text-zinc-400">
                    已选 {chassisTags.length}
                  </span>
                )}
              </div>

              {chassisTags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {chassisTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleChassis(tag)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-950 text-[11px] font-medium"
                    >
                      {tag}
                      <X className="w-3 h-3" />
                    </button>
                  ))}
                </div>
              )}

              <div className="relative rounded-lg bg-[#09090B] border border-white/[0.06] overflow-hidden">
                <div
                  className={cn(
                    "p-3 space-y-2.5 transition-all",
                    !chassisOpen && "max-h-[122px] overflow-hidden pb-9"
                  )}
                  style={
                    !chassisOpen
                      ? {
                          WebkitMaskImage:
                            "linear-gradient(to bottom, #000 0%, #000 48%, rgba(0,0,0,0.22) 78%, transparent 100%)",
                          maskImage:
                            "linear-gradient(to bottom, #000 0%, #000 48%, rgba(0,0,0,0.22) 78%, transparent 100%)",
                        }
                      : undefined
                  }
                >
                  {CHASSIS_CORPUS_GROUPS.map((g) => (
                    <div key={g.id} className="space-y-1">
                      <div className="text-[10px] text-zinc-500">{g.label}</div>
                      <div className="flex flex-wrap gap-1">
                        {g.tags.map((tag) => {
                          const active = chassisTags.includes(tag);
                          return (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => toggleChassis(tag)}
                              className={cn(
                                "px-2 py-0.5 rounded text-[11px] border transition-colors",
                                active
                                  ? "bg-white/[0.15] border-white/[0.3] text-zinc-50"
                                  : "bg-transparent border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                              )}
                            >
                              {tag}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  {chassisOpen && (
                    <div className="flex items-center gap-1.5 pt-1">
                      <input
                        type="text"
                        value={customChassis}
                        onChange={(e) => setCustomChassis(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") addCustomChassisTag();
                        }}
                        placeholder="添加底盘词（如：九尾狐、二头身、透明幽灵）"
                        className="flex-1 px-2.5 py-1 rounded bg-[#141417] border border-white/[0.08] text-[11px] text-zinc-200 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={addCustomChassisTag}
                        className="px-2.5 py-1 rounded bg-white/[0.07] hover:bg-white/[0.12] text-[11px] text-zinc-200"
                      >
                        + 添加
                      </button>
                    </div>
                  )}
                </div>

                {!chassisOpen ? (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 pb-2 pt-4 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setChassisOpen(true)}
                      className="pointer-events-auto inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#18181B]/95 hover:bg-[#222228] border border-white/[0.12] text-[11px] text-zinc-300 hover:text-zinc-100 shadow-md transition-colors cursor-pointer"
                    >
                      <span>展开全部</span>
                      <ChevronDown className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <div className="pb-2.5 pt-0.5 flex justify-center border-t border-white/[0.04]">
                    <button
                      type="button"
                      onClick={() => setChassisOpen(false)}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                    >
                      <span>收起</span>
                      <ChevronDown className="w-3 h-3 rotate-180" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* 额外 LoRA 1 & 2（真目录分组选择器 + 滑块 LoRA 自动解锁 -5~5 双向滑条） */}
            {loraEnabled && (() => {
              const renderLoraSlot = (
                slot: 1 | 2,
                value: string,
                strength: number,
                setStrength: (v: number) => void
              ) => {
                const parsed = value ? parseLoraPath(value) : null;
                const sliderMode = isSliderLora(value);
                const formattedVal = sliderMode
                  ? `${strength > 0 ? "+" : ""}${strength.toFixed(1)}`
                  : strength.toFixed(2);

                return (
                  <div className="grid grid-cols-12 gap-3 items-end">
                    <div className="col-span-7 space-y-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[11px] text-zinc-400 flex items-center gap-1.5">
                          <span>LoRA {slot}</span>
                          {slot === 1 && loras.length > 0 && (
                            <span className="font-mono text-[10px] text-zinc-500">
                              ({loras.length})
                            </span>
                          )}
                          {sliderMode && (
                            <span className="px-1.5 py-0.2 rounded bg-sky-500/15 border border-sky-400/25 font-mono text-[9.5px] text-sky-300">
                              滑块 -5~5
                            </span>
                          )}
                        </label>
                        {slot === 1 && (
                          <button
                            type="button"
                            disabled={refreshingLora}
                            onClick={() => void handleRefreshLoras(false)}
                            className="inline-flex items-center gap-1 text-[10.5px] text-zinc-400 hover:text-zinc-200 transition-colors disabled:opacity-50"
                          >
                            <RefreshCw
                              className={cn(
                                "w-3 h-3",
                                refreshingLora && "animate-spin"
                              )}
                            />
                            <span>
                              {refreshingLora
                                ? "同步中..."
                                : loras.length === 0
                                ? "重新获取"
                                : "刷新"}
                            </span>
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setLoraPickerSlot(slot)}
                          title={parsed ? parsed.norm : `点击选择 LoRA ${slot}`}
                          className={cn(
                            "flex-1 min-w-0 h-[34px] px-2.5 rounded-md bg-[#09090B] border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer",
                            parsed
                              ? "border-white/[0.14] hover:border-white/[0.26] text-zinc-100"
                              : "border-white/[0.08] hover:border-white/[0.18] text-zinc-400"
                          )}
                        >
                          <span className="min-w-0 flex-1 flex items-center gap-1.5">
                            {parsed ? (
                              <>
                                <span className="text-[12px] truncate">
                                  {parsed.displayName}
                                </span>
                                {parsed.dirPath && (
                                  <span className="text-[10px] font-mono text-zinc-500 truncate max-w-[90px] shrink-0">
                                    {parsed.dirPath}
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="text-[12px] truncate">
                                {refreshingLora
                                  ? "正在获取 LoRA 列表..."
                                  : loras.length === 0
                                  ? "未获取到 LoRA（点击刷新）"
                                  : `选择 LoRA ${slot}...`}
                              </span>
                            )}
                          </span>
                          <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        </button>

                        {value && (
                          <button
                            type="button"
                            onClick={() => handleSelectLoraForSlot(slot, "")}
                            title={`清除 LoRA ${slot}`}
                            className="h-[34px] w-[30px] rounded-md bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-400 hover:text-zinc-100 flex items-center justify-center shrink-0 transition-colors"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="col-span-5 space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-zinc-400">强度</span>
                        {sliderMode ? (
                          <button
                            type="button"
                            onClick={() => setStrength(0)}
                            title="点击或双击滑条一键归零"
                            className={cn(
                              "font-mono px-1 rounded hover:bg-white/[0.08] transition-colors cursor-pointer",
                              strength > 0
                                ? "text-emerald-300"
                                : strength < 0
                                ? "text-sky-300"
                                : "text-zinc-400"
                            )}
                          >
                            {formattedVal}
                          </button>
                        ) : (
                          <span className="font-mono text-zinc-200">
                            {formattedVal}
                          </span>
                        )}
                      </div>
                      <div className="relative flex items-center h-[22px]">
                        {sliderMode && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[1.5px] h-3 rounded-full bg-white/30"
                          />
                        )}
                        <input
                          type="range"
                          min={sliderMode ? -5 : 0}
                          max={sliderMode ? 5 : 1.5}
                          step={sliderMode ? 0.1 : 0.05}
                          value={strength}
                          onDoubleClick={() => {
                            if (sliderMode) setStrength(0);
                          }}
                          title={sliderMode ? "双向滑块（-5.0 ~ +5.0），双击归零" : "LoRA 强度（0 ~ 1.5）"}
                          onChange={(e) => setStrength(Number(e.target.value))}
                          className="relative z-10 w-full h-1.5 bg-zinc-800 rounded-lg cursor-pointer"
                        />
                      </div>
                    </div>
                  </div>
                );
              };

              return (
                <div className="pt-3 border-t border-white/[0.06] space-y-3">
                  {renderLoraSlot(1, lora1, lora1Str, setLora1Str)}
                  {lora1 && renderLoraSlot(2, lora2, lora2Str, setLora2Str)}
                </div>
              );
            })()}
          </div>
        </section>
      </div>

      {/* LoRA 目录分组选择器弹窗 */}
      <LoraPickerModal
        open={loraPickerSlot !== null}
        slotLabel={loraPickerSlot === 2 ? "LoRA 2" : "LoRA 1"}
        selectedValue={loraPickerSlot === 2 ? lora2 : lora1}
        loras={loras}
        refreshing={refreshingLora}
        onSelect={(val) => {
          if (loraPickerSlot === 1 || loraPickerSlot === 2) {
            handleSelectLoraForSlot(loraPickerSlot, val);
          }
        }}
        onRefresh={() => void handleRefreshLoras(false)}
        onClose={() => setLoraPickerSlot(null)}
      />

      {/* 画风库弹窗 */}
      {styleModalOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setStyleModalOpen(false)}
        >
          <div
            className="w-full max-w-3xl max-h-[84vh] rounded-xl bg-[#141417] border border-white/[0.1] p-5 flex flex-col gap-3.5 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h3 className="text-[14px] font-semibold text-zinc-100">画风库</h3>
                <span className="font-mono text-[11px] text-zinc-500">
                  {filteredStyles.length} / {styles.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setStyleModalOpen(false)}
                className="p-1 text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 搜索 + 分类筛选 */}
            <div className="space-y-2">
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.08] focus-within:border-white/25">
                <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                <input
                  type="text"
                  value={styleSearch}
                  onChange={(e) => setStyleSearch(e.target.value)}
                  placeholder="搜索画风名称或关键词..."
                  className="flex-1 bg-transparent text-[12px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                />
                {styleSearch && (
                  <button
                    type="button"
                    onClick={() => setStyleSearch("")}
                    className="text-zinc-500 hover:text-zinc-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {styleCategories.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setStyleCategoryFilter("ALL")}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-[11px] transition-colors",
                      styleCategoryFilter === "ALL"
                        ? "bg-white/[0.12] text-zinc-50 font-medium"
                        : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
                    )}
                  >
                    全部
                  </button>
                  {styleCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setStyleCategoryFilter(cat)}
                      className={cn(
                        "px-2.5 py-1 rounded-md text-[11px] transition-colors",
                        styleCategoryFilter === cat
                          ? "bg-white/[0.12] text-zinc-50 font-medium"
                          : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
                      )}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto pr-1">
              {filteredStyles.length === 0 ? (
                <div className="py-12 text-center text-[12px] text-zinc-500">
                  未找到匹配的画风
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                  {filteredStyles.map((st) => {
                    const thumbSrc = resolveStyleThumbSrc(st.thumb);
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          setActiveStyle(st);
                          setStyleModalOpen(false);
                        }}
                        className={cn(
                          "group rounded-lg text-left border overflow-hidden transition-colors flex flex-col",
                          activeStyle?.id === st.id
                            ? "bg-white/[0.1] border-white/[0.32] ring-1 ring-white/20"
                            : "bg-[#0D0D0F] border-white/[0.07] hover:border-white/[0.2]"
                        )}
                      >
                        <div className="aspect-[3/4] w-full bg-[#09090B] relative overflow-hidden flex items-center justify-center">
                          {thumbSrc ? (
                            <img
                              src={thumbSrc}
                              alt={st.zhName ? `${st.zhName} (${st.name})` : st.name}
                              loading="lazy"
                              className="w-full h-full object-contain group-hover:scale-[1.03] transition-transform duration-200"
                            />
                          ) : (
                            <Palette className="w-5 h-5 text-zinc-700" />
                          )}
                          {st.category && (
                            <span
                              data-keep-dark="true"
                              className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[9px] text-zinc-200"
                            >
                              {st.category}
                            </span>
                          )}
                        </div>
                        <div className="p-2 min-w-0">
                          <div className="text-[12px] font-medium text-zinc-100 truncate">
                            {st.zhName || st.name}
                          </div>
                          <div className="text-[10px] text-zinc-400 mt-0.5 truncate">
                            {st.enName || st.tag}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 存入图坊弹窗 */}
      {saveModalOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setSaveModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-[#141417] border border-white/[0.1] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-zinc-100">
                存入图坊立绘库
              </h3>
              <button
                type="button"
                onClick={() => setSaveModalOpen(false)}
                className="p-1 text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">存入分类</label>
                <select
                  value={saveFolder}
                  onChange={(e) => setSaveFolder(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none"
                >
                  {folders.map((f) => (
                    <option key={f} value={f} className="bg-[#141417]">
                      {f}
                    </option>
                  ))}
                  <option value="__new__" className="bg-[#141417]">
                    + 新建分类...
                  </option>
                </select>
                {saveFolder === "__new__" && (
                  <input
                    type="text"
                    value={saveNewFolder}
                    onChange={(e) => setSaveNewFolder(e.target.value)}
                    placeholder="输入新分类名称"
                    className="w-full mt-1.5 px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none"
                  />
                )}
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">角色名称</label>
                <input
                  type="text"
                  value={saveCharName}
                  onChange={(e) => setSaveCharName(e.target.value)}
                  placeholder="输入角色名称..."
                  className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={!saveCharName.trim()}
              onClick={handleConfirmSave}
              className="w-full py-2 rounded-lg bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-40 text-[12px] font-medium transition-colors"
            >
              确认存入图坊
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
