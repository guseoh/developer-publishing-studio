import { get } from "node:http";

/** A top-level navigation's bootstrap response, without Node fetch's automatic cors header. */
export function launchPreview(url: string): Promise<{ status: number; cookie: string; setCookie: string; body: string }> {
  return new Promise((resolve, reject) => {
    get(url, { headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("error", reject);
      response.on("end", () => resolve({
        status: response.statusCode!,
        cookie: response.headers["set-cookie"]?.[0]?.split(";")[0] ?? "",
        setCookie: response.headers["set-cookie"]?.[0] ?? "",
        body: Buffer.concat(chunks).toString("utf8")
      }));
    }).on("error", reject);
  });
}
