import { formatPktDateTime } from "@/lib/format";
import type { ConfirmedReceipt } from "@/lib/types";

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

/**
 * Render a high-contrast 2x scale PNG receipt card for WhatsApp sharing.
 * Uses Khata Agent's emerald/amber palette and includes all 6 required fields.
 */
export function downloadReceiptPng(receipt: ConfirmedReceipt): void {
  const scale = 2;
  const width = 440;
  const padding = 24;
  const innerWidth = width - padding * 2;

  const tempCanvas = document.createElement("canvas");
  const tCtx = tempCanvas.getContext("2d");
  if (!tCtx) return;

  tCtx.font = "600 14px system-ui, -apple-system, sans-serif";
  const itemsText =
    (receipt.items || [])
      .map((item) => {
        const qtyPart =
          item.qty !== null && item.qty !== undefined && item.qty !== ""
            ? `${item.qty}${item.unit ? ` ${item.unit}` : ""} `
            : "";
        return `${qtyPart}${item.name} (Rs. ${Number(item.amount || 0).toLocaleString("en-PK")})`;
      })
      .join(", ") || "Khata Entry";
  const itemLines = wrapText(tCtx, itemsText, innerWidth - 24);

  const hasNewBalance =
    (receipt.kind === "udhaar" || receipt.kind === "payment") &&
    receipt.new_balance !== null;

  // Compute dynamic height so nothing ever clips
  const height = 390 + itemLines.length * 22 + (hasNewBalance ? 48 : 0);

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.scale(scale, scale);

  // Background
  ctx.fillStyle = "#FDF6E9";
  ctx.fillRect(0, 0, width, height);

  // Card container with hard emerald border + shadow
  const cardX = 14;
  const cardY = 14;
  const cardW = width - 28;
  const cardH = height - 28;

  ctx.fillStyle = "#2D1F0E";
  ctx.fillRect(cardX + 5, cardY + 5, cardW, cardH);

  ctx.fillStyle = "#FFFEF8";
  ctx.fillRect(cardX, cardY, cardW, cardH);
  ctx.strokeStyle = "#0A513B";
  ctx.lineWidth = 3;
  ctx.strokeRect(cardX, cardY, cardW, cardH);

  // Header band
  ctx.fillStyle = "#0A513B";
  ctx.fillRect(cardX, cardY, cardW, 72);

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "800 19px system-ui, -apple-system, sans-serif";
  ctx.fillText("Bismillah Kiryana Store", cardX + 18, cardY + 32);

  ctx.fillStyle = "#FBBF24"; // amber accent
  ctx.font = "700 12px system-ui, -apple-system, sans-serif";
  const kindLabel =
    receipt.kind === "udhaar"
      ? "UDHAAR RECEIPT"
      : receipt.kind === "payment"
      ? "WASOOLI RECEIPT"
      : "ROZNAMCHA KHARCH";
  ctx.fillText(`${kindLabel} · #${receipt.shortId}`, cardX + 18, cardY + 54);

  let y = cardY + 98;

  // Customer name + area
  ctx.fillStyle = "#44403C";
  ctx.font = "700 11px system-ui, -apple-system, sans-serif";
  ctx.fillText("GAHAK / KHATA", cardX + 18, y);
  y += 20;

  ctx.fillStyle = "#2D1F0E";
  ctx.font = "800 16px system-ui, -apple-system, sans-serif";
  const whoText = receipt.customer_name
    ? `${receipt.customer_name}${receipt.area ? ` (${receipt.area})` : ""}`
    : "Bismillah Kiryana Store — Dukaan Kharch";
  ctx.fillText(whoText, cardX + 18, y);
  y += 26;

  // Large Amount box
  ctx.fillStyle = "#ECFDF5";
  ctx.fillRect(cardX + 18, y, cardW - 36, 70);
  ctx.strokeStyle = "#0F6B4E";
  ctx.lineWidth = 2;
  ctx.strokeRect(cardX + 18, y, cardW - 36, 70);

  ctx.fillStyle = "#065F46";
  ctx.font = "700 11px system-ui, -apple-system, sans-serif";
  ctx.fillText("KUL RAQAM", cardX + 30, y + 20);

  ctx.fillStyle = "#0A513B";
  ctx.font = "900 30px system-ui, -apple-system, sans-serif";
  ctx.fillText(`Rs. ${Number(receipt.total || 0).toLocaleString("en-PK")}`, cardX + 30, y + 54);
  y += 88;

  // New balance (if applicable)
  if (hasNewBalance && receipt.new_balance !== null) {
    ctx.fillStyle = "#FEF3C7";
    ctx.fillRect(cardX + 18, y, cardW - 36, 38);
    ctx.strokeStyle = "#D97706";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cardX + 18, y, cardW - 36, 38);

    ctx.fillStyle = "#2D1F0E";
    ctx.font = "800 14px system-ui, -apple-system, sans-serif";
    ctx.fillText(
      `Naya Balance: Rs. ${Number(receipt.new_balance).toLocaleString("en-PK")}`,
      cardX + 30,
      y + 24
    );
    y += 52;
  }

  // Items
  ctx.fillStyle = "#44403C";
  ctx.font = "700 11px system-ui, -apple-system, sans-serif";
  ctx.fillText("TAFSEEL / ITEMS", cardX + 18, y);
  y += 18;

  ctx.fillStyle = "#2D1F0E";
  ctx.font = "600 14px system-ui, -apple-system, sans-serif";
  for (const line of itemLines) {
    ctx.fillText(line, cardX + 18, y);
    y += 22;
  }
  y += 8;

  // Divider
  ctx.strokeStyle = "#E8DCC3";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cardX + 18, y);
  ctx.lineTo(cardX + cardW - 18, y);
  ctx.stroke();
  y += 20;

  // Date/time & Receipt ID
  ctx.fillStyle = "#44403C";
  ctx.font = "600 12px system-ui, -apple-system, sans-serif";
  ctx.fillText(`Waqt: ${formatPktDateTime(receipt.timestamp)}`, cardX + 18, y);
  y += 18;
  ctx.fillText(`Receipt ID: ${receipt.txId}`, cardX + 18, y);
  y += 24;

  // Footer
  ctx.fillStyle = "#0F6B4E";
  ctx.font = "700 11px system-ui, -apple-system, sans-serif";
  ctx.fillText("Khata Agent — GDG Live Pakistan", cardX + 18, y);

  const link = document.createElement("a");
  link.download = `khata-receipt-${receipt.shortId}.png`;
  link.href = canvas.toDataURL("image/png");
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
