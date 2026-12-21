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
    scanHint: "微信扫一扫",
    primary: "#07C160",
    finderAccent: "#06A853",
    softBg: "rgba(7, 193, 96, 0.14)",
    softBorder: "rgba(7, 193, 96, 0.42)",
    glowShadow: "0 0 0 3px rgba(7, 193, 96, 0.16)",
  },
  alipay: {
    brand: "alipay",
    name: "支付宝",
    scanHint: "支付宝扫一扫",
    primary: "#1677FF",
    finderAccent: "#1668E8",
    softBg: "rgba(22, 119, 255, 0.14)",
    softBorder: "rgba(22, 119, 255, 0.42)",
    glowShadow: "0 0 0 3px rgba(22, 119, 255, 0.16)",
  },
  other: {
    brand: "other",
    name: "扫码赞赏",
    scanHint: "手机扫一扫",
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

/**
 * Render a clean, UI-harmonized QR code from payload with subtle brand-colored finder cores.
 * Maintains full quiet zone and high contrast so WeChat / Alipay scan instantly.
 */
export function renderStyledQrDataUrl(
  payload: string,
  brand: PaymentBrand,
  pixelSize = 480
): string {
  const qr = QRCode.create(payload, { errorCorrectionLevel: "M" });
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
