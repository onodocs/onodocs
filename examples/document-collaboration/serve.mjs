import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { encodeSnapshot, openDocument } from "@onodocs/sdk";
import { createCollaborationService, CollaborationAccessError, decodeCollaborationMessage, encodeCollaborationMessage } from "@onodocs/sdk/collaboration";

export async function serveCollaboration({ port = 5195, database = join(homedir(), ".tmp/onodocs/collaboration-demo.sqlite") } = {}) {
  await mkdir(dirname(database), { recursive: true });
  const db = new DatabaseSync(database);
  db.exec(`CREATE TABLE IF NOT EXISTS commits (
    document_id TEXT NOT NULL, revision INTEGER NOT NULL, user TEXT NOT NULL, mutation TEXT NOT NULL,
    digest TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(document_id, revision), UNIQUE(document_id, user, mutation))`);
  const head = db.prepare("SELECT COALESCE(MAX(revision), 0) AS head FROM commits WHERE document_id = ?");
  const commits = db.prepare("SELECT payload FROM commits WHERE document_id = ? AND revision > ? AND revision <= ? ORDER BY revision");
  const receipt = db.prepare("SELECT revision, user, mutation AS id, digest FROM commits WHERE document_id = ? AND user = ? AND mutation = ?");
  const append = db.prepare(`INSERT INTO commits SELECT ?, ?, ?, ?, ?, ?
    WHERE (SELECT COALESCE(MAX(revision), 0) FROM commits WHERE document_id = ?) = ?`);
  const users = new Map([["alex", { id: "alex", name: "Alex Morgan", role: "edit" }], ["sam", { id: "sam", name: "Sam Rivera", role: "edit" }], ["jo", { id: "jo", name: "Jo Chen", role: "review" }]]);
  const sample = await openDocument(await readFile(new URL("sample.docx", import.meta.url)));
  const seed = await encodeSnapshot(await sample.captureModel()).finally(() => sample.dispose());
  const storage = {
    async head(id) { return head.get(id).head; },
    async checkpoint() { return { revision: 0, ...seed }; },
    async commits(id, after, through) { return commits.all(id, after, through).map(row => decodeCollaborationMessage(row.payload)); },
    async receipt(id, user, mutation) { return receipt.get(id, user, mutation); },
    async append(id, expected, commit) {
      return append.run(id, commit.revision, commit.user, commit.id, commit.digest, encodeCollaborationMessage(commit), id, expected).changes === 1;
    },
  };
  let service = createCollaborationService({ storage, async authorize(id, user) { return id === "brief" ? users.get(user) : undefined; } });
  const bundle = await build({ entryPoints: [fileURLToPath(new URL("main.js", import.meta.url))], bundle: true, format: "esm", platform: "browser", write: false });
  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store"); response.setHeader("X-Content-Type-Options", "nosniff");
    try {
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/collaboration" && request.method === "POST") {
        if (request.headers.origin !== `http://${request.headers.host}` || !request.headers["content-type"]?.startsWith("application/json")) { response.writeHead(403).end(); return; }
        const user = request.headers.cookie?.split(";").map(value => value.trim()).find(value => value.startsWith("demo-user="))?.slice("demo-user=".length);
        const chunks = []; for await (const chunk of request) chunks.push(chunk);
        const reply = await service.exchange("brief", decodeCollaborationMessage(Buffer.concat(chunks).toString("utf8")), user);
        response.writeHead(200, { "Content-Type": "application/json" }).end(encodeCollaborationMessage(reply)); return;
      }
      if (url.pathname === "/main.js") { response.writeHead(200, { "Content-Type": "text/javascript" }).end(bundle.outputFiles[0].contents); return; }
      if (url.pathname === "/") {
        const user = url.searchParams.get("user");
        if (users.has(user)) response.setHeader("Set-Cookie", `demo-user=${user}; HttpOnly; SameSite=Strict; Path=/`);
        response.writeHead(200, { "Content-Type": "text/html" }).end(await readFile(new URL("index.html", import.meta.url))); return;
      }
      response.writeHead(404).end();
    } catch (error) { response.writeHead(error instanceof CollaborationAccessError ? 403 : error instanceof TypeError || error instanceof SyntaxError ? 400 : 500).end("Unable to synchronize document."); }
  });
  server.once("close", () => db.close());
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  return { server, users, storage, restart() { service = createCollaborationService({ storage, async authorize(id, user) { return users.get(user); } }); } };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { server } = await serveCollaboration({ port: Number(process.env.PORT ?? 5195) });
  console.log(`Open http://127.0.0.1:${server.address().port}/?user=alex and /?user=sam in separate browser profiles. Demo identities are not production authentication.`);
}
