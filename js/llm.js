(function (global) {
  const PromptLab = (global.PromptLab = global.PromptLab || {});

  function buildMetaSystemPrompt(options) {
    const framework = PromptLab.getFramework(options.frameworkId);
    const scene = PromptLab.getScene(options.sceneId);
    const langLabel = options.lang === "en" ? "English" : options.lang === "bilingual" ? "中文标题+英文要点双语" : "简体中文";

    return `你是世界顶级的提示词工程专家（Prompt Engineer）。请将用户提供的原始提示词重构为高质量、可直接用于大模型的提示词。

优化参数：
- 场景：${scene.name}
- 目标框架：${framework.name}（${framework.desc}）
- 输出风格：${options.tone}
- 目标语言：${langLabel}
- 思维链 (CoT)：${options.cot ? "包含" : "不包含"}
- 边界与负面约束：${options.constraints ? "包含" : "按需精简"}
- 明确输出格式：${options.outputFormat ? "包含" : "不强制"}
- Few-Shot 示例位：${options.fewShot ? "包含" : "不包含"}
- 输出前自检：${options.selfCheck ? "包含" : "不包含"}
${options.customGoal ? `- 用户额外要求：${options.customGoal}` : ""}

要求：
1. 必须忠实保留用户的原始意图以及所有 {{variable}} 动态占位符。
2. 消除模糊词汇，替换为具体、可衡量、可执行的要求。
3. 严禁解释多余废话，直接返回合法 JSON（不要包裹 markdown 代码块）：
{
  "prompt": "优化后的完整提示词（保留换行与 Markdown 格式）",
  "notes": ["亮点1", "亮点2", "亮点3"]
}`;
  }

  function parseLlmJson(text) {
    const raw = (text || "").trim();
    const stripped = raw
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    try {
      const obj = JSON.parse(stripped);
      if (obj && typeof obj.prompt === "string") {
        return {
          prompt: obj.prompt.trim(),
          notes: Array.isArray(obj.notes) ? obj.notes.map(String) : ["已完成深度语义重构"]
        };
      }
    } catch (_) {
      // 容错：尝试提取首个 JSON 对象
      const match = stripped.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          const obj = JSON.parse(match[0]);
          if (obj && typeof obj.prompt === "string") {
            return {
              prompt: obj.prompt.trim(),
              notes: Array.isArray(obj.notes) ? obj.notes.map(String) : ["已完成深度语义重构"]
            };
          }
        } catch (__) {}
      }
    }
    return {
      prompt: raw,
      notes: ["已由在线大模型完成优化（返回纯文本格式）"]
    };
  }

  async function callOpenAI(cfg, systemPrompt, userPrompt) {
    const baseUrl = (cfg.openaiBaseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
    const model = cfg.openaiModel || "gpt-4o-mini";
    const isOllama = /localhost|127\.0\.0\.1/.test(baseUrl);
    if (!cfg.openaiKey && !isOllama) {
      throw new Error("请先在「API 设置」中填写 OpenAI 兼容接口的 API Key");
    }

    const headers = { "Content-Type": "application/json" };
    if (cfg.openaiKey) {
      headers.Authorization = `Bearer ${cfg.openaiKey}`;
    }

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.4,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ]
      })
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`OpenAI 兼容接口错误 (${res.status}): ${errText.slice(0, 180)}`);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) throw new Error("接口返回内容为空");
    return content;
  }

  async function callGemini(cfg, systemPrompt, userPrompt) {
    if (!cfg.geminiKey) {
      throw new Error("请先在「API 设置」中填写 Google Gemini API Key");
    }
    const model = (cfg.geminiModel || "gemini-2.5-flash").trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.geminiKey)}`;

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.4 }
      })
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Gemini API 错误 (${res.status}): ${errText.slice(0, 180)}`);
    }

    const data = await res.json();
    const content = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("");
    if (!content) throw new Error("Gemini 返回内容为空");
    return content;
  }

  async function optimize(engine, cfg, rawPrompt, options) {
    const systemPrompt = buildMetaSystemPrompt(options);
    const userPrompt = `请优化以下原始提示词：\n\n${rawPrompt}`;
    const content = engine === "gemini"
      ? await callGemini(cfg, systemPrompt, userPrompt)
      : await callOpenAI(cfg, systemPrompt, userPrompt);
    return parseLlmJson(content);
  }

  async function refine(engine, cfg, currentPrompt, instruction) {
    const systemPrompt = `你是提示词工程专家。请根据用户的微调指令修改现有提示词，保留原有有用结构与 {{variable}} 占位符。直接返回合法 JSON（不要包裹代码块）：
{
  "prompt": "修改后的完整提示词",
  "notes": ["改动说明1", "改动说明2"]
}`;
    const userPrompt = `现有提示词：\n${currentPrompt}\n\n微调指令：\n${instruction}`;
    const content = engine === "gemini"
      ? await callGemini(cfg, systemPrompt, userPrompt)
      : await callOpenAI(cfg, systemPrompt, userPrompt);
    return parseLlmJson(content);
  }

  async function testConnection(engine, cfg) {
    if (engine === "offline") {
      return "当前为离线规则引擎，无需连接即可直接本地使用。";
    }
    const sys = "You are a connectivity test responder. Reply with exactly: OK";
    const reply = engine === "gemini"
      ? await callGemini(cfg, sys, "ping")
      : await callOpenAI(cfg, sys, "ping");
    return `连接成功，模型响应：${reply.slice(0, 60)}`;
  }

  PromptLab.llm = {
    optimize,
    refine,
    testConnection
  };
})(window);
