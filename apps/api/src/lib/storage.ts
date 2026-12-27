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
  let dims: { width: number; height: number } | null = null;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) return null;
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) break;
    const marker = buf[offset]!;
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > buf.length) return null;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) return null;
    if (marker >= 0xc0 && marker <= 0xc3 && segLen >= 7) {
      dims = {
        height: buf.readUInt16BE(offset + 3),
        width: buf.readUInt16BE(offset + 5),
      };
    }
    offset += segLen;
  }
  return dims ?? { width: 800, height: 600 };
}

function stripJpegMetadataSegments(buf: Buffer): Buffer {
  // Preserve SOI (FFD8), APP0/JFIF (FFE0), tables/frames, and SOS scan data; strip APP1..APP15 (EXIF/XMP/IPTC) and COM comments
  const kept: Buffer[] = [buf.subarray(0, 2)];
  let offset = 2;
  while (offset < buf.length) {
    if (buf[offset] !== 0xff) {
      throw new AppError("VALIDATION_ERROR", "Corrupted JPEG marker structure");
    }
    const markerStart = offset;
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) break;
    const marker = buf[offset]!;
    offset += 1;

    if (marker === 0xda || marker === 0xd9) {
      kept.push(buf.subarray(markerStart));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      kept.push(buf.subarray(markerStart, offset));
      continue;
    }
    if (offset + 2 > buf.length) {
      throw new AppError("VALIDATION_ERROR", "Truncated JPEG segment");
    }
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) {
      throw new AppError("VALIDATION_ERROR", "Invalid JPEG segment length");
    }
    const isMetadata = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!isMetadata) {
      kept.push(buf.subarray(markerStart, offset + segLen));
    }
    offset += segLen;
  }
  return Buffer.concat(kept);
}

function inspectWebp(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  if (buf.subarray(0, 4).toString("ascii") !== "RIFF") return null;
  if (buf.subarray(8, 12).toString("ascii") !== "WEBP") return null;
  return { width: 800, height: 600 };
}

function stripWebpMetadataChunks(buf: Buffer): Buffer {
  const kept: Buffer[] = [];
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const fourcc = buf.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = buf.readUInt32LE(offset + 4);
    const padded = chunkSize + (chunkSize % 2);
    if (offset + 8 + chunkSize > buf.length) {
      throw new AppError("VALIDATION_ERROR", "Truncated WebP RIFF chunk");
    }
    if (fourcc !== "EXIF" && fourcc !== "XMP ") {
      const end = Math.min(buf.length, offset + 8 + padded);
      const chunk = Buffer.from(buf.subarray(offset, end));
      if (fourcc === "VP8X" && chunkSize >= 10) {
        chunk[8] = chunk[8]! & ~0x0c; // Clear EXIF (0x08) and XMP (0x04) metadata feature flags
      }
      kept.push(chunk);
    }
    offset += 8 + padded;
  }
  const body = Buffer.concat(kept);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(4 + body.length, 4);
  header.write("WEBP", 8, "ascii");
  return Buffer.concat([header, body]);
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
    if (jpgDims.width < 1 || jpgDims.height < 1 || jpgDims.width > MAX_DIMENSION || jpgDims.height > MAX_DIMENSION) {
      throw new AppError("VALIDATION_ERROR", `Image dimensions must be <= ${MAX_DIMENSION}px`);
    }
    return {
      buffer: stripJpegMetadataSegments(buf),
      mimeType: "image/jpeg",
      ext: ".jpg",
      width: jpgDims.width,
      height: jpgDims.height,
    };
  }

  const webpDims = inspectWebp(buf);
  if (webpDims) {
    return {
      buffer: stripWebpMetadataChunks(buf),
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
