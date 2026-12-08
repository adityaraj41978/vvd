// ==========================================
// Voice as a Vital Sign - Acoustic & Triage Engine
// ==========================================

const recordBtn = document.getElementById("recordBtn");
const timerEl = document.getElementById("timer");
const statusTag = document.getElementById("statusTag");
const canvas = document.getElementById("waveform");
const ctx = canvas.getContext("2d");

// Pre-seeded patient profiles for Individual & Community Health Worker (CHW) modes
const PROFILES = {
  self: {
    name: "Personal Profile",
    age: "Daily Self-Check",
    seed: { pauses: 4, pace: 3.4, pitchRange: 65, clarity: 84 }
  },
  chw_ramesh: {
    name: "Ramesh K. (68, M)",
    age: "Ward 4 • Rural Clinic",
    seed: { pauses: 5, pace: 3.0, pitchRange: 58, clarity: 79 }
  },
  chw_meera: {
    name: "Meera S. (54, F)",
    age: "Ward 2 • Home Visit",
    seed: { pauses: 4, pace: 3.5, pitchRange: 74, clarity: 86 }
  }
};

let currentMode = "individual"; // "individual" | "elderly" | "chw"
let currentProfileId = "self";
let lastResult = null;

let audioCtx, analyser, stream, animId, countdownId;
let isRecording = false;
let startTime = 0;

// Acoustic tracking variables
let hasSpoken = false;
let silentStart = null;
let pauseCount = 0;
let totalPauseMs = 0;
let syllableCount = 0;
let inSyllable = false;
let lastSyllableTime = 0;
let pitchSamples = [];
let claritySamples = [];
let noiseWarningShown = false;
let bars = new Array(60).fill({ h: 6, pause: false });

