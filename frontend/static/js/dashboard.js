let ws = null;
let reconnectTimer = null;
let totalLoggedEvents = 0;
let lastLeaderboardJson = "";
let lastLeaderboardUpdate = 0;
let isHudOverlayEnabled = true;

// Cache of DOM elements to eliminate continuous querySelector lookups
const domCache = {
  stateBadge: null,
  roundCounter: null,
  timerDisplay: null,
  leaderboardList: null,
  eventsTicker: null,
  eventCountBadge: null,
  hudToggleBtn: null
};

function initDomCache() {
  domCache.stateBadge = document.getElementById("matchStateBadge");
  domCache.roundCounter = document.getElementById("roundCounter");
  domCache.timerDisplay = document.getElementById("timerDisplay");
  domCache.leaderboardList = document.getElementById("leaderboardList");
  domCache.eventsTicker = document.getElementById("eventsTicker");
  domCache.eventCountBadge = document.getElementById("eventCountBadge");
  domCache.hudToggleBtn = document.getElementById("btnToggleHud");
}

function initWebSocket() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${protocol}//${window.location.host}/ws`;

  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    console.log("Connected to telemetry WebSocket.");
    if (reconnectTimer) {
      clearInterval(reconnectTimer);
      reconnectTimer = null;
    }
  };

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === "telemetry") {
        updateDashboard(data);
      }
    } catch (e) {
      console.error("Error parsing telemetry message:", e);
    }
  };

  ws.onclose = () => {
    console.warn("WebSocket disconnected. Retrying in 2 seconds...");
    if (!reconnectTimer) {
      reconnectTimer = setInterval(initWebSocket, 2000);
    }
  };
}

