import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
// Firebase Web config — fill from Firebase Console (do not commit real keys). Main UI uses Vite + .env.local (see .env.example).
const firebaseConfig = {
  projectId: "your-project-id",
  appId: "YOUR_APP_ID",
  apiKey: "YOUR_WEB_API_KEY",
  authDomain: "your-project.firebaseapp.com",
  firestoreDatabaseId: "(default)",
  storageBucket: "your-project.appspot.com",
  messagingSenderId: "000000000000",
  measurementId: "",
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

const $app = document.getElementById("app");

const state = {
  user: null,
  profile: {
    employeeName: "",
    basicPay: "",
    payLevel: "",
    designation: "",
    department: "",
    pfNo: "",
    ticketNo: "",
    passNo: "",
    headquarter: "",
    appointmentDate: "",
    billFormatPreference: "GA31",
  },
  wizard: {
    step: 1,
    monthYear: "",
    manualDetails: "",
    templateFile: null,
    showAdvancedTemplate: false,
    documents: [],
  },
  busy: false,
};

function toast({ icon = "success", title }) {
  // SweetAlert2 toast
  Swal.fire({
    toast: true,
    position: "top-end",
    showConfirmButton: false,
    timer: 3000,
    timerProgressBar: true,
    icon,
    title,
  });
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function cx(...classes) {
  return classes.filter(Boolean).join(" ");
}

function setBusy(v) {
  state.busy = !!v;
  render();
}

async function loadProfile() {
  const token = await state.user.getIdToken();
  const res = await fetch("/api/settings", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error("Failed to load profile");
  const data = await res.json();
  if (data && typeof data === "object") {
    state.profile = {
      employeeName: data.employeeName || "",
      basicPay: data.basicPay || "",
      payLevel: data.payLevel || "",
      designation: data.designation || "",
      department: data.department || "",
      pfNo: data.pfNo || "",
      ticketNo: data.ticketNo || "",
      passNo: data.passNo || "",
      headquarter: data.headquarter || "",
      appointmentDate: data.appointmentDate || "",
      billFormatPreference: data.billFormatPreference === "WR" ? "WR" : "GA31",
    };
  }
}

async function saveProfile() {
  const token = await state.user.getIdToken();
  const res = await fetch("/api/settings", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      employeeName: state.profile.employeeName || "",
      basicPay: state.profile.basicPay || "",
      payLevel: state.profile.payLevel || "",
      designation: state.profile.designation || "",
      department: state.profile.department || "",
      pfNo: state.profile.pfNo || "",
      ticketNo: state.profile.ticketNo || "",
      passNo: state.profile.passNo || "",
      headquarter: state.profile.headquarter || "",
      appointmentDate: state.profile.appointmentDate || "",
      billFormatPreference: state.profile.billFormatPreference === "WR" ? "WR" : "GA31",
    }),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error || "Failed to save profile");
  }
}

function setWizard(patch) {
  state.wizard = { ...state.wizard, ...patch };
  render();
}

function setProfile(patch) {
  state.profile = { ...state.profile, ...patch };
  render();
}

function nextStep() {
  setWizard({ step: Math.min(4, state.wizard.step + 1) });
}
function prevStep() {
  setWizard({ step: Math.max(1, state.wizard.step - 1) });
}

