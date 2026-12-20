import { createServer, type IncomingMessage } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { getAsset } from "node:sea";
import { z } from "zod";
import { configuration, preview, resolveEvent, type Configuration } from "./config.ts";

export const host = "127.0.0.1";
const files = new Map([
  ["/", ["index.html", "text/html"] as const],
  ["/console.js", ["console.js", "text/javascript"] as const],
  ["/console.css", ["console.css", "text/css"] as const],
]);
const limit = 1024 * 1024;

function authorized(req: IncomingMessage, secret: Buffer) {
  const value = Buffer.from(req.headers.authorization ?? "");
  return value.length === secret.length && timingSafeEqual(value, secret);
}
function openConfig(filename: string) {
  const db = new DatabaseSync(filename);
  db.exec(`CREATE TABLE IF NOT EXISTS config_versions (
      version INTEGER PRIMARY KEY, snapshot TEXT NOT NULL
    ) STRICT;
    INSERT OR IGNORE INTO config_versions VALUES (0,'{"version":0,"agents":[],"bindings":[]}');`);
  const latest = db.prepare("SELECT snapshot FROM config_versions ORDER BY version DESC LIMIT 1");
  const revision = db.prepare("SELECT snapshot FROM config_versions WHERE version = ?");
  const apply = db.prepare(`INSERT INTO config_versions(version,snapshot)
    SELECT ?,? WHERE (SELECT max(version) FROM config_versions) = ?`);
  return {
    close: () => db.close(),
    read(version?: number) {
      const row = version === undefined ? latest.get() : revision.get(version);
      return row ? configuration.parse(JSON.parse(String(row.snapshot))) : null;
    },
    write(config: Configuration) {
      const next = { ...config, version: config.version + 1 };
      const { changes } = apply.run(next.version, JSON.stringify(next), config.version);
      return changes === 1 ? next : null;
    },
  };
}
export function controlServer(filename: string, token: string) {
  const secret = Buffer.from("Bearer " + token);
  const store = openConfig(filename);
  const server = createServer({ requestTimeout: 15000 }, async (req, res) => {
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(value));
    };
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader(
      "content-security-policy",
      "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    try {
      const expected = req.socket.localPort === 80 ? host : host + ":" + req.socket.localPort;
      if (
        req.headers.host !== expected ||
        (req.headers.origin && req.headers.origin !== "http://" + expected)
      )
        return json(403, { error: "仅允许本机管理台访问。" });
      const file = files.get(req.url ?? "");
      if (file && req.method === "GET") {
        const bytes = Buffer.from(getAsset(file[0]));
        res.writeHead(200, { "content-type": file[1] + "; charset=utf-8" });
        res.end(bytes);
        return;
      }
      if (!authorized(req, secret)) return json(401, { error: "请输入正确的 BRAID_ADMIN_TOKEN。" });
      const version = /^\/api\/config(?:\/(\d+))?$/.exec(req.url ?? "");
      if (version && req.method === "GET") {
        const data = store.read(version[1] === undefined ? undefined : Number(version[1]));
        return data ? json(200, data) : json(404, { error: "配置版本不存在。" });
      }
      const saving = req.url === "/api/config" && req.method === "PUT";
      const checking = req.url === "/api/preview" && req.method === "POST";
      if (!saving && !checking) return json(404, { error: "未知操作。" });
      if (req.headers["content-type"] !== "application/json")
        return json(415, { error: "请提交 JSON。" });
      const parts: Buffer[] = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (size > limit) return json(413, { error: "配置超过 1 MiB。" });
        parts.push(part);
      }
      const data: unknown = JSON.parse(Buffer.concat(parts).toString());
      if (checking) {
        const input = preview.parse(data);
        return json(200, resolveEvent(input.config, input.event));
      }
      const next = store.write(configuration.parse(data));
      if (!next) return json(409, { error: "配置已被其他人更新，请重新读取后再应用。" });
      json(200, next);
    } catch (error) {
      if (error instanceof z.ZodError) {
        const item = error.issues[0]!;
        return json(400, {
          error: [item.path.join("."), item.message].filter(Boolean).join(" · "),
        });
      }
      if (error instanceof SyntaxError) return json(400, { error: "JSON 解析失败。" });
      json(500, { error: "管理服务操作失败。" });
    }
  });
  server.once("close", store.close);
  return server;
}
