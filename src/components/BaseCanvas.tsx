import * as PIXI from 'pixi.js';
import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { BuildingState, BuildingType } from '../../packages/shared/types.ts';
import { useGameStore } from '../store/gameStore.ts';
import { loadImageElement } from '../utils/assetPipeline.ts';
import { soundEngine } from '../utils/audio.ts';

interface BuildingLayoutDef {
  type: BuildingType;
  labelKey: string;
  x: number;
  y: number;
  size: number;
  labelOffsetY: number;
}

const CORE_LAYOUT: BuildingLayoutDef[] = [
  { type: 'base', labelKey: 'base', x: 318, y: 236, size: 112, labelOffsetY: -62 },
  { type: 'radar', labelKey: 'radar', x: 200, y: 214, size: 58, labelOffsetY: -38 },
  { type: 'army_camp', labelKey: 'army_camp', x: 136, y: 274, size: 100, labelOffsetY: -52 },
  { type: 'hospital', labelKey: 'hospital', x: 102, y: 386, size: 84, labelOffsetY: -46 },
  { type: 'food_dome', labelKey: 'food_dome', x: 362, y: 344, size: 74, labelOffsetY: -44 },
  { type: 'housing', labelKey: 'housing', x: 318, y: 418, size: 102, labelOffsetY: -46 },
  { type: 'mines', labelKey: 'mines', x: 243, y: 476, size: 54, labelOffsetY: -34 },
];

const EXPANSION_PLOTS: Array<{ type: BuildingType; label: string; x: number; y: number; size: number; reqBase: number; labelOffsetY: number }> = [
  { type: 'walls', label: 'GATE WALL', x: 114, y: 516, size: 46, reqBase: 2, labelOffsetY: -26 },
  { type: 'turrets', label: 'TURRET', x: 56, y: 528, size: 32, reqBase: 1, labelOffsetY: -24 },
  { type: 'shield_gen', label: 'SHIELD GEN', x: 74, y: 316, size: 42, reqBase: 4, labelOffsetY: -26 },
];

