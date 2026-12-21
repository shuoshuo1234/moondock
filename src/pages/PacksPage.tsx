import React, { useState } from "react";
import { Plus, RefreshCw, Trash2, Shield } from "lucide-react";
import { cn } from "../lib/utils";

export interface ResourcePack {
  pack_id: string;
  name: string;
  category: "voice" | "ambient" | "character" | "extension";
  version: string;
  size: string;
  itemSummary?: string;
  enabled: boolean;
  visibility: "public" | "hidden";
}

interface PacksPageProps {
  packs: ResourcePack[];
  onTogglePack: (packId: string) => void;
  onRemovePack: (packId: string) => void;
}

const CATEGORIES: Array<{ id: "all" | ResourcePack["category"]; label: string }> = [
  { id: "all", label: "全部" },
  { id: "voice", label: "音色包" },
  { id: "ambient", label: "音效视效" },
  { id: "character", label: "角色素材" },
  { id: "extension", label: "扩展包" },
];

const CATEGORY_LABELS: Record<ResourcePack["category"], string> = {
  voice: "音色包",
  ambient: "音效视效",
  character: "角色素材",
  extension: "扩展包",
};

export const PacksPage: React.FC<PacksPageProps> = ({
  packs,
  onTogglePack,
  onRemovePack,
}) => {
  const [filter, setFilter] = useState<"all" | ResourcePack["category"]>("all");

  const visiblePacks =
    filter === "all" ? packs : packs.filter((p) => p.category === filter);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
          资源包
        </h1>
      </div>

      {/* 顶部工具条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.06]">
        <div className="flex items-center gap-1">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setFilter(cat.id)}
              className={cn(
                "px-3 py-1.5 rounded-md text-[12px] transition-colors",
                filter === cat.id
                  ? "bg-white/[0.1] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
              )}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            catalog_hash: a8f3c19e
          </span>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            导入 .mvpack
          </button>
        </div>
      </div>

      {/* 2 列自适应网格卡片 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {visiblePacks.map((pack) => {
          // R 级隐私包：严格隐藏内部清单，仅渲染中性摘要卡片
          if (pack.visibility === "hidden") {
            return (
              <article
                key={pack.pack_id}
                className="rounded-xl bg-[#141417] border border-white/[0.07] p-4 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Shield className="w-3.5 h-3.5 text-zinc-500" />
                      <h3 className="text-[14px] font-medium text-zinc-100">
                        扩展素材包
                      </h3>
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.05] font-mono text-[10px] text-zinc-400">
                        {pack.version}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[12px] text-zinc-500">
                      {pack.enabled ? "已启用 · 明细已隐藏" : "已停用 · 明细已隐藏"}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={pack.enabled}
                    onClick={() => onTogglePack(pack.pack_id)}
                    className={cn(
                      "w-9 h-5 rounded-full transition-colors p-0.5 shrink-0",
                      pack.enabled ? "bg-zinc-100" : "bg-zinc-700"
                    )}
                  >
                    <span
                      className={cn(
                        "block w-4 h-4 rounded-full transition-transform",
                        pack.enabled
                          ? "translate-x-4 bg-zinc-950"
                          : "translate-x-0 bg-zinc-300"
                      )}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-white/[0.06] text-[11px] font-mono text-zinc-500">
                  <span>{pack.size}</span>
                  <button
                    type="button"
                    onClick={() => onRemovePack(pack.pack_id)}
                    className="inline-flex items-center gap-1 text-zinc-400 hover:text-rose-400 transition-colors font-sans"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    移除
                  </button>
                </div>
              </article>
            );
          }

          return (
            <article
              key={pack.pack_id}
              className="rounded-xl bg-[#141417] border border-white/[0.07] p-4 flex flex-col justify-between gap-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-[14px] font-medium text-zinc-100">
                      {pack.name}
                    </h3>
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-zinc-400">
                      {CATEGORY_LABELS[pack.category]}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-500">
                      {pack.version}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[12px] text-zinc-400">
                    {pack.itemSummary}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={pack.enabled}
                  onClick={() => onTogglePack(pack.pack_id)}
                  className={cn(
                    "w-9 h-5 rounded-full transition-colors p-0.5 shrink-0",
                    pack.enabled ? "bg-zinc-100" : "bg-zinc-700"
                  )}
                >
                  <span
                    className={cn(
                      "block w-4 h-4 rounded-full transition-transform",
                      pack.enabled
                        ? "translate-x-4 bg-zinc-950"
                        : "translate-x-0 bg-zinc-300"
                    )}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-white/[0.06] text-[11px] font-mono text-zinc-500">
                <span>
                  {pack.pack_id} · {pack.size}
                </span>
                <div className="flex items-center gap-3 font-sans">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-100 transition-colors"
                  >
                    <RefreshCw className="w-3 h-3" />
                    更新
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemovePack(pack.pack_id)}
                    className="inline-flex items-center gap-1 text-zinc-400 hover:text-rose-400 transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                    移除
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
