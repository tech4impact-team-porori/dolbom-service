import { describe, expect, it, vi, beforeEach } from "vitest";

import { AppError } from "../src/lib/errors.js";
import { createPhotoStore, LocalPhotoStore } from "../src/modules/requests/photos.js";

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({ createClient: createClientMock }));

const remote = {
  PHOTO_STORAGE_DRIVER: "supabase",
  SUPABASE_URL: "https://project.example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-test-key",
  SUPABASE_PHOTO_BUCKET: "activity-photos",
} as const;

function mockBucket() {
  const bucket = {
    upload: vi.fn().mockResolvedValue({ error: null }),
    download: vi.fn().mockResolvedValue({ data: { arrayBuffer: async () => new TextEncoder().encode("jpeg").buffer }, error: null }),
    remove: vi.fn().mockResolvedValue({ error: null }),
  };
  const from = vi.fn(() => bucket);
  createClientMock.mockReturnValue({ storage: { from } });
  return { bucket, from };
}

describe("photo store factory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("defaults to local storage outside Render", () => {
    expect(createPhotoStore({})).toBeInstanceOf(LocalPhotoStore);
    expect(createPhotoStore({ PHOTO_STORAGE_DRIVER: "local" })).toBeInstanceOf(LocalPhotoStore);
  });

  it("fails fast for Render without explicit supabase configuration", () => {
    expect(() => createPhotoStore({ RENDER: "true" })).toThrow("PHOTO_STORAGE_DRIVER=supabase");
    expect(() => createPhotoStore({ RENDER: "true", PHOTO_STORAGE_DRIVER: "local" })).toThrow("PHOTO_STORAGE_DRIVER=supabase");
    expect(() => createPhotoStore({ PHOTO_STORAGE_DRIVER: "s3" })).toThrow("Unknown photo storage driver");
  });

  it("fails fast for missing or non-HTTPS remote configuration", () => {
    expect(() => createPhotoStore({ PHOTO_STORAGE_DRIVER: "supabase" })).toThrow("not configured");
    expect(() => createPhotoStore({ ...remote, SUPABASE_URL: "http://project.example.supabase.co" })).toThrow("not configured");
    expect(() => createPhotoStore({ ...remote, SUPABASE_SERVICE_ROLE_KEY: "" })).toThrow("not configured");
    expect(() => createPhotoStore({ ...remote, SUPABASE_PHOTO_BUCKET: "" })).toThrow("not configured");
  });

  it("uses the private Supabase bucket with server-side client options and expected storage arguments", async () => {
    const { bucket, from } = mockBucket();
    const store = createPhotoStore(remote);
    expect(createClientMock).toHaveBeenCalledWith(remote.SUPABASE_URL, remote.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    expect(from).toHaveBeenCalledWith(remote.SUPABASE_PHOTO_BUCKET);

    const input = Buffer.from("jpeg-data");
    const saved = await store.saveJpeg(input);
    expect(saved.storageKey).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(saved.byteSize).toBe(input.byteLength);
    expect(bucket.upload).toHaveBeenCalledWith(saved.storageKey, input, { contentType: "image/jpeg", upsert: false });

    bucket.download.mockResolvedValueOnce({ data: { arrayBuffer: async () => input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) }, error: null });
    await expect(store.read(saved.storageKey)).resolves.toEqual(input);
    expect(bucket.download).toHaveBeenCalledWith(saved.storageKey);

    await store.remove(saved.storageKey);
    expect(bucket.remove).toHaveBeenCalledWith([saved.storageKey]);
  });

  it("rejects an invalid key before attempting download or remove", async () => {
    const { bucket } = mockBucket();
    const store = createPhotoStore(remote);
    await expect(store.read("../secret")).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    await store.remove("../secret");
    expect(bucket.download).not.toHaveBeenCalled();
    expect(bucket.remove).not.toHaveBeenCalled();
  });

  it("throws generic AppError values for upload, download, and remove failures", async () => {
    const { bucket } = mockBucket();
    const store = createPhotoStore(remote);
    bucket.upload.mockResolvedValueOnce({ error: new Error("private sdk detail") });
    bucket.download.mockResolvedValueOnce({ data: null, error: new Error("private sdk detail") });
    bucket.remove.mockResolvedValueOnce({ error: new Error("private sdk detail") });

    for (const action of [
      () => store.saveJpeg(Buffer.from("jpeg")),
      () => store.read("valid_key"),
      () => store.remove("valid_key"),
    ]) {
      const failure = await action().catch(error => error);
      expect(failure).toBeInstanceOf(AppError);
      expect(failure).toMatchObject({ statusCode: 500, code: "INTERNAL_ERROR", message: "Photo storage failed." });
      expect(failure.message).not.toContain("private sdk detail");
    }
  });
});
