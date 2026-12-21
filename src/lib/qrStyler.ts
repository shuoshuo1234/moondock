import jsQR from "jsqr";
import QRCode from "qrcode";

export type PaymentBrand = "wechat" | "alipay" | "other";

export interface PaymentBrandStyle {
  brand: PaymentBrand;
  name: string;
  scanHint: string;
  primary: string;
  finderAccent: string;
  softBg: string;
  softBorder: string;
  glowShadow: string;
}

export const PAYMENT_BRAND_STYLES: Record<PaymentBrand, PaymentBrandStyle> = {
  wechat: {
    brand: "wechat",
    name: "微信支付",
    scanHint: "随缘赞赏投喂",
    primary: "#07C160",
    finderAccent: "#06A853",
    softBg: "rgba(7, 193, 96, 0.14)",
    softBorder: "rgba(7, 193, 96, 0.42)",
    glowShadow: "0 0 0 3px rgba(7, 193, 96, 0.16)",
  },
  alipay: {
    brand: "alipay",
    name: "支付宝",
    scanHint: "随缘赞赏投喂",
    primary: "#1677FF",
    finderAccent: "#1668E8",
    softBg: "rgba(22, 119, 255, 0.14)",
    softBorder: "rgba(22, 119, 255, 0.42)",
    glowShadow: "0 0 0 3px rgba(22, 119, 255, 0.16)",
  },
  other: {
    brand: "other",
    name: "扫码赞赏",
    scanHint: "随缘赞赏投喂",
    primary: "#A1A1AA",
    finderAccent: "#18181B",
    softBg: "rgba(255, 255, 255, 0.08)",
    softBorder: "rgba(255, 255, 255, 0.2)",
    glowShadow: "0 0 0 3px rgba(255, 255, 255, 0.08)",
  },
};