function updateDashboard(payload) {
  const gameState = payload.game_state || {};
  const poses = payload.player_poses || {};
  const newEvents = payload.new_events || [];
  const now = performance.now();

  // 1. Update Match Status Badge & Timers (Skip if unchanged to avoid layout thrashing)
  if (domCache.stateBadge) {
    const stateName = gameState.match_state || "LOBBY";
    if (domCache.stateBadge.dataset.state !== stateName) {
      domCache.stateBadge.dataset.state = stateName;
      domCache.stateBadge.textContent = stateName;
      domCache.stateBadge.className = `match-status-badge status-${stateName.toLowerCase()}`;
    }
  }

  if (domCache.roundCounter) {
    const curRound = gameState.current_round || 0;
    const totRound = gameState.total_rounds || 40;
    const roundStr = `ROUND ${curRound} / ${totRound}`;
    if (domCache.roundCounter.textContent !== roundStr) {
      domCache.roundCounter.textContent = roundStr;
    }
  }

  if (domCache.timerDisplay) {
    const activeSec = Math.floor(gameState.active_play_time || 0);
    const mins = String(Math.floor(activeSec / 60)).padStart(2, "0");
    const secs = String(activeSec % 60).padStart(2, "0");
    const timerStr = `${mins}:${secs}`;
    if (domCache.timerDisplay.textContent !== timerStr) {
      domCache.timerDisplay.textContent = timerStr;
    }
  }

  // 2. Update 6-Player Cards (Fast granular DOM property updates)
  const leaderboard = gameState.leaderboard || [];
  for (let i = 0; i < leaderboard.length; i++) {
    const player = leaderboard[i];
    const pid = player.player_id;
    const pose = poses[pid] || {};

    // Rank Badge
    const rankEl = document.getElementById(`pRank${pid}`);
    if (rankEl && rankEl.textContent !== String(player.rank)) {
      rankEl.textContent = player.rank;
      rankEl.className = `rank-badge rank-${Math.min(3, player.rank)}`;
    }

    // Name
    const nameEl = document.getElementById(`pName${pid}`);
    if (nameEl && nameEl.textContent !== player.name) {
      nameEl.textContent = player.name;
    }

    // Penalty Pill
    const penEl = document.getElementById(`pPenalty${pid}`);
    if (penEl) {
      const penText = `${player.penalty_score.toFixed(1)} pts`;
      if (penEl.textContent !== penText) penEl.textContent = penText;
    }

    // Gaze State Pill
    const gazeEl = document.getElementById(`pGazePill${pid}`);
    if (gazeEl) {
      const gState = pose.gaze_state || "FACE_NOT_DETECTED";
      if (gazeEl.textContent !== gState) {
        gazeEl.textContent = gState;
        gazeEl.className = `gaze-status-pill ${getGazePillClass(gState)}`;
      }
    }

    // Attention Bar
    const attEl = document.getElementById(`pAttention${pid}`);
    const attBar = document.getElementById(`pAttentionBar${pid}`);
    const attText = `${player.tv_attention_pct.toFixed(0)}%`;
    if (attEl && attEl.textContent !== attText) attEl.textContent = attText;
    if (attBar) attBar.style.width = `${player.tv_attention_pct}%`;

    // Streaks & Look aways
    const streakEl = document.getElementById(`pStreak${pid}`);
    if (streakEl) {
      const streakText = `${player.current_look_streak_sec.toFixed(1)}s`;
      if (streakEl.textContent !== streakText) streakEl.textContent = streakText;
    }

    const lookAwayEl = document.getElementById(`pLookAways${pid}`);
    if (lookAwayEl && lookAwayEl.textContent !== String(player.look_away_count)) {
      lookAwayEl.textContent = player.look_away_count;
    }

    // Euler angles
    const yawEl = document.getElementById(`pYaw${pid}`);
    const pitchEl = document.getElementById(`pPitch${pid}`);
    const rollEl = document.getElementById(`pRoll${pid}`);
    if (yawEl) yawEl.textContent = `${(pose.yaw || 0) >= 0 ? '+' : ''}${(pose.yaw || 0).toFixed(1)}°`;
    if (pitchEl) pitchEl.textContent = `${(pose.pitch || 0) >= 0 ? '+' : ''}${(pose.pitch || 0).toFixed(1)}°`;
    if (rollEl) rollEl.textContent = `${(pose.roll || 0) >= 0 ? '+' : ''}${(pose.roll || 0).toFixed(1)}°`;
  }

  // 3. Update Sidebar Leaderboard (Throttled to 4 Hz to completely eliminate UI lag)
  if (domCache.leaderboardList && leaderboard.length > 0 && (now - lastLeaderboardUpdate > 250)) {
    lastLeaderboardUpdate = now;
    const currentJson = JSON.stringify(leaderboard.map(p => [p.player_id, p.rank, p.penalty_score, p.tv_attention_pct]));
    if (currentJson !== lastLeaderboardJson) {
      lastLeaderboardJson = currentJson;
      domCache.leaderboardList.innerHTML = leaderboard.map(p => `
        <div class="leaderboard-item rank-item-${Math.min(3, p.rank)}">
          <div style="display:flex; align-items:center; gap:10px;">
            <div class="rank-badge rank-${Math.min(3, p.rank)}">${p.rank}</div>
            <span style="font-weight:700; font-size:0.88rem; color:#f8fafc;">${p.name}</span>
          </div>
          <div style="text-align:right;">
            <div style="font-weight:800; font-size:0.92rem; color:#f87171;">${p.penalty_score.toFixed(1)}</div>
            <div style="font-size:0.72rem; color:#34d399;">${p.tv_attention_pct.toFixed(0)}% Attn</div>
          </div>
        </div>
      `).join("");
    }
  }

  // 4. Append New Reaction Events to Ticker (Capped at 30 items)
  if (newEvents && newEvents.length > 0 && domCache.eventsTicker) {
    const emptyState = domCache.eventsTicker.querySelector(".empty-state");
    if (emptyState) emptyState.remove();

    for (let i = 0; i < newEvents.length; i++) {
      const ev = newEvents[i];
      totalLoggedEvents++;
      const evDiv = document.createElement("div");
      evDiv.className = `event-item ${getEventCssClass(ev.event_type)}`;
      evDiv.innerHTML = `
        <div style="display:flex; justify-content:space-between; font-weight:700;">
          <span style="color:#f1f5f9;">P${ev.player_id}: ${formatEventType(ev.event_type)}</span>
          <span style="color:#f59e0b; font-size:0.75rem;">${(ev.intensity * 100).toFixed(0)}% INT</span>
        </div>
        <div style="color:#94a3b8; font-size:0.74rem;">${ev.description}</div>
        <div class="event-meta">
          <span>Game: ${ev.game_time_sec.toFixed(1)}s</span>
          <span>Round #${ev.video_round}</span>
        </div>
      `;

      if (domCache.eventsTicker.firstChild) {
        domCache.eventsTicker.insertBefore(evDiv, domCache.eventsTicker.firstChild);
      } else {
        domCache.eventsTicker.appendChild(evDiv);
      }
    }

    // Cap ticker DOM nodes so browser performance remains instantaneous
    while (domCache.eventsTicker.children.length > 30) {
      domCache.eventsTicker.removeChild(domCache.eventsTicker.lastChild);
    }

    if (domCache.eventCountBadge) {
      domCache.eventCountBadge.textContent = totalLoggedEvents;
    }
  }
}

