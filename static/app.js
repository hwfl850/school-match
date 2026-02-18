const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "content-type": "application/json" },
    credentials: "include",
    ...opts
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed: ${res.status}`);
  return data;
}

function fmtDateTime(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  } catch {
    return iso;
  }
}

function timeLeftMs(iso) {
  const t = new Date(iso).getTime();
  return t - Date.now();
}

function formatCountdown(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

async function requireAuth() {
  try {
    return await api("/api/me", { method: "GET" });
  } catch {
    location.href = "/login.html";
    return null;
  }
}

async function logout() {
  try {
    await api("/api/logout", { method: "POST", body: JSON.stringify({}) });
  } finally {
    location.href = "/login.html";
  }
}

function setTopbar(meData) {
  const u = meData?.user;
  if (!u) return;
  const who = $("#who");
  if (who) who.textContent = `${u.profile?.displayName || u.username} · ${u.school || "No school"}`;
  const btn = $("#logoutBtn");
  if (btn) btn.onclick = () => logout();
}

const GENDER_QUESTION = { key: "gender", section: "About You", text: "I am:", options: ["Male", "Female"] };

const QUESTIONNAIRE = [
  // Values
  { key: "v_risk", section: "Values", text: "Risk-taking vs. risk-averse: which is more you?", left: "Risk-taking", right: "Risk-averse" },
  {
    key: "v_rulebend",
    section: "Values",
    text: "If cheating was the only way to pass, would you do it?",
    left: "Absolutely",
    right: "Never"
  },
  {
    key: "v_conflict",
    section: "Values",
    text: "When there’s conflict, I’d rather address it immediately than let it cool off.",
    left: "Let it cool off",
    right: "Address immediately"
  },
  // Interests
  { key: "i_kendrick_bieber", section: "Interests", text: "Kendrick or Bieber?", left: "Kendrick", right: "Bieber" },
  { key: "i_sports", section: "Interests", text: "Sports are a big part of my life.", left: "Not at all", right: "Very much" },
  { key: "i_creative", section: "Interests", text: "Creative hobbies (art, writing, music, etc.) are my thing.", left: "Not at all", right: "Very much" },
  // Lifestyle
  { key: "l_sleep", section: "Lifestyle", text: "My ideal schedule is more early-bird than night-owl.", left: "Night-owl", right: "Early-bird" },
  { key: "l_weekend", section: "Lifestyle", text: "My weekends are usually social.", left: "Low-key", right: "Social" },
  // Relationship preferences
  { key: "r_serious", section: "Preferences", text: "Right now I’m looking for something more serious.", left: "Casual", right: "Serious" },
  { key: "r_pda", section: "Preferences", text: "I’m comfortable with public displays of affection (PDA).", left: "Not comfortable", right: "Very comfortable" }
];

function renderQuestionnaire(container, answers = {}, gender = "", inRelationship = false) {
  container.innerHTML = "";

  const genderWrap = document.createElement("div");
  genderWrap.className = "card";
  genderWrap.style.marginTop = "10px";
  const genderTitle = document.createElement("h3");
  genderTitle.textContent = GENDER_QUESTION.section;
  genderTitle.style.margin = "0 0 6px";
  genderWrap.appendChild(genderTitle);
  const genderP = document.createElement("div");
  genderP.textContent = GENDER_QUESTION.text;
  genderP.style.fontWeight = "700";
  genderWrap.appendChild(genderP);
  const genderRow = document.createElement("div");
  genderRow.style.display = "flex";
  genderRow.style.gap = "16px";
  genderRow.style.marginTop = "10px";
  for (const opt of GENDER_QUESTION.options) {
    const label = document.createElement("label");
    label.style.display = "inline-flex";
    label.style.alignItems = "center";
    label.style.gap = "6px";
    label.style.color = "var(--text)";
    label.style.cursor = "pointer";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "gender";
    input.value = opt.toLowerCase();
    input.style.width = "auto";
    input.style.margin = "0";
    if (gender === opt.toLowerCase()) input.checked = true;
    const span = document.createElement("span");
    span.textContent = opt;
    label.appendChild(input);
    label.appendChild(span);
    genderRow.appendChild(label);
  }
  genderWrap.appendChild(genderRow);

  const relP = document.createElement("div");
  relP.textContent = "Are you currently in a relationship?";
  relP.style.fontWeight = "700";
  relP.style.marginTop = "14px";
  genderWrap.appendChild(relP);
  const relNote = document.createElement("div");
  relNote.className = "muted small";
  relNote.textContent = "If yes, you'll be excluded from matching.";
  relNote.style.marginTop = "4px";
  genderWrap.appendChild(relNote);
  const relRow = document.createElement("div");
  relRow.style.display = "flex";
  relRow.style.gap = "16px";
  relRow.style.marginTop = "10px";
  for (const opt of [{label: "Yes", val: "yes"}, {label: "No", val: "no"}]) {
    const label = document.createElement("label");
    label.style.display = "inline-flex";
    label.style.alignItems = "center";
    label.style.gap = "6px";
    label.style.color = "var(--text)";
    label.style.cursor = "pointer";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "in_relationship";
    input.value = opt.val;
    input.style.width = "auto";
    input.style.margin = "0";
    if (inRelationship && opt.val === "yes") input.checked = true;
    if (!inRelationship && opt.val === "no") input.checked = true;
    const span = document.createElement("span");
    span.textContent = opt.label;
    label.appendChild(input);
    label.appendChild(span);
    relRow.appendChild(label);
  }
  genderWrap.appendChild(relRow);
  container.appendChild(genderWrap);

  let lastSection = null;
  for (const q of QUESTIONNAIRE) {
    if (q.section !== lastSection) {
      const h = document.createElement("h3");
      h.textContent = q.section;
      h.style.margin = "14px 0 6px";
      container.appendChild(h);
      lastSection = q.section;
    }
    const wrap = document.createElement("div");
    wrap.className = "card";
    wrap.style.marginTop = "10px";

    const p = document.createElement("div");
    p.textContent = q.text;
    p.style.fontWeight = "700";
    wrap.appendChild(p);

    const labelRow = document.createElement("div");
    labelRow.style.display = "flex";
    labelRow.style.justifyContent = "space-between";
    labelRow.style.marginTop = "10px";

    const left = document.createElement("div");
    left.className = "muted small";
    left.textContent = `← ${q.left}`;

    const right = document.createElement("div");
    right.className = "muted small";
    right.textContent = `${q.right} →`;

    labelRow.appendChild(left);
    labelRow.appendChild(right);
    wrap.appendChild(labelRow);

    const radios = document.createElement("div");
    radios.style.display = "flex";
    radios.style.gap = "10px";
    radios.style.justifyContent = "center";
    radios.style.marginTop = "8px";

    for (let i = 1; i <= 5; i++) {
      const id = `${q.key}_${i}`;
      const label = document.createElement("label");
      label.style.display = "inline-flex";
      label.style.alignItems = "center";
      label.style.gap = "6px";
      label.style.margin = "0";
      label.style.color = "var(--text)";
      label.style.fontSize = "13px";
      label.style.cursor = "pointer";
      label.htmlFor = id;

      const input = document.createElement("input");
      input.type = "radio";
      input.name = q.key;
      input.id = id;
      input.value = String(i);
      input.style.width = "auto";
      input.style.margin = "0";
      if (Number(answers[q.key]) === i) input.checked = true;

      const span = document.createElement("span");
      span.textContent = String(i);
      span.className = "muted";

      label.appendChild(input);
      label.appendChild(span);
      radios.appendChild(label);
    }

    wrap.appendChild(radios);
    container.appendChild(wrap);
  }
}

function collectAnswers(formEl) {
  const answers = {};
  for (const q of QUESTIONNAIRE) {
    const el = formEl.querySelector(`input[name="${q.key}"]:checked`);
    if (el) answers[q.key] = Number(el.value);
  }
  return answers;
}

function schoolOptions(selectEl, schools, selected) {
  selectEl.innerHTML = "";
  const def = document.createElement("option");
  def.value = "";
  def.textContent = "Select your school";
  selectEl.appendChild(def);
  for (const s of schools) {
    const opt = document.createElement("option");
    opt.value = s;
    opt.textContent = s;
    if (s === selected) opt.selected = true;
    selectEl.appendChild(opt);
  }
}

function routeGuardHasSchool(meData) {
  if (!meData?.user?.school) {
    location.href = "/school.html";
    return false;
  }
  return true;
}

async function initLogin() {
  try {
    const meData = await api("/api/me", { method: "GET" });
    if (meData?.user) {
      const u = meData.user;
      if (u.school && u.questionnaire?.completedAt) {
        location.href = "/school-matches.html";
      } else if (u.school) {
        location.href = "/questionnaire.html";
      } else {
        location.href = "/school.html";
      }
      return;
    }
  } catch {
  }

  const schools = [
    "Catholic High School",
    "Pensacola High School",
    "Washington High School",
    "Gulf Breeze High School",
    "Tate High School",
    "West Florida High School"
  ];
  schoolOptions($("#regSchool"), schools, "");

  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#loginErr").textContent = "";
    try {
      const loginRes = await api("/api/login", {
        method: "POST",
        body: JSON.stringify({
          username: $("#loginUser").value,
          password: $("#loginPass").value
        })
      });
      const u = loginRes.user;
      if (u?.school && u?.questionnaire?.completedAt) {
        location.href = "/school-matches.html";
      } else if (u?.school) {
        location.href = "/questionnaire.html";
      } else {
        location.href = "/school.html";
      }
    } catch (err) {
      $("#loginErr").textContent = String(err.message || err);
    }
  });

  $("#registerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#regErr").textContent = "";
    try {
      const photoFile = $("#regPhoto")?.files?.[0] || null;
      if (!photoFile) throw new Error("Please add a profile photo.");
      const photoDataUrl = await fileToDataUrl(photoFile);

      await api("/api/register", {
        method: "POST",
        body: JSON.stringify({
          username: $("#regUser").value,
          password: $("#regPass").value,
          dob: $("#regDob").value,
          school: $("#regSchool").value,
          phone: $("#regPhone").value,
          photoDataUrl
        })
      });
      location.href = "/questionnaire.html";
    } catch (err) {
      $("#regErr").textContent = String(err.message || err);
    }
  });
}

function fileToDataUrl(file) {
  const MAX_FILE_SIZE = 4_000_000;
  if (file.size > MAX_FILE_SIZE) {
    return Promise.reject(new Error("Photo must be under 4 MB."));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read photo"));
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      compressImage(dataUrl, 600, 0.7)
        .then(resolve)
        .catch(() => resolve(dataUrl));
    };
    reader.readAsDataURL(file);
  });
}

function compressImage(dataUrl, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let w = img.width, h = img.height;
      if (w > maxDim || h > maxDim) {
        const ratio = Math.min(maxDim / w, maxDim / h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);
      const compressed = canvas.toDataURL("image/jpeg", quality);
      resolve(compressed);
    };
    img.onerror = () => reject(new Error("Could not load image"));
    img.src = dataUrl;
  });
}

async function initSchool() {
  const meData = await requireAuth();
  if (!meData) return;
  setTopbar(meData);
  schoolOptions($("#schoolSel"), meData.schools, meData.user.school);
  $("#schoolForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#schoolErr").textContent = "";
    try {
      await api("/api/school", { method: "POST", body: JSON.stringify({ school: $("#schoolSel").value }) });
      if (meData.user?.questionnaire?.completedAt) {
        location.href = "/school-matches.html";
      } else {
        location.href = "/questionnaire.html";
      }
    } catch (err) {
      $("#schoolErr").textContent = String(err.message || err);
    }
  });
}

async function initQuestionnaire() {
  const meData = await requireAuth();
  if (!meData) return;
  setTopbar(meData);
  if (!routeGuardHasSchool(meData)) return;

  const q = await api("/api/questionnaire", { method: "GET" });
  const answers = q.questionnaire?.answers || {};
  const savedGender = q.questionnaire?.gender || "";
  const savedInRelationship = q.questionnaire?.inRelationship || false;
  renderQuestionnaire($("#qContainer"), answers, savedGender, savedInRelationship);

  $("#qForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#qErr").textContent = "";
    $("#qOk").textContent = "";
    try {
      const ans = collectAnswers($("#qForm"));
      const genderEl = $("#qForm").querySelector('input[name="gender"]:checked');
      if (!genderEl) throw new Error("Please select your gender (Male or Female).");
      const gender = genderEl.value;
      const relEl = $("#qForm").querySelector('input[name="in_relationship"]:checked');
      if (!relEl) throw new Error("Please answer whether you are currently in a relationship.");
      const inRelationship = relEl.value === "yes";
      if (Object.keys(ans).length < 8) throw new Error("Please answer all (or almost all) questions.");
      await api("/api/questionnaire", { method: "POST", body: JSON.stringify({ answers: ans, gender, inRelationship }) });
      $("#qOk").textContent = "Saved! Check back for your match when the admin sends out the drop.";
      setTimeout(() => (location.href = "/reveal.html"), 650);
    } catch (err) {
      $("#qErr").textContent = String(err.message || err);
    }
  });
}

async function initMatch() {
  const meData = await requireAuth();
  if (!meData) return;
  setTopbar(meData);
  if (!routeGuardHasSchool(meData)) return;

  const countdownEl = $("#countdown");
  const countdownDate = $("#countdownDate");
  const status = $("#status");
  const matchArea = $("#matchArea");
  const schoolMatchesArea = $("#schoolMatchesArea");
  let countdownInterval = null;

  function startCountdown(targetIso) {
    if (countdownInterval) clearInterval(countdownInterval);
    if (countdownDate) countdownDate.textContent = fmtDateTime(targetIso) + " (Central)";
    const tick = () => {
      const left = timeLeftMs(targetIso);
      if (countdownEl) countdownEl.textContent = left > 0 ? formatCountdown(left) : "00:00:00";
      if (left <= 0) {
        clearInterval(countdownInterval);
        refresh();
      }
    };
    tick();
    countdownInterval = setInterval(tick, 1000);
  }

  async function refresh() {
    const m = await api("/api/match", { method: "GET" });
    if (m.nextRevealAt) startCountdown(m.nextRevealAt);
    status.textContent = m.status === "locked"
      ? "Matches haven't dropped yet"
      : "This week's drop is live!";

    if (m.status === "locked") {
      matchArea.innerHTML = "";
    } else if (m.status === "none") {
      matchArea.innerHTML = `<div class="muted" style="padding:8px 0;">No match for you this week. That means to get more people to join. Also, new questions will be released on Wednesday to change the results.</div>`;
    } else if (m.status === "ready") {
      const u = m.match.user;
      const phone = m.match.phone;
      const traits = (m.match.sharedTraits || [])
        .map((t) => `<div class="trait"><b>${escapeHtml(t.label)}</b><span class="muted small">${escapeHtml(t.value)}</span></div>`)
        .join("");
      const photo = u.profile?.photoDataUrl
        ? `<img src="${escapeHtml(u.profile.photoDataUrl)}" alt="Match photo" style="width:78px;height:78px;object-fit:cover;border-radius:18px;border:1px solid rgba(255,255,255,0.10);background:rgba(255,255,255,0.06);" />`
        : `<div style="width:78px;height:78px;border-radius:18px;border:1px solid rgba(255,255,255,0.10);background:rgba(255,255,255,0.06);display:flex;align-items:center;justify-content:center;" class="muted small">No photo</div>`;
      const phoneHtml = phone ? `<div class="trait"><b>Phone (only you can see)</b><span class="muted small">${escapeHtml(phone)}</span></div>` : "";
      matchArea.innerHTML = `
        <div class="matchCard">
          <div class="muted small">Your match</div>
          <div style="display:flex; gap:12px; align-items:center; margin-top:10px;">
            ${photo}
            <div style="flex:1;">
              <h2 style="margin:0;">${u.profile?.displayName || u.username}</h2>
              <div class="muted">${u.profile?.grade ? `Grade: ${escapeHtml(u.profile.grade)}` : ""}</div>
            </div>
          </div>
          <div class="muted">Shared traits</div>
          ${traits || `<div class="muted small" style="margin-top:8px;">Not enough overlapping answers yet (you can update your questionnaire anytime).</div>`}
          ${phoneHtml}
          <div style="margin-top:12px; display:flex; gap:10px; flex-wrap:wrap;">
            <a class="btn" href="/messages.html?withUserId=${encodeURIComponent(u.id)}">Message</a>
            <a class="btn secondary" href="/profile.html">Edit profile</a>
          </div>
        </div>
      `;
    }

    if (schoolMatchesArea) {
      try {
        const sm = await api("/api/school-matches", { method: "GET" });
        if (sm.status === "locked") {
          schoolMatchesArea.innerHTML = "";
        } else if (!sm.matches?.length) {
          schoolMatchesArea.innerHTML = `<div style="margin-top:8px;"><div class="muted small">No matches were made in your school this week.</div></div>`;
        } else {
          schoolMatchesArea.innerHTML = `
            <div style="margin-top:8px;">
              <h3 style="margin:0 0 10px;">All matches in ${escapeHtml(meData.user.school)}</h3>
              ${sm.matches.map(m => `
                <div class="matchCard" style="margin-bottom:10px; padding:12px;">
                  <div style="display:flex; align-items:center; gap:12px;">
                    <div style="flex:1; text-align:center;">
                      ${m.userA.photo ? `<img src="${escapeHtml(m.userA.photo)}" style="width:42px;height:42px;border-radius:50%;object-fit:cover;"/>` : `<div style="width:42px;height:42px;border-radius:50%;background:rgba(255,255,255,0.08);margin:auto;"></div>`}
                      <div class="muted small">${escapeHtml(m.userA.displayName)}</div>
                    </div>
                    <div style="text-align:center;">
                      <div class="muted" style="font-weight:900;">+</div>
                    </div>
                    <div style="flex:1; text-align:center;">
                      ${m.userB.photo ? `<img src="${escapeHtml(m.userB.photo)}" style="width:42px;height:42px;border-radius:50%;object-fit:cover;"/>` : `<div style="width:42px;height:42px;border-radius:50%;background:rgba(255,255,255,0.08);margin:auto;"></div>`}
                      <div class="muted small">${escapeHtml(m.userB.displayName)}</div>
                    </div>
                  </div>
                </div>
              `).join("")}
            </div>
          `;
        }
      } catch {
        // ignore
      }
    }
  }

  await refresh();
}

async function initShips() {
  const meData = await requireAuth();
  if (!meData) return;
  setTopbar(meData);
  if (!routeGuardHasSchool(meData)) return;

  const shipForm = $("#shipForm");
  const shipSuggestA = $("#shipSuggestA");
  const shipSuggestB = $("#shipSuggestB");

  async function loadTopShips() {
    try {
      const b = await api("/api/ships/public", { method: "GET" });
      const topShipsEl = $("#topShips");
      if (topShipsEl && b.pairs && b.pairs.length > 0) {
        const oppPairs = b.pairs.filter(p =>
          p.aGender && p.bGender && p.aGender !== p.bGender
        ).slice(0, 5);
        if (!oppPairs.length) {
          topShipsEl.innerHTML = `<div class="muted small">No opposite-gender ships yet this week.</div>`;
        } else {
          topShipsEl.innerHTML = oppPairs.map((p, i) => {
            const aImg = p.aPhoto
              ? `<img src="" style="width:42px;height:42px;border-radius:50%;object-fit:cover;" />`
              : `<div style="width:42px;height:42px;border-radius:50%;background:rgba(255,255,255,0.08);margin:auto;"></div>`;
            const bImg = p.bPhoto
              ? `<img src="" style="width:42px;height:42px;border-radius:50%;object-fit:cover;" />`
              : `<div style="width:42px;height:42px;border-radius:50%;background:rgba(255,255,255,0.08);margin:auto;"></div>`;
            return `
              <div class="matchCard" style="margin-bottom:10px; padding:12px;" data-top-ship="${i}">
                <div style="display:flex; align-items:center; gap:12px;">
                  <div style="flex:1; text-align:center;">
                    ${aImg}
                    <div class="muted small">${escapeHtml(p.aDisplay)}</div>
                  </div>
                  <div style="text-align:center;">
                    <div class="muted" style="font-weight:900;">+</div>
                    <div class="muted small">${p.votes} ship${p.votes === 1 ? "" : "s"}</div>
                  </div>
                  <div style="flex:1; text-align:center;">
                    ${bImg}
                    <div class="muted small">${escapeHtml(p.bDisplay)}</div>
                  </div>
                </div>
              </div>`;
          }).join("");
          oppPairs.forEach((p, i) => {
            const card = topShipsEl.querySelector(`[data-top-ship="${i}"]`);
            if (!card) return;
            const imgs = card.querySelectorAll("img");
            if (p.aPhoto && imgs[0]) imgs[0].src = p.aPhoto;
            if (p.bPhoto && imgs[1]) imgs[1].src = p.bPhoto;
          });
        }
      } else if (topShipsEl) {
        topShipsEl.innerHTML = `<div class="muted small">No ships yet this week.</div>`;
      }
    } catch {
      // ignore
    }
  }

  shipForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#shipErr").textContent = "";
    $("#shipOk").textContent = "";
    try {
      await api("/api/ship", {
        method: "POST",
        body: JSON.stringify({ aUsername: $("#shipA").value, bUsername: $("#shipB").value })
      });
      $("#shipOk").textContent = "Shipped. This boosts the odds in this week's drop.";
      await loadTopShips();
    } catch (err) {
      $("#shipErr").textContent = String(err.message || err);
    }
  });

  const wireSuggest = (inputEl, listEl) => {
    if (!inputEl || !listEl) return;
    let last = "";
    let inflight = null;
    inputEl.addEventListener("input", async () => {
      const q = String(inputEl.value || "").trim();
      if (q === last) return;
      last = q;
      if (inflight) inflight.abort();
      inflight = new AbortController();
      if (q.length < 1) {
        listEl.innerHTML = "";
        return;
      }
      try {
        const r = await fetch(`/api/users/search?q=${encodeURIComponent(q)}`, {
          credentials: "include",
          signal: inflight.signal
        });
        const data = await r.json();
        if (!r.ok) return;
        listEl.innerHTML = (data.users || [])
          .slice(0, 10)
          .map((u) => `<option value="${escapeHtml(u.username)}"></option>`)
          .join("");
      } catch {
        // ignore
      }
    });
  };
  wireSuggest($("#shipA"), shipSuggestA);
  wireSuggest($("#shipB"), shipSuggestB);
  await loadTopShips();
}

async function initProfile() {
  const meData = await requireAuth();
  if (!meData) return;
  setTopbar(meData);
  if (!routeGuardHasSchool(meData)) return;

  const u = meData.user;
  $("#displayName").value = u.profile?.displayName || u.username;
  $("#grade").value = u.profile?.grade || "";
  $("#interests").value = u.profile?.interests || "";
  $("#bio").value = u.profile?.bio || "";
  $("#phone").value = u.profile?.phone || "";

  $("#profileForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#profErr").textContent = "";
    $("#profOk").textContent = "";
    try {
      const photoFile = $("#photo")?.files?.[0] || null;
      const photoDataUrl = photoFile ? await fileToDataUrl(photoFile) : null;
      await api("/api/profile", {
        method: "POST",
        body: JSON.stringify({
          displayName: $("#displayName").value,
          grade: $("#grade").value,
          interests: $("#interests").value,
          bio: $("#bio").value,
          phone: $("#phone").value,
          photoDataUrl
        })
      });
      $("#profOk").textContent = "Saved.";
    } catch (err) {
      $("#profErr").textContent = String(err.message || err);
    }
  });
}

async function initMessages() {
  const meData = await requireAuth();
  if (!meData) return;
  setTopbar(meData);
  if (!routeGuardHasSchool(meData)) return;

  const params = new URLSearchParams(location.search);
  const withUserId = params.get("withUserId");
  if (!withUserId) {
    $("#thread").innerHTML = `<div class="card"><h2>Pick a thread</h2><div class="muted">Go to your drops page and click Message.</div><a class="btn" href="/school-matches.html" style="margin-top:10px;">Go to drops</a></div>`;
    return;
  }

  async function refresh() {
    const t = await api(`/api/messages/thread?withUserId=${encodeURIComponent(withUserId)}`, { method: "GET" });
    $("#threadTitle").textContent = `Chat with ${t.withUser.profile?.displayName || t.withUser.username}`;
    const meId = meData.user.id;
    $("#thread").innerHTML = t.messages
      .map((m) => {
        const cls = m.fromUserId === meId ? "bubble me" : "bubble";
        const who = m.fromUserId === meId ? "You" : (t.withUser.profile?.displayName || t.withUser.username);
        return `<div class="${cls}"><div class="muted small">${who} · ${fmtDateTime(m.createdAt)}</div><div>${escapeHtml(m.text)}</div></div>`;
      })
      .join("");
    $("#thread").scrollTop = $("#thread").scrollHeight;
  }

  $("#msgForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#msgErr").textContent = "";
    try {
      const text = $("#msgText").value;
      $("#msgText").value = "";
      await api("/api/messages/send", { method: "POST", body: JSON.stringify({ toUserId: withUserId, text }) });
      await refresh();
    } catch (err) {
      $("#msgErr").textContent = String(err.message || err);
    }
  });

  await refresh();
}

async function initUsers() {
  const meData = await requireAuth();
  if (!meData) return;
  setTopbar(meData);
  if (!routeGuardHasSchool(meData)) return;

  const meta = $("#usersMeta");
  const list = $("#usersList");
  const search = $("#userSearch");

  const render = (users) => {
    if (!users.length) {
      list.innerHTML = `<div class="muted small">No users found.</div>`;
      return;
    }
    list.innerHTML = users
      .slice(0, 200)
      .map(
        (u) => `
          <a href="/user.html?id=${encodeURIComponent(u.id)}" class="trait" style="display:flex;align-items:center;gap:10px;text-decoration:none;color:inherit;cursor:pointer;">
            ${u.photo ? `<img src="${escapeHtml(u.photo)}" style="width:40px;height:40px;border-radius:50%;object-fit:cover;flex-shrink:0;" />` : `<div style="width:40px;height:40px;border-radius:50%;background:#333;flex-shrink:0;"></div>`}
            <div style="flex:1;">
              <b>${escapeHtml(u.username)}</b>
              <div class="muted small">${escapeHtml(u.displayName || "")}${u.grade ? ` · Grade ${escapeHtml(u.grade)}` : ""}</div>
            </div>
          </a>
        `
      )
      .join("");
  };

  const all = await api("/api/users", { method: "GET" });
  meta.textContent = `${all.school} · ${all.users.length} user${all.users.length === 1 ? "" : "s"}`;
  render(all.users);

  search.addEventListener("input", async () => {
    const q = String(search.value || "").trim();
    if (!q) {
      render(all.users);
      return;
    }
    try {
      const s = await api(`/api/users/search?q=${encodeURIComponent(q)}`, { method: "GET" });
      // Map search response to the list format.
      const mapped = (s.users || []).map((u) => ({ username: u.username, displayName: u.displayName, grade: "" }));
      render(mapped);
    } catch {
      // ignore
    }
  });
}

async function initUserProfile() {
  const meData = await requireAuth();
  if (!meData) return;
  setTopbar(meData);
  if (!routeGuardHasSchool(meData)) return;

  const params = new URLSearchParams(window.location.search);
  const userId = params.get("id");
  const card = $("#profileCard");

  if (!userId) {
    card.innerHTML = `<div class="muted">No user specified. <a href="/users.html">Back to users</a></div>`;
    return;
  }

  try {
    const data = await api(`/api/users/${encodeURIComponent(userId)}`, { method: "GET" });
    const u = data.user;
    const photo = u.photo
      ? `<img src="${escapeHtml(u.photo)}" alt="Photo" style="width:120px;height:120px;object-fit:cover;border-radius:18px;border:1px solid rgba(255,255,255,0.10);background:rgba(255,255,255,0.06);" />`
      : `<div style="width:120px;height:120px;border-radius:18px;border:1px solid rgba(255,255,255,0.10);background:rgba(255,255,255,0.06);display:flex;align-items:center;justify-content:center;" class="muted small">No photo</div>`;

    card.innerHTML = `
      <div style="display:flex;gap:20px;align-items:flex-start;flex-wrap:wrap;">
        ${photo}
        <div style="flex:1;min-width:200px;">
          <h2 style="margin:0 0 4px;">${escapeHtml(u.displayName || u.username)}</h2>
          <div class="muted small">@${escapeHtml(u.username)}${u.gender ? ` · ${escapeHtml(u.gender)}` : ""}</div>
          ${u.grade ? `<div class="trait" style="margin-top:12px;"><b>Grade</b><span class="muted small">${escapeHtml(u.grade)}</span></div>` : ""}
          ${u.interests ? `<div class="trait" style="margin-top:8px;"><b>Interests</b><span class="muted small">${escapeHtml(u.interests)}</span></div>` : ""}
          ${u.bio ? `<div style="margin-top:12px;"><div style="font-weight:700;margin-bottom:4px;">Bio</div><div class="muted">${escapeHtml(u.bio)}</div></div>` : ""}
        </div>
      </div>
      <div style="margin-top:16px;">
        <a class="btn secondary" href="/users.html">Back to users</a>
      </div>
    `;
  } catch (err) {
    card.innerHTML = `<div class="muted">Could not load this user's profile. <a href="/users.html">Back to users</a></div>`;
  }
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#039;");
}

