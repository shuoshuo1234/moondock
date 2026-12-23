import { getEffectiveModelPath } from "./imageModelsCatalog";

export interface ComfySizePreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

export const COMFY_SIZE_PRESETS: ComfySizePreset[] = [
  { id: "1024x1024", label: "1:1 方图 (1024×1024)", width: 1024, height: 1024 },
  { id: "768x1024", label: "3:4 立绘 (768×1024)", width: 768, height: 1024 },
  { id: "832x1248", label: "2:3 竖图 (832×1248)", width: 832, height: 1248 },
  { id: "1024x768", label: "4:3 横图 (1024×768)", width: 1024, height: 768 },
  { id: "1280x720", label: "16:9 横幅 (1280×720)", width: 1280, height: 720 },
  { id: "custom", label: "自定义宽高", width: 1024, height: 1024 },
];

export type MossWorkflowPresetId = "2step" | "4step";

export interface MossWorkflowPreset {
  id: MossWorkflowPresetId;
  label: string;
  shortLabel: string;
  sigmas: string;
  loraName: string;
  filenamePrefix: string;
  stepsTitle: string;
}

export const MOSS_WORKFLOW_PRESETS: MossWorkflowPreset[] = [
  {
    id: "2step",
    label: "2步",
    shortLabel: "2步极速",
    sigmas: "1.0, 0.91, 0.0",
    loraName: "moss\\加速\\sft\\moss_sft_2step_rank_64_lora_comfyui.safetensors",
    filenamePrefix: "moondock_moss_2step",
    stepsTitle: "MOSS · 2 steps",
  },
  {
    id: "4step",
    label: "4步",
    shortLabel: "4步精绘",
    sigmas: "1.0, 0.91, 0.717, 0.024, 0.0",
    loraName: "moss\\加速\\sft\\moss_sft_4step_rank_64_lora_comfyui.safetensors",
    filenamePrefix: "moondock_moss_4step",
    stepsTitle: "MOSS · 4 steps",
  },
];

export function getMossWorkflowPreset(id?: string | null): MossWorkflowPreset {
  return (
    MOSS_WORKFLOW_PRESETS.find((p) => p.id === id) ?? MOSS_WORKFLOW_PRESETS[0]
  );
}

export interface ChassisGroup {
  id: string;
  label: string;
  tags: string[];
}

export const CHASSIS_CORPUS_GROUPS: ChassisGroup[] = [
  {
    id: "species",
    label: "种族 / 物种",
    tags: [
      "人类",
      "兽人",
      "熊猫兽人",
      "猫耳兽人",
      "犬狼兽人",
      "龙族",
      "精灵",
      "恶魔",
      "天使",
      "鬼魂幽灵",
      "机械人偶",
      "史莱姆拟人",
    ],
  },
  {
    id: "age",
    label: "年龄区间",
    tags: ["婴幼儿", "幼年", "少年", "青年", "成年", "中年", "老年"],
  },
  {
    id: "build",
    label: "体型轮廓",
    tags: ["娇小", "纤瘦", "标准体型", "微胖", "圆润肉感", "壮硕肌肉", "高挑"],
  },
  {
    id: "ratio",
    label: "头身比例",
    tags: [
      "二头身Q版",
      "三头身萌系",
      "四头身",
      "五头身",
      "六头身",
      "七头身以上",
      "头身比1:2",
      "比例1:1:1",
    ],
  },
  {
    id: "texture",
    label: "材质与状态",
    tags: [
      "毛绒质感",
      "蓬松兽毛",
      "细密鳞片",
      "半透明灵体",
      "幽光漂浮",
      "光滑肌理",
      "金属机械感",
      "瓷器光泽",
      "湿润反光",
    ],
  },
];

export interface StylePreset {
  id: string;
  name: string;
  tag: string;
}

export const STYLE_PRESETS: StylePreset[] = [
  { id: "anime-cel", name: "日系赛璐璐", tag: "日系高清二次元赛璐璐动画画风，线条干净利落" },
  { id: "anime-soft", name: "厚涂轻水彩", tag: "日系精致厚涂插画，柔和通透水彩光影" },
  { id: "semi-real", name: "半厚涂电影感", tag: "半写实精致插画，电影级体积光与细腻皮肤质感" },
  { id: "chibi", name: "软萌 Q 版", tag: "可爱二头身 Q 版盲盒插画，柔和糖果光影" },
  { id: "ink", name: "国风水墨", tag: "新中式国风插画，淡雅工笔与水墨晕染质感" },
  { id: "photo", name: "写实人像摄影", tag: "35mm 电影胶片人像摄影，自然景深与真实光影" },
];

// 与酒馆月声插件端（index.js 默认配置）保持完全一致的基础立绘模板
export const PORTRAIT_PROMPT_TEMPLATE =
  "solo，全身立绘，正面站姿，双手自然下垂，纯色干净背景，五官清晰，平视镜头";

export interface PortraitTemplatePreset {
  id: string;
  name: string;
  content: string;
  builtin?: boolean;
}

