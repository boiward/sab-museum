import { gridToScreen, TILE_W, TILE_H } from './utils.js';

// ── Tile colour palette ────────────────────────────────────────────────────
// top = upper diamond face, left/right = side depth faces.
// Add new tile types here; no other file needs changing.
const TILE_COLORS = {
  grass: {
    top:   '#2d5a1b',
    left:  '#1e3d12',
    right: '#162e0d',
  },
  flower: {
    top:   '#3a7a2a',
    left:  '#286b1a',
    right: '#1e5012',
  },
  path: {
    top:   '#8a7a6a',
    left:  '#6a5a4e',
    right: '#524538',
  },
  entrance: {
    top:   '#c8a830',
    left:  '#9a7e20',
    right: '#7a6018',
  },
  wall: {
    top:   '#7a6a5a',
    left:  '#5a4a3a',
    right: '#4a3a2a',
  },
  museumwall: {
    top:   '#cfc0a8',
    left:  '#9e9080',
    right: '#7a6e60',
  },
  water: {
    top:   '#2a5a8a',
    left:  '#1a3a6a',
    right: '#112850',
  },
  marble: {
    top:   '#d8d0c8',
    left:  '#a89880',
    right: '#887868',
  },
  carpet: {
    top:   '#6a1a3a',
    left:  '#4a1228',
    right: '#380e1e',
  },
};

const TILE_DEPTH = 8; // pixel height of the side depth faces
const WALL_HEIGHT = 34; // raised height in pixels for wall tiles

/** Darken/lighten a #rrggbb colour by amount (-60..60). */
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8)  & 255) + amt));
  const b = Math.max(0, Math.min(255, ( n        & 255) + amt));
  return `rgb(${r},${g},${b})`;
}