function parseFilenameFromDisposition(value) {
  if (!value) return null;
  // content-disposition: attachment; filename="TA_Bill_foo.xlsx"
  const m = /filename\*?=(?:UTF-8''|")?([^\";\n]+)"?/i.exec(value);
  if (!m) return null;
  return decodeURIComponent(m[1].replaceAll('"', "").trim());
}

async function submitGenerate() {
  if (!state.user) return;

  const required = [
    ["employeeName", "Employee Name"],
    ["basicPay", "Basic Pay"],
    ["payLevel", "Pay Level"],
    ["designation", "Designation"],
    ["pfNo", "PF No"],
    ["monthYear", "Month/Year"],
    ["manualDetails", "Manual Journey Details"],
  ];
  for (const [key, label] of required) {
    const val =
      key in state.profile ? state.profile[key] : state.wizard[key] || "";
    if (!String(val).trim()) {
      toast({ icon: "error", title: `Missing: ${label}` });
      return;
    }
  }

  setBusy(true);
  try {
    const token = await state.user.getIdToken();
    const fd = new FormData();

    // Profile fields expected by backend
    fd.append("employeeName", state.profile.employeeName);
    fd.append("basicPay", state.profile.basicPay);
    fd.append("payLevel", state.profile.payLevel || "");
    fd.append("designation", state.profile.designation);
    fd.append("appointmentDate", state.profile.appointmentDate || "");
    fd.append("department", state.profile.department || "");
    fd.append("pfNo", state.profile.pfNo || "");
    fd.append("ticketNo", state.profile.ticketNo || "");
    fd.append("headquarter", state.profile.headquarter || "");
    fd.append("monthYear", state.wizard.monthYear);
    fd.append("manualDetails", state.wizard.manualDetails);
    fd.append(
      "billFormat",
      state.profile.billFormatPreference === "WR" ? "WR" : "GA31"
    );

    // Optional template
    if (state.wizard.templateFile) {
      fd.append("template", state.wizard.templateFile);
    }

    // Documents (multiple)
    for (const f of state.wizard.documents || []) {
      fd.append("documents", f);
    }

    const resp = await fetch("/api/generate-ta", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: fd,
    });

    if (!resp.ok) {
      let msg = `Request failed (${resp.status})`;
      try {
        const j = await resp.json();
        if (j?.error) msg = j.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }

    const blob = await resp.blob();
    const cd = resp.headers.get("content-disposition");
    const filename =
      parseFilenameFromDisposition(cd) ||
      `TA_Bill_${new Date().toISOString().slice(0, 10)}.xlsx`;

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    toast({ icon: "success", title: "Excel generated and downloaded." });
  } catch (e) {
    toast({ icon: "error", title: e?.message || "Failed to generate Excel." });
  } finally {
    setBusy(false);
  }
}

function openProfileModal() {
  const p = state.profile;
  const html = `
    <div class="text-left">
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        ${field("Employee Name", "employeeName", p.employeeName)}
        ${field("Basic Pay", "basicPay", p.basicPay, "number")}
        ${field("Pay Level", "payLevel", p.payLevel)}
        ${field("Designation", "designation", p.designation)}
        ${field("Department", "department", p.department)}
        ${field("PF No", "pfNo", p.pfNo)}
        ${field("T.No.", "ticketNo", p.ticketNo)}
        ${field("Pass No./UPN No.", "passNo", p.passNo)}
        ${field("Headquarter", "headquarter", p.headquarter)}
        <label class="block sm:col-span-2">
          <span class="text-xs font-semibold text-slate-700">Choose Bill Print Format</span>
          <select id="pf_billFormatPreference" class="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200">
            <option value="GA31" ${p.billFormatPreference === "WR" ? "" : "selected"}>Standard Form (G.A. 31)</option>
            <option value="WR" ${p.billFormatPreference === "WR" ? "selected" : ""}>Western Railway Format</option>
          </select>
        </label>
      </div>
      <p class="mt-3 text-xs text-slate-500">
        Saved to your account on the server (MongoDB).
      </p>
    </div>
  `;

  Swal.fire({
    title: "Profile Settings",
    html,
    focusConfirm: false,
    showCancelButton: true,
    confirmButtonText: "Save",
    cancelButtonText: "Close",
    preConfirm: () => {
      const get = (id) =>
        document.getElementById(`pf_${id}`)?.value?.trim?.() || "";
      return {
        employeeName: get("employeeName"),
        basicPay: get("basicPay"),
        payLevel: get("payLevel"),
        designation: get("designation"),
        department: get("department"),
        pfNo: get("pfNo"),
        ticketNo: get("ticketNo"),
        passNo: get("passNo"),
        headquarter: get("headquarter"),
        billFormatPreference:
          document.getElementById("pf_billFormatPreference")?.value === "WR"
            ? "WR"
            : "GA31",
      };
    },
  }).then(async (result) => {
    if (!result.isConfirmed) return;
    setProfile(result.value);
    try {
      await saveProfile();
      toast({ icon: "success", title: "Profile saved." });
    } catch (e) {
      toast({ icon: "error", title: e?.message || "Failed to save profile." });
    }
  });
}

function field(label, id, value, type = "text") {
  return `
    <label class="block">
      <span class="text-xs font-semibold text-slate-700">${escapeHtml(
        label
      )}</span>
      <input id="pf_${escapeHtml(id)}" type="${escapeHtml(type)}"
        value="${escapeHtml(value)}"
        class="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200" />
    </label>
  `;
}

function progressPill(step, current, label) {
  const active = step === current;
  const done = step < current;
  return `
    <div class="${cx(
      "flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold",
      active
        ? "bg-brand-600 text-white"
        : done
        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
        : "bg-slate-100 text-slate-600"
    )}">
      <span class="${cx(
        "inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px]",
        active
          ? "bg-white/20"
          : done
          ? "bg-emerald-600 text-white"
          : "bg-white text-slate-600"
      )}">${step}</span>
      <span>${escapeHtml(label)}</span>
    </div>
  `;
}

function renderLogin() {
  $app.innerHTML = `
    <div class="min-h-screen flex items-center justify-center p-4">
      <div class="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div class="p-6">
          <div class="flex items-center justify-between">
            <div>
              <h1 class="text-lg font-bold">TA Bill Automator</h1>
              <p class="text-xs text-slate-500">Sign in to generate TA & Contingency bills.</p>
            </div>
            <div class="h-10 w-10 rounded-xl bg-brand-600/10 flex items-center justify-center text-brand-700 font-bold">TA</div>
          </div>

          <div class="mt-5 grid gap-3">
            <label class="block">
              <span class="text-xs font-semibold text-slate-700">Email</span>
              <input id="email" type="email" autocomplete="email"
                class="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
                placeholder="you@example.com" />
            </label>
            <label class="block">
              <span class="text-xs font-semibold text-slate-700">Password</span>
              <input id="password" type="password" autocomplete="current-password"
                class="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
                placeholder="••••••••" />
            </label>
          </div>

          <div class="mt-5 grid grid-cols-2 gap-3">
            <button id="btnLogin" class="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-200">
              Login
            </button>
            <button id="btnSignup" class="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand-200">
              Sign up
            </button>
          </div>

          <p class="mt-4 text-[11px] text-slate-500">
            By continuing, you agree to use this tool responsibly. Your profile is saved on the server under your account.
          </p>
        </div>
      </div>
    </div>
  `;

  const emailEl = document.getElementById("email");
  const passEl = document.getElementById("password");

  document.getElementById("btnLogin").onclick = async () => {
    const email = emailEl.value.trim();
    const password = passEl.value;
    if (!email || !password) return toast({ icon: "error", title: "Email & password required." });
    try {
      await signInWithEmailAndPassword(auth, email, password);
      toast({ icon: "success", title: "Welcome back." });
    } catch (e) {
      toast({ icon: "error", title: e?.message || "Login failed." });
    }
  };

  document.getElementById("btnSignup").onclick = async () => {
    const email = emailEl.value.trim();
    const password = passEl.value;
    if (!email || !password) return toast({ icon: "error", title: "Email & password required." });
    try {
      await createUserWithEmailAndPassword(auth, email, password);
      toast({ icon: "success", title: "Account created." });
    } catch (e) {
      toast({ icon: "error", title: e?.message || "Signup failed." });
    }
  };
}

function renderDashboard() {
  const p = state.profile;
  const w = state.wizard;
  const step = w.step;

  const stepCard = (() => {
    if (step === 1) {
      return `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          ${miniInput("Employee Name", "employeeName", p.employeeName, (v) => setProfile({ employeeName: v }))}
          ${miniInput("Basic Pay", "basicPay", p.basicPay, (v) => setProfile({ basicPay: v }), "number")}
          ${miniInput("Pay Level", "payLevel", p.payLevel, (v) => setProfile({ payLevel: v }))}
          ${miniInput("Designation", "designation", p.designation, (v) => setProfile({ designation: v }))}
          ${miniInput("Department", "department", p.department, (v) => setProfile({ department: v }))}
          ${miniInput("PF No", "pfNo", p.pfNo, (v) => setProfile({ pfNo: v }))}
          ${miniInput("Ticket/Pass No", "ticketNo", p.ticketNo, (v) => setProfile({ ticketNo: v }))}
          ${miniInput("Headquarter", "headquarter", p.headquarter, (v) => setProfile({ headquarter: v }))}
          ${miniInput("Month/Year", "monthYear", w.monthYear, (v) => setWizard({ monthYear: v }), "month")}
        </div>
        <p class="mt-3 text-xs text-slate-500">
          Tip: Use <span class="font-mono">Profile Settings</span> to save defaults (auto-filled next time).
        </p>
      `;
    }
    if (step === 2) {
      return `
        <label class="block">
          <span class="text-xs font-semibold text-slate-700">Manual Journey Details</span>
          <textarea id="manualDetails" rows="10"
            class="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
            placeholder="Paste journey log here (dates, trains, times, local travel, etc).">${escapeHtml(
              w.manualDetails
            )}</textarea>
          <p class="mt-2 text-[11px] text-slate-500">
            Keep it chronological. Mention local travel for contingency (auto/taxi, distance/km if available).
          </p>
        </label>
      `;
    }
    if (step === 3) {
      return `
        <div class="space-y-3">
          <div class="rounded-2xl border border-slate-200 bg-white p-5">
            <div class="flex items-start justify-between gap-3">
              <div>
                <div class="text-sm font-semibold">Attach Tickets, Office Orders, or Receipts</div>
                <div class="text-xs text-slate-500">Images/PDFs (multiple). This is the primary input.</div>
              </div>
              <div class="text-[11px] text-slate-500">${(w.documents || []).length} file(s)</div>
            </div>
            <input id="docFiles" type="file" multiple accept="image/*,.pdf"
              class="mt-4 block w-full text-sm file:mr-3 file:rounded-xl file:border-0 file:bg-slate-900 file:px-4 file:py-3 file:text-white hover:file:bg-slate-800" />
            <div class="mt-3 max-h-28 overflow-auto text-[11px] text-slate-600 space-y-1">
              ${(w.documents || [])
                .map((f) => `<div class="truncate">• ${escapeHtml(f.name)}</div>`)
                .join("")}
            </div>
          </div>

          <button id="advToggle" type="button"
            class="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-slate-900">
            <span>⚙️</span>
            <span>Advanced: Use Custom Department Template</span>
          </button>

          <div id="templateWrap" class="${w.showAdvancedTemplate ? "" : "hidden"} rounded-xl border border-slate-200 bg-white p-4">
            <div class="flex items-start justify-between gap-3">
              <div>
                <div class="text-sm font-semibold">Custom Template (.xlsx)</div>
                <div class="text-xs text-slate-500">Optional. If hidden, we auto-generate the official bill.</div>
              </div>
              <div class="text-[11px] text-slate-500">${w.templateFile ? escapeHtml(w.templateFile.name) : "No file"}</div>
            </div>
            <input id="templateFile" type="file" accept=".xlsx"
              class="mt-3 block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-600 file:px-3 file:py-2 file:text-white hover:file:bg-brand-700" />
          </div>
        </div>
      `;
    }
    // step 4
    return `
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div class="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4">
          <div class="text-sm font-semibold">Review</div>
          <div class="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
            ${kv("Name", p.employeeName)}
            ${kv("Designation", p.designation)}
            ${kv("Basic Pay", p.basicPay)}
            ${kv("Pay Level", p.payLevel)}
            ${kv("Month/Year", w.monthYear)}
            ${kv("Department", p.department)}
            ${kv("PF No", p.pfNo)}
            ${kv("Ticket/Pass No", p.ticketNo)}
            ${kv("Headquarter", p.headquarter)}
            ${kv(
              "Bill format",
              p.billFormatPreference === "WR" ? "Western Railway" : "Standard (G.A. 31)"
            )}
            ${kv("Template", w.templateFile ? w.templateFile.name : "None (auto-generate)")}
            ${kv("Documents", `${(w.documents || []).length} file(s)`)}
          </div>
          <div class="mt-4 rounded-lg bg-slate-50 border border-slate-200 p-3">
            <div class="text-xs font-semibold text-slate-700">Journey Details</div>
            <pre class="mt-2 whitespace-pre-wrap text-[12px] text-slate-700 max-h-48 overflow-auto">${escapeHtml(
              w.manualDetails
            )}</pre>
          </div>
        </div>

        <div class="rounded-xl border border-slate-200 bg-white p-4">
          <div class="text-sm font-semibold">Generate</div>
          <p class="mt-1 text-xs text-slate-500">
            We’ll send your inputs to the AI engine and download a generated Excel.
          </p>
          <button id="btnGenerate"
            class="${cx(
              "mt-4 w-full rounded-xl px-4 py-3 text-sm font-semibold text-white focus:outline-none focus:ring-2 focus:ring-brand-200",
              state.busy ? "bg-brand-400 cursor-not-allowed" : "bg-brand-600 hover:bg-brand-700"
            )}"
            ${state.busy ? "disabled" : ""}>
            ${state.busy ? spinner("AI is calculating your TA...") : "Generate Official TA Bill"}
          </button>
          <p class="mt-3 text-[11px] text-slate-500">
            Authorization uses your Firebase ID token (Bearer).
          </p>
        </div>
      </div>
    `;
  })();

  $app.innerHTML = `
    <div class="min-h-screen">
      <div class="sticky top-0 z-10 border-b border-slate-200 bg-white/80 backdrop-blur">
        <div class="mx-auto max-w-6xl px-4 py-3 flex items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <div class="h-10 w-10 rounded-xl bg-brand-600 flex items-center justify-center text-white font-bold">TA</div>
            <div>
              <div class="text-sm font-bold leading-tight">TA & Contingency Bill Automation</div>
              <div class="text-xs text-slate-500 leading-tight">Compact wizard • Template-aware • Auto-download</div>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button id="btnProfile" class="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-50">
              Profile Settings
            </button>
            <button id="btnLogout" class="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800">
              Logout
            </button>
          </div>
        </div>
      </div>

      <div class="mx-auto max-w-6xl px-4 py-5">
        <div class="flex flex-wrap gap-2">
          ${progressPill(1, step, "Basic Info")}
          ${progressPill(2, step, "Journey Logs")}
          ${progressPill(3, step, "Uploads")}
          ${progressPill(4, step, "Review")}
        </div>

        <div class="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div class="flex items-center justify-between gap-3">
            <div>
              <div class="text-sm font-semibold">Step ${step} of 4</div>
              <div class="text-xs text-slate-500">${stepHint(step)}</div>
            </div>
            <div class="flex items-center gap-2">
              <button id="btnPrev" class="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-50" ${step === 1 || state.busy ? "disabled" : ""}>
                Previous
              </button>
              <button id="btnNext" class="rounded-lg bg-brand-600 px-3 py-2 text-xs font-semibold text-white hover:bg-brand-700" ${step === 4 || state.busy ? "disabled" : ""}>
                Next
              </button>
            </div>
          </div>

          <div class="mt-4">${stepCard}</div>
        </div>
      </div>
    </div>
  `;

  // Top actions
  document.getElementById("btnLogout").onclick = async () => {
    try {
      await signOut(auth);
      toast({ icon: "success", title: "Logged out." });
    } catch (e) {
      toast({ icon: "error", title: e?.message || "Logout failed." });
    }
  };
  document.getElementById("btnProfile").onclick = openProfileModal;

  // Step nav
  document.getElementById("btnPrev").onclick = prevStep;
  document.getElementById("btnNext").onclick = nextStep;

  // Step-specific bindings
  if (step === 2) {
    const ta = document.getElementById("manualDetails");
    ta.oninput = (e) => setWizard({ manualDetails: e.target.value });
  }
  if (step === 3) {
    const t = document.getElementById("templateFile");
    const d = document.getElementById("docFiles");
    const adv = document.getElementById("advToggle");
    if (adv) {
      adv.onclick = () => setWizard({ showAdvancedTemplate: !state.wizard.showAdvancedTemplate });
    }
    t.onchange = (e) => {
      const f = e.target.files?.[0] || null;
      setWizard({ templateFile: f });
    };
    d.onchange = (e) => {
      const files = Array.from(e.target.files || []);
      setWizard({ documents: files });
    };
  }
  if (step === 4) {
    document.getElementById("btnGenerate").onclick = submitGenerate;
  }
}

function stepHint(step) {
  if (step === 1) return "Confirm your profile and month/year.";
  if (step === 2) return "Paste your journey details (chronological).";
  if (step === 3) return "Upload optional template and supporting documents.";
  return "Review everything and generate the Excel.";
}

function miniInput(label, id, value, onChange, type = "text") {
  // returns markup; bindings are added after render (via querySelector)
  const inputId = `in_${id}`;
  // We'll attach listeners after render using a delegated approach.
  setTimeout(() => {
    const el = document.getElementById(inputId);
    if (el) {
      el.oninput = (e) => onChange(e.target.value);
    }
  }, 0);
  return `
    <label class="block">
      <span class="text-xs font-semibold text-slate-700">${escapeHtml(label)}</span>
      <input id="${escapeHtml(inputId)}" type="${escapeHtml(type)}" value="${escapeHtml(value)}"
        class="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200" />
    </label>
  `;
}

function kv(k, v) {
  return `
    <div class="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <div class="text-[11px] font-semibold text-slate-600">${escapeHtml(k)}</div>
      <div class="mt-0.5 text-sm font-semibold text-slate-900 truncate">${escapeHtml(v)}</div>
    </div>
  `;
}

function spinner(text) {
  return `
    <span class="inline-flex items-center justify-center gap-2">
      <span class="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white"></span>
      <span>${escapeHtml(text)}</span>
    </span>
  `;
}

function render() {
  if (!state.user) return renderLogin();
  return renderDashboard();
}

// Auth state listener
onAuthStateChanged(auth, async (user) => {
  state.user = user || null;
  if (user) {
    try {
      await loadProfile();
    } catch (e) {
      toast({ icon: "error", title: e?.message || "Failed to load profile." });
    }
  } else {
    // reset to avoid leaking values between accounts
    state.profile = {
      employeeName: "",
      basicPay: "",
      payLevel: "",
      designation: "",
      department: "",
      pfNo: "",
      ticketNo: "",
      passNo: "",
      headquarter: "",
      appointmentDate: "",
      billFormatPreference: "GA31",
    };
    state.wizard = {
      step: 1,
      monthYear: "",
      manualDetails: "",
      templateFile: null,
      showAdvancedTemplate: false,
      documents: [],
    };
  }
  render();
});

render();

