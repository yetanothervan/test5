import { test } from "node:test";
import assert from "node:assert/strict";
import { createSubmitHandler } from "./triage-form.mjs";

const DRAFT = "Спасибо за обращение. Уточним детали заявки.";
const READY = { status: "ready", topic: "delivery", draft: DRAFT };
const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

const response = (body) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
const respond = (body) => () => response(body);
// Сервис, который не отвечает: запрос обрывается только по сигналу.
const hang = (url, { signal }) => new Promise((_, reject) => {
  signal?.addEventListener("abort", () => reject(new Error("aborted")));
});

// Форма с заглушками вместо узлов страницы. answers — очередь ответов сервиса.
function setupForm({ timeoutMs = 1000 } = {}) {
  const element = () => ({ value: "", hidden: false, textContent: "" });
  const el = {
    message: element(),
    status: element(),
    draftBlock: Object.assign(element(), { hidden: true }),
    draft: element(),
  };
  const sent = [];
  const answers = [];
  const fetch = async (url, options) => {
    sent.push([url, options.method, options.body]);
    if (options.signal?.aborted) throw new Error("aborted");
    return answers.shift()(url, options);
  };
  const handler = createSubmitHandler({ ...el, fetch, timeoutMs });
  let prevented = 0;
  return {
    el,
    sent,
    answers,
    get prevented() { return prevented; },
    send(text) {
      el.message.value = text;
      return handler({ preventDefault() { prevented += 1; } });
    },
  };
}

test("успех: показывает тему и черновик", async () => {
  const form = setupForm();
  form.answers.push(respond(READY));
  await form.send("  Когда доставка?  ");
  assert.deepEqual(form.sent, [["/api/triage", "POST", JSON.stringify({ text: "Когда доставка?" })]]);
  assert.equal(form.prevented, 1);
  assert.match(form.el.status.textContent, /Тема: Доставка/);
  assert.equal(form.el.draftBlock.hidden, false);
  assert.equal(form.el.draft.value, DRAFT);
});

test("сбой сервиса: просит ручной разбор и очищает предыдущий черновик", async () => {
  const form = setupForm();
  form.answers.push(respond(READY), respond(MANUAL_REVIEW), respond(READY), async () => {
    throw new TypeError("Failed to fetch");
  });

  await form.send("Когда доставка?");
  assert.equal(form.el.draft.value, DRAFT);
  await form.send("[timeout]");
  assert.match(form.el.status.textContent, /ручной разбор/);
  assert.equal(form.el.draft.value, "");
  assert.equal(form.el.draftBlock.hidden, true);

  await form.send("Когда доставка?");
  assert.equal(form.el.draft.value, DRAFT);
  await form.send("[timeout]");
  assert.match(form.el.status.textContent, /ручной разбор/);
  assert.equal(form.el.draft.value, "");
  assert.equal(form.el.draftBlock.hidden, true);
});

test("пустая заявка не отправляется", async () => {
  const form = setupForm();
  form.answers.push(respond(READY));
  await form.send("Когда доставка?");
  await form.send("");
  await form.send("   ");
  assert.equal(form.el.status.textContent, "Введите текст заявки.");
  assert.equal(form.el.draft.value, "");
  assert.equal(form.sent.length, 1);
});

test("ответ на ранее отправленную заявку отбрасывается", async () => {
  const form = setupForm();
  let answerSlow;
  let failSlow;
  form.answers.push(() => new Promise((resolve) => { answerSlow = resolve; }), respond(READY));
  form.answers.push(() => new Promise((_, reject) => { failSlow = reject; }), respond(READY));

  // Поздний ответ пришёл успешно.
  const slow = form.send("[timeout]");
  await form.send("Когда доставка?");
  answerSlow(response(MANUAL_REVIEW));
  await slow;
  assert.match(form.el.status.textContent, /Тема: Доставка/);
  assert.equal(form.el.draft.value, DRAFT);

  // Поздний ответ пришёл с ошибкой.
  const failing = form.send("[timeout]");
  await form.send("Когда доставка?");
  failSlow(new TypeError("Failed to fetch"));
  await failing;
  assert.match(form.el.status.textContent, /Тема: Доставка/);
  assert.equal(form.el.draft.value, DRAFT);
  assert.equal(form.el.draftBlock.hidden, false);
});

test("нет ответа сервиса: просит ручной разбор и очищает предыдущий черновик", { timeout: 2000 }, async () => {
  const form = setupForm({ timeoutMs: 20 });
  form.answers.push(respond(READY), hang);
  await form.send("Когда доставка?");
  assert.equal(form.el.draft.value, DRAFT);

  await form.send("[timeout]");
  assert.match(form.el.status.textContent, /ручной разбор/);
  assert.equal(form.el.draft.value, "");
  assert.equal(form.el.draftBlock.hidden, true);
});