function tileRand(gx, gy) {
  let seed = ((gx * 73856093) ^ (gy * 19349663)) >>> 0;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx    = canvas.getContext('2d');
    this._time  = 0; // animation clock
    this.width  = window.innerWidth;
    this.height = window.innerHeight;

    // Static map pre-render cache: { map, canvas, minX, minY }
    this._mapCache = null;
    this._fade      = 0;      // zone transition fade (1 → 0)
    this._ambient   = 'exterior';
  }

  // ── Frame lifecycle ────────────────────────────────────────────────────────

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width  = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width  = Math.round(this.width  * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.canvas.style.width  = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    // Draw everything in CSS pixels; the transform handles HiDPI sharpness.
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = true;
    this._vignette = null;
  }

  clear(bgColor = '#0d1f0d') {
    this.ctx.fillStyle = bgColor;
    this.ctx.fillRect(0, 0, this.width, this.height);
  }

  tick(dt) {
    this._time += dt;
    if (this._fade > 0) this._fade = Math.max(0, this._fade - dt * 1.7);
  }

  triggerFade()  { this._fade = 1; }
  setAmbient(a)  { this._ambient = a; }

  // ── Map ────────────────────────────────────────────────────────────────────

  /** Pre-render the static tile grid of a zone into an offscreen canvas. */
  setMap(map) {
    if (!map) { this._mapCache = null; return; }
    if (this._mapCache?.map === map) return;

    const hw   = TILE_W / 2;
    const minX = -(map.rows - 1) * hw - hw;
    const maxX =  (map.cols - 1) * hw + hw;
    const minY = -WALL_HEIGHT - 16;
    const maxY =  (map.cols + map.rows - 2) * (TILE_H / 2) + TILE_H + TILE_DEPTH + 16;
    const off  = document.createElement('canvas');
    off.width  = maxX - minX;
    off.height = maxY - minY;
    const octx = off.getContext('2d');

    // Painter's order: back-to-front by (gx + gy)
    const tiles = [];
    for (let gy = 0; gy < map.rows; gy++) {
      for (let gx = 0; gx < map.cols; gx++) tiles.push([gx, gy]);
    }
    tiles.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]));

    for (const [gx, gy] of tiles) {
      const tile = map.getTile(gx, gy);
      if (!tile) continue;
      const x = (gx - gy) * hw - minX;
      const y = (gx + gy) * (TILE_H / 2) - minY;
      this._drawTileStatic(octx, x, y, tile.type, gx, gy);
    }

    this._mapCache = { map, canvas: off, minX, minY };
    this._buildMinimap(map);
  }

  /** Tiny isometric overview of the current zone for the minimap HUD. */
  _buildMinimap(map) {
    const s    = 0.12;
    const mw   = TILE_W * s, mh = TILE_H * s;
    const hw   = mw / 2, hh = mh / 2;
    const pad  = 8;
    const minX = -(map.rows - 1) * hw - hw;
    const maxX =  (map.cols - 1) * hw + hw;
    const minY = -(map.rows - 1) * hh * 0 - hh;
    const maxY =  (map.cols + map.rows - 2) * hh + mh + hh;
    const off  = document.createElement('canvas');
    off.width  = Math.ceil(maxX - minX + pad * 2);
    off.height = Math.ceil(maxY - minY + pad * 2);
    const octx = off.getContext('2d');

    const tiles = [];
    for (let gy = 0; gy < map.rows; gy++)
      for (let gx = 0; gx < map.cols; gx++) tiles.push([gx, gy]);
    tiles.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]));

    for (const [gx, gy] of tiles) {
      const tile = map.getTile(gx, gy);
      if (!tile) continue;
      const colors = TILE_COLORS[tile.type] ?? TILE_COLORS.grass;
      const x = (gx - gy) * hw - minX + pad;
      const y = (gx + gy) * hh - minY + pad;
      octx.beginPath();
      octx.moveTo(x, y - hh);
      octx.lineTo(x + hw, y);
      octx.lineTo(x, y + hh);
      octx.lineTo(x - hw, y);
      octx.closePath();
      octx.fillStyle = tile.type === 'wall' || tile.type === 'museumwall'
        ? shade(colors.top, 35)
        : colors.top;
      octx.fill();
    }

    this._miniCache = { map, canvas: off, minX: minX - pad, minY: minY - pad, hw, hh };
  }

  /** Draw the minimap in the top-right corner, with player & partner dots. */
  drawMinimap(map, player, remote) {
    if (!this._miniCache || this._miniCache.map !== map) return;
    const { canvas: mini, minX, minY, hw, hh } = this._miniCache;
    const ctx  = this.ctx;
    const pad  = 10;
    const panelW = mini.width + pad * 2;
    const panelH = mini.height + pad * 2;
    const px = this.width - panelW - 16;
    const py = 62;

    ctx.save();
    ctx.fillStyle = 'rgba(8, 8, 12, 0.62)';
    ctx.strokeStyle = 'rgba(200, 168, 48, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(px, py, panelW, panelH, 10);
    ctx.fill();
    ctx.stroke();

    ctx.drawImage(mini, px + pad, py + pad);

    const dot = (gx, gy, color, radius) => {
      const x = px + pad + (gx - gy) * hw - minX;
      const y = py + pad + (gx + gy) * hh - minY;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    if (remote) dot(remote.gx, remote.gy, '#ff8a7a', 3);
    dot(player.gx, player.gy, '#ffd75e', 3.6);
    ctx.restore();
  }

  drawMap(map, camera) {
    if (this._mapCache?.map !== map) this.setMap(map);
    if (!this._mapCache) return;
    const { canvas, minX, minY } = this._mapCache;
    this.ctx.drawImage(canvas, camera.offsetX + minX, camera.offsetY + minY);
    this._drawWaterShimmer(map, camera);
  }

  /** Subtle animated sparkles over water tiles. */
  _drawWaterShimmer(map, camera) {
    const ctx = this.ctx;
    const t   = this._time;
    for (let gy = 0; gy < map.rows; gy++) {
      for (let gx = 0; gx < map.cols; gx++) {
        if (map.getTile(gx, gy)?.type !== 'water') continue;
        const { x, y } = gridToScreen(gx, gy, camera.offsetX, camera.offsetY);
        if (x < -TILE_W || x > this.width + TILE_W || y < -TILE_H || y > this.height + TILE_H) continue;
        const phase = (gx * 1.7 + gy * 2.3);
        const a     = 0.10 + 0.08 * Math.sin(t * 1.8 + phase);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.strokeStyle = '#bfe6ff';
        ctx.lineWidth   = 1;
        ctx.beginPath();
        ctx.ellipse(x + Math.sin(t * 0.7 + phase) * 6, y + TILE_H / 2,
                    14, 4, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  _drawTileStatic(ctx, cx, cy, type, gx, gy) {
    const colors = TILE_COLORS[type] ?? TILE_COLORS.grass;
    const hw = TILE_W / 2;
    const hh = TILE_H / 2;
    const rand = tileRand(gx, gy);

    const isWall = type === 'wall' || type === 'museumwall';

    if (isWall) {
      const h = type === 'museumwall' ? WALL_HEIGHT : WALL_HEIGHT + 4;
      const topY = cy - h;
      const v = Math.round((rand() - 0.5) * 10);

      // Left side face (seamlessly meets the base tile)
      ctx.beginPath();
      ctx.moveTo(cx - hw, topY + hh);
      ctx.lineTo(cx,      topY + TILE_H);
      ctx.lineTo(cx,      cy + TILE_H);
      ctx.lineTo(cx - hw, cy + hh);
      ctx.closePath();
      ctx.fillStyle = colors.left;
      ctx.fill();

      // Right side face
      ctx.beginPath();
      ctx.moveTo(cx,      topY + TILE_H);
      ctx.lineTo(cx + hw, topY + hh);
      ctx.lineTo(cx + hw, cy + hh);
      ctx.lineTo(cx,      cy + TILE_H);
      ctx.closePath();
      ctx.fillStyle = colors.right;
      ctx.fill();

      // Face shading lines (stone blocks)
      ctx.strokeStyle = 'rgba(0,0,0,0.12)';
      ctx.lineWidth = 0.7;
      for (let k = 1; k <= 2; k++) {
        const yy = topY + k * (h / 3);
        ctx.beginPath();
        ctx.moveTo(cx - hw, yy + hh);
        ctx.lineTo(cx,      yy + TILE_H);
        ctx.lineTo(cx + hw, yy + hh);
        ctx.stroke();
      }

      // Top face
      ctx.beginPath();
      ctx.moveTo(cx,      topY);
      ctx.lineTo(cx + hw, topY + hh);
      ctx.lineTo(cx,      topY + TILE_H);
      ctx.lineTo(cx - hw, topY + hh);
      ctx.closePath();
      ctx.fillStyle = shade(colors.top, v + 14);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.10)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      return;
    }

    const v = Math.round((rand() - 0.5) * 12);
    const d = TILE_DEPTH;

    // Left side face
    ctx.beginPath();
    ctx.moveTo(cx - hw, cy + hh);
    ctx.lineTo(cx,      cy + TILE_H);
    ctx.lineTo(cx,      cy + TILE_H + d);
    ctx.lineTo(cx - hw, cy + hh + d);
    ctx.closePath();
    ctx.fillStyle = colors.left;
    ctx.fill();

    // Right side face
    ctx.beginPath();
    ctx.moveTo(cx,      cy + TILE_H);
    ctx.lineTo(cx + hw, cy + hh);
    ctx.lineTo(cx + hw, cy + hh + d);
    ctx.lineTo(cx,      cy + TILE_H + d);
    ctx.closePath();
    ctx.fillStyle = colors.right;
    ctx.fill();

    // Top face (diamond)
    ctx.beginPath();
    ctx.moveTo(cx,      cy);
    ctx.lineTo(cx + hw, cy + hh);
    ctx.lineTo(cx,      cy + TILE_H);
    ctx.lineTo(cx - hw, cy + hh);
    ctx.closePath();
    ctx.fillStyle   = shade(colors.top, v);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.15)';
    ctx.lineWidth   = 0.5;
    ctx.stroke();

    // ── Per-type surface detail ───────────────────────────────────────────
    if (type === 'grass' || type === 'flower') {
      const n = type === 'flower' ? 3 : 5;
      for (let i = 0; i < n; i++) {
        const rx = (rand() - 0.5) * 42;
        const ry = (rand() - 0.5) * 20;
        if (type === 'flower' && i < 2) {
          ctx.fillStyle = i === 0 ? '#f0d060' : '#e88aa8';
          ctx.beginPath();
          ctx.arc(cx + rx, cy + hh + ry, 1.8, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.strokeStyle = `rgba(${40 + Math.floor(rand() * 40)}, ${110 + Math.floor(rand() * 50)}, 30, 0.35)`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx + rx, cy + hh + ry);
          ctx.lineTo(cx + rx + (rand() - 0.5) * 4, cy + hh + ry - 4);
          ctx.stroke();
        }
      }
    } else if (type === 'path' || type === 'entrance') {
      for (let i = 0; i < 4; i++) {
        const rx = (rand() - 0.5) * 44;
        const ry = (rand() - 0.5) * 22;
        ctx.fillStyle = type === 'entrance' ? 'rgba(255,240,180,0.25)' : 'rgba(255,255,255,0.10)';
        ctx.beginPath();
        ctx.ellipse(cx + rx, cy + hh + ry, 3, 1.6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (type === 'water') {
      ctx.strokeStyle = 'rgba(180,225,255,0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx - 8, cy + hh - 2, 12, 4, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx + 10, cy + hh + 5, 9, 3, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (type === 'marble') {
      ctx.strokeStyle = 'rgba(150,130,110,0.20)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(cx - 18 + rand() * 10, cy + hh - 6);
      ctx.quadraticCurveTo(cx - 2, cy + hh + (rand() - 0.5) * 12, cx + 16, cy + hh + 6);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy + hh + 7);
      ctx.lineTo(cx + 12, cy + hh - 5);
      ctx.stroke();
    } else if (type === 'carpet') {
      ctx.strokeStyle = 'rgba(255,210,120,0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, cy + 6);
      ctx.lineTo(cx + 12, cy + hh);
      ctx.lineTo(cx, cy + TILE_H - 6);
      ctx.lineTo(cx - 12, cy + hh);
      ctx.closePath();
      ctx.stroke();
    }
  }

  // ── Objects & Characters (depth-sorted together) ───────────────────────────

  /**
   * Draws all objects and characters in correct depth order.
   * objectManager, characters, and interactionSystem are passed per frame.
   */
  drawWorld(objectManager, characters, camera, interactionSystem) {
    // Merge objects + characters into one list, sort back-to-front
    const objs  = objectManager.allSorted();
    const chars = [...characters].sort((a, b) => (a.gx + a.gy) - (b.gx + b.gy));

    // Interleave by depth (gx + gy)
    let oi = 0, ci = 0;
    while (oi < objs.length || ci < chars.length) {
      const oDepth = oi < objs.length  ? (objs[oi].gx  + objs[oi].gy)  : Infinity;
      const cDepth = ci < chars.length ? (chars[ci].gx + chars[ci].gy) : Infinity;

      if (oDepth <= cDepth) {
        this._drawObject(objs[oi], camera, interactionSystem);
        oi++;
      } else {
        this._drawCharacter(chars[ci], camera);
        ci++;
      }
    }
  }

  // ── Click cursor ──────────────────────────────────────────────────────────

  drawCursor(targetX, targetY, alpha, camera) {
    const { x, y } = gridToScreen(targetX, targetY, camera.offsetX, camera.offsetY);
    const ctx = this.ctx;
    const cx  = x;
    const cy  = y + TILE_H / 2;
    const hw  = TILE_W / 2;
    const hh  = TILE_H / 2;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(cx,      cy - hh);
    ctx.lineTo(cx + hw, cy);
    ctx.lineTo(cx,      cy + hh);
    ctx.lineTo(cx - hw, cy);
    ctx.closePath();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth   = 2;
    ctx.stroke();
    ctx.restore();
  }

  // ── Private: Object renderers ─────────────────────────────────────────────

  _drawObject(obj, camera, interactionSystem) {
    const { x, y } = gridToScreen(obj.gx, obj.gy, camera.offsetX, camera.offsetY);
    // Stand on the tile centre
    const sx = x;
    const sy = y + TILE_H / 2;

    const ctx = this.ctx;

    switch (obj.type) {
      case 'tree':    this._drawTree(ctx, sx, sy);           break;
      case 'bush':    this._drawBush(ctx, sx, sy);           break;
      case 'bench':   this._drawBench(ctx, sx, sy);          break;
      case 'lamp':    this._drawLamp(ctx, sx, sy);           break;
      case 'portal':  this._drawPortal(ctx, sx, sy);         break;
      case 'column':  this._drawColumn(ctx, sx, sy);         break;
      case 'stair':   this._drawStair(ctx, sx, sy);          break;
      case 'vase':    this._drawVase(ctx, sx, sy);           break;
      case 'painting':
        const highlighted = interactionSystem?.nearPainting === obj;
        this._drawPainting(ctx, sx, sy, obj, highlighted);
        break;
    }
  }

  _drawTree(ctx, sx, sy) {
    // Ground shadow
    ctx.beginPath();
    ctx.ellipse(sx, sy + 1, 20, 8, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fill();

    // Trunk with gradient
    const trunkGrad = ctx.createLinearGradient(sx - 4, sy, sx + 4, sy);
    trunkGrad.addColorStop(0, '#3e2710');
    trunkGrad.addColorStop(0.5, '#6a4520');
    trunkGrad.addColorStop(1, '#4a2f14');
    ctx.fillStyle = trunkGrad;
    ctx.fillRect(sx - 4, sy - 28, 8, 28);

    // Canopy sways gently in the wind
    const sway = Math.sin(this._time * 1.1 + sx * 0.04 + sy * 0.02) * 2.2;

    // Dark shadow under canopy
    ctx.beginPath();
    ctx.ellipse(sx + sway * 0.5, sy - 20, 18, 8, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fill();

    // Lower canopy
    ctx.beginPath();
    ctx.ellipse(sx + sway, sy - 30, 21, 16, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#245214';
    ctx.fill();

    // Mid canopy
    ctx.beginPath();
    ctx.ellipse(sx - 5 + sway, sy - 38, 16, 13, -0.3, 0, Math.PI * 2);
    ctx.fillStyle = '#357a1e';
    ctx.fill();

    // Upper canopy highlight
    ctx.beginPath();
    ctx.ellipse(sx - 4 + sway, sy - 45, 11, 9, -0.3, 0, Math.PI * 2);
    ctx.fillStyle = '#4a9626';
    ctx.fill();

    // Top highlight
    ctx.beginPath();
    ctx.ellipse(sx - 5 + sway, sy - 50, 6, 5, -0.3, 0, Math.PI * 2);
    ctx.fillStyle = '#63b634';
    ctx.fill();
  }

  _drawBush(ctx, sx, sy) {
    ctx.beginPath();
    ctx.ellipse(sx, sy - 10, 14, 10, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#2a6a18';
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(sx - 6, sy - 14, 10, 8, -0.3, 0, Math.PI * 2);
    ctx.fillStyle = '#389020';
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(sx + 4, sy - 16, 8, 7, 0.2, 0, Math.PI * 2);
    ctx.fillStyle = '#44a828';
    ctx.fill();
  }

  _drawBench(ctx, sx, sy) {
    // Legs
    ctx.fillStyle = '#6a4020';
    ctx.fillRect(sx - 14, sy - 2, 4, 8);
    ctx.fillRect(sx + 10, sy - 2, 4, 8);

    // Back support
    ctx.fillStyle = '#8b5a28';
    ctx.fillRect(sx - 14, sy - 16, 4, 14);
    ctx.fillRect(sx + 10, sy - 16, 4, 14);

    // Seat slats
    ctx.fillStyle = '#a06030';
    ctx.fillRect(sx - 16, sy - 6, 32, 4);
    ctx.fillStyle = '#b87040';
    ctx.fillRect(sx - 16, sy - 10, 32, 3);

    // Back rest
    ctx.fillStyle = '#a06030';
    ctx.fillRect(sx - 14, sy - 20, 28, 4);
  }

  _drawLamp(ctx, sx, sy) {
    // Pole
    ctx.fillStyle = '#606878';
    ctx.fillRect(sx - 2, sy - 44, 4, 44);

    // Base plate
    ctx.fillStyle = '#484e58';
    ctx.fillRect(sx - 6, sy - 2, 12, 4);

    // Lamp arm
    ctx.fillStyle = '#606878';
    ctx.fillRect(sx, sy - 44, 10, 3);

    // Warm glow (flickers softly)
    const flicker = 0.85 + 0.15 * Math.sin(this._time * 3 + sx * 0.1);
    const glow = ctx.createRadialGradient(sx + 10, sy - 44, 2, sx + 10, sy - 44, 34 * flicker);
    glow.addColorStop(0, `rgba(255, 232, 140, ${0.32 * flicker})`);
    glow.addColorStop(0.4, `rgba(255, 220, 120, ${0.12 * flicker})`);
    glow.addColorStop(1, 'rgba(255, 220, 120, 0)');
    ctx.beginPath();
    ctx.arc(sx + 10, sy - 44, 34 * flicker, 0, Math.PI * 2);
    ctx.fillStyle = glow;
    ctx.fill();

    // Lamp head
    ctx.beginPath();
    ctx.arc(sx + 10, sy - 44, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#fff3b0';
    ctx.fill();

    // Lamp housing
    ctx.beginPath();
    ctx.moveTo(sx + 2, sy - 38);
    ctx.lineTo(sx + 18, sy - 38);
    ctx.lineTo(sx + 20, sy - 44);
    ctx.lineTo(sx, sy - 44);
    ctx.closePath();
    ctx.fillStyle = '#484e58';
    ctx.fill();
  }

  _drawPortal(ctx, sx, sy) {
    const t    = this._time;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.5);
    const hw   = TILE_W / 2 * 0.75;
    const hh   = TILE_H / 2 * 0.75;

    ctx.save();

    // Glow fill
    ctx.beginPath();
    ctx.moveTo(sx,      sy - hh);
    ctx.lineTo(sx + hw, sy);
    ctx.lineTo(sx,      sy + hh);
    ctx.lineTo(sx - hw, sy);
    ctx.closePath();
    ctx.fillStyle = `rgba(80, 180, 255, ${0.15 + 0.15 * pulse})`;
    ctx.fill();

    // Animated border
    ctx.strokeStyle = `rgba(100, 200, 255, ${0.6 + 0.4 * pulse})`;
    ctx.lineWidth   = 2;
    ctx.stroke();

    // Floating particles
    for (let i = 0; i < 4; i++) {
      const angle  = t * 1.5 + (i * Math.PI / 2);
      const radius = 12 + 4 * Math.sin(t * 3 + i);
      const px     = sx + Math.cos(angle) * radius * 0.7;
      const py     = sy + Math.sin(angle) * radius * 0.35;
      ctx.beginPath();
      ctx.arc(px, py, 2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(150, 220, 255, ${0.7 * pulse})`;
      ctx.fill();
    }

    ctx.restore();
  }

  _drawPainting(ctx, sx, sy, obj, highlighted) {
    const fw = 46; // frame outer width
    const fh = 38; // frame outer height
    const fy = sy - 54; // vertical position (above tile center)
    // Small horizontal offset based on wall-facing direction
    const offX = obj.facing === 'sw' ? -5 : obj.facing === 'se' ? 5 : 0;
    const px = sx + offX;

    // Soft gallery spotlight behind the frame
    const spot = ctx.createRadialGradient(px, fy + fh / 2, 4, px, fy + fh / 2, 52);
    const spotA = highlighted ? 0.30 : 0.14;
    spot.addColorStop(0, `rgba(255, 226, 150, ${spotA})`);
    spot.addColorStop(1, 'rgba(255, 226, 150, 0)');
    ctx.beginPath();
    ctx.arc(px, fy + fh / 2, 52, 0, Math.PI * 2);
    ctx.fillStyle = spot;
    ctx.fill();

    // Drop shadow
    ctx.save();
    ctx.shadowColor   = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur    = 10;
    ctx.shadowOffsetX = 3;
    ctx.shadowOffsetY = 4;

    // Outer frame (gold gradient)
    const frameGrad = ctx.createLinearGradient(px - fw / 2 - 3, fy - 3, px + fw / 2 + 3, fy + fh + 3);
    if (highlighted) {
      frameGrad.addColorStop(0, '#ffe98a');
      frameGrad.addColorStop(0.5, '#e6c04a');
      frameGrad.addColorStop(1, '#b8901e');
    } else {
      frameGrad.addColorStop(0, '#d8b048');
      frameGrad.addColorStop(0.5, '#b8901e');
      frameGrad.addColorStop(1, '#7e5c12');
    }
    ctx.fillStyle = frameGrad;
    ctx.fillRect(px - fw / 2 - 3, fy - 3, fw + 6, fh + 6);
    ctx.restore();

    // Inner frame bevel
    ctx.fillStyle = '#6e4d0c';
    ctx.fillRect(px - fw / 2 - 1, fy - 1, fw + 2, fh + 2);

    // Canvas surface
    ctx.fillStyle = '#f0ebe0';
    ctx.fillRect(px - fw / 2, fy, fw, fh);

    // Try to draw the cached image
    const img = obj._cachedImage;
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(px - fw / 2, fy, fw, fh);
      ctx.clip();
      ctx.drawImage(img, px - fw / 2, fy, fw, fh);
      ctx.restore();
    } else {
      // Placeholder — decorative stripes suggesting an unknown artwork
      const stripeColors = ['#c8a060', '#a07840', '#806028', '#c8a060'];
      const sh = fh / stripeColors.length;
      stripeColors.forEach((color, i) => {
        ctx.fillStyle = color;
        ctx.fillRect(px - fw / 2, fy + i * sh, fw, sh);
      });
      ctx.fillStyle   = 'rgba(255,255,255,0.55)';
      ctx.font        = 'bold 16px monospace';
      ctx.textAlign   = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', px, fy + fh / 2);
    }

    // Glass sheen sweeping slowly across the canvas
    const sheenX = px - fw / 2 + ((this._time * 14 + (obj.gx * 17 + obj.gy * 29)) % (fw + 24)) - 12;
    ctx.save();
    ctx.beginPath();
    ctx.rect(px - fw / 2, fy, fw, fh);
    ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth   = 6;
    ctx.beginPath();
    ctx.moveTo(sheenX, fy - 2);
    ctx.lineTo(sheenX + 12, fy + fh + 2);
    ctx.stroke();
    ctx.restore();

    // Highlight ring when player is nearby
    if (highlighted) {
      ctx.strokeStyle = '#ffe98a';
      ctx.lineWidth   = 2.5;
      ctx.strokeRect(px - fw / 2 - 4, fy - 4, fw + 8, fh + 8);

      const glow = 0.35 + 0.25 * Math.sin(this._time * 4);
      ctx.strokeStyle = `rgba(255, 240, 80, ${glow})`;
      ctx.lineWidth   = 5;
      ctx.strokeRect(px - fw / 2 - 6, fy - 6, fw + 12, fh + 12);
    }

    // Plaque with number below the frame
    if (obj.artworkId) {
      const num = obj.artworkId.replace(/\D/g, '');
      if (num) {
        const plateW = 24;
        const plateY = fy + fh + 8;
        ctx.fillStyle = highlighted ? 'rgba(200,168,48,0.75)' : 'rgba(40,32,20,0.65)';
        ctx.beginPath();
        ctx.roundRect(px - plateW / 2, plateY, plateW, 11, 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(200,168,48,0.5)';
        ctx.lineWidth = 0.6;
        ctx.stroke();
        ctx.fillStyle    = highlighted ? '#1a1408' : 'rgba(240,226,180,0.8)';
        ctx.font         = 'bold 8px monospace';
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`#${num}`, px, plateY + 5.5);
      }
    }
  }

  _drawColumn(ctx, sx, sy) {
    // Base slab
    ctx.fillStyle = '#b0a898';
    ctx.fillRect(sx - 10, sy - 2, 20, 7);
    // Left depth face
    ctx.fillStyle = '#887870';
    ctx.fillRect(sx - 12, sy, 4, 5);
    // Right depth face
    ctx.fillStyle = '#988880';
    ctx.fillRect(sx + 8, sy, 4, 5);

    // Shaft
    ctx.fillStyle = '#d0c8c0';
    ctx.fillRect(sx - 7, sy - 46, 14, 44);
    // Shaft shadow (left)
    ctx.fillStyle = '#a09890';
    ctx.fillRect(sx - 7, sy - 46, 3, 44);
    // Shaft highlight (right)
    ctx.fillStyle = '#e0d8d0';
    ctx.fillRect(sx + 4, sy - 46, 3, 44);

    // Capital (decorative top)
    ctx.fillStyle = '#c8c0b8';
    ctx.fillRect(sx - 11, sy - 50, 22, 5);
    // Capital depth
    ctx.fillStyle = '#908880';
    ctx.fillRect(sx - 11, sy - 45, 22, 2);
    // Very top slab
    ctx.fillStyle = '#d8d0c8';
    ctx.fillRect(sx - 9, sy - 54, 18, 4);
  }

  _drawStair(ctx, sx, sy) {
    // Isometric staircase — 5 steps ascending to the back of the scene
    const numSteps = 5;
    const stepH    = 6;  // pixels each step rises
    const stepDepth = 4; // isometric depth of each step's face

    for (let i = 0; i < numSteps; i++) {
      const rise  = i * stepH;
      const inset = i * 4; // each higher step is narrower / retreated
      const w     = TILE_W * 0.85 - inset * 1.5;
      const topY  = sy - rise - stepDepth;
      const light = 160 + i * 8;

      // Top face of step
      ctx.fillStyle = `rgb(${light}, ${light - 6}, ${light - 14})`;
      ctx.beginPath();
      ctx.moveTo(sx,          topY - stepDepth);
      ctx.lineTo(sx + w / 2,  topY);
      ctx.lineTo(sx,          topY + stepDepth);
      ctx.lineTo(sx - w / 2,  topY);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.15)';
      ctx.lineWidth = 0.5;
      ctx.stroke();

      // Front face of step
      ctx.fillStyle = `rgb(${light - 30}, ${light - 36}, ${light - 44})`;
      ctx.beginPath();
      ctx.moveTo(sx - w / 2,  topY);
      ctx.lineTo(sx,          topY + stepDepth);
      ctx.lineTo(sx,          topY + stepDepth + stepH);
      ctx.lineTo(sx - w / 2,  topY + stepH);
      ctx.closePath();
      ctx.fill();

      // Right face of step
      ctx.fillStyle = `rgb(${light - 20}, ${light - 26}, ${light - 34})`;
      ctx.beginPath();
      ctx.moveTo(sx,          topY + stepDepth);
      ctx.lineTo(sx + w / 2,  topY);
      ctx.lineTo(sx + w / 2,  topY + stepH);
      ctx.lineTo(sx,          topY + stepDepth + stepH);
      ctx.closePath();
      ctx.fill();
    }
  }

  _drawVase(ctx, sx, sy) {
    // Pot base
    ctx.fillStyle = '#7a5a28';
    ctx.fillRect(sx - 7, sy - 4, 14, 5);

    // Vase body (ellipse approximated as rect with rounded feel)
    const grad = ctx.createLinearGradient(sx - 9, sy - 24, sx + 9, sy - 24);
    grad.addColorStop(0,   '#6a4a18');
    grad.addColorStop(0.3, '#a07830');
    grad.addColorStop(1,   '#7a5a20');
    ctx.beginPath();
    ctx.ellipse(sx, sy - 18, 9, 16, 0, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Vase rim
    ctx.beginPath();
    ctx.ellipse(sx, sy - 32, 6, 3, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#5a3a10';
    ctx.fill();

    // Plant / greenery
    ctx.fillStyle = '#1a5a10';
    ctx.beginPath();
    ctx.ellipse(sx - 6, sy - 38, 9, 5, -0.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#28821a';
    ctx.beginPath();
    ctx.ellipse(sx + 4, sy - 42, 8, 5, 0.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#3aaa22';
    ctx.beginPath();
    ctx.ellipse(sx - 1, sy - 46, 6, 4, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // ── Character dispatch ────────────────────────────────────────────────────

  _drawCharacter(char, camera) {
    const sx   = char.sx + camera.offsetX;
    const sy   = char.sy + camera.offsetY + TILE_H / 2;
    const bobY = char.moving ? -Math.abs(Math.sin(char.walkFrame * Math.PI / 2)) * 1.6 : 0;
    const ctx  = this.ctx;

    // Soft contact shadow on the ground
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(sx, sy + 3, 15, 6, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fill();
    ctx.restore();

    // Deterministic periodic blink per character
    const blinkCycle = (this._time + (char.gx ?? 0) * 0.37 + (char.gy ?? 0) * 0.23) % 4.3;
    const blink = blinkCycle > 4.14;

    ctx.save();
    ctx.translate(sx, sy + bobY);

    // Character artwork drawn slightly larger for readability
    ctx.save();
    ctx.scale(1.3, 1.3);
    if (!char.moving) {
      const breathe = 1 + Math.sin(this._time * 1.8 + sx * 0.02) * 0.010;
      ctx.scale(1, breathe);
    }
    if (char.characterStyle === 'edwdw') {
      this._drawEdwdw(ctx, char.facing, char.walkFrame, char.moving, blink);
    } else if (char.characterStyle === 'sabibi') {
      this._drawSabibi(ctx, char.facing, char.walkFrame, char.moving, blink);
    } else {
      this._drawGenericChar(ctx, char);
    }
    ctx.restore();

    // Name tag for remote player
    if (char.id === 'remote' && char.name) {
      ctx.font         = 'bold 11px sans-serif';
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'middle';
      const label      = char.name;
      const tw         = ctx.measureText(label).width;
      ctx.fillStyle    = 'rgba(12,10,18,0.72)';
      ctx.beginPath();
      ctx.roundRect(-(tw / 2) - 6, -122, tw + 12, 18, 9);
      ctx.fill();
      ctx.strokeStyle = 'rgba(200,168,48,0.45)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.fillStyle = '#f2e8cf';
      ctx.fillText(label, 0, -112.5);
    }

    // Emoji flotante — sube y se desvanece en 2 segundos
    if (char.activeEmoji) {
      const { glyph, age } = char.activeEmoji;
      const progress = age / 2.0;
      const floatY   = -142 - progress * 36;
      const alpha    = progress < 0.65 ? 1 : 1 - ((progress - 0.65) / 0.35);
      const scale    = progress < 0.12 ? progress / 0.12 : 1;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font        = `${Math.round(22 * scale)}px 'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif`;
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(glyph, 0, floatY);
      ctx.restore();
    }

    ctx.restore();
  }

  // ── Edwdw — detailed character ─────────────────────────────────────────────
  // Young man with long dark hair, short low ponytail, side strands, rounded
  // glasses; jeans, t-shirt and an open short-sleeved shirt worn over it.

  _drawEdwdw(ctx, facing, walkFrame, moving, blink = false) {
    const isFront = facing === 'se' || facing === 'sw';
    const flip    = (facing === 'sw' || facing === 'nw') ? -1 : 1;
    ctx.save();
    ctx.scale(flip, 1);
    if (isFront) this._edwdwFront(ctx, walkFrame, moving, blink);
    else         this._edwdwBack(ctx, walkFrame, moving, blink);
    ctx.restore();
  }

  _edwdwFront(ctx, walkFrame, moving, blink = false) {
    const t       = this._time;
    const swing   = moving ? Math.sin(walkFrame * Math.PI / 2) : 0;
    const stepL   = moving ? Math.max(0,  swing) : 0;
    const stepR   = moving ? Math.max(0, -swing) : 0;
    const swayX   = moving ? swing * 1.0 : Math.sin(t * 1.1) * 0.3;
    const hairSway = moving ? swing * 1.4 : Math.sin(t * 1.3) * 0.6;
    const rim     = this._ambient === 'museum' ? '#ffe4a8' : '#d4ecff';

    // ── Jeans & sneakers ─────────────────────────────────────────────────
    const drawLeg = (x, lift, side) => {
      const ankleY = -2 - lift * 2.2;
      const jeans = ctx.createLinearGradient(x - 3, 0, x + 3, 0);
      jeans.addColorStop(0,    '#2c4a74');
      jeans.addColorStop(0.45, '#4272a8');
      jeans.addColorStop(0.8,  '#5587bd');
      jeans.addColorStop(1,    '#3c6596');
      ctx.fillStyle = jeans;
      ctx.beginPath();
      ctx.roundRect(x - 2.9, -17, 5.8, Math.max(4, ankleY + 17), 2.0);
      ctx.fill();

      // Denim seam / fade
      ctx.strokeStyle = 'rgba(28,52,86,0.55)';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(x - 1.4, -15);
      ctx.lineTo(x - 1.2, ankleY + 1);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(180,210,240,0.25)';
      ctx.beginPath();
      ctx.moveTo(x + 1.6, -14);
      ctx.lineTo(x + 1.4, ankleY - 1);
      ctx.stroke();

      // Sneaker
      ctx.fillStyle = '#e9e6e0';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.5, ankleY + 0.4, 3.9, 2.3, side * 0.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(110,105,100,0.65)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
      // Sole
      ctx.strokeStyle = '#8f8a84';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(x - 2.6 + side * 0.5, ankleY + 1.7);
      ctx.quadraticCurveTo(x + side * 0.5, ankleY + 2.4, x + 2.8 + side * 0.5, ankleY + 1.5);
      ctx.stroke();
      // Toe cap shade
      ctx.fillStyle = 'rgba(140,135,130,0.25)';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.6, ankleY + 0.9, 2.2, 1.0, 0, 0, Math.PI * 2);
      ctx.fill();
    };
    drawLeg(-4.2, stepR, -1);
    drawLeg( 4.2, stepL,  1);

    // ── Arms — short shirt sleeves over bare forearms ────────────────────
    const drawArm = (shoulderX, angle) => {
      ctx.save();
      ctx.translate(shoulderX, -42.5);
      ctx.rotate(angle);

      // Forearm (skin)
      const skin = ctx.createLinearGradient(-2, 8, 2, 20);
      skin.addColorStop(0, '#f9ddbb');
      skin.addColorStop(0.65, '#f0c59b');
      skin.addColorStop(1, '#dca97e');
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.moveTo(-2.1, 8);
      ctx.quadraticCurveTo(-2.0, 14, -1.7, 19.4);
      ctx.quadraticCurveTo(0, 21, 1.7, 19.4);
      ctx.quadraticCurveTo(2.0, 14, 2.1, 8);
      ctx.closePath();
      ctx.fill();

      // Hand
      const handGrad = ctx.createRadialGradient(-0.5, 20.4, 0.3, 0, 21, 2.8);
      handGrad.addColorStop(0, '#fbe2c2');
      handGrad.addColorStop(1, '#dca97e');
      ctx.fillStyle = handGrad;
      ctx.beginPath();
      ctx.ellipse(0, 21.6, 2.5, 2.7, 0, 0, Math.PI * 2);
      ctx.fill();

      // Short overshirt sleeve
      const sleeve = ctx.createLinearGradient(-3.2, 0, 3.2, 0);
      sleeve.addColorStop(0,   '#33564f');
      sleeve.addColorStop(0.5, '#4a756a');
      sleeve.addColorStop(1,   '#5f9185');
      ctx.fillStyle = sleeve;
      ctx.beginPath();
      ctx.moveTo(-3.3, 0);
      ctx.quadraticCurveTo(-3.8, 5, -3.2, 9.6);
      ctx.quadraticCurveTo(0, 10.8, 3.2, 9.6);
      ctx.quadraticCurveTo(3.6, 5, 3.3, 0);
      ctx.closePath();
      ctx.fill();
      // Sleeve hem highlight
      ctx.strokeStyle = 'rgba(210,235,225,0.35)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(-3.1, 9.2);
      ctx.quadraticCurveTo(0, 10.3, 3.1, 9.2);
      ctx.stroke();

      ctx.restore();
    };
    drawArm(-10.3,  swing * 0.30);
    drawArm( 10.3, -swing * 0.30);

    // ── T-shirt ───────────────────────────────────────────────────────────
    const tee = ctx.createLinearGradient(-8, 0, 8, 0);
    tee.addColorStop(0,    '#cfcbc4');
    tee.addColorStop(0.5,  '#eae6de');
    tee.addColorStop(1,    '#f8f5ee');
    ctx.fillStyle = tee;
    ctx.beginPath();
    ctx.moveTo(-7.6, -44.4);
    ctx.quadraticCurveTo(0, -46.6, 7.6, -44.4);
    ctx.lineTo(7.8, -17.4);
    ctx.quadraticCurveTo(0, -16.2, -7.8, -17.4);
    ctx.closePath();
    ctx.fill();
    // Tee fold shadow
    ctx.strokeStyle = 'rgba(120,115,108,0.28)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-4.4, -26);
    ctx.quadraticCurveTo(-3.8, -21, -4.2, -18);
    ctx.moveTo(4.2, -30);
    ctx.quadraticCurveTo(4.6, -24, 4.0, -19);
    ctx.stroke();
    // Neckline
    ctx.strokeStyle = 'rgba(140,132,122,0.65)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-3.4, -44.2);
    ctx.quadraticCurveTo(0, -41.8, 3.4, -44.2);
    ctx.stroke();

    // ── Open short-sleeved overshirt ──────────────────────────────────────
    const shirtLeft = ctx.createLinearGradient(-11, 0, -2, 0);
    shirtLeft.addColorStop(0, '#2f5049');
    shirtLeft.addColorStop(0.6, '#406b61');
    shirtLeft.addColorStop(1, '#4d7d72');

    // Left panel
    ctx.fillStyle = shirtLeft;
    ctx.beginPath();
    ctx.moveTo(-8.6, -45.2);
    ctx.quadraticCurveTo(-4.8, -46.4, -3.4, -45.6);
    ctx.quadraticCurveTo(-3.0, -32, -3.6, -18.4);
    ctx.quadraticCurveTo(-6.4, -19.6, -9.0, -20.8);
    ctx.quadraticCurveTo(-8.8, -33, -8.6, -45.2);
    ctx.closePath();
    ctx.fill();
    // Right panel
    const shirtRight = ctx.createLinearGradient(2, 0, 11, 0);
    shirtRight.addColorStop(0, '#4e7e73');
    shirtRight.addColorStop(0.55, '#5f9488');
    shirtRight.addColorStop(1, '#79b0a2');
    ctx.fillStyle = shirtRight;
    ctx.beginPath();
    ctx.moveTo(8.6, -45.2);
    ctx.quadraticCurveTo(4.8, -46.4, 3.4, -45.6);
    ctx.quadraticCurveTo(3.0, -32, 3.6, -18.4);
    ctx.quadraticCurveTo(6.4, -19.6, 9.0, -20.8);
    ctx.quadraticCurveTo(8.8, -33, 8.6, -45.2);
    ctx.closePath();
    ctx.fill();

    // Shirt folds
    ctx.strokeStyle = 'rgba(20,40,36,0.35)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-7.0, -36);
    ctx.quadraticCurveTo(-6.4, -27, -7.2, -21);
    ctx.moveTo(7.2, -34);
    ctx.quadraticCurveTo(6.8, -27, 7.4, -21.4);
    ctx.stroke();
    // Buttons on plackets
    ctx.fillStyle = '#e6e2d8';
    for (const by of [-38, -30, -23]) {
      ctx.beginPath();
      ctx.arc(-4.0, by, 0.85, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(4.0, by, 0.85, 0, Math.PI * 2);
      ctx.fill();
    }
    // Shirt collar
    ctx.fillStyle = '#3a6157';
    ctx.beginPath();
    ctx.moveTo(-8.4, -45.2);
    ctx.lineTo(-3.6, -46.6);
    ctx.lineTo(-4.8, -42.4);
    ctx.lineTo(-7.6, -42.0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#56877b';
    ctx.beginPath();
    ctx.moveTo(8.4, -45.2);
    ctx.lineTo(3.6, -46.6);
    ctx.lineTo(4.8, -42.4);
    ctx.lineTo(7.6, -42.0);
    ctx.closePath();
    ctx.fill();

    // Warm rim light on the right edge of the shirt
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.moveTo(7.8, -45);
    ctx.lineTo(9.0, -20.8);
    ctx.lineTo(8.2, -21.2);
    ctx.lineTo(7.1, -44.6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // ── Neck ──────────────────────────────────────────────────────────────
    const skinGrad = ctx.createLinearGradient(-6, -64, 6, -44);
    skinGrad.addColorStop(0, '#fbe2c2');
    skinGrad.addColorStop(0.6, '#f1c99f');
    skinGrad.addColorStop(1, '#dea97e');
    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.roundRect(-2.5, -49.6, 5, 5.6, 1.6);
    ctx.fill();
    ctx.fillStyle = 'rgba(150,95,62,0.22)';
    ctx.beginPath();
    ctx.ellipse(0, -48.2, 2.4, 1.0, 0, 0, Math.PI * 2);
    ctx.fill();

    // ── Head ──────────────────────────────────────────────────────────────
    const hx = 0.3, hy = -56.4;
    // Ears
    ctx.fillStyle = '#e9bd93';
    ctx.beginPath();
    ctx.ellipse(hx - 8.0, hy + 1.2, 1.5, 2.0, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(hx + 8.0, hy + 1.2, 1.4, 1.9, 0, 0, Math.PI * 2);
    ctx.fill();

    // Back hair silhouette behind the face (kept above the jawline)
    ctx.fillStyle = '#1b1008';
    ctx.beginPath();
    ctx.ellipse(hx, hy - 3.0, 8.9, 10.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Face
    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.ellipse(hx, hy, 8.0, 8.9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(160,102,68,0.35)';
    ctx.lineWidth = 0.6;
    ctx.stroke();

    // ── Long dark hair: parted fringe + side strands ──────────────────────
    const hairGrad = ctx.createLinearGradient(hx - 8, hy - 11, hx + 8, hy + 2);
    hairGrad.addColorStop(0, '#3a2412');
    hairGrad.addColorStop(0.45, '#24140a');
    hairGrad.addColorStop(1, '#140b05');

    // Hair cap with a soft parted fringe falling over the forehead
    ctx.fillStyle = hairGrad;
    ctx.beginPath();
    ctx.moveTo(hx - 8.6, hy - 1.0);
    ctx.bezierCurveTo(hx - 9.4, hy - 7.6, hx - 5.2, hy - 11.8, hx + 0.4, hy - 11.6);
    ctx.bezierCurveTo(hx + 6.2, hy - 11.4, hx + 9.4, hy - 7.0, hx + 8.6, hy - 0.8);
    ctx.bezierCurveTo(hx + 7.8, hy - 4.0, hx + 5.2, hy - 6.6, hx + 1.2, hy - 6.6);
    ctx.bezierCurveTo(hx - 1.6, hy - 6.6, hx - 3.4, hy - 8.8, hx - 4.4, hy - 9.8);
    ctx.bezierCurveTo(hx - 6.2, hy - 7.2, hx - 7.4, hy - 4.4, hx - 8.6, hy - 1.0);
    ctx.closePath();
    ctx.fill();

    // Loose side locks framing the temples (short, ending beside the cheeks)
    ctx.fillStyle = '#201209';
    const strandL = hx - 7.6;
    const strandR = hx + 7.6;
    ctx.beginPath();
    ctx.moveTo(strandL - 0.6, hy - 4.6);
    ctx.bezierCurveTo(strandL - 1.8, hy + 0.4, strandL - 1.6 + hairSway * 0.2, hy + 4.0, strandL - 0.8 + hairSway * 0.4, hy + 7.2);
    ctx.quadraticCurveTo(strandL + 0.8 + hairSway * 0.4, hy + 4.6, strandL + 0.4, hy + 0.4);
    ctx.bezierCurveTo(strandL + 0.2, hy - 1.6, strandL + 0.2, hy - 3.4, strandL + 0.6, hy - 4.4);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(strandR + 0.6, hy - 4.6);
    ctx.bezierCurveTo(strandR + 1.8, hy + 0.4, strandR + 1.6 + hairSway * 0.2, hy + 4.0, strandR + 0.8 + hairSway * 0.4, hy + 7.2);
    ctx.quadraticCurveTo(strandR - 0.8 + hairSway * 0.4, hy + 4.6, strandR - 0.4, hy + 0.4);
    ctx.bezierCurveTo(strandR - 0.2, hy - 1.6, strandR - 0.2, hy - 3.4, strandR - 0.6, hy - 4.4);
    ctx.closePath();
    ctx.fill();

    // Hair highlights
    ctx.strokeStyle = 'rgba(130,88,46,0.55)';
    ctx.lineWidth = 0.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hx - 5.6, hy - 8.4);
    ctx.quadraticCurveTo(hx - 1.4, hy - 10.8, hx + 3.4, hy - 9.6);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(215,170,115,0.28)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(hx - 4.0, hy - 9.6);
    ctx.quadraticCurveTo(hx - 0.4, hy - 11.2, hx + 2.2, hy - 10.6);
    ctx.moveTo(strandL - 0.6 + hairSway * 0.2, hy - 1);
    ctx.quadraticCurveTo(strandL - 0.8 + hairSway * 0.3, hy + 2.4, strandL - 0.6 + hairSway * 0.4, hy + 5.6);
    ctx.stroke();

    // ── Face details ──────────────────────────────────────────────────────
    const eyeY = hy + 0.8;

    // Blush
    ctx.fillStyle = 'rgba(214,120,108,0.16)';
    ctx.beginPath();
    ctx.ellipse(hx - 4.9, eyeY + 4.3, 2.2, 1.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(hx + 5.0, eyeY + 4.3, 2.2, 1.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Eyes
    if (blink) {
      ctx.strokeStyle = '#2c1a10';
      ctx.lineWidth = 0.9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(hx - 5.0, eyeY);
      ctx.lineTo(hx - 3.0, eyeY);
      ctx.moveTo(hx + 3.0, eyeY);
      ctx.lineTo(hx + 5.0, eyeY);
      ctx.stroke();
    } else {
      for (const ex of [hx - 4.0, hx + 4.0]) {
        ctx.fillStyle = '#2b1a10';
        ctx.beginPath();
        ctx.ellipse(ex, eyeY, 1.25, 1.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath();
        ctx.arc(ex - 0.4, eyeY - 0.5, 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Brows
    ctx.strokeStyle = 'rgba(42,26,14,0.75)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(hx - 5.4, eyeY - 3.2);
    ctx.quadraticCurveTo(hx - 4.0, eyeY - 3.9, hx - 2.6, eyeY - 3.3);
    ctx.moveTo(hx + 2.6, eyeY - 3.3);
    ctx.quadraticCurveTo(hx + 4.0, eyeY - 3.9, hx + 5.4, eyeY - 3.2);
    ctx.stroke();

    // Rounded glasses — slim dark frames
    ctx.strokeStyle = '#241d2b';
    ctx.lineWidth = 1.1;
    ctx.lineJoin = 'round';
    ctx.fillStyle = 'rgba(185,215,245,0.10)';
    const lensW = 6.4, lensH = 5.4, lensY = eyeY - 2.7;
    ctx.beginPath(); ctx.roundRect(hx - 7.7, lensY, lensW, lensH, 2.7); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.roundRect(hx + 1.3, lensY, lensW, lensH, 2.7); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(hx - 1.3, eyeY - 0.2);
    ctx.quadraticCurveTo(hx, eyeY - 1.2, hx + 1.3, eyeY - 0.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(hx - 7.7, eyeY - 0.4);
    ctx.lineTo(hx - 9.4, eyeY + 0.1);
    ctx.moveTo(hx + 7.7, eyeY - 0.4);
    ctx.lineTo(hx + 9.4, eyeY + 0.1);
    ctx.stroke();

    // Lens glint
    const glint = 0.22 + 0.12 * Math.sin(t * 1.7);
    ctx.strokeStyle = `rgba(255,255,255,${glint})`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx - 6.7, lensY + 1.6);
    ctx.lineTo(hx - 4.5, lensY + 0.9);
    ctx.moveTo(hx + 2.3, lensY + 1.6);
    ctx.lineTo(hx + 4.5, lensY + 0.9);
    ctx.stroke();

    // Nose
    ctx.strokeStyle = 'rgba(170,112,78,0.55)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(hx + 0.2, eyeY + 2.0);
    ctx.quadraticCurveTo(hx + 0.7, eyeY + 3.2, hx - 0.2, eyeY + 3.4);
    ctx.stroke();

    // Mouth — relaxed smile
    ctx.strokeStyle = '#9c5f4a';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(hx - 1.9, eyeY + 5.0);
    ctx.quadraticCurveTo(hx + 0.2, eyeY + 6.3, hx + 2.2, eyeY + 4.9);
    ctx.stroke();
  }

  _edwdwBack(ctx, walkFrame, moving, blink = false) {
    const t       = this._time;
    const swing   = moving ? Math.sin(walkFrame * Math.PI / 2) : 0;
    const stepL   = moving ? Math.max(0,  swing) : 0;
    const stepR   = moving ? Math.max(0, -swing) : 0;
    const swayX   = moving ? swing * 1.0 : Math.sin(t * 1.1) * 0.3;
    const hairSway = moving ? swing * 1.6 : Math.sin(t * 1.3) * 0.7;
    const rim     = this._ambient === 'museum' ? '#ffe4a8' : '#d4ecff';

    // ── Jeans & sneakers ─────────────────────────────────────────────────
    const drawLeg = (x, lift, side) => {
      const ankleY = -2 - lift * 2.2;
      const jeans = ctx.createLinearGradient(x - 3, 0, x + 3, 0);
      jeans.addColorStop(0,    '#29456d');
      jeans.addColorStop(0.45, '#3d6ba0');
      jeans.addColorStop(0.8,  '#507fb4');
      jeans.addColorStop(1,    '#365d8c');
      ctx.fillStyle = jeans;
      ctx.beginPath();
      ctx.roundRect(x - 2.9, -17, 5.8, Math.max(4, ankleY + 17), 2.0);
      ctx.fill();
      // Back pocket stitching
      ctx.strokeStyle = 'rgba(190,215,240,0.35)';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(x - 1.8, -14.6);
      ctx.lineTo(x + 1.8, -14.6);
      ctx.stroke();

      ctx.fillStyle = '#e4e1db';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.4, ankleY + 0.4, 3.8, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(110,105,100,0.6)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
      ctx.strokeStyle = '#89847e';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(x - 2.5 + side * 0.4, ankleY + 1.6);
      ctx.quadraticCurveTo(x + side * 0.4, ankleY + 2.3, x + 2.7 + side * 0.4, ankleY + 1.5);
      ctx.stroke();
    };
    drawLeg(-4.2, stepR, -1);
    drawLeg( 4.2, stepL,  1);

    // ── Arms ──────────────────────────────────────────────────────────────
    const drawArm = (shoulderX, angle) => {
      ctx.save();
      ctx.translate(shoulderX, -42.5);
      ctx.rotate(angle);
      const skin = ctx.createLinearGradient(-2, 8, 2, 20);
      skin.addColorStop(0, '#f9ddbb');
      skin.addColorStop(0.65, '#f0c59b');
      skin.addColorStop(1, '#dca97e');
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.moveTo(-2.1, 8);
      ctx.quadraticCurveTo(-2.0, 14, -1.7, 19.4);
      ctx.quadraticCurveTo(0, 21, 1.7, 19.4);
      ctx.quadraticCurveTo(2.0, 14, 2.1, 8);
      ctx.closePath();
      ctx.fill();
      const handGrad = ctx.createRadialGradient(-0.5, 20.4, 0.3, 0, 21, 2.8);
      handGrad.addColorStop(0, '#fbe2c2');
      handGrad.addColorStop(1, '#dca97e');
      ctx.fillStyle = handGrad;
      ctx.beginPath();
      ctx.ellipse(0, 21.6, 2.5, 2.7, 0, 0, Math.PI * 2);
      ctx.fill();

      const sleeve = ctx.createLinearGradient(-3.2, 0, 3.2, 0);
      sleeve.addColorStop(0,   '#2f5049');
      sleeve.addColorStop(0.5, '#456e64');
      sleeve.addColorStop(1,   '#58897d');
      ctx.fillStyle = sleeve;
      ctx.beginPath();
      ctx.moveTo(-3.3, 0);
      ctx.quadraticCurveTo(-3.8, 5, -3.2, 9.6);
      ctx.quadraticCurveTo(0, 10.8, 3.2, 9.6);
      ctx.quadraticCurveTo(3.6, 5, 3.3, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(210,235,225,0.3)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(-3.1, 9.2);
      ctx.quadraticCurveTo(0, 10.3, 3.1, 9.2);
      ctx.stroke();
      ctx.restore();
    };
    drawArm(-10.3, -swing * 0.30);
    drawArm( 10.3,  swing * 0.30);

    // ── Overshirt back (covers the tee) ───────────────────────────────────
    const shirtGrad = ctx.createLinearGradient(-11, 0, 11, 0);
    shirtGrad.addColorStop(0,    '#2c4b44');
    shirtGrad.addColorStop(0.45, '#406a60');
    shirtGrad.addColorStop(0.8,  '#548377');
    shirtGrad.addColorStop(1,    '#6a9d8f');

    ctx.fillStyle = shirtGrad;
    ctx.beginPath();
    ctx.moveTo(-8.6, -45.2);
    ctx.quadraticCurveTo(0, -47.4, 8.6, -45.2);
    ctx.quadraticCurveTo(9.4, -33, 9.0, -20.6);
    ctx.quadraticCurveTo(0, -18.8, -9.0, -20.6);
    ctx.quadraticCurveTo(-9.4, -33, -8.6, -45.2);
    ctx.closePath();
    ctx.fill();

    // Center back seam + folds
    ctx.strokeStyle = 'rgba(22,42,38,0.45)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(0, -44);
    ctx.lineTo(swayX * 0.3, -20);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(20,38,34,0.3)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-5.8, -38);
    ctx.quadraticCurveTo(-5.2, -30, -5.8, -23);
    ctx.moveTo(5.8, -38);
    ctx.quadraticCurveTo(5.2, -30, 5.8, -23);
    ctx.stroke();

    // Warm rim light on right edge
    ctx.save();
    ctx.globalAlpha = 0.15;
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.moveTo(7.8, -44.8);
    ctx.lineTo(9.0, -20.8);
    ctx.lineTo(8.0, -21.0);
    ctx.lineTo(7.0, -44.4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Back collar / yoke
    ctx.fillStyle = '#375c53';
    ctx.beginPath();
    ctx.roundRect(-5.2, -46.6, 10.4, 3.0, 1.4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(210,235,225,0.22)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(-6.4, -40.4);
    ctx.quadraticCurveTo(0, -39.4, 6.4, -40.4);
    ctx.stroke();

    // ── Neck ──────────────────────────────────────────────────────────────
    ctx.fillStyle = '#e6b98f';
    ctx.beginPath();
    ctx.roundRect(-2.3, -49.4, 4.6, 5.2, 1.5);
    ctx.fill();

    // ── Head — dark hair from behind with a short low ponytail ────────────
    const hx = 0.2, hy = -57;
    ctx.fillStyle = '#170d06';
    ctx.beginPath();
    ctx.ellipse(hx, hy, 8.9, 10.0, 0, 0, Math.PI * 2);
    ctx.fill();

    // Nape skin peek
    ctx.fillStyle = '#e6b98f';
    ctx.beginPath();
    ctx.ellipse(hx, hy + 8.0, 4.4, 2.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#170d06';
    ctx.beginPath();
    ctx.ellipse(hx, hy + 5.6, 7.8, 3.8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Hair sheen
    const sheen = ctx.createRadialGradient(hx - 2.5, hy - 4, 1, hx, hy, 11);
    sheen.addColorStop(0, 'rgba(110,74,38,0.5)');
    sheen.addColorStop(1, 'rgba(110,74,38,0)');
    ctx.fillStyle = sheen;
    ctx.beginPath();
    ctx.ellipse(hx, hy, 8.9, 10.0, 0, 0, Math.PI * 2);
    ctx.fill();

    // Side strands falling past the shoulders
    const strandSway = hairSway;
    ctx.fillStyle = '#1c1008';
    ctx.beginPath();
    ctx.moveTo(hx - 7.8, hy - 2);
    ctx.bezierCurveTo(hx - 9.6, hy + 6, hx - 9.2 + strandSway * 0.4, hy + 13, hx - 8.6 + strandSway, hy + 19);
    ctx.quadraticCurveTo(hx - 6.6 + strandSway, hy + 15, hx - 6.4, hy + 9);
    ctx.bezierCurveTo(hx - 6.4, hy + 4, hx - 6.6, hy - 1, hx - 6.6, hy - 3);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx + 7.8, hy - 2);
    ctx.bezierCurveTo(hx + 9.6, hy + 6, hx + 9.2 + strandSway * 0.4, hy + 13, hx + 8.6 + strandSway, hy + 19);
    ctx.quadraticCurveTo(hx + 6.6 + strandSway, hy + 15, hx + 6.4, hy + 9);
    ctx.bezierCurveTo(hx + 6.4, hy + 4, hx + 6.6, hy - 1, hx + 6.6, hy - 3);
    ctx.closePath();
    ctx.fill();

    // Short ponytail tied low, swaying gently
    const tailSway = (moving ? swing * 2.0 : Math.sin(t * 1.5) * 0.9) + swayX * 0.3;
    // Hair tie
    ctx.fillStyle = '#0f0806';
    ctx.beginPath();
    ctx.roundRect(hx - 3.4, hy + 5.6, 6.8, 2.2, 1.1);
    ctx.fill();

    const tailGrad = ctx.createLinearGradient(hx - 4, hy + 6, hx + 4, hy + 18);
    tailGrad.addColorStop(0, '#30200f');
    tailGrad.addColorStop(0.5, '#24150a');
    tailGrad.addColorStop(1, '#150c06');
    ctx.fillStyle = tailGrad;
    ctx.beginPath();
    ctx.moveTo(hx - 3.4, hy + 7.2);
    ctx.bezierCurveTo(
      hx - 5.4 + tailSway * 0.3, hy + 10.4,
      hx - 5.0 + tailSway * 0.7, hy + 14.6,
      hx - 3.4 + tailSway, hy + 18.4,
    );
    ctx.quadraticCurveTo(hx + tailSway, hy + 20.4, hx + 3.2 + tailSway, hy + 18.0);
    ctx.bezierCurveTo(
      hx + 4.6 + tailSway * 0.7, hy + 14.2,
      hx + 4.8 + tailSway * 0.3, hy + 10.2,
      hx + 3.4, hy + 7.2,
    );
    ctx.closePath();
    ctx.fill();
    // Ponytail strand highlights
    ctx.strokeStyle = 'rgba(135,92,50,0.5)';
    ctx.lineWidth = 0.8;
    ctx.lineCap = 'round';
    for (const off of [-1.2, 0.6]) {
      ctx.beginPath();
      ctx.moveTo(hx + off, hy + 8.2);
      ctx.quadraticCurveTo(hx + off - 0.6 + tailSway * 0.6, hy + 12.4, hx + off * 0.4 + tailSway, hy + 17);
      ctx.stroke();
    }

    // Crown hair detail
    ctx.strokeStyle = 'rgba(150,100,55,0.35)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx - 5.6, hy - 7.2);
    ctx.quadraticCurveTo(hx - 1, hy - 10.2, hx + 4.6, hy - 8.0);
    ctx.moveTo(hx - 6.6, hy - 4.0);
    ctx.quadraticCurveTo(hx - 7.2, hy + 2, hx - 6.4, hy + 8);
    ctx.moveTo(hx + 6.6, hy - 4.0);
    ctx.quadraticCurveTo(hx + 7.2, hy + 2, hx + 6.4, hy + 8);
    ctx.stroke();
  }

  // ── Sabibi — detailed character ───────────────────────────────────────────
  // Dark streetwear aesthetic (reference inspired): layered dark hair with
  // curtain bangs, black rectangular glasses, black crewneck over a grey
  // plaid collar + plaid shirt tied at the waist, washed wide-leg black jeans,
  // grey/white sneakers, studded black crossbody bag, hands in pockets.

  _drawSabibi(ctx, facing, walkFrame, moving, blink = false) {
    const isFront = facing === 'se' || facing === 'sw';
    const flip    = (facing === 'sw' || facing === 'nw') ? -1 : 1;
    ctx.save();
    ctx.scale(flip, 1);
    if (isFront) this._sabibiFront(ctx, walkFrame, moving, blink);
    else         this._sabibiBack(ctx, walkFrame, moving, blink);
    ctx.restore();
  }

  _sabibiFront(ctx, walkFrame, moving, blink = false) {
    const t        = this._time;
    const swing    = moving ? Math.sin(walkFrame * Math.PI / 2) : 0;
    const stepL    = moving ? Math.max(0,  swing) : 0;
    const stepR    = moving ? Math.max(0, -swing) : 0;
    const swayX    = moving ? swing * 0.8 : Math.sin(t * 1.2 + 1) * 0.3;
    const hairSway = moving ? swing * 1.8 : Math.sin(t * 1.4 + 0.5) * 0.8;
    const rim      = this._ambient === 'museum' ? '#fff0c8' : '#e5f3ff';

    // Plaid helper — clips to a path and paints a grey/white tartan
    const plaidShape = (build, x0, y0, x1, y1, outline = true) => {
      ctx.save();
      ctx.beginPath();
      build();
      ctx.closePath();
      ctx.clip();
      ctx.fillStyle = '#1a1b22';
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.fillStyle = 'rgba(108,111,125,0.40)';
      for (let px = x0; px <= x1; px += 6.4) ctx.fillRect(px, y0, 2.6, y1 - y0);
      for (let py = y0; py <= y1; py += 6.4) ctx.fillRect(x0, py, x1 - x0, 2.6);
      ctx.strokeStyle = 'rgba(230,230,240,0.62)';
      ctx.lineWidth = 0.8;
      for (let px = x0 + 1.3; px <= x1; px += 6.4) {
        ctx.beginPath(); ctx.moveTo(px, y0); ctx.lineTo(px, y1); ctx.stroke();
      }
      for (let py = y0 + 1.3; py <= y1; py += 6.4) {
        ctx.beginPath(); ctx.moveTo(x0, py); ctx.lineTo(x1, py); ctx.stroke();
      }
      ctx.restore();
      if (outline) {
        ctx.strokeStyle = 'rgba(6,6,9,0.85)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        build();
        ctx.closePath();
        ctx.stroke();
      }
    };

    // ── Washed wide-leg black jeans & grey/white sneakers ────────────────
    const drawLeg = (x, lift, side) => {
      const ankleY = -2 - lift * 2.0;
      const hemY   = ankleY + 0.4;
      const shoeY  = ankleY + 0.9;

      // Chunky grey/white sneaker
      ctx.fillStyle = '#c9cad0';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.35, shoeY, 3.9, 2.1, side * 0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#9d9fa8';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.35 - 0.8, shoeY - 0.45, 1.8, 0.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#efeff2';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.35 + 1.5, shoeY + 0.35, 1.9, 1.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f2f2f4';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(x - 3.0 + side * 0.35, shoeY + 1.4);
      ctx.quadraticCurveTo(x + side * 0.35, shoeY + 2.6, x + 3.2 + side * 0.35, shoeY + 1.3);
      ctx.stroke();

      // Jeans leg path
      const legPath = () => {
        ctx.moveTo(x - 3.7, -31.0);
        ctx.bezierCurveTo(x - 4.0, -24, x - 4.2, -12, x - 4.4 + side * 0.15, hemY);
        ctx.quadraticCurveTo(x - 4.5 + side * 0.15, hemY + 1.0, x - 3.1 + side * 0.15, hemY + 1.0);
        ctx.lineTo(x + 3.1 + side * 0.15, hemY + 1.0);
        ctx.quadraticCurveTo(x + 4.5 + side * 0.15, hemY + 1.0, x + 4.4 + side * 0.15, hemY);
        ctx.bezierCurveTo(x + 4.2, -12, x + 4.0, -24, x + 3.7, -31.0);
      };

      const jeans = ctx.createLinearGradient(x - 4.4, 0, x + 4.4, 0);
      jeans.addColorStop(0,    '#0c0d11');
      jeans.addColorStop(0.3,  '#1f2128');
      jeans.addColorStop(0.62, '#34363f');
      jeans.addColorStop(0.85, '#23252c');
      jeans.addColorStop(1,    '#111216');
      ctx.fillStyle = jeans;
      ctx.beginPath();
      legPath();
      ctx.closePath();
      ctx.fill();

      // Washed fade down the leg
      ctx.save();
      ctx.beginPath();
      legPath();
      ctx.closePath();
      ctx.clip();
      const fade = ctx.createLinearGradient(0, -24, 0, hemY);
      fade.addColorStop(0,    'rgba(190,192,205,0.16)');
      fade.addColorStop(0.45, 'rgba(170,172,185,0.05)');
      fade.addColorStop(1,    'rgba(10,10,14,0.25)');
      ctx.fillStyle = fade;
      ctx.fillRect(x - 5.2, -32, 10.4, 35);
      ctx.restore();

      // Seam, knee crease, stacked hem
      ctx.strokeStyle = 'rgba(155,160,178,0.20)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(x + side * 1.5, -28);
      ctx.bezierCurveTo(x + side * 1.8, -20, x + side * 1.6, -8, x + side * 1.3 + side * 0.15, hemY - 1);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(5,6,9,0.55)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x - 2.8, -8.0);
      ctx.quadraticCurveTo(x, -6.6, x + 3.0, -8.2);
      ctx.moveTo(x - 3.6, hemY - 2.4);
      ctx.quadraticCurveTo(x, hemY - 1.4, x + 3.6, hemY - 2.6);
      ctx.stroke();
    };
    drawLeg(-3.6, stepR, -1);
    drawLeg( 3.6, stepL,  1);

    // High-waisted jeans: hips, waistband, pockets
    const hipGrad = ctx.createLinearGradient(-8.8, 0, 8.8, 0);
    hipGrad.addColorStop(0,   '#0a0b0e');
    hipGrad.addColorStop(0.5, '#20222b');
    hipGrad.addColorStop(1,   '#2d303a');
    ctx.fillStyle = hipGrad;
    ctx.beginPath();
    ctx.roundRect(-8.8, -32.0, 17.6, 14.2, 2.8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(155,160,178,0.22)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-8.2, -29.8);
    ctx.quadraticCurveTo(0, -29.2, 8.2, -29.8);
    ctx.moveTo(0, -29.4);
    ctx.lineTo(0, -22.2);
    ctx.moveTo(-7.0, -28.8);
    ctx.quadraticCurveTo(-6.2, -24.6, -3.8, -24.2);
    ctx.moveTo(7.0, -28.8);
    ctx.quadraticCurveTo(6.2, -24.6, 3.8, -24.2);
    ctx.stroke();
    ctx.fillStyle = '#b9bdc9';
    ctx.beginPath();
    ctx.arc(0, -29.9, 0.9, 0, Math.PI * 2);
    ctx.fill();

    // ── Grey plaid shirt tied around the waist ───────────────────────────
    plaidShape(
      () => {
        ctx.moveTo(-9.8, -32.0);
        ctx.quadraticCurveTo(0, -30.8, 9.8, -32.0);
        ctx.quadraticCurveTo(10.4 + swayX * 0.2, -28.4, 9.4 + swayX * 0.3, -26.4);
        ctx.quadraticCurveTo(0, -24.6, -9.4 + swayX * 0.3, -26.4);
        ctx.quadraticCurveTo(-10.4 + swayX * 0.2, -28.4, -9.8, -32.0);
      },
      -11.5, -33.5, 11.5, -23.5,
    );

    // ── Black crewneck sweater ───────────────────────────────────────────
    const sweaterGrad = ctx.createLinearGradient(-9.8, 0, 9.8, 0);
    sweaterGrad.addColorStop(0,    '#08080b');
    sweaterGrad.addColorStop(0.38, '#14151a');
    sweaterGrad.addColorStop(0.72, '#1f2028');
    sweaterGrad.addColorStop(1,    '#111216');
    ctx.fillStyle = sweaterGrad;
    ctx.beginPath();
    ctx.moveTo(-9.2, -43.4);
    ctx.quadraticCurveTo(-4.6, -44.6, 0, -44.4);
    ctx.quadraticCurveTo(4.6, -44.6, 9.2, -43.4);
    ctx.quadraticCurveTo(10.2, -37, 9.6 + swayX * 0.2, -30.4);
    ctx.quadraticCurveTo(0, -29.2, -9.6 + swayX * 0.2, -30.4);
    ctx.quadraticCurveTo(-10.2, -37, -9.2, -43.4);
    ctx.closePath();
    ctx.fill();

    // Soft folds + right rim sheen
    ctx.save();
    ctx.clip();
    const sweaterRim = ctx.createLinearGradient(5, 0, 10, 0);
    sweaterRim.addColorStop(0, 'rgba(255,255,255,0)');
    sweaterRim.addColorStop(1, rim);
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = sweaterRim;
    ctx.fillRect(5, -46, 6, 18);
    ctx.restore();
    ctx.strokeStyle = 'rgba(150,155,175,0.12)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-5.0, -37.4);
    ctx.quadraticCurveTo(-4.2, -34, -4.8, -31.2);
    ctx.moveTo(5.2, -38.0);
    ctx.quadraticCurveTo(4.6, -34.4, 5.2, -31.4);
    ctx.stroke();

    // Ribbed hem
    ctx.strokeStyle = 'rgba(150,155,175,0.28)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(-9.4 + swayX * 0.2, -31.0);
    ctx.quadraticCurveTo(0, -29.8, 9.4 + swayX * 0.2, -31.0);
    ctx.stroke();

    // Tied shirt knot and hanging sleeves (in front of the sweater hem)
    plaidShape(
      () => {
        ctx.moveTo(-2.7, -29.4);
        ctx.quadraticCurveTo(0, -30.7, 2.7, -29.4);
        ctx.quadraticCurveTo(3.6, -27.4, 2.4, -25.6);
        ctx.quadraticCurveTo(0, -24.8, -2.4, -25.6);
        ctx.quadraticCurveTo(-3.6, -27.4, -2.7, -29.4);
      },
      -4.5, -31.5, 4.5, -24.0,
    );
    plaidShape(
      () => {
        ctx.moveTo(-2.0, -28.0);
        ctx.bezierCurveTo(-4.2 + swayX * 0.3, -25.4, -6.2 + swayX * 0.6, -22.4, -8.0 + swayX, -18.6);
        ctx.quadraticCurveTo(-6.7 + swayX, -17.6, -5.5 + swayX * 0.8, -18.8);
        ctx.bezierCurveTo(-4.4 + swayX * 0.5, -22.0, -2.8 + swayX * 0.3, -24.6, -0.8, -26.8);
      },
      -10.0, -29.5, 0.5, -16.5,
    );
    plaidShape(
      () => {
        ctx.moveTo(2.0, -28.0);
        ctx.bezierCurveTo(4.2 + swayX * 0.3, -25.6, 6.4 + swayX * 0.6, -23.2, 8.2 + swayX, -19.8);
        ctx.quadraticCurveTo(7.0 + swayX, -18.6, 5.6 + swayX * 0.8, -19.6);
        ctx.bezierCurveTo(4.6 + swayX * 0.5, -22.2, 3.0 + swayX * 0.3, -24.6, 1.0, -26.8);
      },
      -0.5, -29.5, 10.5, -17.5,
    );

    // ── Neck, plaid collar & crewneck rim ────────────────────────────────
    const skinGrad = ctx.createLinearGradient(-6, -62, 6, -42);
    skinGrad.addColorStop(0,   '#fde8d2');
    skinGrad.addColorStop(0.6, '#f7d5b4');
    skinGrad.addColorStop(1,   '#e7bb96');
    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.roundRect(-2.2, -46.6, 4.4, 5.4, 1.5);
    ctx.fill();
    ctx.fillStyle = 'rgba(160,105,75,0.2)';
    ctx.beginPath();
    ctx.ellipse(0, -44.8, 2.1, 0.85, 0, 0, Math.PI * 2);
    ctx.fill();

    // Crewneck ribbed rim
    ctx.strokeStyle = '#262832';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-4.6, -42.6);
    ctx.quadraticCurveTo(0, -40.6, 4.6, -42.6);
    ctx.stroke();

    // ── Studded black crossbody bag ──────────────────────────────────────
    const drawBag = () => {
      // Strap diagonal across the torso
      const strapPath = () => {
        ctx.moveTo(-7.4, -43.4);
        ctx.quadraticCurveTo(0.6, -35.6, 8.2, -27.6);
        ctx.lineTo(9.6, -23.4);
      };
      ctx.strokeStyle = '#070709';
      ctx.lineWidth = 2.8;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      strapPath();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(110,113,132,0.45)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      strapPath();
      ctx.stroke();

      // Silver studs along the strap
      const P0 = [-7.4, -43.4], P1 = [0.6, -35.6], P2 = [8.2, -27.6];
      ctx.fillStyle = '#c7cad5';
      for (let i = 1; i <= 7; i++) {
        const u = i / 8;
        const bx = (1 - u) * (1 - u) * P0[0] + 2 * (1 - u) * u * P1[0] + u * u * P2[0];
        const by = (1 - u) * (1 - u) * P0[1] + 2 * (1 - u) * u * P1[1] + u * u * P2[1];
        ctx.beginPath();
        ctx.arc(bx, by, 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
      // Buckle at the chest
      ctx.save();
      ctx.translate(1.4, -33.8);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#aeb2be';
      ctx.beginPath();
      ctx.roundRect(-1.5, -1.2, 3.0, 2.4, 0.6);
      ctx.fill();
      ctx.fillStyle = '#17181e';
      ctx.beginPath();
      ctx.roundRect(-0.8, -0.6, 1.6, 1.2, 0.3);
      ctx.fill();
      ctx.restore();

      // Pouch at the right hip
      ctx.save();
      ctx.translate(11.1, -21.8);
      ctx.rotate(0.14);
      const bagGrad = ctx.createLinearGradient(-2.9, 0, 2.9, 0);
      bagGrad.addColorStop(0,    '#08080b');
      bagGrad.addColorStop(0.55, '#1d1e26');
      bagGrad.addColorStop(1,    '#0d0d12');
      ctx.fillStyle = bagGrad;
      ctx.beginPath();
      ctx.roundRect(-2.9, -3.9, 5.8, 7.6, 2.1);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
      // Flap
      const flapGrad = ctx.createLinearGradient(-2.9, -3.9, 2.9, 0.4);
      flapGrad.addColorStop(0,   '#181920');
      flapGrad.addColorStop(0.6, '#2b2d38');
      flapGrad.addColorStop(1,   '#14151b');
      ctx.fillStyle = flapGrad;
      ctx.beginPath();
      ctx.roundRect(-2.9, -3.9, 5.8, 4.4, 2.1);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
      // Studs + buckle on the flap
      ctx.fillStyle = '#c7cad5';
      for (const sx of [-1.8, 0, 1.8]) {
        ctx.beginPath();
        ctx.arc(sx, 0.1, 0.52, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#aeb2be';
      ctx.beginPath();
      ctx.roundRect(-1.2, -2.6, 2.4, 1.7, 0.5);
      ctx.fill();
      ctx.fillStyle = '#101115';
      ctx.beginPath();
      ctx.roundRect(-0.65, -2.1, 1.3, 0.7, 0.2);
      ctx.fill();
      ctx.restore();
    };

    // ── Sleeves — hands tucked into pockets (no visible hands) ───────────
    const drawArm = (shoulderX, angle, light) => {
      ctx.save();
      ctx.translate(shoulderX, -41.4);
      ctx.rotate(angle);
      const sleeve = ctx.createLinearGradient(-3.3, 0, 3.3, 0);
      sleeve.addColorStop(0,    light ? '#1f2029' : '#08080b');
      sleeve.addColorStop(0.5,  light ? '#2b2d38' : '#14151a');
      sleeve.addColorStop(1,    light ? '#383b49' : '#1e2028');
      ctx.fillStyle = sleeve;
      ctx.beginPath();
      ctx.moveTo(-3.1, 0);
      ctx.bezierCurveTo(-3.6, 6, -3.4, 13, -2.7, 19.4);
      ctx.lineTo(2.7, 19.4);
      ctx.bezierCurveTo(3.4, 13, 3.6, 6, 3.1, 0);
      ctx.closePath();
      ctx.fill();
      // Ribbed cuff
      ctx.fillStyle = '#1b1d24';
      ctx.beginPath();
      ctx.roundRect(-2.75, 17.4, 5.5, 2.0, 0.7);
      ctx.fill();
      ctx.strokeStyle = 'rgba(160,165,185,0.32)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-2.5, 17.7);
      ctx.quadraticCurveTo(0, 18.5, 2.5, 17.7);
      ctx.stroke();
      ctx.restore();
    };
    drawArm(-9.9,  swing * 0.22, false);
    drawArm( 9.9, -swing * 0.22, true);

    drawBag();

    // Plaid collar points peeking over the sweater
    plaidShape(
      () => {
        ctx.moveTo(-5.6, -44.2);
        ctx.quadraticCurveTo(-3.6, -44.6, -1.4, -43.6);
        ctx.lineTo(-4.2, -39.8);
        ctx.quadraticCurveTo(-5.6, -41.8, -5.8, -43.6);
      },
      -6.8, -45.4, -0.5, -39.0,
    );
    plaidShape(
      () => {
        ctx.moveTo(5.6, -44.2);
        ctx.quadraticCurveTo(3.6, -44.6, 1.4, -43.6);
        ctx.lineTo(4.2, -39.8);
        ctx.quadraticCurveTo(5.6, -41.8, 5.8, -43.6);
      },
      0.5, -45.4, 6.8, -39.0,
    );


    // ── Layered black-brown hair (back layers behind face) ────────────────
    const hairBase = ctx.createLinearGradient(-10, -62, 10, -26);
    hairBase.addColorStop(0,    '#231b1e');
    hairBase.addColorStop(0.4,  '#120f13');
    hairBase.addColorStop(0.75, '#0b0a0e');
    hairBase.addColorStop(1,    '#050507');
    ctx.fillStyle = hairBase;
    ctx.beginPath();
    ctx.moveTo(-7.4, -54);
    ctx.bezierCurveTo(-10.2 + hairSway * 0.2, -48, -10.6 + hairSway * 0.5, -43, -8.2 + hairSway, -39.2);
    ctx.quadraticCurveTo(-6.4 + hairSway, -37.6, -4.8 + hairSway * 0.7, -39.0);
    ctx.bezierCurveTo(-5.2 + hairSway * 0.3, -43, -5.4, -48, -5.2, -50);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(7.4, -54);
    ctx.bezierCurveTo(10.2 + hairSway * 0.2, -48, 10.6 + hairSway * 0.5, -43, 8.2 + hairSway, -39.2);
    ctx.quadraticCurveTo(6.4 + hairSway, -37.6, 4.8 + hairSway * 0.7, -39.0);
    ctx.bezierCurveTo(5.2 + hairSway * 0.3, -43, 5.4, -48, 5.2, -50);
    ctx.closePath();
    ctx.fill();

    // ── Head & face ───────────────────────────────────────────────────────
    const hx = 0, hy = -53.4;
    ctx.fillStyle = '#efc19a';
    ctx.beginPath();
    ctx.ellipse(hx - 7.4, hy + 1.0, 1.2, 1.7, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.ellipse(hx, hy, 7.4, 8.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(165,110,80,0.32)';
    ctx.lineWidth = 0.6;
    ctx.stroke();

    // ── Hair — curtain bangs, layered face-framing locks ──────────────────
    // Top cap
    ctx.fillStyle = hairBase;
    ctx.beginPath();
    ctx.moveTo(hx - 7.9, hy - 2.0);
    ctx.bezierCurveTo(hx - 9.0, hy - 8.4, hx - 5.0, hy - 12.6, hx + 0.2, hy - 12.6);
    ctx.bezierCurveTo(hx + 5.8, hy - 12.6, hx + 9.2, hy - 8.0, hx + 8.2, hy - 1.6);
    ctx.bezierCurveTo(hx + 7.0, hy - 5.6, hx + 4.0, hy - 7.0, hx + 0.4, hy - 7.0);
    ctx.bezierCurveTo(hx - 3.2, hy - 7.0, hx - 6.2, hy - 5.2, hx - 7.9, hy - 2.0);
    ctx.closePath();
    ctx.fill();

    // Left curtain bang sweeping from the part over the forehead
    ctx.beginPath();
    ctx.moveTo(hx - 1.4, hy - 8.6);
    ctx.bezierCurveTo(hx - 4.4, hy - 7.6, hx - 6.8, hy - 4.6, hx - 7.6, hy + 1.6);
    ctx.quadraticCurveTo(hx - 8.6, hy - 2.4, hx - 8.0, hy - 6.0);
    ctx.bezierCurveTo(hx - 5.4, hy - 10.2, hx - 2.0, hy - 10.4, hx - 1.4, hy - 8.6);
    ctx.closePath();
    ctx.fill();

    // Right curtain bang
    ctx.beginPath();
    ctx.moveTo(hx + 0.6, hy - 8.8);
    ctx.bezierCurveTo(hx + 3.8, hy - 8.0, hx + 6.4, hy - 5.0, hx + 7.4, hy + 0.8);
    ctx.quadraticCurveTo(hx + 8.6, hy - 3.0, hx + 8.0, hy - 6.2);
    ctx.bezierCurveTo(hx + 5.8, hy - 10.6, hx + 2.0, hy - 10.6, hx + 0.6, hy - 8.8);
    ctx.closePath();
    ctx.fill();

    // Short layered face-framing locks ending at the jaw
    ctx.fillStyle = '#0c0b0f';
    ctx.beginPath();
    ctx.moveTo(hx - 7.4, hy - 3.4);
    ctx.bezierCurveTo(hx - 8.8, hy + 2, hx - 8.4 + hairSway * 0.3, hy + 7.4, hx - 7.0 + hairSway * 0.6, hy + 12);
    ctx.quadraticCurveTo(hx - 5.8 + hairSway * 0.5, hy + 9.2, hx - 4.9, hy + 6.8);
    ctx.bezierCurveTo(hx - 5.0, hy + 2, hx - 5.2, hy - 1, hx - 5.4, hy - 3.4);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx + 7.4, hy - 3.4);
    ctx.bezierCurveTo(hx + 8.8, hy + 2, hx + 8.4 + hairSway * 0.3, hy + 7.4, hx + 7.0 + hairSway * 0.6, hy + 12);
    ctx.quadraticCurveTo(hx + 5.8 + hairSway * 0.5, hy + 9.2, hx + 4.9, hy + 6.8);
    ctx.bezierCurveTo(hx + 5.0, hy + 2, hx + 5.2, hy - 1, hx + 5.4, hy - 3.4);
    ctx.closePath();
    ctx.fill();

    // Warm brown + cool sheen highlights
    ctx.strokeStyle = 'rgba(138,96,76,0.52)';
    ctx.lineWidth = 0.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hx - 5.4, hy - 9.2);
    ctx.quadraticCurveTo(hx - 1.0, hy - 11.8, hx + 3.8, hy - 10.2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(185,160,150,0.30)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(hx - 3.8, hy - 10.4);
    ctx.quadraticCurveTo(hx - 0.2, hy - 12.0, hx + 2.6, hy - 11.4);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(138,96,76,0.42)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx - 8.4 + hairSway * 0.4, hy + 1.0);
    ctx.quadraticCurveTo(hx - 8.9 + hairSway * 0.5, hy + 5, hx - 8.1 + hairSway * 0.7, hy + 9);
    ctx.moveTo(hx + 8.4 + hairSway * 0.4, hy + 1.0);
    ctx.quadraticCurveTo(hx + 8.9 + hairSway * 0.5, hy + 5, hx + 8.1 + hairSway * 0.7, hy + 9);
    ctx.stroke();

    // ── Face details ──────────────────────────────────────────────────────
    const eyeY = hy + 0.9;
    ctx.fillStyle = 'rgba(220,130,140,0.14)';
    ctx.beginPath();
    ctx.ellipse(hx - 4.4, eyeY + 4.0, 2.0, 1.15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(hx + 4.4, eyeY + 4.0, 2.0, 1.15, 0, 0, Math.PI * 2);
    ctx.fill();

    if (blink) {
      ctx.strokeStyle = '#121218';
      ctx.lineWidth = 0.9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(hx - 4.7, eyeY);
      ctx.lineTo(hx - 2.6, eyeY);
      ctx.moveTo(hx + 2.6, eyeY);
      ctx.lineTo(hx + 4.7, eyeY);
      ctx.stroke();
    } else {
      for (const ex of [hx - 3.6, hx + 3.6]) {
        ctx.fillStyle = '#121218';
        ctx.beginPath();
        ctx.ellipse(ex, eyeY, 1.3, 1.55, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(96,78,76,0.9)';
        ctx.beginPath();
        ctx.ellipse(ex, eyeY + 0.5, 0.66, 0.72, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.beginPath();
        ctx.arc(ex - 0.45, eyeY - 0.55, 0.48, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Brows just above the frames
    ctx.strokeStyle = 'rgba(32,24,22,0.75)';
    ctx.lineWidth = 0.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hx - 5.6, eyeY - 4.1);
    ctx.quadraticCurveTo(hx - 4.2, eyeY - 4.6, hx - 2.8, eyeY - 4.2);
    ctx.moveTo(hx + 2.8, eyeY - 4.2);
    ctx.quadraticCurveTo(hx + 4.2, eyeY - 4.6, hx + 5.6, eyeY - 4.1);
    ctx.stroke();

    // Black rectangular glasses — thicker dark frames
    ctx.strokeStyle = '#0a0a0c';
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.fillStyle = 'rgba(205,222,245,0.09)';
    const lensW = 6.8, lensH = 5.0, lensY = eyeY - 2.7;
    ctx.beginPath(); ctx.roundRect(hx - 7.9, lensY, lensW, lensH, 1.7); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.roundRect(hx + 1.1, lensY, lensW, lensH, 1.7); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(hx - 1.1, eyeY - 0.8);
    ctx.quadraticCurveTo(hx, eyeY - 1.5, hx + 1.1, eyeY - 0.8);
    ctx.stroke();
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.moveTo(hx - 7.9, eyeY - 0.8);
    ctx.lineTo(hx - 9.1, eyeY - 0.4);
    ctx.moveTo(hx + 7.9, eyeY - 0.8);
    ctx.lineTo(hx + 9.1, eyeY - 0.4);
    ctx.stroke();

    // Lens glint
    const glint = 0.24 + 0.10 * Math.sin(t * 1.8);
    ctx.strokeStyle = `rgba(255,255,255,${glint})`;
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.moveTo(hx - 6.9, lensY + 1.4);
    ctx.lineTo(hx - 5.0, lensY + 0.7);
    ctx.moveTo(hx + 2.1, lensY + 1.4);
    ctx.lineTo(hx + 4.0, lensY + 0.7);
    ctx.stroke();

    // Nose
    ctx.strokeStyle = 'rgba(180,120,90,0.5)';
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.moveTo(hx + 0.1, eyeY + 1.8);
    ctx.quadraticCurveTo(hx + 0.5, eyeY + 2.8, hx - 0.2, eyeY + 3.0);
    ctx.stroke();

    // Subtle smile
    ctx.strokeStyle = '#a76a60';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx - 1.7, eyeY + 4.4);
    ctx.quadraticCurveTo(hx + 0.1, eyeY + 5.7, hx + 1.9, eyeY + 4.3);
    ctx.stroke();
  }

  _sabibiBack(ctx, walkFrame, moving, blink = false) {
    const t        = this._time;
    const swing    = moving ? Math.sin(walkFrame * Math.PI / 2) : 0;
    const stepL    = moving ? Math.max(0,  swing) : 0;
    const stepR    = moving ? Math.max(0, -swing) : 0;
    const swayX    = moving ? swing * 0.8 : Math.sin(t * 1.2 + 1) * 0.3;
    const hairSway = moving ? swing * 2.0 : Math.sin(t * 1.4 + 0.5) * 0.9;
    const rim      = this._ambient === 'museum' ? '#fff0c8' : '#e5f3ff';

    // Plaid helper
    const plaidShape = (build, x0, y0, x1, y1, outline = true) => {
      ctx.save();
      ctx.beginPath();
      build();
      ctx.closePath();
      ctx.clip();
      ctx.fillStyle = '#1a1b22';
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.fillStyle = 'rgba(108,111,125,0.40)';
      for (let px = x0; px <= x1; px += 6.4) ctx.fillRect(px, y0, 2.6, y1 - y0);
      for (let py = y0; py <= y1; py += 6.4) ctx.fillRect(x0, py, x1 - x0, 2.6);
      ctx.strokeStyle = 'rgba(230,230,240,0.62)';
      ctx.lineWidth = 0.8;
      for (let px = x0 + 1.3; px <= x1; px += 6.4) {
        ctx.beginPath(); ctx.moveTo(px, y0); ctx.lineTo(px, y1); ctx.stroke();
      }
      for (let py = y0 + 1.3; py <= y1; py += 6.4) {
        ctx.beginPath(); ctx.moveTo(x0, py); ctx.lineTo(x1, py); ctx.stroke();
      }
      ctx.restore();
      if (outline) {
        ctx.strokeStyle = 'rgba(6,6,9,0.85)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        build();
        ctx.closePath();
        ctx.stroke();
      }
    };

    // ── Washed wide-leg black jeans & grey/white sneakers ────────────────
    const drawLeg = (x, lift, side) => {
      const ankleY = -2 - lift * 2.0;
      const hemY   = ankleY + 0.4;
      const shoeY  = ankleY + 0.9;

      ctx.fillStyle = '#c4c5cb';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.3, shoeY, 3.8, 2.0, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e9e9ec';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.3, shoeY + 0.9, 3.4, 1.1, 0, 0, Math.PI * 2);
      ctx.fill();

      const legPath = () => {
        ctx.moveTo(x - 3.7, -31.0);
        ctx.bezierCurveTo(x - 4.0, -24, x - 4.2, -12, x - 4.4 + side * 0.15, hemY);
        ctx.quadraticCurveTo(x - 4.5 + side * 0.15, hemY + 1.0, x - 3.1 + side * 0.15, hemY + 1.0);
        ctx.lineTo(x + 3.1 + side * 0.15, hemY + 1.0);
        ctx.quadraticCurveTo(x + 4.5 + side * 0.15, hemY + 1.0, x + 4.4 + side * 0.15, hemY);
        ctx.bezierCurveTo(x + 4.2, -12, x + 4.0, -24, x + 3.7, -31.0);
      };

      const jeans = ctx.createLinearGradient(x - 4.4, 0, x + 4.4, 0);
      jeans.addColorStop(0,    '#0a0b0e');
      jeans.addColorStop(0.3,  '#1c1e25');
      jeans.addColorStop(0.62, '#30323b');
      jeans.addColorStop(0.85, '#20222a');
      jeans.addColorStop(1,    '#0e0f13');
      ctx.fillStyle = jeans;
      ctx.beginPath();
      legPath();
      ctx.closePath();
      ctx.fill();

      ctx.save();
      ctx.beginPath();
      legPath();
      ctx.closePath();
      ctx.clip();
      const fade = ctx.createLinearGradient(0, -24, 0, hemY);
      fade.addColorStop(0,    'rgba(185,187,200,0.15)');
      fade.addColorStop(0.45, 'rgba(165,167,180,0.05)');
      fade.addColorStop(1,    'rgba(10,10,14,0.25)');
      ctx.fillStyle = fade;
      ctx.fillRect(x - 5.2, -32, 10.4, 35);
      ctx.restore();

      ctx.strokeStyle = 'rgba(150,156,175,0.18)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(x + side * 1.4, -28);
      ctx.bezierCurveTo(x + side * 1.7, -20, x + side * 1.5, -8, x + side * 1.2 + side * 0.15, hemY - 1);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(5,6,9,0.55)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x - 2.8, -8.0);
      ctx.quadraticCurveTo(x, -6.6, x + 3.0, -8.2);
      ctx.moveTo(x - 3.6, hemY - 2.4);
      ctx.quadraticCurveTo(x, hemY - 1.4, x + 3.6, hemY - 2.6);
      ctx.stroke();
    };
    drawLeg(-3.6, stepR, -1);
    drawLeg( 3.6, stepL,  1);

    // Jeans hips + back pockets
    const hipGrad = ctx.createLinearGradient(-8.8, 0, 8.8, 0);
    hipGrad.addColorStop(0,   '#090a0d');
    hipGrad.addColorStop(0.5, '#1d1f27');
    hipGrad.addColorStop(1,   '#2a2d37');
    ctx.fillStyle = hipGrad;
    ctx.beginPath();
    ctx.roundRect(-8.8, -32.0, 17.6, 14.2, 2.8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(150,156,175,0.18)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-6.8, -29.4);
    ctx.lineTo(-2.6, -29.4);
    ctx.lineTo(-2.0, -25.8);
    ctx.lineTo(-4.8, -24.8);
    ctx.lineTo(-7.2, -26.4);
    ctx.closePath();
    ctx.moveTo(6.8, -29.4);
    ctx.lineTo(2.6, -29.4);
    ctx.lineTo(2.0, -25.8);
    ctx.lineTo(4.8, -24.8);
    ctx.lineTo(7.2, -26.4);
    ctx.closePath();
    ctx.stroke();

    // ── Grey plaid shirt tied around the waist (back) ────────────────────
    plaidShape(
      () => {
        ctx.moveTo(-9.8, -32.0);
        ctx.quadraticCurveTo(0, -30.8, 9.8, -32.0);
        ctx.quadraticCurveTo(10.4 + swayX * 0.2, -28.4, 9.4 + swayX * 0.3, -26.4);
        ctx.quadraticCurveTo(0, -24.6, -9.4 + swayX * 0.3, -26.4);
        ctx.quadraticCurveTo(-10.4 + swayX * 0.2, -28.4, -9.8, -32.0);
      },
      -11.5, -33.5, 11.5, -23.5,
    );
    // Hanging sleeve tips at the sides
    plaidShape(
      () => {
        ctx.moveTo(-8.8, -28.6);
        ctx.bezierCurveTo(-9.6 + swayX * 0.3, -25.6, -9.4 + swayX * 0.6, -22.6, -8.4 + swayX, -19.6);
        ctx.quadraticCurveTo(-7.0 + swayX, -19.0, -6.4 + swayX * 0.8, -20.6);
        ctx.bezierCurveTo(-6.8 + swayX * 0.5, -23.4, -7.0 + swayX * 0.3, -26.2, -7.2, -28.6);
      },
      -10.5, -29.5, -5.5, -18.5,
    );
    plaidShape(
      () => {
        ctx.moveTo(8.8, -28.6);
        ctx.bezierCurveTo(9.6 + swayX * 0.3, -25.6, 9.4 + swayX * 0.6, -22.6, 8.4 + swayX, -19.6);
        ctx.quadraticCurveTo(7.0 + swayX, -19.0, 6.4 + swayX * 0.8, -20.6);
        ctx.bezierCurveTo(6.8 + swayX * 0.5, -23.4, 7.0 + swayX * 0.3, -26.2, 7.2, -28.6);
      },
      5.5, -29.5, 10.5, -18.5,
    );

    // ── Black crewneck sweater back ──────────────────────────────────────
    const sweaterGrad = ctx.createLinearGradient(-9.8, 0, 9.8, 0);
    sweaterGrad.addColorStop(0,    '#08080b');
    sweaterGrad.addColorStop(0.38, '#131419');
    sweaterGrad.addColorStop(0.72, '#1e1f27');
    sweaterGrad.addColorStop(1,    '#101115');
    ctx.fillStyle = sweaterGrad;
    ctx.beginPath();
    ctx.moveTo(-9.2, -43.4);
    ctx.quadraticCurveTo(-4.6, -44.6, 0, -44.4);
    ctx.quadraticCurveTo(4.6, -44.6, 9.2, -43.4);
    ctx.quadraticCurveTo(10.2, -37, 9.6 + swayX * 0.2, -30.4);
    ctx.quadraticCurveTo(0, -29.2, -9.6 + swayX * 0.2, -30.4);
    ctx.quadraticCurveTo(-10.2, -37, -9.2, -43.4);
    ctx.closePath();
    ctx.fill();

    // Back folds + rim sheen
    ctx.save();
    ctx.clip();
    const sweaterRim = ctx.createLinearGradient(5, 0, 10, 0);
    sweaterRim.addColorStop(0, 'rgba(255,255,255,0)');
    sweaterRim.addColorStop(1, rim);
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = sweaterRim;
    ctx.fillRect(5, -46, 6, 18);
    ctx.restore();
    ctx.strokeStyle = 'rgba(150,155,175,0.12)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-4.8, -39.6);
    ctx.quadraticCurveTo(-4.0, -35.4, -4.6, -31.4);
    ctx.moveTo(4.8, -39.6);
    ctx.quadraticCurveTo(4.0, -35.4, 4.6, -31.4);
    ctx.moveTo(0, -41.6);
    ctx.lineTo(swayX * 0.4, -31.6);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(150,155,175,0.26)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(-9.4 + swayX * 0.2, -31.0);
    ctx.quadraticCurveTo(0, -29.8, 9.4 + swayX * 0.2, -31.0);
    ctx.stroke();

    // ── Studded black crossbody bag (back) ───────────────────────────────
    const drawBag = () => {
      const strapPath = () => {
        ctx.moveTo(-7.4, -43.4);
        ctx.quadraticCurveTo(0.6, -35.6, 8.2, -27.6);
        ctx.lineTo(9.6, -23.4);
      };
      ctx.strokeStyle = '#070709';
      ctx.lineWidth = 2.8;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      strapPath();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(110,113,132,0.45)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      strapPath();
      ctx.stroke();

      const P0 = [-7.4, -43.4], P1 = [0.6, -35.6], P2 = [8.2, -27.6];
      ctx.fillStyle = '#c7cad5';
      for (let i = 1; i <= 7; i++) {
        const u = i / 8;
        const bx = (1 - u) * (1 - u) * P0[0] + 2 * (1 - u) * u * P1[0] + u * u * P2[0];
        const by = (1 - u) * (1 - u) * P0[1] + 2 * (1 - u) * u * P1[1] + u * u * P2[1];
        ctx.beginPath();
        ctx.arc(bx, by, 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.save();
      ctx.translate(1.4, -33.8);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#aeb2be';
      ctx.beginPath();
      ctx.roundRect(-1.5, -1.2, 3.0, 2.4, 0.6);
      ctx.fill();
      ctx.fillStyle = '#17181e';
      ctx.beginPath();
      ctx.roundRect(-0.8, -0.6, 1.6, 1.2, 0.3);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.translate(11.1, -21.8);
      ctx.rotate(0.14);
      const bagGrad = ctx.createLinearGradient(-2.9, 0, 2.9, 0);
      bagGrad.addColorStop(0,    '#08080b');
      bagGrad.addColorStop(0.55, '#1d1e26');
      bagGrad.addColorStop(1,    '#0d0d12');
      ctx.fillStyle = bagGrad;
      ctx.beginPath();
      ctx.roundRect(-2.9, -3.9, 5.8, 7.6, 2.1);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
      const flapGrad = ctx.createLinearGradient(-2.9, -3.9, 2.9, 0.4);
      flapGrad.addColorStop(0,   '#181920');
      flapGrad.addColorStop(0.6, '#2b2d38');
      flapGrad.addColorStop(1,   '#14151b');
      ctx.fillStyle = flapGrad;
      ctx.beginPath();
      ctx.roundRect(-2.9, -3.9, 5.8, 4.4, 2.1);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
      ctx.fillStyle = '#c7cad5';
      for (const sx of [-1.8, 0, 1.8]) {
        ctx.beginPath();
        ctx.arc(sx, 0.1, 0.52, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#aeb2be';
      ctx.beginPath();
      ctx.roundRect(-1.2, -2.6, 2.4, 1.7, 0.5);
      ctx.fill();
      ctx.fillStyle = '#101115';
      ctx.beginPath();
      ctx.roundRect(-0.65, -2.1, 1.3, 0.7, 0.2);
      ctx.fill();
      ctx.restore();
    };

    // ── Sleeves — hands tucked into pockets ──────────────────────────────
    const drawArm = (shoulderX, angle, light) => {
      ctx.save();
      ctx.translate(shoulderX, -41.4);
      ctx.rotate(angle);
      const sleeve = ctx.createLinearGradient(-3.3, 0, 3.3, 0);
      sleeve.addColorStop(0,    light ? '#1c1e26' : '#07070a');
      sleeve.addColorStop(0.5,  light ? '#292b35' : '#131419');
      sleeve.addColorStop(1,    light ? '#363947' : '#1c1e26');
      ctx.fillStyle = sleeve;
      ctx.beginPath();
      ctx.moveTo(-3.1, 0);
      ctx.bezierCurveTo(-3.6, 6, -3.4, 13, -2.7, 19.4);
      ctx.lineTo(2.7, 19.4);
      ctx.bezierCurveTo(3.4, 13, 3.6, 6, 3.1, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#1a1c23';
      ctx.beginPath();
      ctx.roundRect(-2.75, 17.4, 5.5, 2.0, 0.7);
      ctx.fill();
      ctx.strokeStyle = 'rgba(160,165,185,0.3)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-2.5, 17.7);
      ctx.quadraticCurveTo(0, 18.5, 2.5, 17.7);
      ctx.stroke();
      ctx.restore();
    };
    drawArm(-9.9, -swing * 0.22, false);
    drawArm( 9.9,  swing * 0.22, true);

    drawBag();

    // Small plaid collar edge at the nape
    plaidShape(
      () => {
        ctx.moveTo(-4.8, -44.2);
        ctx.quadraticCurveTo(0, -42.8, 4.8, -44.2);
        ctx.lineTo(4.2, -42.4);
        ctx.quadraticCurveTo(0, -41.2, -4.2, -42.4);
      },
      -6.0, -45.4, 6.0, -41.0,
    );


    // ── Neck ──────────────────────────────────────────────────────────────
    ctx.fillStyle = '#ecc09a';
    ctx.beginPath();
    ctx.roundRect(-2.1, -46.4, 4.2, 5.0, 1.4);
    ctx.fill();

    // ── Layered black-brown hair from behind ─────────────────────────────
    const hx = 0, hy = -53.6;
    const hairGrad = ctx.createLinearGradient(-9, -62, 9, -28);
    hairGrad.addColorStop(0,    '#231b1e');
    hairGrad.addColorStop(0.42, '#120f13');
    hairGrad.addColorStop(1,    '#050507');

    // Short layered mass ending just past the nape
    ctx.fillStyle = hairGrad;
    ctx.beginPath();
    ctx.moveTo(hx - 7.6, hy - 2);
    ctx.bezierCurveTo(hx - 8.8, hy + 4, hx - 9.0 + hairSway * 0.3, hy + 8.5, hx - 7.4 + hairSway, hy + 12.6);
    ctx.quadraticCurveTo(hx - 5.2 + hairSway, hy + 15.0, hx - 2.8 + hairSway * 0.9, hy + 12.4);
    ctx.quadraticCurveTo(hx + hairSway * 0.9, hy + 15.4, hx + 2.8 + hairSway * 0.9, hy + 12.4);
    ctx.quadraticCurveTo(hx + 5.2 + hairSway, hy + 15.0, hx + 7.4 + hairSway, hy + 12.6);
    ctx.bezierCurveTo(hx + 9.0 + hairSway * 0.3, hy + 8.5, hx + 8.8, hy + 4, hx + 7.6, hy - 2);
    ctx.closePath();
    ctx.fill();

    // Short layered side locks around the jaw
    ctx.beginPath();
    ctx.moveTo(hx - 7.4, hy - 4);
    ctx.bezierCurveTo(hx - 10.4, hy + 1, hx - 10.6 + hairSway * 0.5, hy + 6.4, hx - 8.8 + hairSway, hy + 10.8);
    ctx.quadraticCurveTo(hx - 6.8 + hairSway, hy + 8.4, hx - 5.8 + hairSway * 0.7, hy + 6.2);
    ctx.bezierCurveTo(hx - 6.2, hy + 4, hx - 5.8, hy + 1, hx - 5.4, hy - 4);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx + 7.4, hy - 4);
    ctx.bezierCurveTo(hx + 10.4, hy + 1, hx + 10.6 + hairSway * 0.5, hy + 6.4, hx + 8.8 + hairSway, hy + 10.8);
    ctx.quadraticCurveTo(hx + 6.8 + hairSway, hy + 8.4, hx + 5.8 + hairSway * 0.7, hy + 6.2);
    ctx.bezierCurveTo(hx + 6.2, hy + 4, hx + 5.8, hy + 1, hx + 5.4, hy - 4);
    ctx.closePath();
    ctx.fill();

    // Head back
    ctx.fillStyle = '#0d0d11';
    ctx.beginPath();
    ctx.ellipse(hx, hy, 7.8, 8.6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Nape skin peek
    ctx.fillStyle = '#ecc09a';
    ctx.beginPath();
    ctx.ellipse(hx, hy + 7.2, 4.2, 2.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0d0d11';
    ctx.beginPath();
    ctx.ellipse(hx, hy + 5.2, 6.8, 3.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Warm brown + cool wavy sheen
    ctx.strokeStyle = 'rgba(138,96,76,0.5)';
    ctx.lineWidth = 0.95;
    ctx.lineCap = 'round';
    for (const xOff of [-5.2, -1.8, 1.8, 5.0]) {
      ctx.beginPath();
      ctx.moveTo(hx + xOff * 0.8, hy - 6.2);
      ctx.bezierCurveTo(
        hx + xOff * 0.98 + Math.sin(t * 1.4 + xOff) * 0.8, hy + 2.4,
        hx + xOff * 0.95 + hairSway * 0.4, hy + 7,
        hx + xOff * 0.8 + hairSway, hy + 11,
      );
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(185,160,150,0.28)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx - 5.0, hy - 6.6);
    ctx.quadraticCurveTo(hx - 1.2, hy - 9.4, hx + 3.6, hy - 7.4);
    ctx.stroke();
  }

  // ── Generic character (fallback for NPCs) ────────────────────────────────

  _drawGenericChar(ctx, char) {
    ctx.beginPath();
    ctx.ellipse(0, 8, 10, 5, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(0, -8, 8, 10, 0, 0, Math.PI * 2);
    ctx.fillStyle   = char.color;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, -22, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#ffe0bd';
    ctx.fill();
  }

  // ── Atmosphere & transitions ───────────────────────────────────────────────

  /** Ambient particles + vignette drawn on top of the world. */
  drawAtmosphere() {
    const ctx = this.ctx;
    const w = this.width, h = this.height, t = this._time;

    // Ambient particles
    ctx.save();
    if (this._ambient === 'exterior') {
      // Drifting pollen / leaves in the garden
      for (let i = 0; i < 22; i++) {
        const seed = i * 127.1;
        const x = ((seed * 3.7 + t * (12 + (i % 5) * 4)) % (w + 80)) - 40;
        const y = ((seed * 1.9 + Math.sin(t * 0.6 + i) * 26 + t * 4) % (h + 40)) - 20;
        const r = 1.2 + (i % 3) * 0.6;
        ctx.globalAlpha = 0.16 + 0.10 * Math.sin(t * 1.3 + i);
        ctx.fillStyle = i % 4 === 0 ? '#a8c860' : '#f0e6a8';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Dust motes floating in the museum light
      for (let i = 0; i < 26; i++) {
        const seed = i * 173.7;
        const x = ((seed * 5.1 + Math.sin(t * 0.35 + i * 2) * 40 + t * 3) % (w + 60)) - 30;
        const y = ((seed * 2.3 + Math.cos(t * 0.3 + i) * 30 - t * 2 + 2000) % (h + 60)) - 30;
        const r = 0.8 + (i % 3) * 0.7;
        ctx.globalAlpha = 0.10 + 0.08 * Math.sin(t * 0.9 + i * 1.7);
        ctx.fillStyle = '#ffe8b8';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // Soft vignette
    if (!this._vignette) {
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35,
                                         w / 2, h / 2, Math.max(w, h) * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.38)');
      this._vignette = g;
    }
    ctx.fillStyle = this._vignette;
    ctx.fillRect(0, 0, w, h);
  }

  /** Black fade overlay for zone transitions. */
  drawFade() {
    if (this._fade <= 0) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = this._fade;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.restore();
  }

  /** Render a character preview into a small canvas element. */
  drawCharacterPreview(canvas, style) {
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || canvas.width;
    const cssH = canvas.clientHeight || canvas.height;
    if (canvas.width !== Math.round(cssW * dpr)) {
      canvas.width  = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.width  = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Gallery spotlight backdrop
    const glow = ctx.createRadialGradient(cssW / 2, cssH * 0.42, 4, cssW / 2, cssH * 0.5, cssH * 0.72);
    glow.addColorStop(0, 'rgba(220,190,95,0.20)');
    glow.addColorStop(0.5, 'rgba(220,190,95,0.06)');
    glow.addColorStop(1, 'rgba(220,190,95,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, cssW, cssH);

    // Pedestal
    ctx.beginPath();
    ctx.ellipse(cssW / 2, cssH * 0.88, cssW * 0.32, 7, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(200,168,48,0.38)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.save();
    ctx.translate(cssW / 2, cssH * 0.86);
    ctx.scale(1.45, 1.45);
    if (style === 'edwdw') {
      this._drawEdwdw(ctx, 'se', 0, false, false);
    } else if (style === 'sabibi') {
      this._drawSabibi(ctx, 'se', 0, false, false);
    }
    ctx.restore();
  }

  _darken(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = Math.max(0, ((n >> 16) & 255) - 40);
    const g = Math.max(0, ((n >> 8)  & 255) - 40);
    const b = Math.max(0, ( n        & 255) - 40);
    return `rgb(${r},${g},${b})`;
  }
}
