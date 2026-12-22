import React, { useEffect, useRef, useState } from "react";
import {
  Search,
  Plus,
  Play,
  Square,
  Pencil,
  Trash2,
  RefreshCw,
  X,
  Volume2,
  Music2,
  AlertCircle,
  CheckCircle2,
  Upload,
  Sparkles,
  Loader2,
  Image as ImageIcon,
} from "lucide-react";
import { cn } from "../lib/utils";
import { InfoHint } from "../components/InfoHint";
import type { ToastTone } from "../components/ToastViewport";
import { formatBytes } from "../lib/voiceService";
import {
  VOICE_TAGS,
  resolveMediaUrl,
  sidecarVoiceAvatarUrl,
  type SceneAudioItem,
  type SceneTrackId,
  type VoiceItem,
} from "../lib/dataHubService";

interface VoiceStudioPageProps {
  rootDir: string;
  sidecarUrl: string;
  sidecarOnline: boolean;
  backendOnline: boolean;
  voices: VoiceItem[];
  voiceTagCounts: Record<string, number>;
  sceneAudios: SceneAudioItem[];
  sceneTrackCounts: Record<string, number>;
  extAudioPresent?: boolean;
  extAudioEnabled?: boolean;
  onToggleExtAudio?: (enabled: boolean) => Promise<void> | void;
  loading: boolean;
  error: string;
  onRefresh: () => Promise<void>;
  onToast?: (tone: ToastTone, text: string) => void;
  onAppendLog: (
    source: "tts" | "comfy" | "unpack",
    level: "info" | "warn" | "error",
    message: string
  ) => void;
}

type StudioSubTab = "voices" | "sfx";

const TRACK_META: Array<{
  id: "all" | SceneTrackId;
  label: string;
  hint: string;
}> = [
  { id: "all", label: "全部", hint: "四轨汇总" },
  { id: "ambient", label: "主环境轨", hint: "循环 · 永不打断（如雨声、森林、咖啡厅）" },
  { id: "ambient1", label: "副氛围轨", hint: "循环 · 可被打断（如BGM、钢琴、火车、时钟）" },
  { id: "event", label: "常规事件轨", hint: "单次 · 叠加播放（如敲门、倒水、雷声、脚步）" },
  { id: "event1", label: "强事件轨", hint: "单次 · 打断副轨（如关门、刹车、警笛、挂断）" },
];

const TRACK_LABEL_MAP: Record<SceneTrackId, string> = {
  ambient: "主环境轨",
  ambient1: "副氛围轨",
  event: "常规事件轨",
  event1: "强事件轨",
};

const TRACK_RULES_TOOLTIP =
  "四轨规则：主环境轨（循环·永不打断，如雨声/咖啡厅）；副氛围轨（循环·可被打断，如BGM/火车）；常规事件轨（单次·叠加播放，如敲门/雷声）；强事件轨（单次·打断副轨，如刹车/警笛）。放乱了可在自定义音效卡片右侧一键换轨。";

function encodeVoiceId(id: string): string {
  return id.split("/").map(encodeURIComponent).join("/");
}

