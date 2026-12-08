const recordBtn = document.getElementById("recordBtn");
const timerEl = document.getElementById("timer");
const statusTag = document.getElementById("statusTag");
const canvas = document.getElementById("waveform");
const ctx = canvas.getContext("2d");

// Simulated 30-day healthy personal baseline
const BASELINE = { pauses: 4, pace: 3.4, pitchRange: 65 };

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
let bars = new Array(60).fill({ h: 6, pause: false });

function estimatePitch(buf, sampleRate) {
  let bestOffset = -1, bestCorr = 0;
  const minOffset = Math.floor(sampleRate / 350);
  const maxOffset = Math.floor(sampleRate / 80);
  for (let offset = minOffset; offset <= maxOffset; offset++) {
    let corr = 0;
    for (let i = 0; i < buf.length - offset; i++) {
      corr += buf[i] * buf[i + offset];
    }
    if (corr > bestCorr) { bestCorr = corr; bestOffset = offset; }
  }
  return bestOffset > 0 ? sampleRate / bestOffset : 0;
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
drawBars();

async function startCheck() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    alert("Microphone access denied. Make sure you are on an HTTPS link and allow mic permissions.");
    return;
  }

  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const source = audioCtx.createMediaStreamSource(stream);
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);

  // Reset trackers
  isRecording = true;
  hasSpoken = false;
  silentStart = null;
  pauseCount = 0;
  totalPauseMs = 0;
  syllableCount = 0;
  inSyllable = false;
  pitchSamples = [];
  bars = new Array(60).fill({ h: 6, pause: false });
  startTime = performance.now();

  document.getElementById("resultsCard").style.display = "none";
  recordBtn.textContent = "Stop Early";
  statusTag.textContent = "Recording...";

  let secondsLeft = 30;
  timerEl.textContent = "00:30";
  countdownId = setInterval(() => {
    secondsLeft--;
    timerEl.textContent = `00:${String(secondsLeft).padStart(2, "0")}`;
    if (secondsLeft <= 0) finishCheck();
  }, 1000);

  const timeData = new Float32Array(analyser.fftSize);
  let lastBarPush = 0;

  function loop(now) {
    if (!isRecording) return;
    analyser.getFloatTimeDomainData(timeData);

    let sum = 0;
    for (let i = 0; i < timeData.length; i++) sum += timeData[i] * timeData[i];
    const rms = Math.sqrt(sum / timeData.length);
    const isSilent = rms < 0.018;

    if (!isSilent) {
      hasSpoken = true;
      if (silentStart !== null) {
        const gap = now - silentStart;
        if (gap >= 300 && gap <= 2500) {
          pauseCount++;
          totalPauseMs += gap;
        }
        silentStart = null;
      }
      // Syllable peak detection
      if (rms > 0.035 && !inSyllable && now - lastSyllableTime > 140) {
        syllableCount++;
        inSyllable = true;
        lastSyllableTime = now;
      } else if (rms < 0.025) {
        inSyllable = false;
      }
      // Pitch tracking
      if (rms > 0.028) {
        const f0 = estimatePitch(timeData, audioCtx.sampleRate);
        if (f0 >= 80 && f0 <= 350) pitchSamples.push(f0);
      }
    } else if (hasSpoken && silentStart === null) {
      silentStart = now;
    }

    if (now - lastBarPush > 90) {
      bars.shift();
      bars.push({
        h: Math.min(95, rms * 550),
        pause: hasSpoken && silentStart !== null && (now - silentStart > 300)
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
  if (stream) stream.getTracks().forEach(t => t.stop());
  if (audioCtx) audioCtx.close();

  recordBtn.textContent = "Run Another 30s Check";
  statusTag.textContent = "Analysis Complete";

  const elapsedSec = Math.max(1, (performance.now() - startTime) / 1000);
  const activeSec = Math.max(1, elapsedSec - totalPauseMs / 1000);
  const pace = +(syllableCount / activeSec).toFixed(1);

  pitchSamples.sort((a, b) => a - b);
  const p15 = pitchSamples[Math.floor(pitchSamples.length * 0.15)] || 0;
  const p85 = pitchSamples[Math.floor(pitchSamples.length * 0.85)] || 0;
  const pitchRange = Math.round(p85 - p15);

  const pauseRatio = +(pauseCount / BASELINE.pauses).toFixed(1);
  const pacePct = Math.round(((pace - BASELINE.pace) / BASELINE.pace) * 100);
  const pitchPct = Math.round(((pitchRange - BASELINE.pitchRange) / BASELINE.pitchRange) * 100);

  document.getElementById("pauseVal").textContent = `${pauseCount}`;
  document.getElementById("pauseDelta").textContent = `${pauseRatio}× baseline`;
  document.getElementById("paceVal").textContent = `${pace}/s`;
  document.getElementById("paceDelta").textContent = `${pacePct >= 0 ? "+" : ""}${pacePct}%`;
  document.getElementById("pitchVal").textContent = `${pitchRange} Hz`;
  document.getElementById("pitchDelta").textContent = `${pitchPct >= 0 ? "+" : ""}${pitchPct}%`;

  const triageBox = document.getElementById("triageBox");
  let flags = [];
  if (pauseRatio >= 1.8) flags.push("frequent breath pauses");
  if (pacePct <= -15) flags.push("slower speech pace");
  if (pitchPct <= -18) flags.push("narrowed pitch range");

  if (flags.length >= 2) {
    triageBox.className = "triage red";
    triageBox.textContent = `Consult a Doctor: Detected ${flags.join(" and ")} compared to your 30-day baseline. Share this summary at a checkup within 48 hours.`;
  } else if (flags.length === 1) {
    triageBox.className = "triage amber";
    triageBox.textContent = `Monitor Closely: Detected ${flags[0]}. Re-test tomorrow morning in a quiet room to confirm if this shift persists.`;
  } else {
    triageBox.className = "triage green";
    triageBox.textContent = "Within Personal Baseline: Breath pauses, speech pace, and pitch range are steady. No action needed.";
  }

  document.getElementById("resultsCard").style.display = "block";
}

recordBtn.addEventListener("click", () => {
  if (isRecording) finishCheck();
  else startCheck();
});