const TOPICS = { delivery: "Доставка", pricing: "Цены и оплата", other: "Другое" };
const MANUAL_REVIEW = "Автоматически разобрать заявку не удалось. Нужен ручной разбор: ответьте клиенту самостоятельно.";
const UNAVAILABLE = "Сервис недоступен. Нужен ручной разбор: ответьте клиенту самостоятельно.";
// Запас к 300 мс ожидания модели на сервере.
const REQUEST_TIMEOUT_MS = 5000;

function isReady(data) {
  return data?.status === "ready" && Object.hasOwn(TOPICS, data.topic) &&
    typeof data.draft === "string" && data.draft.trim() !== "";
}

// Обработчик отправки формы. Элементы описаны только полями value, hidden
// и textContent, поэтому в тесте вместо узлов страницы подходят заглушки.
export function createSubmitHandler({ message, status, draftBlock, draft, fetch = globalThis.fetch, timeoutMs = REQUEST_TIMEOUT_MS }) {
  // Номер последней отправленной заявки: ответы на предыдущие отбрасываем,
  // иначе поздний ответ сотрёт черновик по новой заявке.
  let latest = 0;

  const resetResult = (text) => {
    draft.value = "";
    draftBlock.hidden = true;
    status.textContent = text;
  };

  return async (event) => {
    event.preventDefault();
    const id = ++latest;
    const text = message.value.trim();
    if (text === "") {
      resetResult("Введите текст заявки.");
      return;
    }
    resetResult("Разбираем заявку…");
    // Если сервис не ответил, показываем ручной разбор, а не ждём вечно.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const reply = await fetch("/api/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });
      const data = await reply.json();
      if (id !== latest) return;
      if (isReady(data)) {
        status.textContent = `Тема: ${TOPICS[data.topic]}. Проверьте черновик перед отправкой.`;
        draft.value = data.draft;
        draftBlock.hidden = false;
      } else {
        resetResult(data?.status === "manual_review" ? MANUAL_REVIEW : UNAVAILABLE);
      }
    } catch {
      if (id === latest) resetResult(UNAVAILABLE);
    } finally {
      clearTimeout(timer);
    }
  };
}
