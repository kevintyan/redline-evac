import { useCallback, useEffect, useRef, useState } from 'react';
import { CommandDock } from './components/CommandDock';
import { EndScreen } from './components/EndScreen';
import { MainMenu } from './components/MainMenu';
import { PauseMenu } from './components/PauseMenu';
import { TopHud } from './components/TopHud';
import { TOOL_ORDER, WORLD_HEIGHT, WORLD_WIDTH } from './game/config';
import { OutbreakEngine } from './game/engine';
import { TacticalRenderer } from './game/renderer';
import type {
  CameraState,
  CheatSettings,
  GameMode,
  HudSnapshot,
  MapPreset,
  SpeedOption,
  ToolId,
} from './game/types';

const CHEATS_STORAGE_KEY = 'redline_evac_cheats_v1';

function loadSavedCheats(): CheatSettings {
  try {
    const raw = window.localStorage.getItem(CHEATS_STORAGE_KEY);
    if (!raw) return { infiniteMoney: false, noCooldown: false, infiniteUnitHealth: false };
    const parsed = JSON.parse(raw) as Partial<CheatSettings>;
    return {
      infiniteMoney: Boolean(parsed.infiniteMoney),
      noCooldown: Boolean(parsed.noCooldown),
      infiniteUnitHealth: Boolean(parsed.infiniteUnitHealth),
    };
  } catch {
    return { infiniteMoney: false, noCooldown: false, infiniteUnitHealth: false };
  }
}

function saveCheats(cheats: CheatSettings): void {
  try {
    window.localStorage.setItem(CHEATS_STORAGE_KEY, JSON.stringify(cheats));
  } catch {
    // Ignore storage quota/privacy errors
  }
}

