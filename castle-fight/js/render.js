const ROLE_COLORS = {
  tank: "#6b8f71",
  melee: "#4a7c59",
  ranged: "#3d6e8c",
  aa: "#2f6f8f",
  air: "#7a6bb5",
  siege: "#a67c52",
  support: "#c4a35a",
  tower: "#8a8a8a",
  legendary: "#b8860b",
};

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} state
 * @param {{ ghostCell?: {col:number,row:number}|null, ghostValid?: boolean }} ui
 */
export function render(ctx, state, ui = {}) {
  const { map } = state;
  ctx.clearRect(0, 0, map.width, map.height);

  // background
  const grad = ctx.createLinearGradient(0, 0, map.width, 0);
  grad.addColorStop(0, "#1e2a1c");
  grad.addColorStop(0.5, "#243024");
  grad.addColorStop(1, "#2a1e1e");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, map.width, map.height);

  // lanes
  for (const y of map.laneYs) {
    ctx.strokeStyle = "rgba(220, 200, 140, 0.35)";
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(60, y);
    ctx.lineTo(map.width - 60, y);
    ctx.stroke();
    ctx.strokeStyle = "rgba(90, 70, 40, 0.5)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(60, y);
    ctx.lineTo(map.width - 60, y);
    ctx.stroke();
  }

  drawCastle(ctx, map.playerCastle, state.player, "#5a8f6b");
  drawCastle(ctx, map.aiCastle, state.ai, "#a85a5a");

  if (state.selectedBuildingId) {
    drawGrid(ctx, state, "player", ui.ghostCell, ui.ghostValid);
  }

  for (const side of ["player", "ai"]) {
    for (const b of state[side].buildings) {
      drawBuilding(ctx, state, b);
    }
  }

  for (const u of state.units) {
    drawUnit(ctx, state, u);
  }
}

function drawCastle(ctx, rect, sideState, color) {
  ctx.fillStyle = color;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.strokeStyle = "#111";
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  const ratio = Math.max(0, sideState.castleHp / sideState.castleMaxHp);
  ctx.fillStyle = "#222";
  ctx.fillRect(rect.x, rect.y - 14, rect.w, 8);
  ctx.fillStyle = ratio > 0.35 ? "#7dcea0" : "#e74c3c";
  ctx.fillRect(rect.x, rect.y - 14, rect.w * ratio, 8);
}

function drawGrid(ctx, state, side, ghostCell, ghostValid) {
  const map = state.map;
  const o = side === "player" ? map.playerOrigin : map.aiOrigin;
  for (let row = 0; row < map.rows; row++) {
    for (let col = 0; col < map.cols; col++) {
      const x = o.x + col * map.cellSize;
      const y = o.y + row * map.cellSize;
      const key = `${col},${row}`;
      const occupied = state.occupied[side].has(key);
      ctx.strokeStyle = "rgba(255,255,255,0.25)";
      ctx.strokeRect(x, y, map.cellSize, map.cellSize);
      if (occupied) {
        ctx.fillStyle = "rgba(0,0,0,0.25)";
        ctx.fillRect(x, y, map.cellSize, map.cellSize);
      }
    }
  }
  if (ghostCell) {
    const x = o.x + ghostCell.col * map.cellSize;
    const y = o.y + ghostCell.row * map.cellSize;
    ctx.fillStyle = ghostValid ? "rgba(120, 200, 120, 0.45)" : "rgba(220, 80, 80, 0.45)";
    ctx.fillRect(x + 2, y + 2, map.cellSize - 4, map.cellSize - 4);
  }
}

function drawBuilding(ctx, state, b) {
  const def = state.buildingsById[b.defId];
  const color = ROLE_COLORS[def.role] || "#888";
  const s = state.map.cellSize - 10;
  ctx.fillStyle = color;
  ctx.fillRect(b.x - s / 2, b.y - s / 2, s, s);
  ctx.strokeStyle = "#111";
  ctx.strokeRect(b.x - s / 2, b.y - s / 2, s, s);
  ctx.fillStyle = "#fff";
  ctx.font = "11px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(def.hotkey, b.x, b.y + 4);
}

function drawUnit(ctx, state, u) {
  const st = state.unitsById[u.defId];
  const color = u.side === "player" ? "#7ec8e3" : "#e39b7e";
  ctx.beginPath();
  if (st.isAir) {
    ctx.moveTo(u.x, u.y - 8);
    ctx.lineTo(u.x + 8, u.y + 6);
    ctx.lineTo(u.x - 8, u.y + 6);
    ctx.closePath();
  } else if (st.attackType === "siege") {
    ctx.rect(u.x - 7, u.y - 7, 14, 14);
  } else {
    ctx.arc(u.x, u.y, 7, 0, Math.PI * 2);
  }
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = "#111";
  ctx.stroke();
  const ratio = u.hp / u.maxHp;
  ctx.fillStyle = "#222";
  ctx.fillRect(u.x - 10, u.y - 14, 20, 3);
  ctx.fillStyle = "#9fe870";
  ctx.fillRect(u.x - 10, u.y - 14, 20 * ratio, 3);
}
