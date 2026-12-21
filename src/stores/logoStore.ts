import { useEffect, useState } from "react";

export interface LogoConfig {
  dockRadius: number;      // 坞槽半径 (默认 8.6)
  dockStroke: number;      // 坞槽粗细 (默认 2.2)
  dockSpan: number;        // 坞槽张角 deg (默认 150)
  moonRadius: number;      // 月牙外圆半径 (默认 4.6)
  moonCutOffset: number;   // 内圆裁切偏移 (默认 2.2)
  moonOffsetY: number;     // 月牙垂直偏移 (默认 -0.55)
  moonRotate: number;      // 月牙倾角 deg (默认 0，完全水平对称居中)
  moonRoundness: number;   // 月牙圆角柔化度 (默认 1.05)
}

export const DEFAULT_LOGO_CONFIG: LogoConfig = {
  dockRadius: 8.6,
  dockStroke: 2.2,
  dockSpan: 150,
  moonRadius: 4.6,
  moonCutOffset: 2.2,
  moonOffsetY: -0.55,
  moonRotate: 0,
  moonRoundness: 1.05,
};

const STORAGE_KEY = "moondock.logo.config.v2";
const UPDATE_EVENT = "moondock:logo-updated";

export function loadLogoConfig(): LogoConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_LOGO_CONFIG;
    return { ...DEFAULT_LOGO_CONFIG, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_LOGO_CONFIG;
  }
}

export function saveLogoConfig(cfg: LogoConfig): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  window.dispatchEvent(new CustomEvent<LogoConfig>(UPDATE_EVENT, { detail: cfg }));
}

export function useLogoConfig(): LogoConfig {
  const [config, setConfig] = useState<LogoConfig>(() => loadLogoConfig());

  useEffect(() => {
    const handler = (e: Event) => {
      const custom = e as CustomEvent<LogoConfig>;
      if (custom.detail) {
        setConfig(custom.detail);
      } else {
        setConfig(loadLogoConfig());
      }
    };
    window.addEventListener(UPDATE_EVENT, handler);
    window.addEventListener("storage", handler);
    return () => {
      window.removeEventListener(UPDATE_EVENT, handler);
      window.removeEventListener("storage", handler);
    };
  }, []);

  return config;
}

export function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

export function describeArc(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
): string {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? "0" : "1";
  return `M ${start.x.toFixed(3)} ${start.y.toFixed(3)} A ${r.toFixed(3)} ${r.toFixed(3)} 0 ${largeArc} 0 ${end.x.toFixed(3)} ${end.y.toFixed(3)}`;
}

/**
 * 精确解析几何计算双圆交集月牙路径：
 * 基准裁切方向为正上方 (-90°)，保证 moonRotate=0 时 100% 左右轴对称居中、绝不偏歪。
 */
export function describeCrescentPath(
  cx: number,
  cy: number,
  outerR: number,
  cutOffset: number
): string {
  const r1 = Math.max(1.5, outerR);
  const r2 = Math.max(1.2, outerR * 0.86);
  const d = Math.min(Math.max(0.65, cutOffset), r1 + r2 - 0.35);

  // 内圆圆心位于正上方 (cx, cy - d)，左右完全镜像对称
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const hSq = Math.max(0.001, r1 * r1 - a * a);
  const h = Math.sqrt(hSq);

  const xm = cx;
  const ym = cy - a;

  // p1 为右侧角点，p2 为左侧角点
  const p1 = { x: xm + h, y: ym };
  const p2 = { x: xm - h, y: ym };

  // 外圆优弧顺时针绕过底部圆润主体，内圆劣弧逆时针挖出顶部月牙凹槽
  return [
    `M ${p1.x.toFixed(3)} ${p1.y.toFixed(3)}`,
    `A ${r1.toFixed(3)} ${r1.toFixed(3)} 0 1 1 ${p2.x.toFixed(3)} ${p2.y.toFixed(3)}`,
    `A ${r2.toFixed(3)} ${r2.toFixed(3)} 0 0 0 ${p1.x.toFixed(3)} ${p1.y.toFixed(3)}`,
    "Z",
  ].join(" ");
}

export function buildStaticSvg(cfg: LogoConfig, size = 24): string {
  const cx = 12;
  const cy = 12;
  const halfSpan = cfg.dockSpan / 2;
  const dockPath = describeArc(cx, cy, cfg.dockRadius, 180 - halfSpan, 180 + halfSpan);
  const moonCy = cy + cfg.moonOffsetY;
  const crescentPath = describeCrescentPath(cx, moonCy, cfg.moonRadius, cfg.moonCutOffset);
  const strokeWidth = size <= 18 ? +(cfg.dockStroke * 1.12).toFixed(3) : cfg.dockStroke;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none">
  <path d="${dockPath}" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" />
  <g transform="rotate(${cfg.moonRotate} ${cx} ${moonCy.toFixed(2)})">
    <path d="${crescentPath}" fill="currentColor" stroke="currentColor" stroke-width="${cfg.moonRoundness}" stroke-linejoin="round" stroke-linecap="round" />
  </g>
</svg>`;
}
