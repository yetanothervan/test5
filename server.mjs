import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";

const PORT = Number(process.env.PORT || 3000);
const MODEL_TIMEOUT_MS = 300;
const TOPICS = ["delivery", "pricing", "other"];

const html = await readFile(new URL("./index.html", import.meta.url));
const formScript = await readFile(new URL("./triage-form.mjs", import.meta.url));

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function parseText(body) {
  try {
    const { text } = JSON.parse(body);
    if (typeof text === "string" && text.trim() !== "") return text;
  } catch {}
  return null;
}

// Пробелы считаем пустым черновиком: имитатор вернёт такой на метке [empty-draft].
async function triage(text) {
  try {
    const { topic, draft } = JSON.parse(await classify(text, { signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) }));
    if (TOPICS.includes(topic) && typeof draft === "string" && draft.trim() !== "") {
      return { status: "ready", topic, draft };
    }
  } catch {}
  return { status: "manual_review", topic: null, draft: null };
}

// Только вычисляет ответ и ничего не пишет в response: иначе исключение после
// отправки заставило бы общий catch ответить второй раз, и процесс упал бы.
async function handleTriage(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const text = parseText(Buffer.concat(chunks).toString("utf8"));
  if (text === null) return { code: 400, body: { status: "invalid_input" } };
  return { code: 200, body: await triage(text) };
}

export function createApp() {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method === "GET" && request.url === "/triage-form.mjs") {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      response.end(formScript);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    const reply = await handleTriage(request).catch((error) => {
      console.error("triage failed:", error);
      return { code: 500, body: { status: "server_error" } };
    });
    json(response, reply.code, reply.body);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createApp().listen(PORT, "127.0.0.1");
}