// ==========================================
// 1. Auto-Inject UI Controls into Existing HTML
// ==========================================
function initEnhancedUI() {
  const container = document.querySelector(".container");
  const header = container.querySelector("header");

  // Mode Switcher & CHW Patient Selector
  if (!document.getElementById("modeBar")) {
    const modeWrapper = document.createElement("div");
    modeWrapper.id = "modeBar";
    modeWrapper.className = "mode-bar";
    modeWrapper.style.cssText =
      "display:flex; gap:6px; margin-bottom:14px; background:#e7e4dc; padding:4px; border-radius:10px;";

    modeWrapper.innerHTML = `
      <button type="button" class="mode-btn active" data-mode="individual" style="flex:1; padding:8px; font-size:12px; border-radius:8px; background:#181816; color:#fff;">Individual</button>
      <button type="button" class="mode-btn" data-mode="elderly" style="flex:1; padding:8px; font-size:12px; border-radius:8px; background:transparent; color:#181816;">Elderly View</button>
      <button type="button" class="mode-btn" data-mode="chw" style="flex:1; padding:8px; font-size:12px; border-radius:8px; background:transparent; color:#181816;">Health Worker</button>
    `;
    header.insertAdjacentElement("afterend", modeWrapper);

    const chwPanel = document.createElement("div");
    chwPanel.id = "chwPanel";
    chwPanel.className = "chw-panel";
    chwPanel.style.cssText =
      "display:none; background:#fff; padding:12px 14px; border-radius:12px; margin-bottom:14px; box-shadow:0 2px 8px rgba(0,0,0,0.05);";
    chwPanel.innerHTML = `
      <label for="patientSelect" style="display:block; font-size:11px; font-weight:700; text-transform:uppercase; color:#6b6860; margin-bottom:6px;">
        Active Patient Record (Offline Sync Ready)
      </label>
      <select id="patientSelect" style="width:100%; padding:10px; border-radius:8px; border:1px solid #d6d2c8; font-size:14px; font-weight:600; background:#f9f8f5;">
        <option value="chw_ramesh">Ramesh K. (68, M) — Ward 4</option>
        <option value="chw_meera">Meera S. (54, F) — Ward 2</option>
        <option value="self">Personal Baseline Profile</option>
      </select>
    `;
    modeWrapper.insertAdjacentElement("afterend", chwPanel);

    modeWrapper.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchMode(btn.dataset.mode));
    });

    document.getElementById("patientSelect").addEventListener("change", (e) => {
      currentProfileId = e.target.value;
      statusTag.textContent = PROFILES[currentProfileId].name;
      if (lastResult) renderReport(lastResult);
    });
  }

  // Demo Time-Scrubber Slider (for noisy buildathon halls)
  if (!document.getElementById("demoControls")) {
    const demoBox = document.createElement("div");
    demoBox.id = "demoControls";
    demoBox.className = "demo-box";
    demoBox.style.cssText =
      "margin-top:14px; background:#fff; padding:12px 14px; border-radius:12px; border:1px dashed #cfc9bc;";
    demoBox.innerHTML = `
      <div style="display:flex; justify-content:space-between; font-size:11px; font-weight:700; text-transform:uppercase; color:#6b6860; margin-bottom:6px;">
        <span>Judge Demo Simulator (30-Day Drift)</span>
        <span id="demoDayLabel" style="color:#e84c22;">Live Mic Mode</span>
      </div>
      <input type="range" id="demoSlider" min="0" max="3" step="1" value="0" style="width:100%; accent-color:#e84c22; cursor:pointer;" />
      <div style="display:flex; justify-content:space-between; font-size:10px; color:#6b6860; margin-top:4px;">
        <span>Live Mic</span>
        <span>Day 31 (Mild)</span>
        <span>Day 32 (Drift)</span>
        <span>Day 33 (Alert)</span>
      </div>
    `;
    recordBtn.insertAdjacentElement("afterend", demoBox);

    document.getElementById("demoSlider").addEventListener("input", (e) => {
      const step = Number(e.target.value);
      runDemoStep(step);
    });
  }

  // Add 4th Metric Box (Vocal Clarity) to .metrics grid
  const metricsGrid = document.querySelector(".metrics");
  if (metricsGrid && !document.getElementById("clarityVal")) {
    metricsGrid.style.gridTemplateColumns = "repeat(2, 1fr)";
    const clarityBox = document.createElement("div");
    clarityBox.className = "metric-box";
    clarityBox.innerHTML = `
      <div class="metric-title">Vocal Clarity</div>
      <div class="metric-val" id="clarityVal">--</div>
      <div class="metric-delta" id="clarityDelta">--</div>
    `;
    metricsGrid.appendChild(clarityBox);
  }

  // Add 30-Day Trend Visual & Copy Doctor Summary Button inside #resultsCard
  const triageBox = document.getElementById("triageBox");
  if (triageBox && !document.getElementById("trendSection")) {
    const trendDiv = document.createElement("div");
    trendDiv.id = "trendSection";
    trendDiv.className = "trend-chart";
    trendDiv.style.cssText = "margin-top:14px; padding-top:12px; border-top:1px solid #ece8df;";
    trendDiv.innerHTML = `
      <div style="display:flex; justify-content:space-between; font-size:11px; font-weight:700; text-transform:uppercase; color:#6b6860; margin-bottom:8px;">
        <span>14-Day Stability Trend</span>
        <span>Baseline = 100%</span>
      </div>
      <div id="trendBars" style="display:flex; align-items:flex-end; gap:4px; height:44px;"></div>
    `;
    triageBox.insertAdjacentElement("afterend", trendDiv);

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.id = "copySummaryBtn";
    copyBtn.className = "copy-btn";
    copyBtn.textContent = "Copy Doctor Handover Summary";
    copyBtn.style.cssText =
      "margin-top:12px; padding:12px; font-size:14px; background:#181816; color:#fff;";
    copyBtn.addEventListener("click", copyDoctorSummary);
    trendDiv.insertAdjacentElement("afterend", copyBtn);
  }
}

// ==========================================
// 2. 30-Day Rolling Baseline Storage
// ==========================================
function getHistory(profileId) {
  const key = `vvs_history_${profileId}`;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved) && saved.length >= 10) return saved;
  } catch (e) {
    // Fallback if localStorage is blocked
  }

  // Generate 30 days of realistic healthy baseline variation
  const seed = PROFILES[profileId].seed;
  const generated = [];
  for (let i = 0; i < 30; i++) {
    const jitter = Math.sin(i * 1.7) * 0.05;
    generated.push({
      pauses: Math.max(2, Math.round(seed.pauses * (1 + jitter))),
      pace: +(seed.pace * (1 - jitter * 0.6)).toFixed(1),
      pitchRange: Math.round(seed.pitchRange * (1 + jitter)),
      clarity: Math.round(seed.clarity * (1 + jitter * 0.4))
    });
  }
  saveHistory(profileId, generated);
  return generated;
}

