// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PassThrough, Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { NotFoundException } from "@nestjs/common";
import { demoRepository } from "../../../../packages/shared/src/repository";
import { FilesController } from "./files.controller";
import * as auth from "../auth";
import * as store from "../store";
import * as ossModule from "./attachment-oss";

function createMockResponse() {
  const chunks: Buffer[] = [];
  const headers = new Map<string, string | number>();
  const stream = new PassThrough();
  stream.on("data", (chunk: Buffer) => chunks.push(chunk));
  const response = Object.assign(stream, {
    statusCode: 200,
    setHeader(name: string, value: string | number) {
      headers.set(name.toLowerCase(), value);
      return this;
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    writeHead(status: number, extra?: Record<string, string | number>) {
      this.statusCode = status;
      if (extra) {
        for (const [k, v] of Object.entries(extra)) {
          headers.set(k.toLowerCase(), v);
        }
      }
      return this;
    },
  }) as unknown as ServerResponse & PassThrough;
  return { response, headers, body: () => Buffer.concat(chunks) };
}

describe("FilesController", () => {
  beforeEach(() => {
    demoRepository.reset();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("非上传者读取附件使用无锁 readStateReadOnly、按 revision 缓存可见索引并输出私有缓存头", async () => {
    const state = demoRepository.read();
    state.reports.push(
      {
        id: "rep-f1",
        studentId: state.students[0].id,
        teacherId: state.teachers[0].id,
        lessonId: state.lessons[0].id,
        date: state.lessons[0].date,
        material: "Power Up 1",
        from: "1",
        to: "2",
        rating: 5,
        comment: "",
        suggestedLevel: "",
        screenshot: "/api/files/file-a",
      },
      {
        id: "rep-f2",
        studentId: state.students[0].id,
        teacherId: state.teachers[0].id,
        lessonId: state.lessons[1].id,
        date: state.lessons[1].date,
        material: "Power Up 1",
        from: "2",
        to: "3",
        rating: 5,
        comment: "",
        suggestedLevel: "",
        screenshot: "/api/files/file-b",
      },
    );

    const adminAccount = state.accounts.find((a) => a.roleId === "admin" && a.enabled) ?? state.accounts[0];
    vi.spyOn(auth, "requireIdentity").mockResolvedValue({
      accountId: adminAccount.id,
      roleId: adminAccount.roleId,
      teacherId: adminAccount.teacherId,
      name: adminAccount.name,
      csrfToken: "csrf",
    });

    const findUnique = vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      ownerId: "teacher-owner",
      mime: "image/webp",
      size: 4,
      path: `oss://bucket-1/attachments/${where.id}`,
    }));
    vi.spyOn(store.database.attachment, "findUnique").mockImplementation(findUnique);

    const readStateSpy = vi.spyOn(store, "readState");
    const readOnlySpy = vi.spyOn(store, "readStateReadOnly").mockResolvedValue(state);

    const getStream = vi.fn().mockImplementation(async () => ({
      stream: Readable.from([Buffer.from("webp")]),
      res: { status: 200, headers: { "content-type": "image/webp", "content-length": "4" }, size: 4, rt: 1 },
    }));
    vi.spyOn(ossModule, "attachmentOss").mockResolvedValue({
      getStream,
    } as unknown as Awaited<ReturnType<typeof ossModule.attachmentOss>>);

    const controller = new FilesController();
    const res1 = createMockResponse();
    await controller.read(
      { headers: {} } as IncomingMessage,
      "file-a",
      undefined,
      res1.response,
    );

    expect(readStateSpy).not.toHaveBeenCalled();
    expect(readOnlySpy).toHaveBeenCalledTimes(1);
    expect(res1.headers.get("cache-control")).toBe("private, max-age=600, immutable");
    expect(res1.headers.get("vary")).toBe("Cookie");
    expect(res1.body().toString()).toBe("webp");

    // Second request at the same revision hits visibleFilesCache
    const res2 = createMockResponse();
    await controller.read(
      { headers: {} } as IncomingMessage,
      "file-b",
      undefined,
      res2.response,
    );
    expect(res2.body().toString()).toBe("webp");

    // Unreferenced file is rejected with NotFoundException
    const resHidden = createMockResponse();
    await expect(
      controller.read(
        { headers: {} } as IncomingMessage,
        "file-unlisted",
        undefined,
        resHidden.response,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("thumb=1 向 OSS 传缩略图参数，失败时自动回退返回原图", async () => {
    vi.spyOn(auth, "requireIdentity").mockResolvedValue({
      accountId: "owner-1",
      roleId: "admin",
      teacherId: undefined,
      name: "Admin",
      csrfToken: "csrf",
    });
    vi.spyOn(store.database.attachment, "findUnique").mockResolvedValue({
      id: "file-thumb",
      ownerId: "owner-1",
      mime: "image/jpeg",
      size: 4,
      path: "oss://bucket-1/attachments/file-thumb",
    });

    const getStream = vi
      .fn()
      .mockResolvedValueOnce({
        stream: Readable.from([Buffer.from("tiny")]),
        res: { status: 200, headers: { "content-type": "image/webp", "content-length": "4" }, size: 4, rt: 1 },
      })
      .mockRejectedValueOnce(new Error("IMG unsupported"))
      .mockResolvedValueOnce({
        stream: Readable.from([Buffer.from("orig")]),
        res: { status: 200, headers: { "content-type": "image/jpeg", "content-length": "4" }, size: 4, rt: 1 },
      });
    vi.spyOn(ossModule, "attachmentOss").mockResolvedValue({
      getStream,
    } as unknown as Awaited<ReturnType<typeof ossModule.attachmentOss>>);

    const controller = new FilesController();

    const thumbRes = createMockResponse();
    await controller.read({ headers: {} } as IncomingMessage, "file-thumb", "1", thumbRes.response);
    expect(getStream).toHaveBeenNthCalledWith(1, "attachments/file-thumb", {
      headers: undefined,
      process: "image/resize,w_480,m_lfit/quality,q_80/format,webp",
    });
    expect(thumbRes.headers.get("content-type")).toBe("image/webp");
    expect(thumbRes.body().toString()).toBe("tiny");

    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const fallbackRes = createMockResponse();
    await controller.read({ headers: {} } as IncomingMessage, "file-thumb", "1", fallbackRes.response);
    expect(getStream).toHaveBeenNthCalledWith(3, "attachments/file-thumb", {
      headers: undefined,
    });
    expect(fallbackRes.headers.get("content-type")).toBe("image/jpeg");
    expect(fallbackRes.body().toString()).toBe("orig");
    stderrSpy.mockRestore();
  });

  it("OSS_DIRECT_REDIRECT=1 返回 302 临时签名 URL（含 thumb 缩放参数），且保留权限校验、不触发 getStream", async () => {
    const prevRedirect = process.env.OSS_DIRECT_REDIRECT;
    process.env.OSS_DIRECT_REDIRECT = "1";
    try {
      const base = demoRepository.read();
      const state = {
        ...base,
        revision: (base.revision ?? 0) + 100,
        reports: [
          ...base.reports,
          {
            id: "rep-redirect",
            studentId: base.students[0].id,
            teacherId: base.teachers[0].id,
            lessonId: base.lessons[0].id,
            date: base.lessons[0].date,
            material: "Power Up 1",
            from: "1",
            to: "2",
            rating: 5,
            comment: "",
            suggestedLevel: "",
            screenshot: "/api/files/file-oss-302",
          },
        ],
      };
      const adminAccount =
        state.accounts.find((a) => a.roleId === "admin" && a.enabled) ??
        state.accounts[0];
      vi.spyOn(auth, "requireIdentity").mockResolvedValue({
        accountId: adminAccount.id,
        roleId: adminAccount.roleId,
        teacherId: adminAccount.teacherId,
        name: adminAccount.name,
        csrfToken: "csrf",
      });
      const findUnique = vi.fn().mockImplementation(
        async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          ownerId: "other-owner",
          mime: "image/jpeg",
          size: 4096,
          path: `oss://bucket-1/attachments/${where.id}`,
        }),
      );
      vi.spyOn(store.database.attachment, "findUnique").mockImplementation(findUnique);
      vi.spyOn(store, "readStateReadOnly").mockResolvedValue(state);
      const getStreamSpy = vi.fn();
      vi.spyOn(ossModule, "attachmentOss").mockResolvedValue({
        getStream: getStreamSpy,
      } as unknown as Awaited<ReturnType<typeof ossModule.attachmentOss>>);
      const signatureUrlV4 = vi
        .fn()
        .mockImplementation(
          async (
            _method: string,
            _expires: number,
            req?: { queries?: Record<string, string> },
            key?: string,
          ) => {
            const proc = req?.queries?.["x-oss-process"];
            return `https://bucket-1.oss-cn-hangzhou.aliyuncs.com/${key}?sig=ok${proc ? `&x-oss-process=${encodeURIComponent(proc)}` : ""}`;
          },
        );
      vi.spyOn(ossModule, "attachmentPublicOss").mockResolvedValue({
        signatureUrlV4,
      } as unknown as Awaited<ReturnType<typeof ossModule.attachmentPublicOss>>);

      const controller = new FilesController();

      const resPlain = createMockResponse();
      await controller.read(
        { headers: {} } as IncomingMessage,
        "file-oss-302",
        undefined,
        resPlain.response,
      );
      expect(resPlain.response.statusCode).toBe(302);
      expect(resPlain.headers.get("location")).toBe(
        "https://bucket-1.oss-cn-hangzhou.aliyuncs.com/attachments/file-oss-302?sig=ok",
      );
      expect(resPlain.headers.get("cache-control")).toBe("private, max-age=240");
      expect(resPlain.headers.get("vary")).toBe("Cookie");
      expect(signatureUrlV4).toHaveBeenNthCalledWith(
        1,
        "GET",
        300,
        undefined,
        "attachments/file-oss-302",
      );

      const resThumb = createMockResponse();
      await controller.read(
        { headers: {} } as IncomingMessage,
        "file-oss-302",
        "1",
        resThumb.response,
      );
      expect(resThumb.response.statusCode).toBe(302);
      expect(signatureUrlV4).toHaveBeenNthCalledWith(
        2,
        "GET",
        300,
        { queries: { "x-oss-process": "image/resize,w_480,m_lfit/quality,q_80/format,webp" } },
        "attachments/file-oss-302",
      );
      expect(getStreamSpy).not.toHaveBeenCalled();

      // Unauthorized file still throws NotFoundException before signing
      const resHidden = createMockResponse();
      await expect(
        controller.read(
          { headers: {} } as IncomingMessage,
          "file-not-visible",
          undefined,
          resHidden.response,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    } finally {
      if (prevRedirect === undefined) delete process.env.OSS_DIRECT_REDIRECT;
      else process.env.OSS_DIRECT_REDIRECT = prevRedirect;
    }
  });
});
