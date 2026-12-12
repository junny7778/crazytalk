import { BadRequestException, Body, Controller, Get, NotFoundException, Param, PayloadTooLargeException, Post, Query, Req, Res } from "@nestjs/common";
import { createWriteStream, createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { IncomingMessage, ServerResponse } from "node:http";
import { mkdir, open, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { optionalIdentities, requireIdentity } from "../auth";
import { scopeState } from "../../../../packages/shared/src/access";
import { database, readStateReadOnly } from "../store";
import { randomUUID } from "node:crypto";
import { attachmentOss, attachmentPublicOss, newAttachmentBucket } from "./attachment-oss";
import { extractFileIds } from "./file-access";

const THUMB_PROCESS = "image/resize,w_480,m_lfit/quality,q_80/format,webp";
const MAX_VISIBLE_FILES_CACHE = 200;
const visibleFilesCache = new Map<string, Set<string>>();

function cacheVisibleFiles(key: string, ids: Set<string>) {
  if (visibleFilesCache.size >= MAX_VISIBLE_FILES_CACHE) {
    const oldest = visibleFilesCache.keys().next().value;
    if (oldest !== undefined) visibleFilesCache.delete(oldest);
  }
  visibleFilesCache.set(key, ids);
}

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_PDF_BYTES = 30 * 1024 * 1024;
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const RAW_ALLOWED_MIMES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
  "application/pdf",
] as const;
const TRAINING_ALLOWED_MIMES = [
  "application/pdf",
  "video/mp4",
  "video/webm",
] as const;

function maxBytesForMime(mime: string) {
  if (mime.startsWith("video/")) return MAX_VIDEO_BYTES;
  if (mime === "application/pdf") return MAX_PDF_BYTES;
  return MAX_IMAGE_BYTES;
}

function sizeLimitMessageForMime(mime: string) {
  if (mime.startsWith("video/")) return "视频大小不能超过 500 MB";
  if (mime === "application/pdf") return "PDF 文件大小不能超过 30 MB";
  return "图片大小不能超过 10 MB";
}

export function hasValidTrainingSignature(mime: string, header: Buffer): boolean {
  if (mime === "application/pdf") {
    return header.length >= 5 && header.subarray(0, 5).toString("ascii") === "%PDF-";
  }
  if (mime === "video/mp4") {
    return header.length >= 8 && header.subarray(4, 8).toString("ascii") === "ftyp";
  }
  if (mime === "video/webm") {
    return (
      header.length >= 4 &&
      header[0] === 0x1a &&
      header[1] === 0x45 &&
      header[2] === 0xdf &&
      header[3] === 0xa3
    );
  }
  return false;
}

const uploadSchema = z.object({ data: z.string().regex(/^data:((image\/(png|jpeg|webp|gif)|video\/(mp4|webm)|application\/pdf));base64,[A-Za-z0-9+/]+=*$/) });
@Controller("files")
export class FilesController {
  @Post()
  async upload(@Req() request: IncomingMessage, @Body() body: unknown) {
    const identity = await requireIdentity(request, true);
    const input = uploadSchema.parse(body);
    const comma = input.data.indexOf(",");
    const mime = input.data.slice(5, input.data.indexOf(";"));
    const bytes = Buffer.from(input.data.slice(comma + 1), "base64");
    if (bytes.length > maxBytesForMime(mime)) {
      throw new PayloadTooLargeException(sizeLimitMessageForMime(mime));
    }
    return this.save(identity.accountId, mime, Readable.from([bytes]));
  }

  @Post("raw")
  async uploadRaw(@Req() request: IncomingMessage, @Query("scope") scope?: string) {
    const identity = await requireIdentity(request, true);
    const rawType = String(request.headers["content-type"] ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    const isTraining = scope === "training";
    const parsed = isTraining
      ? z.enum(TRAINING_ALLOWED_MIMES).safeParse(rawType)
      : z.enum(RAW_ALLOWED_MIMES).safeParse(rawType);
    if (!parsed.success) {
      throw new BadRequestException(
        isTraining
          ? "培训资料仅支持 PDF 文档或 MP4/WebM 视频"
          : "不支持的文件格式",
      );
    }
    const mime = parsed.data;
    const contentLengthHeader = Number(request.headers["content-length"]);
    if (
      Number.isFinite(contentLengthHeader) &&
      contentLengthHeader > 0 &&
      contentLengthHeader > maxBytesForMime(mime)
    ) {
      throw new PayloadTooLargeException(sizeLimitMessageForMime(mime));
    }
    return this.save(identity.accountId, mime, request, {
      verifyTrainingMagic: isTraining,
    });
  }

  private async save(
    ownerId: string,
    mime: string,
    source: Readable,
    options?: { verifyTrainingMagic?: boolean },
  ) {
    const bucket = newAttachmentBucket();
    const id = randomUUID();
    const key = "attachments/" + id;
    const directory = resolve(process.env.UPLOAD_DIRECTORY || ".data/uploads");
    await mkdir(directory, { recursive: true });
    const localPath = resolve(directory, id);
    const path = bucket ? "oss://" + bucket + "/" + key : localPath;
    const handle = await open(localPath, "wx", 0o600);
    let size = 0;
    const limitBytes = maxBytesForMime(mime);
    const verifyTrainingMagic = Boolean(options?.verifyTrainingMagic);
    const headerChunks: Buffer[] = [];
    let headerBytes = 0;
    let headerVerified = false;
    const count = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        if (size > limitBytes) {
          callback(new PayloadTooLargeException(sizeLimitMessageForMime(mime)));
          return;
        }
        if (verifyTrainingMagic && !headerVerified) {
          const needed = Math.max(0, 12 - headerBytes);
          if (needed > 0) {
            const slice = chunk.subarray(0, needed);
            headerChunks.push(slice);
            headerBytes += slice.length;
          }
          if (headerBytes >= 12) {
            headerVerified = true;
            if (!hasValidTrainingSignature(mime, Buffer.concat(headerChunks))) {
              callback(
                new BadRequestException(
                  "文件内容与格式不符，请上传有效的 PDF 文档或 MP4/WebM 视频",
                ),
              );
              return;
            }
          }
        }
        callback(null, chunk);
      },
      flush(callback) {
        if (verifyTrainingMagic && size === 0) {
          callback(new BadRequestException("文件内容不能为空"));
          return;
        }
        if (verifyTrainingMagic && !headerVerified) {
          headerVerified = true;
          if (!hasValidTrainingSignature(mime, Buffer.concat(headerChunks))) {
            callback(
              new BadRequestException(
                "文件内容与格式不符，请上传有效的 PDF 文档或 MP4/WebM 视频",
              ),
            );
            return;
          }
        }
        callback();
      },
    });
    let uploaded = false;
    let saved = false;
    let client: Awaited<ReturnType<typeof attachmentOss>> | undefined;
    try {
      await pipeline(source, count, handle.createWriteStream());
      if (bucket) {
        client = await attachmentOss(bucket);
        await client.put(key, localPath, { mime });
        uploaded = true;
      }
      await database.attachment.create({ data: { id, ownerId, mime, size, path } });
      saved = true;
    } catch (error) {
      if (client && uploaded) {
        await client.delete(key).catch(() => {
          process.stderr.write("Could not remove an OSS object after an attachment database error.\n");
        });
      }
      throw error;
    } finally {
      if (bucket || !saved) await unlink(localPath).catch(() => {
        process.stderr.write("Could not remove an attachment staging file.\n");
      });
    }
    return { id, url: "/api/files/" + id };
  }

  private async openAttachment(
    path: string,
    range?: { start: number; end: number },
    process?: string,
  ): Promise<{ stream: Readable; contentType?: string; contentLength?: number }> {
    if (!path.startsWith("oss://")) return { stream: createReadStream(path, range) };
    const locator = new URL(path);
    const client = await attachmentOss(locator.hostname);
    const headers = range ? { Range: "bytes=" + range.start + "-" + range.end } : undefined;
    const { stream, res } = await client.getStream(locator.pathname.slice(1), {
      headers,
      ...(process ? { process } : {}),
    });
    if (!(stream instanceof Readable) || (range && res.status !== 206)) {
      if (stream instanceof Readable) stream.destroy();
      throw new Error("OSS did not return the requested attachment stream");
    }
    const resHeaders = res.headers as Record<string, string | string[] | undefined>;
    const rawType = resHeaders["content-type"];
    const rawLength = resHeaders["content-length"];
    const contentType = Array.isArray(rawType) ? rawType[0] : rawType;
    const lengthStr = Array.isArray(rawLength) ? rawLength[0] : rawLength;
    const parsedLength = lengthStr !== undefined ? Number(lengthStr) : undefined;
    return {
      stream,
      contentType,
      contentLength: Number.isFinite(parsedLength) ? parsedLength : undefined,
    };
  }

  @Get(":id")
  async read(
    @Req() request: IncomingMessage,
    @Param("id") id: string,
    @Query("thumb") thumb: string | undefined,
    @Res() response: ServerResponse,
  ) {
    const primary = await requireIdentity(request);
    const file = await database.attachment.findUnique({ where: { id } });
    if (!file) throw new NotFoundException();
    const canAccess = async (identity: typeof primary) => {
      if (file.ownerId === identity.accountId) return true;
      const state = await readStateReadOnly();
      const cacheKey = `${state.revision}:${identity.accountId}:${identity.roleId}:${identity.teacherId ?? ""}:${identity.name}`;
      let visibleIds = visibleFilesCache.get(cacheKey);
      if (!visibleIds) {
        visibleIds = new Set<string>();
        extractFileIds(scopeState(state, identity), visibleIds);
        cacheVisibleFiles(cacheKey, visibleIds);
      }
      return visibleIds.has(id);
    };
    const primaryAllowed = await canAccess(primary).catch((err) => ({ err }));
    if (primaryAllowed !== true) {
      const extras = (await optionalIdentities(request)).filter(
        (candidate) => candidate.accountId !== primary.accountId,
      );
      let allowed = false;
      for (const candidate of extras) {
        if ((await canAccess(candidate).catch(() => false)) === true) {
          allowed = true;
          break;
        }
      }
      if (!allowed) {
        if (typeof primaryAllowed === "object") throw primaryAllowed.err;
        throw new NotFoundException();
      }
    }
    if (process.env.OSS_DIRECT_REDIRECT === "1" && file.path.startsWith("oss://")) {
      const locator = new URL(file.path);
      const key = locator.pathname.slice(1);
      const useThumb =
        thumb === "1" &&
        file.mime.startsWith("image/") &&
        file.mime !== "image/gif";
      const publicClient = await attachmentPublicOss(locator.hostname);
      const signedUrl = await publicClient.signatureUrlV4(
        "GET",
        300,
        useThumb ? { queries: { "x-oss-process": THUMB_PROCESS } } : undefined,
        key,
      );
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Cache-Control", "private, max-age=240");
      response.setHeader("Vary", "Cookie");
      response.writeHead(302, { Location: signedUrl });
      response.end();
      return;
    }
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Cache-Control", "private, max-age=600, immutable");
    response.setHeader("Vary", "Cookie");
    if (file.mime === "application/pdf") {
      response.setHeader("Content-Disposition", "inline");
    }
    const range = request.headers.range;
    response.setHeader("Accept-Ranges", "bytes");
    if (range) {
      response.setHeader("Content-Type", file.mime);
      const match = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (!match) { response.writeHead(416, { "Content-Range": "bytes */" + file.size }); response.end(); return; }
      const start = Number(match[1]), end = match[2] ? Math.min(Number(match[2]), file.size - 1) : file.size - 1;
      if (start > end || start >= file.size) { response.writeHead(416, { "Content-Range": "bytes */" + file.size }); response.end(); return; }
      const { stream } = await this.openAttachment(file.path, { start, end });
      response.writeHead(206, { "Content-Range": "bytes " + start + "-" + end + "/" + file.size, "Content-Length": end - start + 1 });
      await pipeline(stream, response);
      return;
    }
    const useThumb =
      thumb === "1" &&
      file.path.startsWith("oss://") &&
      file.mime.startsWith("image/") &&
      file.mime !== "image/gif";
    if (useThumb) {
      try {
        const opened = await this.openAttachment(file.path, undefined, THUMB_PROCESS);
        response.setHeader("Content-Type", opened.contentType || file.mime);
        if (opened.contentLength !== undefined) {
          response.setHeader("Content-Length", opened.contentLength);
        }
        await pipeline(opened.stream, response);
        return;
      } catch (error) {
        if (response.headersSent) throw error;
        process.stderr.write(`Thumbnail transform fallback for ${id}: ${error instanceof Error ? error.message : String(error)}\n`);
      }
    }
    response.setHeader("Content-Type", file.mime);
    const { stream } = await this.openAttachment(file.path);
    response.setHeader("Content-Length", file.size);
    await pipeline(stream, response);
  }
}