function computeFitZoom(viewW: number, viewH: number): number {
  const usableH = Math.max(240, viewH - 96);
  const zx = (viewW - 12) / WORLD_WIDTH;
  const zy = (usableH - 10) / WORLD_HEIGHT;
  return Math.max(0.45, Math.min(1.65, Math.min(zx, zy)));
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<OutbreakEngine | null>(null);
  const rendererRef = useRef<TacticalRenderer | null>(null);

  if (!engineRef.current) {
    const engine = new OutbreakEngine('river_city', 4091);
    const saved = loadSavedCheats();
    if (saved.infiniteMoney || saved.noCooldown || saved.infiniteUnitHealth) {
      engine.setCheats(saved);
    }
    engineRef.current = engine;
  }
  if (!rendererRef.current) {
    rendererRef.current = new TacticalRenderer();
  }

  const cameraRef = useRef<CameraState>({
    x: WORLD_WIDTH * 0.5,
    y: WORLD_HEIGHT * 0.5,
    zoom: 0.9,
    targetZoom: 0.9,
  });

  const activeToolRef = useRef<ToolId | null>(null);
  const hoverWorldRef = useRef<{ x: number; y: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const prevSpeedRef = useRef<SpeedOption>(1);
  const panningRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    camX: number;
    camY: number;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    camX: 0,
    camY: 0,
  });
  const keysRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<number | null>(null);

  const [screen, setScreen] = useState<'menu' | 'playing'>('menu');
  const [pauseState, setPauseState] = useState<{ open: boolean; tab: 'menu' | 'cheats' }>({
    open: false,
    tab: 'menu',
  });
  const [activeTool, setActiveToolState] = useState<ToolId | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(() => engineRef.current!.getHudSnapshot());
  const [volume, setVolume] = useState<number>(() => engineRef.current!.sound.getVolume());
  const [isFullscreen, setIsFullscreen] = useState<boolean>(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement),
  );
  const [toast, setToast] = useState<string | null>(null);

  const screenRef = useRef(screen);
  const pauseOpenRef = useRef(pauseState.open);
  screenRef.current = screen;
  pauseOpenRef.current = pauseState.open;

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  const setActiveTool = useCallback((tool: ToolId | null) => {
    activeToolRef.current = tool;
    dragStartRef.current = null;
    setActiveToolState(tool);
  }, []);

  const syncHud = useCallback(() => {
    if (engineRef.current) {
      setHud(engineRef.current.getHudSnapshot());
    }
  }, []);

  const resetCamera = useCallback(() => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const fit = computeFitZoom(w, h);
    cameraRef.current = {
      x: WORLD_WIDTH * 0.5,
      y: WORLD_HEIGHT * 0.5,
      zoom: fit,
      targetZoom: fit,
    };
  }, []);

  const screenToWorld = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: WORLD_WIDTH * 0.5, y: WORLD_HEIGHT * 0.5 };
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cam = cameraRef.current;
    return {
      x: (sx - rect.width * 0.5) / cam.zoom + cam.x,
      y: (sy - rect.height * 0.5) / cam.zoom + cam.y,
    };
  }, []);

  const clampCamera = useCallback(() => {
    const cam = cameraRef.current;
    const padX = 280;
    const padY = 220;
    cam.x = Math.max(-padX, Math.min(WORLD_WIDTH + padX, cam.x));
    cam.y = Math.max(-padY, Math.min(WORLD_HEIGHT + padY, cam.y));
  }, []);

  const openPauseMenu = useCallback(
    (tab: 'menu' | 'cheats' = 'menu') => {
      const engine = engineRef.current;
      if (engine && engine.phase === 'ACTIVE' && engine.speed > 0) {
        prevSpeedRef.current = engine.speed;
        engine.setSpeed(0);
        syncHud();
      }
      setActiveTool(null);
      keysRef.current.clear();
      setPauseState({ open: true, tab });
    },
    [setActiveTool, syncHud],
  );

  const closePauseMenu = useCallback(() => {
    const engine = engineRef.current;
    if (engine && engine.phase === 'ACTIVE' && engine.speed === 0) {
      engine.setSpeed(prevSpeedRef.current > 0 ? prevSpeedRef.current : 1);
      syncHud();
    }
    setPauseState((prev) => ({ ...prev, open: false }));
  }, [syncHud]);

  const toggleFullscreen = useCallback(() => {
    try {
      if (document.fullscreenElement) {
        const res = document.exitFullscreen?.();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            showToast('Fullscreen blocked by preview frame — open in new tab');
          });
        }
      } else {
        const fn = document.documentElement.requestFullscreen;
        if (typeof fn !== 'function') {
          showToast('Fullscreen blocked by preview frame — open in new tab');
          return;
        }
        const res = fn.call(document.documentElement);
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            showToast('Fullscreen blocked by preview frame — open in new tab');
          });
        }
      }
    } catch {
      showToast('Fullscreen blocked by preview frame — open in new tab');
    }
  }, [showToast]);

  // Main render + simulation loop with full-viewport resize & fullscreenchange handling
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = (refit: boolean) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (refit) {
        resetCamera();
      }
    };

    const onResize = () => resize(true);
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      resize(true);
    };

    resize(true);

    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFullscreenChange);

    let rafId = 0;
    let lastTime = performance.now();
    let hudTimer = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const engine = engineRef.current!;
      const renderer = rendererRef.current!;
      const cam = cameraRef.current;

      if (Math.abs(cam.targetZoom - cam.zoom) > 0.0008) {
        cam.zoom += (cam.targetZoom - cam.zoom) * Math.min(1, dt * 14);
      }

      if (screenRef.current === 'playing' && !pauseOpenRef.current) {
        const keys = keysRef.current;
        let panX = 0;
        let panY = 0;
        if (keys.has('KeyW') || keys.has('ArrowUp')) panY -= 1;
        if (keys.has('KeyS') || keys.has('ArrowDown')) panY += 1;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) panX -= 1;
        if (keys.has('KeyD') || keys.has('ArrowRight')) panX += 1;
        if (panX !== 0 || panY !== 0) {
          const speed = 580 / cam.zoom;
          const len = Math.hypot(panX, panY);
          cam.x += (panX / len) * speed * dt;
          cam.y += (panY / len) * speed * dt;
          clampCamera();
        }
      }

      engine.step(dt);
      renderer.render(ctx, window.innerWidth, window.innerHeight, engine, {
        activeTool: screenRef.current === 'playing' && !pauseOpenRef.current ? activeToolRef.current : null,
        hoverWorld: screenRef.current === 'playing' && !pauseOpenRef.current ? hoverWorldRef.current : null,
        dragStart: screenRef.current === 'playing' && !pauseOpenRef.current ? dragStartRef.current : null,
        camera: cam,
      });

      hudTimer += dt;
      if (hudTimer >= 0.08) {
        hudTimer = 0;
        setHud(engine.getHudSnapshot());
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [clampCamera, resetCamera]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      keysRef.current.add(e.code);

      if (e.code === 'KeyF') {
        e.preventDefault();
        toggleFullscreen();
        return;
      }

      if (screenRef.current === 'menu') return;

      if (e.code === 'Escape') {
        if (pauseOpenRef.current) {
          closePauseMenu();
        } else if (activeToolRef.current) {
          setActiveTool(null);
        } else if (
          engineRef.current &&
          (engineRef.current.selectedStructureId !== null ||
            engineRef.current.selectedGunshipId !== null ||
            engineRef.current.selectedGunboatId !== null)
        ) {
          engineRef.current.selectedStructureId = null;
          engineRef.current.selectedGunshipId = null;
          engineRef.current.selectedGunboatId = null;
          syncHud();
        } else {
          openPauseMenu('menu');
        }
        return;
      }

      if (pauseOpenRef.current) return;

      if (e.code === 'Space') {
        e.preventDefault();
        const engine = engineRef.current!;
        if (engine.phase === 'ACTIVE') {
          const nextSpd = engine.speed === 0 ? 1 : 0;
          if (nextSpd > 0) prevSpeedRef.current = nextSpd;
          engine.setSpeed(nextSpd);
          syncHud();
        }
        return;
      }

      if (e.code === 'KeyC') {
        resetCamera();
        return;
      }

      if (e.code === 'KeyR') {
        setActiveTool(activeToolRef.current === 'elite_paratroopers' ? null : 'elite_paratroopers');
        return;
      }

      if (e.code === 'Delete' || e.code === 'Backspace') {
        if (engineRef.current?.sellSelectedStructure()) {
          syncHud();
        }
        return;
      }

      let toolIndex = -1;
      if (e.key >= '1' && e.key <= '4') toolIndex = parseInt(e.key, 10) - 1;
      else if (e.key >= '5' && e.key <= '9') toolIndex = parseInt(e.key, 10);
      else if (e.key === '0') toolIndex = 10;
      else if (e.code === 'KeyQ' || e.key === '-') toolIndex = 11;
      else if (e.code === 'KeyE') toolIndex = 12;

      if (toolIndex >= 0 && toolIndex < TOOL_ORDER.length) {
        const tool = TOOL_ORDER[toolIndex];
        setActiveTool(activeToolRef.current === tool ? null : tool);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const onBlur = () => keysRef.current.clear();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [closePauseMenu, openPauseMenu, resetCamera, setActiveTool, syncHud, toggleFullscreen]);

  // Pointer & Wheel Handlers (accurate world transforms at all zoom levels)
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (screenRef.current !== 'playing' || pauseOpenRef.current) return;
    const engine = engineRef.current!;
    engine.sound.unlock();

    if (e.button === 2) {
      e.preventDefault();
      setActiveTool(null);
      return;
    }

    const world = screenToWorld(e.clientX, e.clientY);
    hoverWorldRef.current = world;

    if (e.button === 1) {
      e.preventDefault();
      panningRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        camX: cameraRef.current.x,
        camY: cameraRef.current.y,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const tool = activeToolRef.current;
    if (tool) {
      if (tool === 'airstrike' || tool === 'napalm') {
        const check = engine.canPlaceToolAt(tool, world.x, world.y);
        if (check.valid) {
          dragStartRef.current = { x: world.x, y: world.y };
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        return;
      }

      const placed = engine.placeTool(tool, world.x, world.y);
      if (placed) {
        if (
          tool === 'helicopter' ||
          tool === 'ac130' ||
          tool === 'gunboat' ||
          tool === 'paratroopers' ||
          tool === 'elite_paratroopers' ||
          tool === 'demolish_bridge'
        ) {
          setActiveTool(null);
        }
        syncHud();
      }
      return;
    }

    panningRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      camX: cameraRef.current.x,
      camY: cameraRef.current.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (screenRef.current !== 'playing' || pauseOpenRef.current) return;
    const world = screenToWorld(e.clientX, e.clientY);
    hoverWorldRef.current = world;

    if (panningRef.current.active) {
      const dx = (e.clientX - panningRef.current.startX) / cameraRef.current.zoom;
      const dy = (e.clientY - panningRef.current.startY) / cameraRef.current.zoom;
      cameraRef.current.x = panningRef.current.camX - dx;
      cameraRef.current.y = panningRef.current.camY - dy;
      clampCamera();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (screenRef.current !== 'playing' || pauseOpenRef.current) return;
    const engine = engineRef.current!;
    const tool = activeToolRef.current;

    if (dragStartRef.current && (tool === 'airstrike' || tool === 'napalm')) {
      const endWorld = screenToWorld(e.clientX, e.clientY);
      const start = dragStartRef.current;
      dragStartRef.current = null;
      if (engine.placeTool(tool, start.x, start.y, endWorld.x, endWorld.y)) {
        setActiveTool(null);
        syncHud();
      }
      return;
    }

    if (panningRef.current.active) {
      const moved = Math.hypot(
        e.clientX - panningRef.current.startX,
        e.clientY - panningRef.current.startY,
      );
      panningRef.current.active = false;
      if (moved < 5 && e.button === 0 && !activeToolRef.current) {
        const world = screenToWorld(e.clientX, e.clientY);
        engine.selectStructureAt(world.x, world.y);
        syncHud();
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (screenRef.current !== 'playing' || pauseOpenRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const cam = cameraRef.current;

    const beforeX = (sx - rect.width * 0.5) / cam.zoom + cam.x;
    const beforeY = (sy - rect.height * 0.5) / cam.zoom + cam.y;

    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const nextZoom = Math.max(0.45, Math.min(2.8, cam.targetZoom * factor));
    cam.targetZoom = nextZoom;
    cam.zoom = nextZoom;

    cam.x = beforeX - (sx - rect.width * 0.5) / nextZoom;
    cam.y = beforeY - (sy - rect.height * 0.5) / nextZoom;
    clampCamera();
  };

  const handleDeploy = () => {
    engineRef.current?.sound.unlock();
    engineRef.current?.restartSameMap();
    setActiveTool(null);
    setPauseState({ open: false, tab: 'menu' });
    setScreen('playing');
    resetCamera();
    syncHud();
  };

  const handleStartOutbreak = () => {
    engineRef.current?.startOutbreak();
    prevSpeedRef.current = 1;
    setActiveTool(null);
    syncHud();
  };

  const handleSetSpeed = (speed: SpeedOption) => {
    if (speed > 0) prevSpeedRef.current = speed;
    engineRef.current?.setSpeed(speed);
    syncHud();
  };

  const handleChangeMode = (mode: GameMode) => {
    engineRef.current?.setMode(mode);
    setActiveTool(null);
    syncHud();
  };

  const handleChangePreset = (preset: MapPreset) => {
    const newSeed = Math.floor(Math.random() * 90000) + 1000;
    engineRef.current?.loadMap(preset, newSeed);
    setActiveTool(null);
    resetCamera();
    syncHud();
  };

  const handleRandomizeSeed = () => {
    const engine = engineRef.current!;
    const newSeed = Math.floor(Math.random() * 90000) + 1000;
    engine.loadMap(engine.map.preset, newSeed);
    setActiveTool(null);
    resetCamera();
    syncHud();
  };

  const handleNewMapFromGame = () => {
    handleRandomizeSeed();
    setPauseState({ open: false, tab: 'menu' });
    prevSpeedRef.current = 1;
  };

  const handleRestart = () => {
    engineRef.current?.restartSameMap();
    setActiveTool(null);
    setPauseState({ open: false, tab: 'menu' });
    prevSpeedRef.current = 1;
    syncHud();
  };

  const handleReturnToMenu = () => {
    engineRef.current?.restartSameMap();
    setActiveTool(null);
    setPauseState({ open: false, tab: 'menu' });
    setScreen('menu');
    resetCamera();
    syncHud();
  };

  const handleToggleMute = () => {
    engineRef.current?.sound.unlock();
    engineRef.current?.sound.toggleMute();
    syncHud();
  };

  const handleChangeVolume = (val: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.sound.unlock();
    engine.sound.setVolume(val);
    setVolume(val);
    syncHud();
  };

  const handleToggleCheat = (key: keyof CheatSettings) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setCheats({ [key]: !engine.cheats[key] });
    saveCheats(engine.cheats);
    syncHud();
  };

  const handleResetCheats = () => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.resetAllCheats();
    saveCheats(engine.cheats);
    syncHud();
  };

  const handleRepairSelected = () => {
    engineRef.current?.repairSelectedStructure();
    syncHud();
  };

  const handleSellSelected = () => {
    engineRef.current?.sellSelectedStructure();
    syncHud();
  };

  const handleClearSelection = () => {
    if (engineRef.current) {
      engineRef.current.selectedStructureId = null;
      engineRef.current.selectedGunshipId = null;
      engineRef.current.selectedGunboatId = null;
      syncHud();
    }
  };

  const isPlaying = screen === 'playing';

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#090e16]">
      {/* Edge-to-edge full-viewport game canvas */}
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          hoverWorldRef.current = null;
        }}
        onWheel={handleWheel}
        onContextMenu={(e) => e.preventDefault()}
        className={`fixed inset-0 block w-screen h-screen touch-none transition-[filter] duration-300 ${
          isPlaying && !pauseState.open ? '' : 'blur-[3px] brightness-75'
        } ${
          !isPlaying || pauseState.open
            ? 'cursor-default'
            : activeTool
              ? 'cursor-crosshair'
              : 'cursor-grab active:cursor-grabbing'
        }`}
      />

      {/* Main Menu Overlay (shown on launch) */}
      {!isPlaying && (
        <MainMenu
          mode={hud.mode}
          preset={hud.preset}
          seed={hud.seed}
          cheats={hud.cheats}
          cheatsUsedThisRun={hud.cheatsUsedThisRun}
          onChangeMode={handleChangeMode}
          onChangePreset={handleChangePreset}
          onRandomizeSeed={handleRandomizeSeed}
          onToggleCheat={handleToggleCheat}
          onResetCheats={handleResetCheats}
          onDeploy={handleDeploy}
        />
      )}

      {/* Floating Gameplay HUD */}
      {isPlaying && (
        <>
          <div className="pointer-events-none fixed inset-x-0 top-0 z-20">
            <TopHud
              hud={hud}
              isFullscreen={isFullscreen}
              onOpenMenu={openPauseMenu}
              onStartOutbreak={handleStartOutbreak}
              onSetSpeed={handleSetSpeed}
              onToggleMute={handleToggleMute}
              onToggleFullscreen={toggleFullscreen}
            />
          </div>

          {/* Incoming Secondary Outbreak Vector Radar Strip */}
          {hud.phase === 'ACTIVE' && hud.activeVectors.length > 0 && (
            <div className="pointer-events-none fixed left-1/2 -translate-x-1/2 top-13 z-20 flex items-center gap-3 px-4 py-1.5 rounded-lg bg-[#1c0f16]/88 backdrop-blur-md border border-rose-500/60 text-xs shadow-xl">
              {hud.activeVectors.map((v, idx) => (
                <div key={v.id} className="flex items-center gap-2 whitespace-nowrap tabular-nums">
                  {idx > 0 && <span className="text-rose-800" aria-hidden="true">·</span>}
                  <span
                    className={
                      v.kind === 'refugee'
                        ? 'text-emerald-300 font-semibold'
                        : v.kind === 'sleeper'
                          ? 'text-amber-300 font-semibold'
                          : 'text-rose-300 font-semibold'
                    }
                  >
                    {v.kind === 'refugee'
                      ? `Refugees: ${v.label}`
                      : v.kind === 'sleeper'
                        ? 'Sleeper Cluster'
                        : `Incursion: ${v.label}`}
                  </span>
                  <span className="font-mono text-white font-semibold">{v.countdown}s</span>
                </div>
              ))}
            </div>
          )}

          {/* Quiet Prep-Phase guidance note */}
          {hud.phase === 'PREP' && !activeTool && !pauseState.open && (
            <div className="pointer-events-none fixed left-4 top-14 z-10 max-w-xs rounded-lg bg-[#0b1320]/78 backdrop-blur-sm border border-slate-700/70 px-3 py-2 text-xs text-slate-300 leading-relaxed">
              Place <span className="text-sky-300 font-medium">Road Gates</span> on bridges, stage{' '}
              <span className="text-amber-300 font-medium">units</span>, and set{' '}
              <span className="text-emerald-300 font-medium">Safe Zones</span> before starting. Drag
              to pan, scroll to zoom.
            </div>
          )}

          {/* Bottom Floating Command Dock */}
          <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20">
            <CommandDock
              hud={hud}
              activeTool={activeTool}
              onSelectTool={setActiveTool}
              onRepairSelected={handleRepairSelected}
              onSellSelected={handleSellSelected}
              onClearSelection={handleClearSelection}
            />
          </div>

          {/* In-Game Pause Menu */}
          {pauseState.open && (
            <PauseMenu
              hud={hud}
              volume={volume}
              isFullscreen={isFullscreen}
              initialTab={pauseState.tab}
              onResume={closePauseMenu}
              onChangeVolume={handleChangeVolume}
              onToggleMute={handleToggleMute}
              onToggleFullscreen={toggleFullscreen}
              onToggleCheat={handleToggleCheat}
              onResetCheats={handleResetCheats}
              onRestart={handleRestart}
              onNewMap={handleNewMapFromGame}
              onReturnToMenu={handleReturnToMenu}
            />
          )}

          {/* Victory / Defeat Summary */}
          {(hud.phase === 'VICTORY' || hud.phase === 'DEFEAT') && !pauseState.open && (
            <EndScreen
              hud={hud}
              onRestart={handleRestart}
              onNewMap={handleNewMapFromGame}
              onReturnToMenu={handleReturnToMenu}
            />
          )}
        </>
      )}

      {/* Non-intrusive Fullscreen fallback toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed left-1/2 -translate-x-1/2 top-16 z-50 px-3.5 py-2 rounded-lg bg-[#0b1320]/94 backdrop-blur-md border border-amber-500/60 text-xs font-medium text-amber-200 shadow-xl whitespace-nowrap"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
