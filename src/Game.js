import { Character }          from './Character.js';
import { Renderer }           from './Renderer.js';
import { Camera }             from './Camera.js';
import { ObjectManager }      from './ObjectManager.js';
import { ZoneManager }        from './ZoneManager.js';
import { PhotoViewer }        from './PhotoViewer.js';
import { InteractionSystem }  from './InteractionSystem.js';
import { Network }            from './Network.js';
import { AudioManager }       from './AudioManager.js';
import { screenToGrid }       from './utils.js';
import { SERVER_URL, ROOM_ID } from './config.js';

import { exteriorZone }       from './zones/exterior.js';
import { museumZone }         from './zones/museum.js';

export class Game {
  constructor(canvas) {
    this.canvas   = canvas;
    this.renderer = new Renderer(canvas);
    this.camera   = new Camera();

    this.objectManager  = new ObjectManager();
    this.zoneManager    = new ZoneManager();
    this.photoViewer    = new PhotoViewer();

    this._artworks      = new Map();   // artworkId -> artwork data
    this._imageCache    = new Map();   // artworkId -> HTMLImageElement

    this.interactionSystem = new InteractionSystem(
      this.objectManager,
      this.photoViewer,
      this._artworks,
    );

    this.map        = null;
    this.player     = null;
    this.characters = [];

    this.cursor     = { x: 0, y: 0, alpha: 0 };

    this._lastTime  = null;
    this._animFrame = null;
    this._transitioning = false; // guard against double-trigger
    this._characterSelected = false; // blocks input until character is chosen

    // Audio
    this.audio = new AudioManager();

    // Emoji picker
    this._emojiPickerOpen = false;
    this._emojiPickerEl   = null;

    // Multiplayer
    this.network      = new Network();
    this.remotePlayer = null;   // Character instance for the partner
    this._netTimer    = 0;      // throttle sends to ~20 Hz

    // Keyboard movement & interaction
    this._keys               = new Set();
    this._dirTieBreaker      = 0;
    this._pendingPaintingId  = null;
    this._minimapOpen        = true;

    // Artwork discovery progress
    this._visited = new Set();
    try {
      const saved = JSON.parse(localStorage.getItem('sab-museum-visited') || '[]');
      if (Array.isArray(saved)) this._visited = new Set(saved);
    } catch { /* ignore corrupt storage */ }
  }

  // ── Init ───────────────────────────────────────────────────────────────────

  async init() {
    this.renderer.resize();

    // Register all zones
    this.zoneManager.register(exteriorZone);
    this.zoneManager.register(museumZone);

    // Set up zone transition callback
    this.zoneManager.onTransition((targetZoneId, spawnX, spawnY) => {
      if (!this._transitioning) this._enterZone(targetZoneId, spawnX, spawnY);
    });

    // Load artworks metadata
    await this._loadArtworks();

    // Register music tracks (royalty-free, Pixabay)
    this.audio.register('exterior', './assets/audio/BeeGeesHowDeepIsYourLove.mp3');
    this.audio.register('museum',   './assets/audio/Bonsai.mp3');

    // Artwork discovery callback
    this.photoViewer.onShow = (artwork) => {
      if (!artwork?.id) return;
      this._visited.add(artwork.id);
      try {
        localStorage.setItem('sab-museum-visited', JSON.stringify([...this._visited]));
      } catch { /* storage may be unavailable */ }
      this._updateDiscoveryHUD();
    };

    // Start in the exterior zone (game runs in background while selector shows)
    this._enterZone('exterior');

    this._bindEvents();
    this._buildEmojiPicker();
    this._updateDiscoveryHUD();
    this._loop(performance.now());

    // Show character selector on top
    this._showCharacterSelector();

    // Connect to multiplayer server
    this._initNetwork();
  }

  // ── Character selector ─────────────────────────────────────────────────────