export function detectPaymentBrand(
  hintText: string,
  payload?: string | null
): PaymentBrand {
  const p = (payload || "").trim().toLowerCase();
  if (p.startsWith("wxp://") || p.includes("weixin.qq.com") || p.includes("wx.tenpay")) {
    return "wechat";
  }
  if (p.includes("alipay.com") || p.includes("qr.alipay")) {
    return "alipay";
  }
  const h = (hintText || "").toLowerCase();
  if (h.includes("wechat") || h.includes("weixin") || h.includes("微信")) {
    return "wechat";
  }
  if (h.includes("alipay") || h.includes("支付宝")) {
    return "alipay";
  }
  return "other";
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function isInsideFinder(row: number, col: number, count: number): boolean {
  const inTopLeft = row < 7 && col < 7;
  const inTopRight = row < 7 && col >= count - 7;
  const inBottomLeft = row >= count - 7 && col < 7;
  return inTopLeft || inTopRight || inBottomLeft;
}

function drawCenterBrandBadge(
  ctx: CanvasRenderingContext2D,
  brand: PaymentBrand,
  pixelSize: number
) {
  if (brand === "other") return;

  // 严格控制在二维码宽度的 ~20%（面积 <4%，远低于 H 级 30% 容错上限）
  const outerSize = pixelSize * 0.22;
  const outerX = (pixelSize - outerSize) / 2;
  const outerY = (pixelSize - outerSize) / 2;

  // 纯白圆角安全衬底，与周围码点保持清晰隔离
  ctx.fillStyle = "#FFFFFF";
  drawRoundedRect(ctx, outerX, outerY, outerSize, outerSize, outerSize * 0.26);
  ctx.fill();

  const innerSize = outerSize * 0.8;
  const innerX = (pixelSize - innerSize) / 2;
  const innerY = (pixelSize - innerSize) / 2;
  const brandColor = PAYMENT_BRAND_STYLES[brand].primary;

  ctx.save();
  ctx.translate(innerX, innerY);
  const s = innerSize / 100;
  ctx.scale(s, s);

  if (brand === "wechat") {
    // 微信绿圆角底 + 白色微信支付气泡对勾
    ctx.fillStyle = brandColor;
    drawRoundedRect(ctx, 0, 0, 100, 100, 24);
    ctx.fill();

    // 气泡轮廓
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.ellipse(50, 48, 32, 26, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(31, 67);
    ctx.lineTo(24, 80);
    ctx.lineTo(42, 72);
    ctx.closePath();
    ctx.fill();

    // 内部绿色对勾
    ctx.strokeStyle = brandColor;
    ctx.lineWidth = 8.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(36, 48);
    ctx.lineTo(46, 58);
    ctx.lineTo(66, 39);
    ctx.stroke();
  } else if (brand === "alipay") {
    // 支付宝蓝圆角底 + 白色「支」字标志
    ctx.fillStyle = brandColor;
    drawRoundedRect(ctx, 0, 0, 100, 100, 24);
    ctx.fill();

    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 8.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    // 顶部横 + 竖
    ctx.moveTo(26, 30);
    ctx.lineTo(74, 30);
    ctx.moveTo(50, 18);
    ctx.lineTo(50, 42);
    // 中横 + 撇弯钩 + 捺
    ctx.moveTo(30, 43);
    ctx.lineTo(70, 43);
    ctx.bezierCurveTo(66, 62, 54, 74, 38, 79);
    ctx.bezierCurveTo(26, 82, 20, 74, 24, 66);
    ctx.bezierCurveTo(28, 59, 41, 58, 55, 64);
    ctx.lineTo(80, 77);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Render a clean, UI-harmonized QR code from payload with H-level (30%) error correction
 * and a centered WeChat / Alipay brand badge for instant trust and reliable scanning.
 */
export function renderStyledQrDataUrl(
  payload: string,
  brand: PaymentBrand,
  pixelSize = 480
): string {
  const qr = QRCode.create(payload, { errorCorrectionLevel: "H" });
  const count = qr.modules.size;
  const quietModules = 3;
  const totalModules = count + quietModules * 2;
  const cell = pixelSize / totalModules;

  const canvas = document.createElement("canvas");
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, pixelSize, pixelSize);

  const ink = "#18181B";
  const accent = PAYMENT_BRAND_STYLES[brand].finderAccent;

  // Draw data modules with gentle rounding
  ctx.fillStyle = ink;
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (isInsideFinder(row, col, count)) continue;
      if (!qr.modules.get(row, col)) continue;
      const x = (col + quietModules) * cell;
      const y = (row + quietModules) * cell;
      const pad = cell * 0.04;
      drawRoundedRect(
        ctx,
        x + pad,
        y + pad,
        cell - pad * 2,
        cell - pad * 2,
        cell * 0.28
      );
      ctx.fill();
    }
  }

  // Draw the 3 finder patterns cleanly: dark outer rounded ring + brand-colored inner rounded core
  const drawFinder = (startRow: number, startCol: number) => {
    const x = (startCol + quietModules) * cell;
    const y = (startRow + quietModules) * cell;
    const outer = 7 * cell;
    const mid = 5 * cell;
    const inner = 3 * cell;

    ctx.fillStyle = ink;
    drawRoundedRect(ctx, x, y, outer, outer, cell * 1.4);
    ctx.fill();

    ctx.fillStyle = "#FFFFFF";
    drawRoundedRect(ctx, x + cell, y + cell, mid, mid, cell * 0.9);
    ctx.fill();

    ctx.fillStyle = accent;
    drawRoundedRect(ctx, x + 2 * cell, y + 2 * cell, inner, inner, cell * 0.65);
    ctx.fill();
  };

  drawFinder(0, 0);
  drawFinder(0, count - 7);
  drawFinder(count - 7, 0);

  // Center brand icon over H-level QR
  drawCenterBrandBadge(ctx, brand, pixelSize);

  return canvas.toDataURL("image/png");
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith("data:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片加载失败"));
    img.src = src;
  });
}

export interface OptimizedQrResult {
  dataUrl: string;
  brand: PaymentBrand;
  decoded: boolean;
}

/**
 * Automatically decode any uploaded WeChat / Alipay QR poster and re-render it
 * into a clean, uniform, UI-matching QR code. Falls back cleanly to the original image if undecodable.
 */
export async function optimizePaymentQrImage(
  srcUrl: string,
  channelHint: string,
  explicitPayload?: string
): Promise<OptimizedQrResult> {
  const cleanPayload = (explicitPayload || "").trim();
  if (cleanPayload) {
    const brand = detectPaymentBrand(channelHint, cleanPayload);
    return {
      dataUrl: renderStyledQrDataUrl(cleanPayload, brand),
      brand,
      decoded: true,
    };
  }

  const fallbackBrand = detectPaymentBrand(channelHint);
  if (!srcUrl) {
    return { dataUrl: "", brand: fallbackBrand, decoded: false };
  }

  try {
    const img = await loadImageElement(srcUrl);
    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      return { dataUrl: srcUrl, brand: fallbackBrand, decoded: false };
    }
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const found = jsQR(imgData.data, w, h, { inversionAttempts: "dontInvert" });
    if (found?.data) {
      const brand = detectPaymentBrand(channelHint, found.data);
      const styled = renderStyledQrDataUrl(found.data, brand);
      if (styled) {
        return { dataUrl: styled, brand, decoded: true };
      }
    }
  } catch {
    // Fallback to raw image silently
  }

  return { dataUrl: srcUrl, brand: fallbackBrand, decoded: false };
}
