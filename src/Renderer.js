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
  // Young man, dark brown long hair tied back, long gray coat, glasses.

  _drawEdwdw(ctx, facing, walkFrame, moving, blink = false) {
    // se/sw = front view  |  ne/nw = back view
    // sw/nw = mirror of se/ne via scale(-1,1)
    const isFront = facing === 'se' || facing === 'sw';
    const flip    = (facing === 'sw' || facing === 'nw') ? -1 : 1;
    ctx.save();
    ctx.scale(flip, 1);
    if (isFront) this._edwdwFront(ctx, walkFrame, moving, blink);
    else         this._edwdwBack(ctx, walkFrame, moving, blink);
    ctx.restore();
  }

  _edwdwFront(ctx, walkFrame, moving, blink = false) {
    const t      = this._time;
    const swing  = moving ? Math.sin(walkFrame * Math.PI / 2) : 0;
    const stepL  = moving ? Math.max(0,  swing) : 0;
    const stepR  = moving ? Math.max(0, -swing) : 0;
    const swayX  = moving ? swing * 1.1 : Math.sin(t * 1.1) * 0.35;
    const rim    = this._ambient === 'museum' ? '#ffe4a8' : '#d4ecff';

    // ── Legs & shoes ─────────────────────────────────────────────────────
    const drawLeg = (x, lift, side) => {
      const ankleY = -2 - lift * 2.2;
      // Pants
      const legGrad = ctx.createLinearGradient(x - 3, 0, x + 3, 0);
      legGrad.addColorStop(0, '#2a2c35');
      legGrad.addColorStop(0.55, '#3a3d48');
      legGrad.addColorStop(1, '#272932');
      ctx.fillStyle = legGrad;
      ctx.beginPath();
      ctx.roundRect(x - 2.9, -17, 5.8, Math.max(4, ankleY + 17), 2.2);
      ctx.fill();

      // Shoe
      ctx.fillStyle = '#14131a';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.5, ankleY + 0.5, 3.9, 2.3, side * 0.12, 0, Math.PI * 2);
      ctx.fill();
      // Shoe highlight
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.5 - 0.8, ankleY - 0.5, 1.7, 0.7, 0, 0, Math.PI * 2);
      ctx.fill();
    };
    drawLeg(-4.2, stepR, -1);
    drawLeg( 4.2, stepL,  1);

    // ── Arms (behind the coat silhouette) ────────────────────────────────
    const drawArm = (shoulderX, angle, light) => {
      ctx.save();
      ctx.translate(shoulderX, -45);
      ctx.rotate(angle);

      const sleeve = ctx.createLinearGradient(-2.5, 0, 2.5, 0);
      sleeve.addColorStop(0, light ? '#555a6b' : '#474b5b');
      sleeve.addColorStop(0.6, light ? '#757a8d' : '#606578');
      sleeve.addColorStop(1, light ? '#8b90a3' : '#73788b');

      ctx.fillStyle = sleeve;
      ctx.beginPath();
      ctx.moveTo(-2.9, 0);
      ctx.quadraticCurveTo(-3.4, 10, -2.5, 20);
      ctx.quadraticCurveTo(0, 22, 2.5, 20);
      ctx.quadraticCurveTo(3.4, 10, 2.9, 0);
      ctx.closePath();
      ctx.fill();

      // Cuff
      ctx.fillStyle = '#3e4252';
      ctx.beginPath();
      ctx.roundRect(-2.7, 17.2, 5.4, 2.2, 1);
      ctx.fill();

      // Hand
      const handGrad = ctx.createRadialGradient(-0.6, 21.4, 0.3, 0, 22, 3);
      handGrad.addColorStop(0, '#f9ddba');
      handGrad.addColorStop(1, '#dfb086');
      ctx.fillStyle = handGrad;
      ctx.beginPath();
      ctx.ellipse(0, 22.2, 2.7, 2.9, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    };
    drawArm(-10.2,  swing * 0.30, false);
    drawArm( 10.2, -swing * 0.30, true);

    // ── Long gray coat ────────────────────────────────────────────────────
    const coatGrad = ctx.createLinearGradient(-13, 0, 13, 0);
    coatGrad.addColorStop(0,    '#474b5c');
    coatGrad.addColorStop(0.42, '#606478');
    coatGrad.addColorStop(0.78, '#737891');
    coatGrad.addColorStop(1,    '#8a8fa8');

    ctx.fillStyle = coatGrad;
    ctx.beginPath();
    ctx.moveTo(-9.4, -48.5);
    ctx.quadraticCurveTo(-11.2, -38, -9.4, -30);
    ctx.quadraticCurveTo(-12.2, -20, -13.2 + swayX, -9.2);
    ctx.quadraticCurveTo(0, -6.6, 13.2 + swayX, -9.2);
    ctx.quadraticCurveTo(12.2, -20, 9.4, -30);
    ctx.quadraticCurveTo(11.2, -38, 9.4, -48.5);
    ctx.quadraticCurveTo(0, -51.2, -9.4, -48.5);
    ctx.closePath();
    ctx.fill();

    // Left-side coat shading
    ctx.save();
    ctx.clip();
    const sideShade = ctx.createLinearGradient(-13, 0, -2, 0);
    sideShade.addColorStop(0, 'rgba(20,22,36,0.34)');
    sideShade.addColorStop(1, 'rgba(20,22,36,0)');
    ctx.fillStyle = sideShade;
    ctx.fillRect(-14, -52, 14, 46);
    // Warm rim light on the right edge
    const rimGrad = ctx.createLinearGradient(7, 0, 13, 0);
    rimGrad.addColorStop(0, 'rgba(255,255,255,0)');
    rimGrad.addColorStop(1, rim);
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = rimGrad;
    ctx.fillRect(7, -52, 9, 46);
    ctx.restore();

    // Bottom hem accent
    ctx.strokeStyle = 'rgba(30,32,46,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-12.4 + swayX, -10.4);
    ctx.quadraticCurveTo(0, -8, 12.4 + swayX, -10.4);
    ctx.stroke();

    // Center seam + buttons
    ctx.strokeStyle = 'rgba(32,34,48,0.6)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(0, -38);
    ctx.lineTo(swayX * 0.7, -8.8);
    ctx.stroke();
    ctx.fillStyle = '#2c2f3d';
    for (const by of [-34.5, -28.2, -22]) {
      ctx.beginPath();
      ctx.arc(0.2 + (by + 34.5) * 0.03, by, 1.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.arc(0.6 + (by + 34.5) * 0.03, by - 0.4, 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2c2f3d';
    }

    // Lapels
    ctx.fillStyle = '#3e4252';
    ctx.beginPath();
    ctx.moveTo(-9.2, -48.2);
    ctx.quadraticCurveTo(-6.4, -43.5, -2.2, -38.8);
    ctx.lineTo(-5.2, -39.8);
    ctx.lineTo(-3.2, -43.2);
    ctx.quadraticCurveTo(-6.4, -46.2, -7.6, -48.8);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#565a6d';
    ctx.beginPath();
    ctx.moveTo(9.2, -48.2);
    ctx.quadraticCurveTo(6.4, -43.5, 2.2, -38.8);
    ctx.lineTo(5.2, -39.8);
    ctx.lineTo(3.2, -43.2);
    ctx.quadraticCurveTo(6.4, -46.2, 7.6, -48.8);
    ctx.closePath();
    ctx.fill();

    // Shirt peek + collar
    ctx.fillStyle = '#efeef7';
    ctx.beginPath();
    ctx.moveTo(-2.4, -48.6);
    ctx.lineTo(0.4, -43.2);
    ctx.lineTo(2.6, -48.6);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#3a3e4e';
    ctx.beginPath();
    ctx.moveTo(-4.8, -48.8);
    ctx.lineTo(-1.6, -49.6);
    ctx.lineTo(-2.6, -47.4);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(5.0, -48.8);
    ctx.lineTo(1.8, -49.6);
    ctx.lineTo(2.8, -47.4);
    ctx.closePath();
    ctx.fill();

    // ── Neck ──────────────────────────────────────────────────────────────
    const skinGrad = ctx.createLinearGradient(-6, -70, 6, -50);
    skinGrad.addColorStop(0, '#fce3c4');
    skinGrad.addColorStop(0.6, '#f3cda4');
    skinGrad.addColorStop(1, '#e2b389');
    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.roundRect(-2.5, -53.4, 5, 5.4, 1.6);
    ctx.fill();
    ctx.fillStyle = 'rgba(150,95,62,0.22)';
    ctx.beginPath();
    ctx.ellipse(0, -52.2, 2.5, 1.1, 0, 0, Math.PI * 2);
    ctx.fill();

    // ── Head ──────────────────────────────────────────────────────────────
    const hx = 0.4, hy = -60.4;
    // Ear
    ctx.fillStyle = '#e9bd93';
    ctx.beginPath();
    ctx.ellipse(hx - 8.0, hy + 1.2, 1.5, 2.0, 0, 0, Math.PI * 2);
    ctx.fill();

    // Back hair silhouette framing the face
    ctx.fillStyle = '#231408';
    ctx.beginPath();
    ctx.ellipse(hx, hy - 1.5, 9.2, 10.6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Face
    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.ellipse(hx, hy, 8.0, 8.9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(160,102,68,0.35)';
    ctx.lineWidth = 0.6;
    ctx.stroke();

    // ── Hair — dark brown, swept back with a top bun ──────────────────────
    const hairGrad = ctx.createLinearGradient(hx - 8, hy - 11, hx + 8, hy + 2);
    hairGrad.addColorStop(0, '#3d2510');
    hairGrad.addColorStop(0.45, '#2a1809');
    hairGrad.addColorStop(1, '#180d05');

    // Top bun / tied mass
    ctx.fillStyle = '#2a1809';
    ctx.beginPath();
    ctx.ellipse(hx + 0.6, hy - 10.4, 5.2, 3.5, 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#120904';
    ctx.beginPath();
    ctx.ellipse(hx + 0.4, hy - 9.6, 3.7, 1.3, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#3d2510';
    ctx.beginPath();
    ctx.ellipse(hx - 0.8, hy - 11.4, 3.2, 1.5, -0.2, 0, Math.PI * 2);
    ctx.fill();

    // Fringe / hair cap
    ctx.fillStyle = hairGrad;
    ctx.beginPath();
    ctx.moveTo(hx - 8.6, hy - 0.6);
    ctx.bezierCurveTo(hx - 9.6, hy - 7.4, hx - 5.2, hy - 11.6, hx + 0.6, hy - 11.4);
    ctx.bezierCurveTo(hx + 6.6, hy - 11.2, hx + 9.6, hy - 6.6, hx + 8.6, hy + 0.4);
    ctx.bezierCurveTo(hx + 8.0, hy - 3.8, hx + 6.0, hy - 6.2, hx + 2.4, hy - 6.8);
    ctx.bezierCurveTo(hx - 1.6, hy - 7.4, hx - 5.4, hy - 5.4, hx - 7.4, hy - 1.4);
    ctx.closePath();
    ctx.fill();

    // Side locks
    ctx.fillStyle = '#251508';
    ctx.beginPath();
    ctx.moveTo(hx - 8.0, hy - 2.4);
    ctx.quadraticCurveTo(hx - 9.6, hy + 4, hx - 7.8, hy + 10.0);
    ctx.quadraticCurveTo(hx - 6.6, hy + 4.5, hx - 6.4, hy - 1.6);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx + 8.0, hy - 2.6);
    ctx.quadraticCurveTo(hx + 8.8, hy + 2.8, hx + 7.4, hy + 6.6);
    ctx.quadraticCurveTo(hx + 7.0, hy + 2, hx + 6.6, hy - 1.8);
    ctx.closePath();
    ctx.fill();

    // Hair highlights
    ctx.strokeStyle = 'rgba(122,80,40,0.55)';
    ctx.lineWidth = 0.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hx - 5.4, hy - 8.2);
    ctx.quadraticCurveTo(hx - 1.4, hy - 10.6, hx + 3.2, hy - 9.4);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(210,160,105,0.28)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(hx - 3.8, hy - 9.4);
    ctx.quadraticCurveTo(hx - 0.4, hy - 11.0, hx + 2.2, hy - 10.4);
    ctx.stroke();

    // ── Face details ──────────────────────────────────────────────────────
    const eyeY = hy + 0.8;
    // Blush
    ctx.fillStyle = 'rgba(214,120,108,0.18)';
    ctx.beginPath();
    ctx.ellipse(hx - 4.8, eyeY + 4.4, 2.3, 1.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(hx + 5.2, eyeY + 4.4, 2.3, 1.3, 0, 0, Math.PI * 2);
    ctx.fill();

    // Eyes
    ctx.fillStyle = '#2c1a10';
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
        ctx.fillStyle = '#2c1a10';
        ctx.beginPath();
        ctx.ellipse(ex, eyeY, 1.25, 1.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath();
        ctx.arc(ex - 0.4, eyeY - 0.5, 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Glasses — dark rectangular frames
    ctx.strokeStyle = '#231c29';
    ctx.lineWidth = 1.15;
    ctx.lineJoin = 'round';
    ctx.fillStyle = 'rgba(185,215,245,0.10)';
    const lensW = 6.6, lensH = 4.9, lensY = eyeY - 2.45;
    ctx.beginPath(); ctx.roundRect(hx - 7.8, lensY, lensW, lensH, 1.7); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.roundRect(hx + 1.2, lensY, lensW, lensH, 1.7); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(hx - 1.2, eyeY - 0.2);
    ctx.quadraticCurveTo(hx, eyeY - 1.0, hx + 1.2, eyeY - 0.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(hx - 7.8, eyeY - 0.4);
    ctx.lineTo(hx - 9.4, eyeY + 0.1);
    ctx.moveTo(hx + 7.8, eyeY - 0.4);
    ctx.lineTo(hx + 9.4, eyeY + 0.1);
    ctx.stroke();

    // Lens glint
    const glint = 0.22 + 0.12 * Math.sin(t * 1.7);
    ctx.strokeStyle = `rgba(255,255,255,${glint})`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx - 6.8, lensY + 1.4);
    ctx.lineTo(hx - 4.6, lensY + 0.8);
    ctx.moveTo(hx + 2.2, lensY + 1.4);
    ctx.lineTo(hx + 4.4, lensY + 0.8);
    ctx.stroke();

    // Nose
    ctx.strokeStyle = 'rgba(170,112,78,0.55)';
    ctx.lineWidth = 0.7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hx + 0.2, eyeY + 2.0);
    ctx.quadraticCurveTo(hx + 0.7, eyeY + 3.2, hx - 0.2, eyeY + 3.4);
    ctx.stroke();

    // Mouth — gentle smile
    ctx.strokeStyle = '#9c5f4a';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(hx - 1.9, eyeY + 5.0);
    ctx.quadraticCurveTo(hx + 0.2, eyeY + 6.4, hx + 2.2, eyeY + 4.9);
    ctx.stroke();
  }

  _edwdwBack(ctx, walkFrame, moving, blink = false) {
    const t      = this._time;
    const swing  = moving ? Math.sin(walkFrame * Math.PI / 2) : 0;
    const stepL  = moving ? Math.max(0,  swing) : 0;
    const stepR  = moving ? Math.max(0, -swing) : 0;
    const swayX  = moving ? swing * 1.1 : Math.sin(t * 1.1) * 0.35;
    const rim    = this._ambient === 'museum' ? '#ffe4a8' : '#d4ecff';

    // ── Legs & shoes ─────────────────────────────────────────────────────
    const drawLeg = (x, lift, side) => {
      const ankleY = -2 - lift * 2.2;
      const legGrad = ctx.createLinearGradient(x - 3, 0, x + 3, 0);
      legGrad.addColorStop(0, '#262832');
      legGrad.addColorStop(0.55, '#363944');
      legGrad.addColorStop(1, '#23252e');
      ctx.fillStyle = legGrad;
      ctx.beginPath();
      ctx.roundRect(x - 2.9, -17, 5.8, Math.max(4, ankleY + 17), 2.2);
      ctx.fill();

      ctx.fillStyle = '#14131a';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.4, ankleY + 0.5, 3.8, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
    };
    drawLeg(-4.2, stepR, -1);
    drawLeg( 4.2, stepL,  1);

    // ── Arms ──────────────────────────────────────────────────────────────
    const drawArm = (shoulderX, angle, light) => {
      ctx.save();
      ctx.translate(shoulderX, -45);
      ctx.rotate(angle);
      const sleeve = ctx.createLinearGradient(-2.5, 0, 2.5, 0);
      sleeve.addColorStop(0, light ? '#535769' : '#444857');
      sleeve.addColorStop(0.6, light ? '#707589' : '#5d6274');
      sleeve.addColorStop(1, light ? '#858a9e' : '#6f7487');
      ctx.fillStyle = sleeve;
      ctx.beginPath();
      ctx.moveTo(-2.9, 0);
      ctx.quadraticCurveTo(-3.4, 10, -2.5, 20);
      ctx.quadraticCurveTo(0, 22, 2.5, 20);
      ctx.quadraticCurveTo(3.4, 10, 2.9, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#3c4050';
      ctx.beginPath();
      ctx.roundRect(-2.7, 17.2, 5.4, 2.2, 1);
      ctx.fill();
      const handGrad = ctx.createRadialGradient(-0.6, 21.4, 0.3, 0, 22, 3);
      handGrad.addColorStop(0, '#f9ddba');
      handGrad.addColorStop(1, '#dfb086');
      ctx.fillStyle = handGrad;
      ctx.beginPath();
      ctx.ellipse(0, 22.2, 2.7, 2.9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    drawArm(-10.2, -swing * 0.30, false);
    drawArm( 10.2,  swing * 0.30, true);

    // ── Coat back ─────────────────────────────────────────────────────────
    const coatGrad = ctx.createLinearGradient(-13, 0, 13, 0);
    coatGrad.addColorStop(0,    '#3f4354');
    coatGrad.addColorStop(0.45, '#5c6074');
    coatGrad.addColorStop(0.8,  '#70758c');
    coatGrad.addColorStop(1,    '#8388a0');

    ctx.fillStyle = coatGrad;
    ctx.beginPath();
    ctx.moveTo(-9.4, -48.5);
    ctx.quadraticCurveTo(-11.2, -38, -9.4, -30);
    ctx.quadraticCurveTo(-12.2, -20, -13.2 + swayX, -9.2);
    ctx.quadraticCurveTo(0, -6.6, 13.2 + swayX, -9.2);
    ctx.quadraticCurveTo(12.2, -20, 9.4, -30);
    ctx.quadraticCurveTo(11.2, -38, 9.4, -48.5);
    ctx.quadraticCurveTo(0, -51.2, -9.4, -48.5);
    ctx.closePath();
    ctx.fill();

    // Edge shading + rim light
    ctx.save();
    ctx.clip();
    const edgeShade = ctx.createLinearGradient(-13, 0, -4, 0);
    edgeShade.addColorStop(0, 'rgba(18,20,32,0.36)');
    edgeShade.addColorStop(1, 'rgba(18,20,32,0)');
    ctx.fillStyle = edgeShade;
    ctx.fillRect(-14, -52, 10, 46);
    const rimGrad = ctx.createLinearGradient(8, 0, 13, 0);
    rimGrad.addColorStop(0, 'rgba(255,255,255,0)');
    rimGrad.addColorStop(1, rim);
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = rimGrad;
    ctx.fillRect(8, -52, 8, 46);
    ctx.restore();

    // Back seam
    ctx.strokeStyle = 'rgba(30,32,46,0.6)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(0, -45);
    ctx.lineTo(swayX * 0.6, -8.6);
    ctx.stroke();
    // Hem shadow
    ctx.strokeStyle = 'rgba(28,30,44,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-12.4 + swayX, -10.4);
    ctx.quadraticCurveTo(0, -8, 12.4 + swayX, -10.4);
    ctx.stroke();

    // Back collar
    ctx.fillStyle = '#343848';
    ctx.beginPath();
    ctx.roundRect(-5.2, -50.2, 10.4, 3.2, 1.4);
    ctx.fill();

    // ── Neck ──────────────────────────────────────────────────────────────
    ctx.fillStyle = '#e6b98f';
    ctx.beginPath();
    ctx.roundRect(-2.3, -53.2, 4.6, 5.2, 1.5);
    ctx.fill();

    // ── Head — full dark hair from behind ─────────────────────────────────
    const hx = 0.2, hy = -61;
    ctx.fillStyle = '#1b0f06';
    ctx.beginPath();
    ctx.ellipse(hx, hy, 8.9, 10.0, 0, 0, Math.PI * 2);
    ctx.fill();

    // Skin at nape
    ctx.fillStyle = '#e6b98f';
    ctx.beginPath();
    ctx.ellipse(hx, hy + 7.4, 4.6, 2.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1b0f06';
    ctx.beginPath();
    ctx.ellipse(hx, hy + 5.4, 7.8, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Hair sheen
    const sheen = ctx.createRadialGradient(hx - 2.5, hy - 4, 1, hx, hy, 11);
    sheen.addColorStop(0, 'rgba(105,68,34,0.5)');
    sheen.addColorStop(1, 'rgba(105,68,34,0)');
    ctx.fillStyle = sheen;
    ctx.beginPath();
    ctx.ellipse(hx, hy, 8.9, 10.0, 0, 0, Math.PI * 2);
    ctx.fill();

    // ── Ponytail (signature back view) ────────────────────────────────────
    const tailSway = (moving ? swing * 2.4 : Math.sin(t * 1.5) * 1.1) + swayX * 0.4;
    // Hair tie
    ctx.fillStyle = '#120b0b';
    ctx.beginPath();
    ctx.roundRect(hx - 4.4, hy - 4.4, 8.8, 2.8, 1.4);
    ctx.fill();

    const tailGrad = ctx.createLinearGradient(hx - 5, hy, hx + 6, hy + 26);
    tailGrad.addColorStop(0, '#33200e');
    tailGrad.addColorStop(0.5, '#2a1809');
    tailGrad.addColorStop(1, '#1a0e05');
    ctx.fillStyle = tailGrad;
    ctx.beginPath();
    ctx.moveTo(hx - 4.8, hy - 3.6);
    ctx.bezierCurveTo(hx - 7.8 + tailSway * 0.3, hy + 5, hx - 7.4 + tailSway * 0.8, hy + 15, hx - 4.4 + tailSway, hy + 24);
    ctx.quadraticCurveTo(hx - 0.4 + tailSway, hy + 28.5, hx + 3.8 + tailSway, hy + 23.6);
    ctx.bezierCurveTo(hx + 6.6 + tailSway * 0.8, hy + 14, hx + 6.8 + tailSway * 0.3, hy + 5, hx + 4.8, hy - 3.6);
    ctx.closePath();
    ctx.fill();

    // Ponytail strands
    ctx.strokeStyle = 'rgba(120,78,40,0.55)';
    ctx.lineWidth = 0.9;
    ctx.lineCap = 'round';
    for (const off of [-1.8, 0.4, 2.4]) {
      ctx.beginPath();
      ctx.moveTo(hx + off, hy);
      ctx.bezierCurveTo(
        hx + off - 1.2 + tailSway * 0.5, hy + 8,
        hx + off - 0.6 + tailSway * 0.8, hy + 16,
        hx + off * 0.5 + tailSway, hy + 23,
      );
      ctx.stroke();
    }

    // Top crown detail
    ctx.strokeStyle = 'rgba(150,100,55,0.35)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx - 5.6, hy - 7.2);
    ctx.quadraticCurveTo(hx - 1, hy - 10.2, hx + 4.6, hy - 8.0);
    ctx.stroke();
  }

  // ── Sabibi — detailed character ───────────────────────────────────────────
  // Young woman, shorter than Edwdw, blue-black loose hair, white aesthetic coat, round glasses.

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
    const t      = this._time;
    const swing  = moving ? Math.sin(walkFrame * Math.PI / 2) : 0;
    const stepL  = moving ? Math.max(0,  swing) : 0;
    const stepR  = moving ? Math.max(0, -swing) : 0;
    const swayX  = moving ? swing * 1.0 : Math.sin(t * 1.2 + 1) * 0.3;
    const hairSway = moving ? swing * 1.8 : Math.sin(t * 1.4 + 0.5) * 0.9;
    const rim    = this._ambient === 'museum' ? '#fff0c8' : '#dff2ff';

    // ── Legs & shoes ─────────────────────────────────────────────────────
    const drawLeg = (x, lift, side) => {
      const ankleY = -2 - lift * 2.0;
      // White tights
      const tightsGrad = ctx.createLinearGradient(x - 2.5, 0, x + 2.5, 0);
      tightsGrad.addColorStop(0, '#dcd5ee');
      tightsGrad.addColorStop(0.55, '#f0ecfa');
      tightsGrad.addColorStop(1, '#e2dcf2');
      ctx.fillStyle = tightsGrad;
      ctx.beginPath();
      ctx.roundRect(x - 2.4, -15, 4.8, Math.max(4, ankleY + 15), 2.0);
      ctx.fill();

      // Mary Jane shoe
      ctx.fillStyle = '#f6f2ff';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.4, ankleY + 0.4, 3.5, 2.1, side * 0.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(160,145,205,0.7)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
      // Strap
      ctx.strokeStyle = '#b9addf';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - 1.8, ankleY - 1.8);
      ctx.quadraticCurveTo(x, ankleY - 2.6, x + 1.8, ankleY - 1.8);
      ctx.stroke();
    };
    drawLeg(-3.6, stepR, -1);
    drawLeg( 3.6, stepL,  1);

    // ── Arms ──────────────────────────────────────────────────────────────
    const drawArm = (shoulderX, angle, light) => {
      ctx.save();
      ctx.translate(shoulderX, -40);
      ctx.rotate(angle);
      const sleeve = ctx.createLinearGradient(-2.5, 0, 2.5, 0);
      sleeve.addColorStop(0, light ? '#eae5f8' : '#ded8f1');
      sleeve.addColorStop(0.55, light ? '#fdfcff' : '#f4f1fc');
      sleeve.addColorStop(1, light ? '#ffffff' : '#faf8ff');
      ctx.fillStyle = sleeve;
      ctx.beginPath();
      ctx.moveTo(-2.7, 0);
      ctx.quadraticCurveTo(-3.2, 9, -2.3, 18);
      ctx.quadraticCurveTo(0, 20, 2.3, 18);
      ctx.quadraticCurveTo(3.2, 9, 2.7, 0);
      ctx.closePath();
      ctx.fill();

      // Cuff accent
      ctx.strokeStyle = '#cfc8e8';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-2.3, 15.8);
      ctx.quadraticCurveTo(0, 16.8, 2.3, 15.8);
      ctx.stroke();

      // Hand
      const handGrad = ctx.createRadialGradient(-0.5, 19.4, 0.3, 0, 20, 2.8);
      handGrad.addColorStop(0, '#fde4cc');
      handGrad.addColorStop(1, '#eabf9d');
      ctx.fillStyle = handGrad;
      ctx.beginPath();
      ctx.ellipse(0, 20.4, 2.5, 2.7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    drawArm(-9.2,  swing * 0.28, false);
    drawArm( 9.2, -swing * 0.28, true);

    // ── White oversized coat ──────────────────────────────────────────────
    const coatGrad = ctx.createLinearGradient(-13, 0, 13, 0);
    coatGrad.addColorStop(0,    '#d9d3ee');
    coatGrad.addColorStop(0.35, '#eeebfa');
    coatGrad.addColorStop(0.75, '#fbfaff');
    coatGrad.addColorStop(1,    '#ffffff');

    ctx.fillStyle = coatGrad;
    ctx.beginPath();
    ctx.moveTo(-8.4, -43.2);
    ctx.quadraticCurveTo(-10.0, -34, -8.6, -27.4);
    ctx.quadraticCurveTo(-11.6, -18.5, -12.6 + swayX, -8.6);
    ctx.quadraticCurveTo(0, -5.8, 12.6 + swayX, -8.6);
    ctx.quadraticCurveTo(11.6, -18.5, 8.6, -27.4);
    ctx.quadraticCurveTo(10.0, -34, 8.4, -43.2);
    ctx.quadraticCurveTo(0, -45.8, -8.4, -43.2);
    ctx.closePath();
    ctx.fill();

    // Soft lavender shading on the left + warm rim on the right
    ctx.save();
    ctx.clip();
    const sideShade = ctx.createLinearGradient(-13, 0, -2, 0);
    sideShade.addColorStop(0, 'rgba(150,140,205,0.22)');
    sideShade.addColorStop(1, 'rgba(150,140,205,0)');
    ctx.fillStyle = sideShade;
    ctx.fillRect(-14, -47, 14, 42);
    const rimGrad = ctx.createLinearGradient(7, 0, 13, 0);
    rimGrad.addColorStop(0, 'rgba(255,255,255,0)');
    rimGrad.addColorStop(1, rim);
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = rimGrad;
    ctx.fillRect(7, -47, 8, 42);
    ctx.restore();

    // Hem shadow line
    ctx.strokeStyle = 'rgba(165,155,210,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-11.8 + swayX, -9.8);
    ctx.quadraticCurveTo(0, -7.3, 11.8 + swayX, -9.8);
    ctx.stroke();

    // Center seam + button
    ctx.strokeStyle = 'rgba(178,170,218,0.7)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(0, -32);
    ctx.lineTo(swayX * 0.75, -8.2);
    ctx.stroke();
    ctx.fillStyle = '#a9a2ce';
    ctx.beginPath();
    ctx.arc(0.2, -25.4, 1.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.arc(0.6, -25.9, 0.45, 0, Math.PI * 2);
    ctx.fill();

    // Lapels (clean, minimal)
    ctx.fillStyle = '#d5cfea';
    ctx.beginPath();
    ctx.moveTo(-8.2, -43.2);
    ctx.quadraticCurveTo(-5.4, -38.4, -1.8, -34.2);
    ctx.lineTo(-4.6, -35.2);
    ctx.lineTo(-2.8, -38.6);
    ctx.quadraticCurveTo(-5.6, -41.2, -6.8, -43.6);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(8.2, -43.2);
    ctx.quadraticCurveTo(5.4, -38.4, 1.8, -34.2);
    ctx.lineTo(4.6, -35.2);
    ctx.lineTo(2.8, -38.6);
    ctx.quadraticCurveTo(5.6, -41.2, 6.8, -43.6);
    ctx.closePath();
    ctx.fill();

    // Tiny golden star pin
    ctx.fillStyle = '#d8b95a';
    ctx.beginPath();
    ctx.arc(-6.0, -37.4, 1.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,245,200,0.8)';
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    ctx.arc(-6.0, -37.4, 1.15, 0, Math.PI * 2);
    ctx.stroke();

    // Collar
    ctx.fillStyle = '#e3def4';
    ctx.beginPath();
    ctx.moveTo(-4.4, -43.8);
    ctx.lineTo(4.4, -43.8);
    ctx.lineTo(5.4, -46.2);
    ctx.lineTo(-5.4, -46.2);
    ctx.closePath();
    ctx.fill();

    // ── Neck ──────────────────────────────────────────────────────────────
    const skinGrad = ctx.createLinearGradient(-6, -64, 6, -44);
    skinGrad.addColorStop(0, '#fde8d2');
    skinGrad.addColorStop(0.6, '#f7d5b4');
    skinGrad.addColorStop(1, '#e9bd98');
    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.roundRect(-2.3, -48.2, 4.6, 5.0, 1.5);
    ctx.fill();
    ctx.fillStyle = 'rgba(160,105,75,0.2)';
    ctx.beginPath();
    ctx.ellipse(0, -47.0, 2.3, 1.0, 0, 0, Math.PI * 2);
    ctx.fill();

    // ── Flowing blue-black hair (back layer) ──────────────────────────────
    const hairBase = ctx.createLinearGradient(-10, -62, 10, -20);
    hairBase.addColorStop(0, '#1a1838');
    hairBase.addColorStop(0.5, '#0d0b20');
    hairBase.addColorStop(1, '#070614');

    ctx.fillStyle = hairBase;
    ctx.beginPath();
    ctx.moveTo(-7.6, -55);
    ctx.bezierCurveTo(-10.4 + hairSway * 0.2, -46, -11.8 + hairSway * 0.6, -34, -9.8 + hairSway, -24);
    ctx.quadraticCurveTo(-7.4 + hairSway, -21.6, -5.6 + hairSway * 0.7, -25);
    ctx.bezierCurveTo(-5.6 + hairSway * 0.3, -33, -5.4, -43, -5.2, -51);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(7.6, -55);
    ctx.bezierCurveTo(10.4 + hairSway * 0.2, -46, 11.8 + hairSway * 0.6, -34, 9.8 + hairSway, -24);
    ctx.quadraticCurveTo(7.4 + hairSway, -21.6, 5.6 + hairSway * 0.7, -25);
    ctx.bezierCurveTo(5.6 + hairSway * 0.3, -33, 5.4, -43, 5.2, -51);
    ctx.closePath();
    ctx.fill();

    // ── Head ──────────────────────────────────────────────────────────────
    const hx = 0, hy = -55.4;
    // Ear
    ctx.fillStyle = '#efc19a';
    ctx.beginPath();
    ctx.ellipse(hx - 7.4, hy + 1.0, 1.3, 1.8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Face
    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.ellipse(hx, hy, 7.4, 8.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(165,110,80,0.32)';
    ctx.lineWidth = 0.6;
    ctx.stroke();

    // ── Hair — blue-black fringe and side locks ───────────────────────────
    // Top mass
    ctx.fillStyle = hairBase;
    ctx.beginPath();
    ctx.ellipse(hx, hy - 5.4, 7.8, 4.6, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx - 7.8, hy - 4.2);
    ctx.bezierCurveTo(hx - 8.6, hy + 0.4, hx - 7.0, hy + 6.6, hx - 6.0 + hairSway * 0.4, hy + 11.2);
    ctx.quadraticCurveTo(hx - 4.8 + hairSway * 0.3, hy + 5.4, hx - 5.2, hy - 3.4);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx + 7.8, hy - 4.2);
    ctx.bezierCurveTo(hx + 8.6, hy + 0.4, hx + 7.0, hy + 6.6, hx + 6.0 + hairSway * 0.4, hy + 11.2);
    ctx.quadraticCurveTo(hx + 4.8 + hairSway * 0.3, hy + 5.4, hx + 5.2, hy - 3.4);
    ctx.closePath();
    ctx.fill();

    // Swept fringe
    ctx.beginPath();
    ctx.moveTo(hx - 7.6, hy - 3.6);
    ctx.bezierCurveTo(hx - 8.0, hy - 9.6, hx - 3.8, hy - 12.4, hx + 0.6, hy - 12.2);
    ctx.bezierCurveTo(hx + 5.4, hy - 12.0, hx + 8.4, hy - 8.0, hx + 7.6, hy - 3.0);
    ctx.bezierCurveTo(hx + 6.4, hy - 6.6, hx + 4.2, hy - 8.2, hx + 1.4, hy - 8.4);
    ctx.bezierCurveTo(hx - 1.6, hy - 8.6, hx - 4.6, hy - 7.0, hx - 6.0, hy - 3.4);
    ctx.closePath();
    ctx.fill();

    // Side strands over cheeks
    ctx.fillStyle = '#100e24';
    ctx.beginPath();
    ctx.moveTo(hx - 7.2, hy - 3.2);
    ctx.quadraticCurveTo(hx - 8.6, hy + 4.2, hx - 7.0 + hairSway * 0.3, hy + 10.6);
    ctx.quadraticCurveTo(hx - 6.0, hy + 4.4, hx - 5.6, hy - 2.4);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx + 7.2, hy - 3.2);
    ctx.quadraticCurveTo(hx + 8.6, hy + 4.2, hx + 7.0 + hairSway * 0.3, hy + 10.6);
    ctx.quadraticCurveTo(hx + 6.0, hy + 4.4, hx + 5.6, hy - 2.4);
    ctx.closePath();
    ctx.fill();

    // Blue-violet hair highlights
    ctx.strokeStyle = 'rgba(86,78,150,0.6)';
    ctx.lineWidth = 0.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hx - 5.2, hy - 9.2);
    ctx.quadraticCurveTo(hx - 1.2, hy - 11.4, hx + 3.4, hy - 10.0);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(150,140,230,0.35)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(hx - 3.8, hy - 10.2);
    ctx.quadraticCurveTo(hx - 0.4, hy - 11.8, hx + 2.4, hy - 11.2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(86,78,150,0.45)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx - 8.6 + hairSway * 0.4, hy + 0.4);
    ctx.quadraticCurveTo(hx - 9.4 + hairSway * 0.5, hy + 7, hx - 8.6 + hairSway * 0.8, hy + 13);
    ctx.moveTo(hx + 8.6 + hairSway * 0.4, hy + 0.4);
    ctx.quadraticCurveTo(hx + 9.4 + hairSway * 0.5, hy + 7, hx + 8.6 + hairSway * 0.8, hy + 13);
    ctx.stroke();

    // Little gold hair pin
    ctx.strokeStyle = '#d8b95a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hx + 6.2, hy - 8.4);
    ctx.lineTo(hx + 8.0, hy - 7.2);
    ctx.stroke();

    // ── Face details ──────────────────────────────────────────────────────
    const eyeY = hy + 0.9;
    // Blush
    ctx.fillStyle = 'rgba(230,130,130,0.20)';
    ctx.beginPath();
    ctx.ellipse(hx - 4.4, eyeY + 4.0, 2.1, 1.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(hx + 4.4, eyeY + 4.0, 2.1, 1.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Eyes
    if (blink) {
      ctx.strokeStyle = '#1c1224';
      ctx.lineWidth = 0.9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(hx - 4.6, eyeY);
      ctx.lineTo(hx - 2.6, eyeY);
      ctx.moveTo(hx + 2.6, eyeY);
      ctx.lineTo(hx + 4.6, eyeY);
      ctx.stroke();
    } else {
      for (const ex of [hx - 3.6, hx + 3.6]) {
        ctx.fillStyle = '#1c1224';
        ctx.beginPath();
        ctx.ellipse(ex, eyeY, 1.3, 1.55, 0, 0, Math.PI * 2);
        ctx.fill();
        // Iris hint
        ctx.fillStyle = 'rgba(90,76,130,0.8)';
        ctx.beginPath();
        ctx.ellipse(ex, eyeY + 0.5, 0.65, 0.7, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.beginPath();
        ctx.arc(ex - 0.45, eyeY - 0.55, 0.48, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Round golden wire glasses
    ctx.strokeStyle = '#c4a85e';
    ctx.lineWidth = 1.05;
    ctx.fillStyle = 'rgba(200,222,255,0.10)';
    const r = 3.45;
    ctx.beginPath(); ctx.arc(hx - 3.9, eyeY - 0.2, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(hx + 3.9, eyeY - 0.2, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(hx - 0.45, eyeY - 0.4);
    ctx.quadraticCurveTo(hx, eyeY - 1.0, hx + 0.45, eyeY - 0.4);
    ctx.stroke();
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(hx - 7.3, eyeY - 0.4);
    ctx.lineTo(hx - 8.8, eyeY);
    ctx.moveTo(hx + 7.3, eyeY - 0.4);
    ctx.lineTo(hx + 8.8, eyeY);
    ctx.stroke();

    // Lens glint
    const glint = 0.25 + 0.12 * Math.sin(t * 1.9 + 0.7);
    ctx.strokeStyle = `rgba(255,255,255,${glint})`;
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.arc(hx - 4.6, eyeY - 0.9, 2.1, Math.PI * 1.05, Math.PI * 1.45);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(hx + 3.2, eyeY - 0.9, 2.1, Math.PI * 1.05, Math.PI * 1.45);
    ctx.stroke();

    // Nose
    ctx.strokeStyle = 'rgba(180,120,90,0.5)';
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.moveTo(hx + 0.1, eyeY + 1.8);
    ctx.quadraticCurveTo(hx + 0.5, eyeY + 2.8, hx - 0.2, eyeY + 3.0);
    ctx.stroke();

    // Gentle smile
    ctx.strokeStyle = '#b06e63';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx - 1.6, eyeY + 4.4);
    ctx.quadraticCurveTo(hx + 0.1, eyeY + 5.6, hx + 1.8, eyeY + 4.3);
    ctx.stroke();
  }

  _sabibiBack(ctx, walkFrame, moving, blink = false) {
    const t        = this._time;
    const swing    = moving ? Math.sin(walkFrame * Math.PI / 2) : 0;
    const stepL    = moving ? Math.max(0,  swing) : 0;
    const stepR    = moving ? Math.max(0, -swing) : 0;
    const swayX    = moving ? swing * 1.0 : Math.sin(t * 1.2 + 1) * 0.3;
    const hairSway = moving ? swing * 2.2 : Math.sin(t * 1.4 + 0.5) * 1.1;
    const rim      = this._ambient === 'museum' ? '#fff0c8' : '#dff2ff';

    // ── Legs & shoes ─────────────────────────────────────────────────────
    const drawLeg = (x, lift, side) => {
      const ankleY = -2 - lift * 2.0;
      const tightsGrad = ctx.createLinearGradient(x - 2.5, 0, x + 2.5, 0);
      tightsGrad.addColorStop(0, '#d8d1ea');
      tightsGrad.addColorStop(0.55, '#eeeaf8');
      tightsGrad.addColorStop(1, '#ded8f0');
      ctx.fillStyle = tightsGrad;
      ctx.beginPath();
      ctx.roundRect(x - 2.4, -15, 4.8, Math.max(4, ankleY + 15), 2.0);
      ctx.fill();

      ctx.fillStyle = '#f4f0ff';
      ctx.beginPath();
      ctx.ellipse(x + side * 0.4, ankleY + 0.4, 3.4, 2.0, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(160,145,205,0.65)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
    };
    drawLeg(-3.6, stepR, -1);
    drawLeg( 3.6, stepL,  1);

    // ── Arms ──────────────────────────────────────────────────────────────
    const drawArm = (shoulderX, angle, light) => {
      ctx.save();
      ctx.translate(shoulderX, -40);
      ctx.rotate(angle);
      const sleeve = ctx.createLinearGradient(-2.5, 0, 2.5, 0);
      sleeve.addColorStop(0, light ? '#e8e3f7' : '#dcd6ef');
      sleeve.addColorStop(0.55, light ? '#fbfaff' : '#f2effb');
      sleeve.addColorStop(1, light ? '#ffffff' : '#faf8ff');
      ctx.fillStyle = sleeve;
      ctx.beginPath();
      ctx.moveTo(-2.7, 0);
      ctx.quadraticCurveTo(-3.2, 9, -2.3, 18);
      ctx.quadraticCurveTo(0, 20, 2.3, 18);
      ctx.quadraticCurveTo(3.2, 9, 2.7, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#cfc8e8';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-2.3, 15.8);
      ctx.quadraticCurveTo(0, 16.8, 2.3, 15.8);
      ctx.stroke();
      const handGrad = ctx.createRadialGradient(-0.5, 19.4, 0.3, 0, 20, 2.8);
      handGrad.addColorStop(0, '#fde4cc');
      handGrad.addColorStop(1, '#eabf9d');
      ctx.fillStyle = handGrad;
      ctx.beginPath();
      ctx.ellipse(0, 20.4, 2.5, 2.7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    drawArm(-9.2, -swing * 0.28, false);
    drawArm( 9.2,  swing * 0.28, true);

    // ── Coat back ─────────────────────────────────────────────────────────
    const coatGrad = ctx.createLinearGradient(-13, 0, 13, 0);
    coatGrad.addColorStop(0,    '#d4cee9');
    coatGrad.addColorStop(0.4,  '#ece8f9');
    coatGrad.addColorStop(0.78, '#f9f7ff');
    coatGrad.addColorStop(1,    '#ffffff');

    ctx.fillStyle = coatGrad;
    ctx.beginPath();
    ctx.moveTo(-8.4, -43.2);
    ctx.quadraticCurveTo(-10.0, -34, -8.6, -27.4);
    ctx.quadraticCurveTo(-11.6, -18.5, -12.6 + swayX, -8.6);
    ctx.quadraticCurveTo(0, -5.8, 12.6 + swayX, -8.6);
    ctx.quadraticCurveTo(11.6, -18.5, 8.6, -27.4);
    ctx.quadraticCurveTo(10.0, -34, 8.4, -43.2);
    ctx.quadraticCurveTo(0, -45.8, -8.4, -43.2);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.clip();
    const sideShade = ctx.createLinearGradient(-13, 0, -3, 0);
    sideShade.addColorStop(0, 'rgba(150,140,205,0.24)');
    sideShade.addColorStop(1, 'rgba(150,140,205,0)');
    ctx.fillStyle = sideShade;
    ctx.fillRect(-14, -47, 11, 42);
    const rimGrad = ctx.createLinearGradient(7, 0, 13, 0);
    rimGrad.addColorStop(0, 'rgba(255,255,255,0)');
    rimGrad.addColorStop(1, rim);
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = rimGrad;
    ctx.fillRect(7, -47, 8, 42);
    ctx.restore();

    // Back seam
    ctx.strokeStyle = 'rgba(170,162,212,0.7)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(0, -42);
    ctx.lineTo(swayX * 0.7, -8.2);
    ctx.stroke();
    // Hem line
    ctx.strokeStyle = 'rgba(165,155,210,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-11.8 + swayX, -9.8);
    ctx.quadraticCurveTo(0, -7.3, 11.8 + swayX, -9.8);
    ctx.stroke();

    // Back collar
    ctx.fillStyle = '#ded8f2';
    ctx.beginPath();
    ctx.roundRect(-4.4, -44.8, 8.8, 2.7, 1.2);
    ctx.fill();

    // ── Neck ──────────────────────────────────────────────────────────────
    ctx.fillStyle = '#efc29c';
    ctx.beginPath();
    ctx.roundRect(-2.1, -48.4, 4.2, 5.0, 1.4);
    ctx.fill();

    // ── Long flowing hair from behind ─────────────────────────────────────
    const hx = 0, hy = -55.6;
    const hairGrad = ctx.createLinearGradient(-9, -64, 9, -26);
    hairGrad.addColorStop(0, '#1b193c');
    hairGrad.addColorStop(0.45, '#0d0b21');
    hairGrad.addColorStop(1, '#070614');

    // Centre hair mass cascading down the back
    ctx.fillStyle = hairGrad;
    ctx.beginPath();
    ctx.moveTo(hx - 7.6, hy - 2);
    ctx.bezierCurveTo(hx - 8.6, hy + 8, hx - 7.8 + hairSway * 0.3, hy + 20, hx - 6.0 + hairSway, hy + 30);
    ctx.quadraticCurveTo(hx - 2.6 + hairSway, hy + 34, hx + 0.6 + hairSway, hy + 31);
    ctx.quadraticCurveTo(hx + 4.0 + hairSway, hy + 34, hx + 6.4 + hairSway, hy + 29.6);
    ctx.bezierCurveTo(hx + 8.0 + hairSway * 0.4, hy + 19, hx + 8.6, hy + 8, hx + 7.6, hy - 2);
    ctx.closePath();
    ctx.fill();

    // Side flowing locks
    ctx.beginPath();
    ctx.moveTo(hx - 7.4, hy - 4);
    ctx.bezierCurveTo(hx - 11.4, hy + 4, hx - 11.6 + hairSway * 0.5, hy + 18, hx - 9.4 + hairSway, hy + 27);
    ctx.quadraticCurveTo(hx - 6.4 + hairSway, hy + 24, hx - 5.6 + hairSway * 0.7, hy + 20);
    ctx.bezierCurveTo(hx - 6.2, hy + 10, hx - 5.8, hy + 2, hx - 5.4, hy - 4);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx + 7.4, hy - 4);
    ctx.bezierCurveTo(hx + 11.4, hy + 4, hx + 11.6 + hairSway * 0.5, hy + 18, hx + 9.4 + hairSway, hy + 27);
    ctx.quadraticCurveTo(hx + 6.4 + hairSway, hy + 24, hx + 5.6 + hairSway * 0.7, hy + 20);
    ctx.bezierCurveTo(hx + 6.2, hy + 10, hx + 5.8, hy + 2, hx + 5.4, hy - 4);
    ctx.closePath();
    ctx.fill();

    // Head back
    ctx.fillStyle = '#0e0c22';
    ctx.beginPath();
    ctx.ellipse(hx, hy, 7.8, 8.6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Nape skin peek
    ctx.fillStyle = '#ecc09a';
    ctx.beginPath();
    ctx.ellipse(hx, hy + 7.2, 4.2, 2.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0e0c22';
    ctx.beginPath();
    ctx.ellipse(hx, hy + 5.2, 6.8, 3.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Blue-violet hair sheen
    ctx.strokeStyle = 'rgba(92,84,165,0.55)';
    ctx.lineWidth = 1;
    ctx.lineCap = 'round';
    for (const xOff of [-5.4, -2.0, 1.8, 5.2]) {
      ctx.beginPath();
      ctx.moveTo(hx + xOff * 0.8, hy - 6.4);
      ctx.bezierCurveTo(
        hx + xOff * 0.95, hy + 2,
        hx + xOff * 0.95 + hairSway * 0.4, hy + 12,
        hx + xOff * 0.8 + hairSway, hy + 23,
      );
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(160,150,235,0.32)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx - 5.0, hy - 6.8);
    ctx.quadraticCurveTo(hx - 1.2, hy - 9.6, hx + 3.6, hy - 7.6);
    ctx.stroke();

    // Hair tips highlights
    ctx.strokeStyle = 'rgba(100,90,180,0.4)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(hx - 8.6 + hairSway, hy + 23);
    ctx.quadraticCurveTo(hx - 7.2 + hairSway, hy + 28, hx - 6.0 + hairSway, hy + 30);
    ctx.moveTo(hx + 8.6 + hairSway, hy + 23);
    ctx.quadraticCurveTo(hx + 7.2 + hairSway, hy + 28, hx + 6.0 + hairSway, hy + 29.6);
    ctx.stroke();

    // Gold hair pin peeking from the side
    ctx.strokeStyle = '#d8b95a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hx + 6.2, hy - 6.8);
    ctx.lineTo(hx + 8.6, hy - 5.4);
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