  _showCharacterSelector() {
    const overlay = document.getElementById('char-select');
    if (!overlay) return;

    // Render previews into each mini canvas
    const previews = overlay.querySelectorAll('.char-preview-canvas');
    previews.forEach(canvas => {
      this.renderer.drawCharacterPreview(canvas, canvas.dataset.style);
    });

    // Bind card clicks
    const cards = overlay.querySelectorAll('.char-card');
    cards.forEach(card => {
      card.addEventListener('click', () => this._selectCharacter(card.dataset.style));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') this._selectCharacter(card.dataset.style);
      });
    });
  }

  _selectCharacter(style) {
    if (!this.player) return;
    this.player.characterStyle = style;
    this.player.name = style === 'sabibi' ? 'Sabibi' : 'Edwdw';
    this._characterSelected = true;

    const overlay = document.getElementById('char-select');
    if (overlay) overlay.classList.add('hidden');

    // Primera interacción del usuario — ahora el navegador permite autoplay
    this.audio.switchTo(this.zoneManager.currentZoneId);
  }

  // ── Multiplayer ────────────────────────────────────────────────────────────

  _initNetwork() {
    // URL params override config (useful para testing)
    const params    = new URLSearchParams(window.location.search);
    const serverUrl = params.get('server') || SERVER_URL;
    const roomId    = params.get('room')   || ROOM_ID;

    this.network.connect(serverUrl, roomId);

    // Partner connected → crear su personaje
    this.network.onPartnerJoined(() => {
      if (this.remotePlayer) return; // ya existe
      this._createRemotePlayer(null);
    });

    // Partner desconectado → remover de la escena
    this.network.onPartnerLeft(() => {
      if (!this.remotePlayer) return;
      this.characters = this.characters.filter(c => c !== this.remotePlayer);
      this.remotePlayer = null;
      this._setPartnerHUD(false);
    });

    // Sala llena (tercera persona intentando entrar)
    this.network.onRoomFull(() => {
      this._setPartnerHUD(false);
    });

    // Recibir emoji del compañero
    this.network.onEmoji((msg) => {
      if (this.remotePlayer) this.remotePlayer.triggerEmoji(msg.glyph);
    });

    // Recibir estado del compañero
    this.network.onPartnerState((state) => {
      // Crear personaje remoto si aún no existe (join tardío)
      if (!this.remotePlayer) this._createRemotePlayer(state);

      // Aplicar estado recibido directamente (sin pathfinding)
      const r = this.remotePlayer;
      r.gx             = state.gx;
      r.gy             = state.gy;
      r.sx             = state.sx;
      r.sy             = state.sy;
      r.facing         = state.facing;
      r.walkFrame      = state.walkFrame;
      r.moving         = state.moving;
      r.characterStyle = state.characterStyle;
      r._zoneId        = state.zoneId;

      // Mostrar solo si están en la misma zona
      const sameZone = state.zoneId === this.zoneManager.currentZoneId;
      const inList   = this.characters.includes(r);
      if (sameZone && !inList) {
        this.characters.push(r);
      } else if (!sameZone && inList) {
        this.characters = this.characters.filter(c => c !== r);
      }

      this._setPartnerHUD(true);
    });
  }

  /** Crea el objeto Character para el jugador remoto. */
  _createRemotePlayer(state) {
    // El compañero usa el personaje opuesto al nuestro
    const myStyle     = this.player?.characterStyle ?? 'edwdw';
    const remoteStyle = state?.characterStyle ?? (myStyle === 'sabibi' ? 'edwdw' : 'sabibi');

    const gx = state?.gx ?? 0;
    const gy = state?.gy ?? 0;

    const remote = new Character('remote', gx, gy, '#ffffff');
    remote.characterStyle = remoteStyle;
    remote.name           = remoteStyle === 'sabibi' ? 'Sabibi' : 'Edwdw';
    remote._zoneId        = state?.zoneId ?? null;

    if (state) {
      remote.sx = state.sx ?? remote.sx;
      remote.sy = state.sy ?? remote.sy;
    } else {
      remote.snapToGrid();
    }

    this.remotePlayer = remote;
    // Solo se agrega al array cuando coincida la zona (ver onPartnerState)
  }

  /** Pequeño indicador en el HUD: "compañero conectado / desconectado". */
  _setPartnerHUD(online) {
    let el = document.getElementById('partner-status');
    if (!el) {
      el = document.createElement('span');
      el.id = 'partner-status';
      const toolbar = document.getElementById('toolbar');
      if (toolbar) toolbar.appendChild(el);
    }
    el.textContent = online ? '● compañero conectado' : '○ esperando compañero…';
    el.style.color = online ? '#7effa0' : '#aaa';
  }

  // ── Zone loading ───────────────────────────────────────────────────────────

  _enterZone(zoneId, spawnX, spawnY) {
    this._transitioning = true;

    const zone = this.zoneManager.getZone(zoneId);
    if (!zone) { console.warn(`Zone "${zoneId}" not registered.`); return; }

    this.zoneManager.currentZoneId = zoneId;

    // Cambiar música de la zona (solo si el usuario ya eligió personaje)
    if (this._characterSelected) this.audio.switchTo(zoneId);

    // Build map from zone grid
    const { map, treeObjects } = this.zoneManager.buildMap(zone);
    this.map = map;
    this.renderer.setMap(map);
    this.renderer.setAmbient(zoneId === 'exterior' ? 'exterior' : 'museum');

    // Load objects (trees auto-generated + explicit objects)
    this.objectManager.loadFromZone([...treeObjects, ...zone.objects]);

    // Cache images for paintings in this zone
    this._cacheZoneImages(zone);

    // Determine spawn position
    const sx = spawnX ?? zone.playerStart.x;
    const sy = spawnY ?? zone.playerStart.y;

    this._pendingPaintingId = null;
    this._keys.clear();

    // Create or reposition player
    if (!this.player) {
      this.player = new Character('player', sx, sy, '#4ecdc4');
      this.player.characterStyle = 'edwdw'; // Edwdw — long dark hair, glasses, jeans & overshirt
      this.player.name = 'Edwdw';
      this.characters = [this.player];
    } else {
      this.player.gx = sx;
      this.player.gy = sy;
      this.player.path   = [];
      this.player.moving = false;
      // Rebuild characters list: player always first, remote only if same zone
      this.characters = [this.player];
      if (this.remotePlayer && this.remotePlayer._zoneId === zoneId) {
        this.characters.push(this.remotePlayer);
      }
    }

    // Snap camera instantly (no lerp on zone transition)
    this.camera.snapTo(sx, sy, this.renderer.width, this.renderer.height);
    this.player.snapToGrid(); // world-space, no camera arg needed

    // Transition fade + zone banner
    this.renderer.triggerFade();
    this._showZoneBanner(zone.name);

    // Update HUD zone name
    const nameEl = document.getElementById('zone-name');
    if (nameEl) nameEl.textContent = zone.name;

    // Update body background
    document.body.style.backgroundColor = zone.bgColor ?? '#0d1f0d';

    // Brief guard so rapid portal re-entry doesn't trigger twice
    setTimeout(() => { this._transitioning = false; }, 600);
  }

  // ── Discovery UI ───────────────────────────────────────────────────────────

  _updateDiscoveryHUD() {
    const el = document.getElementById('art-count');
    if (!el) return;
    const total = this._artworks.size;
    el.textContent = `🖼 ${this._visited.size}/${total}`;

    if (total > 0 && this._visited.size >= total && !this._completedShown) {
      this._completedShown = true;
      const banner = document.getElementById('zone-banner');
      if (banner) {
        banner.textContent = '✨ Has descubierto todas las obras del museo ✨';
        banner.classList.remove('visible');
        void banner.offsetWidth;
        banner.classList.add('visible');
      }
    }
  }

  _showZoneBanner(text) {
    const banner = document.getElementById('zone-banner');
    if (!banner) return;
    banner.textContent = text;
    banner.classList.remove('visible');
    // Force reflow so the animation restarts on consecutive zone changes
    void banner.offsetWidth;
    banner.classList.add('visible');
  }

  // ── Artwork loading ────────────────────────────────────────────────────────

  async _loadArtworks() {
    try {
      const res  = await fetch('data/artworks.json');
      const data = await res.json();
      for (const art of data.artworks ?? []) {
        this._artworks.set(art.id, art);
      }
      this.interactionSystem.setArtworks(this._artworks);
    } catch (e) {
      console.warn('Could not load artworks.json — paintings will show placeholders.', e);
    }
  }

  /** Pre-load images for all paintings in a zone so they draw immediately. */
  _cacheZoneImages(zone) {
    for (const obj of zone.objects) {
      if (obj.type !== 'painting' || !obj.artworkId) continue;
      if (this._imageCache.has(obj.artworkId)) {
        // Attach to the live object in ObjectManager
        this._attachCachedImage(obj.artworkId);
        continue;
      }
      const artwork = this._artworks.get(obj.artworkId);
      if (!artwork?.image) continue;

      const img = new Image();
      img.src   = artwork.image;
      img.onload = () => this._attachCachedImage(obj.artworkId);
      this._imageCache.set(obj.artworkId, img);
    }
  }

  _attachCachedImage(artworkId) {
    const img = this._imageCache.get(artworkId);
    if (!img) return;
    // Find the matching painting object and attach the image reference
    for (const obj of this.objectManager.allSorted()) {
      if (obj.type === 'painting' && obj.artworkId === artworkId) {
        obj._cachedImage = img;
      }
    }
  }

  // ── Events ─────────────────────────────────────────────────────────────────

  _bindEvents() {
    window.addEventListener('resize', () => {
      this.renderer.resize();
      this.camera.onResize(
        this.player.gx, this.player.gy,
        this.renderer.width, this.renderer.height,
      );
    });

    this.canvas.addEventListener('click', (e) => {
      if (!this._characterSelected) return;
      if (this.photoViewer.isOpen) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx   = e.clientX - rect.left;
      const my   = e.clientY - rect.top;
      const grid = screenToGrid(mx, my, this.camera.offsetX, this.camera.offsetY);

      // Clicking a painting opens it if nearby, otherwise walks over and opens it
      const painting = this.interactionSystem.paintingAt(grid.x, grid.y);
      if (painting) {
        if (this._isNearPainting(painting)) {
          this.interactionSystem.openPaintingById(painting.id);
        } else {
          this._walkToPainting(painting);
        }
        return;
      }

      // Otherwise move player
      if (!this.map.isWalkable(grid.x, grid.y)) return;

      this._pendingPaintingId = null;
      this.cursor = { x: grid.x, y: grid.y, alpha: 1 };
      this.player.moveTo(grid.x, grid.y, this.map);
    });

    this.canvas.addEventListener('mousemove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const mx   = e.clientX - rect.left;
      const my   = e.clientY - rect.top;
      const grid = screenToGrid(mx, my, this.camera.offsetX, this.camera.offsetY);
      const coordEl = document.getElementById('coords');
      if (coordEl) coordEl.textContent = `(${grid.x}, ${grid.y})`;
    });

    // ── Keyboard: WASD / arrows move · E interact · Q/Tab emoji · Esc close ──
    const MOVE_CODES = new Set([
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    ]);

    window.addEventListener('keydown', (e) => {
      if (!this._characterSelected) return;
      if (e.target instanceof HTMLInputElement) return;
      if (this.photoViewer.isOpen) return;

      if (MOVE_CODES.has(e.code)) {
        e.preventDefault();
        if (!this._keys.has(e.code)) {
          this._keys.add(e.code);
          // Manual movement cancels click-path and pending painting approach
          this.player.path = [];
          this.player.moving = false;
          this._pendingPaintingId = null;
        }
        return;
      }

      if (e.key === 'q' || e.key === 'Q' || e.key === 'Tab') {
        e.preventDefault();
        if (this._emojiPickerOpen) this._closeEmojiPicker();
        else                       this._openEmojiPicker();
        return;
      }

      if (e.key === 'Escape' && this._emojiPickerOpen) {
        this._closeEmojiPicker();
        return;
      }

      if (e.key === 'm' || e.key === 'M') {
        this._minimapOpen = !this._minimapOpen;
        return;
      }

      if (e.key === 'e' || e.key === 'E') {
        this.interactionSystem.interactWithNearest();
      }
    });

    window.addEventListener('keyup', (e) => {
      this._keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this._keys.clear();
    });

    // Controles de volumen
    document.getElementById('mute-btn')?.addEventListener('click', () => {
      const muted = this.audio.toggleMute();
      const btn   = document.getElementById('mute-btn');
      if (btn) btn.textContent = muted ? '🔇' : '🔊';
    });

    document.getElementById('vol-slider')?.addEventListener('input', (e) => {
      this.audio.setVolume(parseFloat(e.target.value));
    });
  }

  // ── Emoji picker ───────────────────────────────────────────────────────────

  _buildEmojiPicker() {
    const EMOJIS = ['❤️', '👋', '😮', '😄', '🎨', '👏', '✨', '🤔'];
    const panel  = document.createElement('div');
    panel.id     = 'emoji-picker';
    panel.classList.add('hidden');

    EMOJIS.forEach(glyph => {
      const btn         = document.createElement('button');
      btn.className     = 'emoji-btn';
      btn.textContent   = glyph;
      btn.title         = glyph;
      btn.addEventListener('click', () => {
        this._sendEmoji(glyph);
        this._closeEmojiPicker();
      });
      panel.appendChild(btn);
    });

    document.body.appendChild(panel);
    this._emojiPickerEl = panel;
  }

  _openEmojiPicker() {
    this._emojiPickerOpen = true;
    if (this._emojiPickerEl) {
      // Re-crear el elemento para que la animación CSS se reproduzca de nuevo
      const parent = this._emojiPickerEl.parentNode;
      parent.removeChild(this._emojiPickerEl);
      this._emojiPickerEl.classList.remove('hidden');
      parent.appendChild(this._emojiPickerEl);
    }

    // Cerrar al hacer click fuera
    const onOutsideClick = (e) => {
      if (!this._emojiPickerEl?.contains(e.target)) {
        this._closeEmojiPicker();
        document.removeEventListener('mousedown', onOutsideClick);
      }
    };
    setTimeout(() => document.addEventListener('mousedown', onOutsideClick), 0);
  }

  _closeEmojiPicker() {
    this._emojiPickerOpen = false;
    this._emojiPickerEl?.classList.add('hidden');
  }

  _sendEmoji(glyph) {
    if (!this.player) return;
    this.player.triggerEmoji(glyph);
    this.network.sendEmoji(glyph);
  }

  // ── Game loop ──────────────────────────────────────────────────────────────

  _loop(timestamp) {
    const dt = this._lastTime
      ? Math.min((timestamp - this._lastTime) / 1000, 0.05)
      : 0;
    this._lastTime = timestamp;

    this._update(dt);
    this._draw();

    this._animFrame = requestAnimationFrame((t) => this._loop(t));
  }

  _update(dt) {
    this.camera.follow(
      this.player.gx, this.player.gy,
      this.renderer.width, this.renderer.height,
    );
    this.camera.update(dt);
    this.renderer.tick(dt);

    // Keyboard movement (one tile step at a time, continuous while held)
    this._handleKeyboardMovement();

    // Enviar posición propia ~20 veces/segundo
    if (this._characterSelected) {
      this._netTimer += dt;
      if (this._netTimer >= 0.05) {
        this._netTimer = 0;
        this.network.sendState({
          gx:             this.player.gx,
          gy:             this.player.gy,
          sx:             this.player.sx,
          sy:             this.player.sy,
          facing:         this.player.facing,
          walkFrame:      this.player.walkFrame,
          moving:         this.player.moving,
          characterStyle: this.player.characterStyle,
          zoneId:         this.zoneManager.currentZoneId,
        });
      }
    }

    const prevGx = this.player.gx;
    const prevGy = this.player.gy;

    for (const c of this.characters) {
      c.update(dt);
    }

    // Check portals whenever player steps onto a new tile
    const tileChanged = this.player.gx !== prevGx || this.player.gy !== prevGy;
    if (tileChanged && !this._transitioning) {
      this.zoneManager.checkPortal(this.player.gx, this.player.gy);
    }

    // Interaction proximity
    this.interactionSystem.update(this.player.gx, this.player.gy);

    // Arrived at a painting we were walking towards → open it
    if (this._pendingPaintingId && !this.player.moving) {
      const painting = this.objectManager.getById(this._pendingPaintingId);
      this._pendingPaintingId = null;
      if (painting && this._isNearPainting(painting) && !this.photoViewer.isOpen) {
        this.interactionSystem.openPaintingById(painting.id);
      }
    }

    // Fade cursor
    if (this.cursor.alpha > 0) {
      this.cursor.alpha = Math.max(0, this.cursor.alpha - dt * 2);
    }
  }

  // ── Movement helpers ───────────────────────────────────────────────────────

  _isNearPainting(painting) {
    return Math.max(
      Math.abs(painting.gx - this.player.gx),
      Math.abs(painting.gy - this.player.gy),
    ) <= 1;
  }

  _walkToPainting(painting) {
    if (!this.map) return;
    let best = null;
    let bestDist = Infinity;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = painting.gx + dx;
        const ty = painting.gy + dy;
        if (!this.map.isWalkable(tx, ty)) continue;
        const dist = Math.abs(tx - this.player.gx) + Math.abs(ty - this.player.gy);
        if (dist < bestDist) {
          bestDist = dist;
          best = { x: tx, y: ty };
        }
      }
    }
    if (!best) return;
    this._pendingPaintingId = painting.id;
    this.cursor = { x: best.x, y: best.y, alpha: 1 };
    this.player.moveTo(best.x, best.y, this.map);
  }

  _handleKeyboardMovement() {
    if (!this.player || this.photoViewer.isOpen || this._keys.size === 0) return;
    if (this.player.moving) return; // finish current tile step first

    // Desired direction in screen space
    let vx = 0, vy = 0;
    if (this._keys.has('KeyW') || this._keys.has('ArrowUp'))    vy -= 1;
    if (this._keys.has('KeyS') || this._keys.has('ArrowDown'))  vy += 1;
    if (this._keys.has('KeyA') || this._keys.has('ArrowLeft'))  vx -= 1;
    if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) vx += 1;
    if (vx === 0 && vy === 0) return;

    // Candidate adjacent tiles; screen-space deltas for each grid step
    const candidates = [
      { dgx: -1, dgy:  0, sx: -32, sy: -16 }, // up-left
      { dgx:  0, dgy: -1, sx:  32, sy: -16 }, // up-right
      { dgx:  1, dgy:  0, sx:  32, sy:  16 }, // down-right
      { dgx:  0, dgy:  1, sx: -32, sy:  16 }, // down-left
    ];

    const scored = candidates
      .map(c => ({ ...c, score: c.sx * vx + c.sy * vy }))
      .filter(c => c.score > 0)
      .sort((a, b) => b.score - a.score);
    if (scored.length === 0) return;

    const maxScore = scored[0].score;
    const best = scored.filter(c => c.score === maxScore);
    // When two iso directions tie (single cardinal key), alternate between
    // them so holding the key walks in a straight line on screen.
    const ordered = best.length > 1
      ? [best[this._dirTieBreaker++ % best.length], ...best.filter((_, i) => i !== (this._dirTieBreaker - 1) % best.length)]
      : best;

    for (const c of [...ordered, ...scored.filter(c => c.score < maxScore)]) {
      const nx = this.player.gx + c.dgx;
      const ny = this.player.gy + c.dgy;
      if (!this.map.isWalkable(nx, ny)) continue;
      this.player.path   = [{ x: nx, y: ny }];
      this.player.moving = true;
      return;
    }
  }

  _draw() {
    const zone = this.zoneManager.current;
    this.renderer.clear(zone?.bgColor ?? '#0d1f0d');
    this.renderer.drawMap(this.map, this.camera);

    if (this.cursor.alpha > 0) {
      this.renderer.drawCursor(
        this.cursor.x, this.cursor.y, this.cursor.alpha, this.camera,
      );
    }

    this.renderer.drawWorld(
      this.objectManager,
      this.characters,
      this.camera,
      this.interactionSystem,
    );
    if (this._minimapOpen && this._characterSelected) {
      this.renderer.drawMinimap(this.map, this.player, this.remotePlayer);
    }
    this.renderer.drawAtmosphere();
    this.renderer.drawFade();
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  /** Add an NPC to the current zone. */
  addNPC(id, gx, gy, color = '#ff6b6b') {
    const npc = new Character(id, gx, gy, color);
    npc.snapToGrid();
    this.characters.push(npc);
    return npc;
  }

  /** Teleport to any registered zone. */
  goToZone(zoneId, spawnX, spawnY) {
    this._enterZone(zoneId, spawnX, spawnY);
  }
}
