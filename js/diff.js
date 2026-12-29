(function (global) {
  const PromptLab = (global.PromptLab = global.PromptLab || {});

  /**
   * 行级 LCS Diff 算法
   * 返回数组：{ type: 'same' | 'add' | 'del', text: string }
   */
  function diffLines(oldText, newText) {
    const a = (oldText || "").replace(/\r\n/g, "\n").split("\n");
    const b = (newText || "").replace(/\r\n/g, "\n").split("\n");

    const m = a.length;
    const n = b.length;

    // 防止超大文本占用过多内存
    if (m * n > 90000) {
      return fallbackSimpleDiff(a, b);
    }

    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (a[i] === b[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    const result = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) {
        result.push({ type: "same", text: a[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        result.push({ type: "del", text: a[i] });
        i++;
      } else {
        result.push({ type: "add", text: b[j] });
        j++;
      }
    }
    while (i < m) {
      result.push({ type: "del", text: a[i++] });
    }
    while (j < n) {
      result.push({ type: "add", text: b[j++] });
    }

    return result;
  }

  function fallbackSimpleDiff(a, b) {
    const out = [];
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i++) {
      if (a[i] === b[i]) {
        out.push({ type: "same", text: a[i] });
      } else {
        if (i < a.length) out.push({ type: "del", text: a[i] });
        if (i < b.length) out.push({ type: "add", text: b[i] });
      }
    }
    return out;
  }

  function summarize(diffItems) {
    let added = 0;
    let removed = 0;
    let unchanged = 0;
    for (const item of diffItems) {
      if (item.type === "add") added++;
      else if (item.type === "del") removed++;
      else unchanged++;
    }
    return { added, removed, unchanged };
  }

  PromptLab.diff = {
    diffLines,
    summarize
  };
})(window);
