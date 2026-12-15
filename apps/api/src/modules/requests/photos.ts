import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";
import { createClient } from "@supabase/supabase-js";

import { AppError } from "../../lib/errors.js";

const storageKeyPattern = /^[A-Za-z0-9_-]+$/;

// Photos live outside any publicly served path in a local directory controlled
// by PHOTO_STORAGE_DIR. Keys are random; files are never enumerated or guessed.
export class LocalPhotoStore {
  constructor(private readonly dir = process.env.PHOTO_STORAGE_DIR ?? path.resolve(process.cwd(), ".data/photos")) {}

  async saveJpeg(buffer: Buffer) {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const key = randomBytes(24).toString("base64url");
    const temporary = path.join(this.dir, `.tmp-${key}`);
    await writeFile(temporary, buffer, { mode: 0o600 });
    await rename(temporary, path.join(this.dir, key));
    return { storageKey: key, byteSize: buffer.byteLength };
  }

  async read(storageKey: string) {
    if (!/^[A-Za-z0-9_-]+$/.test(storageKey)) throw new AppError(404, "NOT_FOUND", "Photo not found.");
    try {
      return await readFile(path.join(this.dir, storageKey));
    } catch {
      throw new AppError(404, "NOT_FOUND", "Photo not found.");
    }
  }

  async remove(storageKey: string) {
    // Only ever delete keys this store could have generated.
    if (!/^[A-Za-z0-9_-]+$/.test(storageKey)) return;
    await rm(path.join(this.dir, storageKey), { force: true });
  }
}


interface StorageBucket {
  upload(key: string, body: Buffer, options: { contentType: string; upsert: boolean }): Promise<{ error: unknown }>;
  download(key: string): Promise<{ data: { arrayBuffer(): Promise<ArrayBuffer> } | null; error: unknown }>;
  remove(keys: string[]): Promise<{ error: unknown }>;
}

function storageFailure() {
  return new AppError(500, "INTERNAL_ERROR", "Photo storage failed.");
}

class SupabasePhotoStore {
  constructor(private readonly bucket: StorageBucket) {}

  async saveJpeg(buffer: Buffer) {
    const key = randomBytes(24).toString("base64url");
    const { error } = await this.bucket.upload(key, buffer, { contentType: "image/jpeg", upsert: false });
    if (error) throw storageFailure();
    return { storageKey: key, byteSize: buffer.byteLength };
  }

  async read(storageKey: string) {
    if (!storageKeyPattern.test(storageKey)) throw new AppError(404, "NOT_FOUND", "Photo not found.");
    const { data, error } = await this.bucket.download(storageKey);
    if (error || !data) throw storageFailure();
    return Buffer.from(await data.arrayBuffer());
  }

  async remove(storageKey: string) {
    if (!storageKeyPattern.test(storageKey)) return;
    const { error } = await this.bucket.remove([storageKey]);
    if (error) throw storageFailure();
  }
}

export type PhotoStore = Pick<LocalPhotoStore, "read" | "saveJpeg" | "remove">;

function requireRemoteConfig(env: NodeJS.ProcessEnv) {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const name = env.SUPABASE_PHOTO_BUCKET;
  if (!url || !key || !name) throw new Error("Supabase photo storage is not configured.");
  try {
    if (new URL(url).protocol !== "https:") throw new Error("invalid protocol");
  } catch {
    throw new Error("Supabase photo storage is not configured.");
  }
  return { url, key, name };
}

export function createPhotoStore(env: NodeJS.ProcessEnv = process.env): PhotoStore {
  const driver = env.PHOTO_STORAGE_DRIVER ?? "local";
  if (env.RENDER === "true" && driver !== "supabase") {
    throw new Error("Render photo storage requires PHOTO_STORAGE_DRIVER=supabase.");
  }
  if (driver === "local") return new LocalPhotoStore(env.PHOTO_STORAGE_DIR);
  if (driver !== "supabase") throw new Error("Unknown photo storage driver.");
  const { url, key, name } = requireRemoteConfig(env);
  const bucket = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).storage.from(name);
  return new SupabasePhotoStore(bucket);
}

// Re-encode as a bounded JPEG: metadata (EXIF, GPS in images) is dropped by
// re-encoding, orientation is normalized, and oversized images are scaled down.
export async function reencodePhoto(base64: string) {
  let input: Buffer;
  try {
    input = Buffer.from(base64, "base64");
  } catch {
    throw new AppError(400, "VALIDATION_ERROR", "Photo must be base64 encoded.");
  }
  if (!input.length || input.length > 1_000_000) {
    throw new AppError(400, "VALIDATION_ERROR", "Photo must be a JPEG under 1MB.");
  }
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8 || input[2] !== 0xff) {
    throw new AppError(400, "VALIDATION_ERROR", "Photo must be a JPEG image.");
  }
  try {
    return await sharp(input, { failOn: "truncated", limitInputPixels: 20_000_000 })
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer();
  } catch {
    throw new AppError(400, "VALIDATION_ERROR", "Photo must be a valid JPEG image.");
  }
}
