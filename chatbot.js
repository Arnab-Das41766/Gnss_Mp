(() => {
  const AQ = window.AQ_DATA;
  const GEO = window.INDIA_GEO;
  const $ = (id) => document.getElementById(id);

  const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
  const PROXY_URL = "/api/groq";
  const DEFAULT_MODEL = "openai/gpt-oss-120b";
  const isHosted = window.location.protocol === "http:" || window.location.protocol === "https:";

  const chatState = {
    open: false,
    apiKey: (() => { try { return localStorage.getItem("aq_groq_key") || ""; } catch { return ""; } })(),
    model: (() => { try { return localStorage.getItem("aq_groq_model") || DEFAULT_MODEL; } catch { return DEFAULT_MODEL; } })(),
    history: [],
    busy: false,
  };

  function getSelectedCity() {
    const ch = $("ch");
    return ch ? ch.textContent.trim() : "Delhi";
  }

  // Deterministic client-side RAG retriever over AQ_DATA & INDIA_GEO
  function retrieveContext(query) {
    const q = query.toLowerCase();
    const chunks = [];

    // 1. Dataset metadata & CPCB limits
    chunks.push(
      `DATASET OVERVIEW: CPCB daily air quality data from ${AQ.meta.dateMin} to ${AQ.meta.dateMax} (${AQ.meta.totalRows} daily rows across ${AQ.cities.length} Indian cities). ` +
      `Seasons: Winter (Dec-Feb), Summer (Mar-May), Monsoon (Jun-Sep), Post-monsoon (Oct-Nov). ` +
      `CPCB Limits: PM2.5 (40 annual / 60 24h µg/m³), PM10 (60 annual / 100 24h µg/m³), NO2 (40 annual / 80 24h µg/m³), SO2 (50 annual / 80 24h µg/m³), O3 (50 annual / 100 24h µg/m³), CO (2 annual / 4 24h mg/m³), AQI (100 / 200).`
    );

    // 2. Identify mentioned cities (or fallback to currently selected city)
    const matchedCities = AQ.cities.filter((c) => q.includes(c.c.toLowerCase()));
    const matchedStates = AQ.cities.filter((c) => q.includes(c.st.toLowerCase()));
    const targetCities = new Map();
    matchedCities.forEach((c) => targetCities.set(c.c, c));
    matchedStates.forEach((c) => targetCities.set(c.c, c));

    const selCity = getSelectedCity();
    if (targetCities.size === 0 && (q.includes("this city") || q.includes("selected") || q.includes("here") || q.includes("current"))) {
      const sc = AQ.cities.find((c) => c.c === selCity);
      if (sc) targetCities.set(sc.c, sc);
    }
    if (targetCities.size === 0 && selCity) {
      const sc = AQ.cities.find((c) => c.c === selCity);
      if (sc) targetCities.set(sc.c, sc);
    }

    // Limit to at most 4 detailed city profiles to keep context crisp
    Array.from(targetCities.values()).slice(0, 4).forEach((ci) => {
      const overall = AQ.byC[ci.c] || {};
      const polSummary = AQ.meta.pollutants
        .map((p) => (overall[p.id] ? `${p.id}=${overall[p.id][0]} ${p.unit} (${overall[p.id][1]}d)` : null))
        .filter(Boolean)
        .join(", ");

      const seasonSummary = AQ.meta.seasons
        .map((s) => {
          const rec = AQ.byCS[`${ci.c}|${s.id}`];
          if (!rec) return `${s.name}: no data`;
          const parts = ["PM2.5", "PM10", "NO2", "AQI"]
            .map((pid) => (rec[pid] ? `${pid}=${rec[pid][0]}` : null))
            .filter(Boolean)
            .join(", ");
          return `${s.name}(${parts})`;
        })
        .join(" | ");

      const yearSummary = AQ.meta.years
        .map((y) => {
          const rec = AQ.byCY[`${ci.c}|${y}`];
          return rec && rec["PM2.5"] ? `${y}:PM2.5=${rec["PM2.5"][0]},AQI=${rec["AQI"] ? rec["AQI"][0] : "N/A"}` : null;
        })
        .filter(Boolean)
        .join("; ");

      const ld19 = AQ.byLD[`${ci.c}|2019`];
      const ld20 = AQ.byLD[`${ci.c}|2020`];
      let ldText = "Lockdown data: N/A";
      if (ld19 && ld20) {
        const p19 = ld19["PM2.5"]?.[0], p20 = ld20["PM2.5"]?.[0];
        const a19 = ld19["AQI"]?.[0], a20 = ld20["AQI"]?.[0];
        ldText = `Lockdown (25 Mar-31 May): 2019 PM2.5=${p19 ?? "N/A"}, AQI=${a19 ?? "N/A"} vs 2020 PM2.5=${p20 ?? "N/A"}, AQI=${a20 ?? "N/A"}`;
      }

      const aqiCounts = AQ.aqiDist[ci.c] || [];
      const aqiText = AQ.meta.buckets.map((b, i) => `${b}:${aqiCounts[i] || 0}`).join(", ");

      chunks.push(
        `CITY [${ci.c}, ${ci.dist} District, ${ci.st}, ${ci.lat}°N ${ci.lon}°E]:\n` +
        `- Overall Means: ${polSummary}\n` +
        `- Seasonal Means: ${seasonSummary}\n` +
        `- Yearly Trends: ${yearSummary}\n` +
        `- ${ldText}\n` +
        `- AQI Day Buckets: ${aqiText}`
      );
    });

    // 3. Identify mentioned pollutants (default PM2.5 & AQI) & rankings
    const matchedPols = AQ.meta.pollutants.filter((p) => q.includes(p.id.toLowerCase()) || q.includes(p.label.toLowerCase()));
    const polsToRank = matchedPols.length ? matchedPols : [AQ.meta.pollutants[0], AQ.meta.pollutants[6]];

    // Check if a specific season is mentioned
    const seasonMap = [
      { id: 1, keys: ["winter", "dec", "jan", "feb"] },
      { id: 2, keys: ["summer", "mar", "apr", "may"] },
      { id: 3, keys: ["monsoon", "jun", "jul", "aug", "sep", "rain"] },
      { id: 4, keys: ["post-monsoon", "post monsoon", "oct", "nov", "autumn"] },
    ];
    const matchedSeason = seasonMap.find((sm) => sm.keys.some((k) => q.includes(k)));

    polsToRank.slice(0, 2).forEach((pm) => {
      const ranked = AQ.cities
        .map((c) => {
          const rec = matchedSeason ? AQ.byCS[`${c.c}|${matchedSeason.id}`] : AQ.byC[c.c];
          return rec && rec[pm.id] ? { c: c.c, v: rec[pm.id][0] } : null;
        })
        .filter(Boolean)
        .sort((a, b) => b.v - a.v);

      if (ranked.length) {
        const scope = matchedSeason ? `Season ${matchedSeason.keys[0]}` : "Overall (2015-2020)";
        const top5 = ranked.slice(0, 5).map((x) => `${x.c}:${x.v}`).join(", ");
        const bot5 = ranked.slice(-5).reverse().map((x) => `${x.c}:${x.v}`).join(", ");
        chunks.push(`RANKING [${pm.id} ${pm.unit}, ${scope}]: Highest=[${top5}] | Cleanest=[${bot5}]`);
      }
    });

    // 4. Lockdown summary if mentioned
    if (q.includes("lockdown") || q.includes("covid") || q.includes("2020") || q.includes("2019")) {
      const ldRows = AQ.cities
        .map((c) => {
          const r19 = AQ.byLD[`${c.c}|2019`]?.["PM2.5"]?.[0];
          const r20 = AQ.byLD[`${c.c}|2020`]?.["PM2.5"]?.[0];
          if (r19 == null || r20 == null) return null;
          const pct = ((r20 - r19) / r19) * 100;
          return { c: c.c, r19, r20, pct };
        })
        .filter(Boolean)
        .sort((a, b) => a.pct - b.pct);
      const drops = ldRows.slice(0, 5).map((x) => `${x.c}:${x.r19}->${x.r20}(${x.pct.toFixed(1)}%)`).join(", ");
      const rises = ldRows.slice(-3).reverse().map((x) => `${x.c}:${x.r19}->${x.r20}(${x.pct >= 0 ? "+" : ""}${x.pct.toFixed(1)}%)`).join(", ");
      chunks.push(`LOCKDOWN 2020 vs 2019 (PM2.5 µg/m³, 25 Mar-31 May): Biggest drops=[${drops}] | Smallest/increases=[${rises}]`);
    }

    // 5. State metadata if mentioned
    const stateMatches = GEO.states.filter((s) => q.includes(s.n.toLowerCase()));
    if (stateMatches.length) {
      stateMatches.slice(0, 3).forEach((s) => {
        chunks.push(`STATE [${s.n}]: pop2011=${s.p ?? "N/A"}, area_km2=${s.a ?? "N/A"}`);
      });
    }

    return chunks.join("\n\n");
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  function formatReply(text) {
    return escapeHtml(text)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/\n/g, "<br>");
  }

  function extractActions(query, reply) {
    const text = `${query} ${reply}`.toLowerCase();
    const actions = [];

    const cities = AQ.cities.filter((c) => text.includes(c.c.toLowerCase())).map((c) => c.c);
    const pol = AQ.meta.pollutants.find((p) => text.includes(p.id.toLowerCase()) || text.includes(p.label.toLowerCase()));
    const seasonMap = [
      { id: 1, name: "Winter", keys: ["winter"] },
      { id: 2, name: "Summer", keys: ["summer"] },
      { id: 3, name: "Monsoon", keys: ["monsoon"] },
      { id: 4, name: "Post-monsoon", keys: ["post-monsoon", "post monsoon"] },
    ];
    const season = seasonMap.find((s) => s.keys.some((k) => text.includes(k)));
    const isLockdown = text.includes("lockdown");

    if (cities.length >= 2) {
      actions.push({
        label: `Compare ${cities[0]} vs ${cities[1]}`,
        opts: { sel: cities[0], cmpCity: cities[1], ...(pol ? { pollutant: pol.id } : {}) },
      });
    } else if (cities.length === 1) {
      actions.push({
        label: `View ${cities[0]} on Map`,
        opts: { sel: cities[0], cmpCity: "", ...(pol ? { pollutant: pol.id } : {}), ...(season ? { mode: "explore", season: season.id } : {}) },
      });
    }
    if (isLockdown) {
      actions.push({
        label: "Open Lockdown 2020",
        opts: { mode: "lockdown", ...(pol ? { pollutant: pol.id } : {}) },
      });
    } else if (season) {
      actions.push({
        label: `Switch to ${season.name}`,
        opts: { mode: "explore", season: season.id },
      });
    }
    if (pol) {
      actions.push({
        label: `Show ${pol.label}`,
        opts: { pollutant: pol.id },
      });
    }
    return actions.slice(0, 3);
  }

  function addMessage(role, text, contextText = "", actions = []) {
    const box = $("chatMsgs");
    const div = document.createElement("div");
    div.className = `chat-msg ${role}`;
    let html = `<div class="chat-bubble">${formatReply(text)}</div>`;
    if (actions.length && role === "assistant") {
      html += `<div class="chat-actions">${actions.map((a, i) => `<button class="chat-action-btn" type="button" data-idx="${i}">↗ ${escapeHtml(a.label)}</button>`).join("")}</div>`;
    }
    if (contextText && role === "assistant") {
      html += `<details class="chat-rag"><summary>Verified project data used</summary><pre>${escapeHtml(contextText)}</pre></details>`;
    }
    div.innerHTML = html;
    div.querySelectorAll(".chat-action-btn").forEach((btn) => {
      btn.onclick = () => {
        const act = actions[+btn.dataset.idx];
        if (act && window.AQ_DASHBOARD) window.AQ_DASHBOARD.apply(act.opts);
      };
    });
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  async function handleSend() {
    if (chatState.busy) return;
    const inp = $("chatInput");
    const query = inp.value.trim();
    if (!query) return;
    inp.value = "";

    addMessage("user", query);
    const context = retrieveContext(query);

    const useProxy = isHosted && !chatState.apiKey;
    if (!chatState.apiKey && !useProxy) {
      addMessage(
        "assistant",
        "No Groq API key is set for local `file://` mode. Click **API Key** above to paste your Groq key (`gsk_...`), or deploy to Netlify with `GROQ_API_KEY` in Environment Variables.\n\nMeanwhile, here is the exact verified project data retrieved for your question:",
        context,
        extractActions(query, context)
      );
      return;
    }

    chatState.busy = true;
    $("chatSend").disabled = true;
    const typing = document.createElement("div");
    typing.className = "chat-msg assistant typing";
    typing.innerHTML = `<div class="chat-bubble">Querying Groq with verified project data...</div>`;
    $("chatMsgs").appendChild(typing);
    $("chatMsgs").scrollTop = $("chatMsgs").scrollHeight;

    const systemPrompt =
      "You are a strictly data-grounded assistant for the India Air Quality Atlas (CPCB 2015-2020 dataset, 26 cities, 29,531 daily readings). " +
      "RULES:\n" +
      "1. Answer ONLY using the RETRIEVED PROJECT DATA provided below.\n" +
      "2. Do NOT hallucinate, guess, extrapolate, or use outside knowledge about cities, policies, or numbers not present in the retrieved data.\n" +
      "3. Cite exact numbers and units from the retrieved data.\n" +
      "4. If the retrieved data does not contain enough information to answer the question, explicitly say: 'That information is not available in the project dataset.'\n\n" +
      "RETRIEVED PROJECT DATA:\n" + context;

    try {
      const messages = [
        { role: "system", content: systemPrompt },
        ...chatState.history.slice(-6),
        { role: "user", content: query },
      ];
      const endpoint = useProxy ? PROXY_URL : GROQ_URL;
      const headers = { "Content-Type": "application/json" };
      if (!useProxy) headers.Authorization = `Bearer ${chatState.apiKey}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: chatState.model,
          messages,
          temperature: 0.0,
          max_tokens: 512,
        }),
      });
      const data = await res.json();
      typing.remove();
      if (!res.ok) {
        const errMsg = data?.error?.message || `HTTP ${res.status}`;
        addMessage("assistant", `Groq API error: ${errMsg}`, context);
      } else {
        const reply = data.choices?.[0]?.message?.content?.trim() || "No response received.";
        chatState.history.push({ role: "user", content: query }, { role: "assistant", content: reply });
        addMessage("assistant", reply, context, extractActions(query, reply));
      }
    } catch (err) {
      typing.remove();
      addMessage("assistant", `Network error calling Groq API: ${err.message}`, context);
    } finally {
      chatState.busy = false;
      $("chatSend").disabled = false;
    }
  }

  function init() {
    const fab = $("chatFab");
    const drawer = $("chatDrawer");
    const keyPanel = $("chatKeyPanel");
    if (!fab || !drawer) return;

    const updateKeyBadge = () => {
      if (chatState.apiKey) {
        $("chatKeyStatus").textContent = "Groq Key: Custom";
        $("chatKeyStatus").className = "key-badge ok";
      } else if (isHosted) {
        $("chatKeyStatus").textContent = "Groq: Netlify Env";
        $("chatKeyStatus").className = "key-badge ok";
      } else {
        $("chatKeyStatus").textContent = "Groq Key: Not set";
        $("chatKeyStatus").className = "key-badge";
      }
      $("groqKeyInput").value = chatState.apiKey;
      $("groqModelSel").value = chatState.model;
    };
    updateKeyBadge();

    const toggleDrawer = () => {
      chatState.open = !chatState.open;
      drawer.classList.toggle("open", chatState.open);
      fab.setAttribute("aria-expanded", chatState.open);
      if ($("btnChatTop")) $("btnChatTop").setAttribute("aria-expanded", chatState.open);
      if (chatState.open) $("chatInput").focus();
    };
    fab.addEventListener("click", toggleDrawer);
    if ($("btnChatTop")) $("btnChatTop").addEventListener("click", toggleDrawer);
    $("chatClose").addEventListener("click", () => {
      chatState.open = false;
      drawer.classList.remove("open");
      fab.setAttribute("aria-expanded", "false");
      if ($("btnChatTop")) $("btnChatTop").setAttribute("aria-expanded", "false");
    });
    $("chatKeyToggle").onclick = () => {
      keyPanel.hidden = !keyPanel.hidden;
    };
    $("saveGroqKey").onclick = () => {
      chatState.apiKey = $("groqKeyInput").value.trim();
      chatState.model = $("groqModelSel").value;
      try {
        if (chatState.apiKey) localStorage.setItem("aq_groq_key", chatState.apiKey);
        else localStorage.removeItem("aq_groq_key");
        localStorage.setItem("aq_groq_model", chatState.model);
      } catch {}
      updateKeyBadge();
      keyPanel.hidden = true;
    };
    $("clearGroqKey").onclick = () => {
      chatState.apiKey = "";
      $("groqKeyInput").value = "";
      try { localStorage.removeItem("aq_groq_key"); } catch {}
      updateKeyBadge();
    };

    $("chatSend").onclick = handleSend;
    $("chatInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    });

    document.querySelectorAll(".chat-chip").forEach((b) => {
      b.onclick = () => {
        $("chatInput").value = b.textContent;
        handleSend();
      };
    });

    addMessage(
      "assistant",
      "Ask me anything about the **26 CPCB cities**, **seasons**, **2015–2020 trends**, or **Lockdown 2020** impact. Every answer is strictly grounded in your project's Excel dataset."
    );
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
