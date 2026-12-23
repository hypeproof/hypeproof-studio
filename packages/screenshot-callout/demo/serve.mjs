import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDemo } from "./build.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css" };

await buildDemo();

const server = createServer(async (req, res) => {
  const url = req.url === "/" ? "/demo/index.html" : req.url ?? "/";
  try {
    const body = await readFile(join(root, url));
    res.writeHead(200, { "content-type": types[extname(url)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
});
server.listen(4177, "127.0.0.1", () => {
  console.log("http://127.0.0.1:4177/demo/index.html");
});
