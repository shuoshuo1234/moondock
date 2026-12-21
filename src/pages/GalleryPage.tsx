import React, { useRef, useState } from "react";
import {
  Search,
  Sparkles,
  Plus,
  Upload,
  FolderPlus,
  X,
  Pencil,
  Check,
  Trash2,
  Image as ImageIcon,
  ExternalLink,
} from "lucide-react";
import { cn } from "../lib/utils";
import { CHASSIS_CORPUS_GROUPS } from "../lib/comfyWorkflow";

export interface GalleryMediaItem {
  id: string;
  kind: "stand" | "album";
  url: string;
  active?: boolean;
}

export interface GalleryCharacter {
  char_key: string;
  char_name: string;
  folder_name: string;
  source: "fanshu" | "personal";
  cover_url: string;
  media: GalleryMediaItem[];
  chassisTags: string[];
}

interface GalleryPageProps {
  items: GalleryCharacter[];
  folders: string[];
  onAddFolder: (name: string) => void;
  onAddItem: (item: GalleryCharacter) => void;
  onUpdateItem: (item: GalleryCharacter) => void;
  onDeleteItem: (charKey: string) => void;
  onSendToStudio: (payload: {
    imageUrl: string;
    charName: string;
    folderName: string;
    chassisTags: string[];
  }) => void;
}

const isBgmLink = (v: string) =>
  /(?:https?:\/\/|bangumi\.tv|bgm\.tv|\/subject\/|\/character\/)/i.test(
    v.trim()
  );