export function BaseCanvas({ blurred = false }: { blurred?: boolean }) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const user = useGameStore((s) => s.user);
  const assetUrls = useGameStore((s) => s.assetUrls);
  const setModal = useGameStore((s) => s.setModal);

  const userRef = useRef(user);
  userRef.current = user;

  useEffect(() => {
    const host = containerRef.current;
    if (!host || !assetUrls['bg_base_map.png']) return;

    let destroyed = false;
    let app: PIXI.Application | null = null;
    const world = new PIXI.Container();
    const buildingContainers = new Map<BuildingType, PIXI.Container>();
    const buildingSprites = new Map<BuildingType, PIXI.Sprite>();
    const scaffoldSprites = new Map<BuildingType, PIXI.Sprite>();
    const upgradeTexts = new Map<BuildingType, PIXI.Text>();

    const texCache = new Map<string, PIXI.Texture>();
    const loadTex = async (filename: string) => {
      if (texCache.has(filename)) return texCache.get(filename)!;
      const url = assetUrls[filename];
      if (!url) return PIXI.Texture.EMPTY;
      const img = await loadImageElement(url);
      const tex = PIXI.Texture.from(img);
      texCache.set(filename, tex);
      return tex;
    };

    const initPixi = async () => {
      const instance = new PIXI.Application();
      await instance.init({
        resizeTo: host,
        backgroundColor: 0x1a1612,
        antialias: true,
        resolution: Math.min(window.devicePixelRatio || 1, 3),
        autoDensity: true,
      });
      if (destroyed) {
        instance.destroy(true);
        return;
      }
      app = instance;
      host.innerHTML = '';
      host.appendChild(instance.canvas);

      const BASE_W = 420;
      const BASE_H = 740;
      const getMinScale = () => {
        const w = host.clientWidth || 420;
        const h = host.clientHeight || 740;
        return Math.max(w / BASE_W, h / BASE_H);
      };
      const clampWorldPosition = () => {
        const w = host.clientWidth || 420;
        const h = host.clientHeight || 740;
        // Lock horizontal position centered so left/right finger swipes never shift the cityscape sideways
        world.x = (w - BASE_W * world.scale.x) / 2;
        const minY = Math.min(0, h - BASE_H * world.scale.y);
        const maxY = Math.max(0, h - BASE_H * world.scale.y);
        world.y = Math.max(minY, Math.min(maxY, world.y));
      };
      const fitScale = () => {
        const s = getMinScale();
        world.scale.set(s);
        const h = host.clientHeight || 740;
        world.y = (h - BASE_H * s) / 2;
        clampWorldPosition();
      };
      fitScale();
      window.addEventListener('resize', fitScale);

      // Vertical-only clamped pan / zoom (no left-right drift on touch swipe)
      let dragging = false;
      let startY = 0;
      let moved = false;
      instance.canvas.addEventListener('pointerdown', (e) => {
        dragging = true;
        moved = false;
        startY = e.clientY - world.y;
      });
      window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const ny = e.clientY - startY;
        if (Math.abs(ny - world.y) > 4) moved = true;
        world.y = ny;
        clampWorldPosition();
      });
      window.addEventListener('pointerup', () => {
        dragging = false;
      });
      window.addEventListener('pointercancel', () => {
        dragging = false;
      });
      instance.canvas.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.07 : 0.93;
          const minScale = getMinScale();
          const nextScale = Math.max(minScale, Math.min(1.75, world.scale.x * factor));
          world.scale.set(nextScale);
          clampWorldPosition();
        },
        { passive: false }
      );

      // 1. Full Raster Base Background (bg_base_map.png)
      const bgTex = await loadTex('bg_base_map.png');
      const bgSprite = new PIXI.Sprite(bgTex);
      bgSprite.width = BASE_W;
      bgSprite.height = BASE_H;
      world.addChild(bgSprite);

      const scaffoldTex = await loadTex('prop_scaffold.png');

      // 2. Expansion Buildings (clean hotspots, outside flanking gate turrets from Lv.1)
      for (const plot of EXPANSION_PLOTS) {
        const bState = userRef.current?.buildings.find((b) => b.type === plot.type);
        const unlocked = plot.type === 'turrets' ? true : Boolean(bState?.unlocked);
        const c = new PIXI.Container();
        c.x = plot.x;
        c.y = plot.y;
        c.eventMode = 'static';
        c.cursor = 'pointer';
        if (plot.type !== 'turrets') {
          c.hitArea = new PIXI.Circle(0, 0, Math.max(26, plot.size * 0.6));
        }

        const tex = await loadTex(plot.type === 'turrets' ? 'spr_turret_gun.png' : `bld_${plot.type}.png`);
        const sp = new PIXI.Sprite(tex);
        sp.anchor.set(0.5);
        sp.width = plot.size;
        sp.height = plot.size;
        if (plot.type === 'walls') {
          // Gate wall is already illustrated in bg_base_map.png; keep clean invisible tap zone
          sp.alpha = 0.01;
        } else {
          sp.alpha = unlocked ? 1 : 0.01;
        }
        c.addChild(sp);

        // Twin turret outside the city wall flanking the right side of the gate (162, 576)
        if (plot.type === 'turrets') {
          const spRight = new PIXI.Sprite(tex);
          spRight.anchor.set(0.5);
          spRight.width = plot.size;
          spRight.height = plot.size;
          spRight.scale.x = -Math.abs(spRight.scale.x);
          spRight.x = 106; // 56 + 106 = 162
          spRight.y = 48; // 528 + 48 = 576
          spRight.alpha = 1;
          c.addChild(spRight);
        }

        const scaf = new PIXI.Sprite(scaffoldTex);
        scaf.anchor.set(0.5);
        scaf.width = plot.size * 0.95;
        scaf.height = plot.size * 0.95;
        scaf.visible = false;
        c.addChild(scaf);
        scaffoldSprites.set(plot.type, scaf);

        const upTxt = new PIXI.Text({
          text: '',
          style: {
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: 10,
            fontWeight: '700',
            fill: '#68FFF2',
            stroke: { color: '#101820', width: 3 },
          },
        });
        upTxt.anchor.set(0.5);
        upTxt.y = plot.labelOffsetY + 8;
        upTxt.visible = false;
        c.addChild(upTxt);
        upgradeTexts.set(plot.type, upTxt);

        c.on('pointertap', () => {
          if (moved) return;
          soundEngine.click();
          setModal({ type: 'building', buildingType: plot.type });
        });
        world.addChild(c);
        buildingContainers.set(plot.type, c);
        buildingSprites.set(plot.type, sp);
      }

      // 3. Core 7 Raster Building Sprites
      for (const def of CORE_LAYOUT) {
        const container = new PIXI.Container();
        container.x = def.x;
        container.y = def.y;
        container.eventMode = 'static';
        container.cursor = 'pointer';

        const tex = await loadTex(`bld_${def.type}.png`);
        const sp = new PIXI.Sprite(tex);
        sp.anchor.set(0.5);
        sp.width = def.size;
        sp.height = def.size;
        container.addChild(sp);
        buildingSprites.set(def.type, sp);

        const scaf = new PIXI.Sprite(scaffoldTex);
        scaf.anchor.set(0.5);
        scaf.width = def.size * 0.9;
        scaf.height = def.size * 0.9;
        scaf.visible = false;
        container.addChild(scaf);
        scaffoldSprites.set(def.type, scaf);

        const label = new PIXI.Text({
          text: t(def.labelKey).toUpperCase(),
          style: {
            fontFamily: 'Fredoka, sans-serif',
            fontSize: 14,
            fontWeight: '700',
            fill: '#FFF3A8',
            stroke: { color: '#1A2026', width: 5 },
          },
        });
        label.anchor.set(0.5);
        label.y = def.labelOffsetY;
        container.addChild(label);

        const upTxt = new PIXI.Text({
          text: '',
          style: {
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: 11,
            fontWeight: '700',
            fill: '#68FFF2',
            stroke: { color: '#101820', width: 3 },
          },
        });
        upTxt.anchor.set(0.5);
        upTxt.y = def.labelOffsetY + 18;
        upTxt.visible = false;
        container.addChild(upTxt);
        upgradeTexts.set(def.type, upTxt);

        container.on('pointertap', () => {
          if (moved) return;
          soundEngine.click();
          container.scale.set(1.08);
          setTimeout(() => {
            if (!destroyed) container.scale.set(1);
          }, 130);
          setModal({ type: 'building', buildingType: def.type });
        });

        world.addChild(container);
        buildingContainers.set(def.type, container);
      }

      instance.stage.addChild(world);

      let tSec = 0;
      instance.ticker.add((ticker) => {
        if (destroyed) return;
        const dt = ticker.deltaMS / 1000;
        tSec += dt;

        // Ambient building life
        const foodSp = buildingSprites.get('food_dome');
        if (foodSp) foodSp.scale.y = (74 / foodSp.texture.height) * (1 + Math.sin(tSec * 2.5) * 0.015);
        const hospSp = buildingSprites.get('hospital');
        if (hospSp) hospSp.alpha = 0.94 + Math.sin(tSec * 3) * 0.06;

        const u = userRef.current;
        if (u) {
          bgSprite.tint = u.settings?.nightMode ? 0x7b90b8 : 0xffffff;
          const now = Date.now();
          for (const b of u.buildings as BuildingState[]) {
            const scaf = scaffoldSprites.get(b.type);
            const upTxt = upgradeTexts.get(b.type);
            if (scaf && upTxt) {
              const isUp = Boolean(b.upgradingUntil && b.upgradingUntil > now);
              scaf.visible = isUp;
              upTxt.visible = isUp;
              if (isUp && b.upgradingUntil) {
                upTxt.text = `${Math.max(1, Math.ceil((b.upgradingUntil - now) / 1000))}s`;
              }
            }
          }
        }
      });

      return () => window.removeEventListener('resize', fitScale);
    };

    initPixi();

    return () => {
      destroyed = true;
      if (app) app.destroy(true, { children: true });
    };
  }, [assetUrls, setModal, t]);

  return (
    <div
      ref={containerRef}
      className={`fixed inset-0 z-0 touch-none select-none transition-all duration-300 ${blurred ? 'blur-[3px] brightness-75 scale-[1.02]' : ''}`}
    />
  );
}
