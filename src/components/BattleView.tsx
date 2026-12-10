import confetti from 'canvas-confetti';
import * as PIXI from 'pixi.js';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BATTLE_TICK_MS,
  BattleSimulation,
  CITY_SHIELD_CENTER,
  type SimEvent,
} from '../../packages/shared/battleSim.ts';
import type {
  BattleReplayRecord,
  BuildingType,
  UnitType,
  WarTargetDTO,
} from '../../packages/shared/types.ts';
import { apiFetch, useGameStore } from '../store/gameStore.ts';
import { loadImageElement } from '../utils/assetPipeline.ts';
import { soundEngine } from '../utils/audio.ts';
import { CommanderAvatar, RasterAsset, SpcCoinIcon, UnitCardArt } from './GameArt.tsx';

interface BattleViewProps {
  target?: WarTargetDTO | null;
  replayRecord?: BattleReplayRecord | null;
  onClose: () => void;
}

export function BattleView({ target, replayRecord, onClose }: BattleViewProps) {
  const { t } = useTranslation();
  const user = useGameStore((s) => s.user);
  const token = useGameStore((s) => s.token);
  const assetUrls = useGameStore((s) => s.assetUrls);
  const showToast = useGameStore((s) => s.showToast);

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const simRef = useRef<BattleSimulation | null>(null);
  const battleIdRef = useRef<string | null>(null);
  const selectedUnitRef = useRef<UnitType>('trooper');

  const [selectedUnit, setSelectedUnit] = useState<UnitType>('trooper');
  const [squad, setSquad] = useState<Record<UnitType, number>>(
    replayRecord
      ? { ...replayRecord.attackerSquad }
      : user
        ? { ...user.units }
        : { trooper: 10, mech: 0, tank: 0, drone: 0 }
  );
  const [hudStats, setHudStats] = useState({
    attackerHpPercent: 100,
    defenderHpPercent: 100,
    destructionPercent: 0,
    stars: 0,
    cityShield: 0,
    cityMaxShield: 0,
    cityShieldPercent: 0,
    secondsRemaining: 120,
    lootCrystals: 0,
    lootFood: 0,
    lootSpc: 0,
  });
  const [bannerAlert, setBannerAlert] = useState<string | null>(null);
  const [confirmRetreat, setConfirmRetreat] = useState(false);
  const [resultModal, setResultModal] = useState<BattleReplayRecord | null>(null);
  const [replaySpeed, setReplaySpeed] = useState<1 | 2>(1);
  const replaySpeedRef = useRef<1 | 2>(1);
  replaySpeedRef.current = replaySpeed;
  const resultModalRef = useRef<BattleReplayRecord | null>(null);
  resultModalRef.current = resultModal;
  const assetUrlsRef = useRef(assetUrls);
  assetUrlsRef.current = assetUrls;
  const assetsReady = Boolean(assetUrls['bg_battle_arena.png']);

  selectedUnitRef.current = selectedUnit;

  useEffect(() => {
    const tg = (window as any).Telegram?.WebApp;
    tg?.enableClosingConfirmation?.();
    return () => {
      tg?.disableClosingConfirmation?.();
    };
  }, []);

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host || !user) return;

    let destroyed = false;
    let app: PIXI.Application | null = null;
    let simTimer: number | null = null;
    let shakeAmount = 0;
    const cleanups: Array<() => void> = [];

    const world = new PIXI.Container();
    const buildingLayer = new PIXI.Container();
    const unitLayer = new PIXI.Container();
    const domeLayer = new PIXI.Container();
    const projLayer = new PIXI.Container();
    const fxLayer = new PIXI.Container();
    const floatTextLayer = new PIXI.Container();

    const buildingVisuals = new Map<
      string,
      {
        root: PIXI.Container;
        sprite: PIXI.Sprite;
        rubble: PIXI.Sprite;
        fire: PIXI.Sprite;
        baseScaleX: number;
        baseScaleY: number;
        recoil: number;
      }
    >();
    const unitVisuals = new Map<
      string,
      {
        container: PIXI.Container;
        sprite: PIXI.Sprite;
        visX: number;
        visY: number;
        walkPhase: number;
        recoil: number;
        baseScaleX: number;
        baseScaleY: number;
        nativeRightFacing: boolean;
      }
    >();
    const fxParticles: Array<{
      s: PIXI.Sprite;
      vx: number;
      vy: number;
      life: number;
      maxLife: number;
      grow?: number;
      gravity?: number;
      rotSpeed?: number;
    }> = [];
    const floatingNums: Array<{ txt: PIXI.Text; vy: number; life: number }> = [];

    const texCache = new Map<string, PIXI.Texture>();
    const loadTex = async (filename: string) => {
      if (texCache.has(filename)) return texCache.get(filename)!;
      const url = assetUrlsRef.current[filename];
      if (!url) return PIXI.Texture.EMPTY;
      const img = await loadImageElement(url);
      const tex = PIXI.Texture.from(img);
      texCache.set(filename, tex);
      return tex;
    };

    const buildSceneAndStart = async (
      seed: number,
      defBuildings: Record<BuildingType, number>,
      initialSquad: Record<UnitType, number>,
      lootPool: { crystals: number; food: number; spc: number },
      isReplay: boolean
    ) => {
      const sim = new BattleSimulation({
        seed,
        defenderBuildings: defBuildings,
        availableSquad: initialSquad,
        lootPool,
      });
      simRef.current = sim;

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

      const fitScale = () => {
        if (destroyed || world.destroyed || !world.scale) return;
        const w = host.clientWidth || ARENA_WIDTH;
        const h = host.clientHeight || ARENA_HEIGHT;
        const s = Math.max(w / ARENA_WIDTH, h / ARENA_HEIGHT);
        world.scale.set(s);
        world.x = (w - ARENA_WIDTH * s) / 2;
        world.y = (h - ARENA_HEIGHT * s) / 2;
      };
      fitScale();
      window.addEventListener('resize', fitScale);
      cleanups.push(() => window.removeEventListener('resize', fitScale));

      // Load textures
      const [
        bgTex,
        wallTex,
        rubbleTex,
        shieldIconTex,
        fireTex,
        expTex,
        laserCyanTex,
        laserRedTex,
        trooperTex,
        mechTex,
        tankTex,
        droneTex,
      ] = await Promise.all([
        loadTex('bg_battle_arena.png'),
        loadTex('bld_walls.png'),
        loadTex('prop_rubble.png'),
        loadTex('icon_shield.png'),
        loadTex('vfx_fire_smoke.png'),
        loadTex('vfx_explosion.png'),
        loadTex('vfx_laser_cyan.png'),
        loadTex('vfx_laser_red.png'),
        loadTex('spr_trooper_attack.png'),
        loadTex('spr_mech_attack.png'),
        loadTex('spr_tank_attack.png'),
        loadTex('unit_drone.png'),
      ]);

      const rw = rubbleTex.source.pixelWidth || 256;
      const rh = rubbleTex.source.pixelHeight || 256;
      const gateRubbleTex =
        rw >= 64 && rh >= 64
          ? new PIXI.Texture({
              source: rubbleTex.source,
              frame: new PIXI.Rectangle(Math.floor(rw * 0.14), Math.floor(rh * 0.24), Math.floor(rw * 0.36), Math.floor(rh * 0.34)),
            })
          : rubbleTex;

      const ww = wallTex.source.pixelWidth || 512;
      const wh = wallTex.source.pixelHeight || 512;
      const gateLeftTex =
        ww >= 128 && wh >= 128
          ? new PIXI.Texture({
              source: wallTex.source,
              frame: new PIXI.Rectangle(Math.floor(ww * 0.34), Math.floor(wh * 0.34), Math.floor(ww * 0.16), Math.floor(wh * 0.36)),
            })
          : wallTex;
      const gateRightTex =
        ww >= 128 && wh >= 128
          ? new PIXI.Texture({
              source: wallTex.source,
              frame: new PIXI.Rectangle(Math.floor(ww * 0.5), Math.floor(wh * 0.34), Math.floor(ww * 0.16), Math.floor(wh * 0.36)),
            })
          : wallTex;

      const bgSprite = new PIXI.Sprite(bgTex);
      bgSprite.width = ARENA_WIDTH;
      bgSprite.height = ARENA_HEIGHT;

      // Glowing Shield Icon hovering above the gate lintel (replaces dome)
      const cityShieldSprite = new PIXI.Sprite(shieldIconTex);
      cityShieldSprite.anchor.set(0.5);
      cityShieldSprite.x = CITY_SHIELD_CENTER.x;
      cityShieldSprite.y = CITY_SHIELD_CENTER.y;
      const shieldBaseSize = 44;
      cityShieldSprite.width = shieldBaseSize;
      cityShieldSprite.height = shieldBaseSize;
      cityShieldSprite.visible = sim.cityShield > 0;
      domeLayer.addChild(cityShieldSprite);

      world.addChild(bgSprite, buildingLayer, unitLayer, domeLayer, projLayer, fxLayer, floatTextLayer);
      instance.stage.addChild(world);

      const spawnFx = (ev: SimEvent) => {
        if (ev.type === 'muzzle') {
          if (ev.kind === 'laser_cyan' || ev.kind === 'plasma') soundEngine.laser();
          else if (ev.kind === 'shell') soundEngine.cannon();

          if (ev.entityId) {
            const uVis = unitVisuals.get(ev.entityId);
            if (uVis) uVis.recoil = 5.5;
            const bVis = buildingVisuals.get(ev.entityId);
            if (bVis) bVis.recoil = 4.2;
          }

          const flareTex = ev.kind === 'laser_red' ? laserRedTex : ev.kind === 'shell' ? expTex : laserCyanTex;
          const m = new PIXI.Sprite(flareTex);
          m.anchor.set(0.5);
          m.width = ev.kind === 'shell' ? 22 : 14;
          m.height = ev.kind === 'shell' ? 22 : 14;
          m.x = ev.x;
          m.y = ev.y;
          m.rotation = ev.angle ?? 0;
          fxLayer.addChild(m);
          fxParticles.push({ s: m, vx: 0, vy: 0, life: 5, maxLife: 5, grow: 0.35 });
        } else if (ev.type === 'explosion') {
          const scale = ev.value || 1;
          soundEngine.explosion(scale);
          shakeAmount = Math.max(shakeAmount, 5 * scale);
          const s = new PIXI.Sprite(expTex);
          s.anchor.set(0.5);
          s.width = 48 * scale;
          s.height = 48 * scale;
          s.x = ev.x;
          s.y = ev.y;
          fxLayer.addChild(s);
          fxParticles.push({ s, vx: 0, vy: -0.3, life: 16, maxLife: 16, grow: 0.9 });
        } else if (ev.type === 'shield_hit') {
          soundEngine.shieldHit();
          const ring = new PIXI.Sprite(shieldIconTex);
          ring.anchor.set(0.5);
          ring.width = 24;
          ring.height = 24;
          ring.x = ev.x;
          ring.y = ev.y;
          fxLayer.addChild(ring);
          fxParticles.push({ s: ring, vx: 0, vy: 0, life: 9, maxLife: 9, grow: 0.9 });
        } else if (ev.type === 'shield_broken') {
          soundEngine.explosion(1.8);
          shakeAmount = Math.max(shakeAmount, 9);
          const burst = new PIXI.Sprite(shieldIconTex);
          burst.anchor.set(0.5);
          burst.width = 64;
          burst.height = 64;
          burst.x = ev.x;
          burst.y = ev.y;
          fxLayer.addChild(burst);
          fxParticles.push({ s: burst, vx: 0, vy: 0, life: 18, maxLife: 18, grow: 1.4 });
          setBannerAlert('CITY SHIELD DESTROYED!');
          setTimeout(() => setBannerAlert(null), 2000);
        } else if (ev.type === 'stomp') {
          soundEngine.mechStep();
        } else if (ev.type === 'damage_number' && ev.value) {
          const txt = new PIXI.Text({
            text: ev.crit ? `${ev.value}!` : `${ev.value}`,
            style: {
              fontFamily: 'Fredoka, sans-serif',
              fontSize: ev.crit ? 15 : 11,
              fontWeight: '700',
              fill: ev.crit ? '#FFE066' : '#FFFFFF',
              stroke: { color: '#14181E', width: 3 },
            },
          });
          txt.anchor.set(0.5);
          txt.x = ev.x;
          txt.y = ev.y;
          floatTextLayer.addChild(txt);
          floatingNums.push({ txt, vy: -0.9, life: 24 });
        } else if (ev.type === 'building_destroyed' && ev.buildingId === 'w_gate') {
          soundEngine.explosion(2.0);
          shakeAmount = Math.max(shakeAmount, 13);

          // Split armored gate doors blowing open & tumbling outward
          for (const side of [-1, 1] as const) {
            const wing = new PIXI.Sprite(side < 0 ? gateLeftTex : gateRightTex);
            wing.anchor.set(0.5);
            wing.width = 24;
            wing.height = 32;
            wing.x = ev.x + side * 6;
            wing.y = ev.y - 4;
            fxLayer.addChild(wing);
            fxParticles.push({
              s: wing,
              vx: side * 2.1,
              vy: -2.2,
              life: 36,
              maxLife: 36,
              gravity: 0.13,
              rotSpeed: side * 0.11,
            });
          }

          // Flying concrete/stone debris shards from the shattered gate
          const shardVectors = [
            { vx: -2.4, vy: -2.8, sz: 16 },
            { vx: 2.3, vy: -2.5, sz: 15 },
            { vx: -1.1, vy: -3.2, sz: 13 },
            { vx: 1.3, vy: -2.9, sz: 14 },
          ];
          for (const sv of shardVectors) {
            const shard = new PIXI.Sprite(gateRubbleTex);
            shard.anchor.set(0.5);
            shard.width = sv.sz;
            shard.height = sv.sz;
            shard.x = ev.x;
            shard.y = ev.y;
            fxLayer.addChild(shard);
            fxParticles.push({
              s: shard,
              vx: sv.vx,
              vy: sv.vy,
              life: 32,
              maxLife: 32,
              gravity: 0.15,
              rotSpeed: sv.vx * 0.08,
            });
          }

          // Multi-burst blast flash + billowing smoke + cyan power sparks
          for (let i = 0; i < 3; i++) {
            const blast = new PIXI.Sprite(expTex);
            blast.anchor.set(0.5);
            blast.width = 44 + i * 16;
            blast.height = 44 + i * 16;
            blast.x = ev.x + (i - 1) * 10;
            blast.y = ev.y - i * 4;
            fxLayer.addChild(blast);
            fxParticles.push({ s: blast, vx: 0, vy: -0.3, life: 18 + i * 4, maxLife: 18 + i * 4, grow: 1.1 });
          }
          for (let i = 0; i < 2; i++) {
            const smoke = new PIXI.Sprite(fireTex);
            smoke.anchor.set(0.5);
            smoke.width = 40;
            smoke.height = 40;
            smoke.x = ev.x + (i === 0 ? -8 : 10);
            smoke.y = ev.y - 8;
            fxLayer.addChild(smoke);
            fxParticles.push({ s: smoke, vx: (i === 0 ? -0.35 : 0.35), vy: -0.75, life: 34, maxLife: 34, grow: 0.55 });
          }
          for (let i = 0; i < 6; i++) {
            const a = (Math.PI * 2 * i) / 6 + 0.3;
            const spark = new PIXI.Sprite(laserCyanTex);
            spark.anchor.set(0.5);
            spark.width = 16;
            spark.height = 16;
            spark.x = ev.x;
            spark.y = ev.y;
            spark.rotation = a;
            fxLayer.addChild(spark);
            fxParticles.push({ s: spark, vx: Math.cos(a) * 2.8, vy: Math.sin(a) * 2.8, life: 16, maxLife: 16 });
          }
        } else if (ev.type === 'base_breached') {
          setBannerAlert('BASE BREACHED!');
          setTimeout(() => setBannerAlert(null), 1900);
        } else if (ev.type === 'loot') {
          const txt = new PIXI.Text({
            text: `+${ev.value} CRYSTALS`,
            style: {
              fontFamily: 'Fredoka, sans-serif',
              fontSize: 12,
              fontWeight: '700',
              fill: '#68FFF2',
              stroke: { color: '#0E242B', width: 3.5 },
            },
          });
          txt.anchor.set(0.5);
          txt.x = ev.x;
          txt.y = ev.y - 16;
          floatTextLayer.addChild(txt);
          floatingNums.push({ txt, vy: -1.3, life: 32 });
        }
      };

      // Render buildings as raster sprites on exact arena pads
      for (const b of sim.buildings) {
        const root = new PIXI.Container();
        root.x = b.x;
        root.y = b.y;

        const bTex = await loadTex(
          b.type === 'turrets'
            ? 'spr_turret_gun.png'
            : `bld_${b.type}.png`
        );
        const sprite = new PIXI.Sprite(bTex);
        sprite.anchor.set(0.5);
        const dim =
          b.type === 'base'
            ? 112
            : b.type === 'housing'
              ? 102
              : b.type === 'army_camp'
                ? 100
                : b.type === 'hospital'
                  ? 84
                  : b.type === 'food_dome'
                    ? 74
                    : b.type === 'radar'
                      ? 58
                      : b.type === 'mines'
                        ? 54
                        : b.isWall
                          ? 46
                          : 32;
        sprite.width = dim;
        sprite.height = dim;
        if (b.isWall) sprite.alpha = 0.01;
        const baseScaleX = sprite.scale.x;
        const baseScaleY = sprite.scale.y;

        const rubble = new PIXI.Sprite(b.isWall ? gateRubbleTex : rubbleTex);
        rubble.anchor.set(0.5);
        rubble.width = b.isWall ? 48 : dim * 0.88;
        rubble.height = b.isWall ? 36 : dim * 0.88;
        rubble.visible = false;

        const fire = new PIXI.Sprite(fireTex);
        fire.anchor.set(0.5);
        fire.width = dim * 0.8;
        fire.height = dim * 0.8;
        fire.y = -dim * 0.22;
        fire.visible = false;

        root.addChild(sprite, rubble, fire);
        buildingLayer.addChild(root);
        buildingVisuals.set(b.id, { root, sprite, rubble, fire, baseScaleX, baseScaleY, recoil: 0 });
      }

      if (!isReplay) {
        instance.canvas.addEventListener('pointerdown', (e) => {
          if (destroyed || world.destroyed || !world.scale) return;
          const rect = instance.canvas.getBoundingClientRect();
          const sx = (e.clientX - rect.left - world.x) / world.scale.x;
          const sy = (e.clientY - rect.top - world.y) / world.scale.y;
          const uType = selectedUnitRef.current;
          if (!simRef.current) return;
          const deployY = Math.max(592, Math.min(ARENA_HEIGHT - 84, sy));
          const deployX = Math.max(28, Math.min(ARENA_WIDTH - 28, sx));
          if (simRef.current.deployUnit(uType, deployX, deployY)) {
            soundEngine.click();
            setSquad({ ...simRef.current.remainingSquad });
            wsRef.current?.send(
              JSON.stringify({
                type: 'battle:deploy',
                battleId: battleIdRef.current,
                unitType: uType,
                x: deployX,
                y: deployY,
              })
            );
          }
        });
      }

      let replayDeployIdx = 0;
      const sortedReplayDeploys = replayRecord
        ? [...replayRecord.deploys].sort((a, b) => a.tick - b.tick)
        : [];

      let lastSecondBeep = -1;
      simTimer = window.setInterval(() => {
        if (destroyed || !simRef.current || simRef.current.finished) return;
        const steps = isReplay ? replaySpeedRef.current : 1;
        for (let s = 0; s < steps; s++) {
          if (simRef.current.finished) break;
          if (isReplay) {
            while (
              replayDeployIdx < sortedReplayDeploys.length &&
              sortedReplayDeploys[replayDeployIdx].tick <= simRef.current.tick
            ) {
              const cmd = sortedReplayDeploys[replayDeployIdx++];
              simRef.current.deployUnit(cmd.unitType, cmd.x, cmd.y);
            }
            setSquad({ ...simRef.current.remainingSquad });
          }

          const events = simRef.current.step();
          for (const ev of events) spawnFx(ev);
        }

        const st = simRef.current.getProgressStats();
        setHudStats({
          attackerHpPercent: st.attackerHpPercent,
          defenderHpPercent: st.defenderHpPercent,
          destructionPercent: st.destructionPercent,
          stars: st.stars,
          cityShield: st.cityShield,
          cityMaxShield: st.cityMaxShield,
          cityShieldPercent: st.cityShieldPercent,
          secondsRemaining: st.secondsRemaining,
          lootCrystals: st.lootEarned.crystals,
          lootFood: st.lootEarned.food,
          lootSpc: st.lootEarned.spc,
        });

        if (st.secondsRemaining <= 10 && st.secondsRemaining > 0 && st.secondsRemaining !== lastSecondBeep) {
          lastSecondBeep = st.secondsRemaining;
          soundEngine.tickBeep();
        }

        if (isReplay && simRef.current.finished) {
          setResultModal(replayRecord || null);
        }
      }, BATTLE_TICK_MS);

      let tSec = 0;
      instance.ticker.add((ticker) => {
        if (destroyed || !simRef.current) return;
        const dt = Math.min(0.05, ticker.deltaMS / 1000);
        tSec += dt;

        if (shakeAmount > 0.2) {
          world.pivot.set((Math.random() - 0.5) * shakeAmount, (Math.random() - 0.5) * shakeAmount);
          shakeAmount *= 0.82;
        } else {
          world.pivot.set(0, 0);
          shakeAmount = 0;
        }

        // City Shield Icon pulsing above gate lintel
        if (simRef.current.cityShield > 0) {
          cityShieldSprite.visible = true;
          const pulse = 1 + Math.sin(tSec * 4) * 0.055;
          cityShieldSprite.width = shieldBaseSize * pulse;
          cityShieldSprite.height = shieldBaseSize * pulse;
          cityShieldSprite.y = CITY_SHIELD_CENTER.y + Math.sin(tSec * 2.8) * 2;
          cityShieldSprite.tint = simRef.current.cityShieldRippleTicks > 0 ? 0xa5f3fc : 0xffffff;
          cityShieldSprite.alpha = simRef.current.cityShieldRippleTicks > 0 ? 1 : 0.92;
        } else {
          cityShieldSprite.visible = false;
        }

        // Buildings & rotating/recoiling defense turrets
        for (const b of simRef.current.buildings) {
          const vis = buildingVisuals.get(b.id);
          if (!vis) continue;
          if (b.destroyed) {
            vis.sprite.visible = false;
            vis.rubble.visible = true;
            vis.fire.visible = false;
          } else {
            vis.sprite.tint = b.hitFlashTicks > 0 ? 0xffaaaa : 0xffffff;
            vis.recoil *= Math.exp(-dt * 16);

            if (b.type === 'turrets') {
              const cos = Math.cos(b.aimAngle);
              const sin = Math.sin(b.aimAngle);
              const worldFaceSign = cos >= 0 ? 1 : -1;
              // spr_turret_gun.png barrel natively points LEFT, so mirror (-1) when aiming right
              vis.sprite.scale.x = -worldFaceSign * vis.baseScaleX;
              vis.sprite.rotation = Math.max(-0.32, Math.min(0.32, sin * 0.28 * worldFaceSign));
              vis.sprite.x = -cos * vis.recoil;
              vis.sprite.y = -sin * vis.recoil;
            }

            vis.fire.visible = b.burning;
            if (b.burning) {
              vis.fire.scale.x = (vis.fire.width / vis.fire.texture.width) * (0.92 + Math.sin(tSec * 12) * 0.08);
            }
          }
        }

        // Smooth 60fps per-troop walking, facing, aiming & recoil animations (no jumping)
        const lerpAlpha = 1 - Math.exp(-dt * 18);
        for (const u of simRef.current.units) {
          let uVis = unitVisuals.get(u.id);
          if (u.state === 'dead') {
            if (uVis) uVis.container.visible = false;
            continue;
          }
          if (!uVis) {
            const uTex =
              u.type === 'trooper'
                ? trooperTex
                : u.type === 'mech'
                  ? mechTex
                  : u.type === 'tank'
                    ? tankTex
                    : droneTex;
            const container = new PIXI.Container();
            container.x = u.x;
            container.y = u.y;
            const sp = new PIXI.Sprite(uTex);
            sp.anchor.set(0.5);
            const dim = u.type === 'trooper' ? 36 : u.type === 'drone' ? 40 : 52;
            sp.width = dim;
            sp.height = dim;
            container.addChild(sp);
            unitLayer.addChild(container);
            uVis = {
              container,
              sprite: sp,
              visX: u.x,
              visY: u.y,
              walkPhase: (u.animFrame % 10) * 0.6,
              recoil: 0,
              baseScaleX: sp.scale.x,
              baseScaleY: sp.scale.y,
              nativeRightFacing: u.type === 'trooper' || u.type === 'tank',
            };
            unitVisuals.set(u.id, uVis);
          }

          uVis.container.visible = true;
          uVis.visX += (u.x - uVis.visX) * lerpAlpha;
          uVis.visY += (u.y - uVis.visY) * lerpAlpha;
          uVis.recoil *= Math.exp(-dt * 18);

          const cos = Math.cos(u.angle);
          const sin = Math.sin(u.angle);
          const worldFaceSign = cos >= 0 ? 1 : -1;
          const aimPitch = Math.atan2(sin, Math.max(0.25, Math.abs(cos)));
          const faceSign = worldFaceSign * (uVis.nativeRightFacing ? 1 : -1);

          uVis.sprite.scale.x = faceSign * uVis.baseScaleX;
          uVis.sprite.tint = u.hitFlashTicks > 0 ? 0xffaaaa : 0xffffff;

          let bobY = 0;
          let gaitRot = 0;
          let strideScaleY = uVis.baseScaleY;

          if (u.type === 'trooper') {
            if (u.state === 'walk') {
              uVis.walkPhase += dt * 13;
              gaitRot = Math.sin(uVis.walkPhase) * 0.095;
              bobY = Math.sin(uVis.walkPhase * 2) * 0.8;
              strideScaleY = uVis.baseScaleY * (1 - Math.sin(uVis.walkPhase * 2) * 0.035);
            } else {
              gaitRot = Math.max(-0.24, Math.min(0.24, aimPitch * 0.28 * worldFaceSign));
            }
          } else if (u.type === 'mech') {
            if (u.state === 'walk') {
              uVis.walkPhase += dt * 7.2;
              gaitRot = Math.sin(uVis.walkPhase) * 0.085;
              bobY = Math.pow(Math.sin(uVis.walkPhase), 2) * 2.0;
            } else {
              gaitRot = Math.max(-0.22, Math.min(0.22, aimPitch * 0.25 * worldFaceSign));
            }
          } else if (u.type === 'tank') {
            // Tanks stay planted flat on treads without vertical hops
            if (u.state === 'walk') {
              uVis.walkPhase += dt * 26;
              gaitRot = Math.sin(uVis.walkPhase * 0.35) * 0.02 + Math.max(-0.14, Math.min(0.14, aimPitch * 0.16 * worldFaceSign));
            } else {
              gaitRot = Math.max(-0.2, Math.min(0.2, aimPitch * 0.22 * worldFaceSign));
            }
          } else if (u.type === 'drone') {
            uVis.walkPhase += dt * 5.2;
            bobY = -18 + Math.sin(uVis.walkPhase) * 3.5;
            const bank = Math.max(-0.2, Math.min(0.2, u.vx * 0.05));
            gaitRot = bank + Math.max(-0.18, Math.min(0.18, aimPitch * 0.18 * worldFaceSign));
          }

          uVis.sprite.scale.y = strideScaleY;
          uVis.sprite.rotation = gaitRot;
          uVis.container.x = uVis.visX - cos * uVis.recoil;
          uVis.container.y = uVis.visY + bobY - sin * uVis.recoil;
        }

        projLayer.removeChildren();
        for (const p of simRef.current.projectiles) {
          const pTex = p.kind === 'laser_red' ? laserRedTex : laserCyanTex;
          const pg = new PIXI.Sprite(pTex);
          pg.anchor.set(0.5);
          pg.width = p.kind === 'shell' ? 24 : 18;
          pg.height = p.kind === 'shell' ? 24 : 18;
          pg.x = p.x;
          pg.y = p.y;
          pg.rotation = Math.atan2(p.targetY - p.startY, p.targetX - p.startX);
          projLayer.addChild(pg);
        }

        for (let i = fxParticles.length - 1; i >= 0; i--) {
          const pt = fxParticles[i];
          if (pt.gravity) pt.vy += pt.gravity;
          pt.s.x += pt.vx;
          pt.s.y += pt.vy;
          if (pt.rotSpeed) pt.s.rotation += pt.rotSpeed;
          if (pt.grow) pt.s.scale.set(pt.s.scale.x * (1 + pt.grow * 0.04));
          pt.life -= 1;
          pt.s.alpha = Math.max(0, pt.life / pt.maxLife);
          if (pt.life <= 0) {
            fxLayer.removeChild(pt.s);
            pt.s.destroy();
            fxParticles.splice(i, 1);
          }
        }
        for (let i = floatingNums.length - 1; i >= 0; i--) {
          const fn = floatingNums[i];
          fn.txt.y += fn.vy;
          fn.life -= 1;
          fn.txt.alpha = Math.max(0, fn.life / 24);
          if (fn.life <= 0) {
            floatTextLayer.removeChild(fn.txt);
            fn.txt.destroy();
            floatingNums.splice(i, 1);
          }
        }
      });

    };

    let fallbackPollTimer: number | null = null;

    const applyBattleEnd = (rep: BattleReplayRecord, authStats?: any, updatedUser?: any) => {
      if (resultModalRef.current) return;
      if (simRef.current) simRef.current.finished = true;
      if (authStats) {
        setHudStats((prev) => ({
          ...prev,
          attackerHpPercent: authStats.attackerHpPercent ?? prev.attackerHpPercent,
          defenderHpPercent: authStats.defenderHpPercent ?? prev.defenderHpPercent,
          destructionPercent: authStats.destructionPercent ?? rep.destructionPercent,
          stars: authStats.stars ?? rep.stars,
          cityShield: authStats.cityShield ?? 0,
          cityMaxShield: authStats.cityMaxShield ?? prev.cityMaxShield,
          cityShieldPercent: authStats.cityShieldPercent ?? 0,
          secondsRemaining: authStats.secondsRemaining ?? prev.secondsRemaining,
          lootCrystals: authStats.lootEarned?.crystals ?? rep.lootCrystals,
          lootFood: authStats.lootEarned?.food ?? rep.lootFood,
          lootSpc: authStats.lootEarned?.spc ?? rep.lootSpc,
        }));
      } else {
        setHudStats((prev) => ({
          ...prev,
          destructionPercent: rep.destructionPercent,
          stars: rep.stars,
          lootCrystals: rep.lootCrystals,
          lootFood: rep.lootFood,
          lootSpc: rep.lootSpc,
        }));
      }
      setResultModal(rep);
      if (rep.stars > 0) {
        soundEngine.victory();
        confetti({ particleCount: 70, spread: 80, origin: { y: 0.6 } });
      } else {
        soundEngine.defeat();
      }
      if (updatedUser) {
        useGameStore.getState().setUser(updatedUser);
      } else {
        apiFetch('/api/me').catch(() => {});
      }
    };

    if (replayRecord) {
      buildSceneAndStart(
        replayRecord.seed,
        replayRecord.defenderBuildings,
        replayRecord.attackerSquad,
        { crystals: replayRecord.lootCrystals, food: replayRecord.lootFood, spc: replayRecord.lootSpc },
        true
      );
    } else if (target && token && assetsReady) {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);
      wsRef.current = ws;
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'battle:start', targetId: target.id }));
      };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'error') {
          showToast(msg.error);
          onClose();
        } else if (msg.type === 'battle:started') {
          battleIdRef.current = msg.battleId;
          setSquad({ ...msg.availableSquad });
          if (msg.user) useGameStore.getState().setUser(msg.user);
          buildSceneAndStart(msg.seed, msg.defender.buildings, msg.availableSquad, msg.lootPool, false);
        } else if (msg.type === 'battle:deploy_ack') {
          if (msg.remainingSquad) setSquad({ ...msg.remainingSquad });
        } else if (msg.type === 'battle:end') {
          applyBattleEnd(msg.replay as BattleReplayRecord, msg.stats, msg.user);
        }
      };
      ws.onclose = () => {
        if (destroyed || !battleIdRef.current || resultModalRef.current) return;
        const bId = battleIdRef.current;
        fallbackPollTimer = window.setInterval(async () => {
          if (destroyed || resultModalRef.current) {
            if (fallbackPollTimer) clearInterval(fallbackPollTimer);
            return;
          }
          try {
            const res = await apiFetch<{ replay: BattleReplayRecord }>(`/api/battles/${bId}/replay`);
            if (res?.replay) {
              if (fallbackPollTimer) clearInterval(fallbackPollTimer);
              await apiFetch('/api/me').catch(() => {});
              applyBattleEnd(res.replay);
            }
          } catch {
            // Battle still running on server; keep polling until finalized
          }
        }, 1500);
      };
    }

    return () => {
      destroyed = true;
      for (const cleanup of cleanups) cleanup();
      if (simTimer) clearInterval(simTimer);
      if (fallbackPollTimer) clearInterval(fallbackPollTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      if (app) app.destroy(true, { children: true });
    };
  }, [target?.id, replayRecord?.id, token, assetsReady]);

  const handleRetreat = () => {
    soundEngine.click();
    if (replayRecord) {
      onClose();
      return;
    }
    setConfirmRetreat(true);
  };

  const confirmAndRetreat = async () => {
    soundEngine.click();
    setConfirmRetreat(false);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'battle:retreat', battleId: battleIdRef.current }));
    } else {
      await apiFetch('/api/me').catch(() => {});
      onClose();
    }
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const isUrgent = hudStats.secondsRemaining <= 10 && hudStats.secondsRemaining > 0;

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-[#1A1612]">
      <div ref={canvasHostRef} className="absolute inset-0" />

      {/* Battle VS + HP + Timer HUD */}
      <div className="pointer-events-none relative z-20 mx-auto mt-[58px] w-full max-w-[440px] px-2">
        <div className="flex items-center justify-between gap-1">
          <div className="flex flex-1 items-center">
            <div className="z-10 -mr-3 rounded-full sci-frame p-0.5 shrink-0">
              <CommanderAvatar avatarId={user?.activeSkin || user?.avatarId || 'cmd_1'} size={44} />
            </div>
            <div className="h-5 flex-1 overflow-hidden rounded-r-lg border-2 border-[#1B2228] bg-[#29323C] p-0.5">
              <div
                className="h-full rounded-r bg-gradient-to-r from-[#22C55E] to-[#86EFAC] transition-all duration-150"
                style={{ width: `${hudStats.attackerHpPercent}%` }}
              />
            </div>
          </div>

          <div className="flex flex-col items-center px-1 shrink-0">
            <div className="flex items-center gap-1">
              <div className="flex gap-0.5">
                {[1, 2, 3].map((i) => (
                  <span
                    key={i}
                    className={`h-2.5 w-3.5 skew-x-[-14deg] border border-[#141A20] ${
                      hudStats.stars >= i ? 'bg-[#36F3E6] shadow-[0_0_6px_#36F3E6]' : 'bg-[#46515C]'
                    }`}
                  />
                ))}
              </div>
              <span className="font-game text-lg leading-none text-game-title px-0.5">VS</span>
              <div className="flex gap-0.5">
                {[1, 2, 3].map((i) => (
                  <span
                    key={i}
                    className={`h-2.5 w-3.5 skew-x-[14deg] border border-[#141A20] ${
                      hudStats.defenderHpPercent > i * 25 ? 'bg-[#FB923C]' : 'bg-[#46515C]'
                    }`}
                  />
                ))}
              </div>
            </div>
            <div
              className={`mt-0.5 rounded-lg border-2 border-[#1B2228] bg-[#4A5663] px-3 py-0.5 font-mono-num text-base font-extrabold text-white shadow ${
                isUrgent ? 'animate-urgent bg-red-700 text-amber-100' : ''
              }`}
            >
              {formatTimer(hudStats.secondsRemaining)}
            </div>
          </div>

          <div className="flex flex-1 flex-row-reverse items-center">
            <div className="z-10 -ml-3 rounded-full sci-frame p-0.5 shrink-0">
              <CommanderAvatar avatarId={target?.avatarId || replayRecord?.defenderAvatar || 'alien_1'} size={44} />
            </div>
            <div className="h-5 flex-1 overflow-hidden rounded-l-lg border-2 border-[#1B2228] bg-[#29323C] p-0.5 flex justify-end">
              <div
                className="h-full rounded-l bg-gradient-to-l from-[#F97316] to-[#FDBA74] transition-all duration-150"
                style={{ width: `${hudStats.defenderHpPercent}%` }}
              />
            </div>
          </div>
        </div>

        <div className="mt-1.5 flex items-center justify-between px-2 text-[11px] font-extrabold">
          <div className="flex items-center gap-1 rounded-lg border border-[#1B2228] bg-[#1E262E]/85 px-2.5 py-0.5 text-amber-200 font-mono-num">
            <RasterAsset filename="vfx_explosion.png" alt="Damage" size={14} />
            <span>{hudStats.destructionPercent}% · {hudStats.stars}/3 STARS</span>
          </div>
          {replayRecord && (
            <button
              type="button"
              onClick={() => setReplaySpeed((s) => (s === 1 ? 2 : 1))}
              className="pointer-events-auto btn-cyan rounded-lg px-2.5 py-0.5 font-game text-xs text-game-sm"
            >
              REPLAY {replaySpeed}x
            </button>
          )}
          <div className="flex items-center gap-1.5 rounded-lg border border-[#1B2228] bg-[#1E262E]/85 px-2.5 py-0.5 text-[#68FFF2] font-mono-num">
            <RasterAsset filename="icon_crystal.png" alt="Crystals" size={14} />
            <span>+{hudStats.lootCrystals}</span>
            <SpcCoinIcon size={14} />
            <span>+{hudStats.lootSpc.toFixed(4)}</span>
          </div>
        </div>

        {hudStats.cityShield > 0 && hudStats.cityMaxShield > 0 && (
          <div className="mt-1.5 mx-2 flex items-center gap-2 rounded-lg border-2 border-[#1B2228] bg-[#17262E]/90 px-2.5 py-1 shadow-[0_0_12px_rgba(37,230,216,0.35)]">
            <RasterAsset filename="icon_shield.png" alt="City Shield" size={16} />
            <span className="font-game text-[11px] text-[#68FFF2] whitespace-nowrap">CITY SHIELD</span>
            <div className="h-2.5 flex-1 overflow-hidden rounded-full border border-[#0E181E] bg-[#24343D]">
              <div
                className="h-full bg-gradient-to-r from-[#18B0C4] to-[#68FFF2] transition-all duration-150"
                style={{ width: `${hudStats.cityShieldPercent}%` }}
              />
            </div>
            <span className="font-mono-num text-[10px] font-bold text-cyan-200">
              {hudStats.cityShield}
            </span>
          </div>
        )}
      </div>

      {bannerAlert && (
        <div className="pointer-events-none fixed inset-x-0 top-1/3 z-30 flex justify-center">
          <div className="banner-plate rounded-2xl px-6 py-2 font-game text-2xl text-game-title animate-bounce">
            {bannerAlert}
          </div>
        </div>
      )}

      {/* Bottom Deploy Dock */}
      <div className="relative z-20 mt-auto flex justify-center">
        <div className="w-full max-w-[460px] rounded-t-2xl border-t-[3px] border-x-2 border-[#1B2026] bg-gradient-to-b from-[#EDE3D0] to-[#C2B297] px-2 pt-2 pb-safe shadow-[0_-4px_16px_rgba(0,0,0,0.45)]">
          <div className="flex items-center justify-between gap-1.5">
            {(['trooper', 'mech', 'tank', 'drone'] as UnitType[]).map((uType) => {
              const count = squad[uType] || 0;
              const isSelected = selectedUnit === uType;
              return (
                <button
                  key={uType}
                  type="button"
                  disabled={Boolean(replayRecord)}
                  onClick={() => {
                    soundEngine.click();
                    setSelectedUnit(uType);
                  }}
                  className={`relative flex flex-1 flex-col items-center rounded-xl border-[2.5px] p-1 transition-all ${
                    isSelected
                      ? 'border-[#25E6D8] bg-[#2D4D58] shadow-[0_0_12px_rgba(37,230,216,0.7)] -translate-y-1'
                      : 'border-[#1B2228] bg-[#36414C]'
                  } ${count <= 0 ? 'opacity-45' : ''}`}
                >
                  <span className="absolute -right-1 -top-1.5 rounded-full border-2 border-[#141A20] bg-[#25E6D8] px-1.5 font-mono-num text-[10px] font-extrabold text-[#0B1E24]">
                    {count}
                  </span>
                  <UnitCardArt unit={uType} />
                  <span className="mt-0.5 font-game text-[11px] text-game-sm leading-none">
                    {uType.toUpperCase()}
                  </span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={handleRetreat}
              className="flex flex-col items-center justify-center shrink-0 pl-1"
            >
              <RasterAsset filename="icon_retreat.png" alt="Retreat" size={56} />
              <span className="mt-0.5 font-game text-[11px] text-game-sm leading-none">
                {replayRecord ? 'EXIT' : t('retreat')}
              </span>
            </button>
          </div>
        </div>
      </div>

      {confirmRetreat && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-[340px] sci-frame rounded-2xl p-3">
            <h3 className="font-game text-xl text-game-title text-center">RETREAT FROM BATTLE?</h3>
            <div className="sci-plate mt-2 rounded-xl p-3 text-center text-xs font-bold text-slate-900">
              You will keep loot collected from destroyed buildings so far.
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setConfirmRetreat(false)} className="btn-metal rounded-xl py-2 font-game text-sm text-white">
                  CANCEL
                </button>
                <button type="button" onClick={confirmAndRetreat} className="btn-danger rounded-xl py-2 font-game text-sm text-game-sm">
                  RETREAT
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {resultModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-[360px] sci-frame rounded-2xl p-3 text-center">
            <h2 className="font-game text-2xl text-game-title">
              {resultModal.stars > 0 ? 'VICTORY!' : 'DEFEAT'}
            </h2>
            <div className="my-2 font-game text-2xl text-amber-300">
              {resultModal.stars} / 3 STARS
            </div>
            <div className="sci-plate rounded-xl p-3 space-y-2 text-slate-900">
              <div className="font-mono-num text-sm font-extrabold">
                Destruction: {resultModal.destructionPercent}%
              </div>
              <div className="flex items-center justify-around rounded-lg bg-[#25303B] py-2 px-3 text-white font-mono-num text-xs font-bold">
                <span className="flex items-center gap-1">
                  <RasterAsset filename="icon_crystal.png" alt="Crystals" size={16} />+{resultModal.lootCrystals}
                </span>
                <span className="flex items-center gap-1">
                  <RasterAsset filename="icon_food.png" alt="Food" size={16} />+{resultModal.lootFood}
                </span>
                <span className="flex items-center gap-1 text-[#68FFF2]">
                  <SpcCoinIcon size={16} />+{resultModal.lootSpc.toFixed(4)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.click();
                    onClose();
                  }}
                  className="btn-cyan rounded-xl py-2.5 font-game text-sm text-game-sm"
                >
                  RETURN BASE
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.click();
                    setResultModal(null);
                    useGameStore.getState().setModal({ type: 'replay', replay: resultModal });
                  }}
                  className="btn-metal rounded-xl py-2.5 font-game text-sm text-white"
                >
                  WATCH REPLAY
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
