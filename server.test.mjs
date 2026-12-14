import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./server.mjs";

const server = createApp();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
after(() => new Promise((resolve) => server.close(resolve)));

const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };
const DRAFT = "Спасибо за обращение. Уточним детали заявки.";

async function triage(body) {
  const url = `http://127.0.0.1:${server.address().port}/api/triage`;
  const response = await fetch(url, { method: "POST", body });
  return { code: response.status, body: await response.json() };
}

test("корректный ответ модели: HTTP 200, тема и черновик", async () => {
  const cases = [["Когда доставка?", "delivery"], ["Какая цена?", "pricing"], ["Здравствуйте", "other"]];
  for (const [text, topic] of cases) {
    assert.deepEqual(await triage(JSON.stringify({ text })), {
      code: 200,
      body: { status: "ready", topic, draft: DRAFT },
    });
  }
});

test("ошибка или неподходящий ответ модели: HTTP 200 и ручной разбор", async () => {
  for (const tag of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
    assert.deepEqual(await triage(JSON.stringify({ text: `${tag} Когда доставка?` })), {
      code: 200,
      body: MANUAL_REVIEW,
    }, tag);
  }
});

test("таймаут модели: ручной разбор без ожидания имитатора", async () => {
  const started = performance.now();
  assert.deepEqual(await triage(JSON.stringify({ text: "[timeout] Когда доставка?" })), {
    code: 200,
    body: MANUAL_REVIEW,
  });
  assert.ok(performance.now() - started < 1000, "имитатор ждался дольше отведённых 300 мс");
});

test("невалидный ввод: HTTP 400 invalid_input", async () => {
  const bodies = ["", "   ", "{}", '{"text":""}', '{"text":"   "}', '{"text":123}', '{"text":null}',
    "null", "[]", '"abc"', '{"text": hello'];
  for (const body of bodies) {
    assert.deepEqual(await triage(body), { code: 400, body: { status: "invalid_input" } }, body);
  }
  assert.deepEqual(await triage(), { code: 400, body: { status: "invalid_input" } }, "без тела");
});

test("пока одна заявка ждёт модель, другая обслуживается сразу", async () => {
  const order = [];
  const slow = triage(JSON.stringify({ text: "[timeout]" })).then((reply) => { order.push("медленная"); return reply; });
  const fast = triage(JSON.stringify({ text: "Когда доставка?" })).then((reply) => { order.push("быстрая"); return reply; });
  const [slowReply, fastReply] = await Promise.all([slow, fast]);
  assert.deepEqual(order, ["быстрая", "медленная"]);
  assert.deepEqual(slowReply.body, MANUAL_REVIEW);
  assert.equal(fastReply.body.status, "ready");
});