export const VoiceStudioPage: React.FC<VoiceStudioPageProps> = ({
  rootDir,
  sidecarUrl,
  sidecarOnline,
  backendOnline,
  voices,
  voiceTagCounts,
  sceneAudios,
  sceneTrackCounts,
  extAudioPresent = false,
  extAudioEnabled = false,
  onToggleExtAudio,
  loading,
  error,
  onRefresh,
  onToast,
  onAppendLog,
}) => {
  const [movingSfxRel, setMovingSfxRel] = useState<string | null>(null);

  const handleMoveSfxTrack = async (
    item: SceneAudioItem,
    targetTrack: SceneTrackId
  ) => {
    if (item.is_default || item.track === targetTrack || movingSfxRel) return;
    setMovingSfxRel(item.rel);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke<string>("move_scene_audio_track", {
        rootDir,
        relPath: item.rel,
        targetTrack,
      });
      const tip = `已将「${item.name.replace(/\.[^.]+$/, "")}」移至${TRACK_LABEL_MAP[targetTrack]}`;
      onToast?.("success", tip);
      onAppendLog("tts", "info", `[音效] ${tip}`);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast?.("error", msg);
      onAppendLog("tts", "error", `[音效] 换轨失败: ${msg}`);
    } finally {
      setMovingSfxRel(null);
    }
  };
  const [subTab, setSubTab] = useState<StudioSubTab>("voices");
  const [search, setSearch] = useState("");
  const [filterTag, setFilterTag] = useState<string>("ALL");
  const [onlyMissingRef, setOnlyMissingRef] = useState(false);

  const [trackFilter, setTrackFilter] = useState<"all" | SceneTrackId>("all");
  const [sfxSearch, setSfxSearch] = useState("");

  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [loadingAudioKey, setLoadingAudioKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    type: "info" | "success" | "error";
    text: string;
  } | null>(null);

  // 编辑音色弹窗
  const [editVoice, setEditVoice] = useState<VoiceItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editTag, setEditTag] = useState("");
  const [editRefText, setEditRefText] = useState("");
  const [editInstruction, setEditInstruction] = useState("");
  const [editGuidance, setEditGuidance] = useState(4.0);
  const [savingEdit, setSavingEdit] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  // 新建音色 / 声音设计弹窗
  const [createOpen, setCreateOpen] = useState(false);
  const [createMode, setCreateMode] = useState<"upload" | "design">("upload");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadName, setUploadName] = useState("");
  const [uploadTag, setUploadTag] = useState<string>("女-青年");
  const [uploadRefText, setUploadRefText] = useState("");
  const [uploading, setUploading] = useState(false);

  const [designText, setDesignText] = useState("你好呀，欢迎来到月坞，今天想听什么样的故事？");
  const [designInstruction, setDesignInstruction] = useState("温柔清澈的年轻女声，语速自然舒缓，略带笑意");
  const [designGuidance, setDesignGuidance] = useState(4.0);
  const [designSeed, setDesignSeed] = useState(42);
  const [designing, setDesigning] = useState(false);
  const [designBlobUrl, setDesignBlobUrl] = useState<string>("");

  // 删除确认弹窗
  const [confirmDeleteVoice, setConfirmDeleteVoice] = useState<VoiceItem | null>(null);
  const [confirmDeleteSfx, setConfirmDeleteSfx] = useState<SceneAudioItem | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeKeyRef = useRef<string | null>(null);

  const notify = (type: "info" | "success" | "error", text: string) => {
    setNotice({ type, text });
  };

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (designBlobUrl) URL.revokeObjectURL(designBlobUrl);
    };
  }, [designBlobUrl]);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
    activeKeyRef.current = null;
    setPlayingKey(null);
  };

  const togglePlayMedia = async (
    key: string,
    zone: "voices" | "pjy",
    relPath: string
  ) => {
    if (activeKeyRef.current === key) {
      stopAudio();
      return;
    }
    stopAudio();
    setLoadingAudioKey(key);
    try {
      const url = await resolveMediaUrl(
        rootDir,
        zone,
        relPath,
        sidecarOnline,
        sidecarUrl
      );
      const audio = new Audio(url);
      audioRef.current = audio;
      activeKeyRef.current = key;
      audio.onended = () => {
        if (activeKeyRef.current === key) {
          activeKeyRef.current = null;
          setPlayingKey(null);
        }
      };
      audio.onerror = () => {
        if (activeKeyRef.current === key) {
          activeKeyRef.current = null;
          setPlayingKey(null);
          notify("error", `音频播放失败：${relPath}`);
        }
      };
      await audio.play();
      setPlayingKey(key);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      activeKeyRef.current = null;
      setPlayingKey(null);
      notify("error", `无法试听：${msg}`);
    } finally {
      setLoadingAudioKey(null);
    }
  };

  const openEditModal = (v: VoiceItem) => {
    setEditVoice(v);
    setEditName(v.name || v.filename);
    setEditTag(v.tag || "");
    setEditRefText(v.ref_text || "");
    setEditInstruction(v.default_instruction || "");
    setEditGuidance(Number.isFinite(v.guidance_scale) ? v.guidance_scale : 4.0);
  };

  const handleSaveEdit = async () => {
    if (!editVoice || savingEdit) return;
    setSavingEdit(true);
    try {
      let targetId = editVoice.filename;
      if (sidecarOnline) {
        if (editTag !== (editVoice.tag || "")) {
          const moveRes = await fetch(
            `${sidecarUrl.replace(/\/+$/, "")}/voices/${encodeVoiceId(targetId)}/move`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ tag: editTag }),
            }
          );
          if (!moveRes.ok) {
            throw new Error(await moveRes.text().catch(() => `HTTP ${moveRes.status}`));
          }
          const moveData = await moveRes.json();
          if (moveData?.id) targetId = moveData.id;
        }
        const res = await fetch(
          `${sidecarUrl.replace(/\/+$/, "")}/voices/${encodeVoiceId(targetId)}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: editName.trim() || editVoice.name,
              ref_text: editRefText.trim(),
              default_instruction: editInstruction.trim(),
              guidance_scale: editGuidance,
              tag: editTag,
            }),
          }
        );
        if (!res.ok) {
          throw new Error(await res.text().catch(() => `HTTP ${res.status}`));
        }
      } else {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("update_local_voice_meta", {
          args: {
            root_dir: rootDir,
            voice_id: targetId,
            name: editName.trim() || editVoice.name,
            ref_text: editRefText.trim(),
            default_instruction: editInstruction.trim(),
            guidance_scale: editGuidance,
          },
        });
        if (editTag !== (editVoice.tag || "")) {
          notify("info", "元数据已本地保存；切换标签文件夹需启动侧车 (:7881) 后操作");
        }
      }
      onAppendLog("tts", "info", `已更新音色元数据：${editName.trim() || targetId}`);
      if (sidecarOnline || editTag === (editVoice.tag || "")) {
        notify("success", `已保存音色「${editName.trim() || targetId}」`);
      }
      setEditVoice(null);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify("error", `保存失败：${msg}`);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleUploadAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !editVoice) return;
    if (!sidecarOnline) {
      notify("error", "上传音色头像需先在「总览」启动侧车网关 (:7881)");
      return;
    }
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(
        `${sidecarUrl.replace(/\/+$/, "")}/voices/${encodeVoiceId(editVoice.filename)}/avatar`,
        { method: "POST", body: fd }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      notify("success", "已更新音色头像");
      await onRefresh();
      setEditVoice((prev) => (prev ? { ...prev, has_avatar: true } : prev));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify("error", `上传头像失败：${msg}`);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!editVoice) return;
    try {
      if (sidecarOnline) {
        const res = await fetch(
          `${sidecarUrl.replace(/\/+$/, "")}/voices/${encodeVoiceId(editVoice.filename)}/avatar`,
          { method: "DELETE" }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } else {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke<boolean>("delete_local_voice_avatar", {
          rootDir,
          voiceId: editVoice.filename,
        });
      }
      onToast?.("success", "已移除音色头像");
      notify("success", "已移除音色头像");
      setEditVoice((prev) =>
        prev
          ? { ...prev, has_avatar: false, avatar_data_url: null, avatar_http_url: "" }
          : prev
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast?.("error", `移除头像失败：${msg}`);
      notify("error", `移除头像失败：${msg}`);
    }
  };

  const handleConfirmDeleteVoice = async () => {
    const target = confirmDeleteVoice;
    setConfirmDeleteVoice(null);
    if (!target) return;
    if (!sidecarOnline) {
      notify("error", "删除音色需先在「总览」启动侧车网关 (:7881)");
      return;
    }
    try {
      stopAudio();
      const res = await fetch(
        `${sidecarUrl.replace(/\/+$/, "")}/voices/${encodeVoiceId(target.filename)}`,
        { method: "DELETE" }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      notify("success", `已删除音色「${target.name}」`);
      onAppendLog("tts", "info", `已删除音色 ${target.filename}`);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify("error", `删除失败：${msg}`);
    }
  };

  const handleUploadNewVoice = async () => {
    if (!uploadFile || uploading) return;
    if (!sidecarOnline) {
      notify("error", "新建上传音色需先在「总览」启动侧车网关 (:7881)");
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", uploadFile);
      fd.append("tag", uploadTag);
      fd.append("name", uploadName.trim() || uploadFile.name.replace(/\.[^.]+$/, ""));
      fd.append("ref_text", uploadRefText.trim());
      const res = await fetch(`${sidecarUrl.replace(/\/+$/, "")}/api/v1/upload`, {
        method: "POST",
        body: fd,
      });
      if (!res.ok) {
        throw new Error(await res.text().catch(() => `HTTP ${res.status}`));
      }
      const data = await res.json();
      notify("success", `已添加音色「${data?.filename || uploadName}」`);
      onAppendLog("tts", "info", `已上传新音色：${data?.filename || uploadName}`);
      setUploadFile(null);
      setUploadName("");
      setUploadRefText("");
      setCreateOpen(false);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify("error", `上传音色失败：${msg}`);
    } finally {
      setUploading(false);
    }
  };

  const handleDesignPreview = async () => {
    if (!sidecarOnline || !backendOnline) {
      notify("error", "声音设计试听需先在「总览」启动语音服务（:7870 与 :7881）");
      return;
    }
    if (!designText.trim() || !designInstruction.trim() || designing) return;
    setDesigning(true);
    try {
      const res = await fetch(`${sidecarUrl.replace(/\/+$/, "")}/design`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: designText.trim(),
          instruction: designInstruction.trim(),
          guidance_scale: designGuidance,
          seed: Math.max(0, Math.floor(designSeed || 42)),
        }),
      });
      if (!res.ok) {
        throw new Error(await res.text().catch(() => `HTTP ${res.status}`));
      }
      const blob = await res.blob();
      if (designBlobUrl) URL.revokeObjectURL(designBlobUrl);
      const url = URL.createObjectURL(blob);
      setDesignBlobUrl(url);
      notify("success", "声音设计试听已生成");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify("error", `声音设计失败：${msg}`);
    } finally {
      setDesigning(false);
    }
  };

  const handleConfirmDeleteSfx = async () => {
    const target = confirmDeleteSfx;
    setConfirmDeleteSfx(null);
    if (!target) return;
    if (!sidecarOnline) {
      notify("error", "删除音效文件需先在「总览」启动侧车网关 (:7881)");
      return;
    }
    try {
      stopAudio();
      const res = await fetch(
        `${sidecarUrl.replace(/\/+$/, "")}/api/v1/scene_audios?rel=${encodeURIComponent(
          target.rel
        )}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        throw new Error(await res.text().catch(() => `HTTP ${res.status}`));
      }
      notify("success", `已删除音效「${target.name}」`);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify("error", `删除音效失败：${msg}`);
    }
  };

  const filteredVoices = voices.filter((v) => {
    if (filterTag !== "ALL" && (v.tag || "") !== filterTag) return false;
    if (onlyMissingRef && v.ready) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = `${v.name} ${v.filename} ${v.ref_text} ${v.tag}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const filteredSfx = sceneAudios.filter((s) => {
    if (trackFilter !== "all" && s.track !== trackFilter) return false;
    if (sfxSearch.trim()) {
      const q = sfxSearch.trim().toLowerCase();
      if (!`${s.name} ${s.rel}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const missingRefCount = voices.filter((v) => !v.ready).length;

  return (
    <div className="space-y-4">
      {/* 顶部抬头 + 双模式切换 + 操作 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
            声坊
          </h1>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border font-mono text-[10px]",
              sidecarOnline
                ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-400"
                : "bg-white/[0.04] border-white/[0.07] text-zinc-400"
            )}
          >
            <span
              className={cn(
                "w-1.5 h-1.5 rounded-full",
                sidecarOnline ? "bg-emerald-400" : "bg-zinc-500"
              )}
            />
            {sidecarOnline ? "实时 :7881" : "本地直读"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-[#09090B] p-0.5 rounded-md border border-white/[0.07]">
            <button
              type="button"
              onClick={() => setSubTab("voices")}
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[12px] transition-colors",
                subTab === "voices"
                  ? "bg-white/[0.1] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200"
              )}
            >
              <Volume2 className="w-3.5 h-3.5" />
              音色库
              <span className="font-mono text-[10px] text-zinc-500">{voices.length}</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab("sfx")}
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[12px] transition-colors",
                subTab === "sfx"
                  ? "bg-white/[0.1] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200"
              )}
            >
              <Music2 className="w-3.5 h-3.5" />
              场景音效
              <span className="font-mono text-[10px] text-zinc-500">{sceneAudios.length}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={loading}
            title="重新扫描本地素材库"
            className="p-1.5 rounded-md bg-[#141417] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-400 hover:text-zinc-100 transition-colors"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
          </button>

          {subTab === "voices" && (
            <button
              type="button"
              onClick={() => {
                setCreateMode("upload");
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              新建音色
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/25 text-[12px] text-rose-300 flex items-center gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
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
            className="opacity-70 hover:opacity-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {subTab === "voices" ? (
        <div className="space-y-3.5">
          {/* 搜索 + 缺稿过滤 */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-[220px] flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#141417] border border-white/[0.08] focus-within:border-white/25">
              <Search className="w-4 h-4 text-zinc-500 shrink-0" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索音色名、文件名或逐字稿台词..."
                className="flex-1 bg-transparent text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="text-zinc-500 hover:text-zinc-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {missingRefCount > 0 && (
              <button
                type="button"
                onClick={() => setOnlyMissingRef((v) => !v)}
                className={cn(
                  "px-2.5 py-1.5 rounded-lg border text-[12px] transition-colors shrink-0",
                  onlyMissingRef
                    ? "bg-amber-500/15 border-amber-500/35 text-amber-300"
                    : "bg-[#141417] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                )}
              >
                缺逐字稿 ({missingRefCount})
              </button>
            )}
          </div>

          {/* 11 个 NPC 标签筛选条 */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilterTag("ALL")}
              className={cn(
                "px-2.5 py-1 rounded-full text-[11px] border transition-colors",
                filterTag === "ALL"
                  ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
                  : "bg-[#141417] text-zinc-400 border-white/[0.07] hover:text-zinc-200"
              )}
            >
              全部 <span className="font-mono opacity-70">{voices.length}</span>
            </button>
            {VOICE_TAGS.map((tag) => {
              const cnt = voiceTagCounts[tag] ?? 0;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setFilterTag(tag)}
                  className={cn(
                    "px-2.5 py-1 rounded-full text-[11px] border transition-colors",
                    filterTag === tag
                      ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
                      : cnt > 0
                      ? "bg-[#141417] text-zinc-300 border-white/[0.07] hover:border-white/[0.18]"
                      : "bg-[#141417]/60 text-zinc-500 border-white/[0.05] hover:text-zinc-300"
                  )}
                >
                  {tag} <span className="font-mono opacity-65">{cnt}</span>
                </button>
              );
            })}
          </div>

          {/* 音色列表 */}
          {filteredVoices.length === 0 ? (
            <div className="rounded-xl bg-[#141417] border border-dashed border-white/[0.1] py-14 flex flex-col items-center text-center text-zinc-500 gap-2">
              <Volume2 className="w-7 h-7 text-zinc-600" />
              <div className="text-[13px] text-zinc-300">暂无匹配的音色</div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
              {filteredVoices.map((v) => {
                const key = `voice:${v.filename}`;
                const isPlaying = playingKey === key;
                const isLoading = loadingAudioKey === key;
                const avatarSrc =
                  v.avatar_data_url ||
                  (sidecarOnline && v.has_avatar
                    ? sidecarVoiceAvatarUrl(sidecarUrl, v.filename)
                    : "");
                const dur =
                  typeof v.duration_s === "number" && v.duration_s > 0.05
                    ? `${v.duration_s.toFixed(1)}s`
                    : "";
                const dbfs =
                  typeof v.rms_dbfs === "number" && v.rms_dbfs < -0.1
                    ? `${v.rms_dbfs.toFixed(0)} dBFS`
                    : "";

                return (
                  <article
                    key={v.filename}
                    className={cn(
                      "rounded-xl bg-[#141417] border p-3.5 flex items-center gap-3.5 transition-colors",
                      isPlaying
                        ? "border-emerald-400/50 bg-[#171A18]"
                        : "border-white/[0.07] hover:border-white/[0.16]"
                    )}
                  >
                    {/* 头像 */}
                    <div className="w-11 h-11 rounded-lg bg-[#0D0D0F] border border-white/[0.08] overflow-hidden flex items-center justify-center shrink-0">
                      {avatarSrc ? (
                        <img
                          src={avatarSrc}
                          alt={v.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[14px] font-medium text-zinc-400">
                          {(v.name || "音").slice(0, 1)}
                        </span>
                      )}
                    </div>

                    {/* 主信息 */}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span className="text-[13px] font-medium text-zinc-100 truncate">
                          {v.name}
                        </span>
                        {v.tag && (
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300 shrink-0">
                            {v.tag}
                          </span>
                        )}
                        {dur && (
                          <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                            {dur}
                          </span>
                        )}
                        {dbfs && (
                          <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                            {dbfs}
                          </span>
                        )}
                      </div>
                      <div
                        className={cn(
                          "text-[11px] truncate",
                          v.ready ? "text-zinc-400" : "text-amber-400"
                        )}
                        title={v.ref_text || "未填写逐字稿，无法用于克隆"}
                      >
                        {v.ready ? v.ref_text : "未填逐字稿（无法克隆）"}
                      </div>
                    </div>

                    {/* 操作 */}
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void togglePlayMedia(key, "voices", v.filename)}
                        title={isPlaying ? "停止试听" : "试听音色"}
                        className={cn(
                          "w-8 h-8 rounded-lg flex items-center justify-center border transition-colors",
                          isPlaying
                            ? "bg-emerald-500/20 border-emerald-400/40 text-emerald-300"
                            : "bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.07] text-zinc-200"
                        )}
                      >
                        {isLoading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isPlaying ? (
                          <Square className="w-3 h-3 fill-current" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(v)}
                        title="编辑逐字稿 / 分类 / 头像"
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteVoice(v)}
                        title="删除音色"
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* 4轨筛选 + 搜索 */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-[220px] flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#141417] border border-white/[0.08] focus-within:border-white/25">
              <Search className="w-4 h-4 text-zinc-500 shrink-0" />
              <input
                type="text"
                value={sfxSearch}
                onChange={(e) => setSfxSearch(e.target.value)}
                placeholder="搜索场景音效名称..."
                className="flex-1 bg-transparent text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
              {sfxSearch && (
                <button
                  type="button"
                  onClick={() => setSfxSearch("")}
                  className="text-zinc-500 hover:text-zinc-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {TRACK_META.map((t) => {
                const cnt =
                  t.id === "all" ? sceneAudios.length : sceneTrackCounts[t.id] ?? 0;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTrackFilter(t.id)}
                    title={t.hint}
                    className={cn(
                      "px-2.5 py-1 rounded-full text-[11px] border transition-colors",
                      trackFilter === t.id
                        ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
                        : "bg-[#141417] text-zinc-300 border-white/[0.07] hover:border-white/[0.18]"
                    )}
                  >
                    {t.label} <span className="font-mono opacity-65">{cnt}</span>
                  </button>
                );
              })}
              <InfoHint text={TRACK_RULES_TOOLTIP} className="ml-0.5" />
            </div>

            {extAudioPresent && (
              <div
                className="inline-flex items-center gap-2.5 px-3 py-1 rounded-full bg-[#141417] border border-white/[0.07] text-[11px] text-zinc-300 shrink-0"
                title="已导入的扩展音效包（明细已隐藏）"
              >
                <span>扩展音效包</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={extAudioEnabled}
                  aria-label="扩展音效包开关"
                  onClick={() => void onToggleExtAudio?.(!extAudioEnabled)}
                  className={cn(
                    "w-8 h-[18px] rounded-full transition-colors p-0.5 shrink-0",
                    extAudioEnabled ? "bg-zinc-100" : "bg-zinc-700"
                  )}
                >
                  <span
                    className={cn(
                      "block w-3.5 h-3.5 rounded-full transition-transform",
                      extAudioEnabled
                        ? "translate-x-3.5 bg-zinc-950"
                        : "translate-x-0 bg-zinc-300"
                    )}
                  />
                </button>
              </div>
            )}
          </div>

          {filteredSfx.length === 0 ? (
            <div className="rounded-xl bg-[#141417] border border-dashed border-white/[0.1] py-14 flex flex-col items-center text-center text-zinc-500 gap-2">
              <Music2 className="w-7 h-7 text-zinc-600" />
              <div className="text-[13px] text-zinc-300">暂无匹配的场景音效</div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {filteredSfx.map((item) => {
                const key = `sfx:${item.rel}`;
                const isPlaying = playingKey === key;
                const isLoading = loadingAudioKey === key;
                return (
                  <div
                    key={item.rel}
                    className={cn(
                      "rounded-lg bg-[#141417] border px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors",
                      isPlaying
                        ? "border-emerald-400/50 bg-[#171A18]"
                        : "border-white/[0.07] hover:border-white/[0.16]"
                    )}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-[12px] font-medium text-zinc-100 truncate">
                        {item.name.replace(/\.[^.]+$/, "")}
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] font-mono text-zinc-500">
                        <span>{TRACK_LABEL_MAP[item.track]}</span>
                        <span>·</span>
                        <span>{formatBytes(item.size_bytes)}</span>
                        {item.is_default && (
                          <span className="px-1 rounded bg-white/[0.05] text-zinc-400 font-sans">
                            内置
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void togglePlayMedia(key, "pjy", item.rel)}
                        title={isPlaying ? "停止" : "试听"}
                        className={cn(
                          "w-7 h-7 rounded-md flex items-center justify-center border transition-colors",
                          isPlaying
                            ? "bg-emerald-500/20 border-emerald-400/40 text-emerald-300"
                            : "bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.07] text-zinc-200"
                        )}
                      >
                        {isLoading ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : isPlaying ? (
                          <Square className="w-2.5 h-2.5 fill-current" />
                        ) : (
                          <Play className="w-3 h-3 fill-current" />
                        )}
                      </button>
                      {!item.is_default && (
                        <select
                          aria-label="调整音效轨道"
                          title="一键换轨"
                          disabled={movingSfxRel === item.rel}
                          value={item.track}
                          onChange={(e) =>
                            void handleMoveSfxTrack(item, e.target.value as SceneTrackId)
                          }
                          className="h-7 px-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[10px] text-zinc-300 focus:outline-none focus:border-white/25 disabled:opacity-50"
                        >
                          <option value="ambient" className="bg-[#141417]">主环境</option>
                          <option value="ambient1" className="bg-[#141417]">副氛围</option>
                          <option value="event" className="bg-[#141417]">常规事件</option>
                          <option value="event1" className="bg-[#141417]">强事件</option>
                        </select>
                      )}
                      {!item.is_default && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSfx(item)}
                          title="删除自定义音效"
                          className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 编辑音色弹窗 */}
      {editVoice && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setEditVoice(null)}
        >
          <div
            className="w-full max-w-lg rounded-xl bg-[#141417] border border-white/[0.1] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-zinc-100">
                编辑音色 · {editVoice.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditVoice(null)}
                className="p-1 text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              {/* 头像行 */}
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-lg bg-[#09090B] border border-white/[0.08] overflow-hidden flex items-center justify-center shrink-0">
                  {editVoice.avatar_data_url ||
                  (sidecarOnline && editVoice.has_avatar) ? (
                    <img
                      src={
                        editVoice.avatar_data_url ||
                        sidecarVoiceAvatarUrl(sidecarUrl, editVoice.filename)
                      }
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <ImageIcon className="w-5 h-5 text-zinc-600" />
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => void handleUploadAvatar(e)}
                  />
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    className="px-2.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.1] text-[11px] text-zinc-200"
                  >
                    更换头像
                  </button>
                  {editVoice.has_avatar && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveAvatar()}
                      className="px-2.5 py-1 rounded text-[11px] text-zinc-400 hover:text-rose-400"
                    >
                      移除头像
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">显示名称</label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 focus:outline-none focus:border-white/25"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">NPC 标签分类</label>
                  <select
                    value={editTag}
                    onChange={(e) => setEditTag(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 focus:outline-none"
                  >
                    <option value="">根目录（未分类）</option>
                    {VOICE_TAGS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">
                  逐字稿（同步写入 .txt 与 .json，必须与音频一致）
                </label>
                <textarea
                  rows={3}
                  value={editRefText}
                  onChange={(e) => setEditRefText(e.target.value)}
                  placeholder="请输入参考音频中实际念出的完整文字..."
                  className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 focus:outline-none focus:border-white/25 resize-y"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2 space-y-1">
                  <label className="text-[11px] text-zinc-400">默认情感指令（可选）</label>
                  <input
                    type="text"
                    value={editInstruction}
                    onChange={(e) => setEditInstruction(e.target.value)}
                    placeholder="例如：自然清晰的普通话，正常语速"
                    className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">Guidance</label>
                  <input
                    type="number"
                    step={0.5}
                    min={0}
                    max={12}
                    value={editGuidance}
                    onChange={(e) => setEditGuidance(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-100 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/[0.06]">
              <button
                type="button"
                onClick={() => setEditVoice(null)}
                className="px-3 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[12px] text-zinc-300"
              >
                取消
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => void handleSaveEdit()}
                className="px-3.5 py-1.5 rounded-md bg-zinc-50 hover:bg-zinc-200 text-[12px] font-medium text-zinc-950 disabled:opacity-60"
              >
                {savingEdit ? "保存中..." : "保存修改"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 新建音色 / 声音设计弹窗 */}
      {createOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setCreateOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl bg-[#141417] border border-white/[0.1] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h3 className="text-[14px] font-semibold text-zinc-100">新建音色</h3>
                <div className="flex items-center bg-[#09090B] p-0.5 rounded-md border border-white/[0.07]">
                  <button
                    type="button"
                    onClick={() => setCreateMode("upload")}
                    className={cn(
                      "px-2 py-0.5 rounded text-[11px]",
                      createMode === "upload"
                        ? "bg-white/[0.12] text-zinc-50"
                        : "text-zinc-400"
                    )}
                  >
                    上传参考音频
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreateMode("design")}
                    className={cn(
                      "px-2 py-0.5 rounded text-[11px]",
                      createMode === "design"
                        ? "bg-white/[0.12] text-zinc-50"
                        : "text-zinc-400"
                    )}
                  >
                    声音设计试听
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createMode === "upload" ? (
              <div className="space-y-3">
                {!sidecarOnline && (
                  <div className="px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-300">
                    上传参考音频会自动转码为 16bit WAV 并测定响度，请先在「总览」启动侧车网关 (:7881)。
                  </div>
                )}

                <label className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/[0.14] hover:border-white/[0.28] bg-[#0D0D0F] py-5 cursor-pointer transition-colors">
                  <Upload className="w-5 h-5 text-zinc-400" />
                  <span className="text-[12px] text-zinc-200">
                    {uploadFile ? uploadFile.name : "点击选择参考音频（.wav / .mp3 / .ogg / .flac）"}
                  </span>
                  <input
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      setUploadFile(f);
                      if (f && !uploadName) {
                        setUploadName(f.name.replace(/\.[^.]+$/, "").slice(0, 24));
                      }
                    }}
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-400">音色名称</label>
                    <input
                      type="text"
                      value={uploadName}
                      onChange={(e) => setUploadName(e.target.value)}
                      placeholder="例如：阿狸-开心"
                      className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-400">NPC 标签</label>
                    <select
                      value={uploadTag}
                      onChange={(e) => setUploadTag(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 focus:outline-none"
                    >
                      <option value="">根目录（不参与自动分配）</option>
                      {VOICE_TAGS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">逐字稿（必填以支持克隆）</label>
                  <textarea
                    rows={3}
                    value={uploadRefText}
                    onChange={(e) => setUploadRefText(e.target.value)}
                    placeholder="填写音频里说出的完整文字..."
                    className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 focus:outline-none resize-y"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => setCreateOpen(false)}
                    className="px-3 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[12px] text-zinc-300"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={!uploadFile || uploading || !sidecarOnline}
                    onClick={() => void handleUploadNewVoice()}
                    className="px-3.5 py-1.5 rounded-md bg-zinc-50 hover:bg-zinc-200 text-[12px] font-medium text-zinc-950 disabled:opacity-45"
                  >
                    {uploading ? "上传中..." : "保存到音色库"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {(!sidecarOnline || !backendOnline) && (
                  <div className="px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-300">
                    声音设计需要推理后端 (:7870) 与侧车网关 (:7881) 同时在线。
                  </div>
                )}
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">声音描述（instruction）</label>
                  <input
                    type="text"
                    value={designInstruction}
                    onChange={(e) => setDesignInstruction(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">试听台词</label>
                  <textarea
                    rows={2}
                    value={designText}
                    onChange={(e) => setDesignText(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 focus:outline-none resize-y"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-400">Guidance Scale</label>
                    <input
                      type="number"
                      step={0.5}
                      min={1}
                      max={10}
                      value={designGuidance}
                      onChange={(e) => setDesignGuidance(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-400">Seed</label>
                    <input
                      type="number"
                      value={designSeed}
                      onChange={(e) => setDesignSeed(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 rounded bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-100"
                    />
                  </div>
                </div>
                {designBlobUrl && (
                  <audio controls src={designBlobUrl} className="w-full h-9" />
                )}
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
                  <button
                    type="button"
                    disabled={designing || !sidecarOnline || !backendOnline}
                    onClick={() => void handleDesignPreview()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-zinc-50 hover:bg-zinc-200 text-[12px] font-medium text-zinc-950 disabled:opacity-45"
                  >
                    {designing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    {designing ? "合成中..." : "生成试听"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 删除音色确认 */}
      {confirmDeleteVoice && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setConfirmDeleteVoice(null)}
        >
          <div
            className="w-full max-w-[400px] rounded-xl bg-[#141417] border border-white/[0.1] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 className="text-[14px] font-medium text-zinc-100">确认删除音色？</h3>
              <p className="text-[12px] text-zinc-400 mt-1">
                将删除「{confirmDeleteVoice.name}」的音频、逐字稿与头像文件（不可撤销）。
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
              <button
                type="button"
                onClick={() => setConfirmDeleteVoice(null)}
                className="px-3 py-1.5 rounded-md bg-white/[0.05] text-[12px] text-zinc-300"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteVoice()}
                className="px-3.5 py-1.5 rounded-md bg-rose-500 hover:bg-rose-400 text-[12px] font-medium text-white"
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 删除音效确认 */}
      {confirmDeleteSfx && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setConfirmDeleteSfx(null)}
        >
          <div
            className="w-full max-w-[400px] rounded-xl bg-[#141417] border border-white/[0.1] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 className="text-[14px] font-medium text-zinc-100">确认删除音效？</h3>
              <p className="text-[12px] text-zinc-400 mt-1 font-mono break-all">
                {confirmDeleteSfx.rel}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
              <button
                type="button"
                onClick={() => setConfirmDeleteSfx(null)}
                className="px-3 py-1.5 rounded-md bg-white/[0.05] text-[12px] text-zinc-300"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteSfx()}
                className="px-3.5 py-1.5 rounded-md bg-rose-500 hover:bg-rose-400 text-[12px] font-medium text-white"
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
