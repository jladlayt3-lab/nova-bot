import React from 'react';
import { useGameStore } from '../store/gameStore.ts';

export function RasterAsset({
  filename,
  alt,
  size,
  className = '',
}: {
  filename: string;
  alt: string;
  size?: number;
  className?: string;
}) {
  const url = useGameStore((s) => s.assetUrls[filename]);
  if (!url) return null;
  return (
    <img
      src={url}
      alt={alt}
      width={size}
      height={size}
      style={size ? { width: size, height: size } : undefined}
      className={`object-contain select-none pointer-events-none ${className}`}
      draggable={false}
    />
  );
}

export function CommanderAvatar({ avatarId = 'cmd_1', size = 48 }: { avatarId?: string; size?: number }) {
  const filename = avatarId === 'alien_1' ? 'avatar_alien_1.png' : `avatar_${avatarId}.png`;
  return (
    <div
      style={{ width: size, height: size }}
      className="shrink-0 rounded-full overflow-hidden flex items-center justify-center"
    >
      <RasterAsset filename={filename} alt={avatarId} size={size} />
    </div>
  );
}

export function SpcCoinIcon({ size = 26 }: { size?: number }) {
  return <RasterAsset filename="icon_spc_coin.png" alt="SPC" size={size} />;
}

export function GoldCoinIcon({ size = 20 }: { size?: number }) {
  return <RasterAsset filename="icon_gold_coin.png" alt="Coin" size={size} />;
}

export function GlobeIcon({ size = 34 }: { size?: number }) {
  return <RasterAsset filename="icon_globe.png" alt="Menu" size={size} />;
}

export function NavTabIcon({ tab, active }: { tab: 'war' | 'quests' | 'referrals' | 'wallet'; active: boolean }) {
  const filename = `nav_${tab}.png`;
  return (
    <div className={`transition-transform duration-150 ${active ? 'drop-shadow-[0_0_12px_rgba(37,230,216,0.9)]' : ''}`}>
      <RasterAsset filename={filename} alt={tab} size={46} />
    </div>
  );
}

export function UnitCardArt({ unit }: { unit: 'trooper' | 'mech' | 'tank' | 'drone' }) {
  return <RasterAsset filename={`unit_${unit}.png`} alt={unit} size={44} />;
}