function getGazePillClass(state) {
  switch (state) {
    case "FACING_TV": return "pill-facing-tv";
    case "LOOKING_DOWN": return "pill-looking-down";
    case "LOOKING_SIDEWAYS": return "pill-looking-sideways";
    case "FACING_AWAY": return "pill-facing-away";
    default: return "pill-lost";
  }
}

function getEventCssClass(type) {
  if (type.includes("HEAD")) return "head";
  if (type.includes("FACIAL")) return "facial";
  if (type.includes("POSTURE")) return "posture";
  if (type.includes("LOOK_AWAY")) return "away";
  return "disappeared";
}

function formatEventType(type) {
  return type.replace(/_/g, " ");
}

/* Control Actions */
async function triggerStart() {
  await fetch("/api/start", { method: "POST" });
}

async function triggerStop() {
  await fetch("/api/stop", { method: "POST" });
}

async function triggerCalibrate() {
  await fetch("/api/calibrate", { method: "POST" });
}

async function triggerSkip() {
  await fetch("/api/skip_video", { method: "POST" });
}

async function triggerReset() {
  if (confirm("Reset match session and clear all scores?")) {
    await fetch("/api/reset", { method: "POST" });
    lastLeaderboardJson = "";
    totalLoggedEvents = 0;
    if (domCache.eventCountBadge) domCache.eventCountBadge.textContent = "0";
    if (domCache.eventsTicker) {
      domCache.eventsTicker.innerHTML = '<div class="empty-state">No reaction events logged yet.</div>';
    }
  }
}

async function toggleHudOverlay() {
  try {
    const res = await fetch("/api/hud/toggle", { method: "POST" });
    const data = await res.json();
    isHudOverlayEnabled = data.show_decorations;
    updateHudButtonState();
  } catch (e) {
    console.error("Failed to toggle HUD decorations:", e);
  }
}

async function checkHudStatus() {
  try {
    const res = await fetch("/api/hud/status");
    const data = await res.json();
    isHudOverlayEnabled = data.show_decorations;
    updateHudButtonState();
  } catch (e) {
    console.error("Failed to fetch HUD status:", e);
  }
}

function updateHudButtonState() {
  if (!domCache.hudToggleBtn) return;
  if (isHudOverlayEnabled) {
    domCache.hudToggleBtn.classList.add("active");
    domCache.hudToggleBtn.textContent = "👁 HUD Overlays ON";
  } else {
    domCache.hudToggleBtn.classList.remove("active");
    domCache.hudToggleBtn.textContent = "👁 Overlays Minimal";
  }
}

async function onSensitivityChange(preset) {
  try {
    await fetch("/api/sensitivity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preset })
    });
    console.log("Sensitivity mode updated to:", preset);
  } catch (e) {
    console.error("Failed to update sensitivity:", e);
  }
}