export const DEFAULT_PORTRAIT_TEMPLATES: PortraitTemplatePreset[] = [
  {
    id: "builtin-portrait-base",
    name: "基础立绘模板",
    content: PORTRAIT_PROMPT_TEMPLATE,
    builtin: true,
  },
];

/**
 * 与插件端 comfyui-studio.js 完全一致的默认 MOSS + SnapRef 工作流节点清单
 */
export interface RequiredComfyNode {
  classType: string;
  label: string;
  required: boolean;
}

export const MOSS_WORKFLOW_REQUIRED_NODES: RequiredComfyNode[] = [
  { classType: "SnapRefMoss", label: "SnapRefMoss（角色参考核心节点）", required: true },
  { classType: "EmptyFlux2LatentImage", label: "EmptyFlux2LatentImage（MOSS / FLUX.2 Latent）", required: true },
  { classType: "UNETLoader", label: "UNETLoader（MOSS-Image SFT 主模型加载）", required: true },
  { classType: "CLIPLoader", label: "CLIPLoader（Qwen3.5 9B 文本编码器）", required: true },
  { classType: "VAELoader", label: "VAELoader（FLUX.2 VAE）", required: true },
  { classType: "LoraLoaderModelOnly", label: "LoraLoaderModelOnly（加速与额外 LoRA）", required: true },
  { classType: "SamplerCustomAdvanced", label: "SamplerCustomAdvanced（高级采样器）", required: true },
];

export function alignDim16(val: number, fallback = 1024): number {
  const n = Math.round(Number(val) || fallback);
  const clamped = Math.max(256, Math.min(2048, n));
  return Math.round(clamped / 16) * 16;
}

export function buildDefaultMossWorkflow(options: {
  prompt: string;
  width: number;
  height: number;
  seed: number;
  workflowPreset?: MossWorkflowPresetId;
  strength?: number;
  fidelity?: number;
  hasReference?: boolean;
  extraLora?: string;
  loraStrength?: number;
  extraLora2?: string;
  loraStrength2?: number;
}): Record<string, unknown> {
  const preset = getMossWorkflowPreset(options.workflowPreset);
  const unetPath = getEffectiveModelPath(
    "moss-unet-int8",
    "moss\\moss_image_sft_int8_convrot.safetensors"
  );
  const clipPath = getEffectiveModelPath(
    "moss-clip-qwen",
    "qwen3.5_9b_w4a8_gptq.safetensors"
  );
  const vaePath = getEffectiveModelPath(
    "moss-vae-flux2",
    "flux2-vae.safetensors"
  );
  const snaprefPath = getEffectiveModelPath(
    "moss-snapref-pre1",
    "snapref_moss_v1_pre1.safetensors"
  );
  const speedLoraId = preset.id === "4step" ? "moss-lora-4step" : "moss-lora-2step";
  const speedLoraPath = getEffectiveModelPath(speedLoraId, preset.loraName);

  const workflow: Record<string, any> = {
    "1": {
      inputs: { filename_prefix: preset.filenamePrefix, images: ["2", 0] },
      class_type: "SaveImage",
      _meta: { title: "Output" },
    },
    "2": {
      inputs: { samples: ["10", 0], vae: ["5", 0] },
      class_type: "VAEDecode",
      _meta: { title: "Decode (MOSS VAE)" },
    },
    "3": {
      inputs: { width: ["19", 0], height: ["15", 0], batch_size: 1 },
      class_type: "EmptyFlux2LatentImage",
      _meta: { title: "MOSS latent (size)" },
    },
    "4": {
      inputs: {
        clip_name: clipPath,
        type: "moss_image",
        device: "default",
      },
      class_type: "CLIPLoader",
      _meta: { title: "Load MOSS text encoder (Qwen3.5 9B)" },
    },
    "5": {
      inputs: { vae_name: vaePath },
      class_type: "VAELoader",
      _meta: { title: "Load MOSS VAE (FLUX.2, small decoder)" },
    },
    "6": {
      inputs: { sigmas: preset.sigmas },
      class_type: "ManualSigmas",
      _meta: { title: `${preset.id} schedule` },
    },
    "7": {
      inputs: {
        adapter: snaprefPath,
        reference_1: "none",
        strength: options.hasReference ? options.strength ?? 1 : 1,
        fidelity: options.hasReference ? options.fidelity ?? 1 : 1,
        weight_1: 1,
        reference_2: "none",
        weight_2: 1,
        reference_3: "none",
        weight_3: 1,
        reference_4: "none",
        weight_4: 1,
        model: ["8", 0],
        vae: ["5", 0],
      },
      class_type: "SnapRefMoss",
      _meta: { title: "SnapRef Moss" },
    },
    "8": {
      inputs: {
        lora_name: speedLoraPath,
        strength_model: 1,
        model: ["17", 0],
      },
      class_type: "LoraLoaderModelOnly",
      _meta: { title: `${preset.id} LoRA (strength 1.0, keep it)` },
    },
    "9": {
      inputs: { sampler_name: "euler" },
      class_type: "KSamplerSelect",
      _meta: { title: "Sampler: euler" },
    },
    "10": {
      inputs: {
        noise: ["12", 0],
        guider: ["14", 0],
        sampler: ["9", 0],
        sigmas: ["6", 0],
        latent_image: ["3", 0],
      },
      class_type: "SamplerCustomAdvanced",
      _meta: { title: preset.stepsTitle },
    },
    "11": {
      inputs: { value: options.prompt },
      class_type: "PrimitiveStringMultiline",
      _meta: { title: "Prompt" },
    },
    "12": {
      inputs: { noise_seed: options.seed },
      class_type: "RandomNoise",
      _meta: { title: "Seed" },
    },
    "14": {
      inputs: { model: ["7", 0], conditioning: ["18", 0] },
      class_type: "BasicGuider",
      _meta: { title: "CFG 1: no negative pass" },
    },
    "15": {
      inputs: { value: alignDim16(options.height, 1024) },
      class_type: "PrimitiveInt",
      _meta: { title: "Height (multiple of 16)" },
    },
    "17": {
      inputs: {
        unet_name: unetPath,
        weight_dtype: "default",
      },
      class_type: "UNETLoader",
      _meta: { title: "Load MOSS-Image SFT" },
    },
    "18": {
      inputs: { text: ["11", 0], clip: ["4", 0] },
      class_type: "CLIPTextEncode",
      _meta: { title: "Prompt → MOSS conditioning" },
    },
    "19": {
      inputs: { value: alignDim16(options.width, 768) },
      class_type: "PrimitiveInt",
      _meta: { title: "Width (multiple of 16)" },
    },
  };

  let lastModelRef: [string, number] = ["8", 0];
  if (options.extraLora) {
    workflow["20"] = {
      inputs: {
        lora_name: options.extraLora,
        strength_model: options.loraStrength ?? 0.85,
        model: lastModelRef,
      },
      class_type: "LoraLoaderModelOnly",
      _meta: { title: "Extra LoRA 1" },
    };
    lastModelRef = ["20", 0];
  }
  if (options.extraLora2) {
    workflow["21"] = {
      inputs: {
        lora_name: options.extraLora2,
        strength_model: options.loraStrength2 ?? 0.85,
        model: lastModelRef,
      },
      class_type: "LoraLoaderModelOnly",
      _meta: { title: "Extra LoRA 2" },
    };
    lastModelRef = ["21", 0];
  }

  workflow["7"].inputs.model = lastModelRef;
  if (!options.hasReference) {
    workflow["14"].inputs.model = lastModelRef;
  }

  return workflow;
}