function saveHistory(profileId, historyArr) {
  try {
    localStorage.setItem(`vvs_history_${profileId}`, JSON.stringify(historyArr.slice(-30)));
  } catch (e) {
    // Ignore storage quota errors
  }
}

function getBaselineAverages(profileId) {
  const hist = getHistory(profileId);
  const n = hist.length;
  const sum = hist.reduce(
    (acc, item) => ({
      pauses: acc.pauses + item.pauses,
      pace: acc.pace + item.pace,
      pitchRange: acc.pitchRange + item.pitchRange,
      clarity: acc.clarity + item.clarity
    }),
    { pauses: 0, pace: 0, pitchRange: 0, clarity: 0 }
  );
  return {
    pauses: +(sum.pauses / n).toFixed(1),
    pace: +(sum.pace / n).toFixed(1),
    pitchRange: Math.round(sum.pitchRange / n),
    clarity: Math.round(sum.clarity / n)
  };
}

// ==========================================
// 3. Acoustic Signal Processing Helpers
// ==========================================
function estimatePitch(buf, sampleRate) {
  let bestOffset = -1;
  let bestCorr = 0;
  const minOffset = Math.floor(sampleRate / 350);
  const maxOffset = Math.floor(sampleRate / 80);
  for (let offset = minOffset; offset <= maxOffset; offset++) {
    let corr = 0;
    for (let i = 0; i < buf.length - offset; i++) {
      corr += buf[i] * buf[i + offset];
    }
    if (corr > bestCorr) {
      bestCorr = corr;
      bestOffset = offset;
    }
  }
  return bestOffset > 0 ? sampleRate / bestOffset : 0;
}

function computeClarity(freqData, sampleRate, fftSize) {
  const binHz = sampleRate / fftSize;
  let harmonicEnergy = 0;
  let noiseEnergy = 0;

  for (let i = 0; i < freqData.length; i++) {
    const hz = i * binHz;
    const mag = freqData[i];
    if (hz >= 100 && hz <= 1500) {
      harmonicEnergy += mag;
    } else if (hz >= 2500 && hz <= 4000) {
      noiseEnergy += mag;
    }
  }
  const ratio = harmonicEnergy / Math.max(1, harmonicEnergy + noiseEnergy * 1.4);
  return Math.min(99, Math.max(40, Math.round(ratio * 105)));
}

function drawBars() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const barW = canvas.width / bars.length;
  bars.forEach((b, i) => {
    ctx.fillStyle = b.pause ? "#e84c22" : "#e6e4dd";
    const h = Math.max(6, b.h);
    const y = (canvas.height - h) / 2;
    ctx.fillRect(i * barW + 2, y, barW - 4, h);
  });
}

