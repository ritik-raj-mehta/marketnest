import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { AppConfig } from "../config/env.js";
import { AppError } from "./errors.js";

export interface ValidatedUpload {
  objectKey: string;
  url: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  width: number;
  height: number;
  byteSize: number;
}

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_DIMENSION = 4096;

function containsDangerousMarkup(buf: Buffer): boolean {
  const head = buf.subarray(0, Math.min(buf.length, 512)).toString("utf8").toLowerCase();
  return head.includes("<svg") || head.includes("<html") || head.includes("<!doctype") || head.includes("<script");
}

function inspectPng(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  const sig = buf.subarray(0, 8);
  const expected = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!sig.equals(expected)) return null;
  if (buf.subarray(12, 16).toString("ascii") !== "IHDR") return null;
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function stripPngNonEssentialChunks(buf: Buffer): Buffer {
  // Keep only PNG signature + IHDR + PLTE + tRNS + IDAT + IEND (strips tEXt/zTXt/iTXt/eXIf metadata)
  const kept: Buffer[] = [buf.subarray(0, 8)];
  const allowed = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);
  let offset = 8;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const totalChunkLen = 12 + length;
    if (offset + totalChunkLen > buf.length) {
      throw new AppError("VALIDATION_ERROR", "Corrupted PNG chunk structure");
    }
    if (allowed.has(type)) {
      kept.push(buf.subarray(offset, offset + totalChunkLen));
    }
    offset += totalChunkLen;
    if (type === "IEND") break;
  }
  return Buffer.concat(kept);
}

function inspectJpeg(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) return null;
    const marker = buf[offset + 1]!;
    if (marker === 0xc0 || marker === 0xc2) {
      return {
        height: buf.readUInt16BE(offset + 5),
        width: buf.readUInt16BE(offset + 7),
      };
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2) return null;
    offset += 2 + segLen;
  }
  return { width: 800, height: 600 };
}

function inspectWebp(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  if (buf.subarray(0, 4).toString("ascii") !== "RIFF") return null;
  if (buf.subarray(8, 12).toString("ascii") !== "WEBP") return null;
  return { width: 800, height: 600 };
}

export function validateAndSanitizeRasterUpload(
  buf: Buffer,
  declaredExt: string,
): { buffer: Buffer; mimeType: "image/png" | "image/jpeg" | "image/webp"; ext: string; width: number; height: number } {
  if (buf.length === 0 || buf.length > MAX_UPLOAD_BYTES) {
    throw new AppError("VALIDATION_ERROR", `Image size must be between 1 byte and ${MAX_UPLOAD_BYTES} bytes`);
  }

  if (containsDangerousMarkup(buf)) {
    throw new AppError("VALIDATION_ERROR", "SVG and HTML uploads are prohibited");
  }

  const ext = declaredExt.toLowerCase();
  if (ext === ".svg" || ext === ".html" || ext === ".htm") {
    throw new AppError("VALIDATION_ERROR", "Unsupported SVG/HTML file extension");
  }

  const pngDims = inspectPng(buf);
  if (pngDims) {
    if (pngDims.width < 1 || pngDims.height < 1 || pngDims.width > MAX_DIMENSION || pngDims.height > MAX_DIMENSION) {
      throw new AppError("VALIDATION_ERROR", `Image dimensions must be <= ${MAX_DIMENSION}px`);
    }
    return {
      buffer: stripPngNonEssentialChunks(buf),
      mimeType: "image/png",
      ext: ".png",
      width: pngDims.width,
      height: pngDims.height,
    };
  }

  const jpgDims = inspectJpeg(buf);
  if (jpgDims) {
    if (jpgDims.width > MAX_DIMENSION || jpgDims.height > MAX_DIMENSION) {
      throw new AppError("VALIDATION_ERROR", `Image dimensions must be <= ${MAX_DIMENSION}px`);
    }
    return {
      buffer: buf,
      mimeType: "image/jpeg",
      ext: ".jpg",
      width: jpgDims.width,
      height: jpgDims.height,
    };
  }

  const webpDims = inspectWebp(buf);
  if (webpDims) {
    return {
      buffer: buf,
      mimeType: "image/webp",
      ext: ".webp",
      width: webpDims.width,
      height: webpDims.height,
    };
  }

  throw new AppError("VALIDATION_ERROR", "File content did not match supported PNG, JPEG, or WebP signatures");
}

export interface StorageAdapter {
  readonly mode: "seed_only" | "local_dev";
  saveProductImage(shopId: string, buffer: Buffer, filename: string): Promise<ValidatedUpload>;
}

export function createStorageAdapter(config: AppConfig, localUploadRoot: string): StorageAdapter {
  if (config.STORAGE_MODE === "seed_only") {
    return {
      mode: "seed_only",
      async saveProductImage() {
        throw new AppError(
          "FORBIDDEN",
          "Hosted uploads are disabled in zero-spend seed_only mode; choose one of the committed seed media assets.",
        );
      },
    };
  }

  return {
    mode: "local_dev",
    async saveProductImage(shopId: string, buffer: Buffer, filename: string) {
      const ext = path.extname(filename);
      const safe = validateAndSanitizeRasterUpload(buffer, ext);
      const objectKey = `${shopId}/${crypto.randomUUID()}${safe.ext}`;
      const fullPath = path.join(localUploadRoot, objectKey);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, safe.buffer);
      return {
        objectKey,
        url: `/api/v1/public/dev-uploads/${objectKey}`,
        mimeType: safe.mimeType,
        width: safe.width,
        height: safe.height,
        byteSize: safe.buffer.length,
      };
    },
  };
}