export type ComfyModelLists = Record<string, string[]>;

export async function fetchComfyModelLists(
  comfyUrl: string
): Promise<ComfyModelLists> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<ComfyModelLists>("fetch_comfy_model_lists", {
      comfyUrl,
    });
  } catch {
    return {};
  }
}

function matchModelChoice(current: string, choices: string[]): string | null {
  if (!current || choices.length === 0) return null;
  if (choices.includes(current)) return current;

  const normCurrent = current.replace(/\\/g, "/").toLowerCase();
  const exactNorm = choices.find(
    (c) => c.replace(/\\/g, "/").toLowerCase() === normCurrent
  );
  if (exactNorm) return exactNorm;

  const baseName = normCurrent.split("/").pop() || normCurrent;
  const byBase = choices.find(
    (c) => (c.replace(/\\/g, "/").toLowerCase().split("/").pop() || "") === baseName
  );
  return byBase ?? null;
}

/**
 * 提交 ComfyUI 前按 ComfyUI 实际扫描到的模型清单自动纠偏路径，
 * 彻底解决用户把模型放在根目录或自定义子目录时出现 Value not in list 报错。
 */
export function reconcileWorkflowModelsWithComfy(
  workflow: Record<string, unknown>,
  lists: ComfyModelLists
): number {
  const fieldMap: Array<{ classType: string; field: string; key: string }> = [
    { classType: "UNETLoader", field: "unet_name", key: "UNETLoader.unet_name" },
    { classType: "CLIPLoader", field: "clip_name", key: "CLIPLoader.clip_name" },
    { classType: "VAELoader", field: "vae_name", key: "VAELoader.vae_name" },
    {
      classType: "LoraLoaderModelOnly",
      field: "lora_name",
      key: "LoraLoaderModelOnly.lora_name",
    },
    { classType: "SnapRefMoss", field: "adapter", key: "SnapRefMoss.adapter" },
  ];

  let adjusted = 0;
  for (const node of Object.values(workflow)) {
    if (!node || typeof node !== "object") continue;
    const n = node as { class_type?: string; inputs?: Record<string, unknown> };
    if (!n.class_type || !n.inputs) continue;
    for (const rule of fieldMap) {
      if (n.class_type !== rule.classType) continue;
      const choices = lists[rule.key];
      const curVal = n.inputs[rule.field];
      if (!choices || choices.length === 0 || typeof curVal !== "string") continue;
      const matched = matchModelChoice(curVal, choices);
      if (matched && matched !== curVal) {
        n.inputs[rule.field] = matched;
        adjusted += 1;
      }
    }
  }
  return adjusted;
}