/* ADB Modal */
async function openAdbModal() {
  document.getElementById("adbModal").style.display = "flex";
  refreshAdbStatus();
}

function closeAdbModal() {
  document.getElementById("adbModal").style.display = "none";
}

async function refreshAdbStatus() {
  const box = document.getElementById("adbDetails");
  box.textContent = "Querying connected ADB devices...";
  try {
    const res = await fetch("/api/adb/status");
    const data = await res.json();
    let text = `ADB Available: ${data.adb_available}\n`;
    text += `Binary: ${data.adb_path || 'Not installed'}\n\n`;
    text += `Connected Devices (${data.connected_devices.length}):\n`;
    data.connected_devices.forEach(d => {
      text += ` - ${d.serial} [${d.state}] ${d.info}\n`;
    });
    text += `\nActive Port Forwards:\n`;
    if (data.active_forwards.length === 0) {
      text += ` (None active yet)\n`;
    } else {
      data.active_forwards.forEach(f => {
        text += ` - ${f}\n`;
      });
    }
    box.textContent = text;
  } catch (e) {
    box.textContent = `Error: ${e.message}`;
  }
}

async function runAdbSetup() {
  const box = document.getElementById("adbDetails");
  box.textContent = "Configuring USB port forwarding for Phone 1 & Phone 2...";
  try {
    const res = await fetch("/api/adb/setup", { method: "POST" });
    const data = await res.json();
    box.textContent = JSON.stringify(data, null, 2);
    setTimeout(refreshAdbStatus, 1500);
  } catch (e) {
    box.textContent = `Setup Error: ${e.message}`;
  }
}

// Camera Management & Manual Selection
async function loadAvailableCameras() {
  try {
    const [camsRes, configRes] = await Promise.all([
      fetch("/api/cameras/available"),
      fetch("/api/config")
    ]);
    const available = await camsRes.json();
    const config = await configRes.json();
    const currentCams = config.cameras || {};

    for (let i = 1; i <= 3; i++) {
      const select = document.getElementById(`cam${i}Select`);
      if (!select) continue;

      const currentSource = String(currentCams[`cam${i}`]?.source || "");

      select.innerHTML = available.map(src => {
        const isSelected = String(src.id) === currentSource ? "selected" : "";
        return `<option value="${src.id}" ${isSelected}>${src.name}</option>`;
      }).join("");

      select.innerHTML += `<option value="custom">✏ Custom URL / Device Index...</option>`;
    }
  } catch (e) {
    console.error("Error loading camera options:", e);
  }
}

async function onCameraSelected(camId, selectedSource) {
  if (selectedSource === "custom") {
    const custom = prompt(`Enter custom device index (e.g. 0, 1) or stream URL for Cam ${camId}:`);
    if (custom) {
      selectedSource = custom.trim();
    } else {
      loadAvailableCameras();
      return;
    }
  }

  try {
    const res = await fetch("/api/cameras/assign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cam_id: camId, source: selectedSource })
    });
    const data = await res.json();
    if (data.success) {
      const img = document.getElementById(`cam${camId}Img`);
      if (img) img.src = `/api/stream/cam/${camId}?t=${Date.now()}`;
      console.log(`Cam ${camId} updated to ${selectedSource}`);
    }
  } catch (e) {
    console.error(`Failed to assign Cam ${camId}:`, e);
  }
}

async function swapCameras(camA, camB) {
  const selA = document.getElementById(`cam${camA}Select`);
  const selB = document.getElementById(`cam${camB}Select`);
  if (!selA || !selB) return;

  const srcA = selA.value;
  const srcB = selB.value;

  selA.value = srcB;
  selB.value = srcA;

  await Promise.all([
    onCameraSelected(camA, srcB),
    onCameraSelected(camB, srcA)
  ]);
}

// Initialize on DOM load
document.addEventListener("DOMContentLoaded", () => {
  initDomCache();
  initWebSocket();
  checkHudStatus();
  loadAvailableCameras();
});
