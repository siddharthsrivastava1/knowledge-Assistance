const TEAMS = [
  { key: "hr_key", label: "HR" },
  { key: "finance_key", label: "Finance" },
  { key: "general_key", label: "General" },
];

const SUGGESTIONS = [
  "What documents do you have access to?",
  "How many days of annual leave can I take?",
  "What is the expense reimbursement process?",
  "What is in the code of conduct?",
];

const STORAGE_KEY = "knowledge-assistant-team";

const chatEl = document.getElementById("chat");
const formEl = document.getElementById("form");
const inputEl = document.getElementById("input");
const sendBtn = document.getElementById("send");
const teamEl = document.getElementById("team");

TEAMS.forEach((t) => {
  const opt = document.createElement("option");
  opt.value = t.key;
  opt.textContent = t.label;
  teamEl.appendChild(opt);
});

const saved = localStorage.getItem(STORAGE_KEY);
if (saved && TEAMS.some((t) => t.key === saved)) teamEl.value = saved;
teamEl.addEventListener("change", () => localStorage.setItem(STORAGE_KEY, teamEl.value));

document.getElementById("suggestions").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-q]");
  if (!btn) return;
  inputEl.value = btn.dataset.q;
  formEl.requestSubmit();
});

inputEl.addEventListener("input", () => {
  inputEl.style.height = "auto";
  inputEl.style.height = `${Math.min(inputEl.scrollHeight, 120)}px`;
});

inputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    formEl.requestSubmit();
  }
});

function escapeHtml(s) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatAnswer(text, citations) {
  const escaped = escapeHtml(text);
  return escaped.replace(/\[(\d+)\]/g, (_, n) => {
    const i = Number(n) - 1;
    const c = citations[i];
    const title = c ? `${c.title} — ${c.section}` : `Source ${n}`;
    return `<a class="cite-ref" href="#cite-${n}" title="${escapeHtml(title)}">[${n}]</a>`;
  });
}

function renderCitations(citations) {
  if (!citations?.length) return "";
  return `<div class="citations">${citations
    .map(
      (c, i) =>
        `<div class="citation" id="cite-${i + 1}"><strong>[${i + 1}] ${escapeHtml(c.title)}</strong> — ${escapeHtml(c.section)}</div>`
    )
    .join("")}</div>`;
}

function appendMessage(role, html, extra = "") {
  const welcome = chatEl.querySelector(".welcome");
  if (welcome) welcome.remove();

  const wrap = document.createElement("div");
  wrap.className = `message ${role}`;
  wrap.innerHTML = `<div class="bubble">${html}</div>${extra}`;
  chatEl.appendChild(wrap);
  chatEl.scrollTop = chatEl.scrollHeight;
  return wrap;
}

function showTyping() {
  const el = document.createElement("div");
  el.className = "message assistant";
  el.id = "typing";
  el.innerHTML =
    '<div class="bubble typing"><span></span><span></span><span></span></div>';
  chatEl.appendChild(el);
  chatEl.scrollTop = chatEl.scrollHeight;
}

function hideTyping() {
  document.getElementById("typing")?.remove();
}

formEl.addEventListener("submit", async (e) => {
  e.preventDefault();
  const question = inputEl.value.trim();
  if (!question) return;

  appendMessage("user", escapeHtml(question));
  inputEl.value = "";
  inputEl.style.height = "auto";
  sendBtn.disabled = true;
  showTyping();

  try {
    const res = await fetch("/ask", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": teamEl.value,
      },
      body: JSON.stringify({ question }),
    });
    hideTyping();
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        res.status === 401
          ? "Unauthorized — check your API key."
          : data.error || `Request failed (${res.status})`;
      appendMessage("assistant", `<span class="error-text">${escapeHtml(msg)}</span>`);
    } else {
      appendMessage(
        "assistant",
        formatAnswer(data.answer ?? "", data.citations ?? []),
        renderCitations(data.citations)
      );
    }
  } catch {
    hideTyping();
    appendMessage(
      "assistant",
      '<span class="error-text">Could not reach the server. Is it running on port 3000?</span>'
    );
  } finally {
    sendBtn.disabled = false;
    inputEl.focus();
  }
});

const sugEl = document.getElementById("suggestions");
SUGGESTIONS.forEach((q) => {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.dataset.q = q;
  btn.textContent = q;
  sugEl.appendChild(btn);
});

inputEl.focus();