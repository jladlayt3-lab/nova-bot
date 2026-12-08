# NOVA INVASION — Balance & Progression Tables (Levels 1–30)

All values are computed deterministically from `/config/balance.json` via `getBuildingLevelSpec()`.

## Unit Combat & Training Stats

| Unit | Unlock Camp Lvl | Housing | HP | DPS | Range | Speed | Cost (Crystals / Food) | Train Time | Power |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| TROOPER | 1 | 1 | 140 | 26 | 115 | 64 | 25 / 30 | 5s | 120 |
| MECH | 8 | 4 | 680 | 68 | 100 | 42 | 120 / 140 | 18s | 580 |
| TANK | 15 | 6 | 1120 | 92 | 155 | 36 | 210 / 190 | 30s | 980 |
| DRONE | 22 | 3 | 320 | 74 | 135 | 82 | 160 / 110 | 22s | 640 |

## Core Building Curves (Levels 1–30)

### THE BASE (Command Citadel)
Unlocks: L2 Walls, L3 Turrets, L4 Warehouse, L5 Research Lab, L6 Shield Gen, L7 Market, L8 Alliance Hall.

| Lvl | Crystals | Food | Time | HP | Troop Cap |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 1 | 150 | 100 | 20s | 1800 | 20 |
| 5 | 544 | 363 | 61s | 3490 | 36 |
| 10 | 2719 | 1813 | 4m 03s | 7984 | 56 |
| 15 | 13596 | 9064 | 16m 16s | 18266 | 76 |
| 20 | 67984 | 45323 | 1h 05m | 41790 | 96 |
| 25 | 339937 | 226624 | 4h 21m | 95610 | 116 |
| 30 | 1699765 | 1133177 | 17h 26m | 218744 | 136 |

### MINES (Crystal & SPC Extractor)
| Lvl | Crystals | Food | Crystals/hr | SPC/hr | Storage Cap |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 1 | 80 | 40 | 180 | 0.00040 | 600 |
| 5 | 266 | 133 | 326 | 0.00052 | 1330 |
| 10 | 1191 | 596 | 684 | 0.00074 | 3592 |
| 15 | 5342 | 2671 | 1437 | 0.00103 | 9704 |
| 20 | 23953 | 11977 | 3019 | 0.00145 | 26213 |
| 25 | 107405 | 53702 | 6341 | 0.00203 | 70811 |
| 30 | 481597 | 240799 | 13318 | 0.00284 | 191290 |

### FOOD DOME (Hydroponic Bio-Towers)
| Lvl | Crystals | Food | Food/hr | Storage Cap |
| :---: | :---: | :---: | :---: | :---: |
| 1 | 90 | 30 | 160 | 550 |
| 5 | 299 | 100 | 290 | 1219 |
| 10 | 1340 | 447 | 608 | 3293 |
| 15 | 6010 | 2003 | 1278 | 8895 |
| 20 | 26947 | 8982 | 2684 | 24029 |
| 25 | 120830 | 40277 | 5636 | 64910 |
| 30 | 541797 | 180599 | 11838 | 175349 |

## Economy Caps & Anti-Inflation
- Daily SPC cap per user: **0.25 SPC**
- Global daily SPC emission cap: **25,000 SPC**
- Per-raid SPC loot cap: **0.015 SPC**
- Post-raid automatic shield: **8 hours** (breaks immediately if commander initiates an attack)
- Withdrawal fee: **2%** (burned/treasury sink), min **0.01 SPC**, max **50 SPC**, manual review above **5 SPC**
