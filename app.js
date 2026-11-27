import { obfuscateLuau } from "./obfuscator.js";

const inputEl = document.getElementById("inputCode");
const outputEl = document.getElementById("outputCode");
const inputStatsEl = document.getElementById("inputStats");
const outputStatsEl = document.getElementById("outputStats");
const msgBox = document.getElementById("msgBox");
const statusBadge = document.getElementById("statusBadge");
const obfBtn = document.getElementById("obfuscateBtn");
const copyBtn = document.getElementById("copyBtn");
const downloadBtn = document.getElementById("downloadBtn");

const optString = document.getElementById("optString");
const optProperty = document.getElementById("optProperty");
const optNumber = document.getElementById("optNumber");
const optRename = document.getElementById("optRename");
const optFlow = document.getElementById("optFlow");
const optChunk = document.getElementById("optChunk");
const optAntiDump = document.getElementById("optAntiDump");
const optWatermark = document.getElementById("optWatermark");

let activePreset = "medium";
let turnstileWidgetId = null;
let turnstileEnabled = false;

function fmtBytes(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / (1024 * 1024)).toFixed(2) + " MB";
}

function updateInputStats() {
  const txt = inputEl.value || "";
  const bytes = new TextEncoder().encode(txt).length;
  const lines = txt ? txt.split("\n").length : 0;
  inputStatsEl.textContent = `${fmtBytes(bytes)} • ${lines.toLocaleString()} บรรทัด`;
}

function setMsg(text, ok = true) {
  msgBox.textContent = text;
  msgBox.className = "msg " + (text ? (ok ? "ok" : "err") : "");
}

function applyPreset(p) {
  activePreset = p;
  document.querySelectorAll(".preset-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.preset === p);
  });
  if (p === "light") {
    optString.checked = false;
    optProperty.checked = false;
    optNumber.checked = false;
    optRename.checked = true;
    optFlow.checked = false;
    optChunk.checked = false;
    optAntiDump.checked = false;
  } else if (p === "medium") {
    optString.checked = true;
    optProperty.checked = false;
    optNumber.checked = true;
    optRename.checked = true;
    optFlow.checked = true;
    optChunk.checked = false;
    optAntiDump.checked = false;
  } else {
    optString.checked = true;
    optProperty.checked = true;
    optNumber.checked = true;
    optRename.checked = true;
    optFlow.checked = true;
    optChunk.checked = true;
    optAntiDump.checked = true;
  }
}

document.querySelectorAll(".preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => applyPreset(btn.dataset.preset));
});

inputEl.addEventListener("input", updateInputStats);

document.getElementById("fileInput").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  inputEl.value = await file.text();
  updateInputStats();
  setMsg(`โหลดไฟล์ ${file.name} แล้ว`, true);
});

inputEl.addEventListener("dragover", (e) => {
  e.preventDefault();
  inputEl.classList.add("dragover");
});
inputEl.addEventListener("dragleave", () => inputEl.classList.remove("dragover"));
inputEl.addEventListener("drop", async (e) => {
  e.preventDefault();
  inputEl.classList.remove("dragover");
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  inputEl.value = await file.text();
  updateInputStats();
  setMsg(`โหลดไฟล์ ${file.name} แล้ว`, true);
});

document.getElementById("sampleBtn").addEventListener("click", () => {
  inputEl.value = `-- LuminaHub Sample Roblox Script
local Players = game:GetService("Players")
local lp = Players.LocalPlayer

local function greetPlayer(playerName: string, wave: number)
\tlocal msg = "Welcome to Lumina, " .. playerName .. "!"
\tprint(msg, "Wave:", wave)
end

task.spawn(function()
\tlocal bonus = 100
\tgreetPlayer(lp and lp.Name or "Guest", bonus)
end)`;
  updateInputStats();
});

document.getElementById("clearBtn").addEventListener("click", () => {
  inputEl.value = "";
  outputEl.value = "";
  copyBtn.disabled = true;
  downloadBtn.disabled = true;
  outputStatsEl.textContent = "รอการประมวลผล";
  updateInputStats();
  setMsg("", true);
});

copyBtn.addEventListener("click", async () => {
  if (!outputEl.value) return;
  await navigator.clipboard.writeText(outputEl.value);
  setMsg("📋 คัดลอกโค้ดที่ป้องกันแล้วเรียบร้อย!", true);
});

downloadBtn.addEventListener("click", () => {
  if (!outputEl.value) return;
  const blob = new Blob([outputEl.value], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "lumina_protected.luau";
  a.click();
  URL.revokeObjectURL(a.href);
});

obfBtn.addEventListener("click", () => {
  const code = inputEl.value;
  if (!code.trim()) {
    setMsg("กรุณาวางโค้ด Lua / Luau ก่อน", false);
    return;
  }

  obfBtn.disabled = true;
  statusBadge.textContent = "⏳ กำลัง Obfuscate...";
  setMsg("", true);

  try {
    const result = obfuscateLuau(code, {
      preset: activePreset,
      stringEncryption: optString.checked,
      propertyEncryption: optProperty.checked,
      numberObfuscation: optNumber.checked,
      renameLocals: optRename.checked,
      controlFlow: optFlow.checked,
      chunkPack: optChunk.checked,
      antiDump: optAntiDump.checked,
      watermark: optWatermark.checked,
    });
    outputEl.value = result.code;
    copyBtn.disabled = false;
    downloadBtn.disabled = false;
    outputStatsEl.textContent = `${fmtBytes(result.stats.outputBytes)} (เดิม ${fmtBytes(result.stats.originalBytes)}) • ${result.stats.durationMs} ms • ${result.stats.preset}`;
    statusBadge.textContent = "✅ สำเร็จ";
    setMsg("🛡️ ป้องกันโค้ดด้วย Lumina Obfuscator เรียบร้อยแล้ว!", true);
  } catch (err) {
    setMsg("Obfuscate ไม่สำเร็จ: " + err, false);
    statusBadge.textContent = "เกิดข้อผิดพลาด";
  } finally {
    obfBtn.disabled = false;
  }
});