window.simulateDrop = async (count = 20) => {
  const schools = [
    "Catholic High School",
    "Pensacola High School",
    "Washington High School",
    "Gulf Breeze High School",
    "Tate High School",
    "West Florida High School"
  ];
  const users = [];
  const now = new Date();
  
  for (let i = 0; i < count; i++) {
    const id = `sim_${Math.random().toString(36).slice(2, 11)}`;
    const birthYear = 2026 - (14 + Math.floor(Math.random() * 6));
    const birthMonth = Math.floor(Math.random() * 12);
    const dob = new Date(birthYear, birthMonth, 1).toISOString().split("T")[0];
    
    const answers = {};
    QUESTIONNAIRE.forEach(q => {
      answers[q.key] = Math.floor(Math.random() * 5) + 1;
    });

    users.push({
      id,
      username: `user_${id}`,
      dob,
      school: schools[Math.floor(Math.random() * schools.length)],
      profile: { displayName: `Sim User ${i + 1}`, photoDataUrl: "" },
      questionnaire: { answers, completedAt: now.toISOString() }
    });
  }
  
  console.log(`Generated ${users.length} simulation users.`, users);
  
  const bySchool = {};
  users.forEach(u => {
    if (!bySchool[u.school]) bySchool[u.school] = [];
    bySchool[u.school].push(u);
  });

  const matches = [];
  Object.entries(bySchool).forEach(([school, schoolUsers]) => {
    if (schoolUsers.length < 2) return;
    
    const pairs = [];
    for (let i = 0; i < schoolUsers.length; i++) {
      for (let j = i + 1; j < schoolUsers.length; j++) {
        const a = schoolUsers[i];
        const b = schoolUsers[j];
        
        const aTime = new Date(a.dob).getTime();
        const bTime = new Date(b.dob).getTime();
        const diffMs = Math.abs(aTime - bTime);
        const eighteenMonthsMs = 1.5 * 365.25 * 24 * 60 * 60 * 1000;
        
        if (diffMs <= eighteenMonthsMs) {
          let sum = 0, max = 0;
          Object.keys(a.questionnaire.answers).forEach(k => {
            sum += Math.abs(a.questionnaire.answers[k] - b.questionnaire.answers[k]);
            max += 4;
          });
          const score = Math.round((1 - sum / max) * 100);
          pairs.push({ a, b, score });
        }
      }
    }

    pairs.sort((x, y) => y.score - x.score);
    const assigned = new Set();
    pairs.forEach(p => {
      if (assigned.has(p.a.id) || assigned.has(p.b.id)) return;
      assigned.add(p.a.id);
      assigned.add(p.b.id);
      matches.push({ school, userA: p.a.username, userB: p.b.username, score: p.score });
    });
  });

  console.table(matches);
  console.log(`${matches.length} matches created across schools.`);
  return { users, matches };
};