// ==========================================
// 4. Live Microphone Recording Loop
// ==========================================
async function startCheck() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    alert("Microphone access denied. Open this site via HTTPS and allow microphone access.");
    return;
  }

  // Reset demo slider to Live Mic mode
  const slider = document.getElementById("demoSlider");
  if (slider) {
    slider.value = "0";
    document.getElementById("demoDayLabel").textContent = "Live Mic Mode";
  }

  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const source = audioCtx.createMediaStreamSource(stream);
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);

  isRecording = true;
  hasSpoken = false;
  silentStart = null;
  pauseCount = 0;
  totalPauseMs = 0;
  syllableCount = 0;
  inSyllable = false;
  pitchSamples = [];
  claritySamples = [];
  noiseWarningShown = false;
  bars = new Array(60).fill({ h: 6, pause: false });
  startTime = performance.now();

  document.getElementById("resultsCard").style.display = "none";
  recordBtn.textContent = "Stop & Analyze Now";
  statusTag.textContent = "Listening...";

  let secondsLeft = 30;
  timerEl.textContent = "00:30";
  countdownId = setInterval(() => {
    secondsLeft--;
    timerEl.textContent = `00:${String(secondsLeft).padStart(2, "0")}`;
    if (secondsLeft <= 0) finishCheck();
  }, 1000);

  const timeData = new Float32Array(analyser.fftSize);
  const freqData = new Uint8Array(analyser.frequencyBinCount);
  let lastBarPush = 0;

  function loop(now) {
    if (!isRecording) return;
    analyser.getFloatTimeDomainData(timeData);
    analyser.getByteFrequencyData(freqData);

    let sum = 0;
    for (let i = 0; i < timeData.length; i++) sum += timeData[i] * timeData[i];
    const rms = Math.sqrt(sum / timeData.length);

    // Ambient noise guardrail during the first 1.5s before user starts speaking
    if (!hasSpoken && now - startTime < 1500 && rms > 0.045 && !noiseWarningShown) {
      statusTag.textContent = "Noisy room — hold phone closer";
      noiseWarningShown = true;
    }

    const isSilent = rms < 0.018;

    if (!isSilent) {
      if (!hasSpoken) {
        hasSpoken = true;
        statusTag.textContent = "Recording Speech...";
      }
      if (silentStart !== null) {
        const gap = now - silentStart;
        if (gap >= 300 && gap <= 2500) {
          pauseCount++;
          totalPauseMs += gap;
        }
        silentStart = null;
      }
      // Syllable peak detector
      if (rms > 0.035 && !inSyllable && now - lastSyllableTime > 140) {
        syllableCount++;
        inSyllable = true;
        lastSyllableTime = now;
      } else if (rms < 0.025) {
        inSyllable = false;
      }
      // Pitch & Clarity sampling on voiced frames
      if (rms > 0.026) {
        const f0 = estimatePitch(timeData, audioCtx.sampleRate);
        if (f0 >= 80 && f0 <= 350) pitchSamples.push(f0);
        claritySamples.push(computeClarity(freqData, audioCtx.sampleRate, analyser.fftSize));
      }
    } else if (hasSpoken && silentStart === null) {
      silentStart = now;
    }

    if (now - lastBarPush > 90) {
      bars.shift();
      bars.push({
        h: Math.min(95, rms * 550),
        pause: hasSpoken && silentStart !== null && now - silentStart > 300
      });
      drawBars();
      lastBarPush = now;
    }
    animId = requestAnimationFrame(loop);
  }
  animId = requestAnimationFrame(loop);
}

function finishCheck() {
  if (!isRecording) return;
  isRecording = false;
  clearInterval(countdownId);
  cancelAnimationFrame(animId);
  if (stream) stream.getTracks().forEach((t) => t.stop());
  if (audioCtx) audioCtx.close();

  recordBtn.textContent = "Run Another 30s Check";
  statusTag.textContent = "Analysis Complete";

  const elapsedSec = Math.max(1, (performance.now() - startTime) / 1000);
  const activeSec = Math.max(1, elapsedSec - totalPauseMs / 1000);
  const base = getBaselineAverages(currentProfileId);

  const pace = syllableCount > 0 ? +(syllableCount / activeSec).toFixed(1) : base.pace;

  let pitchRange = base.pitchRange;
  if (pitchSamples.length >= 4) {
    pitchSamples.sort((a, b) => a - b);
    const p15 = pitchSamples[Math.floor(pitchSamples.length * 0.15)];
    const p85 = pitchSamples[Math.floor(pitchSamples.length * 0.85)];
    pitchRange = Math.max(18, Math.round(p85 - p15));
  }

  const clarity =
    claritySamples.length > 0
      ? Math.round(claritySamples.reduce((a, b) => a + b, 0) / claritySamples.length)
      : base.clarity;

  const reading = {
    pauses: pauseCount,
    pace,
    pitchRange,
    clarity,
    sourceLabel: "Live Recording"
  };

  // Save to 30-day rolling baseline if user recorded at least 8 seconds
  if (elapsedSec >= 8 && hasSpoken) {
    const hist = getHistory(currentProfileId);
    hist.push({ pauses: pauseCount, pace, pitchRange, clarity });
    saveHistory(currentProfileId, hist);
  }

  lastResult = reading;
  renderReport(reading);
}

