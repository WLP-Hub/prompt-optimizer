(function () {
  const { FRAMEWORKS, SCENES, REFINE_CHIPS, DEFAULT_TEMPLATES, analyzer, diff, optimizer, llm } = window.PromptLab;

  const STORAGE_KEYS = {
    settings: "promptlab_settings_v1",
    templates: "promptlab_templates_v1",
    history: "promptlab_history_v1",
    theme: "promptlab_theme_v1"
  };

  const DEFAULT_SETTINGS = {
    engine: "offline",
    openaiBaseUrl: "https://api.openai.com/v1",
    openaiModel: "gpt-4o-mini",
    openaiKey: "",
    geminiModel: "gemini-2.5-flash",
    geminiKey: ""
  };

  const state = {
    sceneId: "general",
    frameworkId: "rtco",
    diffMode: "inline",
    templateFilter: "all",
    variableValues: {},
    lastInputText: "",
    lastNotes: [],
    lastBeforeScore: null,
    settings: loadJson(STORAGE_KEYS.settings, DEFAULT_SETTINGS),
    templates: loadTemplates(),
    history: loadJson(STORAGE_KEYS.history, [])
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return structuredClone(fallback);
      return { ...(Array.isArray(fallback) ? {} : fallback), ...JSON.parse(raw) };
    } catch (_) {
      return Array.isArray(fallback) ? [] : { ...fallback };
    }
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.history);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function loadTemplates() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.templates);
      if (!raw) return DEFAULT_TEMPLATES.map((t) => ({ ...t, builtin: true }));
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_TEMPLATES.map((t) => ({ ...t, builtin: true }));
    } catch (_) {
      return DEFAULT_TEMPLATES.map((t) => ({ ...t, builtin: true }));
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(state.settings));
    localStorage.setItem(STORAGE_KEYS.templates, JSON.stringify(state.templates));
    localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(state.history.slice(0, 60)));
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toast(message, type = "info") {
    const container = $("#toastContainer");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.2s ease";
      setTimeout(() => el.remove(), 220);
    }, 2600);
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.theme) || "light";
    document.documentElement.setAttribute("data-theme", saved);
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(STORAGE_KEYS.theme, next);
  }

  function renderScenes() {
    const wrap = $("#sceneChips");
    wrap.innerHTML = SCENES.map(
      (s) => `<button class="scene-chip ${s.id === state.sceneId ? "active" : ""}" data-scene="${s.id}">
        <span>${s.icon}</span><span>${escapeHtml(s.name)}</span>
      </button>`
    ).join("");
  }

  function renderFrameworkOptions() {
    const select = $("#frameworkSelect");
    select.innerHTML = FRAMEWORKS.map(
      (f) => `<option value="${f.id}">${escapeHtml(f.name)}</option>`
    ).join("");
    select.value = state.frameworkId;
    updateFrameworkDesc();

    const tplCat = $("#tplCategorySelect");
    tplCat.innerHTML = SCENES.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join("");
  }

  function updateFrameworkDesc() {
    const fw = window.PromptLab.getFramework(state.frameworkId);
    $("#frameworkDesc").textContent = fw.desc;
  }

  function renderRefineChips() {
    $("#refineChips").innerHTML = REFINE_CHIPS.map(
      (c, i) => `<button class="refine-chip" data-refine-idx="${i}">${escapeHtml(c.label)}</button>`
    ).join("");
  }

  function updateEngineUI() {
    const engine = state.settings.engine || "offline";
    $("#engineSelect").value = engine;
    const dot = $("#engineStatusDot");
    const txt = $("#engineStatusText");

    dot.className = "status-dot";
    if (engine === "offline") {
      txt.textContent = "离线规则引擎";
    } else if (engine === "openai") {
      const ready = Boolean(state.settings.openaiKey || /localhost|127\.0\.0\.1/.test(state.settings.openaiBaseUrl || ""));
      dot.classList.add(ready ? "api" : "warn");
      txt.textContent = ready ? `OpenAI · ${state.settings.openaiModel || "gpt-4o-mini"}` : "OpenAI（未填 Key）";
    } else {
      const ready = Boolean(state.settings.geminiKey);
      dot.classList.add(ready ? "api" : "warn");
      txt.textContent = ready ? `Gemini · ${state.settings.geminiModel || "gemini-2.5-flash"}` : "Gemini（未填 Key）";
    }
  }

  function updateCounts() {
    $("#historyCount").textContent = String(state.history.length);
    $("#templateCount").textContent = String(state.templates.length);
  }

  function getOptimizeOptions() {
    return {
      sceneId: state.sceneId,
      frameworkId: $("#frameworkSelect").value,
      tone: $("#toneSelect").value,
      lang: $("#langSelect").value,
      cot: $("#optCot").checked,
      constraints: $("#optConstraints").checked,
      outputFormat: $("#optOutputFormat").checked,
      fewShot: $("#optFewShot").checked,
      selfCheck: $("#optSelfCheck").checked,
      customGoal: $("#customGoalInput").value.trim()
    };
  }

  function scoreClass(score) {
    if (score >= 78) return "high";
    if (score >= 52) return "mid";
    return "low";
  }

  function updateInputStatsAndDiagnosis() {
    const text = $("#rawPromptInput").value;
    const report = analyzer.analyze(text);
    $("#inputStats").textContent = `${report.chars} 字符 · 约 ${report.tokens} Tokens`;

    const badge = $("#tabScoreBadge");
    if (report.empty) {
      badge.textContent = "--";
      badge.className = "score-pill";
    } else {
      badge.textContent = String(report.totalScore);
      badge.className = `score-pill ${scoreClass(report.totalScore)}`;
    }

    renderDiagnosis(report);
    renderVariables();
    renderDiff();
  }

  function renderDiagnosis(report) {
    const container = $("#diagnosisContent");
    if (report.empty) {
      container.innerHTML = `<div class="empty-state">${escapeHtml(report.summary)}</div>`;
      return;
    }

    const ringColor = report.totalScore >= 78 ? "var(--success)" : report.totalScore >= 52 ? "var(--warning)" : "var(--danger)";

    const dimsHtml = report.dimensions
      .map(
        (d) => `<div class="dim-item">
          <div class="dim-head">
            <span class="dim-name">${escapeHtml(d.label)}</span>
            <span class="dim-score">${d.score} / 100</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill ${scoreClass(d.score)}" style="width:${d.score}%"></div>
          </div>
        </div>`
      )
      .join("");

    const elementsHtml = report.elements
      .map(
        (el) => `<span class="el-badge ${el.ok ? "ok" : "miss"}">${el.ok ? "✓" : "○"} ${escapeHtml(el.label)}</span>`
      )
      .join("");

    const vagueHtml = report.vagueHits.length
      ? `<div class="section-card">
          <h4>模糊词 / 歧义风险词（${report.vagueHits.length}）</h4>
          <div class="vague-tags">${report.vagueHits.map((w) => `<span class="vague-tag">${escapeHtml(w)}</span>`).join("")}</div>
        </div>`
      : "";

    const suggestionsHtml = report.suggestions.length
      ? `<div class="section-card">
          <h4>改进建议（可执行）</h4>
          <div class="suggestion-list">
            ${report.suggestions
              .map(
                (s) => `<div class="suggestion-item">
                  <div>
                    <strong>${escapeHtml(s.title)}</strong>
                    <span>${escapeHtml(s.desc)}</span>
                  </div>
                  <button class="btn btn-xs btn-primary-outline" data-diag-action="${s.action}">${escapeHtml(s.actionLabel)}</button>
                </div>`
              )
              .join("")}
          </div>
        </div>`
      : `<div class="section-card"><h4>改进建议</h4><p class="muted-small" style="margin:0;">非常棒！暂未发现明显短板。</p></div>`;

    container.innerHTML = `
      <div class="diag-hero">
        <div class="score-ring" style="--pct:${report.totalScore}; background: conic-gradient(${ringColor} ${report.totalScore * 3.6}deg, var(--border) 0);">
          <span>${report.totalScore}</span>
        </div>
        <div class="diag-summary">
          <h3>质量评级：${escapeHtml(report.grade)}</h3>
          <p>${escapeHtml(report.summary)}</p>
        </div>
      </div>

      <div class="section-card">
        <h4>五维能力评分</h4>
        <div class="dim-list">${dimsHtml}</div>
      </div>

      <div class="section-card">
        <h4>提示词要素覆盖</h4>
        <div class="element-grid">${elementsHtml}</div>
      </div>

      ${vagueHtml}
      ${suggestionsHtml}
    `;
  }

  function renderDiff() {
    const oldText = state.lastInputText || $("#rawPromptInput").value;
    const newText = $("#optimizedOutput").value;
    const view = $("#diffView");
    const statsEl = $("#diffStats");

    if (!newText.trim()) {
      statsEl.textContent = "生成优化结果后，可在此对比修改前后差异";
      view.innerHTML = `<div class="empty-state">暂无对比内容</div>`;
      return;
    }

    const items = diff.diffLines(oldText, newText);
    const s = diff.summarize(items);
    statsEl.innerHTML = `<span class="diff-stat-add">+${s.added} 行新增</span>
      <span class="diff-stat-del">-${s.removed} 行移除</span>
      <span>${s.unchanged} 行未变</span>`;

    if (state.diffMode === "split") {
      const leftLines = [];
      const rightLines = [];
      for (const it of items) {
        if (it.type === "same") {
          leftLines.push(`<div class="diff-line same"><span class="diff-sign"> </span><span>${escapeHtml(it.text || " ")}</span></div>`);
          rightLines.push(`<div class="diff-line same"><span class="diff-sign"> </span><span>${escapeHtml(it.text || " ")}</span></div>`);
        } else if (it.type === "del") {
          leftLines.push(`<div class="diff-line del"><span class="diff-sign">-</span><span>${escapeHtml(it.text || " ")}</span></div>`);
        } else {
          rightLines.push(`<div class="diff-line add"><span class="diff-sign">+</span><span>${escapeHtml(it.text || " ")}</span></div>`);
        }
      }
      view.innerHTML = `<div class="diff-split">
        <div class="diff-col">
          <div class="diff-col-head">优化前</div>
          <div class="diff-col-body">${leftLines.join("")}</div>
        </div>
        <div class="diff-col">
          <div class="diff-col-head">优化后</div>
          <div class="diff-col-body">${rightLines.join("")}</div>
        </div>
      </div>`;
      return;
    }

    view.innerHTML = items
      .map((it) => {
        const sign = it.type === "add" ? "+" : it.type === "del" ? "-" : " ";
        return `<div class="diff-line ${it.type}"><span class="diff-sign">${sign}</span><span>${escapeHtml(it.text || " ")}</span></div>`;
      })
      .join("");
  }

  function renderVariables() {
    const source = $("#optimizedOutput").value.trim() || $("#rawPromptInput").value;
    const vars = analyzer.extractVariables(source);
    $("#varCountBadge").textContent = String(vars.length);

    const container = $("#variablesContent");
    if (vars.length === 0) {
      container.innerHTML = `<div class="empty-state">未检测到动态变量占位符。<br/>在提示词中使用 <code>{{topic}}</code>、<code>{{audience}}</code> 等语法即可自动识别并实时填充预览。</div>`;
      return;
    }

    const inputsHtml = vars
      .map(
        (v) => `<label class="field">
          <span class="field-label"><code>{{${escapeHtml(v)}}}</code></span>
          <input type="text" class="input var-input" data-var-name="${escapeHtml(v)}" value="${escapeHtml(state.variableValues[v] || "")}" placeholder="输入 ${escapeHtml(v)} 的值..." />
        </label>`
      )
      .join("");

    container.innerHTML = `
      <div class="section-card">
        <h4>填写变量值（${vars.length}）</h4>
        <div class="var-form">${inputsHtml}</div>
      </div>
      <div class="section-card">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
          <h4 style="margin:0;">填充后实时预览</h4>
          <button class="btn btn-sm btn-primary-outline" id="btnCopyFilled">复制填充结果</button>
        </div>
        <div class="var-preview" id="varPreviewBox"></div>
      </div>
    `;

    updateVarPreviewText(source);
    container.querySelectorAll(".var-input").forEach((inp) => {
      inp.addEventListener("input", () => {
        state.variableValues[inp.dataset.varName] = inp.value;
        updateVarPreviewText(source);
      });
    });
    const copyBtn = $("#btnCopyFilled");
    if (copyBtn) {
      copyBtn.addEventListener("click", () => {
        const filled = fillVariables(source);
        copyText(filled, "已复制填充后的提示词");
      });
    }
  }

  function fillVariables(text) {
    return (text || "").replace(/\{\{\s*([a-zA-Z0-9_\-\u4e00-\u9fff]+)\s*\}\}/g, (match, name) => {
      const val = state.variableValues[name];
      return val && val.trim() ? val : match;
    });
  }

  function updateVarPreviewText(source) {
    const box = $("#varPreviewBox");
    if (!box) return;
    const escaped = escapeHtml(source || "");
    box.innerHTML = escaped.replace(/\{\{\s*([a-zA-Z0-9_\-\u4e00-\u9fff]+)\s*\}\}/g, (match, name) => {
      const val = state.variableValues[name];
      if (val && val.trim()) {
        return `<span class="var-highlight">${escapeHtml(val)}</span>`;
      }
      return `<span class="var-highlight">${escapeHtml(match)}</span>`;
    });
  }

  function renderScoreCompare(rawText, optimizedText) {
    const box = $("#scoreCompare");
    if (!optimizedText.trim()) {
      box.hidden = true;
      return;
    }
    const before = analyzer.analyze(rawText);
    const after = analyzer.analyze(optimizedText);
    const delta = after.totalScore - before.totalScore;
    box.hidden = false;
    $("#beforeScoreVal").textContent = `${before.totalScore} 分`;
    $("#afterScoreVal").textContent = `${after.totalScore} 分`;
    const deltaEl = $("#scoreDelta");
    deltaEl.textContent = delta >= 0 ? `+${delta} 分` : `${delta} 分`;
    deltaEl.className = `score-delta ${delta < 0 ? "neg" : ""}`;
    $("#tokenCompare").textContent = `Token：${before.tokens} → ${after.tokens}`;
  }

  function renderNotes(notes) {
    const card = $("#optimizationNotesCard");
    const list = $("#optimizationNotesList");
    if (!notes || notes.length === 0) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    list.innerHTML = notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("");
  }

  function switchTab(tabName) {
    $$(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
    $$(".tab-pane").forEach((p) => p.classList.toggle("active", p.id === `pane-${tabName}`));
    if (tabName === "diff") renderDiff();
    if (tabName === "variables") renderVariables();
  }

  function addHistoryEntry(raw, optimized, options, engine, notes) {
    const beforeScore = analyzer.analyze(raw).totalScore;
    const afterScore = analyzer.analyze(optimized).totalScore;
    state.history.unshift({
      id: "h_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      time: new Date().toLocaleString("zh-CN", { hour12: false }),
      sceneId: options.sceneId,
      frameworkId: options.frameworkId,
      engine,
      beforeScore,
      afterScore,
      raw,
      optimized,
      notes: notes || []
    });
    if (state.history.length > 60) state.history.length = 60;
    saveState();
    updateCounts();
  }

  async function runOptimize() {
    const raw = $("#rawPromptInput").value.trim();
    if (!raw) {
      toast("请先输入需要优化的提示词", "error");
      $("#rawPromptInput").focus();
      return;
    }

    const options = getOptimizeOptions();
    const engine = $("#engineSelect").value;
    const btn = $("#btnOptimize");
    btn.disabled = true;
    const origHtml = btn.innerHTML;
    btn.innerHTML = `<span>正在优化...</span>`;

    try {
      let result;
      if (engine === "offline") {
        result = optimizer.optimizeOffline(raw, options);
      } else {
        result = await llm.optimize(engine, state.settings, raw, options);
      }

      state.lastInputText = raw;
      state.lastNotes = result.notes || [];
      $("#optimizedOutput").value = result.prompt;
      const engineName = engine === "offline" ? "离线结构化引擎" : engine === "gemini" ? "Gemini API" : "OpenAI 兼容 API";
      $("#resultMeta").textContent = `已完成优化 · ${engineName} · ${window.PromptLab.getFramework(options.frameworkId).name}`;

      renderScoreCompare(raw, result.prompt);
      renderNotes(result.notes);
      renderDiff();
      renderVariables();
      addHistoryEntry(raw, result.prompt, options, engine, result.notes);
      switchTab("optimized");
      toast("提示词优化完成", "success");
    } catch (err) {
      toast(err.message || "优化失败，请检查设置或重试", "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }

  async function runRefine(instruction) {
    const ins = (instruction || $("#refineInstructionInput").value).trim();
    const current = $("#optimizedOutput").value.trim();
    if (!current) {
      toast("请先生成一版优化结果，再进行多轮微调", "error");
      return;
    }
    if (!ins) {
      toast("请输入微调指令", "error");
      return;
    }

    const engine = $("#engineSelect").value;
    const btn = $("#btnRefine");
    btn.disabled = true;
    btn.textContent = "微调中...";

    try {
      let result;
      if (engine === "offline") {
        result = optimizer.refineOffline(current, ins);
      } else {
        result = await llm.refine(engine, state.settings, current, ins);
      }

      state.lastInputText = current;
      $("#optimizedOutput").value = result.prompt;
      $("#refineInstructionInput").value = "";
      $("#resultMeta").textContent = `已完成多轮微调 · 指令：${ins.slice(0, 22)}${ins.length > 22 ? "..." : ""}`;
      renderScoreCompare($("#rawPromptInput").value, result.prompt);
      renderNotes(result.notes);
      renderDiff();
      renderVariables();
      addHistoryEntry($("#rawPromptInput").value, result.prompt, getOptimizeOptions(), engine, result.notes);
      toast("微调完成", "success");
    } catch (err) {
      toast(err.message || "微调失败", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "微调";
    }
  }

  async function copyText(text, okMsg = "已复制到剪贴板") {
    if (!text) {
      toast("没有可复制的内容", "error");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg, "success");
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast(okMsg, "success");
    }
  }

  function downloadMarkdown() {
    const content = $("#optimizedOutput").value.trim();
    if (!content) {
      toast("没有可导出的优化结果", "error");
      return;
    }
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `prompt-${state.sceneId}-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
    toast("已导出 Markdown 文件", "success");
  }

  function openModal(id) {
    $(`#${id}`).hidden = false;
  }

  function closeModal(id) {
    $(`#${id}`).hidden = true;
  }

  function renderTemplatesModal() {
    const filterRow = $("#templateFilterRow");
    const filters = [{ id: "all", name: "全部" }, ...SCENES.map((s) => ({ id: s.id, name: s.name }))];
    filterRow.innerHTML = filters
      .map(
        (f) => `<button class="refine-chip ${state.templateFilter === f.id ? "active" : ""}" style="${state.templateFilter === f.id ? "background:var(--primary);color:#fff;border-color:var(--primary);" : ""}" data-tpl-filter="${f.id}">${escapeHtml(f.name)}</button>`
      )
      .join("");

    const kw = ($("#templateSearchInput").value || "").trim().toLowerCase();
    const list = state.templates.filter((t) => {
      const catOk = state.templateFilter === "all" || t.category === state.templateFilter;
      const kwOk = !kw || (t.name + " " + t.desc + " " + t.content).toLowerCase().includes(kw);
      return catOk && kwOk;
    });

    const grid = $("#templateGrid");
    if (list.length === 0) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">没有匹配的模板</div>`;
      return;
    }

    grid.innerHTML = list
      .map((t) => {
        const scene = window.PromptLab.getScene(t.category);
        return `<div class="template-card">
          <div class="template-card-head">
            <h4 class="template-card-title">${escapeHtml(t.name)}</h4>
            <span class="template-cat">${escapeHtml(scene.name)}</span>
          </div>
          <p class="template-card-desc">${escapeHtml(t.desc || "无描述")}</p>
          <div class="template-card-preview">${escapeHtml(t.content)}</div>
          <div class="template-card-actions">
            <button class="btn btn-xs btn-primary-outline" data-tpl-use="${t.id}">载入到输入框</button>
            <button class="btn btn-xs btn-ghost" data-tpl-copy="${t.id}">复制</button>
            ${t.builtin ? "" : `<button class="btn btn-xs btn-ghost danger-text" data-tpl-del="${t.id}">删除</button>`}
          </div>
        </div>`;
      })
      .join("");
  }

  function renderHistoryModal() {
    const listEl = $("#historyList");
    if (state.history.length === 0) {
      listEl.innerHTML = `<div class="empty-state">暂无优化历史。点击「开始优化」后会自动记录版本。</div>`;
      return;
    }

    listEl.innerHTML = state.history
      .map((h) => {
        const scene = window.PromptLab.getScene(h.sceneId);
        const fw = window.PromptLab.getFramework(h.frameworkId);
        return `<div class="history-item">
          <div class="history-head">
            <div class="history-meta">
              <strong>${escapeHtml(scene.name)}</strong>
              <span>·</span>
              <span>${escapeHtml(fw.name)}</span>
              <span>·</span>
              <span>${escapeHtml(h.time)}</span>
              <span>·</span>
              <span class="score-pill ${scoreClass(h.afterScore)}">${h.beforeScore} → ${h.afterScore} 分</span>
            </div>
            <div class="history-actions">
              <button class="btn btn-xs btn-primary-outline" data-hist-restore="${h.id}">恢复版本</button>
              <button class="btn btn-xs btn-ghost danger-text" data-hist-del="${h.id}">删除</button>
            </div>
          </div>
          <div class="history-snippet">原始：${escapeHtml(h.raw)}</div>
        </div>`;
      })
      .join("");
  }

  function fillSettingsForm() {
    $("#cfgOpenaiBaseUrl").value = state.settings.openaiBaseUrl || "https://api.openai.com/v1";
    $("#cfgOpenaiModel").value = state.settings.openaiModel || "gpt-4o-mini";
    $("#cfgOpenaiKey").value = state.settings.openaiKey || "";
    $("#cfgGeminiModel").value = state.settings.geminiModel || "gemini-2.5-flash";
    $("#cfgGeminiKey").value = state.settings.geminiKey || "";
    $("#apiTestStatus").hidden = true;
  }

  function bindEvents() {
    // 主题
    $("#btnThemeToggle").addEventListener("click", toggleTheme);

    // 场景预设
    $("#sceneChips").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-scene]");
      if (!btn) return;
      state.sceneId = btn.dataset.scene;
      const scene = window.PromptLab.getScene(state.sceneId);
      state.frameworkId = scene.defaultFramework;
      $("#frameworkSelect").value = state.frameworkId;
      updateFrameworkDesc();
      renderScenes();
      if (!$("#rawPromptInput").value.trim()) {
        $("#rawPromptInput").value = scene.samplePrompt;
        updateInputStatsAndDiagnosis();
      }
      toast(`已切换场景：${scene.name}`);
    });

    // 框架切换
    $("#frameworkSelect").addEventListener("change", (e) => {
      state.frameworkId = e.target.value;
      updateFrameworkDesc();
    });

    // 引擎切换
    $("#engineSelect").addEventListener("change", (e) => {
      state.settings.engine = e.target.value;
      saveState();
      updateEngineUI();
    });

    $("#engineStatusPill").addEventListener("click", () => {
      fillSettingsForm();
      openModal("settingsModal");
    });

    // 输入变化实时诊断
    $("#rawPromptInput").addEventListener("input", updateInputStatsAndDiagnosis);
    $("#rawPromptInput").addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        runOptimize();
      }
    });

    $("#optimizedOutput").addEventListener("input", () => {
      renderScoreCompare($("#rawPromptInput").value, $("#optimizedOutput").value);
      renderDiff();
      renderVariables();
    });

    // 示例 / 清空
    $("#btnLoadSample").addEventListener("click", () => {
      const scene = window.PromptLab.getScene(state.sceneId);
      $("#rawPromptInput").value = scene.samplePrompt;
      updateInputStatsAndDiagnosis();
    });

    $("#btnClearInput").addEventListener("click", () => {
      $("#rawPromptInput").value = "";
      updateInputStatsAndDiagnosis();
    });

    // 优化 / 仅诊断
    $("#btnOptimize").addEventListener("click", runOptimize);
    $("#btnAnalyzeOnly").addEventListener("click", () => {
      updateInputStatsAndDiagnosis();
      switchTab("diagnosis");
    });

    // Tabs
    $$(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // 诊断建议一键联动
    $("#diagnosisContent").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-diag-action]");
      if (!btn) return;
      const act = btn.dataset.diagAction;
      if (act === "opt_format") $("#optOutputFormat").checked = true;
      if (act === "opt_constraints") $("#optConstraints").checked = true;
      if (act === "opt_cot") $("#optCot").checked = true;
      if (act === "opt_fewshot") $("#optFewShot").checked = true;
      runOptimize();
    });

    // 结果工具栏
    $("#btnCopyResult").addEventListener("click", () => copyText($("#optimizedOutput").value.trim(), "已复制优化后的提示词"));
    $("#btnDownloadMd").addEventListener("click", downloadMarkdown);
    $("#btnApplyBack").addEventListener("click", () => {
      const out = $("#optimizedOutput").value.trim();
      if (!out) return toast("当前没有优化结果", "error");
      $("#rawPromptInput").value = out;
      updateInputStatsAndDiagnosis();
      toast("已载入左侧输入框，可继续迭代", "info");
    });

    // 存为模板
    $("#btnSaveTemplate").addEventListener("click", () => {
      const content = $("#optimizedOutput").value.trim() || $("#rawPromptInput").value.trim();
      if (!content) return toast("没有可保存的提示词内容", "error");
      $("#tplNameInput").value = "";
      $("#tplDescInput").value = "";
      $("#tplCategorySelect").value = state.sceneId;
      openModal("saveTemplateModal");
    });

    $("#btnConfirmSaveTemplate").addEventListener("click", () => {
      const name = $("#tplNameInput").value.trim();
      const content = $("#optimizedOutput").value.trim() || $("#rawPromptInput").value.trim();
      if (!name) return toast("请填写模板名称", "error");
      state.templates.unshift({
        id: "tpl_" + Date.now(),
        name,
        category: $("#tplCategorySelect").value,
        desc: $("#tplDescInput").value.trim(),
        content,
        builtin: false
      });
      saveState();
      updateCounts();
      closeModal("saveTemplateModal");
      toast("已保存到模板库", "success");
    });

    // 微调
    $("#refineChips").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-refine-idx]");
      if (!btn) return;
      const chip = REFINE_CHIPS[Number(btn.dataset.refineIdx)];
      if (chip) runRefine(chip.instruction);
    });
    $("#btnRefine").addEventListener("click", () => runRefine());
    $("#refineInstructionInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") runRefine();
    });

    // Diff 视图切换
    $$("[data-diff-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.diffMode = btn.dataset.diffMode;
        $$("[data-diff-mode]").forEach((b) => b.classList.toggle("active", b === btn));
        renderDiff();
      });
    });

    // 弹窗开关
    $("#btnOpenSettings").addEventListener("click", () => {
      fillSettingsForm();
      openModal("settingsModal");
    });
    $("#btnOpenTemplates").addEventListener("click", () => {
      renderTemplatesModal();
      openModal("templatesModal");
    });
    $("#btnOpenHistory").addEventListener("click", () => {
      renderHistoryModal();
      openModal("historyModal");
    });

    $$("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });

    $$(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.hidden = true;
      });
    });

    // Provider 快速填充
    $$("[data-fill-provider]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = btn.dataset.fillProvider;
        if (p === "openai") {
          $("#cfgOpenaiBaseUrl").value = "https://api.openai.com/v1";
          $("#cfgOpenaiModel").value = "gpt-4o-mini";
        } else if (p === "deepseek") {
          $("#cfgOpenaiBaseUrl").value = "https://api.deepseek.com/v1";
          $("#cfgOpenaiModel").value = "deepseek-chat";
        } else if (p === "qwen") {
          $("#cfgOpenaiBaseUrl").value = "https://dashscope.aliyuncs.com/compatible-mode/v1";
          $("#cfgOpenaiModel").value = "qwen-plus";
        } else if (p === "ollama") {
          $("#cfgOpenaiBaseUrl").value = "http://localhost:11434/v1";
          $("#cfgOpenaiModel").value = "qwen2.5:7b";
        }
      });
    });

    // 保存设置
    $("#btnSaveSettings").addEventListener("click", () => {
      state.settings.openaiBaseUrl = $("#cfgOpenaiBaseUrl").value.trim() || "https://api.openai.com/v1";
      state.settings.openaiModel = $("#cfgOpenaiModel").value.trim() || "gpt-4o-mini";
      state.settings.openaiKey = $("#cfgOpenaiKey").value.trim();
      state.settings.geminiModel = $("#cfgGeminiModel").value.trim() || "gemini-2.5-flash";
      state.settings.geminiKey = $("#cfgGeminiKey").value.trim();
      saveState();
      updateEngineUI();
      closeModal("settingsModal");
      toast("API 设置已保存到浏览器本地", "success");
    });

    // 测试连接
    $("#btnTestApi").addEventListener("click", async () => {
      const tempCfg = {
        ...state.settings,
        openaiBaseUrl: $("#cfgOpenaiBaseUrl").value.trim() || "https://api.openai.com/v1",
        openaiModel: $("#cfgOpenaiModel").value.trim() || "gpt-4o-mini",
        openaiKey: $("#cfgOpenaiKey").value.trim(),
        geminiModel: $("#cfgGeminiModel").value.trim() || "gemini-2.5-flash",
        geminiKey: $("#cfgGeminiKey").value.trim()
      };
      const status = $("#apiTestStatus");
      status.hidden = false;
      status.className = "test-status";
      status.textContent = "正在测试连接...";
      try {
        const msg = await llm.testConnection(tempCfg.engine || "offline", tempCfg);
        status.className = "test-status ok";
        status.textContent = msg;
      } catch (err) {
        status.className = "test-status err";
        status.textContent = err.message || "连接失败";
      }
    });

    // 模板库交互
    $("#templateSearchInput").addEventListener("input", renderTemplatesModal);
    $("#templateFilterRow").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-tpl-filter]");
      if (!btn) return;
      state.templateFilter = btn.dataset.tplFilter;
      renderTemplatesModal();
    });
    $("#templateGrid").addEventListener("click", (e) => {
      const useBtn = e.target.closest("[data-tpl-use]");
      const copyBtn = e.target.closest("[data-tpl-copy]");
      const delBtn = e.target.closest("[data-tpl-del]");
      if (useBtn) {
        const tpl = state.templates.find((t) => t.id === useBtn.dataset.tplUse);
        if (tpl) {
          $("#rawPromptInput").value = tpl.content;
          state.sceneId = tpl.category || "general";
          renderScenes();
          updateInputStatsAndDiagnosis();
          closeModal("templatesModal");
          toast(`已载入模板：${tpl.name}`, "success");
        }
      } else if (copyBtn) {
        const tpl = state.templates.find((t) => t.id === copyBtn.dataset.tplCopy);
        if (tpl) copyText(tpl.content, "已复制模板内容");
      } else if (delBtn) {
        state.templates = state.templates.filter((t) => t.id !== delBtn.dataset.tplDel);
        saveState();
        updateCounts();
        renderTemplatesModal();
        toast("已删除自定义模板");
      }
    });

    // 导出/导入模板 JSON
    $("#btnExportTemplates").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state.templates, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `promptlab-templates-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast("已导出模板 JSON", "success");
    });

    $("#importTemplatesInput").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(String(reader.result));
          if (!Array.isArray(data)) throw new Error("JSON 顶层必须是数组");
          let added = 0;
          for (const item of data) {
            if (item && item.name && item.content) {
              state.templates.unshift({
                id: "tpl_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
                name: String(item.name),
                category: item.category || "general",
                desc: String(item.desc || ""),
                content: String(item.content),
                builtin: false
              });
              added++;
            }
          }
          saveState();
          updateCounts();
          renderTemplatesModal();
          toast(`成功导入 ${added} 个模板`, "success");
        } catch (err) {
          toast("导入失败：" + err.message, "error");
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    // 历史记录交互
    $("#historyList").addEventListener("click", (e) => {
      const restoreBtn = e.target.closest("[data-hist-restore]");
      const delBtn = e.target.closest("[data-hist-del]");
      if (restoreBtn) {
        const h = state.history.find((x) => x.id === restoreBtn.dataset.histRestore);
        if (h) {
          $("#rawPromptInput").value = h.raw;
          $("#optimizedOutput").value = h.optimized;
          state.lastInputText = h.raw;
          renderScoreCompare(h.raw, h.optimized);
          renderNotes(h.notes);
          updateInputStatsAndDiagnosis();
          closeModal("historyModal");
          switchTab("optimized");
          toast("已恢复该历史版本", "success");
        }
      } else if (delBtn) {
        state.history = state.history.filter((x) => x.id !== delBtn.dataset.histDel);
        saveState();
        updateCounts();
        renderHistoryModal();
      }
    });

    $("#btnClearHistory").addEventListener("click", () => {
      state.history = [];
      saveState();
      updateCounts();
      renderHistoryModal();
      toast("历史记录已清空");
    });
  }

  function init() {
    state.history = loadHistory();
    initTheme();
    renderScenes();
    renderFrameworkOptions();
    renderRefineChips();
    updateEngineUI();
    updateCounts();
    bindEvents();

    // 默认填入一个引导示例，打开即有直观体验
    $("#rawPromptInput").value = window.PromptLab.getScene("general").samplePrompt;
    updateInputStatsAndDiagnosis();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
