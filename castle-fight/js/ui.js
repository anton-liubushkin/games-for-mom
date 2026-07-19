/**
 * DOM wiring for screens and build panel.
 */

/**
 * @param {{
 *   onPlay: () => void,
 *   onRematch: () => void,
 *   onSelectBuilding: (id: string) => void
 * }} handlers
 */
export function createUi(handlers) {
  const start = document.getElementById("start-screen");
  const match = document.getElementById("match-screen");
  const end = document.getElementById("end-screen");
  const panel = document.getElementById("build-panel");
  const goldEl = document.getElementById("hud-gold");
  const lumberEl = document.getElementById("hud-lumber");
  const playerHp = document.getElementById("hud-player-hp");
  const aiHp = document.getElementById("hud-ai-hp");
  const aiLabel = document.getElementById("hud-ai-name");
  const endCard = document.getElementById("end-card");
  const endTitle = document.getElementById("end-title");

  document.getElementById("btn-play")?.addEventListener("click", () => handlers.onPlay());
  document.getElementById("btn-rematch")?.addEventListener("click", () => handlers.onRematch());

  function show(name) {
    start.classList.toggle("active", name === "start");
    match.classList.toggle("active", name === "match");
    end.classList.toggle("active", name === "end");
  }

  function buildPanel(human, selectedId, eco) {
    panel.innerHTML = "";
    for (const b of human.buildings) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "build-btn" + (selectedId === b.id ? " active" : "");
      btn.disabled = eco.gold < b.gold || eco.lumber < b.lumber;
      btn.innerHTML = `<span>[${b.hotkey}] ${b.name}</span><span class="cost">${b.gold}g / ${b.lumber}w · ${b.role}</span>`;
      btn.addEventListener("click", () => handlers.onSelectBuilding(b.id));
      panel.appendChild(btn);
    }
  }

  function updateHud(state) {
    goldEl.textContent = String(Math.floor(state.player.eco.gold));
    lumberEl.textContent = String(Math.floor(state.player.eco.lumber));
    playerHp.textContent = String(Math.max(0, Math.ceil(state.player.castleHp)));
    aiHp.textContent = String(Math.max(0, Math.ceil(state.ai.castleHp)));
    aiLabel.textContent = state.personality?.label ?? "AI";
    buildPanel(state.human, state.selectedBuildingId, state.player.eco);
  }

  function showEnd(winner) {
    const win = winner === "player";
    endCard.classList.toggle("win", win);
    endCard.classList.toggle("lose", !win);
    endTitle.textContent = win ? "Победа!" : "Поражение";
    show("end");
  }

  return { show, updateHud, showEnd };
}
