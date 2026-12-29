(function (global) {
  const PromptLab = (global.PromptLab = global.PromptLab || {});

  const VAGUE_WORDS = [
    "大概", "尽量", "随便", "好一点", "专业一点", "专业点", "详细一点", "详细点",
    "简单一点", "自然一点", "高级感", "好看", "差不多", "写好一点", "优化一下",
    "弄一下", "看着办", "适当", "合适", "等等", "之类的", "类似", "尽可能",
    "better", "good", "nice", "professional", "detailed", "somehow", "etc.", "as much as possible"
  ];

  function estimateTokens(text) {
    if (!text || !text.trim()) return 0;
    const chineseChars = (text.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g) || []).length;
    const rest = text.replace(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g, " ");
    const englishWords = (rest.match(/[A-Za-z0-9_]+/g) || []).length;
    const symbols = (rest.match(/[^\sA-Za-z0-9_]/g) || []).length;
    return Math.max(1, Math.round(chineseChars * 1.15 + englishWords * 1.3 + symbols * 0.4));
  }

  function extractVariables(text) {
    if (!text) return [];
    const seen = new Set();
    const vars = [];
    const regex = /\{\{\s*([a-zA-Z0-9_\-\u4e00-\u9fff]+)\s*\}\}/g;
    let m;
    while ((m = regex.exec(text)) !== null) {
      if (!seen.has(m[1])) {
        seen.add(m[1]);
        vars.push(m[1]);
      }
    }
    return vars;
  }

  function clamp(num, min = 0, max = 100) {
    return Math.max(min, Math.min(max, Math.round(num)));
  }

  function analyze(text) {
    const raw = (text || "").trim();
    if (!raw) {
      return {
        empty: true,
        totalScore: 0,
        grade: "待输入",
        summary: "在左侧输入提示词后，这里会自动给出质量评分、要素检测与可执行的改进建议。",
        dimensions: [],
        elements: [],
        vagueHits: [],
        suggestions: [],
        tokens: 0,
        chars: 0,
        variables: []
      };
    }

    const chars = raw.length;
    const tokens = estimateTokens(raw);
    const variables = extractVariables(raw);

    const hasRole = /(你是|作为|扮演|身份|角色|专家|工程师|分析师|主编|顾问|助手|you are|act as|role\s*:)/i.test(raw);
    const hasGoal = /(任务|目标|请|帮我|生成|编写|写一|分析|总结|翻译|改写|审查|设计|优化|对比|提取|create|write|analyze|build|summarize|translate|review|objective|task\s*:)/i.test(raw);
    const hasContext = /(背景|场景|目前|当前|受众|面向|用于|针对|读者|用户|context|background|audience|scenario|for\s+(?:a|an|the)?\s*\w+)/i.test(raw);
    const hasFormat = /(格式|输出|表格|列表|markdown|json|yaml|csv|步骤|章节|标题|字数|\d+\s*字|\d+\s*条|\d+\s*点|format|output|schema|table|bullet)/i.test(raw);
    const hasConstraints = /(不要|严禁|禁止|避免|必须|仅|不超过|控制在|确保|约束|限制|边界|规则|前提|假设|do not|don't|must|avoid|never|constraint|limit|strict)/i.test(raw);
    const hasExamples = /(示例|例子|比如|例如|参考|样本|input|output|example|few-shot|输入\s*[:：]|输出\s*[:：])/i.test(raw);
    const hasSteps = /(步骤|第一步|1\.|①|思考|推理|拆解|逐一|先.+再|chain of thought|step by step|workflow)/i.test(raw);
    const hasStructure = /(^|\n)\s*(#{1,4}\s+|[-*•]\s+|\d+[\.、\)）]\s+|<\w+>)/m.test(raw) || raw.split(/\n+/).length >= 3;

    const vagueHits = [];
    const lower = raw.toLowerCase();
    for (const w of VAGUE_WORDS) {
      if (w.match(/^[a-z]/i)) {
        const re = new RegExp(`\\b${w.replace(".", "\\.")}\\b`, "i");
        if (re.test(lower) && !vagueHits.includes(w)) vagueHits.push(w);
      } else if (raw.includes(w) && !vagueHits.includes(w)) {
        vagueHits.push(w);
      }
    }

    // 1. 清晰度 Clarity
    let clarity = 52;
    if (hasGoal) clarity += 18;
    if (hasRole) clarity += 10;
    if (hasContext) clarity += 10;
    if (chars < 15) clarity -= 24;
    else if (chars < 30) clarity -= 10;
    clarity -= Math.min(22, vagueHits.length * 7);

    // 2. 具体性 Specificity
    let specificity = 40;
    if (chars >= 40) specificity += 12;
    if (chars >= 120) specificity += 12;
    if (chars >= 260) specificity += 8;
    if (hasFormat) specificity += 10;
    if (hasExamples) specificity += 14;
    if (/\d+/.test(raw)) specificity += 6;
    if (variables.length > 0) specificity += 5;
    specificity -= Math.min(18, vagueHits.length * 5);

    // 3. 结构化 Structure
    let structure = 38;
    if (hasStructure) structure += 22;
    if (hasRole) structure += 10;
    if (hasGoal) structure += 8;
    if (hasFormat) structure += 10;
    if (hasSteps) structure += 12;
    if (chars >= 80 && !hasStructure) structure -= 10;

    // 4. 边界约束 Constraints
    let constraints = 30;
    if (hasConstraints) constraints += 38;
    if (/(禁止|严禁|不编造|不虚构|区分事实|兜底|转人工|异常处理|never|do not fabricate|edge case)/i.test(raw)) constraints += 18;
    if (/(字数|\d+\s*字|不超过|以内|max|at most)/i.test(raw)) constraints += 12;

    // 5. 歧义控制（越高越少歧义）
    let unambiguity = 82 - vagueHits.length * 13;
    if (!hasFormat) unambiguity -= 12;
    if (!hasConstraints) unambiguity -= 8;
    if (chars < 25) unambiguity -= 15;
    if (hasExamples) unambiguity += 8;
    if (hasSteps) unambiguity += 6;

    const dims = [
      { key: "clarity", label: "清晰度", score: clamp(clarity) },
      { key: "specificity", label: "具体性", score: clamp(specificity) },
      { key: "structure", label: "结构化", score: clamp(structure) },
      { key: "constraints", label: "边界约束", score: clamp(constraints) },
      { key: "unambiguity", label: "低歧义控制", score: clamp(unambiguity) }
    ];

    const totalScore = clamp(
      dims[0].score * 0.24 +
      dims[1].score * 0.22 +
      dims[2].score * 0.18 +
      dims[3].score * 0.20 +
      dims[4].score * 0.16
    );

    const elements = [
      { label: "角色定位", ok: hasRole },
      { label: "核心任务", ok: hasGoal },
      { label: "背景/受众", ok: hasContext },
      { label: "输出格式", ok: hasFormat },
      { label: "约束边界", ok: hasConstraints },
      { label: "思维步骤", ok: hasSteps },
      { label: "示例锚点", ok: hasExamples },
      { label: "动态变量", ok: variables.length > 0 }
    ];

    const suggestions = [];
    if (!hasRole) {
      suggestions.push({
        title: "补充明确的角色定位",
        desc: "在开头声明专业身份（如「资深前端工程师」「商业数据分析师」），能有效激活对应领域的术语与推理深度。",
        action: "enable_optimize",
        actionLabel: "自动补全"
      });
    }
    if (!hasFormat) {
      suggestions.push({
        title: "指定明确的输出格式",
        desc: "补充「表格 / 分级标题 / JSON / 字数上限」，避免模型输出大段无结构文本。",
        action: "opt_format",
        actionLabel: "勾选格式规范"
      });
    }
    if (!hasConstraints) {
      suggestions.push({
        title: "添加边界与负面约束",
        desc: "明确「禁止编造」「不做什么」「信息不足时如何处理」，显著降低幻觉和跑偏概率。",
        action: "opt_constraints",
        actionLabel: "勾选约束"
      });
    }
    if (!hasSteps && chars > 20) {
      suggestions.push({
        title: "加入分步思考 / 工作流 (CoT)",
        desc: "对于分析、编程或复杂任务，让模型先拆解再输出，能显著提高准确度。",
        action: "opt_cot",
        actionLabel: "勾选 CoT"
      });
    }
    if (vagueHits.length > 0) {
      suggestions.push({
        title: `替换 ${vagueHits.length} 处模糊表达`,
        desc: `检测到「${vagueHits.slice(0, 6).join("、")}」等主观词，建议替换为可衡量标准（如字数、条数、受众水平、具体风格）。`,
        action: "enable_optimize",
        actionLabel: "结构化重构"
      });
    }
    if (!hasExamples) {
      suggestions.push({
        title: "按需补充 Few-Shot 示例",
        desc: "如果你对风格、语气或字段提取要求非常严格，增加 1-2 组「输入 → 输出」示例效果最好。",
        action: "opt_fewshot",
        actionLabel: "添加示例位"
      });
    }

    let grade = "待打磨";
    let summary = "信息较简略，容易导致模型自由发挥过度，建议直接点击「开始优化」进行结构化增强。";
    if (totalScore >= 85) {
      grade = "优秀";
      summary = "提示词要素齐全、结构清晰且具备约束意识，可直接投入高频使用或进一步做少样本微调。";
    } else if (totalScore >= 68) {
      grade = "良好";
      summary = "核心意图明确，但在边界约束、输出粒度或歧义词控制上仍有提升空间。";
    } else if (totalScore >= 50) {
      grade = "一般";
      summary = "基本任务可读，但缺少角色、输出规范或约束条件，建议一键结构化重构。";
    }

    return {
      empty: false,
      totalScore,
      grade,
      summary,
      dimensions: dims,
      elements,
      vagueHits,
      suggestions,
      tokens,
      chars,
      variables
    };
  }

  PromptLab.analyzer = {
    analyze,
    estimateTokens,
    extractVariables
  };
})(window);