async function initAdmin() {
  const meData = await requireAuth();
  if (!meData || !meData.user.isAdmin) {
    location.href = "/login.html";
    return;
  }
  setTopbar(meData);

  const adminStatus = $("#adminStatus");
  const previewArea = $("#previewArea");
  const releaseStatus = $("#releaseStatus");

  async function refresh() {
    try {
      const data = await api("/api/admin/preview");
      adminStatus.textContent = `Current Week: ${data.weekKey} · ${data.matches.length} match${data.matches.length !== 1 ? "es" : ""}`;
      releaseStatus.textContent = data.released
        ? "Drop is LIVE — users can see their matches now."
        : "Drop is NOT released — users cannot see matches yet.";
      releaseStatus.style.color = data.released ? "#28a745" : "#ff6b6b";
      if (data.matches.length === 0) {
        previewArea.innerHTML = `<div class="muted">No matches generated yet for this week.</div>`;
      } else {
        const schools = [...new Set(data.matches.map(m => m.school))];
        let html = "";
        for (const school of schools) {
          const schoolMatches = data.matches.filter(m => m.school === school);
          html += `<div class="match-count">${escapeHtml(school)} — ${schoolMatches.length} match${schoolMatches.length !== 1 ? "es" : ""}</div>`;
          for (const m of schoolMatches) {
            const aPhoto = m.userA.photo ? `<img class="avatar" src="${escapeHtml(m.userA.photo)}" alt="" />` : `<div class="avatar"></div>`;
            const bPhoto = m.userB.photo ? `<img class="avatar" src="${escapeHtml(m.userB.photo)}" alt="" />` : `<div class="avatar"></div>`;
            html += `
              <div class="admin-match" data-match-id="${escapeHtml(m.id)}">
                <div class="pair">
                  <div class="person">
                    ${aPhoto}
                    <div>
                      <div class="name">${escapeHtml(m.userA.displayName)}</div>
                      <div class="uname">@${escapeHtml(m.userA.username)}</div>
                    </div>
                  </div>
                  <div class="plus">+</div>
                  <div class="person">
                    ${bPhoto}
                    <div>
                      <div class="name">${escapeHtml(m.userB.displayName)}</div>
                      <div class="uname">@${escapeHtml(m.userB.username)}</div>
                    </div>
                  </div>
                </div>
                <div class="score-badge">${m.score}%</div>
                <button class="remove-btn" onclick="removeMatch('${escapeHtml(m.id)}')">Remove</button>
              </div>`;
          }
        }
        previewArea.innerHTML = html;
      }
    } catch (err) {
      adminStatus.textContent = "Error: " + err.message;
    }
  }

  window.removeMatch = async (matchId) => {
    if (!confirm("Remove this match? The two users will be unmatched for this week.")) return;
    try {
      await api("/api/admin/delete-match", { method: "POST", body: JSON.stringify({ matchId }) });
      refresh();
    } catch (err) { alert(err.message); }
  };

  $("#generateBtn").onclick = async () => {
    try {
      await api("/api/admin/generate", { method: "POST", body: JSON.stringify({}) });
      refresh();
    } catch (err) { alert(err.message); }
  };

  $("#releaseBtn").onclick = async () => {
    if (!confirm("Release this week's drop? All users will be able to see their matches.")) return;
    try {
      await api("/api/admin/release", { method: "POST", body: JSON.stringify({}) });
      refresh();
    } catch (err) { alert(err.message); }
  };

  $("#unreleaseBtn").onclick = async () => {
    if (!confirm("Pull back the drop? Users will no longer be able to see their matches.")) return;
    try {
      await api("/api/admin/unrelease", { method: "POST", body: JSON.stringify({}) });
      refresh();
    } catch (err) { alert(err.message); }
  };

  $("#clearBtn").onclick = async () => {
    if (!confirm("Are you sure? This will delete ALL matches for this week and pull back the drop.")) return;
    try {
      await api("/api/admin/clear", { method: "POST", body: JSON.stringify({}) });
      refresh();
    } catch (err) { alert(err.message); }
  };

  const forcedList = $("#forcedList");
  const forceErr = $("#forceErr");

  async function refreshForced() {
    try {
      const data = await api("/api/admin/forced-matches");
      if (!data.forcedMatches.length) {
        forcedList.innerHTML = `<div class="muted small">No forced matches queued.</div>`;
        return;
      }
      forcedList.innerHTML = data.forcedMatches.map(fm => {
        const aPhoto = fm.userA.photo ? `<img class="avatar" src="${escapeHtml(fm.userA.photo)}" alt="" />` : `<div class="avatar"></div>`;
        const bPhoto = fm.userB.photo ? `<img class="avatar" src="${escapeHtml(fm.userB.photo)}" alt="" />` : `<div class="avatar"></div>`;
        return `
          <div class="admin-match">
            <div class="pair">
              <div class="person">
                ${aPhoto}
                <div>
                  <div class="name">${escapeHtml(fm.userA.displayName)}</div>
                  <div class="uname">@${escapeHtml(fm.userA.username)}</div>
                </div>
              </div>
              <div class="plus">+</div>
              <div class="person">
                ${bPhoto}
                <div>
                  <div class="name">${escapeHtml(fm.userB.displayName)}</div>
                  <div class="uname">@${escapeHtml(fm.userB.username)}</div>
                </div>
              </div>
            </div>
            <div class="score-badge" style="background:rgba(230,126,34,0.2);color:#e67e22;">Locked In</div>
            <button class="remove-btn" onclick="removeForcedMatch('${escapeHtml(fm.id)}')">Cancel</button>
          </div>`;
      }).join("");
    } catch (err) {
      forcedList.innerHTML = `<div class="error">${escapeHtml(err.message)}</div>`;
    }
  }

  window.removeForcedMatch = async (id) => {
    if (!confirm("Remove this forced match?")) return;
    try {
      await api("/api/admin/delete-forced-match", { method: "POST", body: JSON.stringify({ id }) });
      refreshForced();
    } catch (err) { alert(err.message); }
  };

  $("#forceBtn").onclick = async () => {
    forceErr.textContent = "";
    const aUsername = ($("#forceA").value || "").trim().toLowerCase();
    const bUsername = ($("#forceB").value || "").trim().toLowerCase();
    if (!aUsername || !bUsername) { forceErr.textContent = "Enter both usernames"; return; }
    try {
      await api("/api/admin/force-match", { method: "POST", body: JSON.stringify({ aUsername, bUsername }) });
      $("#forceA").value = "";
      $("#forceB").value = "";
      refreshForced();
    } catch (err) { forceErr.textContent = err.message; }
  };

  function setupAutosuggest(inputEl, listEl) {
    let debounceTimer = null;
    let activeIdx = -1;
    let items = [];

    const close = () => { listEl.classList.remove("open"); items = []; activeIdx = -1; };

    inputEl.addEventListener("input", () => {
      clearTimeout(debounceTimer);
      const q = (inputEl.value || "").trim();
      if (q.length < 2) { close(); return; }
      debounceTimer = setTimeout(async () => {
        try {
          const data = await api(`/api/admin/search-users?q=${encodeURIComponent(q)}`);
          items = data.users || [];
          if (!items.length) { close(); return; }
          activeIdx = -1;
          listEl.innerHTML = "";
          items.forEach((u, i) => {
            const gLabel = u.gender === "female" ? "F" : u.gender === "male" ? "M" : "?";
            const div = document.createElement("div");
            div.className = "autosuggest-item";
            div.dataset.idx = i;
            if (u.photo) {
              const img = document.createElement("img");
              img.className = "as-avatar";
              img.src = u.photo;
              div.appendChild(img);
            } else {
              const ph = document.createElement("div");
              ph.className = "as-avatar";
              div.appendChild(ph);
            }
            const info = document.createElement("div");
            info.className = "as-info";
            info.innerHTML = `<div class="as-name">${escapeHtml(u.displayName)}</div><div class="as-meta">@${escapeHtml(u.username)} · ${escapeHtml(u.school)} · ${gLabel}</div>`;
            div.appendChild(info);
            listEl.appendChild(div);
          });
          listEl.classList.add("open");
        } catch { close(); }
      }, 200);
    });

    listEl.addEventListener("mousedown", (e) => {
      const el = e.target.closest(".autosuggest-item");
      if (!el) return;
      e.preventDefault();
      const idx = parseInt(el.dataset.idx);
      if (items[idx]) {
        inputEl.value = items[idx].username;
        close();
      }
    });

    inputEl.addEventListener("keydown", (e) => {
      if (!listEl.classList.contains("open")) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        activeIdx = Math.min(activeIdx + 1, items.length - 1);
        updateActive();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        activeIdx = Math.max(activeIdx - 1, 0);
        updateActive();
      } else if (e.key === "Enter" && activeIdx >= 0) {
        e.preventDefault();
        inputEl.value = items[activeIdx].username;
        close();
      } else if (e.key === "Escape") {
        close();
      }
    });

    function updateActive() {
      listEl.querySelectorAll(".autosuggest-item").forEach((el, i) => {
        el.classList.toggle("active", i === activeIdx);
        if (i === activeIdx) el.scrollIntoView({ block: "nearest" });
      });
    }

    inputEl.addEventListener("blur", () => { setTimeout(close, 150); });
  }

  setupAutosuggest($("#forceA"), $("#suggestA"));
  setupAutosuggest($("#forceB"), $("#suggestB"));
  setupAutosuggest($("#excludeInput"), $("#suggestExclude"));

  const excludedList = $("#excludedList");
  const excludeErr = $("#excludeErr");

  async function refreshExcluded() {
    try {
      const data = await api("/api/admin/excluded");
      if (!data.users.length) {
        excludedList.innerHTML = `<div class="muted small">No excluded users.</div>`;
        return;
      }
      excludedList.innerHTML = data.users.map(u => {
        const photo = u.photo ? `<img class="avatar" src="" data-exc-photo="${escapeHtml(u.id)}" alt="" />` : `<div class="avatar"></div>`;
        return `
          <div class="admin-match">
            <div class="pair">
              <div class="person">
                ${photo}
                <div>
                  <div class="name">${escapeHtml(u.displayName)}</div>
                  <div class="uname">@${escapeHtml(u.username)} · ${escapeHtml(u.school)}</div>
                </div>
              </div>
            </div>
            <button class="remove-btn" onclick="includeUser('${escapeHtml(u.id)}')">Re-include</button>
          </div>`;
      }).join("");
      data.users.forEach(u => {
        if (u.photo) {
          const img = excludedList.querySelector(`[data-exc-photo="${u.id}"]`);
          if (img) img.src = u.photo;
        }
      });
    } catch (err) {
      excludedList.innerHTML = `<div class="error">${escapeHtml(err.message)}</div>`;
    }
  }

  window.includeUser = async (userId) => {
    if (!confirm("Re-include this user in matching?")) return;
    try {
      await api("/api/admin/include", { method: "POST", body: JSON.stringify({ userId }) });
      refreshExcluded();
    } catch (err) { alert(err.message); }
  };

  $("#excludeBtn").onclick = async () => {
    excludeErr.textContent = "";
    const username = ($("#excludeInput").value || "").trim().toLowerCase();
    if (!username) { excludeErr.textContent = "Enter a username"; return; }
    try {
      await api("/api/admin/exclude", { method: "POST", body: JSON.stringify({ username }) });
      $("#excludeInput").value = "";
      refreshExcluded();
    } catch (err) { excludeErr.textContent = err.message; }
  };

  refresh();
  refreshForced();
  refreshExcluded();
}