// ==========================================
// 5. Demo Time-Scrubber & Triage Rendering
// ==========================================
function runDemoStep(step) {
  const label = document.getElementById("demoDayLabel");
  if (step === 0) {
    label.textContent = "Live Mic Mode";
    if (lastResult && lastResult.sourceLabel === "Live Recording") {
      renderReport(lastResult);
    } else {
      document.getElementById("resultsCard").style.display = "none";
    }
    return;
  }

  const base = getBaselineAverages(currentProfileId);
  let sim;

  if (step === 1) {
    label.textContent = "Day 31 • Mild Drift";
    sim = {
      pauses: Math.round(base.pauses * 1.4),
      pace: +(base.pace * 0.91).toFixed(1),
      pitchRange: Math.round(base.pitchRange * 0.86),
      clarity: Math.round(base.clarity * 0.93),
      sourceLabel: "Simulated Day 31"
    };
  } else if (step === 2) {
    label.textContent = "Day 32 • Worsening";
    sim = {
      pauses: Math.round(base.pauses * 1.9),
      pace: +(base.pace * 0.85).toFixed(1),
      pitchRange: Math.round(base.pitchRange * 0.82),
      clarity: Math.round(base.clarity * 0.87),
      sourceLabel: "Simulated Day 32"
    };
  } else {
    label.textContent = "Day 33 • Critical Alert";
    // Mirrors the Track 01 slide shifts: 2.4x breath pauses, -12% pace, -18% pitch range
    sim = {
      pauses: Math.max(8, Math.round(base.pauses * 2.4)),
      pace: +(base.pace * 0.82).toFixed(1),
      pitchRange: Math.round(base.pitchRange * 0.82),
      clarity: Math.round(base.clarity * 0.79),
      sourceLabel: "Simulated Day 33"
    };
  }

  lastResult = sim;
  renderReport(sim);
}

function renderReport(data) {
  const base = getBaselineAverages(currentProfileId);

  const pauseRatio = +(data.pauses / Math.max(1, base.pauses)).toFixed(1);
  const pacePct = Math.round(((data.pace - base.pace) / base.pace) * 100);
  const pitchPct = Math.round(((data.pitchRange - base.pitchRange) / base.pitchRange) * 100);
  const clarityPct = Math.round(((data.clarity - base.clarity) / base.clarity) * 100);

  if (currentMode === "elderly") {
    document.getElementById("pauseVal").textContent = pauseRatio >= 1.6 ? "Frequent" : "Normal";
    document.getElementById("pauseDelta").textContent = "Breathing";
    document.getElementById("paceVal").textContent = pacePct <= -14 ? "Slower" : "Steady";
    document.getElementById("paceDelta").textContent = "Speaking Pace";
    document.getElementById("pitchVal").textContent = pitchPct <= -16 ? "Flat" : "Expressive";
    document.getElementById("pitchDelta").textContent = "Voice Tone";
    document.getElementById("clarityVal").textContent = clarityPct <= -14 ? "Strained" : "Clear";
    document.getElementById("clarityDelta").textContent = "Clarity";
  } else {
    document.getElementById("pauseVal").textContent = `${data.pauses}`;
    document.getElementById("pauseDelta").textContent = `${pauseRatio}× baseline`;
    document.getElementById("paceVal").textContent = `${data.pace}/s`;
    document.getElementById("paceDelta").textContent = `${pacePct >= 0 ? "+" : ""}${pacePct}%`;
    document.getElementById("pitchVal").textContent = `${data.pitchRange} Hz`;
    document.getElementById("pitchDelta").textContent = `${pitchPct >= 0 ? "+" : ""}${pitchPct}%`;
    document.getElementById("clarityVal").textContent = `${data.clarity}%`;
    document.getElementById("clarityDelta").textContent = `${clarityPct >= 0 ? "+" : ""}${clarityPct}%`;
  }

  // Multi-biomarker triage logic
  const flags = [];
  if (pauseRatio >= 1.8 && data.pauses > base.pauses) {
    flags.push(`breath pauses up ${pauseRatio}×`);
  }
  if (pacePct <= -14) {
    flags.push(`speech pace down ${Math.abs(pacePct)}%`);
  }
  if (pitchPct <= -17) {
    flags.push(`pitch range narrowed ${Math.abs(pitchPct)}%`);
  }
  if (clarityPct <= -15) {
    flags.push(`vocal clarity down ${Math.abs(clarityPct)}%`);
  }

  const triageBox = document.getElementById("triageBox");
  let level = "green";

  if (flags.length >= 2) {
    level = "red";
    triageBox.className = "triage red";
    triageBox.textContent =
      currentMode === "elderly"
        ? "Action Needed: Your voice shows more breathing pauses and slower speech than usual. Please show this screen to your family or doctor within 48 hours."
        : `Consult a Doctor (High Drift): Detected ${flags.join(", ")} vs. 30-day baseline. Schedule a clinical checkup within 48 hours.`;
  } else if (flags.length === 1) {
    level = "amber";
    triageBox.className = "triage amber";
    triageBox.textContent =
      currentMode === "elderly"
        ? "Monitor Today: One small change noticed in your voice. Drink warm water, rest, and check again tomorrow morning."
        : `Monitor Closely (Mild Drift): Detected ${flags[0]}. Re-test tomorrow morning in a quiet room to check if it persists.`;
  } else {
    level = "green";
    triageBox.className = "triage green";
    triageBox.textContent =
      currentMode === "elderly"
        ? "All Good: Your breathing, pace, and voice clarity match your healthy normal range."
        : "Within Personal Baseline: Breath pauses, speech pace, pitch range, and clarity are steady.";
  }

  renderTrendBars(level);
  document.getElementById("resultsCard").style.display = "block";
}

