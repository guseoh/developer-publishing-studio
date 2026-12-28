import { open, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { StudioError } from "./errors.ts";

/** Decided by the content, because names and clipboard types can be wrong. */
function imageExtension(bytes: Buffer): string | null {
  if (bytes.length < 12) return null;
  const ascii = (from: number, to: number) => bytes.toString("latin1", from, to);
  if (bytes.readUInt32BE(0) === 0x89504e47) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return "gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (/^ftypavi[fs]$/.test(ascii(4, 12))) return "avif";
  if (/^\uFEFF?\s*(?:<\?xml[^>]*>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(bytes.toString("utf8", 0, 4096))) return "svg";
  return null;
}

/** Saves a new image next to a post. `name` has no extension. An existing file is never replaced. */
export async function saveImage(directory: string, name: string, bytes: Buffer): Promise<{ name: string }> {
  const extension = imageExtension(bytes);
  if (!extension) throw new StudioError(415, "image", "PNG, JPG, GIF, WebP, AVIF, SVG 이미지만 넣을 수 있습니다.");
  const stem = name.normalize("NFC");
  if (!/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(stem) || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem)) {
    throw new StudioError(400, "image-name", "파일 이름에는 글자, 숫자, 하이픈(-), 밑줄(_)만 써 주세요.");
  }
  const file = `${stem}.${extension}`;

  // Windows and macOS treat Image.png and image.png as one file; Linux builds do not.
  const taken = (await readdir(directory)).some((entry) => entry.normalize("NFC").toLowerCase() === file.toLowerCase());
  const exists = new StudioError(409, "exists", `같은 이름의 파일이 이미 있습니다: ${file}`);
  if (taken) throw exists;
  const target = path.join(directory, file);
  const handle = await open(target, "wx").catch((error: NodeJS.ErrnoException) => {
    throw error.code === "EEXIST" ? exists : error;
  });
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } catch (error) {
    await handle.close();
    await rm(target, { force: true });
    throw error;
  }
  await handle.close();
  return { name: file };
}