async function initDrops() {
  const meData = await requireAuth();
  if (!meData) return;
  setTopbar(meData);
  if (!routeGuardHasSchool(meData)) return;

  const countdownEl = $("#countdown");
  const countdownDate = $("#countdownDate");
  const status = $("#status");
  const matchArea = $("#matchArea");
  const schoolMatchesArea = $("#schoolMatchesArea");
  let countdownInterval = null;

  function startCountdown(targetIso) {
    if (countdownInterval) clearInterval(countdownInterval);
    if (countdownDate) countdownDate.textContent = fmtDateTime(targetIso) + " (Central)";
    const tick = () => {
      const left = timeLeftMs(targetIso);
      if (countdownEl) countdownEl.textContent = left > 0 ? formatCountdown(left) : "00:00:00";
      if (left <= 0) {
        clearInterval(countdownInterval);
        refresh();
      }
    };
    tick();
    countdownInterval = setInterval(tick, 1000);
  }

  async function refresh() {
    const m = await api("/api/match", { method: "GET" });
    if (m.nextRevealAt) startCountdown(m.nextRevealAt);
    status.textContent = m.status === "locked"
      ? "Matches haven't dropped yet"
      : "This week's drop is live!";

    if (m.status === "locked") {
      matchArea.innerHTML = "";
    } else if (m.status === "none") {
      matchArea.innerHTML = `<div class="muted" style="padding:8px 0;">No match for you this week. That means to get more people to join. Also, new questions will be released on Wednesday to change the results.</div>`;
    } else if (m.status === "ready") {
      const u = m.match.user;
      const phone = m.match.phone;
      const traits = (m.match.sharedTraits || [])
        .map((t) => `<div class="trait"><b>${escapeHtml(t.label)}</b><span class="muted small">${escapeHtml(t.value)}</span></div>`)
        .join("");
      const photo = u.profile?.photoDataUrl
        ? `<img src="${escapeHtml(u.profile.photoDataUrl)}" alt="Match photo" style="width:78px;height:78px;object-fit:cover;border-radius:18px;border:1px solid rgba(255,255,255,0.10);background:rgba(255,255,255,0.06);" />`
        : `<div style="width:78px;height:78px;border-radius:18px;border:1px solid rgba(255,255,255,0.10);background:rgba(255,255,255,0.06);display:flex;align-items:center;justify-content:center;" class="muted small">No photo</div>`;
      const phoneHtml = phone ? `<div class="trait"><b>Phone (only you can see)</b><span class="muted small">${escapeHtml(phone)}</span></div>` : "";
      matchArea.innerHTML = `
        <div class="matchCard">
          <div class="muted small">Your match</div>
          <div style="display:flex; gap:12px; align-items:center; margin-top:10px;">
            ${photo}
            <div style="flex:1;">
              <h2 style="margin:0;">${u.profile?.displayName || u.username}</h2>
              <div class="muted">${u.profile?.grade ? `Grade: ${escapeHtml(u.profile.grade)}` : ""}</div>
            </div>
          </div>
          <div class="muted">Shared traits</div>
          ${traits || `<div class="muted small" style="margin-top:8px;">Not enough overlapping answers yet (you can update your questionnaire anytime).</div>`}
          ${phoneHtml}
          <div style="margin-top:12px; display:flex; gap:10px; flex-wrap:wrap;">
            <a class="btn" href="/messages.html?withUserId=${encodeURIComponent(u.id)}">Message</a>
            <a class="btn secondary" href="/profile.html">Edit profile</a>
          </div>
        </div>
      `;
    }

    if (schoolMatchesArea) {
      try {
        const sm = await api("/api/school-matches", { method: "GET" });
        if (sm.status === "locked") {
          schoolMatchesArea.innerHTML = "";
        } else if (!sm.matches?.length) {
          schoolMatchesArea.innerHTML = `<div class="card" style="margin-top:8px;"><div class="muted small">No matches were made in your school this week.</div></div>`;
        } else {
          schoolMatchesArea.innerHTML = `
            <div class="card">
              <h3 style="margin:0 0 10px;">All matches in ${escapeHtml(meData.user.school)}</h3>
              <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(280px, 1fr)); gap:12px;">
              ${sm.matches.map(m => `
                <div class="matchCard" style="padding:12px;">
                  <div style="display:flex; align-items:center; gap:12px;">
                    <div style="flex:1; text-align:center;">
                      ${m.userA.photo ? `<img src="${escapeHtml(m.userA.photo)}" style="width:42px;height:42px;border-radius:50%;object-fit:cover;"/>` : `<div style="width:42px;height:42px;border-radius:50%;background:rgba(255,255,255,0.08);margin:auto;"></div>`}
                      <div class="muted small">${escapeHtml(m.userA.displayName)}</div>
                    </div>
                    <div style="text-align:center;">
                      <div class="muted" style="font-weight:900;">+</div>
                    </div>
                    <div style="flex:1; text-align:center;">
                      ${m.userB.photo ? `<img src="${escapeHtml(m.userB.photo)}" style="width:42px;height:42px;border-radius:50%;object-fit:cover;"/>` : `<div style="width:42px;height:42px;border-radius:50%;background:rgba(255,255,255,0.08);margin:auto;"></div>`}
                      <div class="muted small">${escapeHtml(m.userB.displayName)}</div>
                    </div>
                  </div>
                </div>
              `).join("")}
              </div>
            </div>
          `;
        }
      } catch {
        // ignore
      }
    }
  }

  await refresh();
}

// Page bootstrap
const page = document.body?.dataset?.page;
if (page === "login") initLogin();
if (page === "school") initSchool();
if (page === "questionnaire") initQuestionnaire();
if (page === "reveal") location.href = "/school-matches.html";
if (page === "match") location.href = "/school-matches.html";
if (page === "drops") initDrops();
if (page === "ships") initShips();
if (page === "profile") initProfile();
if (page === "messages") initMessages();
if (page === "users") initUsers();
if (page === "user-profile") initUserProfile();
if (page === "admin") initAdmin();
if (page === "school-matches") initSchoolMatches();