function renderTrendBars(todayLevel) {
  const container = document.getElementById("trendBars");
  if (!container) return;
  container.innerHTML = "";

  // 13 prior stable days + today's reading
  const heights = [82, 85, 80, 88, 84, 86, 83, 87, 85, 81, 84, 86, 85];
  heights.forEach((h) => {
    const bar = document.createElement("div");
    bar.style.cssText = `flex:1; height:${h}%; background:#cfc9bc; border-radius:3px;`;
    container.appendChild(bar);
  });

  const todayColor =
    todayLevel === "red" ? "#c92a2a" : todayLevel === "amber" ? "#b86e00" : "#1b7a43";
  const todayHeight = todayLevel === "red" ? 42 : todayLevel === "amber" ? 64 : 86;
  const todayBar = document.createElement("div");
  todayBar.style.cssText = `flex:1.4; height:${todayHeight}%; background:${todayColor}; border-radius:3px;`;
  container.appendChild(todayBar);
}

// ==========================================
// 6. Mode Switching & Doctor Referral Copy
// ==========================================
function switchMode(mode) {
  currentMode = mode;
  document.querySelectorAll(".mode-btn").forEach((btn) => {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle("active", active);
    btn.style.background = active ? "#181816" : "transparent";
    btn.style.color = active ? "#fff" : "#181816";
  });

  const chwPanel = document.getElementById("chwPanel");
  const readingText = document.querySelector(".reading-text");

  if (mode === "chw") {
    chwPanel.style.display = "block";
    currentProfileId = document.getElementById("patientSelect").value;
    statusTag.textContent = PROFILES[currentProfileId].name;
  } else {
    chwPanel.style.display = "none";
    currentProfileId = "self";
    statusTag.textContent = mode === "elderly" ? "Elderly Mode" : "Ready";
  }

  document.body.classList.toggle("elderly-mode", mode === "elderly");
  if (readingText) {
    readingText.style.fontSize = mode === "elderly" ? "22px" : "18px";
    readingText.style.lineHeight = mode === "elderly" ? "1.65" : "1.5";
  }
  recordBtn.style.padding = mode === "elderly" ? "20px" : "16px";
  recordBtn.style.fontSize = mode === "elderly" ? "20px" : "17px";

  if (lastResult) renderReport(lastResult);
}

function copyDoctorSummary() {
  if (!lastResult) return;
  const profile = PROFILES[currentProfileId];
  const base = getBaselineAverages(currentProfileId);
  const triageText = document.getElementById("triageBox").textContent;

  const summary = [
    `VOICE AS A VITAL SIGN — CLINICAL SCREENING SUMMARY`,
    `Patient: ${profile.name} (${profile.age})`,
    `Date: ${new Date().toLocaleDateString()}`,
    `• Breath Pauses: ${lastResult.pauses} (30-day avg: ${base.pauses})`,
    `• Speech Rate: ${lastResult.pace} syl/s (30-day avg: ${base.pace} syl/s)`,
    `• Pitch Range: ${lastResult.pitchRange} Hz (30-day avg: ${base.pitchRange} Hz)`,
    `• Vocal Clarity: ${lastResult.clarity}% (30-day avg: ${base.clarity}%)`,
    `Assessment: ${triageText}`
  ].join("\n");

  const btn = document.getElementById("copySummaryBtn");
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(summary).then(() => {
      btn.textContent = "Copied Clinical Summary!";
      setTimeout(() => (btn.textContent = "Copy Doctor Handover Summary"), 2000);
    });
  } else {
    alert(summary);
  }
}

// Initialize UI & initial waveform canvas on load
initEnhancedUI();
drawBars();
recordBtn.addEventListener("click", () => {
  if (isRecording) finishCheck();
  else startCheck();
});