export const GalleryPage: React.FC<GalleryPageProps> = ({
  items,
  folders,
  onAddFolder,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  onSendToStudio,
}) => {
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | "fanshu" | "personal">("all");
  const [activeFolder, setActiveFolder] = useState<string>("全部");
  const [cols, setCols] = useState<2 | 3 | 4>(3);
  const [plusOpen, setPlusOpen] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [collectHint, setCollectHint] = useState<string>("");

  const [selectedCharKey, setSelectedCharKey] = useState<string | null>(null);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [customChassisInput, setCustomChassisInput] = useState("");
  const [modalNotice, setModalNotice] = useState("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const linkDetected = isBgmLink(query);
  const activeItem = items.find((i) => i.char_key === selectedCharKey) || null;

  const filteredItems = items.filter((item) => {
    if (sourceFilter !== "all" && item.source !== sourceFilter) return false;
    if (activeFolder !== "全部" && item.folder_name !== activeFolder) return false;
    if (query.trim() && !linkDetected) {
      const q = query.trim().toLowerCase();
      return (
        item.char_name.toLowerCase().includes(q) ||
        item.folder_name.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleQueryAction = () => {
    if (!query.trim()) return;
    if (linkDetected) {
      setCollectHint(`已识别番薯链接，待连接本地侧车后将自动采集并标准化立绘：${query.trim()}`);
      window.setTimeout(() => setCollectHint(""), 4500);
    }
  };

  const handleCreateFolder = () => {
    const clean = newFolderName.trim();
    if (!clean) return;
    onAddFolder(clean);
    setActiveFolder(clean);
    setNewFolderName("");
    setNewFolderOpen(false);
  };

  const handleUploadLocal = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : "";
      if (!url) return;
      const baseName = file.name.replace(/\.[^.]+$/, "") || "未命名角色";
      const folder = activeFolder === "全部" ? folders[0] || "个人收藏" : activeFolder;
      const key = `local-${Date.now()}`;
      onAddItem({
        char_key: key,
        char_name: baseName,
        folder_name: folder,
        source: "personal",
        cover_url: url,
        media: [{ id: `stand-${Date.now()}`, kind: "stand", url, active: true }],
        chassisTags: [],
      });
      setSelectedCharKey(key);
      setSelectedMediaId(null);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
    setPlusOpen(false);
  };

  const openDetail = (item: GalleryCharacter) => {
    setSelectedCharKey(item.char_key);
    setSelectedMediaId(item.media[0]?.id || null);
    setEditingName(false);
    setNameDraft(item.char_name);
    setModalNotice("");
  };

  const showNotice = (msg: string) => {
    setModalNotice(msg);
    window.setTimeout(() => setModalNotice(""), 2400);
  };

  const activeMedia =
    activeItem?.media.find((m) => m.id === selectedMediaId) ||
    activeItem?.media[0] ||
    null;

  const toggleChassisTag = (tag: string) => {
    if (!activeItem) return;
    const exists = activeItem.chassisTags.includes(tag);
    const next = exists
      ? activeItem.chassisTags.filter((t) => t !== tag)
      : [...activeItem.chassisTags, tag];
    onUpdateItem({ ...activeItem, chassisTags: next });
  };

  const addCustomChassis = () => {
    const clean = customChassisInput.trim();
    if (!clean || !activeItem) return;
    if (!activeItem.chassisTags.includes(clean)) {
      onUpdateItem({ ...activeItem, chassisTags: [...activeItem.chassisTags, clean] });
    }
    setCustomChassisInput("");
  };

  const gridColsClass =
    cols === 2
      ? "grid-cols-2"
      : cols === 4
      ? "grid-cols-2 sm:grid-cols-4"
      : "grid-cols-2 sm:grid-cols-3";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
          图坊
        </h1>
      </div>

      {/* 顶部搜索与番薯采集栏 */}
      <div className="flex items-center gap-2">
        <div className="flex-1 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#141417] border border-white/[0.08] focus-within:border-white/25 transition-colors">
          <Search className="w-4 h-4 text-zinc-500 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleQueryAction();
            }}
            placeholder="粘贴番薯链接采集，或搜索本地角色名..."
            className="flex-1 bg-transparent text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="text-zinc-500 hover:text-zinc-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleQueryAction}
            className={cn(
              "inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors shrink-0",
              linkDetected
                ? "bg-zinc-50 text-zinc-950 hover:bg-zinc-200"
                : "bg-white/[0.06] text-zinc-200 hover:bg-white/[0.1]"
            )}
          >
            {linkDetected && <Sparkles className="w-3 h-3" />}
            {linkDetected ? "采集" : "本地搜索"}
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText("https://bgm.tv");
            setCollectHint("已复制番薯地址 https://bgm.tv，粘贴作品或角色链接到输入框即可采集");
            window.setTimeout(() => setCollectHint(""), 3500);
          }}
          title="复制 Bangumi 番组计划地址"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#141417] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors shrink-0"
        >
          <span>番薯</span>
          <ExternalLink className="w-3 h-3 text-zinc-500" />
        </button>
      </div>

      {collectHint && (
        <div className="px-3.5 py-2 rounded-lg bg-[#141417] border border-white/[0.1] text-[12px] text-zinc-300">
          {collectHint}
        </div>
      )}

      {/* 来源筛选 + 右侧新建/上传 + 列数切换 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          {(
            [
              ["all", "全部来源"],
              ["fanshu", "番薯采集"],
              ["personal", "个人"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSourceFilter(id)}
              className={cn(
                "px-2.5 py-1 rounded-md text-[12px] transition-colors border",
                sourceFilter === id
                  ? "bg-white/[0.1] border-white/[0.16] text-zinc-50 font-medium"
                  : "bg-transparent border-white/[0.06] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <button
              type="button"
              onClick={() => setPlusOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              添加
            </button>
            {plusOpen && (
              <div className="absolute right-0 mt-1.5 w-36 rounded-lg bg-[#18181B] border border-white/[0.1] shadow-xl py-1 z-30">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full px-3 py-1.5 text-left text-[12px] text-zinc-200 hover:bg-white/[0.08] flex items-center gap-2"
                >
                  <Upload className="w-3.5 h-3.5 text-zinc-400" />
                  上传立绘
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlusOpen(false);
                    setNewFolderOpen(true);
                  }}
                  className="w-full px-3 py-1.5 text-left text-[12px] text-zinc-200 hover:bg-white/[0.08] flex items-center gap-2"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-zinc-400" />
                  新建分类
                </button>
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleUploadLocal}
              className="hidden"
            />
          </div>

          <div className="flex items-center bg-[#141417] p-0.5 rounded-md border border-white/[0.07]">
            {([2, 3, 4] as const).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCols(c)}
                className={cn(
                  "px-2 py-1 rounded text-[11px] font-mono transition-colors",
                  cols === c
                    ? "bg-white/[0.1] text-zinc-50"
                    : "text-zinc-500 hover:text-zinc-300"
                )}
              >
                {c}列
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 新建分类内联输入条 */}
      {newFolderOpen && (
        <div className="flex items-center gap-2 p-2.5 rounded-lg bg-[#141417] border border-white/[0.09]">
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleCreateFolder();
            }}
            placeholder="输入新分类名称（如：原创角色、兽人专场）"
            className="flex-1 px-2.5 py-1 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 focus:outline-none focus:border-white/25"
            autoFocus
          />
          <button
            type="button"
            onClick={handleCreateFolder}
            className="px-3 py-1 rounded bg-zinc-50 text-zinc-950 text-[12px] font-medium"
          >
            创建
          </button>
          <button
            type="button"
            onClick={() => setNewFolderOpen(false)}
            className="px-2 py-1 text-[12px] text-zinc-400 hover:text-zinc-200"
          >
            取消
          </button>
        </div>
      )}

      {/* 分类文件夹胶囊栏 */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {["全部", ...folders].map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setActiveFolder(f)}
            className={cn(
              "px-3 py-1 rounded-full text-[12px] shrink-0 transition-colors border",
              activeFolder === f
                ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
                : "bg-[#141417] text-zinc-400 border-white/[0.07] hover:text-zinc-200 hover:border-white/[0.15]"
            )}
          >
            {f}
          </button>
        ))}
      </div>

      {/* 角色立绘网格 */}
      {filteredItems.length === 0 ? (
        <div className="rounded-xl bg-[#141417] border border-dashed border-white/[0.1] py-16 flex flex-col items-center justify-center text-center">
          <ImageIcon className="w-8 h-8 text-zinc-600 mb-3" />
          <div className="text-[13px] text-zinc-300">当前分类暂无角色立绘</div>
          <div className="text-[11px] text-zinc-500 mt-1">
            可点击右上角「添加 → 上传立绘」，或在「生图台」生成后一键存入图坊
          </div>
        </div>
      ) : (
        <div className={cn("grid gap-3.5", gridColsClass)}>
          {filteredItems.map((item) => (
            <button
              key={item.char_key}
              type="button"
              onClick={() => openDetail(item)}
              className="group text-left rounded-xl bg-[#141417] border border-white/[0.07] hover:border-white/[0.2] overflow-hidden transition-all"
            >
              <div className="aspect-[3/4] w-full bg-[#0D0D0F] relative overflow-hidden flex items-center justify-center">
                {item.cover_url ? (
                  <img
                    src={item.cover_url}
                    alt={item.char_name}
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1.5 text-zinc-600">
                    <ImageIcon className="w-7 h-7" />
                    <span className="font-mono text-[10px]">3:4 STAND</span>
                  </div>
                )}
                <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-[#09090B]/75 backdrop-blur-sm border border-white/[0.08] text-[10px] text-zinc-300">
                  {item.source === "fanshu" ? "番薯采集" : "个人"}
                </span>
                {item.chassisTags.length > 0 && (
                  <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-[#09090B]/75 backdrop-blur-sm font-mono text-[10px] text-zinc-300">
                    底盘 {item.chassisTags.length}
                  </span>
                )}
              </div>
              <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="truncate">
                  <div className="text-[13px] font-medium text-zinc-100 truncate">
                    {item.char_name}
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate">
                    {item.folder_name}
                  </div>
                </div>
                <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                  {item.media.length} 图
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* 角色详情弹窗 */}
      {activeItem && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setSelectedCharKey(null)}
        >
          <div
            className="w-full max-w-3xl max-h-[84vh] rounded-xl bg-[#141417] border border-white/[0.1] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* 头部 */}
            <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                {editingName ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && nameDraft.trim()) {
                          onUpdateItem({ ...activeItem, char_name: nameDraft.trim() });
                          setEditingName(false);
                        }
                      }}
                      className="px-2 py-1 rounded bg-[#09090B] border border-white/[0.15] text-[13px] text-zinc-100 focus:outline-none"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (nameDraft.trim()) {
                          onUpdateItem({ ...activeItem, char_name: nameDraft.trim() });
                        }
                        setEditingName(false);
                      }}
                      className="p-1 rounded bg-zinc-100 text-zinc-950"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <h2 className="text-[15px] font-semibold text-zinc-50 truncate">
                      {activeItem.char_name}
                    </h2>
                    {activeItem.source === "personal" && (
                      <button
                        type="button"
                        onClick={() => {
                          setNameDraft(activeItem.char_name);
                          setEditingName(true);
                        }}
                        title="修改角色名"
                        className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </>
                )}
                <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[11px] text-zinc-400">
                  {activeItem.folder_name}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setSelectedCharKey(null)}
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 内容双栏 */}
            <div className="flex-1 overflow-y-auto p-5 grid grid-cols-12 gap-5">
              {/* 左图与多图条 */}
              <div className="col-span-12 md:col-span-5 space-y-3">
                <div className="aspect-[3/4] rounded-lg bg-[#09090B] border border-white/[0.07] overflow-hidden flex items-center justify-center">
                  {activeMedia?.url ? (
                    <img
                      src={activeMedia.url}
                      alt={activeItem.char_name}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <div className="text-zinc-600 text-[12px]">暂无预览图</div>
                  )}
                </div>

                {activeItem.media.length > 1 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {activeItem.media.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSelectedMediaId(m.id)}
                        className={cn(
                          "w-12 h-16 rounded-md overflow-hidden border shrink-0 relative bg-[#09090B]",
                          activeMedia?.id === m.id
                            ? "border-zinc-100"
                            : "border-white/[0.08] opacity-70 hover:opacity-100"
                        )}
                      >
                        {m.url && (
                          <img src={m.url} alt="" className="w-full h-full object-cover" />
                        )}
                        {m.kind === "stand" && (
                          <span className="absolute bottom-0 inset-x-0 bg-black/70 text-[9px] text-center text-zinc-200">
                            立绘
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 右操作与角色底盘语料库 */}
              <div className="col-span-12 md:col-span-7 flex flex-col justify-between gap-4">
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => showNotice("已设为 3:4 白底参考立绘（侧车在线时自动抠图）")}
                      className="px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[12px] text-zinc-200 transition-colors"
                    >
                      设为白底立绘 (3:4+抠图)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (activeMedia?.url) {
                          onUpdateItem({ ...activeItem, cover_url: activeMedia.url });
                          showNotice("已更新为图库封面");
                        }
                      }}
                      className="px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[12px] text-zinc-200 transition-colors"
                    >
                      设为图库封面
                    </button>
                  </div>

                  {modalNotice && (
                    <div className="px-3 py-1.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-300">
                      {modalNotice}
                    </div>
                  )}

                  {/* 角色底盘语料库 */}
                  <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.07] p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-zinc-200">
                        角色底盘语料库
                      </span>
                      <span className="font-mono text-[11px] text-zinc-500">
                        已选 {activeItem.chassisTags.length}
                      </span>
                    </div>

                    {activeItem.chassisTags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {activeItem.chassisTags.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => toggleChassisTag(tag)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-950 text-[11px] font-medium"
                          >
                            {tag}
                            <X className="w-3 h-3" />
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="space-y-2.5 max-h-44 overflow-y-auto pr-1">
                      {CHASSIS_CORPUS_GROUPS.map((g) => (
                        <div key={g.id} className="space-y-1">
                          <div className="text-[10px] text-zinc-500">{g.label}</div>
                          <div className="flex flex-wrap gap-1">
                            {g.tags.map((tag) => {
                              const on = activeItem.chassisTags.includes(tag);
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  onClick={() => toggleChassisTag(tag)}
                                  className={cn(
                                    "px-2 py-0.5 rounded text-[11px] border transition-colors",
                                    on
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
                    </div>

                    <div className="flex items-center gap-1.5 pt-1">
                      <input
                        type="text"
                        value={customChassisInput}
                        onChange={(e) => setCustomChassisInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") addCustomChassis();
                        }}
                        placeholder="添加自定义底盘词..."
                        className="flex-1 px-2.5 py-1 rounded bg-[#141417] border border-white/[0.08] text-[11px] text-zinc-200 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={addCustomChassis}
                        className="px-2.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.1] text-[11px] text-zinc-200"
                      >
                        + 添加
                      </button>
                    </div>
                  </div>
                </div>

                {/* 底部主操作 */}
                <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteItem(activeItem.char_key);
                      setSelectedCharKey(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.04] hover:bg-rose-500/15 text-[12px] text-zinc-400 hover:text-rose-400 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    移除角色
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onSendToStudio({
                        imageUrl: activeMedia?.url || activeItem.cover_url,
                        charName: activeItem.char_name,
                        folderName: activeItem.folder_name,
                        chassisTags: activeItem.chassisTags,
                      });
                      setSelectedCharKey(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    生图台二改
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
