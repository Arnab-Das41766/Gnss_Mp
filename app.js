(() => {
  const GEO = window.INDIA_GEO;
  const AQ = window.AQ_DATA;
  const $ = (id) => document.getElementById(id);

  const cityMap = Object.fromEntries(AQ.cities.map((c) => [c.c, c]));
  const monthsShort = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const bucketColors = ["#2a9d8f", "#7ec850", "#e9b42c", "#e77c2b", "#c83a2e", "#6e1b2b"];

  const st = {
    mode: "explore", // 'explore' | 'compare' | 'lockdown'
    pollutant: "PM2.5",
    season: 1, // 0 = All, 1..4 = Winter..Post-monsoon
    year: "all", // 'all' | 2015..2020
    cmpA: 1,
    cmpB: 3,
    type: "bubble", // 'bubble' | 'glow' | 'ring'
    sel: "Delhi",
    cmpCity: "",
    tab: "seasonal", // 'seasonal' | 'trend' | 'monthly' | 'aqi'
    sort: "desc",
    search: "",
    showChoro: true,
    showLabels: true,
    showGrid: true,
    showBorders: true,
    zoom: 1,
    panX: 0,
    panY: 0,
    timer: null,
  };

  function getPollMeta(pid = st.pollutant) {
    return AQ.meta.pollutants.find((p) => p.id === pid) || AQ.meta.pollutants[0];
  }

  function colorFor(val, pid = st.pollutant) {
    const b = getPollMeta(pid).breaks;
    if (val <= b[0]) return "var(--c1)";
    if (val <= b[1]) return "var(--c2)";
    if (val <= b[2]) return "var(--c3)";
    if (val <= b[3]) return "var(--c4)";
    return "var(--c5)";
  }

  function project(lat, lon) {
    const p = GEO.proj;
    const x = p.pad + ((lon - p.lonMin) / (p.lonMax - p.lonMin)) * (p.w - 2 * p.pad);
    const y = p.pad + ((p.latMax - lat) / (p.latMax - p.latMin)) * (p.h - 2 * p.pad);
    return [x, y];
  }

  // Lookup value for a city given (year, season, pollutant) or lockdown tag ('2019'|'2020')
  function getVal(city, opts = {}) {
    const pol = opts.pollutant || st.pollutant;
    let rec = null;
    if (opts.lockdown) {
      rec = AQ.byLD[`${city}|${opts.lockdown}`];
    } else {
      const yr = opts.year !== undefined ? opts.year : st.year;
      const s = opts.season !== undefined ? opts.season : st.season;
      if (yr === "all" && s === 0) rec = AQ.byC[city];
      else if (yr === "all") rec = AQ.byCS[`${city}|${s}`];
      else if (s === 0) rec = AQ.byCY[`${city}|${yr}`];
      else rec = AQ.byCYS[`${city}|${yr}|${s}`];
    }
    if (!rec || !rec[pol]) return null;
    return { v: rec[pol][0], n: rec[pol][1] };
  }

  function seasonName(id) {
    if (id === 0) return "All Seasons";
    const f = AQ.meta.seasons.find((s) => s.id === id);
    return f ? f.name : "";
  }

  function showTip(ev, html) {
    const t = $("tip");
    t.style.display = "block";
    t.innerHTML = html;
    t.style.left = Math.min(ev.clientX + 14, window.innerWidth - 250) + "px";
    t.style.top = Math.min(ev.clientY + 14, window.innerHeight - 90) + "px";
  }
  function hideTip() {
    $("tip").style.display = "none";
  }

  // Map Builder
  function createMap(svgEl, wrapEl) {
    const p = GEO.proj;
    svgEl.setAttribute("viewBox", `0 0 ${p.w} ${p.h}`);

    let h = `<g class="vp">`;
    // Graticule
    h += `<g class="grid-layer">`;
    for (let lo = 70; lo <= 95; lo += 5) {
      const [x] = project(p.latMin, lo);
      h += `<line x1="${x}" x2="${x}" y1="${p.pad}" y2="${p.h - p.pad}" stroke="var(--line)" stroke-dasharray="3,3" stroke-width="0.8"/>`;
      h += `<text x="${x}" y="${p.h - 4}" font-size="9.5" fill="var(--mute)" text-anchor="middle">${lo}°E</text>`;
    }
    for (let la = 10; la <= 35; la += 5) {
      const [, y] = project(la, p.lonMin);
      h += `<line y1="${y}" y2="${y}" x1="${p.pad}" x2="${p.w - p.pad}" stroke="var(--line)" stroke-dasharray="3,3" stroke-width="0.8"/>`;
      h += `<text x="${p.pad + 2}" y="${y - 3}" font-size="9.5" fill="var(--mute)">${la}°N</text>`;
    }
    h += `</g>`;

    // India States & Borders
    h += `<g class="states-layer">`;
    for (const s of GEO.states) {
      h += `<path class="state" data-state="${s.n}" data-pop="${s.p || ""}" data-area="${s.a || ""}" d="${s.d}" tabindex="0"/>`;
    }
    h += `</g>`;

    // City Dots & Labels
    h += `<g class="cities-layer">`;
    for (const c of AQ.cities) {
      const [cx, cy] = project(c.lat, c.lon);
      h += `<circle class="city-dot" data-c="${c.c}" tabindex="0" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="10"/>`;
    }
    for (const c of AQ.cities) {
      const [cx, cy] = project(c.lat, c.lon);
      h += `<text class="lb" data-l="${c.c}" x="${(cx + 10).toFixed(1)}" y="${(cy + 3.5).toFixed(1)}" font-size="10.5" font-weight="600" fill="var(--ink)" opacity="0">${c.c}</text>`;
    }
    h += `</g>`;
    h += `</g>`; // end vp

    // Fixed Cartographic North Arrow + Scale Bar
    h += `<g class="carto" pointer-events="none">
      <g transform="translate(${p.w - 38}, 30)">
        <polygon points="0,-14 6,6 0,2 -6,6" fill="var(--ink)" opacity="0.85"/>
        <text x="0" y="-17" font-size="9.5" font-weight="700" fill="var(--ink)" text-anchor="middle">N</text>
      </g>
      <g transform="translate(${p.pad + 8}, ${p.h - 24})">
        <line x1="0" y1="0" x2="72" y2="0" stroke="var(--ink)" stroke-width="1.5"/>
        <line x1="0" y1="-3" x2="0" y2="3" stroke="var(--ink)" stroke-width="1.5"/>
        <line x1="36" y1="-2" x2="36" y2="2" stroke="var(--ink)" stroke-width="1.2"/>
        <line x1="72" y1="-3" x2="72" y2="3" stroke="var(--ink)" stroke-width="1.5"/>
        <text x="0" y="-5" font-size="8.5" fill="var(--mute)">0</text>
        <text x="36" y="-5" font-size="8.5" fill="var(--mute)" text-anchor="middle">250</text>
        <text x="72" y="-5" font-size="8.5" fill="var(--mute)" text-anchor="middle">500 km</text>
      </g>
    </g>`;

    svgEl.innerHTML = h;

    // State hover/click
    svgEl.querySelectorAll("path.state").forEach((el) => {
      el.addEventListener("mousemove", (ev) => {
        const pop = el.dataset.pop ? Number(el.dataset.pop).toLocaleString() : "N/A";
        const area = el.dataset.area ? Number(el.dataset.area).toLocaleString() + " km²" : "N/A";
        const sMean = el.dataset.mean ? `<br>State mean: <b>${el.dataset.mean}</b>` : "";
        showTip(ev, `<b>${el.dataset.state}</b>${sMean}<br>Pop (2011): ${pop}<br>Area: ${area}`);
      });
      el.addEventListener("mouseleave", hideTip);
      el.addEventListener("click", () => {
        const sName = el.dataset.state.toLowerCase();
        const match = AQ.cities.find((c) => c.st.toLowerCase() === sName || (sName === "nct of delhi" && c.c === "Delhi"));
        if (match) {
          st.sel = match.c;
          render();
        }
      });
    });

    // City hover/click
    svgEl.querySelectorAll("circle.city-dot").forEach((el) => {
      const c = el.dataset.c;
      el.addEventListener("mousemove", (ev) => {
        ev.stopPropagation();
        const r = svgEl._getVal ? svgEl._getVal(c) : null;
        const meta = getPollMeta();
        if (!r) {
          showTip(ev, `<b>${c}</b>, ${cityMap[c].st}<br>No ${meta.label} readings`);
          return;
        }
        showTip(ev, `<b>${c}</b>, ${cityMap[c].st}<br>${meta.label}: <b>${r.v.toFixed(1)}</b> ${meta.unit}<br>${r.n} daily readings`);
      });
      el.addEventListener("mouseleave", hideTip);
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        st.sel = c;
        render();
      });
      el.addEventListener("keydown", (k) => {
        if (k.key === "Enter" || k.key === " ") {
          k.preventDefault();
          st.sel = c;
          render();
        }
      });
    });

    // Pan & Wheel Zoom
    let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    wrapEl.addEventListener("mousedown", (e) => {
      if (e.target.closest("circle")) return;
      dragging = true;
      sx = e.clientX;
      sy = e.clientY;
      ox = st.panX;
      oy = st.panY;
    });
    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      st.panX = ox + (e.clientX - sx);
      st.panY = oy + (e.clientY - sy);
      applyTransformAll();
    });
    window.addEventListener("mouseup", () => { dragging = false; });
    wrapEl.addEventListener("wheel", (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      st.zoom = Math.max(1, Math.min(5, st.zoom * factor));
      if (st.zoom === 1) { st.panX = 0; st.panY = 0; }
      applyTransformAll();
    }, { passive: false });

    return {
      svg: svgEl,
      update(valFn) {
        svgEl._getVal = valFn;
        svgEl.setAttribute("class", `map-svg m-${st.type}`);
        svgEl.querySelector(".grid-layer").style.display = st.showGrid ? "" : "none";
        const meta = getPollMeta();
        // Compute state means for choropleth
        const stateVals = {};
        AQ.cities.forEach((ci) => {
          const r = valFn(ci.c);
          if (!r) return;
          const stKey = ci.c === "Hyderabad" ? "telangana" : ci.st.toLowerCase();
          (stateVals[stKey] = stateVals[stKey] || []).push(r.v);
          if (ci.c === "Delhi") (stateVals["nct of delhi"] = stateVals["nct of delhi"] || []).push(r.v);
        });

        svgEl.querySelectorAll("path.state").forEach((pEl) => {
          pEl.style.strokeOpacity = st.showBorders ? 1 : 0;
          const selState = cityMap[st.sel]?.st.toLowerCase();
          const stName = pEl.dataset.state.toLowerCase();
          const arr = stateVals[stName];
          if (st.showChoro && arr && arr.length) {
            const meanV = arr.reduce((a, b) => a + b, 0) / arr.length;
            pEl.style.fill = colorFor(meanV);
            pEl.style.fillOpacity = "0.28";
            pEl.dataset.mean = `${meanV.toFixed(1)} ${meta.unit}`;
          } else {
            pEl.style.fill = "";
            pEl.style.fillOpacity = "";
            pEl.dataset.mean = "";
          }
          pEl.classList.toggle("active-state", stName === selState || (stName === "nct of delhi" && st.sel === "Delhi") || (stName === "telangana" && st.sel === "Hyderabad"));
        });
        const vals = AQ.cities.map((c) => [c.c, valFn(c.c)]).filter((x) => x[1] !== null);
        const top5 = vals.slice().sort((a, b) => b[1].v - a[1].v).slice(0, 5).map((x) => x[0]);
        const q = st.search.trim().toLowerCase();

        svgEl.querySelectorAll("circle.city-dot").forEach((el) => {
          const c = el.dataset.c;
          const r = valFn(c);
          if (!r) {
            el.style.opacity = 0;
            el.style.transform = "scale(0.1)";
            return;
          }
          const norm = Math.min(1.3, r.v / meta.max);
          const rad = (4 + Math.sqrt(norm) * 12) * (st.type === "glow" ? 1.75 : 1);
          el.style.opacity = 1;
          el.style.transform = `scale(${(rad / 10).toFixed(3)})`;
          el.style.fill = colorFor(r.v);
          el.style.stroke = colorFor(r.v);
          el.classList.toggle("sel", c === st.sel);
          const matchesSearch = !q || c.toLowerCase().includes(q) || cityMap[c].st.toLowerCase().includes(q);
          el.classList.toggle("dim", !matchesSearch);
        });

        svgEl.querySelectorAll("text.lb").forEach((t) => {
          const c = t.dataset.l;
          const hasV = valFn(c) !== null;
          const show = st.showLabels && hasV && (c === st.sel || top5.includes(c) || st.zoom >= 1.6);
          t.style.opacity = show ? 1 : 0;
        });
      },
    };
  }

  const maps = [createMap($("mA"), $("wrapA")), createMap($("mB"), $("wrapB"))];

  function applyTransformAll() {
    const p = GEO.proj;
    const cx = p.w / 2, cy = p.h / 2;
    const tx = `translate(${cx + st.panX} ${cy + st.panY}) scale(${st.zoom}) translate(${-cx} ${-cy})`;
    maps.forEach((m) => {
      const vp = m.svg.querySelector(".vp");
      if (vp) vp.setAttribute("transform", tx);
    });
    maps.forEach((m) => m.svg._lastFn && m.update(m.svg._lastFn));
  }

  function stopPlay() {
    if (st.timer) {
      clearInterval(st.timer);
      st.timer = null;
      $("play").textContent = "Play seasons";
      $("play").setAttribute("aria-pressed", "false");
    }
  }

  function buildControls() {
    // Modes
    const modeOpts = [
      ["explore", "Seasonal Explorer"],
      ["compare", "Side-by-Side Compare"],
      ["lockdown", "Lockdown 2020 vs 2019"],
    ];
    $("modes").innerHTML = modeOpts.map(([k, l]) => `<button type="button" aria-pressed="${st.mode === k}" data-m="${k}">${l}</button>`).join("");
    $("modes").querySelectorAll("button").forEach((b) => {
      b.onclick = () => {
        stopPlay();
        st.mode = b.dataset.m;
        render();
      };
    });

    // Pollutants
    $("pollutants").innerHTML = AQ.meta.pollutants
      .map((p) => `<button type="button" aria-pressed="${st.pollutant === p.id}" data-p="${p.id}">${p.label}</button>`)
      .join("");
    $("pollutants").querySelectorAll("button").forEach((b) => {
      b.onclick = () => { st.pollutant = b.dataset.p; render(); };
    });

    // Seasons
    const sList = [{ id: 0, name: "All" }, ...AQ.meta.seasons];
    $("seasons").innerHTML = sList
      .map((s) => `<button type="button" aria-pressed="${st.season === s.id}" data-s="${s.id}">${s.name}</button>`)
      .join("");
    $("seasons").querySelectorAll("button").forEach((b) => {
      b.onclick = () => { stopPlay(); st.season = +b.dataset.s; render(); };
    });

    // Year dropdown
    const years = [["all", "All Years (2015–20)"], ...AQ.meta.years.map((y) => [String(y), String(y)])];
    $("yearSel").innerHTML = years.map(([v, l]) => `<option value="${v}" ${String(st.year) === v ? "selected" : ""}>${l}</option>`).join("");

    // Compare dropdowns
    const sOpts = AQ.meta.seasons.map((s) => `<option value="${s.id}">${s.name} (${s.months})</option>`).join("");
    if (!$("cmpA").innerHTML) {
      $("cmpA").innerHTML = sOpts;
      $("cmpB").innerHTML = sOpts;
    }
    $("cmpA").value = String(st.cmpA);
    $("cmpB").value = String(st.cmpB);

    // Map style
    $("types").innerHTML = [["bubble", "Bubbles"], ["glow", "Heat Glow"], ["ring", "Rings"]]
      .map(([k, l]) => `<button type="button" aria-pressed="${st.type === k}" data-t="${k}">${l}</button>`)
      .join("");
    $("types").querySelectorAll("button").forEach((b) => {
      b.onclick = () => { st.type = b.dataset.t; render(); };
    });

    // Visibility of mode-specific controls
    $("seasonGroup").hidden = st.mode !== "explore";
    $("yearGroup").hidden = st.mode !== "explore";
    $("play").hidden = st.mode !== "explore";
    $("cmpGroup").hidden = st.mode !== "compare";

    $("togChoro").setAttribute("aria-pressed", st.showChoro);
    $("togLabels").setAttribute("aria-pressed", st.showLabels);
    $("togGrid").setAttribute("aria-pressed", st.showGrid);
    $("togBorders").setAttribute("aria-pressed", st.showBorders);

    // City comparison dropdown
    if (!$("cityCmpSel").innerHTML) {
      $("cityCmpSel").innerHTML = `<option value="">None</option>` + AQ.cities.map((c) => `<option value="${c.c}">${c.c}</option>`).join("");
    }
    $("cityCmpSel").value = st.cmpCity;
  }

  function renderDeepDive() {
    const c = st.sel;
    const c2 = st.cmpCity && st.cmpCity !== c ? st.cmpCity : "";
    const info = cityMap[c];
    const meta = getPollMeta();
    $("ch").textContent = c2 ? `${c} vs ${c2}` : `${c}`;
    $("cmeta").textContent = `${info.dist} District, ${info.st} · ${info.lat.toFixed(2)}°N, ${info.lon.toFixed(2)}°E`;

    $("detailTabs").querySelectorAll("button").forEach((b) => {
      b.setAttribute("aria-selected", b.dataset.tab === st.tab);
    });

    const body = $("tabBody");
    const note = $("note");
    const cmpLegend = c2
      ? `<div style="display:flex;gap:14px;font-size:11.5px;color:var(--mute);margin-bottom:4px"><span><b style="color:var(--ink)">■</b> ${c}</span><span><b style="color:var(--accent)">■</b> ${c2} (compare)</span></div>`
      : "";

    if (st.tab === "seasonal") {
      const H = 148;
      const vals1 = AQ.meta.seasons.map((s) => getVal(c, { season: s.id, year: st.year })?.v || 0);
      const vals2 = c2 ? AQ.meta.seasons.map((s) => getVal(c2, { season: s.id, year: st.year })?.v || 0) : [];
      const maxV = Math.max(meta.max, ...vals1, ...vals2) * 1.08;
      const refs = meta.limits
        .map((lim, i) => `<div class="ref" style="bottom:${(lim / maxV) * H + 22}px"><span>${lim} ${i === 0 ? "annual" : "24h"}</span></div>`)
        .join("");
      const bars = AQ.meta.seasons
        .map((s) => {
          const r1 = getVal(c, { season: s.id, year: st.year });
          const r2 = c2 ? getVal(c2, { season: s.id, year: st.year }) : null;
          if (!r1 && !r2) return `<div class="sb"><em>–</em><small>${s.name}</small></div>`;
          const op = st.mode === "explore" && (st.season === 0 || st.season === s.id) ? 1 : 0.6;
          if (!c2) {
            const bh = Math.max(4, (r1.v / maxV) * H);
            return `<div class="sb"><em>${r1.v.toFixed(1)}</em><div class="b" style="height:${bh}px;background:${colorFor(r1.v)};opacity:${op}"></div><small>${s.name}</small></div>`;
          }
          const bh1 = r1 ? Math.max(4, (r1.v / maxV) * H) : 0;
          const bh2 = r2 ? Math.max(4, (r2.v / maxV) * H) : 0;
          return `<div class="sb"><em>${r1 ? r1.v.toFixed(0) : "–"} / ${r2 ? r2.v.toFixed(0) : "–"}</em><div style="display:flex;gap:3px;align-items:flex-end;width:100%;justify-content:center"><div class="b" style="max-width:24px;height:${bh1}px;background:${r1 ? colorFor(r1.v) : "transparent"};opacity:${op}"></div><div class="b" style="max-width:24px;height:${bh2}px;background:var(--accent);opacity:${op}"></div></div><small>${s.name}</small></div>`;
        })
        .join("");
      body.innerHTML = `${cmpLegend}<div class="sbars">${refs}${bars}</div>`;

      const w = getVal(c, { season: 1, year: st.year });
      const m = getVal(c, { season: 3, year: st.year });
      if (w && m && m.v > 0) {
        const ratio = (w.v / m.v).toFixed(1);
        note.textContent = `In ${c}, Winter ${meta.label} is ${ratio}× the Monsoon level (${w.v.toFixed(1)} vs ${m.v.toFixed(1)} ${meta.unit}).`;
      } else {
        note.textContent = `Insufficient Winter & Monsoon readings in ${c} for ${st.year === "all" ? "2015–2020" : st.year}.`;
      }
    } else if (st.tab === "trend") {
      const pts = AQ.meta.years.map((y) => ({ y, r: getVal(c, { year: y, season: st.mode === "explore" ? st.season : 0 }) })).filter((x) => x.r);
      const pts2 = c2 ? AQ.meta.years.map((y) => ({ y, r: getVal(c2, { year: y, season: st.mode === "explore" ? st.season : 0 }) })).filter((x) => x.r) : [];
      if (pts.length < 2) {
        body.innerHTML = `<div class="chart-box" style="display:flex;align-items:center;justify-content:center;color:var(--mute)">Not enough yearly data for ${c}</div>`;
        note.textContent = "Try switching to All Seasons or another city.";
        return;
      }
      const W = 380, H = 165, padL = 36, padR = 16, padT = 16, padB = 26;
      const allYears = AQ.meta.years;
      const maxY = Math.max(...pts.map((p) => p.r.v), ...pts2.map((p) => p.r.v), meta.limits[1] || 0) * 1.15;
      const xForY = (yr) => padL + (allYears.indexOf(yr) / (allYears.length - 1)) * (W - padL - padR);
      const yFor = (v) => padT + (1 - v / maxY) * (H - padT - padB);

      let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto">`;
      meta.limits.forEach((lim) => {
        const ly = yFor(lim);
        svg += `<line x1="${padL}" x2="${W - padR}" y1="${ly}" y2="${ly}" stroke="var(--mute)" stroke-dasharray="3,3" stroke-width="0.9"/>`;
        svg += `<text x="${padL - 4}" y="${ly + 3}" font-size="9" fill="var(--mute)" text-anchor="end">${lim}</text>`;
      });
      if (pts2.length >= 2) {
        const poly2 = pts2.map((p) => `${xForY(p.y).toFixed(1)},${yFor(p.r.v).toFixed(1)}`).join(" ");
        svg += `<polyline fill="none" stroke="var(--c3)" stroke-dasharray="5,3" stroke-width="2.2" points="${poly2}"/>`;
        pts2.forEach((p) => {
          svg += `<circle cx="${xForY(p.y)}" cy="${yFor(p.r.v)}" r="3.5" fill="var(--c3)" stroke="var(--bg-solid)" stroke-width="1.2"/>`;
        });
      }
      const poly = pts.map((p) => `${xForY(p.y).toFixed(1)},${yFor(p.r.v).toFixed(1)}`).join(" ");
      svg += `<polyline fill="none" stroke="var(--accent)" stroke-width="2.5" points="${poly}"/>`;
      pts.forEach((p) => {
        const x = xForY(p.y), y = yFor(p.r.v);
        svg += `<circle cx="${x}" cy="${y}" r="4.5" fill="${colorFor(p.r.v)}" stroke="var(--bg-solid)" stroke-width="1.5"/>`;
        svg += `<text x="${x}" y="${y - 8}" font-size="9.5" font-weight="600" fill="var(--ink)" text-anchor="middle">${p.r.v.toFixed(0)}</text>`;
      });
      allYears.forEach((yr) => {
        svg += `<text x="${xForY(yr)}" y="${H - 6}" font-size="10" fill="var(--mute)" text-anchor="middle">${yr}</text>`;
      });
      svg += `</svg>`;
      const trendLeg = c2 ? `<div style="display:flex;gap:14px;font-size:11.5px;color:var(--mute);margin-bottom:4px"><span><b style="color:var(--accent)">—</b> ${c}</span><span><b style="color:var(--c3)">---</b> ${c2}</span></div>` : "";
      body.innerHTML = `${trendLeg}<div class="chart-box">${svg}</div>`;
      const delta = pts[pts.length - 1].r.v - pts[0].r.v;
      note.textContent = `${c} ${meta.label} moved from ${pts[0].r.v.toFixed(1)} (${pts[0].y}) to ${pts[pts.length - 1].r.v.toFixed(1)} (${pts[pts.length - 1].y}) — a ${delta >= 0 ? "+" : ""}${delta.toFixed(1)} ${meta.unit} change.`;
    } else if (st.tab === "monthly") {
      const mVals = monthsShort.map((m, idx) => {
        const rec1 = AQ.byCM[`${c}|${idx + 1}`];
        const rec2 = c2 ? AQ.byCM[`${c2}|${idx + 1}`] : null;
        return {
          m,
          v: rec1 && rec1[st.pollutant] ? rec1[st.pollutant][0] : null,
          v2: rec2 && rec2[st.pollutant] ? rec2[st.pollutant][0] : null,
        };
      });
      const valid = mVals.filter((x) => x.v !== null);
      const maxV = Math.max(meta.limits[1] || 10, ...valid.map((x) => x.v), ...mVals.map((x) => x.v2 || 0)) * 1.12;
      const H = 140;
      const bars = mVals
        .map((x) => {
          if (x.v === null && x.v2 === null) return `<div class="sb"><em>–</em><small>${x.m}</small></div>`;
          if (!c2) {
            const bh = Math.max(3, (x.v / maxV) * H);
            return `<div class="sb"><em>${x.v.toFixed(0)}</em><div class="b" style="height:${bh}px;background:${colorFor(x.v)}"></div><small>${x.m}</small></div>`;
          }
          const bh1 = x.v !== null ? Math.max(3, (x.v / maxV) * H) : 0;
          const bh2 = x.v2 !== null ? Math.max(3, (x.v2 / maxV) * H) : 0;
          return `<div class="sb"><em style="font-size:10px">${x.v !== null ? x.v.toFixed(0) : "–"}</em><div style="display:flex;gap:1px;align-items:flex-end;width:100%;justify-content:center"><div class="b" style="max-width:10px;height:${bh1}px;background:${x.v !== null ? colorFor(x.v) : "transparent"}"></div><div class="b" style="max-width:10px;height:${bh2}px;background:var(--accent)"></div></div><small>${x.m}</small></div>`;
        })
        .join("");
      body.innerHTML = `${cmpLegend}<div class="sbars" style="gap:4px">${bars}</div>`;
      const peak = valid.slice().sort((a, b) => b.v - a.v)[0];
      const low = valid.slice().sort((a, b) => a.v - b.v)[0];
      note.textContent = peak && low ? `Peak month in ${c}: ${peak.m} (${peak.v.toFixed(1)} ${meta.unit}). Cleanest month: ${low.m} (${low.v.toFixed(1)} ${meta.unit}).` : "Monthly climatology unavailable.";
    } else {
      const counts = AQ.aqiDist[c] || [0, 0, 0, 0, 0, 0];
      const total = counts.reduce((a, b) => a + b, 0) || 1;
      const stack = counts
        .map((cnt, i) => {
          const pct = (cnt / total) * 100;
          if (pct < 0.5) return "";
          return `<div style="width:${pct.toFixed(2)}%;background:${bucketColors[i]}" title="${AQ.meta.buckets[i]}: ${cnt} days (${pct.toFixed(1)}%)"></div>`;
        })
        .join("");
      const leg = AQ.meta.buckets
        .map((b, i) => `<span><i style="background:${bucketColors[i]}"></i>${b} (${((counts[i] / total) * 100).toFixed(0)}%)</span>`)
        .join("");
      const tiles = AQ.meta.pollutants
        .map((p) => {
          const r1 = getVal(c, { pollutant: p.id, year: st.year, season: st.mode === "explore" ? st.season : 0 });
          const r2 = c2 ? getVal(c2, { pollutant: p.id, year: st.year, season: st.mode === "explore" ? st.season : 0 }) : null;
          const valStr = c2
            ? `${r1 ? r1.v.toFixed(1) : "–"} <span style="color:var(--accent);font-size:12px">vs ${r2 ? r2.v.toFixed(1) : "–"}</span>`
            : `${r1 ? r1.v.toFixed(1) : "–"}`;
          return `<div class="poll-tile"><small>${p.label}</small><b>${valStr}</b> <small style="display:inline">${r1 ? p.unit : ""}</small></div>`;
        })
        .join("");
      body.innerHTML = `<div style="font-size:12.5px;color:var(--mute)">${c} AQI Day Distribution (${total.toLocaleString()} rated days)</div><div class="aqi-stack">${stack}</div><div class="legend" style="margin-top:4px;gap:8px">${leg}</div><div class="poll-grid">${tiles}</div>`;
      const poorPlus = counts[3] + counts[4] + counts[5];
      note.textContent = `${c} recorded ${poorPlus} days (${((poorPlus / total) * 100).toFixed(1)}%) in Poor, Very Poor, or Severe AQI categories.`;
    }
  }

  function render() {
    buildControls();
    const meta = getPollMeta();
    const isTwo = st.mode === "compare" || st.mode === "lockdown";
    $("maps").className = "maps" + (isTwo ? " two" : "");
    $("figB").hidden = !isTwo;

    let fnA, fnB, capA, capB;
    if (st.mode === "explore") {
      fnA = (c) => getVal(c, { season: st.season, year: st.year });
      capA = `${seasonName(st.season)} · ${st.year === "all" ? "2015–2020" : st.year} (${meta.label})`;
    } else if (st.mode === "compare") {
      fnA = (c) => getVal(c, { season: st.cmpA, year: "all" });
      fnB = (c) => getVal(c, { season: st.cmpB, year: "all" });
      capA = `${seasonName(st.cmpA)} mean ${meta.label}`;
      capB = `${seasonName(st.cmpB)} mean ${meta.label}`;
    } else {
      fnA = (c) => getVal(c, { lockdown: "2019" });
      fnB = (c) => getVal(c, { lockdown: "2020" });
      capA = `25 Mar – 31 May 2019 (${meta.label})`;
      capB = `Lockdown 2020: 25 Mar – 31 May (${meta.label})`;
    }

    maps[0].svg._lastFn = fnA;
    maps[0].update(fnA);
    $("capA").textContent = capA;
    if (isTwo) {
      maps[1].svg._lastFn = fnB;
      maps[1].update(fnB);
      $("capB").textContent = capB;
    }

    // Legend
    const b = meta.breaks;
    const legItems = [
      ["c1", `≤ ${b[0]}`],
      ["c2", `${b[0]}–${b[1]}`],
      ["c3", `${b[1]}–${b[2]}`],
      ["c4", `${b[2]}–${b[3]}`],
      ["c5", `> ${b[3]} ${meta.unit}`],
    ];
    $("leg").innerHTML = legItems.map(([cl, txt]) => `<span><i style="background:var(--${cl})"></i>${txt}</span>`).join("");

    // Rows for ranking & KPIs
    const q = st.search.trim().toLowerCase();
    let rows = [];
    if (!isTwo) {
      rows = AQ.cities
        .map((ci) => ({ c: ci.c, st: ci.st, r: fnA(ci.c) }))
        .filter((x) => x.r !== null)
        .map((x) => ({ c: x.c, st: x.st, v: x.r.v, n: x.r.n }));
    } else {
      rows = AQ.cities
        .map((ci) => {
          const a = fnA(ci.c), bVal = fnB(ci.c);
          if (!a || !bVal) return null;
          const diff = bVal.v - a.v;
          const pct = a.v > 0 ? (diff / a.v) * 100 : 0;
          return { c: ci.c, st: ci.st, v: diff, pct, a: a.v, b: bVal.v };
        })
        .filter(Boolean);
    }

    // KPIs (using unfiltered rows)
    const allSorted = rows.slice().sort((x, y) => y.v - x.v);
    if (!isTwo && allSorted.length) {
      const avg = allSorted.reduce((s, x) => s + x.v, 0) / allSorted.length;
      const limit24 = meta.limits[1];
      const over = allSorted.filter((x) => x.v > limit24).length;
      const cleanest = allSorted[allSorted.length - 1];
      $("lede").innerHTML = `<b>${allSorted[0].c}</b> has the highest ${meta.label} at <b>${allSorted[0].v.toFixed(1)} ${meta.unit}</b>, while <b>${cleanest.c}</b> is cleanest at <b>${cleanest.v.toFixed(1)}</b>. <b>${over} of ${allSorted.length}</b> cities exceed the ${limit24} ${meta.unit} limit.`;
      $("kp").innerHTML = `
        <div class="kp-card"><small>Highest ${meta.label}</small><b>${allSorted[0].c}</b><div class="sub">${allSorted[0].v.toFixed(1)} ${meta.unit}</div></div>
        <div class="kp-card"><small>Cleanest city</small><b>${cleanest.c}</b><div class="sub">${cleanest.v.toFixed(1)} ${meta.unit}</div></div>
        <div class="kp-card"><small>Above ${limit24} ${meta.unit} limit</small><b>${over} / ${allSorted.length}</b><div class="sub">${((over / allSorted.length) * 100).toFixed(0)}% of monitored cities</div></div>
        <div class="kp-card"><small>National city mean</small><b>${avg.toFixed(1)}</b><div class="sub">${meta.unit} across ${allSorted.length} cities</div></div>`;
      const hz = Math.max(8, Math.min(172, 172 - ((avg / meta.max) * 160)));
      $("ha").style.background = `hsl(${hz} 75% 50%)`;
      $("hb").style.background = `hsl(${Math.max(0, hz - 28)} 70% 45%)`;
    } else if (isTwo && allSorted.length) {
      const avgA = allSorted.reduce((s, x) => s + x.a, 0) / allSorted.length;
      const avgB = allSorted.reduce((s, x) => s + x.b, 0) / allSorted.length;
      const netPct = ((avgB - avgA) / avgA) * 100;
      const biggestDrop = allSorted[allSorted.length - 1];
      const biggestRise = allSorted[0];
      $("lede").innerHTML = st.mode === "lockdown"
        ? `During India's <b>2020 Lockdown</b>, mean ${meta.label} across ${allSorted.length} cities changed by <b>${netPct >= 0 ? "+" : ""}${netPct.toFixed(1)}%</b> vs the exact same dates in 2019.`
        : `Comparing <b>${seasonName(st.cmpA)}</b> to <b>${seasonName(st.cmpB)}</b>: city-average ${meta.label} shifted by <b>${netPct >= 0 ? "+" : ""}${netPct.toFixed(1)}%</b>.`;
      $("kp").innerHTML = `
        <div class="kp-card"><small>Net mean change</small><b>${netPct >= 0 ? "+" : ""}${netPct.toFixed(1)}%</b><div class="sub">${avgA.toFixed(1)} → ${avgB.toFixed(1)} ${meta.unit}</div></div>
        <div class="kp-card"><small>Largest decrease</small><b>${biggestDrop.c}</b><div class="sub">${biggestDrop.v.toFixed(1)} ${meta.unit} (${biggestDrop.pct.toFixed(0)}%)</div></div>
        <div class="kp-card"><small>Largest increase</small><b>${biggestRise.c}</b><div class="sub">${biggestRise.v >= 0 ? "+" : ""}${biggestRise.v.toFixed(1)} ${meta.unit}</div></div>
        <div class="kp-card"><small>Cities compared</small><b>${allSorted.length}</b><div class="sub">${allSorted.filter((x) => x.v < 0).length} improved</div></div>`;
    }

    // Filter & Sort Rankings
    let filtered = rows.filter((x) => !q || x.c.toLowerCase().includes(q) || x.st.toLowerCase().includes(q));
    if (st.sort === "desc") filtered.sort((a, b) => b.v - a.v);
    else if (st.sort === "asc") filtered.sort((a, b) => a.v - b.v);
    else filtered.sort((a, b) => a.c.localeCompare(b.c));

    $("rh").textContent = isTwo
      ? (st.mode === "lockdown" ? `Lockdown 2020 vs 2019 (${meta.label})` : `${seasonName(st.cmpA)} → ${seasonName(st.cmpB)}`)
      : `City Rankings (${filtered.length})`;

    if (!isTwo) {
      const maxBar = Math.max(meta.max, ...filtered.map((x) => x.v), 1);
      $("rank").innerHTML = filtered
        .map((x) => `<div class="row ${x.c === st.sel ? "on" : ""}" tabindex="0" data-c="${x.c}"><span class="cname" title="${x.c}, ${x.st}">${x.c}</span><span class="tr"><i class="bar1" style="width:${Math.min(100, (x.v / maxBar) * 100)}%;background:${colorFor(x.v)}"></i></span><span>${x.v.toFixed(1)}</span></div>`)
        .join("") || `<div style="padding:12px;color:var(--mute);text-align:center">No matching cities</div>`;
    } else {
      const maxAbs = Math.max(...filtered.map((x) => Math.abs(x.v)), 1);
      $("rank").innerHTML = filtered
        .map((x) => {
          const w = (Math.abs(x.v) / maxAbs) * 50;
          const left = x.v >= 0 ? 50 : 50 - w;
          const bg = x.v > 0 ? "var(--c4)" : "var(--c1)";
          return `<div class="row ${x.c === st.sel ? "on" : ""}" tabindex="0" data-c="${x.c}"><span class="cname" title="${x.c}, ${x.st}">${x.c}</span><span class="tr"><i class="bar1" style="left:${left}%;width:${w}%;background:${bg}"></i></span><span>${x.v > 0 ? "+" : ""}${x.v.toFixed(1)}</span></div>`;
        })
        .join("") || `<div style="padding:12px;color:var(--mute);text-align:center">No matching cities</div>`;
    }

    $("rank").querySelectorAll(".row").forEach((el) => {
      el.onclick = () => { st.sel = el.dataset.c; render(); };
      el.onkeydown = (k) => { if (k.key === "Enter") { st.sel = el.dataset.c; render(); } };
    });

    renderDeepDive();
  }

  // Event bindings
  $("yearSel").onchange = (e) => { st.year = e.target.value === "all" ? "all" : +e.target.value; render(); };
  $("cmpA").onchange = (e) => { st.cmpA = +e.target.value; render(); };
  $("cmpB").onchange = (e) => { st.cmpB = +e.target.value; render(); };
  $("sortSel").onchange = (e) => { st.sort = e.target.value; render(); };
  $("citySearch").oninput = (e) => { st.search = e.target.value; render(); };

  $("play").onclick = () => {
    if (st.timer) { stopPlay(); return; }
    if (st.season === 0) st.season = 1;
    $("play").textContent = "Pause";
    $("play").setAttribute("aria-pressed", "true");
    st.timer = setInterval(() => {
      st.season = (st.season % 4) + 1;
      render();
    }, 2200);
  };

  $("togChoro").onclick = () => { st.showChoro = !st.showChoro; render(); };
  $("togLabels").onclick = () => { st.showLabels = !st.showLabels; render(); };
  $("togGrid").onclick = () => { st.showGrid = !st.showGrid; render(); };
  $("togBorders").onclick = () => { st.showBorders = !st.showBorders; render(); };
  $("cityCmpSel").onchange = (e) => { st.cmpCity = e.target.value; renderDeepDive(); };
  $("zoomIn").onclick = () => { st.zoom = Math.min(5, st.zoom * 1.35); applyTransformAll(); };
  $("zoomOut").onclick = () => { st.zoom = Math.max(1, st.zoom / 1.35); if (st.zoom === 1) { st.panX = 0; st.panY = 0; } applyTransformAll(); };
  $("zoomReset").onclick = () => { st.zoom = 1; st.panX = 0; st.panY = 0; applyTransformAll(); };

  $("detailTabs").querySelectorAll("button").forEach((b) => {
    b.onclick = () => { st.tab = b.dataset.tab; renderDeepDive(); };
  });

  // Theme Toggle
  function setTheme(dark) {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    $("btnTheme").setAttribute("aria-pressed", dark);
    $("btnTheme").textContent = dark ? "Light mode" : "Dark mode";
    try { localStorage.setItem("aq_theme", dark ? "dark" : "light"); } catch {}
  }
  const savedTheme = (() => { try { return localStorage.getItem("aq_theme"); } catch { return null; } })();
  if (savedTheme === "dark") setTheme(true);
  $("btnTheme").onclick = () => setTheme(document.documentElement.getAttribute("data-theme") !== "dark");

  // Guide Modal
  $("btnGuide").onclick = () => { $("guideModal").classList.add("open"); $("guideModal").setAttribute("aria-hidden", "false"); };
  $("closeGuide").onclick = () => { $("guideModal").classList.remove("open"); $("guideModal").setAttribute("aria-hidden", "true"); };
  $("guideModal").onclick = (e) => { if (e.target === $("guideModal")) $("closeGuide").click(); };

  // Export CSV
  $("btnExport").onclick = () => {
    const meta = getPollMeta();
    const lines = [["City", "State", "District", "Latitude", "Longitude", "Pollutant", "Value", "Unit"]];
    AQ.cities.forEach((ci) => {
      const r = st.mode === "lockdown"
        ? getVal(ci.c, { lockdown: "2020" })
        : getVal(ci.c, { season: st.mode === "compare" ? st.cmpA : st.season, year: st.mode === "compare" ? "all" : st.year });
      if (r) lines.push([ci.c, ci.st, ci.dist, ci.lat, ci.lon, meta.id, r.v, meta.unit]);
    });
    const csv = lines.map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `india_air_${meta.id}_${st.mode}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  window.AQ_DASHBOARD = {
    apply(opts = {}) {
      stopPlay();
      if (opts.mode && ["explore", "compare", "lockdown"].includes(opts.mode)) st.mode = opts.mode;
      if (opts.pollutant && AQ.meta.pollutants.some((p) => p.id === opts.pollutant)) st.pollutant = opts.pollutant;
      if (opts.season !== undefined && [0, 1, 2, 3, 4].includes(+opts.season)) st.season = +opts.season;
      if (opts.year !== undefined && (opts.year === "all" || AQ.meta.years.includes(+opts.year))) st.year = opts.year === "all" ? "all" : +opts.year;
      if (opts.sel && cityMap[opts.sel]) st.sel = opts.sel;
      if (opts.cmpCity !== undefined && (opts.cmpCity === "" || cityMap[opts.cmpCity])) st.cmpCity = opts.cmpCity;
      if (opts.tab && ["seasonal", "trend", "monthly", "aqi"].includes(opts.tab)) st.tab = opts.tab;
      render();
    },
  };

  render();
})();
